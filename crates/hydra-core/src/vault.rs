// SPDX-License-Identifier: GPL-3.0-or-later
//! Cofre de segredos: chaveiro do sistema, ou arquivo cifrado quando não houver chaveiro.

use crate::paths::write_atomic;
use aes_gcm::aead::{Aead, AeadCore, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{anyhow, bail, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

const SERVICE: &str = "hydra-shell";

pub trait Vault: Send + Sync {
    fn get(&self, key: &str) -> Result<Option<String>>;
    fn set(&self, key: &str, secret: &str) -> Result<()>;
    fn delete(&self, key: &str) -> Result<()>;
    fn kind(&self) -> &'static str;
}

/// Credential Manager, Keychain ou Secret Service.
pub struct SystemVault;

impl SystemVault {
    /// `None` quando o sistema não tem chaveiro utilizável (comum em Linux sem sessão gráfica).
    pub fn probe() -> Option<Self> {
        let entry = keyring::Entry::new(SERVICE, "__probe__").ok()?;
        match entry.get_password() {
            Ok(_) | Err(keyring::Error::NoEntry) => Some(Self),
            Err(_) => None,
        }
    }
}

impl Vault for SystemVault {
    fn get(&self, key: &str) -> Result<Option<String>> {
        match keyring::Entry::new(SERVICE, key)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.into()),
        }
    }
    fn set(&self, key: &str, secret: &str) -> Result<()> {
        Ok(keyring::Entry::new(SERVICE, key)?.set_password(secret)?)
    }
    fn delete(&self, key: &str) -> Result<()> {
        match keyring::Entry::new(SERVICE, key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.into()),
        }
    }
    fn kind(&self) -> &'static str {
        "sistema"
    }
}

/// AES-256-GCM com chave derivada (Argon2id) de uma senha mestra.
pub struct FileVault {
    path: PathBuf,
    cipher: Aes256Gcm,
    salt: [u8; 16],
    data: Mutex<BTreeMap<String, String>>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Sealed {
    salt: String,
    nonce: String,
    data: String,
}

fn derive(password: &str, salt: &[u8]) -> Result<Aes256Gcm> {
    let mut key = [0u8; 32];
    argon2::Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| anyhow!("argon2: {e}"))?;
    Ok(Aes256Gcm::new(&key.into()))
}

impl FileVault {
    pub fn open(path: PathBuf, password: &str) -> Result<Self> {
        if password.chars().count() < 8 {
            bail!("a senha mestra precisa de pelo menos 8 caracteres");
        }
        match std::fs::read(&path) {
            Ok(raw) => {
                let sealed: Sealed = serde_json::from_slice(&raw).context("cofre ilegível")?;
                let salt: [u8; 16] = B64
                    .decode(&sealed.salt)?
                    .try_into()
                    .map_err(|_| anyhow!("cofre ilegível"))?;
                let nonce = B64.decode(&sealed.nonce)?;
                if nonce.len() != 12 {
                    bail!("cofre ilegível");
                }
                let cipher = derive(password, &salt)?;
                let plain = cipher
                    .decrypt(
                        Nonce::from_slice(&nonce),
                        B64.decode(&sealed.data)?.as_slice(),
                    )
                    .map_err(|_| anyhow!("senha mestra incorreta"))?;
                Ok(Self {
                    path,
                    cipher,
                    salt,
                    data: Mutex::new(serde_json::from_slice(&plain)?),
                })
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let mut salt = [0u8; 16];
                aes_gcm::aead::rand_core::RngCore::fill_bytes(&mut OsRng, &mut salt);
                Ok(Self {
                    cipher: derive(password, &salt)?,
                    path,
                    salt,
                    data: Mutex::new(BTreeMap::new()),
                })
            }
            Err(e) => Err(e.into()),
        }
    }

    fn persist(&self, data: &BTreeMap<String, String>) -> Result<()> {
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let encrypted = self
            .cipher
            .encrypt(&nonce, serde_json::to_vec(data)?.as_slice())
            .map_err(|_| anyhow!("falha ao cifrar o cofre"))?;
        let sealed = Sealed {
            salt: B64.encode(self.salt),
            nonce: B64.encode(nonce),
            data: B64.encode(encrypted),
        };
        write_atomic(&self.path, &serde_json::to_vec(&sealed)?)?;
        Ok(())
    }
}

impl Vault for FileVault {
    fn get(&self, key: &str) -> Result<Option<String>> {
        Ok(self.data.lock().expect("cofre").get(key).cloned())
    }
    fn set(&self, key: &str, secret: &str) -> Result<()> {
        let mut data = self.data.lock().expect("cofre");
        data.insert(key.into(), secret.into());
        self.persist(&data)
    }
    fn delete(&self, key: &str) -> Result<()> {
        let mut data = self.data.lock().expect("cofre");
        data.remove(key);
        self.persist(&data)
    }
    fn kind(&self) -> &'static str {
        "arquivo cifrado"
    }
}

/// Só em memória: usado em testes e antes de o usuário criar a senha mestra.
#[derive(Default)]
pub struct MemoryVault(Mutex<BTreeMap<String, String>>);

impl Vault for MemoryVault {
    fn get(&self, key: &str) -> Result<Option<String>> {
        Ok(self.0.lock().expect("cofre").get(key).cloned())
    }
    fn set(&self, key: &str, secret: &str) -> Result<()> {
        self.0
            .lock()
            .expect("cofre")
            .insert(key.into(), secret.into());
        Ok(())
    }
    fn delete(&self, key: &str) -> Result<()> {
        self.0.lock().expect("cofre").remove(key);
        Ok(())
    }
    fn kind(&self) -> &'static str {
        "memória"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_vault_encrypts_and_rejects_wrong_password() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cofre.json");
        let vault = FileVault::open(path.clone(), "senha-mestra").unwrap();
        vault.set("host:a", "segredo-123").unwrap();
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains("segredo-123"));
        let again = FileVault::open(path.clone(), "senha-mestra").unwrap();
        assert_eq!(again.get("host:a").unwrap().as_deref(), Some("segredo-123"));
        again.delete("host:a").unwrap();
        assert_eq!(again.get("host:a").unwrap(), None);
        assert!(FileVault::open(path.clone(), "outra-senha").is_err());
        assert!(FileVault::open(path, "curta").is_err());
    }
}
