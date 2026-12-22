// SPDX-License-Identifier: GPL-3.0-or-later
//! Snippets: comandos guardados com variáveis (`snippets.toml` na pasta de configuração).
//!
//! As variáveis ficam no próprio texto (`{container}`, `{linhas=200}`) e são preenchidas na
//! hora de rodar, então o arquivo não guarda valores. O núcleo só lê e grava a lista; a
//! troca das variáveis é da interface.

use crate::config::config_dir;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

pub const SNIPPETS_FILE: &str = "snippets.toml";
/// Limites para um arquivo que alguém editou à mão não travar o app.
const MAX_FILE: u64 = 2 * 1024 * 1024;
const MAX_COMMAND: usize = 64 * 1024;
const MAX_NAME: usize = 200;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
    /// Grupo da lateral (Docker, Git…); vazio fica em "Sem grupo".
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub group: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
    #[serde(default)]
    pub uses: u32,
    /// Última vez que rodou (ms desde 1970); 0 se nunca.
    #[serde(default, alias = "last_used")]
    pub last_used: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct File {
    #[serde(default, rename = "snippet")]
    snippets: Vec<Snippet>,
}

/// Uma gravação por vez: duas janelas salvando juntas não perdem snippets.
static LOCK: Mutex<()> = Mutex::new(());

fn read(path: &Path) -> Result<Vec<Snippet>, String> {
    match std::fs::metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("{}: {e}", path.display())),
        Ok(m) if m.len() > MAX_FILE => {
            return Err(format!("{}: arquivo grande demais", path.display()));
        }
        Ok(_) => {}
    }
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let file: File = toml::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(file.snippets)
}

fn write(path: &Path, snippets: &[Snippet]) -> Result<(), String> {
    let text = toml::to_string_pretty(&File {
        snippets: snippets.to_vec(),
    })
    .map_err(|e| e.to_string())?;
    let head = "# Snippets do Hydra Shell. Variáveis: {nome} ou {nome=padrão}.\n\n";
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Grava ao lado e troca: o app fechando no meio não deixa o arquivo pela metade.
    let tmp = path.with_extension("toml.tmp");
    std::fs::write(&tmp, format!("{head}{text}")).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

fn check(s: &Snippet) -> Result<(), String> {
    if s.name.trim().is_empty() {
        return Err("Dê um nome ao snippet.".into());
    }
    if s.command.trim().is_empty() {
        return Err("O comando está vazio.".into());
    }
    if s.name.len() > MAX_NAME || s.group.len() > MAX_NAME {
        return Err("Nome ou grupo longo demais.".into());
    }
    if s.command.len() > MAX_COMMAND || s.description.len() > MAX_COMMAND {
        return Err("Comando longo demais.".into());
    }
    Ok(())
}

fn new_id() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("s{nanos:x}")
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Guarda (novo ou editado) e devolve como ficou. Uso e data de uso não mudam ao editar.
fn save_in(path: &Path, mut snippet: Snippet) -> Result<Snippet, String> {
    snippet.name = snippet.name.trim().to_string();
    snippet.group = snippet.group.trim().to_string();
    snippet.command = snippet.command.trim_end().to_string();
    check(&snippet)?;
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read(path)?;
    match all
        .iter_mut()
        .find(|s| !snippet.id.is_empty() && s.id == snippet.id)
    {
        Some(old) => {
            snippet.uses = old.uses;
            snippet.last_used = old.last_used;
            *old = snippet.clone();
        }
        None => {
            snippet.id = new_id();
            snippet.uses = 0;
            snippet.last_used = 0;
            all.push(snippet.clone());
        }
    }
    write(path, &all)?;
    Ok(snippet)
}

fn remove_in(path: &Path, id: &str) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read(path)?;
    let before = all.len();
    all.retain(|s| s.id != id);
    if all.len() != before {
        write(path, &all)?;
    }
    Ok(())
}

fn used_in(path: &Path, id: &str) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = read(path)?;
    if let Some(s) = all.iter_mut().find(|s| s.id == id) {
        s.uses = s.uses.saturating_add(1);
        s.last_used = now_ms();
        write(path, &all)?;
    }
    Ok(())
}

#[tauri::command]
pub fn snippets_list() -> Result<Vec<Snippet>, String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    read(&config_dir().join(SNIPPETS_FILE))
}

#[tauri::command]
pub fn snippets_save(snippet: Snippet) -> Result<Snippet, String> {
    save_in(&config_dir().join(SNIPPETS_FILE), snippet)
}

#[tauri::command]
pub fn snippets_remove(id: String) -> Result<(), String> {
    remove_in(&config_dir().join(SNIPPETS_FILE), &id)
}

#[tauri::command]
pub fn snippets_used(id: String) -> Result<(), String> {
    used_in(&config_dir().join(SNIPPETS_FILE), &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("hydra-snippets-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir.join(SNIPPETS_FILE)
    }

    #[test]
    fn saves_edits_and_removes() {
        let path = temp("crud");
        assert!(read(&path).unwrap().is_empty());
        let s = save_in(
            &path,
            Snippet {
                name: " Logs ".into(),
                command: "docker logs --tail {linhas=200} -f {container}\n".into(),
                group: "Docker".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(!s.id.is_empty());
        assert_eq!(s.name, "Logs");
        assert_eq!(s.command, "docker logs --tail {linhas=200} -f {container}");
        used_in(&path, &s.id).unwrap();
        used_in(&path, &s.id).unwrap();
        // Editar não zera o uso.
        let edited = save_in(
            &path,
            Snippet {
                name: "Logs de um container".into(),
                uses: 0,
                ..s.clone()
            },
        )
        .unwrap();
        assert_eq!(edited.uses, 2);
        let all = read(&path).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].name, "Logs de um container");
        assert!(all[0].last_used > 0);
        // O arquivo continua legível à mão.
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("[[snippet]]"), "{text}");
        remove_in(&path, &s.id).unwrap();
        assert!(read(&path).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn rejects_empty() {
        let path = temp("vazio");
        assert!(save_in(&path, Snippet::default()).is_err());
        assert!(
            save_in(
                &path,
                Snippet {
                    name: "x".into(),
                    command: "  ".into(),
                    ..Default::default()
                }
            )
            .is_err()
        );
        assert!(!path.exists());
    }
}
