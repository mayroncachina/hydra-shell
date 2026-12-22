// SPDX-License-Identifier: GPL-3.0-or-later
//! Conexões SSH salvas: `hosts.toml` do Hydra Shell mais os `Host` do `~/.ssh/config`.
//!
//! O `hosts.toml` fica na pasta de configuração, junto do `config.toml`, e
//! nunca guarda segredos: senhas e senhas de chave vão para o cofre do sistema.
//! O `~/.ssh/config` é só lido, a cada vez que a lista é pedida.
//!
//! ```toml
//! [[host]]
//! nome = "prod-api-01"
//! grupo = "Produção"
//! endereco = "10.0.2.15"
//! porta = 22
//! usuario = "deploy"
//! chave = "~/.ssh/id_ed25519"
//! ```

use crate::config::config_dir;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const HOSTS_FILE: &str = "hosts.toml";

const HEADER: &str = "\
# Hydra Shell: conexões SSH salvas.
# Sem segredos aqui: senhas e senhas de chave ficam no cofre do sistema.
";

/// Uma conexão como está no `hosts.toml` (nomes em português).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
struct Entry {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    id: String,
    nome: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    grupo: String,
    endereco: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    porta: Option<u16>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    usuario: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    chave: String,
    /// Jump host (ProxyJump): id de outra conexão. Ainda não usado ao conectar.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    salto: String,
    /// Sistema detectado na última conexão, para mostrar o ícone antes de conectar.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    os: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    os_version: String,
    /// Ícone escolhido à mão (vazio = o do sistema detectado).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    icone: String,
    /// Nome da aba ao abrir (aceita {usuario}, {host}, {pasta}, {programa}, {so}).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    nome_aba: String,
    /// Cor da aba (ex.: "#ef4444" para produção).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    cor: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct HostsFile {
    #[serde(default)]
    host: Vec<Entry>,
}

/// Uma conexão como a interface vê.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Host {
    pub id: String,
    pub name: String,
    pub group: String,
    pub address: String,
    pub port: Option<u16>,
    pub user: String,
    pub identity_file: String,
    pub jump: String,
    pub os: String,
    pub os_version: String,
    /// Ícone escolhido à mão; vazio = automático.
    pub icon: String,
    /// Nome da aba ao abrir; vazio = o título de sempre.
    pub tab_name: String,
    /// Cor da aba; vazio = sem cor.
    pub color: String,
    /// "hydra" (hosts.toml) ou "ssh_config" (só leitura).
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostList {
    pub hosts: Vec<Host>,
    pub errors: Vec<String>,
}

/// Id a partir do nome: minúsculas, letras e números, o resto vira `-`.
fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "host".into() } else { out }
}

/// Só cores "#rrggbb"; o resto vira "sem cor".
fn valid_color(color: &str) -> String {
    let c = color.trim();
    let ok = c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit());
    if ok {
        c.to_ascii_lowercase()
    } else {
        String::new()
    }
}

impl From<Entry> for Host {
    fn from(e: Entry) -> Self {
        Host {
            id: if e.id.is_empty() { slug(&e.nome) } else { e.id },
            name: e.nome,
            group: e.grupo,
            address: e.endereco,
            port: e.porta,
            user: e.usuario,
            identity_file: e.chave,
            jump: e.salto,
            os: e.os,
            os_version: e.os_version,
            icon: e.icone,
            tab_name: e.nome_aba,
            color: e.cor,
            source: "hydra".into(),
        }
    }
}

impl From<&Host> for Entry {
    fn from(h: &Host) -> Self {
        Entry {
            id: h.id.clone(),
            nome: h.name.trim().into(),
            grupo: h.group.trim().into(),
            endereco: h.address.trim().into(),
            porta: h.port.filter(|p| *p != 22),
            usuario: h.user.trim().into(),
            chave: h.identity_file.trim().into(),
            salto: h.jump.trim().into(),
            os: h.os.clone(),
            os_version: h.os_version.clone(),
            icone: h.icon.trim().into(),
            nome_aba: h.tab_name.trim().into(),
            cor: valid_color(&h.color),
        }
    }
}

fn parse_hosts(text: &str) -> Result<Vec<Host>, String> {
    let file: HostsFile = toml::from_str(text).map_err(|e| e.to_string())?;
    Ok(file.host.into_iter().map(Host::from).collect())
}

// ── ~/.ssh/config ──────────────────────────────────────────────────────────

/// `Host` do `~/.ssh/config` com nome fixo (sem `*`, `?` ou `!`).
/// Valores de `Host *` completam o que faltar, como no OpenSSH.
pub fn parse_ssh_config(text: &str) -> Vec<Host> {
    #[derive(Default, Clone)]
    struct Block {
        aliases: Vec<String>,
        wildcard: bool,
        hostname: Option<String>,
        port: Option<u16>,
        user: Option<String>,
        identity: Option<String>,
        jump: Option<String>,
    }

    let mut blocks: Vec<Block> = Vec::new();
    let mut current: Option<Block> = None;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, value) = match line.split_once(|c: char| c.is_whitespace() || c == '=') {
            Some((k, v)) => (
                k,
                v.trim_start_matches(|c: char| c.is_whitespace() || c == '='),
            ),
            None => continue,
        };
        let value = value.trim().trim_matches('"').to_string();
        match key.to_ascii_lowercase().as_str() {
            "host" => {
                blocks.extend(current.take());
                let names: Vec<String> = value.split_whitespace().map(String::from).collect();
                let wildcard = names.iter().any(|n| n == "*");
                current = Some(Block {
                    aliases: names
                        .into_iter()
                        .filter(|n| !n.contains(['*', '?', '!']))
                        .collect(),
                    wildcard,
                    ..Default::default()
                });
            }
            // Blocos `Match` são condicionais: ignorados até o próximo `Host`.
            "match" => {
                blocks.extend(current.take());
            }
            _ => {
                let Some(block) = current.as_mut() else {
                    continue;
                };
                let key = key.to_ascii_lowercase();
                // O primeiro valor vale (regra do OpenSSH).
                match key.as_str() {
                    "hostname" => {
                        block.hostname.get_or_insert(value);
                    }
                    "port" => {
                        if block.port.is_none() {
                            block.port = value.parse().ok();
                        }
                    }
                    "user" => {
                        block.user.get_or_insert(value);
                    }
                    "identityfile" => {
                        block.identity.get_or_insert(value);
                    }
                    "proxyjump" => {
                        block.jump.get_or_insert(value);
                    }
                    _ => {}
                }
            }
        }
    }
    blocks.extend(current);

    let defaults = blocks
        .iter()
        .find(|b| b.wildcard)
        .cloned()
        .unwrap_or_default();
    let mut hosts: Vec<Host> = Vec::new();
    for block in &blocks {
        for alias in &block.aliases {
            if hosts.iter().any(|h| &h.name == alias) {
                continue;
            }
            hosts.push(Host {
                id: format!("ssh:{alias}"),
                name: alias.clone(),
                group: "~/.ssh/config".into(),
                address: block.hostname.clone().unwrap_or_else(|| alias.clone()),
                port: block.port.or(defaults.port),
                user: block
                    .user
                    .clone()
                    .or(defaults.user.clone())
                    .unwrap_or_default(),
                identity_file: block
                    .identity
                    .clone()
                    .or(defaults.identity.clone())
                    .unwrap_or_default(),
                jump: block.jump.clone().unwrap_or_default(),
                os: String::new(),
                os_version: String::new(),
                icon: String::new(),
                tab_name: String::new(),
                color: String::new(),
                source: "ssh_config".into(),
            });
        }
    }
    hosts
}

fn ssh_config_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".ssh").join("config"))
}

// ── Leitura e escrita ──────────────────────────────────────────────────────

fn read_optional(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

fn read_hydra_hosts(path: &Path) -> Result<Vec<Host>, String> {
    match read_optional(path)? {
        Some(text) => parse_hosts(&text).map_err(|e| format!("{HOSTS_FILE}: {e}")),
        None => Ok(Vec::new()),
    }
}

/// Junta as duas listas. Um host do `~/.ssh/config` com o mesmo nome de um
/// salvo no Hydra Shell fica escondido.
fn merge(hydra: Vec<Host>, ssh_config: Vec<Host>) -> Vec<Host> {
    let mut hosts = hydra;
    for host in ssh_config {
        if !hosts.iter().any(|h| h.name == host.name) {
            hosts.push(host);
        }
    }
    hosts
}

pub fn load() -> HostList {
    let mut errors = Vec::new();
    let hydra = read_hydra_hosts(&config_dir().join(HOSTS_FILE)).unwrap_or_else(|e| {
        errors.push(e);
        Vec::new()
    });
    let ssh_config = match ssh_config_path().map(|p| read_optional(&p)) {
        Some(Ok(Some(text))) => parse_ssh_config(&text),
        Some(Err(e)) => {
            errors.push(e);
            Vec::new()
        }
        _ => Vec::new(),
    };
    HostList {
        hosts: merge(hydra, ssh_config),
        errors,
    }
}

fn write_hosts(path: &Path, hosts: &[Host]) -> Result<(), String> {
    let file = HostsFile {
        host: hosts.iter().map(Entry::from).collect(),
    };
    let body = toml::to_string(&file).map_err(|e| e.to_string())?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Escreve ao lado e troca, para não deixar o arquivo pela metade.
    let temp = path.with_extension("toml.tmp");
    std::fs::write(&temp, format!("{HEADER}\n{body}")).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, path).map_err(|e| e.to_string())
}

fn validate(host: &Host) -> Result<(), String> {
    if host.name.trim().is_empty() {
        return Err("Dê um nome para a conexão.".into());
    }
    let address = host.address.trim();
    if address.is_empty() {
        return Err("Falta o endereço do servidor.".into());
    }
    if address.contains(char::is_whitespace) {
        return Err("O endereço não pode ter espaços.".into());
    }
    if host.port == Some(0) {
        return Err("Porta inválida.".into());
    }
    Ok(())
}

/// Cria ou atualiza (pelo id) uma conexão no `hosts.toml`.
fn save_in(path: &Path, mut host: Host) -> Result<Host, String> {
    validate(&host)?;
    let mut hosts = read_hydra_hosts(path)?;
    host.source = "hydra".into();
    if host.id.is_empty() || host.id.starts_with("ssh:") {
        // Novo (ou cópia de um do ~/.ssh/config): id livre a partir do nome.
        let base = slug(&host.name);
        let mut id = base.clone();
        let mut n = 2;
        while hosts.iter().any(|h| h.id == id) {
            id = format!("{base}-{n}");
            n += 1;
        }
        host.id = id;
        hosts.push(host.clone());
    } else if let Some(existing) = hosts.iter_mut().find(|h| h.id == host.id) {
        *existing = host.clone();
    } else {
        hosts.push(host.clone());
    }
    write_hosts(path, &hosts)?;
    Ok(host)
}

fn delete_in(path: &Path, id: &str) -> Result<(), String> {
    let mut hosts = read_hydra_hosts(path)?;
    let before = hosts.len();
    hosts.retain(|h| h.id != id);
    if hosts.len() == before {
        return Err("Essa conexão não está no hosts.toml.".into());
    }
    write_hosts(path, &hosts)
}

#[tauri::command]
pub fn list_hosts() -> HostList {
    load()
}

#[tauri::command]
pub fn save_host(host: Host) -> Result<Host, String> {
    save_in(&config_dir().join(HOSTS_FILE), host)
}

#[tauri::command]
pub fn delete_host(id: String) -> Result<(), String> {
    delete_in(&config_dir().join(HOSTS_FILE), &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ssh_config_hosts() {
        let hosts = parse_ssh_config(
            r#"
            # comentário
            Host *
                User padrao
                IdentityFile ~/.ssh/id_ed25519

            Host prod-api prod-api-alias
                HostName 10.0.2.15
                Port 2222
                User deploy

            Host bastion
                HostName=bastion.example.com
                ProxyJump outro

            Host *.interno !x
                User ninguem

            Match host foo
                User nao-vale
            "#,
        );
        let names: Vec<&str> = hosts.iter().map(|h| h.name.as_str()).collect();
        assert_eq!(names, ["prod-api", "prod-api-alias", "bastion"]);
        assert_eq!(hosts[0].address, "10.0.2.15");
        assert_eq!(hosts[0].port, Some(2222));
        assert_eq!(hosts[0].user, "deploy");
        assert_eq!(hosts[0].identity_file, "~/.ssh/id_ed25519");
        assert_eq!(hosts[2].address, "bastion.example.com");
        assert_eq!(hosts[2].user, "padrao");
        assert_eq!(hosts[2].jump, "outro");
        assert_eq!(hosts[2].id, "ssh:bastion");
    }

    #[test]
    fn hydra_hosts_win_over_ssh_config() {
        let hydra = vec![Host {
            name: "prod-api".into(),
            address: "1.2.3.4".into(),
            ..Default::default()
        }];
        let ssh = parse_ssh_config("Host prod-api\n HostName 9.9.9.9\nHost outro\n");
        let merged = merge(hydra, ssh);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].address, "1.2.3.4");
        assert_eq!(merged[1].name, "outro");
    }

    #[test]
    fn save_update_and_delete_round_trip() {
        let path = std::env::temp_dir().join(format!("hydra-hosts-{}.toml", std::process::id()));
        let _ = std::fs::remove_file(&path);

        let saved = save_in(
            &path,
            Host {
                name: "Prod API 01".into(),
                group: "Produção".into(),
                address: "10.0.2.15".into(),
                port: Some(22),
                user: "deploy".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(saved.id, "prod-api-01");
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("nome = \"Prod API 01\""), "{text}");
        assert!(text.contains("grupo = \"Produção\""));
        assert!(
            !text.contains("porta"),
            "porta 22 é o padrão e não é escrita"
        );

        // Mesmo nome de novo: outro id.
        let twin = save_in(
            &path,
            Host {
                name: "Prod API 01".into(),
                address: "10.0.2.16".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(twin.id, "prod-api-01-2");

        // Atualiza pelo id.
        let mut changed = saved.clone();
        changed.port = Some(2222);
        changed.tab_name = "{usuario}@prod".into();
        changed.color = "#EF4444".into();
        save_in(&path, changed).unwrap();
        let hosts = read_hydra_hosts(&path).unwrap();
        assert_eq!(hosts.len(), 2);
        assert_eq!(hosts[0].port, Some(2222));
        assert_eq!(hosts[0].tab_name, "{usuario}@prod");
        assert_eq!(hosts[0].color, "#ef4444");

        delete_in(&path, "prod-api-01").unwrap();
        let hosts = read_hydra_hosts(&path).unwrap();
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].id, "prod-api-01-2");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn rejects_incomplete_hosts() {
        let path = std::env::temp_dir().join("hydra-hosts-invalido.toml");
        assert!(save_in(&path, Host::default()).is_err());
        assert!(
            save_in(
                &path,
                Host {
                    name: "x".into(),
                    address: "a b".into(),
                    ..Default::default()
                }
            )
            .is_err()
        );
        assert!(!path.exists());
    }
}
