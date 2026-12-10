// SPDX-License-Identifier: GPL-3.0-or-later
// Sem janela de console extra no Windows em release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod data;
mod remote;
mod requests;
mod sessions;
mod settings;
mod state;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let state = state::AppState::new(app.handle().clone())?;
            app.manage(state);
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                // No macOS ficam os botões nativos à esquerda.
                window.set_decorations(true)?;
                window.set_title_bar_style(tauri::TitleBarStyle::Overlay)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::config_get,
            settings::config_save,
            settings::keymap_get,
            settings::keymap_set,
            settings::keymap_restore,
            settings::profiles_list,
            settings::snippets_list,
            settings::snippets_save,
            settings::plugins_list,
            settings::plugin_approve,
            settings::sync_run,
            settings::vault_status,
            settings::vault_unlock,
            settings::app_info,
            sessions::session_open,
            sessions::session_write,
            sessions::session_resize,
            sessions::session_close,
            sessions::session_busy,
            sessions::recording_start,
            sessions::recording_stop,
            sessions::recordings_list,
            sessions::recording_read,
            sessions::recording_delete,
            remote::hosts_list,
            remote::host_save,
            remote::host_delete,
            remote::hosts_import,
            remote::ssh_test,
            remote::ssh_trust,
            remote::ssh_disconnect,
            remote::connections,
            remote::sftp_list,
            remote::sftp_transfer,
            remote::sftp_change,
            remote::tunnel_open,
            remote::tunnels,
            remote::tunnel_close,
            remote::docker_containers,
            remote::docker_action,
            remote::docker_logs,
            remote::docker_logs_stop,
            remote::docker_stats,
            remote::docker_inspect,
            remote::docker_files,
            remote::docker_copy,
            remote::docker_resources,
            remote::kube_pods,
            requests::collections_list,
            requests::collection_save,
            requests::collection_delete,
            requests::collection_import,
            requests::environments_list,
            requests::environment_save,
            requests::environment_delete,
            requests::environment_set_variable,
            requests::http_preview,
            requests::http_send,
            requests::http_cancel,
            requests::read_import,
            requests::http_codegen,
            requests::curl_parse,
            data::history_add,
            data::history_list,
            data::search,
            data::data_usage,
            data::data_clear,
            data::data_export,
            data::data_reindex,
            data::model_enable,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Hydra Shell");
}
