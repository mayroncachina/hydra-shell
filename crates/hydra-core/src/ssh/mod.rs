// SPDX-License-Identifier: GPL-3.0-or-later
//! Conexões SSH: autenticação, verificação de chave, saltos, shell e exec.

pub mod sftp;
pub mod tunnel;

use crate::hosts::{AuthKind, Host};
use crate::osinfo::{self, OsInfo};
use russh::client::{self, Handle};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate};
use russh::{ChannelMsg, Disconnect};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;

#[derive(Debug, thiserror::Error, Serialize)]
#[serde(tag = "tipo", rename_all = "snake_case")]
pub enum SshError {
    #[error("servidor desconhecido: confira a impressão digital {fingerprint}")]
    UnknownHost {
        host: String,
        port: u16,
        fingerprint: String,
        key: String,
    },
    #[error(
        "A CHAVE DO SERVIDOR {host} MUDOU ({fingerprint}). Pode ser reinstalação ou um ataque."
    )]
    HostKeyChanged {
        host: String,
        fingerprint: String,
        line: usize,
    },
    #[error("autenticação recusada para {user}")]
    AuthFailed { user: String },
    #[error("falta a senha ou a frase da chave")]
    SecretNeeded,
    #[error("{message}")]
    Other { message: String },
}

impl SshError {
    pub fn other(e: impl std::fmt::Display) -> Self {
        SshError::Other {
            message: e.to_string(),
        }
    }
}

impl From<russh::Error> for SshError {
    fn from(e: russh::Error) -> Self {
        SshError::other(e)
    }
}

pub type Result<T> = std::result::Result<T, SshError>;

/// Destino de conexões abertas pelo servidor (túnel remoto).
pub(crate) type Forwards = Arc<Mutex<std::collections::HashMap<u32, (String, u16)>>>;

pub struct ClientHandler {
    host: String,
    port: u16,
    known_hosts: PathBuf,
    verdict: Arc<Mutex<Option<SshError>>>,
    forwards: Forwards,
}

fn verify(host: &str, port: u16, key: &PublicKey, known_hosts: &Path) -> Option<SshError> {
    let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
    match keys::check_known_hosts_path(host, port, key, known_hosts) {
        Ok(true) => None,
        Ok(false) => Some(SshError::UnknownHost {
            host: host.into(),
            port,
            fingerprint,
            key: key.to_openssh().unwrap_or_default(),
        }),
        Err(keys::Error::KeyChanged { line }) => Some(SshError::HostKeyChanged {
            host: host.into(),
            fingerprint,
            line,
        }),
        Err(e) => Some(SshError::other(e)),
    }
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_key: &PublicKeyOrCertificate,
    ) -> std::result::Result<bool, Self::Error> {
        let key = match server_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key,
            PublicKeyOrCertificate::Certificate(_) => {
                *self.verdict.lock().expect("verdict") = Some(SshError::other(
                    "certificados de servidor ainda não são aceitos",
                ));
                return Ok(false);
            }
        };
        let problem = verify(&self.host, self.port, key, &self.known_hosts);
        let ok = problem.is_none();
        *self.verdict.lock().expect("verdict") = problem;
        Ok(ok)
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: russh::Channel<client::Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: russh::client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> std::result::Result<(), Self::Error> {
        let target = self
            .forwards
            .lock()
            .expect("forwards")
            .get(&connected_port)
            .cloned();
        // Só aceita portas que este cliente pediu para encaminhar.
        let Some((host, port)) = target else {
            reply
                .reject(russh::ChannelOpenFailure::AdministrativelyProhibited)
                .await;
            return Ok(());
        };
        reply.accept().await;
        tokio::spawn(async move {
            if let Ok(mut local) = tokio::net::TcpStream::connect((host.as_str(), port)).await {
                let mut remote = channel.into_stream();
                let _ = tokio::io::copy_bidirectional(&mut local, &mut remote).await;
            }
        });
        Ok(())
    }
}

/// Grava a chave que o usuário conferiu e aceitou.
pub fn trust_host(host: &str, port: u16, openssh_key: &str, known_hosts: &Path) -> Result<()> {
    let key = PublicKey::from_openssh(openssh_key).map_err(SshError::other)?;
    keys::known_hosts::learn_known_hosts_path(host, port, &key, known_hosts)
        .map_err(SshError::other)
}

pub fn default_known_hosts() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_default()
        .join(".ssh")
        .join("known_hosts")
}

pub fn expand_home(path: &str) -> PathBuf {
    match path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        Some(rest) => dirs::home_dir().unwrap_or_default().join(rest),
        None => PathBuf::from(path),
    }
}

/// Um passo da cadeia: o host e o segredo (senha ou frase da chave) já lido do cofre.
pub struct Hop {
    pub host: Host,
    pub secret: Option<String>,
}

pub struct SshSession {
    pub(crate) handle: Handle<ClientHandler>,
    /// As sessões de salto precisam continuar vivas.
    _jumps: Vec<Handle<ClientHandler>>,
    pub(crate) forwards: Forwards,
}

async fn authenticate(handle: &mut Handle<ClientHandler>, hop: &Hop) -> Result<()> {
    let host = &hop.host;
    let user = if host.usuario.is_empty() {
        std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_else(|_| "root".into())
    } else {
        host.usuario.clone()
    };
    let success = match host.auth {
        AuthKind::Senha => {
            let password = hop.secret.clone().ok_or(SshError::SecretNeeded)?;
            handle
                .authenticate_password(&user, password)
                .await?
                .success()
        }
        AuthKind::Chave => {
            let key = keys::load_secret_key(expand_home(&host.chave), hop.secret.as_deref())
                .map_err(|e| match e {
                    keys::Error::KeyIsEncrypted => SshError::SecretNeeded,
                    other => SshError::other(format!("chave {}: {other}", host.chave)),
                })?;
            let hash = handle.best_supported_rsa_hash().await?.flatten();
            if host.certificado.is_empty() {
                let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
                handle.authenticate_publickey(&user, key).await?.success()
            } else {
                let cert = keys::load_openssh_certificate(expand_home(&host.certificado))
                    .map_err(SshError::other)?;
                let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
                handle
                    .authenticate_openssh_cert(&user, key, cert)
                    .await?
                    .success()
            }
        }
        AuthKind::Agente => authenticate_agent(handle, &user).await?,
    };
    if success {
        Ok(())
    } else {
        Err(SshError::AuthFailed { user })
    }
}

#[cfg(unix)]
async fn agent_client(
) -> std::result::Result<keys::agent::client::AgentClient<tokio::net::UnixStream>, keys::Error> {
    keys::agent::client::AgentClient::connect_env().await
}

#[cfg(windows)]
async fn agent_client() -> std::result::Result<
    keys::agent::client::AgentClient<tokio::net::windows::named_pipe::NamedPipeClient>,
    keys::Error,
> {
    keys::agent::client::AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await
}

async fn authenticate_agent(handle: &mut Handle<ClientHandler>, user: &str) -> Result<bool> {
    let mut agent = agent_client()
        .await
        .map_err(|e| SshError::other(format!("agente SSH indisponível: {e}")))?;
    let identities = agent.request_identities().await.map_err(SshError::other)?;
    for identity in identities {
        let key = identity.public_key().into_owned();
        let hash = handle.best_supported_rsa_hash().await?.flatten();
        let result = handle
            .authenticate_publickey_with(user, key, hash, &mut agent)
            .await
            .map_err(SshError::other)?;
        if result.success() {
            return Ok(true);
        }
    }
    Ok(false)
}

impl SshSession {
    /// Abre a cadeia (saltos primeiro, destino por último).
    pub async fn connect(chain: &[Hop], known_hosts: &Path) -> Result<Self> {
        let forwards: Forwards = Default::default();
        let config = Arc::new(client::Config {
            keepalive_interval: Some(Duration::from_secs(20)),
            keepalive_max: 3,
            ..Default::default()
        });
        let mut jumps: Vec<Handle<ClientHandler>> = Vec::new();
        for hop in chain {
            let host = &hop.host;
            let verdict = Arc::new(Mutex::new(None));
            let handler = ClientHandler {
                host: host.endereco.clone(),
                port: host.porta,
                known_hosts: known_hosts.to_path_buf(),
                verdict: verdict.clone(),
                forwards: forwards.clone(),
            };
            let connecting = async {
                match jumps.last() {
                    None => {
                        client::connect(
                            config.clone(),
                            (host.endereco.as_str(), host.porta),
                            handler,
                        )
                        .await
                    }
                    Some(jump) => {
                        let channel = jump
                            .channel_open_direct_tcpip(
                                host.endereco.clone(),
                                host.porta.into(),
                                "127.0.0.1",
                                0,
                            )
                            .await?;
                        client::connect_stream(config.clone(), channel.into_stream(), handler).await
                    }
                }
            };
            let mut handle = tokio::time::timeout(Duration::from_secs(20), connecting)
                .await
                .map_err(|_| SshError::other(format!("tempo esgotado em {}", host.endereco)))?
                .map_err(|e| {
                    verdict
                        .lock()
                        .expect("verdict")
                        .take()
                        .unwrap_or_else(|| SshError::other(format!("{}: {e}", host.endereco)))
                })?;
            authenticate(&mut handle, hop).await?;
            jumps.push(handle);
        }
        let handle = jumps.pop().ok_or_else(|| SshError::other("cadeia vazia"))?;
        Ok(Self {
            handle,
            _jumps: jumps,
            forwards,
        })
    }

    pub fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }

    pub async fn disconnect(&self) {
        let _ = self
            .handle
            .disconnect(Disconnect::ByApplication, "", "pt-BR")
            .await;
    }

    /// Roda um comando num canal separado, invisível no terminal do usuário.
    pub async fn exec(&self, command: &str) -> Result<(u32, String)> {
        let mut channel = self.handle.channel_open_session().await?;
        channel.exec(true, command).await?;
        let mut out = Vec::new();
        let mut code = 255;
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    out.extend_from_slice(&data);
                    if out.len() > 4 * 1024 * 1024 {
                        return Err(SshError::other("saída grande demais"));
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => code = exit_status,
                _ => {}
            }
        }
        Ok((code, String::from_utf8_lossy(&out).into_owned()))
    }

    pub async fn detect_os(&self) -> OsInfo {
        if let Ok((_, out)) = self.exec(osinfo::PROBE_UNIX).await {
            if let Some(info) = osinfo::parse_probe(&out) {
                return info;
            }
        }
        if let Ok((_, out)) = self.exec(osinfo::PROBE_WINDOWS).await {
            if let Some(info) = osinfo::parse_probe(&out) {
                return info;
            }
        }
        OsInfo::new("server", "")
    }

    /// Latência medida por um keepalive com resposta.
    pub async fn ping(&self) -> Result<Duration> {
        let start = std::time::Instant::now();
        self.handle.send_ping().await?;
        Ok(start.elapsed())
    }

    /// Shell interativo (ou um comando com PTY, como `docker exec -it`).
    pub async fn open_shell(
        &self,
        command: Option<&str>,
        cols: u16,
        rows: u16,
        mut on_data: impl FnMut(&[u8]) + Send + 'static,
        on_exit: impl FnOnce(Option<u32>) + Send + 'static,
    ) -> Result<ShellHandle> {
        let channel = self.handle.channel_open_session().await?;
        channel
            .request_pty(false, "xterm-256color", cols.into(), rows.into(), 0, 0, &[])
            .await?;
        match command {
            Some(c) => channel.exec(true, c).await?,
            None => channel.request_shell(true).await?,
        }
        let (mut read, write) = channel.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<ShellInput>();
        tokio::spawn(async move {
            while let Some(input) = rx.recv().await {
                let sent = match input {
                    ShellInput::Data(d) => write.data_bytes(d).await,
                    ShellInput::Resize(c, r) => write.window_change(c.into(), r.into(), 0, 0).await,
                    ShellInput::Close => {
                        let _ = write.close().await;
                        break;
                    }
                };
                if sent.is_err() {
                    break;
                }
            }
        });
        tokio::spawn(async move {
            let mut code = None;
            while let Some(msg) = read.wait().await {
                match msg {
                    ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                        on_data(&data)
                    }
                    ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            on_exit(code);
        });
        Ok(ShellHandle { tx })
    }
}

enum ShellInput {
    Data(Vec<u8>),
    Resize(u16, u16),
    Close,
}

pub struct ShellHandle {
    tx: mpsc::UnboundedSender<ShellInput>,
}

impl ShellHandle {
    pub fn write(&self, data: &[u8]) -> Result<()> {
        self.tx
            .send(ShellInput::Data(data.to_vec()))
            .map_err(|_| SshError::other("sessão encerrada"))
    }
    pub fn resize(&self, cols: u16, rows: u16) {
        let _ = self.tx.send(ShellInput::Resize(cols, rows));
    }
    pub fn close(&self) {
        let _ = self.tx.send(ShellInput::Close);
    }
}
