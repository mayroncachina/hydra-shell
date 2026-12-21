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
pub const PERMISSIONS: [&str; 2] = ["sessoes", "notificacoes"];

fn dir() -> PathBuf {
    config_dir().join("plugins")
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
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Choice {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    approved: Vec<String>,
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
                let all_approved = m.permissions.iter().all(|p| choice.approved.contains(p));
                let enabled = choice.enabled && all_approved && m.id == name;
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
    choice.approved = if enabled {
        manifest.permissions
    } else {
        Vec::new()
    };
    save_state(&state)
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
            r#"{"id":"ola","nome":"x","permissoes":["arquivos"]}"#,
        );
        assert!(read_plugin(&ok).unwrap_err().contains("arquivos"));
        write(&ok, MANIFEST, r#"{"id":"Ola Mundo","nome":"x"}"#);
        assert!(read_plugin(&ok).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }
}
