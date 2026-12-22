// SPDX-License-Identifier: GPL-3.0-or-later
//! Sessões SSH com `russh`.
//!
//! Cada sessão é uma tarefa assíncrona que recebe comandos ([`Cmd`]) da
//! interface e manda a saída pelo mesmo canal de bytes das sessões locais.
//! As perguntas da conexão (confiar no servidor, senha, senha da chave)
//! acontecem dentro do próprio terminal, como no `ssh` do OpenSSH.
//! Também: saltos (ProxyJump), reconexão quando a conexão cai e detecção do
//! sistema do servidor por um canal à parte.
//!
//! Senhas e chaves ficam só aqui no Rust e no cofre do sistema. Nada disso
//! vai para a interface nem para os logs.

use russh::client::Msg;
use russh::client::{self, AuthResult, Handle, KeyboardInteractiveAuthResponse};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate};
use russh::{Channel, ChannelMsg, Disconnect};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex, mpsc};
use std::time::Duration;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::sync::{Mutex, oneshot};

/// Nome do serviço no cofre do sistema.
const KEYRING_SERVICE: &str = "Hydra Shell";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// Código de saída quando a conexão nem chega a abrir o shell (o mesmo do `ssh`).
pub const FAILED: u32 = 255;
/// Limite de saltos encadeados (evita ProxyJump em círculo).
const MAX_JUMPS: usize = 8;
/// Tentativas de reconexão seguidas antes de desistir.
const MAX_RETRIES: u32 = 8;

const RED: &str = "\x1b[31m";
const BOLD_RED: &str = "\x1b[1;31m";
const DIM: &str = "\x1b[2m";
const RESET: &str = "\x1b[0m";

/// Para onde conectar. Vem da interface: só endereço e nomes, nunca segredos.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTarget {
    pub host: String,
    pub port: Option<u16>,
    pub user: Option<String>,
    /// Chave privada. Sem ela, tenta as padrão de `~/.ssh`.
    pub identity_file: Option<PathBuf>,
    /// Servidor por onde passar antes (ProxyJump). Pode ter o seu próprio salto.
    #[serde(default)]
    pub jump: Option<Box<SshTarget>>,
    /// Roda este comando (com terminal) no lugar do shell. Não vem da interface:
    /// quem preenche é o núcleo (ex.: shell e logs de um container).
    #[serde(skip)]
    pub command: Option<String>,
}

impl SshTarget {
    pub fn port(&self) -> u16 {
        self.port.unwrap_or(22)
    }

    pub fn user(&self) -> String {
        self.user
            .clone()
            .filter(|u| !u.is_empty())
            .or_else(|| std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" }).ok())
            .unwrap_or_else(|| "root".into())
    }

    /// `usuario@host` ou `usuario@host:porta`, para mostrar e para o cofre.
    pub fn label(&self) -> String {
        match self.port() {
            22 => format!("{}@{}", self.user(), self.host),
            port => format!("{}@{}:{port}", self.user(), self.host),
        }
    }
}

/// O que a interface pede para uma sessão SSH aberta.
pub enum Cmd {
    Input(Vec<u8>),
    Resize(u16, u16),
    Close,
    /// Roda um comando num canal separado da mesma conexão (não aparece no terminal).
    Exec(ExecRequest, oneshot::Sender<Result<ExecOutput, String>>),
    /// Abre um subsistema (ex.: "sftp") num canal separado da mesma conexão.
    Subsystem(String, oneshot::Sender<Result<Channel<Msg>, String>>),
    /// Abre um canal `direct-tcpip` até `host:porta`, visto do servidor (túnel local e SOCKS).
    DirectTcpip(String, u16, oneshot::Sender<Result<Channel<Msg>, String>>),
    /// Pede ao servidor para escutar na porta (túnel remoto). O destino já está em [`Forwards`].
    Forward(String, u32, oneshot::Sender<Result<(), String>>),
    /// Para de escutar na porta do servidor.
    Unforward(String, u32),
}

/// Contadores de um túnel, lidos pela tela.
#[derive(Debug, Default)]
pub struct Traffic {
    /// Bytes que chegaram a este computador.
    pub down: AtomicU64,
    /// Bytes que saíram deste computador.
    pub up: AtomicU64,
    /// Conexões abertas agora.
    pub open: AtomicU64,
    pub total: AtomicU64,
}

/// Destino, neste computador, de uma porta que o servidor escuta (túnel remoto).
#[derive(Debug, Clone)]
pub struct ForwardTarget {
    pub bind: String,
    pub host: String,
    pub port: u16,
    pub traffic: Arc<Traffic>,
}

/// Túneis remotos da conexão, pela porta do servidor. Pedidos de novo a cada reconexão.
pub type Forwards = Arc<StdMutex<HashMap<u32, ForwardTarget>>>;

/// Erro ao abrir `direct-tcpip`, em palavras.
fn explain_open(e: &russh::Error, host: &str, port: u16) -> String {
    match e {
        russh::Error::ChannelOpenFailure(reason) => match reason {
            russh::ChannelOpenFailure::AdministrativelyProhibited => {
                "O servidor não permite túneis (AllowTcpForwarding no sshd).".into()
            }
            russh::ChannelOpenFailure::ConnectFailed => {
                format!("O servidor não conseguiu chegar a {host}:{port}.")
            }
            other => format!("O servidor recusou o túnel até {host}:{port} ({other:?})."),
        },
        other => format!("Não deu para abrir o túnel até {host}:{port}: {other}"),
    }
}

/// Liga um canal SSH a uma conexão TCP deste computador, contando os bytes.
pub async fn pump(channel: Channel<Msg>, tcp: tokio::net::TcpStream, traffic: Arc<Traffic>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    traffic.open.fetch_add(1, Ordering::Relaxed);
    traffic.total.fetch_add(1, Ordering::Relaxed);
    let (mut ch_read, mut ch_write) = tokio::io::split(channel.into_stream());
    let (mut tcp_read, mut tcp_write) = tcp.into_split();
    let up = async {
        let mut buf = vec![0u8; 32 * 1024];
        while let Ok(n) = tcp_read.read(&mut buf).await {
            if n == 0 || ch_write.write_all(&buf[..n]).await.is_err() {
                break;
            }
            traffic.up.fetch_add(n as u64, Ordering::Relaxed);
        }
        let _ = ch_write.shutdown().await;
    };
    let down = async {
        let mut buf = vec![0u8; 32 * 1024];
        while let Ok(n) = ch_read.read(&mut buf).await {
            if n == 0 || tcp_write.write_all(&buf[..n]).await.is_err() {
                break;
            }
            traffic.down.fetch_add(n as u64, Ordering::Relaxed);
        }
        let _ = tcp_write.shutdown().await;
    };
    tokio::join!(up, down);
    traffic.open.fetch_sub(1, Ordering::Relaxed);
}

/// Comando para [`Cmd::Exec`], com o que mandar na entrada dele.
#[derive(Debug, Clone, Default)]
pub struct ExecRequest {
    pub command: String,
    pub stdin: Vec<u8>,
}

impl From<&str> for ExecRequest {
    fn from(command: &str) -> Self {
        Self {
            command: command.into(),
            stdin: Vec::new(),
        }
    }
}

/// Resultado de [`Cmd::Exec`]. A saída vem em bytes (pode ser um arquivo).
#[derive(Debug, Clone, Default)]
pub struct ExecOutput {
    pub code: Option<u32>,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

/// Maior saída aceita de um comando (baixar arquivos do container passa por aqui).
pub const EXEC_LIMIT: usize = 512 * 1024 * 1024;

const NOT_CONNECTED: &str = "A conexão SSH desta aba não está pronta.";

/// Lado da sessão guardado junto das sessões locais.
pub struct SshHandle {
    pub tx: UnboundedSender<Cmd>,
    pub label: String,
    /// Para abrir outra sessão no mesmo servidor (shell e logs de container).
    pub target: SshTarget,
    pub forwards: Forwards,
}

/// Opções que os testes trocam; o app usa as padrão.
#[derive(Default)]
pub struct Options {
    /// Arquivo `known_hosts`. Padrão: `~/.ssh/known_hosts`.
    pub known_hosts: Option<PathBuf>,
    /// Não usa o agente nem o cofre (testes não mexem no que é do usuário).
    pub isolated: bool,
    /// Primeira espera antes de reconectar (dobra a cada tentativa, até 30 s). Padrão: 2 s.
    pub retry_base: Option<Duration>,
    /// Túneis remotos (o mesmo mapa que fica em [`SshHandle`]).
    pub forwards: Forwards,
}

impl Options {
    fn retry_delay(&self, attempt: u32) -> Duration {
        let base = self.retry_base.unwrap_or(Duration::from_secs(2));
        (base * 2u32.saturating_pow(attempt)).min(Duration::from_secs(30))
    }
}

/// O terminal da sessão enquanto ela conecta: escreve mensagens e lê respostas.
struct Term {
    out: mpsc::Sender<Vec<u8>>,
    /// Some até a conexão terminar; depois o laço principal fica com ele.
    rx: Option<UnboundedReceiver<Cmd>>,
    cols: u16,
    rows: u16,
}

impl Term {
    fn print(&self, text: &str) {
        let _ = self.out.send(text.replace('\n', "\r\n").into_bytes());
    }

    /// Lê uma linha digitada. `None` se a pessoa cancelou (Ctrl+C) ou fechou a aba.
    async fn read_line(&mut self, echo: bool) -> Option<String> {
        let mut line: Vec<char> = Vec::new();
        loop {
            let rx = self.rx.as_mut()?;
            match rx.recv().await? {
                Cmd::Close => return None,
                Cmd::Exec(_, reply) => {
                    let _ = reply.send(Err(NOT_CONNECTED.into()));
                }
                Cmd::Subsystem(_, reply) | Cmd::DirectTcpip(_, _, reply) => {
                    let _ = reply.send(Err(NOT_CONNECTED.into()));
                }
                Cmd::Forward(_, _, reply) => {
                    let _ = reply.send(Err(NOT_CONNECTED.into()));
                }
                Cmd::Unforward(..) => {}
                Cmd::Resize(cols, rows) => {
                    self.cols = cols;
                    self.rows = rows;
                }
                Cmd::Input(bytes) => {
                    let text = String::from_utf8_lossy(&bytes);
                    let mut chars = text.chars().peekable();
                    while let Some(c) = chars.next() {
                        match c {
                            '\r' | '\n' => {
                                self.print("\n");
                                return Some(line.into_iter().collect());
                            }
                            '\x03' => {
                                self.print("^C\n");
                                return None;
                            }
                            '\x7f' | '\x08' => {
                                if line.pop().is_some() && echo {
                                    self.print("\x08 \x08");
                                }
                            }
                            '\x15' => {
                                if echo {
                                    self.print(&"\x08 \x08".repeat(line.len()));
                                }
                                line.clear();
                            }
                            // Teclas especiais (setas etc.) chegam como sequências de escape.
                            '\x1b' => match chars.next() {
                                Some('[') | Some('O') => {
                                    for c in chars.by_ref() {
                                        if ('@'..='~').contains(&c) {
                                            break;
                                        }
                                    }
                                }
                                _ => {}
                            },
                            c if c.is_control() => {}
                            c => {
                                line.push(c);
                                if echo {
                                    self.print(&c.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /// Espera antes de reconectar. `false` se a pessoa desistiu (Ctrl+C) ou fechou a aba.
    async fn wait_retry(&mut self, delay: Duration) -> bool {
        self.print(&format!(
            "{DIM}Reconectando em {} s. Enter tenta agora, Ctrl+C desiste.{RESET}\n",
            delay.as_secs().max(1)
        ));
        let sleep = tokio::time::sleep(delay);
        tokio::pin!(sleep);
        loop {
            let Some(rx) = self.rx.as_mut() else {
                return false;
            };
            tokio::select! {
                _ = &mut sleep => return true,
                cmd = rx.recv() => match cmd {
                    None | Some(Cmd::Close) => return false,
                    Some(Cmd::Exec(_, reply)) => {
                        let _ = reply.send(Err(NOT_CONNECTED.into()));
                    }
                    Some(Cmd::Subsystem(_, reply)) | Some(Cmd::DirectTcpip(_, _, reply)) => {
                        let _ = reply.send(Err(NOT_CONNECTED.into()));
                    }
                    Some(Cmd::Forward(_, _, reply)) => {
                        let _ = reply.send(Err(NOT_CONNECTED.into()));
                    }
                    Some(Cmd::Unforward(..)) => {}
                    Some(Cmd::Resize(cols, rows)) => {
                        self.cols = cols;
                        self.rows = rows;
                    }
                    Some(Cmd::Input(bytes)) => {
                        if bytes.contains(&0x03) {
                            self.print("^C\n");
                            return false;
                        }
                        if bytes.contains(&b'\r') {
                            return true;
                        }
                    }
                },
            }
        }
    }

    async fn ask(&mut self, question: &str, echo: bool) -> Option<String> {
        self.print(question);
        self.read_line(echo).await
    }

    async fn confirm(&mut self, question: &str) -> Option<bool> {
        loop {
            let answer = self.ask(question, true).await?;
            match answer.trim().to_lowercase().as_str() {
                "s" | "sim" | "y" | "yes" => return Some(true),
                "n" | "nao" | "não" | "no" => return Some(false),
                _ => self.print("Responda sim ou não.\n"),
            }
        }
    }
}

type SharedTerm = Arc<Mutex<Term>>;

struct Client {
    host: String,
    port: u16,
    known_hosts: Option<PathBuf>,
    term: SharedTerm,
    /// Chave aceita na primeira troca; trocas de chave seguintes têm que bater com ela.
    accepted: Option<PublicKey>,
    forwards: Forwards,
}

fn key_type(key: &PublicKey) -> String {
    key.algorithm()
        .as_str()
        .trim_start_matches("ssh-")
        .to_uppercase()
}

impl client::Handler for Client {
    type Error = russh::Error;

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let target = self.forwards.lock().unwrap().get(&connected_port).cloned();
        // Porta que não pedimos: recusa (soltar `reply` recusa).
        let Some(target) = target else { return Ok(()) };
        reply.accept().await;
        tokio::spawn(async move {
            match tokio::net::TcpStream::connect((target.host.as_str(), target.port)).await {
                Ok(tcp) => pump(channel, tcp, target.traffic).await,
                Err(_) => {
                    let _ = channel.close().await;
                }
            }
        });
        Ok(())
    }

    async fn check_server_key(
        &mut self,
        server_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = match server_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(cert) => {
                PublicKey::new(cert.public_key().clone(), "")
            }
        };
        if let Some(accepted) = &self.accepted {
            return Ok(accepted.key_data() == key.key_data());
        }

        let known = match &self.known_hosts {
            Some(path) => keys::check_known_hosts_path(&self.host, self.port, &key, path),
            None => keys::check_known_hosts(&self.host, self.port, &key),
        };
        let fingerprint = key.fingerprint(HashAlg::Sha256);
        let mut term = self.term.lock().await;
        let trusted = match known {
            Ok(true) => true,
            Err(keys::Error::KeyChanged { line }) => {
                term.print(&format!(
                    "{BOLD_RED}ATENÇÃO: A CHAVE DO SERVIDOR {} MUDOU!{RESET}\n\
                     {RED}Alguém pode estar interceptando a conexão (ataque man-in-the-middle),\n\
                     ou o servidor foi reinstalado e trocou de chave.\n\
                     Chave {} recebida agora: {fingerprint}\n\
                     A chave conhecida está na linha {line} do known_hosts.\n\
                     Conexão recusada. Se a troca foi esperada, apague essa linha e conecte de novo.{RESET}\n",
                    self.host,
                    key_type(&key),
                ));
                false
            }
            // Não conhecido (ou known_hosts ilegível): pergunta, como o OpenSSH.
            _ => {
                term.print(&format!(
                    "A autenticidade do servidor {} não pode ser confirmada.\n\
                     Chave {}: {fingerprint}\n",
                    self.host,
                    key_type(&key),
                ));
                let yes = term
                    .confirm("Confiar neste servidor e continuar? (sim/não) ")
                    .await
                    .unwrap_or(false);
                if yes {
                    let learned = match &self.known_hosts {
                        Some(path) => keys::known_hosts::learn_known_hosts_path(
                            &self.host, self.port, &key, path,
                        ),
                        None => keys::known_hosts::learn_known_hosts(&self.host, self.port, &key),
                    };
                    match learned {
                        Ok(()) => term.print(&format!(
                            "{DIM}Servidor adicionado aos conhecidos.{RESET}\n"
                        )),
                        Err(e) => term.print(&format!(
                            "{RED}Não foi possível salvar no known_hosts: {e}{RESET}\n"
                        )),
                    }
                }
                yes
            }
        };
        if trusted {
            self.accepted = Some(key);
        }
        Ok(trusted)
    }
}

fn expand_home(path: &Path) -> PathBuf {
    match (path.strip_prefix("~"), dirs::home_dir()) {
        (Ok(rest), Some(home)) => home.join(rest),
        _ => path.to_path_buf(),
    }
}

/// Chaves a tentar: a indicada, ou as padrão do OpenSSH que existirem.
fn identity_files(target: &SshTarget) -> Vec<PathBuf> {
    if let Some(path) = &target.identity_file {
        return vec![expand_home(path)];
    }
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    ["id_ed25519", "id_ecdsa", "id_rsa"]
        .iter()
        .map(|name| home.join(".ssh").join(name))
        .filter(|path| path.is_file())
        .collect()
}

fn keyring_entry(target: &SshTarget) -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("ssh:{}", target.label())).ok()
}

#[cfg(windows)]
async fn agent_identities(handle: &mut Handle<Client>, user: &str, hash: Option<HashAlg>) -> bool {
    use russh::keys::agent::client::AgentClient;
    let Ok(mut agent) = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await else {
        return false;
    };
    try_agent(&mut agent, handle, user, hash).await
}

#[cfg(not(windows))]
async fn agent_identities(handle: &mut Handle<Client>, user: &str, hash: Option<HashAlg>) -> bool {
    use russh::keys::agent::client::AgentClient;
    let Ok(mut agent) = AgentClient::connect_env().await else {
        return false;
    };
    try_agent(&mut agent, handle, user, hash).await
}

async fn try_agent<R>(
    agent: &mut keys::agent::client::AgentClient<R>,
    handle: &mut Handle<Client>,
    user: &str,
    hash: Option<HashAlg>,
) -> bool
where
    R: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let Ok(identities) = agent.request_identities().await else {
        return false;
    };
    for identity in identities {
        let key = identity.public_key().into_owned();
        if let Ok(AuthResult::Success) = handle
            .authenticate_publickey_with(user, key, hash, agent)
            .await
        {
            return true;
        }
    }
    false
}

/// Tenta cada chave; pede a senha da chave quando ela é protegida.
async fn try_key_files(
    handle: &mut Handle<Client>,
    term: &SharedTerm,
    target: &SshTarget,
    user: &str,
    hash: Option<HashAlg>,
) -> Result<bool, Fail> {
    for path in identity_files(target) {
        let key = match keys::load_secret_key(&path, None) {
            Ok(key) => Some(key),
            Err(keys::Error::KeyIsEncrypted) => {
                let mut found = None;
                for _ in 0..3 {
                    let question = format!("Senha da chave {}: ", path.display());
                    let Some(pass) = term.lock().await.ask(&question, false).await else {
                        return Err(Fail::cancelled());
                    };
                    if pass.is_empty() {
                        break;
                    }
                    match keys::load_secret_key(&path, Some(&pass)) {
                        Ok(key) => {
                            found = Some(key);
                            break;
                        }
                        Err(_) => term.lock().await.print("Senha incorreta.\n"),
                    }
                }
                found
            }
            Err(e) => {
                if target.identity_file.is_some() {
                    term.lock().await.print(&format!(
                        "{RED}Não foi possível ler a chave {}: {e}{RESET}\n",
                        path.display()
                    ));
                }
                None
            }
        };
        let Some(key) = key else { continue };
        let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
        if let Ok(AuthResult::Success) = handle.authenticate_publickey(user, key).await {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Pergunta se guarda a senha no cofre, depois de um login que deu certo.
async fn offer_save(term: &SharedTerm, entry: &keyring::Entry, pass: &str) {
    let mut term = term.lock().await;
    if term
        .confirm("Salvar a senha no cofre do sistema? (s/n) ")
        .await
        == Some(true)
    {
        match entry.set_password(pass) {
            Ok(()) => term.print(&format!("{DIM}Senha salva no cofre.{RESET}\n")),
            Err(e) => term.print(&format!(
                "{RED}Não foi possível salvar no cofre: {e}{RESET}\n"
            )),
        }
    }
}

fn vault(target: &SshTarget, options: &Options) -> Option<keyring::Entry> {
    if options.isolated {
        None
    } else {
        keyring_entry(target)
    }
}

async fn try_password(
    handle: &mut Handle<Client>,
    term: &SharedTerm,
    target: &SshTarget,
    user: &str,
    options: &Options,
) -> Result<bool, Fail> {
    let entry = vault(target, options);
    if let Some(saved) = entry.as_ref().and_then(|e| e.get_password().ok()) {
        match handle.authenticate_password(user, saved).await {
            Ok(AuthResult::Success) => return Ok(true),
            Ok(_) => term
                .lock()
                .await
                .print("A senha salva no cofre não foi aceita.\n"),
            Err(e) => return Err(Fail::lost(e)),
        }
    }

    let question = format!("Senha de {}: ", target.label());
    for attempt in 0..3 {
        let Some(pass) = term.lock().await.ask(&question, false).await else {
            return Err(Fail::cancelled());
        };
        match handle.authenticate_password(user, pass.clone()).await {
            Ok(AuthResult::Success) => {
                if let Some(entry) = &entry {
                    offer_save(term, entry, &pass).await;
                }
                return Ok(true);
            }
            Ok(AuthResult::Failure { .. }) => {
                if attempt < 2 {
                    term.lock().await.print("Senha incorreta, tente de novo.\n");
                }
            }
            Err(e) => return Err(Fail::lost(e)),
        }
    }
    Ok(false)
}

/// Login em que o servidor faz as perguntas (comum com PAM, códigos de 2 fatores etc.).
async fn try_keyboard_interactive(
    handle: &mut Handle<Client>,
    term: &SharedTerm,
    target: &SshTarget,
    user: &str,
    options: &Options,
) -> Result<bool, Fail> {
    let entry = vault(target, options);
    // A senha do cofre responde a primeira pergunta escondida que vier sozinha.
    let mut saved = entry.as_ref().and_then(|e| e.get_password().ok());
    for attempt in 0..3 {
        let mut typed: Option<String> = None;
        let mut reply = handle
            .authenticate_keyboard_interactive_start(user, None)
            .await
            .map_err(Fail::lost)?;
        loop {
            match reply {
                KeyboardInteractiveAuthResponse::Success => {
                    if let (Some(entry), Some(pass)) = (&entry, &typed) {
                        offer_save(term, entry, pass).await;
                    }
                    return Ok(true);
                }
                KeyboardInteractiveAuthResponse::Failure { .. } => break,
                KeyboardInteractiveAuthResponse::InfoRequest {
                    name,
                    instructions,
                    prompts,
                } => {
                    let mut answers = Vec::with_capacity(prompts.len());
                    {
                        let mut term = term.lock().await;
                        for text in [&name, &instructions] {
                            if !text.trim().is_empty() {
                                term.print(&format!("{}\n", text.trim_end()));
                            }
                        }
                        let single = prompts.len() == 1;
                        for prompt in &prompts {
                            if single
                                && !prompt.echo
                                && let Some(pass) = saved.take()
                            {
                                answers.push(pass);
                                continue;
                            }
                            let Some(answer) = term.ask(&prompt.prompt, prompt.echo).await else {
                                return Err(Fail::cancelled());
                            };
                            if single && !prompt.echo {
                                typed = Some(answer.clone());
                            }
                            answers.push(answer);
                        }
                    }
                    reply = handle
                        .authenticate_keyboard_interactive_respond(answers)
                        .await
                        .map_err(Fail::lost)?;
                }
            }
        }
        if attempt < 2 {
            term.lock().await.print("Acesso negado, tente de novo.\n");
        }
    }
    Ok(false)
}

/// Por que a conexão não abriu (ou caiu).
struct Fail {
    message: String,
    /// Falha de rede: vale tentar de novo ao reconectar.
    retry: bool,
}

impl Fail {
    fn fatal(message: impl Into<String>) -> Self {
        Fail {
            message: message.into(),
            retry: false,
        }
    }

    fn network(message: impl Into<String>) -> Self {
        Fail {
            message: message.into(),
            retry: true,
        }
    }

    fn lost(e: impl std::fmt::Display) -> Self {
        Fail::network(format!("A conexão caiu: {e}"))
    }

    fn cancelled() -> Self {
        Fail::fatal("Conexão cancelada.")
    }
}

/// Autentica numa conexão já aberta, só com os métodos que o servidor aceita.
async fn authenticate(
    handle: &mut Handle<Client>,
    term: &SharedTerm,
    target: &SshTarget,
    options: &Options,
) -> Result<(), Fail> {
    use russh::MethodKind;

    let user = target.user();
    let methods = match handle.authenticate_none(&user).await {
        Ok(AuthResult::Success) => return Ok(()),
        Ok(AuthResult::Failure {
            remaining_methods, ..
        }) => remaining_methods,
        Err(e) => return Err(Fail::lost(e)),
    };
    let hash = handle
        .best_supported_rsa_hash()
        .await
        .map_err(Fail::lost)?
        .flatten();

    if methods.contains(&MethodKind::PublicKey)
        && ((!options.isolated && agent_identities(handle, &user, hash).await)
            || try_key_files(handle, term, target, &user, hash).await?)
    {
        return Ok(());
    }
    if methods.contains(&MethodKind::Password) {
        if try_password(handle, term, target, &user, options).await? {
            return Ok(());
        }
    } else if methods.contains(&MethodKind::KeyboardInteractive)
        && try_keyboard_interactive(handle, term, target, &user, options).await?
    {
        return Ok(());
    }
    Err(Fail::fatal(format!(
        "Acesso negado para {}.",
        target.label()
    )))
}

/// Liga e autentica cada salto até o destino. O primeiro da lista é o mais
/// de fora (o único com conexão TCP direta); cada um seguinte passa pelo anterior.
async fn connect_chain(
    target: &SshTarget,
    term: &SharedTerm,
    options: &Options,
) -> Result<Vec<Handle<Client>>, Fail> {
    let mut hops = vec![target];
    while let Some(jump) = &hops.last().unwrap().jump {
        if hops.len() > MAX_JUMPS {
            return Err(Fail::fatal("Saltos demais (ProxyJump em círculo?)."));
        }
        hops.push(jump);
    }
    hops.reverse();

    let config = Arc::new(client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        ..Default::default()
    });
    let mut handles: Vec<Handle<Client>> = Vec::new();
    for hop in hops {
        let port = hop.port();
        let via = handles
            .last()
            .map(|_| " (pelo salto anterior)")
            .unwrap_or_default();
        term.lock().await.print(&format!(
            "{DIM}Conectando a {}{via}...{RESET}\n",
            hop.label()
        ));
        let client = Client {
            host: hop.host.clone(),
            port,
            known_hosts: options.known_hosts.clone(),
            term: Arc::clone(term),
            accepted: None,
            forwards: Arc::clone(&options.forwards),
        };
        let connected = match handles.last() {
            None => {
                let connecting = client::connect(config.clone(), (hop.host.as_str(), port), client);
                tokio::time::timeout(CONNECT_TIMEOUT, connecting).await
            }
            Some(previous) => {
                let channel = previous
                    .channel_open_direct_tcpip(hop.host.clone(), port.into(), "127.0.0.1", 0)
                    .await
                    .map_err(|e| {
                        Fail::network(format!(
                            "O salto não conseguiu abrir caminho até {}:{port}: {e}",
                            hop.host
                        ))
                    })?;
                let connecting =
                    client::connect_stream(config.clone(), channel.into_stream(), client);
                tokio::time::timeout(CONNECT_TIMEOUT, connecting).await
            }
        };
        let mut handle = match connected {
            Err(_) => {
                return Err(Fail::network(format!(
                    "Sem resposta de {}:{port}.",
                    hop.host
                )));
            }
            Ok(Err(russh::Error::UnknownKey)) => return Err(Fail::fatal("Conexão recusada.")),
            Ok(Err(e)) => {
                return Err(Fail::network(format!(
                    "Não foi possível conectar a {}:{port}: {e}",
                    hop.host
                )));
            }
            Ok(Ok(handle)) => handle,
        };
        authenticate(&mut handle, term, hop, options).await?;
        handles.push(handle);
    }
    Ok(handles)
}

/// O que se descobriu do servidor por um canal separado (não aparece no terminal).
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    /// "ubuntu", "debian", "alpine", "macos", "windows", "freebsd", "linux"…
    pub os: String,
    pub os_version: String,
    /// Tem `docker` (ou `podman`) no PATH do servidor.
    pub docker: bool,
}

/// Lê a saída de `uname -s; cat /etc/os-release` (ou do `ver` do Windows).
pub fn parse_remote_info(output: &str) -> Option<RemoteInfo> {
    let mut lines = output.lines().map(str::trim).filter(|l| !l.is_empty());
    let first = lines.next()?;
    if first.to_lowercase().contains("windows") {
        let version = first
            .split("Version ")
            .nth(1)
            .map(|v| v.trim_end_matches(']').to_string())
            .unwrap_or_default();
        return Some(RemoteInfo {
            os: "windows".into(),
            os_version: version,
            docker: false,
        });
    }
    let field = |key: &str| {
        output.lines().find_map(|l| {
            l.trim()
                .strip_prefix(key)
                .and_then(|v| v.strip_prefix('='))
                .map(|v| v.trim().trim_matches('"').to_string())
        })
    };
    let os = match first {
        "Darwin" => "macos".to_string(),
        "FreeBSD" | "OpenBSD" | "NetBSD" => first.to_lowercase(),
        "Linux" => field("ID")
            .filter(|id| !id.is_empty())
            .unwrap_or_else(|| "linux".into()),
        _ => return None,
    };
    Some(RemoteInfo {
        os,
        os_version: field("VERSION_ID").unwrap_or_default(),
        docker: false,
    })
}

/// Roda um comando num canal à parte e devolve a saída (até 64 KB).
async fn exec_output(handle: &Handle<Client>, command: &str) -> Option<String> {
    let mut channel = handle.channel_open_session().await.ok()?;
    channel.exec(true, command).await.ok()?;
    let mut out = Vec::new();
    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::Data { data } => {
                out.extend_from_slice(&data);
                if out.len() > 64 * 1024 {
                    break;
                }
            }
            ChannelMsg::Close | ChannelMsg::Eof => break,
            _ => {}
        }
    }
    Some(String::from_utf8_lossy(&out).into_owned())
}

/// Roda `command` no canal e junta a saída (até 8 MiB), com o código de saída.
async fn collect_exec(
    mut channel: Channel<Msg>,
    request: ExecRequest,
) -> Result<ExecOutput, String> {
    channel
        .exec(true, request.command.as_str())
        .await
        .map_err(|e| format!("O servidor recusou o comando: {e}"))?;
    if !request.stdin.is_empty() {
        channel
            .data_bytes(request.stdin)
            .await
            .map_err(|e| format!("Não foi possível enviar os dados: {e}"))?;
    }
    channel
        .eof()
        .await
        .map_err(|e| format!("Não foi possível enviar os dados: {e}"))?;
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let mut code = None;
    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::Data { data } => {
                if out.len() + data.len() > EXEC_LIMIT {
                    return Err("A saída passou de 512 MiB.".into());
                }
                out.extend_from_slice(&data);
            }
            ChannelMsg::ExtendedData { data, .. } if err.len() < 64 * 1024 => {
                err.extend_from_slice(&data)
            }
            ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    Ok(ExecOutput {
        code,
        stdout: out,
        stderr: String::from_utf8_lossy(&err).into_owned(),
    })
}

async fn detect_os(handle: &Handle<Client>) -> Option<RemoteInfo> {
    let unix = exec_output(handle, "uname -s; cat /etc/os-release 2>/dev/null").await;
    if let Some(info) = unix.as_deref().and_then(parse_remote_info) {
        let docker = exec_output(handle, "command -v docker || command -v podman").await;
        let docker = docker.is_some_and(|path| path.trim().starts_with('/'));
        return Some(RemoteInfo { docker, ..info });
    }
    // OpenSSH no Windows: não tem uname.
    let windows = exec_output(handle, "cmd /c ver").await?;
    parse_remote_info(&windows)
}

/// Resultado do botão "Testar conexão".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub ok: bool,
    /// Uma frase para a tela.
    pub message: String,
    /// O que a conexão escreveu (sem cores), para quem quiser ver os detalhes.
    pub detail: String,
    pub millis: u64,
    pub info: Option<RemoteInfo>,
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            // CSI: ESC [ ... letra
            if chars.next() == Some('[') {
                for c in chars.by_ref() {
                    if c.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else if c != '\r' {
            out.push(c);
        }
    }
    out
}

/// Conecta e autentica sem terminal: nada é perguntado. Se o servidor ainda não é conhecido
/// ou pede uma senha que não está no cofre, o teste para e diz o que falta.
pub async fn test_connection(target: SshTarget, options: Options) -> TestResult {
    let (tx, rx) = mpsc::channel();
    let term = Arc::new(Mutex::new(Term {
        out: tx,
        rx: None,
        cols: 80,
        rows: 24,
    }));
    let started = std::time::Instant::now();
    let result = tokio::time::timeout(
        CONNECT_TIMEOUT + Duration::from_secs(10),
        connect_chain(&target, &term, &options),
    )
    .await;
    let mut info = None;
    if let Ok(Ok(handles)) = &result {
        let handle = handles.last().expect("a cadeia tem pelo menos o destino");
        info = tokio::time::timeout(Duration::from_secs(10), detect_os(handle))
            .await
            .ok()
            .flatten();
        for handle in handles.iter().rev() {
            let _ = handle
                .disconnect(Disconnect::ByApplication, "", "pt-BR")
                .await;
        }
    }
    let millis = started.elapsed().as_millis() as u64;
    let mut log = String::new();
    while let Ok(bytes) = rx.try_recv() {
        log.push_str(&String::from_utf8_lossy(&bytes));
    }
    let detail = strip_ansi(&log).trim().to_string();
    let (ok, message) = match result {
        Ok(Ok(_)) => (
            true,
            format!("Conectou e entrou como {} em {millis} ms.", target.user()),
        ),
        Err(_) => (
            false,
            format!("Sem resposta de {} a tempo.", target.label()),
        ),
        Ok(Err(fail)) => (false, explain_test_failure(&fail.message, &detail)),
    };
    TestResult {
        ok,
        message,
        detail,
        millis,
        info,
    }
}

fn explain_test_failure(message: &str, detail: &str) -> String {
    if detail.contains("MUDOU") {
        return "A chave do servidor mudou desde a última vez. Veja os detalhes antes de confiar."
            .into();
    }
    if detail.contains("não pode ser confirmada") {
        return "O servidor respondeu, mas ainda não é conhecido. Conecte uma vez pelo terminal para conferir e aceitar a chave dele.".into();
    }
    if detail.contains("senha salva no cofre não foi aceita") {
        return "A senha salva no cofre não foi aceita. Conecte pelo terminal para digitar a nova."
            .into();
    }
    if message == Fail::cancelled().message {
        if detail.contains("Senha da chave") {
            return "O servidor respondeu e a chave privada tem senha. Use o agente SSH ou conecte pelo terminal.".into();
        }
        return "O servidor respondeu e pediu a senha. Conecte uma vez pelo terminal e salve a senha no cofre para o teste entrar sozinho.".into();
    }
    message.to_string()
}

/// Avisos da sessão para a interface.
#[derive(Debug, Clone, PartialEq)]
pub enum SshEvent {
    /// Sistema do servidor, descoberto depois de conectar.
    Info(RemoteInfo),
    /// "conectando", "conectado" ou "reconectando".
    State(&'static str),
}

/// Como a sessão terminou.
enum Ended {
    /// O shell remoto saiu (exit), com este código.
    Exit(u32),
    /// A aba foi fechada.
    Closed,
    /// A conexão caiu sem o shell sair.
    Lost,
}

/// Conecta, autentica e roda o shell remoto. Se a conexão cair, tenta de novo.
/// Devolve o código de saída do shell, ou [`FAILED`] se não conseguiu abrir.
pub async fn run(
    target: SshTarget,
    out: mpsc::Sender<Vec<u8>>,
    rx: UnboundedReceiver<Cmd>,
    cols: u16,
    rows: u16,
    options: Options,
    on_event: impl Fn(SshEvent) + Send + Sync + 'static,
) -> u32 {
    let term = Arc::new(Mutex::new(Term {
        out: out.clone(),
        rx: Some(rx),
        cols,
        rows,
    }));
    let mut retries = 0u32;
    let mut was_connected = false;
    loop {
        on_event(SshEvent::State("conectando"));
        let fail = match session(&target, &term, &out, &options, &on_event).await {
            Ok(Ended::Exit(code)) => return code,
            Ok(Ended::Closed) => return 0,
            Ok(Ended::Lost) => {
                was_connected = true;
                retries = 0;
                Fail::network("A conexão caiu.")
            }
            Err(fail) => fail,
        };
        let _ = out.send(format!("\r\n{RED}{}{RESET}\r\n", fail.message).into_bytes());
        // Só reconecta o que já esteve conectado e caiu por falha de rede.
        if !(was_connected && fail.retry) || retries >= MAX_RETRIES {
            return FAILED;
        }
        let delay = options.retry_delay(retries);
        retries += 1;
        on_event(SshEvent::State("reconectando"));
        if !term.lock().await.wait_retry(delay).await {
            return FAILED;
        }
    }
}

async fn session(
    target: &SshTarget,
    term: &SharedTerm,
    out: &mpsc::Sender<Vec<u8>>,
    options: &Options,
    on_event: &(impl Fn(SshEvent) + Send + Sync),
) -> Result<Ended, Fail> {
    let handles = connect_chain(target, term, options).await?;
    let handle = handles.last().expect("a cadeia tem pelo menos o destino");

    let (cols, rows) = {
        let term = term.lock().await;
        (term.cols, term.rows)
    };
    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(|e| Fail::network(format!("O servidor não abriu a sessão: {e}")))?;
    channel
        .request_pty(false, "xterm-256color", cols.into(), rows.into(), 0, 0, &[])
        .await
        .map_err(Fail::lost)?;
    match &target.command {
        Some(command) => channel
            .exec(true, command.as_str())
            .await
            .map_err(Fail::lost)?,
        None => channel.request_shell(true).await.map_err(Fail::lost)?,
    }
    on_event(SshEvent::State("conectado"));

    // Túneis remotos que já existiam (reconexão): pede as portas de novo.
    let again: Vec<(String, u32)> = options
        .forwards
        .lock()
        .unwrap()
        .iter()
        .map(|(port, t)| (t.bind.clone(), *port))
        .collect();
    for (bind, port) in again {
        if handle.tcpip_forward(bind, port).await.is_err() {
            term.lock().await.print(&format!(
                "{DIM}O servidor não voltou a escutar na porta {port} do túnel.{RESET}\n"
            ));
        }
    }

    // Sistema do servidor, em paralelo, sem atrasar o shell.
    let detect = detect_os(handle);
    tokio::pin!(detect);
    let mut detecting = true;

    let mut rx = term.lock().await.rx.take().ok_or_else(Fail::cancelled)?;
    let mut code = None;
    let ended = loop {
        tokio::select! {
            info = &mut detect, if detecting => {
                detecting = false;
                if let Some(info) = info {
                    on_event(SshEvent::Info(info));
                }
            }
            msg = channel.wait() => match msg {
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    if out.send(data.to_vec()).is_err() {
                        break Ended::Closed;
                    }
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => code = Some(exit_status),
                Some(ChannelMsg::ExitSignal { .. }) => code = code.or(Some(FAILED)),
                // Sem código de saída, o shell não saiu: a conexão caiu.
                Some(ChannelMsg::Close) | None => break code.map_or(Ended::Lost, Ended::Exit),
                Some(_) => {}
            },
            cmd = rx.recv() => match cmd {
                Some(Cmd::Input(bytes)) => {
                    if channel.data_bytes(bytes).await.is_err() {
                        break Ended::Lost;
                    }
                }
                Some(Cmd::Resize(cols, rows)) => {
                    let mut term = term.lock().await;
                    term.cols = cols;
                    term.rows = rows;
                    let _ = channel.window_change(cols.into(), rows.into(), 0, 0).await;
                }
                Some(Cmd::Exec(request, reply)) => {
                    match handle.channel_open_session().await {
                        Ok(ch) => {
                            tokio::spawn(async move {
                                let _ = reply.send(collect_exec(ch, request).await);
                            });
                        }
                        Err(e) => {
                            let _ = reply.send(Err(format!("O servidor não abriu o canal: {e}")));
                        }
                    }
                }
                Some(Cmd::Subsystem(name, reply)) => {
                    let opened = match handle.channel_open_session().await {
                        Ok(ch) => match ch.request_subsystem(true, name.as_str()).await {
                            Ok(()) => Ok(ch),
                            Err(e) => Err(format!("O servidor não aceitou {name}: {e}")),
                        },
                        Err(e) => Err(format!("O servidor não abriu o canal: {e}")),
                    };
                    let _ = reply.send(opened);
                }
                Some(Cmd::DirectTcpip(host, port, reply)) => {
                    let opened = handle
                        .channel_open_direct_tcpip(host.as_str(), port.into(), "127.0.0.1", 0)
                        .await
                        .map_err(|e| explain_open(&e, &host, port));
                    let _ = reply.send(opened);
                }
                Some(Cmd::Forward(bind, port, reply)) => {
                    let done = handle
                        .tcpip_forward(bind, port)
                        .await
                        .map(|_| ())
                        .map_err(|_| format!("O servidor não aceitou escutar na porta {port} (porta em uso ou túneis desligados no sshd)."));
                    let _ = reply.send(done);
                }
                Some(Cmd::Unforward(bind, port)) => {
                    let _ = handle.cancel_tcpip_forward(bind, port).await;
                }
                Some(Cmd::Close) | None => break Ended::Closed,
            },
        }
    };
    // Devolve a entrada ao terminal, para as perguntas de uma reconexão.
    term.lock().await.rx = Some(rx);
    for handle in handles.iter().rev() {
        let _ = handle
            .disconnect(Disconnect::ByApplication, "", "pt-BR")
            .await;
    }
    Ok(ended)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_remote_system() {
        let ubuntu = "Linux\nPRETTY_NAME=\"Ubuntu 24.04 LTS\"\nID=ubuntu\nVERSION_ID=\"24.04\"\n";
        assert_eq!(
            parse_remote_info(ubuntu),
            Some(RemoteInfo {
                os: "ubuntu".into(),
                os_version: "24.04".into(),
                docker: false,
            })
        );
        assert_eq!(parse_remote_info("Darwin\n").unwrap().os, "macos");
        assert_eq!(parse_remote_info("Linux\n").unwrap().os, "linux");
        assert_eq!(parse_remote_info("FreeBSD\n").unwrap().os, "freebsd");
        let windows = "\r\nMicrosoft Windows [Version 10.0.26100.1]\r\n";
        assert_eq!(
            parse_remote_info(windows),
            Some(RemoteInfo {
                os: "windows".into(),
                os_version: "10.0.26100.1".into(),
                docker: false,
            })
        );
        assert_eq!(parse_remote_info("sh: uname: not found"), None);
        assert_eq!(parse_remote_info(""), None);
    }

    #[test]
    fn retry_delay_doubles_up_to_30s() {
        let options = Options::default();
        assert_eq!(options.retry_delay(0), Duration::from_secs(2));
        assert_eq!(options.retry_delay(1), Duration::from_secs(4));
        assert_eq!(options.retry_delay(10), Duration::from_secs(30));
    }
}

/// Contra o servidor de teste de `dev/ssh-teste` (127.0.0.1:2222 e :2223):
/// `cargo test -- --ignored ssh_live --nocapture --test-threads 1`
#[cfg(test)]
mod live {
    use super::*;
    use std::sync::Mutex as StdMutex;

    fn test_key() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.tools/ssh-teste/chave-teste")
    }

    fn target(port: u16, identity_file: Option<PathBuf>) -> SshTarget {
        SshTarget {
            host: "127.0.0.1".into(),
            port: Some(port),
            user: Some("hydra".into()),
            identity_file,
            jump: None,
            command: None,
        }
    }

    struct Run {
        tx: UnboundedSender<Cmd>,
        out: mpsc::Receiver<Vec<u8>>,
        text: String,
        info: Arc<StdMutex<Option<RemoteInfo>>>,
        task: tokio::task::JoinHandle<u32>,
    }

    impl Run {
        fn start(target: SshTarget, known_hosts: PathBuf) -> Self {
            let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
            let (out_tx, out) = mpsc::channel();
            let options = Options {
                known_hosts: Some(known_hosts),
                isolated: true,
                retry_base: Some(Duration::from_millis(500)),
                forwards: Default::default(),
            };
            let info = Arc::new(StdMutex::new(None));
            let seen = Arc::clone(&info);
            let task = tokio::spawn(run(target, out_tx, rx, 100, 30, options, move |event| {
                if let SshEvent::Info(i) = event {
                    *seen.lock().unwrap() = Some(i);
                }
            }));
            Run {
                tx,
                out,
                text: String::new(),
                info,
                task,
            }
        }

        async fn wait_for(&mut self, needle: &str) {
            let deadline = std::time::Instant::now() + Duration::from_secs(20);
            while !self.text.contains(needle) {
                assert!(
                    std::time::Instant::now() < deadline,
                    "esperava {needle:?}, veio:\n{}",
                    self.text
                );
                while let Ok(bytes) = self.out.try_recv() {
                    self.text.push_str(&String::from_utf8_lossy(&bytes));
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }

        /// Esquece o que já saiu, para esperar algo que aparece de novo (o prompt).
        fn clear(&mut self) {
            while self.out.try_recv().is_ok() {}
            self.text.clear();
        }

        fn send(&self, text: &str) {
            self.tx.send(Cmd::Input(text.as_bytes().to_vec())).unwrap();
        }
    }

    fn temp_known_hosts(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("hydra-known-hosts-{name}"));
        let _ = std::fs::remove_file(&path);
        path
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_test_button() {
        let known = temp_known_hosts("botao");
        let options = || Options {
            known_hosts: Some(known.clone()),
            isolated: true,
            ..Default::default()
        };
        // Servidor desconhecido: não pergunta, só avisa.
        let r = test_connection(target(2222, Some(test_key())), options()).await;
        assert!(!r.ok);
        assert!(r.message.contains("ainda não é conhecido"), "{r:?}");
        assert!(r.detail.contains("SHA256:"), "{r:?}");

        // Depois de aceitar a chave (como no terminal), entra pela chave privada.
        let mut run = Run::start(target(2222, Some(test_key())), known.clone());
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;
        run.tx.send(Cmd::Close).unwrap();
        run.task.await.unwrap();
        let r = test_connection(target(2222, Some(test_key())), options()).await;
        assert!(r.ok, "{r:?}");
        assert!(r.info.is_some(), "{r:?}");

        // Sem chave e sem senha no cofre: diz que precisa da senha.
        let r = test_connection(target(2222, Some(PathBuf::from("nao-existe"))), options()).await;
        assert!(!r.ok);
        assert!(
            r.message.contains("senha") || r.message.contains("Acesso negado"),
            "{r:?}"
        );

        // Porta fechada.
        let r = test_connection(target(2299, None), options()).await;
        assert!(!r.ok);
        assert!(r.message.contains("Não foi possível conectar"), "{r:?}");
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_exec_and_command() {
        let known = temp_known_hosts("exec");
        let mut run = Run::start(target(2222, Some(test_key())), known.clone());
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;
        let (reply, answer) = oneshot::channel();
        run.tx
            .send(Cmd::Exec("echo fora; echo erro >&2; exit 3".into(), reply))
            .unwrap();
        let output = answer.await.unwrap().unwrap();
        assert_eq!(output.code, Some(3));
        assert_eq!(String::from_utf8_lossy(&output.stdout), "fora\n");
        assert_eq!(output.stderr, "erro\n");
        // Com entrada e saída binária.
        let (reply, answer) = oneshot::channel();
        let request = ExecRequest {
            command: "cat".into(),
            stdin: vec![0, 159, 255, 10],
        };
        run.tx.send(Cmd::Exec(request, reply)).unwrap();
        assert_eq!(answer.await.unwrap().unwrap().stdout, vec![0, 159, 255, 10]);
        assert!(!run.text.contains("fora"), "o comando apareceu no terminal");
        run.tx.send(Cmd::Close).unwrap();
        run.task.await.unwrap();

        // Comando no lugar do shell, com terminal.
        let mut with_command = target(2222, Some(test_key()));
        with_command.command = Some("tty; exit 5".into());
        let mut run = Run::start(with_command, known);
        run.wait_for("/dev/pts").await;
        assert_eq!(run.task.await.unwrap(), 5);
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_sftp_on_same_connection() {
        use russh_sftp::client::SftpSession;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let known = temp_known_hosts("sftp");
        let mut run = Run::start(target(2222, Some(test_key())), known);
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;
        let (reply, answer) = oneshot::channel();
        run.tx.send(Cmd::Subsystem("sftp".into(), reply)).unwrap();
        let channel = answer.await.unwrap().unwrap();
        let sftp = SftpSession::new(channel.into_stream()).await.unwrap();
        let home = sftp.canonicalize(".").await.unwrap();
        let dir = format!("{home}/hydra-sftp-teste");
        let _ = sftp.remove_file(format!("{dir}/a.bin")).await;
        let _ = sftp.remove_dir(dir.clone()).await;
        sftp.create_dir(dir.clone()).await.unwrap();
        let data: Vec<u8> = (0..700_000u32).map(|i| (i % 251) as u8).collect();
        let mut f = sftp.create(format!("{dir}/a.bin")).await.unwrap();
        f.write_all(&data).await.unwrap();
        f.shutdown().await.unwrap();
        let mut back = Vec::new();
        sftp.open(format!("{dir}/a.bin"))
            .await
            .unwrap()
            .read_to_end(&mut back)
            .await
            .unwrap();
        assert_eq!(back, data);
        let names: Vec<String> = sftp
            .read_dir(dir.clone())
            .await
            .unwrap()
            .map(|e| e.file_name())
            .collect();
        assert!(names.contains(&"a.bin".to_string()));
        sftp.remove_file(format!("{dir}/a.bin")).await.unwrap();
        sftp.remove_dir(dir).await.unwrap();
        // O terminal continua funcionando na mesma conexão.
        run.clear();
        run.send("echo ainda-$((1+1))\r");
        run.wait_for("ainda-2").await;
        run.tx.send(Cmd::Close).unwrap();
        run.task.await.unwrap();
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_key_shell_and_os() {
        let known = temp_known_hosts("key");
        let mut run = Run::start(target(2222, Some(test_key())), known.clone());
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;
        run.tx.send(Cmd::Resize(120, 40)).unwrap();
        run.send("echo hydra-$((20+22)); stty size\r");
        run.wait_for("hydra-42").await;
        run.wait_for("40 120").await;
        let info = run
            .info
            .lock()
            .unwrap()
            .clone()
            .expect("sistema não detectado");
        assert_eq!(info.os, "alpine");
        assert!(!info.docker, "o servidor de teste não tem docker");
        assert!(info.os_version.starts_with("3.21"), "{info:?}");
        assert!(
            !run.text.contains("os-release"),
            "a detecção apareceu no terminal"
        );
        run.send("exit 7\r");
        assert_eq!(run.task.await.unwrap(), 7);

        // Segunda vez: o servidor já é conhecido, não pergunta.
        let mut run = Run::start(target(2222, Some(test_key())), known);
        run.wait_for("$ ").await;
        assert!(!run.text.contains("(sim/não)"));
        run.tx.send(Cmd::Close).unwrap();
        assert_eq!(run.task.await.unwrap(), 0);
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_password() {
        let known = temp_known_hosts("password");
        let mut run = Run::start(target(2222, Some(PathBuf::from("nao-existe"))), known);
        run.wait_for("(sim/não)").await;
        run.send("s\r");
        run.wait_for("Senha de hydra@127.0.0.1:2222: ").await;
        run.send("errada\r");
        run.wait_for("Senha incorreta").await;
        run.send("hydra-teste\r");
        run.wait_for("$ ").await;
        assert!(
            !run.text.contains("hydra-teste"),
            "a senha apareceu na tela"
        );
        run.send("exit\r");
        assert_eq!(run.task.await.unwrap(), 0);
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_keyboard_interactive() {
        let known = temp_known_hosts("kbd");
        let mut run = Run::start(target(2223, None), known);
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("assword").await;
        run.send("hydra-teste\r");
        run.wait_for("$ ").await;
        assert!(
            !run.text.contains("hydra-teste"),
            "a senha apareceu na tela"
        );
        run.send("exit\r");
        assert_eq!(run.task.await.unwrap(), 0);
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_proxy_jump() {
        // Entra pela 2222 e, de lá, vai à porta 22 do próprio container.
        let known = temp_known_hosts("jump");
        let mut destination = target(22, Some(test_key()));
        destination.jump = Some(Box::new(target(2222, Some(test_key()))));
        let mut run = Run::start(destination, known);
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("pelo salto anterior").await;
        run.wait_for("(sim/não) ").await;
        run.clear();
        run.send("sim\r");
        run.wait_for("$ ").await;
        run.send("echo via-$SSH_CONNECTION\r");
        // A conexão do destino vem de dentro do container, não do Windows.
        run.wait_for("via-127.0.0.1").await;
        run.send("exit\r");
        assert_eq!(run.task.await.unwrap(), 0);
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_reconnects_after_drop() {
        let known = temp_known_hosts("reconnect");
        let mut run = Run::start(target(2222, Some(test_key())), known);
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;
        let restart = std::process::Command::new("docker")
            .args(["restart", "-t", "0", "hydra-ssh-teste"])
            .status()
            .unwrap();
        assert!(restart.success());
        run.wait_for("Reconectando").await;
        run.clear();
        run.wait_for("$ ").await;
        run.send("echo de-volta\r");
        run.wait_for("de-volta").await;
        run.send("exit\r");
        assert_eq!(run.task.await.unwrap(), 0);
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_changed_key_is_refused() {
        let known = temp_known_hosts("changed");
        // Uma chave ed25519 qualquer no lugar da do servidor.
        let fake =
            keys::PrivateKey::from(keys::ssh_key::private::Ed25519Keypair::from_seed(&[7; 32]));
        keys::known_hosts::learn_known_hosts_path("127.0.0.1", 2222, fake.public_key(), &known)
            .unwrap();
        let mut run = Run::start(target(2222, Some(test_key())), known);
        run.wait_for("MUDOU").await;
        assert_eq!(run.task.await.unwrap(), FAILED);
    }
    /// Requisição HTTP pela conexão SSH: um "servidor" de uma linha com nc dentro do container.
    #[tokio::test]
    #[ignore]
    async fn ssh_live_http_via() {
        let mut run = Run::start(target(2222, Some(test_key())), temp_known_hosts("http-via"));
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;
        run.send("nc -lk -p 8088 -e sh -c 'read l; printf \"HTTP/1.1 200 OK\\r\\nContent-Length: 6\\r\\nConnection: close\\r\\n\\r\\ninterno\"' &\r");

        tokio::time::sleep(Duration::from_millis(800)).await;
        let pending = StdMutex::new(HashMap::new());
        let cfg = crate::config::HttpConfig::default();
        for url in ["http://127.0.0.1:8088/saude", "http://localhost:8088/saude"] {
            let request: crate::requests::HttpRequest =
                serde_json::from_value(serde_json::json!({"method": "get", "url": url})).unwrap();
            let r = crate::requests::perform(
                &pending,
                "v".into(),
                request,
                None,
                &cfg,
                None,
                Some(run.tx.clone()),
            )
            .await
            .unwrap_or_else(|e| panic!("{url}: {e}"));
            assert_eq!(r.status, 200, "{url}");
            assert_eq!(r.body, "intern", "{url}");
        }
        let request: crate::requests::HttpRequest = serde_json::from_value(
            serde_json::json!({"method": "get", "url": "http://127.0.0.1:1/"}),
        )
        .unwrap();
        let err = crate::requests::perform(
            &pending,
            "v".into(),
            request,
            None,
            &cfg,
            None,
            Some(run.tx.clone()),
        )
        .await
        .unwrap_err();
        assert!(
            err.contains("O servidor SSH não chegou em 127.0.0.1:1"),
            "{err}"
        );
        run.send("kill %1; exit\r");
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_tunnels() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let known = temp_known_hosts("tuneis");
        let forwards = Forwards::default();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let (out_tx, out) = mpsc::channel();
        let options = Options {
            known_hosts: Some(known),
            isolated: true,
            retry_base: Some(Duration::from_millis(500)),
            forwards: Arc::clone(&forwards),
        };
        let task = tokio::spawn(run(
            target(2222, Some(test_key())),
            out_tx,
            rx,
            100,
            30,
            options,
            |_| {},
        ));
        let mut run = Run {
            tx,
            out,
            text: String::new(),
            info: Arc::new(StdMutex::new(None)),
            task,
        };
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;

        // Local: um canal até o sshd do próprio servidor responde com a versão.
        let (reply, answer) = oneshot::channel();
        run.tx
            .send(Cmd::DirectTcpip("127.0.0.1".into(), 22, reply))
            .unwrap();
        let channel = answer.await.unwrap().unwrap();
        let mut stream = channel.into_stream();
        let mut banner = [0u8; 7];
        stream.read_exact(&mut banner).await.unwrap();
        assert_eq!(&banner, b"SSH-2.0");
        drop(stream);
        // Destino que não existe: erro em palavras.
        let (reply, answer) = oneshot::channel();
        run.tx
            .send(Cmd::DirectTcpip("127.0.0.1".into(), 1, reply))
            .unwrap();
        let err = answer.await.unwrap().unwrap_err();
        assert!(err.contains("127.0.0.1:1"), "{err}");

        // Remoto: o servidor escuta na 9001 e manda para um eco aqui.
        let echo = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let echo_port = echo.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = echo.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 64];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let _ = s
                        .write_all(format!("eco:{}", String::from_utf8_lossy(&buf[..n])).as_bytes())
                        .await;
                });
            }
        });
        let traffic = Arc::new(Traffic::default());
        forwards.lock().unwrap().insert(
            9001,
            ForwardTarget {
                bind: "localhost".into(),
                host: "127.0.0.1".into(),
                port: echo_port,
                traffic: Arc::clone(&traffic),
            },
        );
        let (reply, answer) = oneshot::channel();
        run.tx
            .send(Cmd::Forward("localhost".into(), 9001, reply))
            .unwrap();
        answer.await.unwrap().unwrap();
        let (reply, answer) = oneshot::channel();
        run.tx
            .send(Cmd::Exec(
                "printf oi | nc -w 3 127.0.0.1 9001".into(),
                reply,
            ))
            .unwrap();
        let output = answer.await.unwrap().unwrap();
        assert_eq!(String::from_utf8_lossy(&output.stdout), "eco:oi");
        assert_eq!(traffic.total.load(Ordering::Relaxed), 1);
        assert_eq!(traffic.down.load(Ordering::Relaxed), 2);
        run.tx
            .send(Cmd::Unforward("localhost".into(), 9001))
            .unwrap();
        run.tx.send(Cmd::Close).unwrap();
        run.task.await.unwrap();
    }
}
