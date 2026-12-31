// SPDX-License-Identifier: GPL-3.0-or-later

mod about;
mod ai;
mod bench;
mod config;
mod docker;
mod fonts;
mod history;
mod hosts;
mod http_capture;
mod http_history;
mod icons;
mod peer_cert;
mod plugins;
mod pty;
mod recording;
mod requests;
mod search;
mod semantic;
mod serial;
mod sftp;
mod shells;
mod snippets;
mod ssh;
mod sync;
mod sync_secrets;
mod tunnel;
mod workspace;

use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(about::PendingUpdate::default())
        .manage(pty::Sessions::default())
        .manage(bench::BenchState::default())
        .manage(history::HistoryState::default())
        .manage(requests::HttpState::default())
        .manage(search::SearchState::default())
        .manage(semantic::SemanticState::default())
        .manage(config::SettingsState(Mutex::new(config::load())))
        .manage(sftp::SftpState::default())
        .manage(tunnel::TunnelState::default())
        .setup(|app| {
            config::watch(app.handle().clone());
            sync::start(app.handle().clone());
            #[cfg(windows)]
            {
                use tauri::Emitter;
                let handle = app.handle().clone();
                let _ = shells::WSL_ICONS_CHANGED.set(Box::new(move || {
                    let _ = handle.emit("hydra://perfis", ());
                }));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            about::about_info,
            about::check_updates,
            about::install_update,
            fonts::nerd_fonts,
            ai::ai_status,
            ai::ai_set_key,
            ai::ai_check,
            ai::ai_explain,
            ai::ai_suggest,
            sync::sync_status,
            sync::sync_cloud_folders,
            sync::sync_enable,
            sync::sync_disable,
            sync::sync_set_item,
            sync::sync_now,
            sync::sync_remove_device,
            sync::sync_export,
            sync::sync_import,
            bench::bench_settings,
            bench::app_stats,
            bench::bench_finish,
            config::get_settings,
            config::set_theme,
            config::set_config_value,
            config::set_client_certs,
            requests::http_check_client_cert,
            config::set_shortcut,
            config::reset_shortcuts,
            config::open_shortcuts_file,
            config::open_config_folder,
            workspace::load_workspace,
            workspace::save_workspace,
            icons::icons_import,
            icons::icons_list,
            icons::icons_remove,
            snippets::snippets_list,
            snippets::snippets_save,
            snippets::snippets_remove,
            snippets::snippets_used,
            docker::docker_list,
            docker::docker_stats,
            docker::docker_action,
            docker::open_docker_session,
            docker::docker_inspect,
            docker::docker_env_value,
            docker::docker_files,
            docker::docker_download,
            docker::docker_upload,
            docker::docker_resources,
            docker::docker_resource_action,
            history::history_list,
            history::history_add,
            history::history_favorite,
            history::history_remove,
            history::history_clear,
            peer_cert::http_peer_certificate,
            requests::req_list_collections,
            requests::req_projects,
            requests::req_add_project,
            requests::req_remove_project,
            requests::req_save_collection,
            requests::req_delete_collection,
            requests::req_list_environments,
            requests::req_save_environment,
            requests::req_delete_environment,
            requests::req_reveal_secret,
            sftp::sftp_open,
            sftp::sftp_list,
            sftp::sftp_mkdir,
            sftp::sftp_rename,
            sftp::sftp_remove,
            sftp::sftp_transfer,
            sftp::sftp_cancel,
            sftp::local_home,
            sftp::local_list,
            sftp::local_mkdir,
            sftp::local_rename,
            tunnel::tunnel_start,
            tunnel::tunnel_stop,
            tunnel::tunnel_list,
            recording::recording_start,
            recording::recording_stop,
            recording::recording_mark,
            recording::recording_list,
            recording::recording_read,
            recording::recording_delete,
            recording::recording_export,
            serial::serial_ports,
            serial::open_serial_session,
            plugins::plugins_list,
            plugins::plugins_set,
            plugins::plugins_open_folder,
            plugins::plugins_fetch,
            plugins::plugins_data_read,
            plugins::plugins_data_write,
            plugins::plugins_data_list,
            plugins::plugins_data_delete,
            requests::req_save_draft,
            requests::req_load_draft,
            requests::req_find_http_files,
            requests::req_read_http_file,
            requests::http_send,
            requests::http_cancel,
            requests::http_save_body,
            requests::http_clear_cookies,
            http_capture::req_capture_save,
            http_capture::req_capture_list,
            http_capture::req_capture_delete,
            http_history::req_history_list,
            http_history::req_history_clear,
            search::search_query,
            search::search_clear,
            search::search_reindex,
            search::search_export,
            search::search_record_log,
            semantic::semantic_status,
            semantic::semantic_enable,
            semantic::semantic_cancel,
            semantic::semantic_disable,
            hosts::list_hosts,
            hosts::save_host,
            hosts::delete_host,
            pty::list_shells,
            pty::open_session,
            pty::open_ssh_session,
            pty::test_ssh_connection,
            pty::write_session,
            pty::resize_session,
            pty::session_busy,
            pty::close_session,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Hydra Shell");
}
