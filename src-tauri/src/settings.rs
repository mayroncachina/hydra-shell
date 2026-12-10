// SPDX-License-Identifier: GPL-3.0-or-later
//! Configuração, atalhos, perfis, snippets, plugins, sincronização e cofre.

use crate::state::{text, AppState, Result};
use hydra_core::config::{self, AppConfig, Profile};
use hydra_core::keymap::{self, Keymap};
use hydra_core::paths::app_dir;
use hydra_core::snippets::{self, Snippet};
use hydra_core::{osinfo, plugins, profiles, sync, vault};
use serde::Serialize;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub fn config_get() -> Result<AppConfig> {
    config::load(&config::config_path()).map_err(text)
}

#[tauri::command]
pub fn config_save(config: AppConfig) -> Result<()> {
    config::save(&config::config_path(), &config).map_err(text)
}

#[tauri::command]
pub fn keymap_get() -> Result<Keymap> {
    keymap::load(&keymap::keymap_path()).map_err(text)
}

#[tauri::command]
pub fn keymap_set(action: String, combo: Option<String>) -> Result<Keymap> {
    keymap::set_binding(&keymap::keymap_path(), &action, combo.as_deref()).map_err(text)?;
    keymap_get()
}

#[tauri::command]
pub fn keymap_restore() -> Result<Keymap> {
    keymap::restore_all(&keymap::keymap_path()).map_err(text)?;
    keymap_get()
}

#[tauri::command]
pub async fn profiles_list() -> Result<Vec<Profile>> {
    let custom = config_get()?.perfis;
    tauri::async_runtime::spawn_blocking(move || profiles::all(&custom))
        .await
        .map_err(text)
}

#[tauri::command]
pub fn snippets_list() -> Result<Vec<Snippet>> {
    snippets::load(&snippets::snippets_path()).map_err(text)
}

#[tauri::command]
pub fn snippets_save(snippets: Vec<Snippet>) -> Result<()> {
    snippets::save(&hydra_core::snippets::snippets_path(), &snippets).map_err(text)
}

#[tauri::command]
pub fn plugins_list() -> Result<Vec<plugins::Plugin>> {
    plugins::list(&app_dir().join("plugins")).map_err(text)
}

#[tauri::command]
pub fn plugin_approve(id: String, approve: bool) -> Result<Vec<plugins::Plugin>> {
    plugins::set_approved(&app_dir().join("plugins"), &id, approve).map_err(text)?;
    plugins_list()
}

#[tauri::command]
pub async fn sync_run(direction: String) -> Result<Vec<String>> {
    let settings = config_get()?.sincronizacao;
    if settings.destino.is_empty() {
        return Err("escolha a pasta de destino".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dest = hydra_core::ssh::expand_home(&settings.destino);
        match direction.as_str() {
            "enviar" => sync::push(&app_dir(), &settings.modo, &dest),
            _ => sync::pull(&app_dir(), &settings.modo, &dest),
        }
    })
    .await
    .map_err(text)?
    .map_err(text)
}

#[tauri::command]
pub fn vault_status(state: State<'_, AppState>) -> String {
    state.vault().kind().into()
}

/// Cria ou abre o cofre em arquivo (quando o sistema não tem chaveiro).
#[tauri::command]
pub async fn vault_unlock(state: State<'_, AppState>, password: String) -> Result<String> {
    let file = app_dir().join("cofre.json");
    let opened =
        tauri::async_runtime::spawn_blocking(move || vault::FileVault::open(file, &password))
            .await
            .map_err(text)?
            .map_err(text)?;
    *state.vault.write().expect("cofre") = Arc::new(opened);
    Ok(state.vault().kind().into())
}

#[derive(Serialize)]
pub struct AppInfo {
    version: &'static str,
    os: String,
    os_version: String,
    platform: &'static str,
    config_dir: String,
    webview: String,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    let os = osinfo::local();
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        os: os.os,
        os_version: os.version,
        platform: std::env::consts::OS,
        config_dir: app_dir().to_string_lossy().into_owned(),
        webview: tauri::webview_version().unwrap_or_default(),
    }
}
