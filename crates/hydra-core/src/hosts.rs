// SPDX-License-Identifier: GPL-3.0-or-later
//! `hosts.toml`: servidores salvos, sem nenhum segredo.

use crate::paths::{app_dir, write_atomic};
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum AuthKind {
    #[default]
    Agente,
    Senha,
    Chave,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Host {
    pub id: String,
    pub nome: String,
    pub grupo: String,
    pub endereco: String,
    pub porta: u16,
    pub usuario: String,
    pub auth: AuthKind,
    /// Caminho da chave privada ou do certificado.
    pub chave: String,
    pub certificado: String,
    /// id do host usado como salto (ProxyJump)
    pub salto: String,
    pub tags: Vec<String>,
    pub nome_aba: String,
    pub icone: String,
    pub cor: String,
    pub os: String,
    pub os_version: String,
}

impl Default for Host {
    fn default() -> Self {
        Self {
            id: String::new(),
            nome: String::new(),
            grupo: String::new(),
            endereco: String::new(),
            porta: 22,
            usuario: String::new(),
            auth: AuthKind::default(),
            chave: String::new(),
            certificado: String::new(),
            salto: String::new(),
            tags: Vec::new(),
            nome_aba: String::new(),
            icone: String::new(),
            cor: String::new(),
            os: String::new(),
            os_version: String::new(),
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
struct File {
    #[serde(default)]
    host: Vec<Host>,
}

pub fn hosts_path() -> PathBuf {
    app_dir().join("hosts.toml")
}

pub fn load(path: &Path) -> Result<Vec<Host>> {
    match std::fs::read_to_string(path) {
        Ok(t) => Ok(toml::from_str::<File>(&t)?.host),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

pub fn save(path: &Path, hosts: &[Host]) -> Result<()> {
    let file = File {
        host: hosts.to_vec(),
    };
    write_atomic(path, toml::to_string_pretty(&file)?.as_bytes())?;
    Ok(())
}

/// Cadeia de conexão na ordem em que deve ser aberta (saltos primeiro).
pub fn chain(hosts: &[Host], id: &str) -> Result<Vec<Host>> {
    let mut out: Vec<Host> = Vec::new();
    let mut next = id.to_string();
    while !next.is_empty() {
        if out.iter().any(|h| h.id == next) {
            bail!("os saltos formam um ciclo em \"{next}\"");
        }
        let Some(host) = hosts.iter().find(|h| h.id == next) else {
            bail!("host \"{next}\" não encontrado");
        };
        next = host.salto.clone();
        out.push(host.clone());
    }
    out.reverse();
    Ok(out)
}

/// Importa `~/.ssh/config`. Blocos com curingas são ignorados.
pub fn import_ssh_config(text: &str) -> Vec<Host> {
    let mut hosts: Vec<Host> = Vec::new();
    let mut current: Vec<usize> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once([' ', '\t', '=']) else {
            continue;
        };
        let value = value.trim_start_matches([' ', '\t', '=']).trim_matches('"');
        let key = key.to_ascii_lowercase();
        if key == "host" {
            current.clear();
            for name in value.split_whitespace() {
                if name.contains(['*', '?', '!']) {
                    continue;
                }
                current.push(hosts.len());
                hosts.push(Host {
                    id: name.into(),
                    nome: name.into(),
                    grupo: "Importados".into(),
                    porta: 0,
                    ..Default::default()
                });
            }
            continue;
        }
        if key == "match" {
            current.clear();
            continue;
        }
        for &i in &current {
            let host = &mut hosts[i];
            // No OpenSSH vale o primeiro valor encontrado.
            match key.as_str() {
                "hostname" if host.endereco.is_empty() => host.endereco = value.into(),
                "user" if host.usuario.is_empty() => host.usuario = value.into(),
                "port" if host.porta == 0 => host.porta = value.parse().unwrap_or(0),
                "identityfile" if host.chave.is_empty() => {
                    host.chave = value.into();
                    host.auth = AuthKind::Chave;
                }
                "proxyjump" if host.salto.is_empty() && value != "none" => {
                    let last = value.rsplit(',').next().unwrap_or(value);
                    host.salto = last.into();
                }
                _ => {}
            }
        }
    }
    for h in &mut hosts {
        if h.endereco.is_empty() {
            h.endereco = h.nome.clone();
        }
        if h.porta == 0 {
            h.porta = 22;
        }
    }
    hosts
}

/// Importa um `.reg` exportado do PuTTY.
pub fn import_putty_reg(text: &str) -> Vec<Host> {
    let mut hosts = Vec::new();
    let mut current: Option<Host> = None;
    let mut finish = |h: Option<Host>| {
        if let Some(h) = h.filter(|h| !h.endereco.is_empty()) {
            hosts.push(h);
        }
    };
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            finish(current.take());
            if let Some((_, name)) = line.trim_end_matches(']').split_once("\\Sessions\\") {
                let name = name.replace("%20", " ");
                current = Some(Host {
                    id: name.clone(),
                    nome: name,
                    grupo: "PuTTY".into(),
                    ..Default::default()
                });
            }
        } else if let (Some(host), Some((key, value))) = (current.as_mut(), line.split_once('=')) {
            let text = value.trim_matches('"').replace("\\\\", "\\");
            match key.trim_matches('"') {
                "HostName" => host.endereco = text,
                "UserName" => host.usuario = text,
                "PortNumber" => {
                    if let Some(hex) = value.strip_prefix("dword:") {
                        host.porta =
                            u16::from_str_radix(hex.trim_start_matches('0'), 16).unwrap_or(22);
                    }
                }
                "PublicKeyFile" if !text.is_empty() => {
                    host.chave = text;
                    host.auth = AuthKind::Chave;
                }
                _ => {}
            }
        }
    }
    finish(current);
    hosts
}

/// Importa um `.mxtsessions` do MobaXterm (só sessões SSH; sem senhas).
pub fn import_mobaxterm(text: &str) -> Vec<Host> {
    let mut group = String::from("MobaXterm");
    let mut hosts = Vec::new();
    for line in text.lines().map(str::trim) {
        if let Some(sub) = line.strip_prefix("SubRep=") {
            group = if sub.is_empty() {
                "MobaXterm".into()
            } else {
                sub.into()
            };
            continue;
        }
        let Some((name, spec)) = line.split_once('=') else {
            continue;
        };
        // formato: #ícone#0%host%porta%usuário%…   (tipo 0 = SSH)
        let Some(fields) = spec.split('#').nth(2).and_then(|s| s.strip_prefix("0%")) else {
            continue;
        };
        let mut parts = fields.split('%');
        let address = parts.next().unwrap_or("");
        if address.is_empty() {
            continue;
        }
        hosts.push(Host {
            id: name.into(),
            nome: name.into(),
            grupo: group.clone(),
            endereco: address.into(),
            porta: parts.next().and_then(|p| p.parse().ok()).unwrap_or(22),
            usuario: parts.next().unwrap_or("").into(),
            ..Default::default()
        });
    }
    hosts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_ssh_config_with_jump() {
        let hosts = import_ssh_config(
            "Host bastion\n  HostName 10.0.0.1\n  User ops\n\nHost db prod-*\n  ProxyJump bastion\n  Port 2222\n  IdentityFile ~/.ssh/db\nHost *\n  User ignored\n",
        );
        assert_eq!(hosts.len(), 2);
        assert_eq!(hosts[1].porta, 2222);
        assert_eq!(hosts[1].auth, AuthKind::Chave);
        assert_eq!(hosts[1].usuario, "");
        let chain = chain(&hosts, "db").unwrap();
        assert_eq!(
            chain.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(),
            ["bastion", "db"]
        );
    }

    #[test]
    fn jump_cycles_are_rejected() {
        let a = Host {
            id: "a".into(),
            salto: "b".into(),
            ..Default::default()
        };
        let b = Host {
            id: "b".into(),
            salto: "a".into(),
            ..Default::default()
        };
        assert!(chain(&[a, b], "a").is_err());
    }

    #[test]
    fn imports_putty_and_mobaxterm() {
        let putty = import_putty_reg(
            "[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Meu%20VPS]\n\"HostName\"=\"vps.local\"\n\"PortNumber\"=dword:00000016\n\"UserName\"=\"root\"\n",
        );
        assert_eq!((putty[0].nome.as_str(), putty[0].porta), ("Meu VPS", 22));
        let moba =
            import_mobaxterm("[Bookmarks]\nSubRep=Prod\nweb=#109#0%10.1.1.1%22%deploy%%-1%\n");
        assert_eq!(moba[0].grupo, "Prod");
        assert_eq!(moba[0].usuario, "deploy");
    }

    #[test]
    fn saved_file_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("hosts.toml");
        let host = Host {
            id: "x".into(),
            auth: AuthKind::Senha,
            ..Default::default()
        };
        save(&path, std::slice::from_ref(&host)).unwrap();
        assert_eq!(load(&path).unwrap(), [host]);
    }
}
