// SPDX-License-Identifier: GPL-3.0-or-later
//! Ícones próprios (SVG ou PNG) para abas e conexões, em `icones/` na pasta de configuração.
//!
//! O id gravado em `hosts.toml` e `sessoes.json` é `proprio:<hash>.<ext>`. A interface recebe
//! cada ícone como `data:` URL e mostra num `<img>`, que não roda script; mesmo assim um SVG
//! com script, eventos, entidades ou referências externas é recusado na entrada.

use crate::config::config_dir;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const PREFIX: &str = "proprio:";
const DIR: &str = "icones";
const MAX_SIZE: u64 = 256 * 1024;
const MAX_ICONS: usize = 200;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomIcon {
    pub id: String,
    /// Nome do arquivo original, para o título.
    pub name: String,
    pub data_url: String,
}

fn dir() -> PathBuf {
    config_dir().join(DIR)
}

/// O que um SVG não pode ter. Comparado em minúsculas e sem espaços.
const SVG_DENY: [&str; 9] = [
    "<script",
    "javascript:",
    "<foreignobject",
    "<!entity",
    "<!doctype",
    "<iframe",
    "<embed",
    "<object",
    "@import",
];

fn check_svg(text: &str) -> Result<(), String> {
    let lower = text.to_lowercase();
    if !lower.contains("<svg") {
        return Err("Não parece um SVG.".into());
    }
    let squeezed: String = lower.chars().filter(|c| !c.is_whitespace()).collect();
    if let Some(bad) = SVG_DENY.iter().find(|d| squeezed.contains(*d)) {
        return Err(format!("SVG recusado: tem {bad}."));
    }
    // Atributos de evento (onload=, onclick=…).
    let bytes = lower.as_bytes();
    for (i, w) in bytes.windows(3).enumerate() {
        if w[0].is_ascii_whitespace() && w[1] == b'o' && w[2] == b'n' {
            let rest = &lower[i + 3..];
            let name: String = rest
                .chars()
                .take_while(|c| c.is_ascii_alphabetic())
                .collect();
            let after = rest[name.len()..].trim_start();
            if !name.is_empty() && after.starts_with('=') {
                return Err(format!("SVG recusado: tem o atributo on{name}."));
            }
        }
    }
    // Só referências internas (#id) ou imagens embutidas.
    for attr in ["href=", "src="] {
        let mut from = 0;
        while let Some(pos) = squeezed[from..].find(attr) {
            let start = from + pos + attr.len();
            let value = squeezed[start..].trim_start_matches(['"', '\'']);
            if !(value.starts_with('#') || value.starts_with("data:image/")) {
                return Err("SVG recusado: aponta para fora do arquivo.".into());
            }
            from = start;
        }
    }
    if squeezed.contains("url(")
        && !squeezed
            .split("url(")
            .skip(1)
            .all(|s| s.trim_start_matches(['"', '\'']).starts_with('#'))
    {
        return Err("SVG recusado: aponta para fora do arquivo.".into());
    }
    Ok(())
}

fn kind(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "svg" => Some("svg"),
        "png" => Some("png"),
        _ => None,
    }
}

fn mime(ext: &str) -> &'static str {
    if ext == "svg" {
        "image/svg+xml"
    } else {
        "image/png"
    }
}

/// Confere e copia para `dir`; devolve o id. O mesmo arquivo duas vezes dá o mesmo id.
fn import_into(dir: &Path, source: &Path) -> Result<CustomIcon, String> {
    let ext = kind(source).ok_or("Escolha um arquivo .svg ou .png.")?;
    let size = std::fs::metadata(source)
        .map_err(|e| format!("{}: {e}", source.display()))?
        .len();
    if size > MAX_SIZE {
        return Err("Ícone grande demais (até 256 KB).".into());
    }
    let data = std::fs::read(source).map_err(|e| format!("{}: {e}", source.display()))?;
    if ext == "png" {
        if !data.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("Não parece um PNG.".into());
        }
    } else {
        let text =
            std::str::from_utf8(&data).map_err(|_| "O SVG precisa estar em UTF-8.".to_string())?;
        check_svg(text)?;
    }
    let hash = Sha256::digest(&data);
    let short: String = hash.iter().take(8).map(|b| format!("{b:02x}")).collect();
    let file = format!("{short}.{ext}");
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let target = dir.join(&file);
    if !target.exists() {
        let count = std::fs::read_dir(dir).map(|r| r.count()).unwrap_or(0);
        if count >= MAX_ICONS {
            return Err(format!("Já são {MAX_ICONS} ícones; apague alguns antes."));
        }
        std::fs::write(&target, &data).map_err(|e| format!("{}: {e}", target.display()))?;
    }
    Ok(CustomIcon {
        id: format!("{PREFIX}{file}"),
        name: source
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("ícone")
            .to_string(),
        data_url: format!(
            "data:{};base64,{}",
            mime(ext),
            crate::requests::base64(&data)
        ),
    })
}

fn list_in(dir: &Path) -> Vec<CustomIcon> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out: Vec<CustomIcon> = entries
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            let ext = kind(&path)?;
            if e.metadata().ok()?.len() > MAX_SIZE {
                return None;
            }
            let data = std::fs::read(&path).ok()?;
            // Um arquivo posto à mão passa pela mesma conferência.
            if ext == "svg" && check_svg(std::str::from_utf8(&data).ok()?).is_err() {
                return None;
            }
            let file = path.file_name()?.to_str()?.to_string();
            Some(CustomIcon {
                id: format!("{PREFIX}{file}"),
                name: file.clone(),
                data_url: format!(
                    "data:{};base64,{}",
                    mime(ext),
                    crate::requests::base64(&data)
                ),
            })
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out.truncate(MAX_ICONS);
    out
}

/// Só o nome do arquivo, sem caminho: o id não escapa da pasta.
fn file_of(id: &str) -> Option<&str> {
    let file = id.strip_prefix(PREFIX)?;
    let ok = !file.is_empty()
        && file
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
        && !file.starts_with('.')
        && kind(Path::new(file)).is_some();
    ok.then_some(file)
}

#[tauri::command]
pub async fn icons_import(path: String) -> Result<CustomIcon, String> {
    tauri::async_runtime::spawn_blocking(move || import_into(&dir(), Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn icons_list() -> Result<Vec<CustomIcon>, String> {
    tauri::async_runtime::spawn_blocking(|| list_in(&dir()))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn icons_remove(id: String) -> Result<(), String> {
    let file = file_of(&id).ok_or("Ícone desconhecido.")?;
    match std::fs::remove_file(dir().join(file)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><defs><linearGradient id="g"/></defs><path fill="url(#g)" d="M0 0h16v16H0z"/><use href="#g"/></svg>"##;

    #[test]
    fn checks_svg() {
        assert!(check_svg(GOOD).is_ok());
        for bad in [
            r#"<svg><script>alert(1)</script></svg>"#,
            r#"<svg onload="x()"></svg>"#,
            r#"<svg><a  onclick = "x"></a></svg>"#,
            r#"<svg><image href="https://exemplo.com/x.png"/></svg>"#,
            r#"<svg><a xlink:href="javascript:alert(1)"/></svg>"#,
            r#"<svg><rect style="fill:url(https://x/y)"/></svg>"#,
            r#"<!DOCTYPE svg [<!ENTITY x "y">]><svg/>"#,
            r#"<svg><foreignObject/></svg>"#,
            "<html></html>",
        ] {
            assert!(check_svg(bad).is_err(), "{bad}");
        }
        // "ontem" no texto não é atributo de evento.
        assert!(check_svg(r#"<svg><title>ontem</title><text> on</text></svg>"#).is_ok());
    }

    #[test]
    fn imports_lists_and_removes() {
        let base = std::env::temp_dir().join(format!("hydra-icones-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let store = base.join("icones");
        let svg = base.join("meu servidor.svg");
        std::fs::write(&svg, GOOD).unwrap();
        let icon = import_into(&store, &svg).unwrap();
        assert!(
            icon.id.starts_with(PREFIX) && icon.id.ends_with(".svg"),
            "{}",
            icon.id
        );
        assert_eq!(icon.name, "meu servidor");
        assert!(icon.data_url.starts_with("data:image/svg+xml;base64,"));
        // Mesmo arquivo, mesmo id.
        assert_eq!(import_into(&store, &svg).unwrap().id, icon.id);

        let png = base.join("x.png");
        std::fs::write(&png, b"\x89PNG\r\n\x1a\nresto").unwrap();
        assert!(
            import_into(&store, &png)
                .unwrap()
                .data_url
                .starts_with("data:image/png;base64,")
        );
        let fake = base.join("y.png");
        std::fs::write(&fake, b"GIF89a").unwrap();
        assert!(import_into(&store, &fake).is_err());
        let txt = base.join("z.txt");
        std::fs::write(&txt, "oi").unwrap();
        assert!(import_into(&store, &txt).is_err());

        assert_eq!(list_in(&store).len(), 2);
        assert_eq!(file_of("proprio:../segredo.svg"), None);
        assert_eq!(file_of("proprio:abc.exe"), None);
        assert!(file_of(&icon.id).is_some());
        std::fs::remove_file(store.join(file_of(&icon.id).unwrap())).unwrap();
        assert_eq!(list_in(&store).len(), 1);
        let _ = std::fs::remove_dir_all(&base);
    }
}
