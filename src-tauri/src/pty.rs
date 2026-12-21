// SPDX-License-Identifier: GPL-3.0-or-later
//! SessÃµes de terminal locais com `portable-pty` (ConPTY no Windows).
//!
//! Comandos: `open_session`, `write_session`, `resize_session`, `close_session`.
//! Eventos: `session://{id}/data` (texto) e `session://{id}/exit` (cÃ³digo de saÃ­da).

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
}

/// SessÃµes abertas, pelo id que a interface escolheu.
#[derive(Default)]
pub struct Sessions {
    map: Arc<Mutex<HashMap<String, Session>>>,
}

/// O id vira parte do nome do evento, entÃ£o sÃ³ aceita letras, nÃºmeros e `-`.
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

/// Tira do buffer o maior trecho que jÃ¡ Ã© UTF-8 completo. Um caractere
/// cortado no fim da leitura fica guardado para a prÃ³xima.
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

#[tauri::command]
pub fn list_shells() -> Vec<shells::ShellProfile> {
    shells::detect()
}

#[tauri::command]
pub fn open_session(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: String,
    shell_id: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    // A interface escolhe o id e jÃ¡ estÃ¡ ouvindo os eventos antes de abrir,
    // para nÃ£o perder o primeiro prompt.
    if !valid_id(&id) {
        return Err("Id de sessÃ£o invÃ¡lido".into());
    }
    if sessions.map.lock().unwrap().contains_key(&id) {
        return Err("Essa sessÃ£o jÃ¡ existe".into());
    }

    let profiles = shells::detect();
    let profile = match &shell_id {
        Some(id) => profiles.iter().find(|p| &p.id == id),
        None => profiles.first(),
    }
    .ok_or_else(|| format!("Shell nÃ£o encontrado: {}", shell_id.unwrap_or_default()))?;

    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| format!("NÃ£o foi possÃ­vel abrir o terminal: {e}"))?;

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
        .map_err(|e| format!("NÃ£o foi possÃ­vel iniciar {}: {e}", profile.name))?;
    // O lado escravo precisa ser solto para o leitor receber o fim da sessÃ£o.
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();

    sessions.map.lock().unwrap().insert(
        id.clone(),
        Session {
            master: pair.master,
            writer,
            killer,
        },
    );

    // Leitura da saÃ­da do shell.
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
    let session = map.get_mut(&id).ok_or("SessÃ£o encerrada")?;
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
    let session = map.get(&id).ok_or("SessÃ£o encerrada")?;
    session
        .master
        .resize(size(cols, rows))
        .map_err(|e| e.to_string())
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
        let bytes = "aÃ§Ã£o".as_bytes();
        // Corta no meio do "Ã§" (2 bytes).
        let mut pending = bytes[..2].to_vec();
        assert_eq!(take_utf8(&mut pending), "a");
        assert_eq!(pending.len(), 1);
        pending.extend_from_slice(&bytes[2..]);
        assert_eq!(take_utf8(&mut pending), "Ã§Ã£o");
        assert!(pending.is_empty());
    }

    #[test]
    fn replaces_invalid_bytes() {
        let mut pending = vec![b'a', 0xFF, b'b'];
        assert_eq!(take_utf8(&mut pending), "a\u{FFFD}b");
    }
}
