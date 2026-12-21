// SPDX-License-Identifier: GPL-3.0-or-later

mod config;
mod pty;
mod shells;

use std::sync::Mutex;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(pty::Sessions::default())
        .manage(config::SettingsState(Mutex::new(config::load())))
        .setup(|app| {
            config::watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            config::get_settings,
            pty::list_shells,
            pty::open_session,
            pty::write_session,
            pty::resize_session,
            pty::session_busy,
            pty::close_session,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Hydra Shell");
}
