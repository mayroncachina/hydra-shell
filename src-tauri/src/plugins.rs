// SPDX-License-Identifier: GPL-3.0-or-later
//! Plugins: cada um é uma pasta em `<config>/plugins/<id>/` com um `plugin.json`
//! (o manifesto) e, se tiver código, um arquivo JavaScript.
//!
//! O núcleo só lê os arquivos e guarda em `plugins.json` quais estão ligados e quais
//! permissões a pessoa aprovou. O código roda na interface, isolado (iframe sem
//! origem, sem rede e sem acesso ao app), e só conversa por mensagens.

use crate::config::config_dir;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;

const STATE_FILE: &str = "plugins.json";
const MANIFEST: &str = "plugin.json";
/// Tamanho máximo do código de um plugin.
const MAX_CODE: u64 = 1024 * 1024;

/// Permissões que existem hoje. Qualquer outra deixa o plugin sem poder ligar.
pub const PERMISSIONS: [&str; 5] = ["sessoes", "notificacoes", "rede", "arquivos", "ambiente"];
/// Variáveis que um plugin não pode trocar: mudariam qual programa roda ou o que roda antes.
const ENV_DENIED: [&str; 17] = [
    "TERM",
    "COLORTERM",
    "TERM_PROGRAM",
    "PATH",
    "PATHEXT",
    "COMSPEC",
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "PSMODULEPATH",
    "PROMPT_COMMAND",
    "BASH_ENV",
    "ENV",
    "ZDOTDIR",
    "NODE_OPTIONS",
    "PYTHONSTARTUP",
    "PYTHONPATH",
    "SHELL",
];
/// Arquivos do plugin: tamanho máximo de cada um e quantos podem existir.
const MAX_DATA_FILE: usize = 1024 * 1024;
const MAX_DATA_FILES: usize = 200;
/// Resposta máxima de `hydra.fetch`.
const MAX_FETCH: usize = 2 * 1024 * 1024;

fn dir() -> PathBuf {
    config_dir().join("plugins")
}

/// Onde cada plugin guarda os próprios arquivos (fora da pasta do código).
fn data_dir(id: &str) -> PathBuf {
    config_dir().join("plugins-dados").join(id)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ThemeDef {
    pub id: String,
    #[serde(alias = "nome")]
    pub name: String,
    /// Variáveis CSS da interface, sem o "--".
    #[serde(default, alias = "interface")]
    pub ui: BTreeMap<String, String>,
    /// Cores do terminal (as mesmas chaves do xterm.js).
    #[serde(default)]
    pub terminal: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize)]
struct Manifest {
    id: String,
    #[serde(alias = "nome")]
    name: String,
    #[serde(default, alias = "versao")]
    version: String,
    #[serde(default, alias = "descricao")]
    description: String,
    #[serde(default, alias = "permissoes")]
    permissions: Vec<String>,
    /// Arquivo de código, relativo à pasta do plugin.
    #[serde(default, alias = "principal")]
    main: Option<String>,
    #[serde(default, alias = "temas")]
    themes: Vec<ThemeDef>,
    /// Endereços que `hydra.fetch` pode chamar (permissão "rede"): `api.exemplo.com` ou `*.exemplo.com`.
    #[serde(default, alias = "rede")]
    network: Vec<String>,
    /// Variáveis de ambiente para os shells locais (permissão "ambiente").
    #[serde(default, alias = "ambiente")]
    env: BTreeMap<String, String>,
}

impl Manifest {
    /// O que a pessoa aprova além das permissões: se mudar, o plugin pede de novo.
    fn scope(&self) -> String {
        serde_json::to_string(&(&self.network, &self.env)).unwrap_or_default()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Choice {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    approved: Vec<String>,
    /// Endereços e variáveis que foram aprovados junto.
    #[serde(default)]
    scope: String,
}

impl Choice {
    fn allows(&self, m: &Manifest) -> bool {
        self.enabled
            && m.permissions.iter().all(|p| self.approved.contains(p))
            && self.scope == m.scope()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    id: String,
    name: String,
    version: String,
    description: String,
    permissions: Vec<String>,
    themes: Vec<ThemeDef>,
    network: Vec<String>,
    env: BTreeMap<String, String>,
    /// O código, só quando o plugin está ligado.
    code: Option<String>,
    has_code: bool,
    enabled: bool,
    approved: Vec<String>,
    /// Problema no manifesto ou no código (o plugin fica desligado).
    error: Option<String>,
    folder: String,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn load_state() -> BTreeMap<String, Choice> {
    std::fs::read_to_string(config_dir().join(STATE_FILE))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_state(state: &BTreeMap<String, Choice>) -> Result<(), String> {
    let text = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{STATE_FILE}.tmp"));
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(STATE_FILE)).map_err(|e| e.to_string())
}

/// Lê um plugin da pasta. `Err` vira um item com o problema, para a tela mostrar.
fn read_plugin(folder: &std::path::Path) -> Result<(Manifest, Option<String>), String> {
    let text =
        std::fs::read_to_string(folder.join(MANIFEST)).map_err(|e| format!("{MANIFEST}: {e}"))?;
    let m: Manifest =
        serde_json::from_str(&text).map_err(|e| format!("{MANIFEST} inválido: {e}"))?;
    if !valid_id(&m.id) {
        return Err("id inválido (use letras minúsculas, números e -)".into());
    }
    let unknown: Vec<&str> = m
        .permissions
        .iter()
        .map(String::as_str)
        .filter(|p| !PERMISSIONS.contains(p))
        .collect();
    if !unknown.is_empty() {
        return Err(format!(
            "permissão que o Hydra ainda não tem: {}",
            unknown.join(", ")
        ));
    }
    let has = |p: &str| m.permissions.iter().any(|x| x == p);
    if has("rede") != !m.network.is_empty() {
        return Err("a permissão \"rede\" e a lista \"rede\" com os endereços andam juntas".into());
    }
    if let Some(bad) = m.network.iter().find(|h| !valid_host_pattern(h)) {
        return Err(format!("endereço inválido em \"rede\": {bad}"));
    }
    if has("ambiente") != !m.env.is_empty() {
        return Err(
            "a permissão \"ambiente\" e a lista \"ambiente\" com as variáveis andam juntas".into(),
        );
    }
    for (k, v) in &m.env {
        let name_ok = !k.is_empty()
            && k.len() <= 64
            && k.chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
            && !k.starts_with(|c: char| c.is_ascii_digit());
        if !name_ok || ENV_DENIED.contains(&k.as_str()) || k.starts_with("DYLD_") {
            return Err(format!("variável que um plugin não pode definir: {k}"));
        }
        if v.len() > 1000 || v.contains(['\0', '\n', '\r']) {
            return Err(format!("valor inválido para {k}"));
        }
    }
    for t in &m.themes {
        if !valid_id(&t.id) {
            return Err(format!("tema com id inválido: {}", t.id));
        }
    }
    let code = match &m.main {
        None => None,
        Some(main) => {
            // Só um arquivo dentro da própria pasta.
            if main.contains(['/', '\\']) || main.contains("..") || !main.ends_with(".js") {
                return Err("\"principal\" deve ser um arquivo .js na pasta do plugin".into());
            }
            let path = folder.join(main);
            let size = std::fs::metadata(&path)
                .map_err(|e| format!("{main}: {e}"))?
                .len();
            if size > MAX_CODE {
                return Err(format!("{main} passa de 1 MB"));
            }
            Some(std::fs::read_to_string(&path).map_err(|e| format!("{main}: {e}"))?)
        }
    };
    Ok((m, code))
}

#[tauri::command]
pub fn plugins_list() -> Result<Vec<PluginInfo>, String> {
    let state = load_state();
    let mut out = Vec::new();
    let entries = match std::fs::read_dir(dir()) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(e.to_string()),
    };
    for entry in entries.flatten() {
        let folder = entry.path();
        if !folder.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        match read_plugin(&folder) {
            Ok((m, code)) => {
                let choice = state.get(&m.id).cloned().unwrap_or_default();
                // Uma permissão nova no manifesto ainda não foi aprovada: desliga até aprovar.
                let enabled = choice.allows(&m) && m.id == name;
                out.push(PluginInfo {
                    error: (m.id != name)
                        .then(|| format!("a pasta deve ter o nome do id ({})", m.id)),
                    has_code: code.is_some(),
                    code: if enabled { code } else { None },
                    id: m.id,
                    name: m.name,
                    version: m.version,
                    description: m.description,
                    permissions: m.permissions,
                    themes: m.themes,
                    network: m.network,
                    env: m.env,
                    enabled,
                    approved: choice.approved,
                    folder: folder.display().to_string(),
                });
            }
            Err(error) => out.push(PluginInfo {
                id: name.clone(),
                name,
                version: String::new(),
                description: String::new(),
                permissions: Vec::new(),
                themes: Vec::new(),
                network: Vec::new(),
                env: BTreeMap::new(),
                code: None,
                has_code: false,
                enabled: false,
                approved: Vec::new(),
                error: Some(error),
                folder: folder.display().to_string(),
            }),
        }
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(out)
}

/// Liga ou desliga. Ligar aprova as permissões que o manifesto pede.
#[tauri::command]
pub fn plugins_set(id: String, enabled: bool) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("id inválido".into());
    }
    let (manifest, _) = read_plugin(&dir().join(&id))?;
    let mut state = load_state();
    let choice = state.entry(id).or_default();
    choice.enabled = enabled;
    choice.scope = if enabled {
        manifest.scope()
    } else {
        String::new()
    };
    choice.approved = if enabled {
        manifest.permissions
    } else {
        Vec::new()
    };
    save_state(&state)
}

/// `*.exemplo.com`, `exemplo.com`, `localhost` ou `localhost:8080`.
fn valid_host_pattern(h: &str) -> bool {
    let h = h.strip_prefix("*.").unwrap_or(h);
    let (name, port) = h.split_once(':').unwrap_or((h, ""));
    !name.is_empty()
        && name.len() <= 253
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && (port.is_empty() || port.parse::<u16>().is_ok())
}

fn host_allowed(patterns: &[String], url: &reqwest::Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    let with_port = url.port().map(|p| format!("{host}:{p}"));
    patterns.iter().any(|p| {
        let p = p.to_ascii_lowercase();
        if let Some(base) = p.strip_prefix("*.") {
            host.ends_with(&format!(".{base}"))
        } else if p.contains(':') {
            with_port.as_deref() == Some(p.as_str())
        } else {
            host == p
        }
    })
}

/// O plugin, se estiver ligado e com esta permissão aprovada. O núcleo confere de novo
/// tudo o que a interface já conferiu.
fn approved(id: &str, permission: &str) -> Result<Manifest, String> {
    if !valid_id(id) {
        return Err("id inválido".into());
    }
    let (m, _) = read_plugin(&dir().join(id))?;
    let choice = load_state().get(id).cloned().unwrap_or_default();
    if !choice.allows(&m) || !m.permissions.iter().any(|p| p == permission) {
        return Err(format!(
            "o plugin {id} não tem a permissão \"{permission}\""
        ));
    }
    Ok(m)
}

/// Variáveis que os plugins ligados põem nos shells locais.
pub fn shell_env() -> Vec<(String, String)> {
    let Ok(list) = plugins_list() else {
        return Vec::new();
    };
    list.into_iter()
        .filter(|p| p.enabled && p.permissions.iter().any(|x| x == "ambiente"))
        .flat_map(|p| p.env)
        .collect()
}

#[derive(Serialize)]
pub struct FetchReply {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

/// `hydra.fetch`: só para os endereços que o manifesto declara, sem cookies, com limite.
#[tauri::command(async)]
pub async fn plugins_fetch(
    id: String,
    url: String,
    method: Option<String>,
    headers: Option<Vec<(String, String)>>,
    body: Option<String>,
) -> Result<FetchReply, String> {
    let m = approved(&id, "rede")?;
    let parsed = reqwest::Url::parse(&url).map_err(|_| "endereço inválido".to_string())?;
    if !matches!(parsed.scheme(), "https" | "http") || !host_allowed(&m.network, &parsed) {
        return Err(format!(
            "{} não está na lista \"rede\" do plugin",
            parsed.host_str().unwrap_or("?")
        ));
    }
    crate::requests::crypto();
    let allowed = m.network.clone();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(concat!(
            "HydraShell/",
            env!("CARGO_PKG_VERSION"),
            " (plugin)"
        ))
        .redirect(reqwest::redirect::Policy::custom(move |a| {
            if a.previous().len() < 5 && host_allowed(&allowed, a.url()) {
                a.follow()
            } else {
                a.stop()
            }
        }))
        .build()
        .map_err(|e| e.to_string())?;
    let method =
        reqwest::Method::from_bytes(method.as_deref().unwrap_or("GET").to_uppercase().as_bytes())
            .map_err(|_| "método inválido".to_string())?;
    let mut req = client.request(method, parsed);
    for (k, v) in headers.unwrap_or_default() {
        req = req.header(k, v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    let mut resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let headers = resp
        .headers()
        .iter()
        .filter(|(k, _)| k.as_str() != "set-cookie")
        .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("").to_string()))
        .collect();
    let mut bytes = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > MAX_FETCH {
            return Err("resposta passa de 2 MB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(FetchReply {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    })
}

fn data_file(id: &str, name: &str) -> Result<PathBuf, String> {
    approved(id, "arquivos")?;
    let ok = !name.is_empty()
        && name.len() <= 80
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    if !ok {
        return Err("nome de arquivo inválido (letras, números, . - _)".into());
    }
    Ok(data_dir(id).join(name))
}

/// Arquivos do próprio plugin: `hydra.arquivos.ler/gravar/listar/apagar`.
#[tauri::command]
pub fn plugins_data_read(id: String, name: String) -> Result<Option<String>, String> {
    match std::fs::read_to_string(data_file(&id, &name)?) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn plugins_data_write(id: String, name: String, content: String) -> Result<(), String> {
    let path = data_file(&id, &name)?;
    if content.len() > MAX_DATA_FILE {
        return Err("arquivo passa de 1 MB".into());
    }
    let folder = data_dir(&id);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    if !path.exists() && std::fs::read_dir(&folder).map_or(0, |d| d.count()) >= MAX_DATA_FILES {
        return Err("limite de 200 arquivos".into());
    }
    std::fs::write(path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn plugins_data_list(id: String) -> Result<Vec<String>, String> {
    approved(&id, "arquivos")?;
    let mut out: Vec<String> = match std::fs::read_dir(data_dir(&id)) {
        Ok(d) => d
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect(),
        Err(_) => Vec::new(),
    };
    out.sort();
    Ok(out)
}

#[tauri::command]
pub fn plugins_data_delete(id: String, name: String) -> Result<(), String> {
    match std::fs::remove_file(data_file(&id, &name)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Abre a pasta de plugins no explorador de arquivos (cria se não existir).
#[tauri::command]
pub fn plugins_open_folder() -> Result<(), String> {
    let d = dir();
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    tauri_plugin_opener::open_path(&d, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &std::path::Path, name: &str, text: &str) {
        std::fs::write(dir.join(name), text).unwrap();
    }

    #[test]
    fn reads_manifest_and_rejects_unsafe_ones() {
        let base = std::env::temp_dir().join(format!("hydra-plugins-{}", std::process::id()));
        let ok = base.join("ola");
        std::fs::create_dir_all(&ok).unwrap();
        write(
            &ok,
            MANIFEST,
            r##"{"id":"ola","nome":"Olá","permissoes":["notificacoes"],"principal":"main.js",
                "temas":[{"id":"neon","nome":"Neon","interface":{"bg-base":"#000"}}]}"##,
        );
        write(&ok, "main.js", "hydra.notify('oi')");
        let (m, code) = read_plugin(&ok).unwrap();
        assert_eq!(m.name, "Olá");
        assert_eq!(m.themes[0].ui["bg-base"], "#000");
        assert_eq!(code.as_deref(), Some("hydra.notify('oi')"));

        write(
            &ok,
            MANIFEST,
            r#"{"id":"ola","nome":"x","principal":"../fora.js"}"#,
        );
        assert!(read_plugin(&ok).is_err());
        write(
            &ok,
            MANIFEST,
            r#"{"id":"ola","nome":"x","permissoes":["camera"]}"#,
        );
        assert!(read_plugin(&ok).unwrap_err().contains("camera"));
        write(&ok, MANIFEST, r#"{"id":"Ola Mundo","nome":"x"}"#);
        assert!(read_plugin(&ok).is_err());
        // rede e ambiente: a permissão e a lista andam juntas; PATH não pode
        write(
            &ok,
            MANIFEST,
            r#"{"id":"ola","nome":"x","permissoes":["rede"]}"#,
        );
        assert!(read_plugin(&ok).is_err());
        write(
            &ok,
            MANIFEST,
            r#"{"id":"ola","nome":"x","permissoes":["ambiente"],"ambiente":{"PATH":"c:\\x"}}"#,
        );
        assert!(read_plugin(&ok).unwrap_err().contains("PATH"));
        write(
            &ok,
            MANIFEST,
            r#"{"id":"ola","nome":"x","permissoes":["rede","ambiente"],"rede":["*.github.com","localhost:8080"],"ambiente":{"MEU_TOKEN_NOME":"a"}}"#,
        );
        let (m, _) = read_plugin(&ok).unwrap();
        let url = |u: &str| reqwest::Url::parse(u).unwrap();
        assert!(host_allowed(&m.network, &url("https://api.github.com/x")));
        assert!(!host_allowed(
            &m.network,
            &url("https://github.com.mal.com/")
        ));
        assert!(!host_allowed(&m.network, &url("https://github.com/")));
        assert!(host_allowed(&m.network, &url("http://localhost:8080/")));
        assert!(!host_allowed(&m.network, &url("http://localhost:9090/")));
        let _ = std::fs::remove_dir_all(&base);
    }
}
