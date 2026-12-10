// SPDX-License-Identifier: GPL-3.0-or-later
//! `atalhos.toml`: padrões do repositório + diferenças do usuário.

use crate::paths::{app_dir, write_atomic};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const DEFAULTS: &str = include_str!("../../../config/atalhos.toml");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Macro {
    pub teclas: String,
    pub nome: String,
    pub enviar: String,
    #[serde(default)]
    pub so_em: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Keymap {
    /// ação -> combinações já normalizadas para o sistema
    pub bindings: BTreeMap<String, Vec<String>>,
    pub defaults: BTreeMap<String, Vec<String>>,
    pub macros: Vec<Macro>,
    pub conflicts: Vec<Conflict>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Conflict {
    pub combo: String,
    pub actions: Vec<String>,
}

pub fn keymap_path() -> PathBuf {
    app_dir().join("atalhos.toml")
}

/// `Mod` vira ⌘ no macOS e Ctrl+Shift nos outros; modificadores em ordem fixa.
pub fn normalize(combo: &str, macos: bool) -> String {
    let (mut ctrl, mut alt, mut shift, mut meta) = (false, false, false, false);
    let mut key = String::new();
    // "Ctrl++" não existe no formato; a tecla é sempre o último pedaço.
    for part in combo.split('+').filter(|p| !p.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "mod" if macos => meta = true,
            "mod" => (ctrl, shift) = (true, true),
            "ctrl" | "control" => ctrl = true,
            "alt" | "option" => alt = true,
            "shift" => shift = true,
            "cmd" | "super" | "win" | "meta" => meta = true,
            "space" => key = "Espaco".into(),
            "up" => key = "Cima".into(),
            "down" => key = "Baixo".into(),
            "left" => key = "Esquerda".into(),
            "right" => key = "Direita".into(),
            _ if part.chars().count() == 1 => key = part.to_uppercase(),
            _ => key = part.to_string(),
        }
    }
    if key.is_empty() {
        return String::new();
    }
    let mut out = Vec::new();
    for (on, name) in [
        (ctrl, "Ctrl"),
        (alt, "Alt"),
        (shift, "Shift"),
        (meta, "Cmd"),
    ] {
        if on {
            out.push(name.to_string());
        }
    }
    out.push(key);
    out.join("+")
}

fn combos(value: &toml::Value, macos: bool) -> Vec<String> {
    let raw: Vec<&str> = match value {
        toml::Value::String(s) => vec![s.as_str()],
        toml::Value::Array(a) => a.iter().filter_map(|v| v.as_str()).collect(),
        _ => Vec::new(),
    };
    raw.into_iter()
        .map(|c| normalize(c, macos))
        .filter(|c| !c.is_empty())
        .collect()
}

#[derive(Default)]
struct Parsed {
    bindings: BTreeMap<String, Vec<String>>,
    macros: Vec<Macro>,
}

fn parse(text: &str, macos: bool) -> Result<Parsed> {
    let doc: toml::Table = toml::from_str(text)?;
    let mut parsed = Parsed::default();
    if let Some(table) = doc.get("atalhos").and_then(|v| v.as_table()) {
        for (action, value) in table {
            if !value.is_table() {
                parsed.bindings.insert(action.clone(), combos(value, macos));
            }
        }
        if let Some(mac) = table.get("macos").and_then(|v| v.as_table()) {
            if macos {
                for (action, value) in mac {
                    parsed.bindings.insert(action.clone(), combos(value, macos));
                }
            }
        }
    }
    if let Some(list) = doc.get("macro") {
        parsed.macros = list.clone().try_into().context("[[macro]]")?;
        for m in &mut parsed.macros {
            m.teclas = normalize(&m.teclas, macos);
        }
    }
    Ok(parsed)
}

// Atalhos de contexto só valem na tela de Requisições, então não disputam com os globais.
fn is_contextual(action: &str) -> bool {
    action.starts_with("req.") && action != "req.painel" && action != "req.ambiente"
}

fn conflicts(bindings: &BTreeMap<String, Vec<String>>, macros: &[Macro]) -> Vec<Conflict> {
    let mut used: BTreeMap<(bool, &str), Vec<String>> = BTreeMap::new();
    for (action, list) in bindings {
        for combo in list {
            used.entry((is_contextual(action), combo))
                .or_default()
                .push(action.clone());
        }
    }
    for m in macros {
        used.entry((false, &m.teclas))
            .or_default()
            .push(format!("macro: {}", m.nome));
    }
    used.into_iter()
        .filter(|(_, actions)| actions.len() > 1)
        .map(|((_, combo), actions)| Conflict {
            combo: combo.to_string(),
            actions,
        })
        .collect()
}

pub fn build(user: &str, macos: bool) -> Result<Keymap> {
    let defaults = parse(DEFAULTS, macos)?;
    let user = parse(user, macos)?;
    let mut bindings = defaults.bindings.clone();
    bindings.extend(user.bindings);
    // As macros do modelo são exemplos: só valem as que o usuário escreveu.
    let conflicts = conflicts(&bindings, &user.macros);
    Ok(Keymap {
        bindings,
        defaults: defaults.bindings,
        macros: user.macros,
        conflicts,
    })
}

pub fn load(path: &Path) -> Result<Keymap> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e.into()),
    };
    build(&text, cfg!(target_os = "macos")).with_context(|| format!("{}", path.display()))
}

/// Grava só a diferença, preservando comentários. `None` restaura o padrão.
pub fn set_binding(path: &Path, action: &str, combo: Option<&str>) -> Result<()> {
    let text = std::fs::read_to_string(path).unwrap_or_else(|_| "versao = 1\n".into());
    let mut doc: toml_edit::DocumentMut = text.parse()?;
    if !doc.contains_key("atalhos") {
        doc["atalhos"] = toml_edit::table();
    }
    let table = doc["atalhos"]
        .as_table_mut()
        .context("[atalhos] não é uma tabela")?;
    match combo {
        Some(c) => table[action] = toml_edit::value(c),
        None => {
            table.remove(action);
        }
    }
    write_atomic(path, doc.to_string().as_bytes())?;
    Ok(())
}

pub fn restore_all(path: &Path) -> Result<()> {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let mut doc: toml_edit::DocumentMut = text.parse()?;
    doc.remove("atalhos");
    write_atomic(path, doc.to_string().as_bytes())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mod_depends_on_the_system() {
        assert_eq!(normalize("Mod+t", false), "Ctrl+Shift+T");
        assert_eq!(normalize("Mod+T", true), "Cmd+T");
        assert_eq!(normalize("shift+ctrl+Tab", false), "Ctrl+Shift+Tab");
        assert_eq!(normalize("Alt+Shift+=", false), "Alt+Shift+=");
        assert_eq!(normalize("", false), "");
    }

    #[test]
    fn user_file_overrides_only_what_it_says() {
        let map = build(
            "[atalhos]\n\"aba.nova\" = [\"F1\", \"Mod+Y\"]\n\"aba.fechar\" = \"\"\n",
            false,
        )
        .unwrap();
        assert_eq!(map.bindings["aba.nova"], ["F1", "Ctrl+Shift+Y"]);
        assert!(map.bindings["aba.fechar"].is_empty());
        assert_eq!(map.bindings["app.atalhos"], ["Ctrl+K"]);
        assert!(map.macros.is_empty());
    }

    #[test]
    fn defaults_have_no_conflicts() {
        assert_eq!(build("", false).unwrap().conflicts, []);
        assert_eq!(build("", true).unwrap().conflicts, []);
    }

    #[test]
    fn conflicts_are_reported() {
        let map = build("[atalhos]\n\"aba.nova\" = \"Ctrl+K\"\n", false).unwrap();
        assert_eq!(map.conflicts[0].actions, ["aba.nova", "app.atalhos"]);
    }

    #[test]
    fn saving_a_binding_keeps_comments() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("atalhos.toml");
        std::fs::write(&path, "# meu comentário\nversao = 1\n").unwrap();
        set_binding(&path, "aba.nova", Some("F4")).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("# meu comentário"));
        assert_eq!(load(&path).unwrap().bindings["aba.nova"], ["F4"]);
        set_binding(&path, "aba.nova", None).unwrap();
        assert!(!std::fs::read_to_string(&path).unwrap().contains("F4"));
    }
}
