// SPDX-License-Identifier: GPL-3.0-or-later
//! Senhas e chaves SSH no backup, só quando a pessoa liga.
//!
//! Elas viajam dentro do `hydra-sync.hydra`, que já é cifrado com a frase de recuperação
//! (AES-256-GCM, chave pelo Argon2id): sem a frase, ninguém abre. Nada disso passa pela
//! interface nem vai para log.
//!
//! - Senhas: as do cofre do sistema, uma por conexão (`ssh:usuario@host[:porta]`).
//! - Chaves: os arquivos de chave privada usados pelas conexões e os padrão de `~/.ssh`.
//!
//! Ao receber, uma senha que falta entra no cofre e uma chave que falta é gravada no mesmo
//! caminho. Uma chave que já existe nunca é sobrescrita; uma senha que já existe só é trocada
//! ao importar um `.hydra` (aí o arquivo vale). Nada é apagado.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const KEYRING_SERVICE: &str = "Hydra Shell";
/// Chave privada maior que isso não é chave (ou é algo que não deve ir).
const MAX_KEY_BYTES: u64 = 64 * 1024;
const DEFAULT_KEYS: [&str; 3] = ["id_ed25519", "id_ecdsa", "id_rsa"];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Secrets {
    /// `usuario@host[:porta]` → senha.
    pub passwords: BTreeMap<String, String>,
    /// Caminho (com `~/` quando fica na pasta pessoal) → conteúdo do arquivo.
    pub keys: BTreeMap<String, String>,
}

impl Secrets {
    pub fn is_empty(&self) -> bool {
        self.passwords.is_empty() && self.keys.is_empty()
    }
}

/// O mesmo rótulo que o SSH usa no cofre.
fn label(user: &str, address: &str, port: Option<u16>) -> String {
    let user = if user.trim().is_empty() {
        std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" })
            .unwrap_or_else(|_| "root".into())
    } else {
        user.trim().to_string()
    };
    match port.unwrap_or(22) {
        22 => format!("{user}@{}", address.trim()),
        p => format!("{user}@{}:{p}", address.trim()),
    }
}

/// `~/...` para o que fica na pasta pessoal (vale em outro computador), senão o caminho como está.
fn portable(path: &str, home: &Path) -> String {
    let path = path.trim();
    if path.starts_with('~') {
        return path.replace('\\', "/");
    }
    match Path::new(path).strip_prefix(home) {
        Ok(rest) => format!("~/{}", rest.to_string_lossy().replace('\\', "/")),
        Err(_) => path.to_string(),
    }
}

fn expand(path: &str, home: &Path) -> PathBuf {
    match path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        Some(rest) => home.join(rest),
        None => PathBuf::from(path),
    }
}

fn looks_like_private_key(text: &str) -> bool {
    text.contains("PRIVATE KEY-----") || text.starts_with("PuTTY-User-Key-File")
}

fn read_key(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_KEY_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    looks_like_private_key(&text).then_some(text)
}

/// Junta as senhas do cofre e as chaves deste computador.
pub fn collect() -> Secrets {
    let home = dirs::home_dir().unwrap_or_default();
    let hosts = crate::hosts::load().hosts;
    let mut out = Secrets::default();
    let mut key_paths: Vec<String> = DEFAULT_KEYS.iter().map(|k| format!("~/.ssh/{k}")).collect();
    for host in &hosts {
        let name = label(&host.user, &host.address, host.port);
        if let Some(pw) = keyring::Entry::new(KEYRING_SERVICE, &format!("ssh:{name}"))
            .ok()
            .and_then(|e| e.get_password().ok())
        {
            out.passwords.insert(name, pw);
        }
        if !host.identity_file.trim().is_empty() {
            key_paths.push(portable(&host.identity_file, &home));
        }
    }
    for path in key_paths {
        if out.keys.contains_key(&path) {
            continue;
        }
        if let Some(text) = read_key(&expand(&path, &home)) {
            out.keys.insert(path, text);
        }
    }
    out
}

/// O que vai para o backup: tudo daqui mais o que só o backup tinha.
pub fn union(local: &Secrets, remote: &Secrets) -> Secrets {
    let mut out = remote.clone();
    out.passwords
        .extend(local.passwords.iter().map(|(k, v)| (k.clone(), v.clone())));
    out.keys
        .extend(local.keys.iter().map(|(k, v)| (k.clone(), v.clone())));
    out
}

/// Grava aqui o que veio do backup. Devolve quantos itens entraram.
pub fn restore(local: &Secrets, remote: &Secrets, replace_passwords: bool) -> usize {
    let home = dirs::home_dir().unwrap_or_default();
    let mut count = 0;
    for (name, pw) in &remote.passwords {
        let differs = local.passwords.get(name).is_some_and(|l| l != pw);
        let missing = !local.passwords.contains_key(name);
        if (missing || (replace_passwords && differs))
            && let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &format!("ssh:{name}"))
            && entry.set_password(pw).is_ok()
        {
            count += 1;
        }
    }
    for (path, text) in &remote.keys {
        if !looks_like_private_key(text) {
            continue;
        }
        let target = expand(path, &home);
        if target.exists() || write_key(&target, text, &home).is_err() {
            continue;
        }
        count += 1;
    }
    count
}

fn write_key(target: &Path, text: &str, home: &Path) -> std::io::Result<()> {
    let parent = target.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    // Só cria pastas dentro da pasta pessoal (ex.: ~/.ssh num computador novo).
    if !parent.is_dir() {
        if parent.starts_with(home) && !home.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        } else {
            return Err(std::io::ErrorKind::NotFound.into());
        }
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    options.open(target)?.write_all(text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_match_the_vault() {
        assert_eq!(label("hydra", "10.0.0.5", None), "hydra@10.0.0.5");
        assert_eq!(label("hydra", "10.0.0.5", Some(22)), "hydra@10.0.0.5");
        assert_eq!(label("hydra", " srv ", Some(2222)), "hydra@srv:2222");
    }

    #[test]
    fn paths_under_home_become_portable() {
        let home = Path::new("/home/voce");
        assert_eq!(
            portable("/home/voce/.ssh/id_ed25519", home),
            "~/.ssh/id_ed25519"
        );
        assert_eq!(portable("~/.ssh/chave", home), "~/.ssh/chave");
        assert_eq!(portable("/opt/chaves/k", home), "/opt/chaves/k");
        assert_eq!(expand("~/.ssh/k", home), home.join(".ssh/k"));
    }

    #[test]
    fn union_keeps_local_over_remote() {
        let mut local = Secrets::default();
        local.passwords.insert("a@h".into(), "nova".into());
        let mut remote = Secrets::default();
        remote.passwords.insert("a@h".into(), "velha".into());
        remote.passwords.insert("b@h".into(), "so-no-backup".into());
        let all = union(&local, &remote);
        assert_eq!(all.passwords["a@h"], "nova");
        assert_eq!(all.passwords["b@h"], "so-no-backup");
    }

    #[test]
    fn restores_missing_key_without_overwriting() {
        let dir = std::env::temp_dir().join(format!("hydra-segredos-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let key = "-----BEGIN OPENSSH PRIVATE KEY-----\nteste\n-----END OPENSSH PRIVATE KEY-----\n";
        let target = dir.join(".ssh").join("id_teste");
        write_key(&target, key, &dir).unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), key);
        // Já existe: não sobrescreve.
        assert!(write_key(&target, "outra", &dir).is_err());
        // Fora da pasta pessoal e sem a pasta: não cria.
        let outside = std::env::temp_dir().join("hydra-nao-existe-xyz").join("k");
        assert!(write_key(&outside, key, &dir).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_private_keys_count() {
        assert!(looks_like_private_key(
            "-----BEGIN RSA PRIVATE KEY-----\n..."
        ));
        assert!(looks_like_private_key("PuTTY-User-Key-File-3: ssh-ed25519"));
        assert!(!looks_like_private_key("ssh-ed25519 AAAA... voce@pc"));
    }
}
