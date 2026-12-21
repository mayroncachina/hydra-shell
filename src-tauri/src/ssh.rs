// SPDX-License-Identifier: GPL-3.0-or-later
//! Sessões SSH com `russh`.
//!
//! Cada sessão é uma tarefa assíncrona que recebe comandos ([`Cmd`]) da
//! interface e manda a saída pelo mesmo canal de bytes das sessões locais.
//! As perguntas da conexão (confiar no servidor, senha, senha da chave)
//! acontecem dentro do próprio terminal, como no `ssh` do OpenSSH.
//!
//! Senhas e chaves ficam só aqui no Rust e no cofre do sistema. Nada disso
//! vai para a interface nem para os logs.

use russh::client::{self, AuthResult, Handle};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate};
use russh::{ChannelMsg, Disconnect};
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, mpsc};
use std::time::Duration;
use tokio::sync::Mutex;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};

/// Nome do serviço no cofre do sistema.
const KEYRING_SERVICE: &str = "Hydra Shell";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// Código de saída quando a conexão nem chega a abrir o shell (o mesmo do `ssh`).
pub const FAILED: u32 = 255;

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
}

/// Lado da sessão guardado junto das sessões locais.
pub struct SshHandle {
    pub tx: UnboundedSender<Cmd>,
    pub label: String,
}

/// Opções que os testes trocam; o app usa as padrão.
#[derive(Default)]
pub struct Options {
    /// Arquivo `known_hosts`. Padrão: `~/.ssh/known_hosts`.
    pub known_hosts: Option<PathBuf>,
    /// Não usa o agente nem o cofre (testes não mexem no que é do usuário).
    pub isolated: bool,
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
}

fn key_type(key: &PublicKey) -> String {
    key.algorithm()
        .as_str()
        .trim_start_matches("ssh-")
        .to_uppercase()
}

impl client::Handler for Client {
    type Error = russh::Error;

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
) -> Result<bool, String> {
    for path in identity_files(target) {
        let key = match keys::load_secret_key(&path, None) {
            Ok(key) => Some(key),
            Err(keys::Error::KeyIsEncrypted) => {
                let mut found = None;
                for _ in 0..3 {
                    let question = format!("Senha da chave {}: ", path.display());
                    let Some(pass) = term.lock().await.ask(&question, false).await else {
                        return Err("Conexão cancelada.".into());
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

async fn try_password(
    handle: &mut Handle<Client>,
    term: &SharedTerm,
    target: &SshTarget,
    user: &str,
    options: &Options,
) -> Result<bool, String> {
    let entry = if options.isolated {
        None
    } else {
        keyring_entry(target)
    };
    if let Some(saved) = entry.as_ref().and_then(|e| e.get_password().ok()) {
        match handle.authenticate_password(user, saved).await {
            Ok(AuthResult::Success) => return Ok(true),
            Ok(_) => term
                .lock()
                .await
                .print("A senha salva no cofre não foi aceita.\n"),
            Err(e) => return Err(e.to_string()),
        }
    }

    let question = format!("Senha de {}: ", target.label());
    for attempt in 0..3 {
        let Some(pass) = term.lock().await.ask(&question, false).await else {
            return Err("Conexão cancelada.".into());
        };
        match handle.authenticate_password(user, pass.clone()).await {
            Ok(AuthResult::Success) => {
                if let Some(entry) = &entry {
                    let mut term = term.lock().await;
                    if term
                        .confirm("Salvar a senha no cofre do sistema? (s/n) ")
                        .await
                        == Some(true)
                    {
                        match entry.set_password(&pass) {
                            Ok(()) => term.print(&format!("{DIM}Senha salva no cofre.{RESET}\n")),
                            Err(e) => term.print(&format!(
                                "{RED}Não foi possível salvar no cofre: {e}{RESET}\n"
                            )),
                        }
                    }
                }
                return Ok(true);
            }
            Ok(AuthResult::Failure {
                remaining_methods, ..
            }) => {
                if !remaining_methods.contains(&russh::MethodKind::Password) {
                    term.lock()
                        .await
                        .print("O servidor não aceita login por senha.\n");
                    return Ok(false);
                }
                if attempt < 2 {
                    term.lock().await.print("Senha incorreta, tente de novo.\n");
                }
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(false)
}

/// Conecta, autentica e roda o shell remoto até ele terminar.
/// Devolve o código de saída do shell, ou [`FAILED`] se nem chegou a abrir.
pub async fn run(
    target: SshTarget,
    out: mpsc::Sender<Vec<u8>>,
    rx: UnboundedReceiver<Cmd>,
    cols: u16,
    rows: u16,
    options: Options,
) -> u32 {
    let term = Arc::new(Mutex::new(Term {
        out: out.clone(),
        rx: Some(rx),
        cols,
        rows,
    }));
    match session(&target, &term, &out, &options).await {
        Ok(code) => code,
        Err(message) => {
            let _ = out.send(format!("{RED}{message}{RESET}\r\n").into_bytes());
            FAILED
        }
    }
}

async fn session(
    target: &SshTarget,
    term: &SharedTerm,
    out: &mpsc::Sender<Vec<u8>>,
    options: &Options,
) -> Result<u32, String> {
    let port = target.port();
    let user = target.user();
    term.lock()
        .await
        .print(&format!("{DIM}Conectando a {}...{RESET}\n", target.label()));

    let config = Arc::new(client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        ..Default::default()
    });
    let client = Client {
        host: target.host.clone(),
        port,
        known_hosts: options.known_hosts.clone(),
        term: Arc::clone(term),
        accepted: None,
    };
    let connecting = client::connect(config, (target.host.as_str(), port), client);
    let mut handle = match tokio::time::timeout(CONNECT_TIMEOUT, connecting).await {
        Err(_) => return Err(format!("Sem resposta de {}:{port}.", target.host)),
        Ok(Err(russh::Error::UnknownKey)) => return Err("Conexão recusada.".into()),
        Ok(Err(e)) => {
            return Err(format!(
                "Não foi possível conectar a {}:{port}: {e}",
                target.host
            ));
        }
        Ok(Ok(handle)) => handle,
    };

    let hash = handle
        .best_supported_rsa_hash()
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    let authenticated = (!options.isolated && agent_identities(&mut handle, &user, hash).await)
        || try_key_files(&mut handle, term, target, &user, hash).await?
        || try_password(&mut handle, term, target, &user, options).await?;
    if !authenticated {
        return Err(format!("Acesso negado para {}.", target.label()));
    }

    let (mut rx, cols, rows) = {
        let mut term = term.lock().await;
        let rx = term.rx.take().ok_or("Conexão cancelada.")?;
        (rx, term.cols, term.rows)
    };
    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("O servidor não abriu a sessão: {e}"))?;
    channel
        .request_pty(false, "xterm-256color", cols.into(), rows.into(), 0, 0, &[])
        .await
        .map_err(|e| e.to_string())?;
    channel
        .request_shell(true)
        .await
        .map_err(|e| e.to_string())?;

    let mut code = None;
    loop {
        tokio::select! {
            msg = channel.wait() => match msg {
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    if out.send(data.to_vec()).is_err() {
                        break;
                    }
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => code = Some(exit_status),
                Some(ChannelMsg::ExitSignal { .. }) => code = code.or(Some(FAILED)),
                Some(ChannelMsg::Close) | None => break,
                Some(_) => {}
            },
            cmd = rx.recv() => match cmd {
                Some(Cmd::Input(bytes)) => {
                    if channel.data_bytes(bytes).await.is_err() {
                        break;
                    }
                }
                Some(Cmd::Resize(cols, rows)) => {
                    let _ = channel.window_change(cols.into(), rows.into(), 0, 0).await;
                }
                Some(Cmd::Close) | None => break,
            },
        }
    }
    let _ = handle
        .disconnect(Disconnect::ByApplication, "", "pt-BR")
        .await;
    Ok(code.unwrap_or(0))
}

/// Contra o servidor de teste de `dev/ssh-teste` (rodando em 127.0.0.1:2222):
/// `cargo test -- --ignored ssh_live --nocapture`
#[cfg(test)]
mod live {
    use super::*;

    fn test_key() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.tools/ssh-teste/chave-teste")
    }

    fn target(identity_file: Option<PathBuf>) -> SshTarget {
        SshTarget {
            host: "127.0.0.1".into(),
            port: Some(2222),
            user: Some("hydra".into()),
            identity_file,
        }
    }

    struct Run {
        tx: UnboundedSender<Cmd>,
        out: mpsc::Receiver<Vec<u8>>,
        text: String,
        task: tokio::task::JoinHandle<u32>,
    }

    impl Run {
        fn start(target: SshTarget, known_hosts: PathBuf) -> Self {
            let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
            let (out_tx, out) = mpsc::channel();
            let options = Options {
                known_hosts: Some(known_hosts),
                isolated: true,
            };
            let task = tokio::spawn(run(target, out_tx, rx, 100, 30, options));
            Run {
                tx,
                out,
                text: String::new(),
                task,
            }
        }

        async fn wait_for(&mut self, needle: &str) {
            let deadline = std::time::Instant::now() + Duration::from_secs(15);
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
    async fn ssh_live_key_and_shell() {
        let known = temp_known_hosts("key");
        let mut run = Run::start(target(Some(test_key())), known.clone());
        run.wait_for("(sim/não)").await;
        run.send("sim\r");
        run.wait_for("$ ").await;
        run.tx.send(Cmd::Resize(120, 40)).unwrap();
        run.send("echo hydra-$((20+22)); stty size\r");
        run.wait_for("hydra-42").await;
        run.wait_for("40 120").await;
        run.send("exit 7\r");
        assert_eq!(run.task.await.unwrap(), 7);

        // Segunda vez: o servidor já é conhecido, não pergunta.
        let mut run = Run::start(target(Some(test_key())), known.clone());
        run.wait_for("$ ").await;
        assert!(!run.text.contains("(sim/não)"));
        run.tx.send(Cmd::Close).unwrap();
        run.task.await.unwrap();
        println!("{}", run.text);
    }

    #[tokio::test]
    #[ignore]
    async fn ssh_live_password() {
        let known = temp_known_hosts("password");
        let mut run = Run::start(target(Some(PathBuf::from("nao-existe"))), known);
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
    async fn ssh_live_changed_key_is_refused() {
        let known = temp_known_hosts("changed");
        // Uma chave ed25519 qualquer no lugar da do servidor.
        let fake =
            keys::PrivateKey::from(keys::ssh_key::private::Ed25519Keypair::from_seed(&[7; 32]));
        keys::known_hosts::learn_known_hosts_path("127.0.0.1", 2222, fake.public_key(), &known)
            .unwrap();
        let mut run = Run::start(target(Some(test_key())), known);
        run.wait_for("MUDOU").await;
        assert_eq!(run.task.await.unwrap(), FAILED);
    }
}
