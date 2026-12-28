// SPDX-License-Identifier: GPL-3.0-or-later
//! Tela "Sobre": versão, sistema, motor da interface e verificação de versão nova.
//!
//! A verificação só acontece quando a pessoa aperta o botão. Na versão instalada, o updater
//! do Tauri lê o `latest.json` da última versão no GitHub; a atualização só é aceita com a
//! assinatura da chave do projeto (a chave pública vai no `tauri.conf.json`). Sem isso
//! (rodando do código, ou antes da primeira versão assinada), pergunta ao GitHub qual é a
//! última versão e leva à página dela.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::Emitter;
use tauri_plugin_updater::{Update, UpdaterExt};

/// Atualização achada pelo updater, esperando a pessoa mandar instalar.
#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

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
    /// Dá para instalar daqui (veio do updater, com assinatura conferida ao instalar).
    installable: bool,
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
pub async fn check_updates(
    app: tauri::AppHandle,
    pending: tauri::State<'_, PendingUpdate>,
) -> Result<UpdateCheck, String> {
    crate::requests::crypto();
    // Rodando do código não há o que instalar: só a consulta ao GitHub.
    if !cfg!(debug_assertions) {
        let found = match app.updater() {
            Ok(updater) => updater.check().await.map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        };
        match found {
            Ok(Some(update)) => {
                let latest = update.version.clone();
                *pending.0.lock().unwrap() = Some(update);
                return Ok(UpdateCheck {
                    newer: true,
                    url: format!("https://github.com/{REPOSITORY}/releases/tag/v{latest}"),
                    message: format!("Versão {latest} disponível."),
                    latest,
                    installable: true,
                });
            }
            Ok(None) => {
                return Ok(UpdateCheck {
                    newer: false,
                    latest: String::new(),
                    url: format!("https://github.com/{REPOSITORY}/releases"),
                    message: "Você está na versão mais recente.".into(),
                    installable: false,
                });
            }
            // Ainda sem latest.json publicado: cai na consulta simples abaixo.
            Err(e) => eprintln!("atualização: {e}"),
        }
    }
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
    // 404 não quer dizer "você está em dia": o GitHub responde assim quando nenhuma versão foi
    // publicada (só rascunhos) e também quando o repositório é privado. Não dá para saber.
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err("Não consegui ver as versões no GitHub: nenhuma foi publicada ainda (rascunhos não \
                    contam) ou o repositório não é público. Baixe a versão nova pela página de Releases."
            .into());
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
        installable: false,
    })
}

#[derive(Clone, Serialize)]
struct Progress {
    received: u64,
    total: Option<u64>,
}

/// Baixa e instala a versão achada por `check_updates` e reinicia o app. O updater só
/// instala se a assinatura bater com a chave pública do projeto.
#[tauri::command]
pub async fn install_update(
    app: tauri::AppHandle,
    pending: tauri::State<'_, PendingUpdate>,
) -> Result<(), String> {
    let update = pending
        .0
        .lock()
        .unwrap()
        .take()
        .ok_or("Verifique as atualizações de novo antes de instalar.")?;
    let mut received = 0u64;
    let events = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                received += chunk as u64;
                let _ = events.emit("atualizacao://progresso", Progress { received, total });
            },
            || {},
        )
        .await
        .map_err(|e| format!("A atualização não foi instalada: {e}"))?;
    app.restart();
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
