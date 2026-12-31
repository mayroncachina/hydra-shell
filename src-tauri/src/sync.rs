// SPDX-License-Identifier: GPL-3.0-or-later
//! Sincronização entre computadores, cifrada de ponta a ponta.
//!
//! Tudo vai num arquivo só, `hydra-sync.hydra`, cifrado com AES-256-GCM. A chave sai da frase
//! de recuperação pelo Argon2id; a frase fica só no cofre do sistema de cada computador. O
//! arquivo mora onde a pessoa escolher:
//! - numa pasta sincronizada (Google Drive, OneDrive, Dropbox, iCloud, Syncthing), que funciona
//!   como backup online: o app acha sozinho as pastas desses serviços (`sync_cloud_folders`);
//! - num repositório git privado (o Hydra Shell clona, puxa, grava e envia);
//! - ou é exportado à mão e importado no outro computador.
//!
//! Cada item (conexões, configurações, atalhos) é comparado com o que estava na última
//! sincronização: se só um lado mudou, ele vale; se os dois mudaram, vence o mais recente e o
//! outro fica guardado em `sincronizacao/historico`. Histórico de comandos não vai. Senhas e
//! chaves SSH só vão se a pessoa ligar o item "segredos" (ver `sync_secrets`).
//! A configuração da própria sincronização (`sincronizacao.json`) também não vai.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use aes_gcm::aead::Aead;
use aes_gcm::{Aes256Gcm, KeyInit};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};

use crate::config::config_dir;

const KEYRING_SERVICE: &str = "Hydra Shell";
const KEYRING_USER: &str = "sync:frase";
const STATE_FILE: &str = "sincronizacao.json";
const BUNDLE_FILE: &str = "hydra-sync.hydra";
const MAGIC: &[u8; 4] = b"HYS1";
/// Avisa a interface que arquivos mudaram (conexões, por exemplo).
pub const SYNCED_EVENT: &str = "hydra://sincronizado";
const MIN_PHRASE: usize = 10;

/// O que pode ir: (id, arquivo na pasta de configuração).
const ITEMS: [(&str, &str); 4] = [
    ("conexoes", crate::hosts::HOSTS_FILE),
    ("config", "config.toml"),
    ("atalhos", "atalhos.toml"),
    ("snippets", crate::snippets::SNIPPETS_FILE),
];

/// Senhas e chaves SSH: não é arquivo, e fica desligado até a pessoa ligar.
const SECRETS_ITEM: &str = "segredos";

/// Uma sincronização por vez (a automática e o botão podem cair juntos).
static RUNNING: Mutex<()> = Mutex::new(());

// ── Estado local (não sincroniza) ────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct State {
    device_id: String,
    enabled: bool,
    /// "pasta", "git" ou "arquivo".
    mode: String,
    folder: String,
    git_url: String,
    /// Itens ligados (os de ITEMS; os ausentes valem como ligados).
    items: BTreeMap<String, bool>,
    /// Hash de cada item na última sincronização, para saber quem mudou.
    synced: BTreeMap<String, String>,
    last_sync: u64,
    last_error: String,
    /// Dispositivos vistos no último arquivo lido.
    devices: Vec<Device>,
}

impl Default for State {
    fn default() -> Self {
        let mut id = [0u8; 8];
        let _ = getrandom::fill(&mut id);
        Self {
            device_id: id.iter().map(|b| format!("{b:02x}")).collect(),
            enabled: false,
            mode: "pasta".into(),
            folder: String::new(),
            git_url: String::new(),
            items: BTreeMap::new(),
            synced: BTreeMap::new(),
            last_sync: 0,
            last_error: String::new(),
            devices: Vec::new(),
        }
    }
}

fn state_path() -> PathBuf {
    config_dir().join(STATE_FILE)
}

fn load_state() -> State {
    let path = state_path();
    match std::fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
        Err(_) => {
            let state = State::default();
            let _ = save_state(&state);
            state
        }
    }
}

fn save_state(state: &State) -> Result<(), String> {
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_atomic(
        &state_path(),
        &serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?,
    )
}

fn item_on(state: &State, id: &str) -> bool {
    state.items.get(id).copied().unwrap_or(id != SECRETS_ITEM)
}

/// Senhas e chaves: o backup fica com tudo daqui mais o que só ele tinha; o que falta aqui entra.
fn merge_secrets(state: &State, bundle: &mut Bundle, force_remote: bool, out: &mut Outcome) {
    if !item_on(state, SECRETS_ITEM) {
        return;
    }
    let local = crate::sync_secrets::collect();
    let remote: crate::sync_secrets::Secrets = bundle
        .items
        .get(SECRETS_ITEM)
        .and_then(|i| serde_json::from_str(&i.text).ok())
        .unwrap_or_default();
    if crate::sync_secrets::restore(&local, &remote, force_remote) > 0 {
        out.received.push(SECRETS_ITEM.to_string());
    }
    let all = crate::sync_secrets::union(&local, &remote);
    if all != remote
        && !all.is_empty()
        && let Ok(text) = serde_json::to_string(&all)
    {
        bundle.items.insert(
            SECRETS_ITEM.to_string(),
            Item {
                text,
                updated_at: now_ms(),
                device: state.device_id.clone(),
            },
        );
        out.sent.push(SECRETS_ITEM.to_string());
    }
}

// ── O arquivo cifrado ────────────────────────────────────────────────────────

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Bundle {
    version: u32,
    devices: Vec<Device>,
    items: BTreeMap<String, Item>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Item {
    text: String,
    updated_at: u64,
    device: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Device {
    id: String,
    name: String,
    os: String,
    app: String,
    last_sync: u64,
}

fn key_from(phrase: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    argon2::Argon2::default()
        .hash_password_into(phrase.as_bytes(), salt, &mut key)
        .map_err(|e| e.to_string())?;
    Ok(key)
}

/// MAGIC + sal (16) + nonce (12) + texto cifrado.
fn seal(phrase: &str, bundle: &Bundle) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 12];
    getrandom::fill(&mut salt).map_err(|e| e.to_string())?;
    getrandom::fill(&mut nonce).map_err(|e| e.to_string())?;
    let key = key_from(phrase, &salt)?;
    let plain = serde_json::to_vec(bundle).map_err(|e| e.to_string())?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let sealed = cipher
        .encrypt(&nonce.into(), plain.as_slice())
        .map_err(|_| "não foi possível cifrar".to_string())?;
    let mut out = Vec::with_capacity(32 + sealed.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed);
    Ok(out)
}

fn open(phrase: &str, data: &[u8]) -> Result<Bundle, String> {
    if data.len() < 32 || &data[..4] != MAGIC {
        return Err("Esse arquivo não é uma sincronização do Hydra Shell".into());
    }
    let key = key_from(phrase, &data[4..20])?;
    let nonce: [u8; 12] = data[20..32].try_into().expect("tamanho conferido acima");
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let plain = cipher
        .decrypt(&nonce.into(), &data[32..])
        .map_err(|_| "A frase de recuperação não abre esse arquivo".to_string())?;
    serde_json::from_slice(&plain).map_err(|_| "O arquivo de sincronização está corrompido".into())
}

// ── Frase no cofre ───────────────────────────────────────────────────────────

fn phrase_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())
}

fn stored_phrase() -> Option<String> {
    phrase_entry()
        .ok()?
        .get_password()
        .ok()
        .filter(|p| !p.is_empty())
}

fn check_phrase(phrase: &str) -> Result<(), String> {
    if phrase.chars().count() < MIN_PHRASE {
        return Err(format!(
            "A frase de recuperação precisa ter pelo menos {MIN_PHRASE} caracteres"
        ));
    }
    if phrase.len() > 500 {
        return Err("A frase de recuperação está grande demais".into());
    }
    Ok(())
}

// ── Utilidades ───────────────────────────────────────────────────────────────

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn hash(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)
        .map_err(|e| format!("não foi possível gravar {}: {e}", path.display()))?;
    std::fs::rename(&tmp, path)
        .map_err(|e| format!("não foi possível gravar {}: {e}", path.display()))
}

fn mtime_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn this_device(id: &str) -> Device {
    Device {
        id: id.to_string(),
        name: sysinfo::System::host_name().unwrap_or_else(|_| "este computador".into()),
        os: sysinfo::System::long_os_version().unwrap_or_else(|_| std::env::consts::OS.into()),
        app: env!("CARGO_PKG_VERSION").to_string(),
        last_sync: now_ms(),
    }
}

/// Guarda uma versão que perdeu num conflito (ou que foi trocada), para dar para voltar.
fn keep_old(base: &Path, item: &str, text: &str) {
    let dir = base.join("sincronizacao").join("historico");
    if std::fs::create_dir_all(&dir).is_ok() {
        let _ = std::fs::write(dir.join(format!("{}-{item}.toml", now_ms())), text);
    }
}

// ── Onde fica o arquivo ──────────────────────────────────────────────────────

fn git_dir() -> PathBuf {
    config_dir().join("sincronizacao").join("git")
}

fn git(args: &[&str], dir: Option<&Path>) -> Result<String, String> {
    let mut cmd = std::process::Command::new("git");
    cmd.args(args);
    if let Some(dir) = dir {
        cmd.current_dir(dir);
    }
    // Sem pedir senha numa janela escondida: quem autentica é a chave SSH ou o gerenciador do git.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "O git não está instalado (git-scm.com)".to_string()
        } else {
            e.to_string()
        }
    })?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(format!(
            "git {}: {}",
            args[0],
            err.trim().lines().last().unwrap_or("falhou")
        ))
    }
}

fn valid_git_url(url: &str) -> bool {
    !url.is_empty()
        && url.len() < 500
        && !url.starts_with('-')
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && (url.starts_with("https://")
            || url.starts_with("ssh://")
            || url.starts_with("git@")
            || url.starts_with("file://"))
}

/// A pasta onde o arquivo fica, já atualizada (no git, puxa antes).
fn prepare(state: &State) -> Result<PathBuf, String> {
    prepare_in(state, &git_dir())
}

fn prepare_in(state: &State, git_dir: &Path) -> Result<PathBuf, String> {
    match state.mode.as_str() {
        "pasta" => {
            let dir = PathBuf::from(&state.folder);
            if !dir.is_dir() {
                return Err(format!("A pasta {} não existe", state.folder));
            }
            Ok(dir)
        }
        "git" => {
            let dir = git_dir.to_path_buf();
            if !dir.join(".git").is_dir() {
                if !valid_git_url(&state.git_url) {
                    return Err("Endereço do repositório inválido".into());
                }
                let _ = std::fs::remove_dir_all(&dir);
                std::fs::create_dir_all(dir.parent().expect("tem pai"))
                    .map_err(|e| e.to_string())?;
                let target = dir.to_string_lossy().into_owned();
                git(&["clone", "--quiet", "--", &state.git_url, &target], None)?;
            } else {
                // Repositório vazio ainda não tem ramo para puxar: segue sem erro.
                let has_head = git(&["rev-parse", "--verify", "HEAD"], Some(&dir)).is_ok();
                if has_head {
                    git(&["pull", "--quiet", "--rebase", "--autostash"], Some(&dir))?;
                }
            }
            Ok(dir)
        }
        _ => Err("Nesse modo a sincronização é por arquivo exportado".into()),
    }
}

fn publish(state: &State, dir: &Path, device: &str) -> Result<(), String> {
    if state.mode != "git" {
        return Ok(());
    }
    git(&["add", BUNDLE_FILE], Some(dir))?;
    let changed = git(&["status", "--porcelain", "--", BUNDLE_FILE], Some(dir))?;
    if changed.trim().is_empty() {
        return Ok(());
    }
    let msg = format!("Hydra Shell: sincronização de {device}");
    git(
        &[
            "-c",
            "user.name=Hydra Shell",
            "-c",
            "user.email=hydra@localhost",
            "commit",
            "--quiet",
            "-m",
            &msg,
        ],
        Some(dir),
    )?;
    git(&["push", "--quiet", "-u", "origin", "HEAD"], Some(dir))?;
    Ok(())
}

// ── A sincronização ──────────────────────────────────────────────────────────

/// O que aconteceu numa rodada (para a tela).
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// Itens que vieram do outro computador.
    received: Vec<String>,
    /// Itens que foram daqui.
    sent: Vec<String>,
    /// Itens em que os dois lados mudaram (o mais recente venceu; o outro ficou no histórico).
    conflicts: Vec<String>,
}

/// Junta o arquivo com os arquivos locais. `force_remote`: na importação, o arquivo vale.
fn merge(
    dir: &Path,
    state: &mut State,
    bundle: &mut Bundle,
    force_remote: bool,
) -> Result<Outcome, String> {
    let mut out = Outcome::default();
    for (id, file) in ITEMS {
        if !item_on(state, id) {
            continue;
        }
        let path = dir.join(file);
        let local = std::fs::read_to_string(&path).ok();
        let remote = bundle.items.get(id).cloned();
        let last = state.synced.get(id).cloned();
        let local_hash = local.as_deref().map(hash);
        let remote_hash = remote.as_ref().map(|r| hash(&r.text));

        let take_remote = |out: &mut Outcome, r: &Item| -> Result<(), String> {
            if let Some(old) = &local {
                keep_old(dir, id, old);
            }
            write_atomic(&path, r.text.as_bytes())?;
            out.received.push(id.to_string());
            Ok(())
        };
        let send_local = |out: &mut Outcome, bundle: &mut Bundle, text: &str| {
            bundle.items.insert(
                id.to_string(),
                Item {
                    text: text.to_string(),
                    updated_at: mtime_ms(&path).max(1),
                    device: state.device_id.clone(),
                },
            );
            out.sent.push(id.to_string());
        };

        match (&local, &remote) {
            (None, None) => {}
            (Some(l), None) => send_local(&mut out, bundle, l),
            (None, Some(r)) => take_remote(&mut out, r)?,
            (Some(l), Some(r)) => {
                if local_hash == remote_hash {
                    // Iguais: nada a fazer.
                } else if force_remote {
                    take_remote(&mut out, r)?;
                } else {
                    let local_changed = last.as_ref() != local_hash.as_ref();
                    let remote_changed = last.as_ref() != remote_hash.as_ref();
                    match (local_changed, remote_changed) {
                        (true, false) => send_local(&mut out, bundle, l),
                        (false, true) => take_remote(&mut out, r)?,
                        _ => {
                            // Os dois mudaram (ou é a primeira vez): o mais recente vence.
                            out.conflicts.push(id.to_string());
                            if mtime_ms(&path) >= r.updated_at {
                                keep_old(dir, &format!("{id}-de-{}", r.device), &r.text);
                                send_local(&mut out, bundle, l);
                            } else {
                                take_remote(&mut out, r)?;
                            }
                        }
                    }
                }
            }
        }
        let final_text = std::fs::read_to_string(&path).ok();
        match final_text {
            Some(t) => {
                state.synced.insert(id.to_string(), hash(&t));
            }
            None => {
                state.synced.remove(id);
            }
        }
    }
    merge_secrets(state, bundle, force_remote, &mut out);
    // Este computador na lista.
    let me = this_device(&state.device_id);
    bundle.devices.retain(|d| d.id != me.id);
    bundle.devices.push(me);
    bundle.devices.sort_by_key(|a| a.name.to_lowercase());
    bundle.version = 1;
    state.devices = bundle.devices.clone();
    Ok(out)
}

fn run(app: &AppHandle) -> Result<Outcome, String> {
    let _guard = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = load_state();
    if !state.enabled {
        return Err("A sincronização está desligada".into());
    }
    let result: Result<Outcome, String> = (|| {
        let phrase = stored_phrase().ok_or("Falta a frase de recuperação neste computador")?;
        let dir = prepare(&state)?;
        let path = dir.join(BUNDLE_FILE);
        let mut bundle = match std::fs::read(&path) {
            Ok(bytes) => open(&phrase, &bytes)?,
            Err(_) => Bundle::default(),
        };
        let out = merge(&config_dir(), &mut state, &mut bundle, false)?;
        write_atomic(&path, &seal(&phrase, &bundle)?)?;
        publish(&state, &dir, &this_device(&state.device_id).name)?;
        Ok(out)
    })();
    match &result {
        Ok(out) => {
            state.last_sync = now_ms();
            state.last_error.clear();
            if !out.received.is_empty() {
                let _ = app.emit(SYNCED_EVENT, &out.received);
            }
        }
        Err(e) => state.last_error = e.clone(),
    }
    save_state(&state)?;
    result
}

/// Liga a sincronização automática: ao abrir o app e a cada 5 minutos.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            let state = load_state();
            if state.enabled
                && state.mode != "arquivo"
                && let Err(e) = run(&app)
            {
                eprintln!("sincronização: {e}");
            }
            std::thread::sleep(std::time::Duration::from_secs(300));
        }
    });
}

// ── Comandos ─────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    enabled: bool,
    mode: String,
    folder: String,
    git_url: String,
    items: BTreeMap<String, bool>,
    last_sync: u64,
    last_error: String,
    has_phrase: bool,
    device_id: String,
    devices: Vec<Device>,
    outcome: Option<Outcome>,
}

fn status(outcome: Option<Outcome>) -> SyncStatus {
    let state = load_state();
    SyncStatus {
        items: ITEMS
            .iter()
            .map(|(id, _)| *id)
            .chain([SECRETS_ITEM])
            .map(|id| (id.to_string(), item_on(&state, id)))
            .collect(),
        has_phrase: stored_phrase().is_some(),
        enabled: state.enabled,
        mode: state.mode,
        folder: state.folder,
        git_url: state.git_url,
        last_sync: state.last_sync,
        last_error: state.last_error,
        device_id: state.device_id,
        devices: state.devices,
        outcome,
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// Pasta de um serviço de nuvem instalado no computador.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CloudFolder {
    /// "Google Drive", "OneDrive", "Dropbox" ou "iCloud Drive".
    pub service: String,
    /// Pasta sugerida para o Hydra, dentro da do serviço (pode ainda não existir).
    pub path: String,
}

/// Lê o caminho da pasta do Dropbox no info.json dele.
fn dropbox_path(info: &str) -> Option<PathBuf> {
    let json: serde_json::Value = serde_json::from_str(info).ok()?;
    ["personal", "business"]
        .iter()
        .find_map(|k| json[k]["path"].as_str())
        .map(PathBuf::from)
}

/// Pastas do Google Drive, OneDrive, Dropbox e iCloud que existem neste computador.
fn cloud_roots() -> Vec<(String, PathBuf)> {
    let mut found: Vec<(String, PathBuf)> = Vec::new();
    let home = dirs::home_dir().unwrap_or_default();
    let mut push = |service: &str, path: PathBuf| {
        if path.is_dir() && !found.iter().any(|(_, p)| p == &path) {
            found.push((service.to_string(), path));
        }
    };
    if cfg!(windows) {
        // Google Drive para computador monta uma unidade (G:, normalmente) com "Meu Drive".
        for letter in b'D'..=b'Z' {
            for name in ["Meu Drive", "My Drive"] {
                push(
                    "Google Drive",
                    PathBuf::from(format!("{}:\\{name}", letter as char)),
                );
            }
        }
        push("Google Drive", home.join("Google Drive"));
        for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
            if let Some(path) = std::env::var_os(var) {
                push("OneDrive", PathBuf::from(path));
            }
        }
        push("iCloud Drive", home.join("iCloudDrive"));
    } else if cfg!(target_os = "macos") {
        if let Ok(entries) = std::fs::read_dir(home.join("Library/CloudStorage")) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with("GoogleDrive-") {
                    for drive in ["Meu Drive", "My Drive"] {
                        push("Google Drive", entry.path().join(drive));
                    }
                } else if name.starts_with("OneDrive") {
                    push("OneDrive", entry.path());
                }
            }
        }
        push(
            "iCloud Drive",
            home.join("Library/Mobile Documents/com~apple~CloudDocs"),
        );
    }
    let info = dirs::data_local_dir()
        .map(|d| d.join("Dropbox").join("info.json"))
        .filter(|p| p.is_file())
        .or_else(|| Some(home.join(".dropbox").join("info.json")));
    if let Some(path) = info
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| dropbox_path(&t))
    {
        push("Dropbox", path);
    }
    push("Dropbox", home.join("Dropbox"));
    found
}

/// Sugestões de pasta para a sincronização (o backup online), uma por serviço achado.
#[tauri::command]
pub fn sync_cloud_folders() -> Vec<CloudFolder> {
    cloud_roots()
        .into_iter()
        .map(|(service, root)| CloudFolder {
            service,
            path: root.join("Hydra Shell").to_string_lossy().into_owned(),
        })
        .collect()
}

#[tauri::command]
pub fn sync_status() -> SyncStatus {
    status(None)
}

/// Liga num modo ("pasta" ou "git") e já sincroniza. A frase vai para o cofre.
#[tauri::command]
pub async fn sync_enable(
    app: AppHandle,
    mode: String,
    target: String,
    phrase: String,
) -> Result<SyncStatus, String> {
    blocking(move || {
        let mut state = load_state();
        let target = target.trim().to_string();
        match mode.as_str() {
            "pasta" => {
                let path = Path::new(&target);
                // A subpasta do Hydra dentro do Drive (ou outro) é criada na hora; a pasta de cima precisa existir.
                if !path.is_dir() {
                    match path.parent() {
                        Some(parent) if parent.is_dir() => std::fs::create_dir(path)
                            .map_err(|e| format!("Não deu para criar a pasta: {e}"))?,
                        _ => return Err("Essa pasta não existe".into()),
                    }
                }
                state.folder = target;
            }
            "git" => {
                if !valid_git_url(&target) {
                    return Err(
                        "Use um endereço como git@github.com:voce/hydra-config.git ou https://…"
                            .into(),
                    );
                }
                if state.git_url != target {
                    let _ = std::fs::remove_dir_all(git_dir());
                }
                state.git_url = target;
            }
            _ => return Err("Modo desconhecido".into()),
        }
        if !phrase.is_empty() {
            check_phrase(&phrase)?;
            phrase_entry()?
                .set_password(&phrase)
                .map_err(|e| e.to_string())?;
        } else if stored_phrase().is_none() {
            return Err("Escolha uma frase de recuperação".into());
        }
        // Lugar novo: começa a comparação do zero.
        if state.mode != mode {
            state.synced.clear();
        }
        state.mode = mode;
        state.enabled = true;
        save_state(&state)?;
        let outcome = run(&app);
        if let Err(e) = &outcome {
            // Frase errada para o arquivo que já existe: desliga e devolve o erro.
            if e.contains("frase") {
                let mut state = load_state();
                state.enabled = false;
                save_state(&state)?;
            }
        }
        Ok(status(outcome.ok()))
    })
    .await
}

#[tauri::command]
pub fn sync_disable(forget_phrase: bool) -> Result<SyncStatus, String> {
    let mut state = load_state();
    state.enabled = false;
    save_state(&state)?;
    if forget_phrase {
        match phrase_entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(status(None))
}

#[tauri::command]
pub fn sync_set_item(item: String, on: bool) -> Result<SyncStatus, String> {
    if item != SECRETS_ITEM && !ITEMS.iter().any(|(id, _)| *id == item) {
        return Err("Item desconhecido".into());
    }
    let mut state = load_state();
    state.items.insert(item, on);
    save_state(&state)?;
    Ok(status(None))
}

#[tauri::command]
pub async fn sync_now(app: AppHandle) -> Result<SyncStatus, String> {
    blocking(move || {
        let outcome = run(&app)?;
        Ok(status(Some(outcome)))
    })
    .await
}

/// Tira um computador da lista (ele volta se sincronizar de novo).
#[tauri::command]
pub async fn sync_remove_device(app: AppHandle, id: String) -> Result<SyncStatus, String> {
    blocking(move || {
        {
            let _guard = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
            let state = load_state();
            let phrase = stored_phrase().ok_or("Falta a frase de recuperação")?;
            let dir = prepare(&state)?;
            let path = dir.join(BUNDLE_FILE);
            let mut bundle = open(&phrase, &std::fs::read(&path).map_err(|e| e.to_string())?)?;
            bundle.devices.retain(|d| d.id != id);
            write_atomic(&path, &seal(&phrase, &bundle)?)?;
            publish(&state, &dir, &this_device(&state.device_id).name)?;
            let mut state = state;
            state.devices = bundle.devices;
            save_state(&state)?;
        }
        let _ = app;
        Ok(status(None))
    })
    .await
}

/// Exporta tudo num `.hydra` em Downloads e mostra o arquivo.
#[tauri::command]
pub async fn sync_export(app: AppHandle, phrase: String) -> Result<String, String> {
    blocking(move || {
        let phrase = if phrase.is_empty() {
            stored_phrase().ok_or("Escolha uma frase para cifrar o arquivo")?
        } else {
            check_phrase(&phrase)?;
            phrase
        };
        let mut state = load_state();
        let mut bundle = Bundle::default();
        // Exportar é "este computador vale": todos os itens ligados vão.
        state.synced.clear();
        merge(&config_dir(), &mut state, &mut bundle, false)?;
        let dir = dirs::download_dir().unwrap_or_else(config_dir);
        let name = format!("hydra-{}.hydra", chrono_date());
        let path = dir.join(&name);
        write_atomic(&path, &seal(&phrase, &bundle)?)?;
        let _ = tauri_plugin_opener::reveal_item_in_dir(&path);
        let _ = app;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

/// Importa um `.hydra`: o que está no arquivo passa a valer aqui (o que havia fica no histórico).
#[tauri::command]
pub async fn sync_import(
    app: AppHandle,
    path: String,
    phrase: String,
) -> Result<SyncStatus, String> {
    blocking(move || {
        let path = PathBuf::from(path.trim().trim_matches('"'));
        if path.extension().and_then(|e| e.to_str()) != Some("hydra") {
            return Err("Escolha um arquivo .hydra".into());
        }
        let bytes =
            std::fs::read(&path).map_err(|_| "Não foi possível ler esse arquivo".to_string())?;
        let phrase = if phrase.is_empty() {
            stored_phrase().ok_or("Digite a frase usada ao exportar")?
        } else {
            phrase
        };
        let mut bundle = open(&phrase, &bytes)?;
        let mut state = load_state();
        let outcome = merge(&config_dir(), &mut state, &mut bundle, true)?;
        save_state(&state)?;
        if !outcome.received.is_empty() {
            let _ = app.emit(SYNCED_EVENT, &outcome.received);
        }
        Ok(status(Some(outcome)))
    })
    .await
}

/// AAAA-MM-DD pelo relógio do sistema (UTC; só para o nome do arquivo).
fn chrono_date() -> String {
    let days = now_ms() / 86_400_000;
    // Algoritmo de dias civis (Howard Hinnant).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_dropbox_folder_from_info_json() {
        let info = r#"{"personal": {"path": "C:\\Users\\voce\\Dropbox", "host": 1}}"#;
        assert_eq!(
            dropbox_path(info),
            Some(PathBuf::from(r"C:\Users\voce\Dropbox"))
        );
        let business = r#"{"business": {"path": "/home/voce/Dropbox (Empresa)"}}"#;
        assert_eq!(
            dropbox_path(business),
            Some(PathBuf::from("/home/voce/Dropbox (Empresa)"))
        );
        assert_eq!(dropbox_path("{}"), None);
    }

    #[test]
    fn seals_and_opens() {
        let mut bundle = Bundle::default();
        bundle.items.insert(
            "config".into(),
            Item {
                text: "[aparencia]\ntema = \"hydra\"\n".into(),
                updated_at: 5,
                device: "a".into(),
            },
        );
        let sealed = seal("frase de teste longa", &bundle).unwrap();
        let opened = open("frase de teste longa", &sealed).unwrap();
        assert_eq!(opened.items["config"].text, bundle.items["config"].text);
        assert!(open("outra frase qualquer", &sealed).is_err());
        assert!(open("frase de teste longa", b"lixo").is_err());
    }

    #[test]
    fn checks_git_urls_and_phrases() {
        assert!(valid_git_url("git@github.com:eu/hydra-config.git"));
        assert!(valid_git_url("https://github.com/eu/x.git"));
        assert!(!valid_git_url("--upload-pack=evil"));
        assert!(!valid_git_url("/tmp/x"));
        assert!(check_phrase("curta").is_err());
        assert!(check_phrase("uma frase boa e longa").is_ok());
        assert_eq!(chrono_date().len(), 10);
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("hydra-sync-{name}-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn device(id: &str) -> State {
        State {
            device_id: id.into(),
            ..State::default()
        }
    }

    #[test]
    fn two_computers_meet_in_the_middle() {
        let a = temp_dir("a");
        let b = temp_dir("b");
        let (mut sa, mut sb) = (device("a"), device("b"));
        let mut bundle = Bundle::default();
        std::fs::write(a.join("config.toml"), "tema = 1\n").unwrap();

        // A manda; B, que não tem nada, recebe.
        let out = merge(&a, &mut sa, &mut bundle, false).unwrap();
        assert_eq!(out.sent, ["config"]);
        let out = merge(&b, &mut sb, &mut bundle, false).unwrap();
        assert_eq!(out.received, ["config"]);
        assert_eq!(
            std::fs::read_to_string(b.join("config.toml")).unwrap(),
            "tema = 1\n"
        );

        // B muda os atalhos e a config; A recebe só o que mudou.
        std::fs::write(b.join("config.toml"), "tema = 2\n").unwrap();
        let out = merge(&b, &mut sb, &mut bundle, false).unwrap();
        assert_eq!(out.sent, ["config"]);
        let out = merge(&a, &mut sa, &mut bundle, false).unwrap();
        assert_eq!(out.received, ["config"]);
        assert!(out.conflicts.is_empty());
        assert_eq!(
            std::fs::read_to_string(a.join("config.toml")).unwrap(),
            "tema = 2\n"
        );
        // O que A tinha ficou no histórico.
        assert!(
            a.join("sincronizacao")
                .join("historico")
                .read_dir()
                .unwrap()
                .count()
                == 1
        );

        // Sem mudança dos dois lados: nada acontece.
        let out = merge(&a, &mut sa, &mut bundle, false).unwrap();
        assert!(out.sent.is_empty() && out.received.is_empty());

        // Os dois mudam: conflito, alguém vence e o outro fica guardado.
        std::fs::write(a.join("config.toml"), "tema = 3\n").unwrap();
        std::fs::write(b.join("config.toml"), "tema = 4\n").unwrap();
        merge(&a, &mut sa, &mut bundle, false).unwrap();
        let out = merge(&b, &mut sb, &mut bundle, false).unwrap();
        assert_eq!(out.conflicts, ["config"]);
        assert_eq!(bundle.devices.len(), 2);

        // Item desligado não vai nem vem.
        sa.items.insert("config".into(), false);
        let out = merge(&a, &mut sa, &mut bundle, false).unwrap();
        assert!(out.sent.is_empty() && out.received.is_empty());

        let _ = std::fs::remove_dir_all(a);
        let _ = std::fs::remove_dir_all(b);
    }

    /// Dois computadores pelo mesmo repositório git (um repositório local no lugar do GitHub).
    #[test]
    fn travels_through_git() {
        if git(&["--version"], None).is_err() {
            return;
        }
        let root = temp_dir("git");
        let remote = root.join("remoto.git");
        git(
            &["init", "--quiet", "--bare", &remote.to_string_lossy()],
            None,
        )
        .unwrap();
        let url = format!("file:///{}", remote.to_string_lossy().replace('\\', "/"));
        let mut state = device("a");
        state.mode = "git".into();
        state.git_url = url;

        let mut bundle = Bundle::default();
        bundle.devices.push(this_device("a"));
        for who in ["a", "b"] {
            let dir = prepare_in(&state, &root.join(who)).unwrap();
            let path = dir.join(BUNDLE_FILE);
            if who == "b" {
                let got = open("frase de teste longa", &std::fs::read(&path).unwrap()).unwrap();
                assert_eq!(got.devices.len(), 1);
            }
            write_atomic(&path, &seal("frase de teste longa", &bundle).unwrap()).unwrap();
            publish(&state, &dir, who).unwrap();
        }
        // A puxa de novo e vê o que B mandou.
        prepare_in(&state, &root.join("a")).unwrap();
        let log = git(&["log", "--oneline"], Some(&root.join("a"))).unwrap();
        assert_eq!(log.lines().count(), 2, "{log}");
        let _ = std::fs::remove_dir_all(root);
    }
}
