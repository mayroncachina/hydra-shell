// SPDX-License-Identifier: GPL-3.0-or-later
//! Nerd Fonts instaladas no computador, para a lista de fontes do terminal.
//!
//! Lê só o nome da família nos arquivos das pastas de fontes do sistema e do usuário.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// Pastas onde o sistema guarda as fontes.
fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(windows) {
        if let Some(windir) = std::env::var_os("WINDIR") {
            dirs.push(PathBuf::from(windir).join("Fonts"));
        }
        // Instaladas "só para mim" no Windows 10 e 11.
        if let Some(local) = dirs::data_local_dir() {
            dirs.push(local.join("Microsoft").join("Windows").join("Fonts"));
        }
    } else if cfg!(target_os = "macos") {
        dirs.push(PathBuf::from("/Library/Fonts"));
        dirs.push(PathBuf::from("/System/Library/Fonts"));
        if let Some(home) = dirs::home_dir() {
            dirs.push(home.join("Library").join("Fonts"));
        }
    } else {
        dirs.push(PathBuf::from("/usr/share/fonts"));
        dirs.push(PathBuf::from("/usr/local/share/fonts"));
        if let Some(data) = dirs::data_dir() {
            dirs.push(data.join("fonts"));
        }
        if let Some(home) = dirs::home_dir() {
            dirs.push(home.join(".fonts"));
        }
    }
    dirs
}

/// O nome tem cara de Nerd Font ("JetBrainsMono Nerd Font Mono", "MesloLGS NF", "Hack NFM").
fn is_nerd_font(family: &str) -> bool {
    let lower = family.to_lowercase();
    lower.contains("nerd font")
        || family
            .split_whitespace()
            .last()
            .is_some_and(|w| matches!(w, "NF" | "NFM" | "NFP"))
}

/// Família tipográfica do arquivo (a "tipográfica", id 16, quando existe; senão a de sempre, id 1).
fn family_of(data: &[u8]) -> Option<String> {
    let face = ttf_parser::Face::parse(data, 0).ok()?;
    let mut found: Option<(u16, String)> = None;
    for name in face.names() {
        if name.name_id != 16 && name.name_id != 1 {
            continue;
        }
        let Some(text) = name.to_string() else {
            continue;
        };
        let better = match &found {
            None => true,
            Some((id, _)) => name.name_id == 16 && *id != 16,
        };
        if better {
            found = Some((name.name_id, text));
        }
    }
    found.map(|(_, text)| text)
}

fn scan(dir: &Path, depth: u8, out: &mut BTreeSet<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            // No Linux as fontes ficam em subpastas.
            if depth < 4 {
                scan(&path, depth + 1, out);
            }
            continue;
        }
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_lowercase();
        let is_font = name.ends_with(".ttf") || name.ends_with(".otf");
        // O nome do arquivo quase sempre já diz se é Nerd Font: evita abrir as centenas de fontes do sistema.
        if !is_font || !(name.contains("nerd") || name.contains("nf")) {
            continue;
        }
        // "Symbols Nerd Font" só tem ícones, sem letras: não serve de fonte do terminal.
        if let Some(family) = std::fs::read(&path).ok().and_then(|data| family_of(&data))
            && is_nerd_font(&family)
            && !family.starts_with("Symbols")
        {
            out.insert(family);
        }
    }
}

/// Nerd Fonts instaladas, em ordem alfabética.
#[tauri::command]
pub async fn nerd_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut out = BTreeSet::new();
        for dir in font_dirs() {
            scan(&dir, 0, &mut out);
        }
        out.into_iter().collect()
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_nerd_font_names() {
        assert!(is_nerd_font("JetBrainsMono Nerd Font Mono"));
        assert!(is_nerd_font("MesloLGS NF"));
        assert!(is_nerd_font("Hack NFM"));
        assert!(!is_nerd_font("Cascadia Mono"));
        assert!(!is_nerd_font("NF Sans"));
    }

    #[test]
    fn reads_family_from_bundled_font() {
        let data = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/theme/fontes/SymbolsNerdFontMono-Regular.ttf"
        ))
        .unwrap();
        assert_eq!(family_of(&data).as_deref(), Some("Symbols Nerd Font Mono"));
    }
}
