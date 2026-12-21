// SPDX-License-Identifier: GPL-3.0-or-later
//! Histórico de comandos: o que foi rodado nas abas, locais e remotas.
//!
//! Fica só neste computador, em `historico.dat` na pasta de configuração, cifrado com
//! AES-256-GCM. A chave fica no cofre do sistema, nunca no disco.
//!
//! Antes de guardar, o comando passa por [`prepare`]: valores que parecem senha, token
//! ou chave viram `••••`, e um comando que começa com espaço não entra (como no bash).

use crate::config::config_dir;
use aes_gcm::aead::Aead;
use aes_gcm::{Aes256Gcm, KeyInit};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::{LazyLock, Mutex};

pub const HISTORY_FILE: &str = "historico.dat";
const KEYRING_SERVICE: &str = "Hydra Shell";
const KEYRING_USER: &str = "historico";
const MAGIC: &[u8; 4] = b"HYH1";
/// Entradas guardadas; as favoritas não saem quando passa disso.
const LIMIT: usize = 5000;
const MAX_COMMAND: usize = 4096;
const HIDDEN: &str = "••••";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: u64,
    pub command: String,
    /// Onde rodou: nome do perfil, da conexão ou do container.
    pub place: String,
    pub icon: String,
    /// Milissegundos desde 1970.
    pub time: u64,
    #[serde(default)]
    pub favorite: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Store {
    next_id: u64,
    entries: Vec<Entry>,
}

struct Loaded {
    store: Store,
    /// Sem chave (cofre indisponível), o histórico vale só enquanto o app estiver aberto.
    key: Result<[u8; 32], String>,
}

#[derive(Default)]
pub struct HistoryState(Mutex<Option<Loaded>>);

// ── Limpeza do comando ─────────────────────────────────────────────────────

const VALUE: &str = r#"("[^"]*"|'[^']*'|[^\s"']+)"#;

static RULES: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        // Authorization: Bearer xxx
        r#"(?i)(authorization:\s*(?:bearer|basic|token)?\s*)([^\s"']+)"#.to_string(),
        // --password xxx, --token=xxx
        format!(r"(?i)(--?(?:pass(?:word|wd)?|token|secret|api-?key|auth(?:-token)?)(?:=|\s+)){VALUE}"),
        // SENHA=xxx, api_key: xxx, GITHUB_TOKEN=xxx
        format!(
            r"(?i)(\b[\w.-]*(?:pass(?:word|wd)?|pwd|senha|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth[_-]?token)[\w.-]*\s*[=:]\s*){VALUE}"
        ),
        // usuario:senha@host em URLs
        r"(://[^/\s:@]+:)([^@\s/]+)@".to_string(),
        // mysql -psenha, sshpass -p senha
        r"(\bmysql\w*\b[^|;&]*?\s-p)(\S+)".to_string(),
        r"(?i)(\bsshpass\s+-p\s*)(\S+)".to_string(),
    ]
    .iter()
    .map(|r| Regex::new(r).expect("regra do histórico inválida"))
    .collect()
});

/// O que vai para o histórico, ou `None` para não guardar.
pub fn prepare(command: &str) -> Option<String> {
    if command.starts_with(' ') || command.len() > MAX_COMMAND {
        return None;
    }
    let mut text = command.trim().to_string();
    if text.is_empty() || text.contains('\n') {
        return None;
    }
    for rule in RULES.iter() {
        text = rule
            .replace_all(&text, |c: &regex::Captures| {
                // Na URL o "@" faz parte do que foi casado.
                let tail = if c[0].ends_with('@') { "@" } else { "" };
                format!("{}{HIDDEN}{tail}", &c[1])
            })
            .into_owned();
    }
    Some(text)
}

// ── Arquivo cifrado ────────────────────────────────────────────────────────

pub(crate) fn key() -> Result<[u8; 32], String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(hex) => decode_hex(&hex).ok_or_else(|| "chave do histórico inválida no cofre".into()),
        Err(keyring::Error::NoEntry) => {
            let mut key = [0u8; 32];
            getrandom::fill(&mut key).map_err(|e| e.to_string())?;
            entry
                .set_password(&encode_hex(&key))
                .map_err(|e| e.to_string())?;
            Ok(key)
        }
        Err(e) => Err(e.to_string()),
    }
}

fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn decode_hex(text: &str) -> Option<[u8; 32]> {
    let mut out = [0u8; 32];
    if text.len() != 64 {
        return None;
    }
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(text.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    Some(out)
}

pub(crate) fn seal(key: &[u8; 32], plain: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let mut nonce = [0u8; 12];
    getrandom::fill(&mut nonce).map_err(|e| e.to_string())?;
    let sealed = cipher
        .encrypt(&nonce.into(), plain)
        .map_err(|_| "não foi possível cifrar o histórico".to_string())?;
    let mut out = Vec::with_capacity(4 + 12 + sealed.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed);
    Ok(out)
}

pub(crate) fn open(key: &[u8; 32], data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < 16 || &data[..4] != MAGIC {
        return Err("historico.dat em formato desconhecido".into());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    let nonce: [u8; 12] = data[4..16].try_into().expect("tamanho conferido acima");
    cipher
        .decrypt(&nonce.into(), &data[16..])
        .map_err(|_| "não foi possível abrir o histórico (chave diferente da que cifrou)".into())
}

fn load() -> Loaded {
    let key = key();
    let path = config_dir().join(HISTORY_FILE);
    let store = match (&key, std::fs::read(&path)) {
        (Ok(k), Ok(data)) => open(k, &data)
            .and_then(|plain| serde_json::from_slice(&plain).map_err(|e| e.to_string()))
            .unwrap_or_else(|e| {
                eprintln!("histórico: {e}");
                Store::default()
            }),
        _ => Store::default(),
    };
    Loaded { store, key }
}

fn save(loaded: &Loaded) -> Result<(), String> {
    let key = loaded
        .key
        .as_ref()
        .map_err(|e| format!("histórico sem cofre: {e}"))?;
    let plain = serde_json::to_vec(&loaded.store).map_err(|e| e.to_string())?;
    let data = seal(key, &plain)?;
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{HISTORY_FILE}.tmp"));
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(HISTORY_FILE)).map_err(|e| e.to_string())
}

fn with<T>(state: &HistoryState, f: impl FnOnce(&mut Loaded) -> T) -> T {
    let mut guard = state.0.lock().unwrap();
    f(guard.get_or_insert_with(load))
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Junta a entrada nova ao histórico: repetida em seguida no mesmo lugar só atualiza a hora.
fn push(store: &mut Store, command: String, place: String, icon: String, time: u64) -> Entry {
    if let Some(last) = store.entries.last_mut()
        && last.command == command
        && last.place == place
    {
        last.time = time;
        return last.clone();
    }
    store.next_id += 1;
    let entry = Entry {
        id: store.next_id,
        command,
        place,
        icon,
        time,
        favorite: false,
    };
    store.entries.push(entry.clone());
    while store.entries.len() > LIMIT {
        match store.entries.iter().position(|e| !e.favorite) {
            Some(i) => {
                store.entries.remove(i);
            }
            None => break,
        }
    }
    entry
}

/// Cópia das entradas, para o índice da busca.
pub fn snapshot(state: &HistoryState) -> Vec<Entry> {
    with(state, |l| l.store.entries.clone())
}

// ── Comandos ───────────────────────────────────────────────────────────────

#[tauri::command]
pub fn history_list(state: tauri::State<'_, HistoryState>) -> Vec<Entry> {
    with(&state, |l| l.store.entries.clone())
}

/// Guarda um comando. `None` quando ele não entra (começa com espaço, vazio…).
#[tauri::command]
pub fn history_add(
    state: tauri::State<'_, HistoryState>,
    command: String,
    place: String,
    icon: String,
) -> Result<Option<Entry>, String> {
    let Some(command) = prepare(&command) else {
        return Ok(None);
    };
    with(&state, |l| {
        let entry = push(&mut l.store, command, place, icon, now());
        save(l)?;
        Ok(Some(entry))
    })
}

#[tauri::command]
pub fn history_favorite(
    state: tauri::State<'_, HistoryState>,
    id: u64,
    favorite: bool,
) -> Result<(), String> {
    with(&state, |l| {
        if let Some(e) = l.store.entries.iter_mut().find(|e| e.id == id) {
            e.favorite = favorite;
        }
        save(l)
    })
}

#[tauri::command]
pub fn history_remove(state: tauri::State<'_, HistoryState>, id: u64) -> Result<(), String> {
    with(&state, |l| {
        l.store.entries.retain(|e| e.id != id);
        save(l)
    })
}

/// Apaga o histórico; com `keep_favorites`, as favoritas ficam.
#[tauri::command]
pub fn history_clear(
    state: tauri::State<'_, HistoryState>,
    keep_favorites: bool,
) -> Result<(), String> {
    with(&state, |l| {
        l.store.entries.retain(|e| keep_favorites && e.favorite);
        save(l)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_secrets_before_saving() {
        let cases = [
            ("export GITHUB_TOKEN=ghp_abc123", "export GITHUB_TOKEN=••••"),
            ("$env:API_KEY = 'xyz'", "$env:API_KEY = ••••"),
            ("mysql -u root -psegredo db", "mysql -u root -p•••• db"),
            (
                "curl -H \"Authorization: Bearer abc.def\" https://x",
                "curl -H \"Authorization: Bearer ••••\" https://x",
            ),
            (
                "git clone https://joao:senha123@github.com/a/b",
                "git clone https://joao:••••@github.com/a/b",
            ),
            (
                "app --password hunter2 --verbose",
                "app --password •••• --verbose",
            ),
            ("sshpass -p abc ssh host", "sshpass -p •••• ssh host"),
            ("SENHA=\"a b c\" ./run.sh", "SENHA=•••• ./run.sh"),
        ];
        for (input, expected) in cases {
            assert_eq!(prepare(input).as_deref(), Some(expected), "{input}");
        }
    }

    #[test]
    fn keeps_ordinary_commands() {
        for cmd in [
            "git commit -m \"corrige auth\"",
            "docker compose ps",
            "ls -la /etc",
            "ssh -p 2222 root@host",
        ] {
            assert_eq!(prepare(cmd).as_deref(), Some(cmd));
        }
        assert_eq!(prepare(" segredo"), None, "começa com espaço: não guarda");
        assert_eq!(prepare("   "), None);
    }

    #[test]
    fn seals_and_opens_with_the_same_key() {
        let key = [7u8; 32];
        let sealed = seal(&key, b"historico").unwrap();
        assert!(
            !sealed.windows(9).any(|w| w == b"historico"),
            "não fica legível no disco"
        );
        assert_eq!(open(&key, &sealed).unwrap(), b"historico");
        assert!(open(&[8u8; 32], &sealed).is_err());
        assert_eq!(decode_hex(&encode_hex(&key)), Some(key));
    }

    #[test]
    fn repeated_command_only_updates_time() {
        let mut store = Store::default();
        push(&mut store, "ls".into(), "wsl".into(), "linux".into(), 1);
        let again = push(&mut store, "ls".into(), "wsl".into(), "linux".into(), 2);
        assert_eq!((store.entries.len(), again.time), (1, 2));
        push(&mut store, "ls".into(), "prod".into(), "ubuntu".into(), 3);
        assert_eq!(store.entries.len(), 2);
    }
}
