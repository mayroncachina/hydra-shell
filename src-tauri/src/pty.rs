// SPDX-License-Identifier: GPL-3.0-or-later
//! Sessões de terminal locais com `portable-pty` (ConPTY no Windows).
//!
//! Comandos: `open_session`, `write_session`, `resize_session`, `close_session`.
//! Eventos: `session://{id}/data` (texto) e `session://{id}/exit` (código de saída).

use crate::config::SettingsState;
use crate::shells;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    /// Processo do shell, para saber se há algum programa rodando dentro dele.
    pid: Option<u32>,
}

/// Sessões abertas, pelo id que a interface escolheu.
#[derive(Default)]
pub struct Sessions {
    map: Arc<Mutex<HashMap<String, Session>>>,
}

/// O id vira parte do nome do evento, então só aceita letras, números e `-`.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExitPayload {
    code: Option<u32>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Tira do buffer o maior trecho que já é UTF-8 completo. Um caractere
/// cortado no fim da leitura fica guardado para a próxima.
fn take_utf8(pending: &mut Vec<u8>) -> String {
    match std::str::from_utf8(pending) {
        Ok(s) => {
            let out = s.to_owned();
            pending.clear();
            out
        }
        Err(e) if e.error_len().is_none() => {
            let valid = e.valid_up_to();
            let out = String::from_utf8_lossy(&pending[..valid]).into_owned();
            pending.drain(..valid);
            out
        }
        Err(_) => {
            let out = String::from_utf8_lossy(pending).into_owned();
            pending.clear();
            out
        }
    }
}

fn current_profiles(settings: &SettingsState) -> Vec<shells::ShellProfile> {
    shells::profiles(&settings.0.lock().unwrap().config)
}

#[tauri::command]
pub fn list_shells(settings: State<'_, SettingsState>) -> Vec<shells::ShellProfile> {
    current_profiles(&settings)
}

#[tauri::command]
pub fn open_session(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    settings: State<'_, SettingsState>,
    id: String,
    shell_id: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    // A interface escolhe o id e já está ouvindo os eventos antes de abrir,
    // para não perder o primeiro prompt.
    if !valid_id(&id) {
        return Err("Id de sessão inválido".into());
    }
    if sessions.map.lock().unwrap().contains_key(&id) {
        return Err("Essa sessão já existe".into());
    }

    let profiles = current_profiles(&settings);
    let profile = match &shell_id {
        Some(id) => profiles.iter().find(|p| &p.id == id),
        None => profiles.first(),
    }
    .ok_or_else(|| format!("Shell não encontrado: {}", shell_id.unwrap_or_default()))?;

    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| format!("Não foi possível abrir o terminal: {e}"))?;

    let mut cmd = CommandBuilder::new(&profile.program);
    cmd.args(&profile.args);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "HydraShell");
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        cmd.cwd(home);
    }

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Não foi possível iniciar {}: {e}", profile.name))?;
    // O lado escravo precisa ser solto para o leitor receber o fim da sessão.
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();
    let pid = child.process_id();

    sessions.map.lock().unwrap().insert(
        id.clone(),
        Session {
            master: pair.master,
            writer,
            killer,
            pid,
        },
    );

    // Leitura da saída do shell.
    let data_app = app.clone();
    let event = format!("session://{id}/data");
    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        let mut pending = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let text = take_utf8(&mut pending);
                    if !text.is_empty() {
                        let _ = data_app.emit(&event, text);
                    }
                }
            }
        }
    });

    // Espera o processo terminar, avisa a interface e libera o terminal.
    let map = Arc::clone(&sessions.map);
    std::thread::spawn(move || {
        let code = child.wait().ok().map(|s| s.exit_code());
        map.lock().unwrap().remove(&id);
        let _ = app.emit(&format!("session://{id}/exit"), ExitPayload { code });
    });

    Ok(())
}

#[tauri::command]
pub fn write_session(
    sessions: State<'_, Sessions>,
    id: String,
    data: String,
) -> Result<(), String> {
    let mut map = sessions.map.lock().unwrap();
    let session = map.get_mut(&id).ok_or("Sessão encerrada")?;
    session
        .writer
        .write_all(data.as_bytes())
        .and_then(|_| session.writer.flush())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resize_session(
    sessions: State<'_, Sessions>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let map = sessions.map.lock().unwrap();
    let session = map.get(&id).ok_or("Sessão encerrada")?;
    session
        .master
        .resize(size(cols, rows))
        .map_err(|e| e.to_string())
}

/// Programas rodando dentro do shell da sessão (nomes, sem o `.exe`).
/// Lista vazia quando o shell está parado no prompt.
#[tauri::command]
pub fn session_busy(sessions: State<'_, Sessions>, id: String) -> Vec<String> {
    let Some(pid) = sessions.map.lock().unwrap().get(&id).and_then(|s| s.pid) else {
        return Vec::new();
    };
    running_children(pid)
}

/// Processos filhos de `pid`, menos os auxiliares do próprio console.
fn running_children(pid: u32) -> Vec<String> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

    const HELPERS: &[&str] = &["conhost", "openconsole"];
    let Ok(mut system) = System::new() else {
        return Vec::new();
    };
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    let parent = sysinfo::Pid::from_u32(pid);
    let mut names: Vec<String> = system
        .processes()
        .values()
        .filter(|p| p.parent() == Some(parent))
        .map(|p| {
            let name = p.name().to_string_lossy();
            name.strip_suffix(".exe")
                .or_else(|| name.strip_suffix(".EXE"))
                .unwrap_or(&name)
                .to_string()
        })
        .filter(|n| !HELPERS.contains(&n.to_ascii_lowercase().as_str()))
        .collect();
    names.sort();
    names.dedup();
    names
}

#[tauri::command]
pub fn close_session(sessions: State<'_, Sessions>, id: String) {
    if let Some(mut session) = sessions.map.lock().unwrap().remove(&id) {
        let _ = session.killer.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::take_utf8;

    #[test]
    fn keeps_split_character_for_next_read() {
        let bytes = "ação".as_bytes();
        // Corta no meio do "ç" (2 bytes).
        let mut pending = bytes[..2].to_vec();
        assert_eq!(take_utf8(&mut pending), "a");
        assert_eq!(pending.len(), 1);
        pending.extend_from_slice(&bytes[2..]);
        assert_eq!(take_utf8(&mut pending), "ção");
        assert!(pending.is_empty());
    }

    #[test]
    fn replaces_invalid_bytes() {
        let mut pending = vec![b'a', 0xFF, b'b'];
        assert_eq!(take_utf8(&mut pending), "a\u{FFFD}b");
    }
}

/// `cargo test -- --ignored busy_detects_running_program --nocapture`
#[cfg(all(test, windows))]
mod live {
    use super::running_children;
    use portable_pty::{CommandBuilder, PtySize, native_pty_system};
    use std::io::{Read, Write};
    use std::time::Duration;

    #[test]
    #[ignore]
    fn busy_detects_running_program() {
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let mut child = pair
            .slave
            .spawn_command(CommandBuilder::new("cmd.exe"))
            .unwrap();
        drop(pair.slave);
        let pid = child.process_id().unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
        });
        let mut writer = pair.master.take_writer().unwrap();
        writer.write_all(b"\x1b[1;1R").unwrap();
        std::thread::sleep(Duration::from_millis(1500));

        let idle = running_children(pid);
        println!("parado: {idle:?}");
        writer.write_all(b"ping -n 30 127.0.0.1\r").unwrap();
        writer.flush().unwrap();
        std::thread::sleep(Duration::from_millis(1500));
        let busy = running_children(pid);
        println!("rodando: {busy:?}");
        let _ = child.kill();

        assert!(idle.is_empty());
        assert!(busy.iter().any(|n| n.eq_ignore_ascii_case("ping")));
    }
}
