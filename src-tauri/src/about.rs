// SPDX-License-Identifier: GPL-3.0-or-later
//! Tela "Sobre": versão, sistema, motor da interface e verificação de versão nova.
//!
//! A verificação só acontece quando a pessoa aperta o botão: pergunta ao GitHub qual é a
//! última versão publicada do projeto e compara com esta. Instalar sozinho (o updater do
//! Tauri) depende das versões assinadas, que ainda não existem.

use std::time::Duration;

use serde::Serialize;

/// Onde o código e as versões estão publicados.
pub const REPOSITORY: &str = "mayroncachina/hydra-shell";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AboutInfo {
    version: String,
    /// "estável" na versão instalada, "desenvolvimento" rodando do código.
    channel: String,
    os: String,
    arch: String,
    tauri: String,
    webview: String,
    /// A pasta de configuração como a pessoa escreveria (`%APPDATA%\HydraShell`, `~/.config/…`).
    config_dir: String,
    repository: String,
    /// Usuário deste computador, para o {usuario} do nome das abas locais.
    user: String,
}

fn friendly_dir(path: &std::path::Path) -> String {
    let text = path.to_string_lossy().into_owned();
    if cfg!(windows)
        && let Ok(appdata) = std::env::var("APPDATA")
        && let Some(rest) = text.strip_prefix(&appdata)
    {
        return format!("%APPDATA%{rest}");
    }
    if let Some(home) = dirs::home_dir()
        && let Some(rest) = text.strip_prefix(home.to_string_lossy().as_ref())
    {
        return format!("~{rest}");
    }
    text
}

#[tauri::command]
pub fn about_info() -> AboutInfo {
    AboutInfo {
        version: env!("CARGO_PKG_VERSION").into(),
        channel: if cfg!(debug_assertions) {
            "desenvolvimento".into()
        } else {
            "estável".into()
        },
        os: sysinfo::System::long_os_version().unwrap_or_else(|_| std::env::consts::OS.into()),
        arch: std::env::consts::ARCH.into(),
        tauri: tauri::VERSION.into(),
        webview: tauri::webview_version().unwrap_or_else(|_| "desconhecido".into()),
        config_dir: friendly_dir(&crate::config::config_dir()),
        repository: REPOSITORY.into(),
        user: std::env::var("USERNAME")
            .or_else(|_| std::env::var("USER"))
            .unwrap_or_default(),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    /// Há uma versão mais nova que esta.
    newer: bool,
    /// A última publicada (vazio se ainda não há nenhuma).
    latest: String,
    /// Página da versão, para baixar.
    url: String,
    message: String,
}

/// "v1.2.3" ou "1.2.3-beta" → [1, 2, 3]. O que não for número para a comparação.
fn parse_version(text: &str) -> Vec<u64> {
    text.trim()
        .trim_start_matches(['v', 'V'])
        .split(['.', '-', '+'])
        .map_while(|part| part.parse().ok())
        .collect()
}

fn is_newer(latest: &str, current: &str) -> bool {
    let (a, b) = (parse_version(latest), parse_version(current));
    !a.is_empty() && a > b
}

#[tauri::command]
pub async fn check_updates() -> Result<UpdateCheck, String> {
    crate::requests::crypto();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .user_agent(concat!("HydraShell/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("https://api.github.com/repos/{REPOSITORY}/releases/latest");
    let response = client
        .get(&url)
        .header("accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() || e.is_connect() {
                "Sem conexão com o GitHub agora. Tente de novo mais tarde.".to_string()
            } else {
                format!("Não foi possível verificar: {e}")
            }
        })?;
    let current = env!("CARGO_PKG_VERSION");
    let releases = format!("https://github.com/{REPOSITORY}/releases");
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateCheck {
            newer: false,
            latest: String::new(),
            url: releases,
            message: "Ainda não há versão publicada. Você está com a mais recente.".into(),
        });
    }
    if !response.status().is_success() {
        return Err(format!(
            "O GitHub respondeu {} ao verificar a versão.",
            response.status()
        ));
    }
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    let json: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let latest = json["tag_name"].as_str().unwrap_or_default().to_string();
    let url = json["html_url"].as_str().unwrap_or(&releases).to_string();
    let newer = is_newer(&latest, current);
    let message = if newer {
        format!("Versão {latest} disponível.")
    } else {
        "Você está na versão mais recente.".into()
    };
    Ok(UpdateCheck {
        newer,
        latest,
        url,
        message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions() {
        assert!(is_newer("v0.2.0", "0.1.9"));
        assert!(is_newer("0.10.0", "0.9.0"));
        assert!(!is_newer("v0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0-beta", "0.1.0"));
        assert!(!is_newer("", "0.1.0"));
    }
}
