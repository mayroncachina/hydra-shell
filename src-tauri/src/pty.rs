// SPDX-License-Identifier: GPL-3.0-or-later
//! Sessões de terminal: locais com `portable-pty` (ConPTY no Windows) e SSH (ver [`ssh`]).
//!
//! Comandos: `open_session`, `open_ssh_session`, `write_session`, `resize_session`, `close_session`.
//! Saída: bytes pelo canal passado em `open_session`. Fim: evento `session://{id}/exit`.
//! SSH: o sistema do servidor chega pelo evento `session://{id}/info`, e o estado
//! da conexão ("conectando", "conectado", "reconectando") por `session://{id}/state`.

use crate::config::SettingsState;
use crate::{shells, ssh};
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex, mpsc};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};

/// Maior lote de saída enviado de uma vez para a tela.
const MAX_BATCH: usize = 1024 * 1024;

pub(crate) struct Local {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    /// Processo do shell, para saber se há algum programa rodando dentro dele.
    pid: Option<u32>,
}

pub(crate) enum Session {
    Local(Local),
    Ssh(ssh::SshHandle),
    Serial(crate::serial::SerialHandle),
}

/// Sessões abertas (locais e SSH), pelo id que a interface escolheu.
#[derive(Default)]
pub struct Sessions {
    pub(crate) map: Arc<Mutex<HashMap<String, Session>>>,
}

/// O id vira parte do nome do evento, então só aceita letras, números e `-`.
pub(crate) fn valid_id(id: &str) -> bool {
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

fn current_profiles(settings: &SettingsState) -> Vec<shells::ShellProfile> {
    shells::profiles(&settings.0.lock().unwrap().config)
}

#[tauri::command]
pub fn list_shells(settings: State<'_, SettingsState>) -> Vec<shells::ShellProfile> {
    current_profiles(&settings)
}

#[tauri::command]
// Os argumentos são os do comando do Tauri (estado injetado + o que a interface manda).
#[allow(clippy::too_many_arguments)]
pub fn open_session(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    settings: State<'_, SettingsState>,
    id: String,
    shell_id: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    // A saída vai em bytes pelo canal `on_data` (o xterm.js decodifica o UTF-8).
    // O fim da sessão vai pelo evento `session://{id}/exit`, que a interface
    // já está ouvindo antes de abrir.
    let profiles = current_profiles(&settings);
    let shell_id = shell_id.filter(|s| !s.is_empty());
    let profile = match &shell_id {
        Some(id) => profiles.iter().find(|p| &p.id == id),
        None => profiles.first(),
    }
    .ok_or_else(|| format!("Shell não encontrado: {}", shell_id.unwrap_or_default()))?
    .clone();
    spawn_local(
        app,
        &sessions,
        id,
        &profile.program,
        &profile.args,
        &profile.name,
        (cols, rows),
        on_data,
    )
}

/// Abre `program` num terminal novo e registra a sessão `id`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_local(
    app: AppHandle,
    sessions: &Sessions,
    id: String,
    program: &str,
    args: &[String],
    name: &str,
    (cols, rows): (u16, u16),
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Id de sessão inválido".into());
    }
    if sessions.map.lock().unwrap().contains_key(&id) {
        return Err("Essa sessão já existe".into());
    }
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| format!("Não foi possível abrir o terminal: {e}"))?;

    let mut cmd = CommandBuilder::new(program);
    cmd.args(args);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "HydraShell");
    for (k, v) in crate::plugins::shell_env() {
        cmd.env(k, v);
    }
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        cmd.cwd(home);
    }

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Não foi possível iniciar {name}: {e}"))?;
    // O lado escravo precisa ser solto para o leitor receber o fim da sessão.
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();
    let pid = child.process_id();

    sessions.map.lock().unwrap().insert(
        id.clone(),
        Session::Local(Local {
            master: pair.master,
            writer,
            killer,
            pid,
        }),
    );

    // Leitura da saída do shell: uma thread só lê, outra junta e envia.
    let tx = output_pump(id.clone(), on_data);
    std::thread::spawn(move || {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });

    // Espera o processo terminar, avisa a interface e libera o terminal.
    let map = Arc::clone(&sessions.map);
    std::thread::spawn(move || {
        let code = child.wait().ok().map(|s| s.exit_code());
        finish(&app, &map, &id, code);
    });

    Ok(())
}

/// Tira a sessão da lista e avisa a interface que ela terminou.
pub(crate) fn finish(
    app: &AppHandle,
    map: &Mutex<HashMap<String, Session>>,
    id: &str,
    code: Option<u32>,
) {
    map.lock().unwrap().remove(id);
    crate::recording::stop(id);
    let _ = app.emit(&format!("session://{id}/exit"), ExitPayload { code });
}

/// Envia para a tela o que a sessão escreve. Devolve onde escrever.
///
/// Envia assim que chega (eco de tecla sem atraso). Se a tela demora a
/// receber, o que chegou nesse meio tempo vai junto no próximo envio:
/// menos mensagens quando sai muito texto, sem esperar de propósito.
/// Se a sessão está sendo gravada, o mesmo lote vai para a gravação.
pub(crate) fn output_pump(
    id: String,
    on_data: Channel<InvokeResponseBody>,
) -> mpsc::Sender<Vec<u8>> {
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut batch = first;
            while batch.len() < MAX_BATCH {
                match rx.try_recv() {
                    Ok(more) => batch.extend_from_slice(&more),
                    Err(_) => break,
                }
            }
            crate::recording::feed(&id, &batch);
            if on_data.send(InvokeResponseBody::Raw(batch)).is_err() {
                break;
            }
        }
    });
    tx
}

#[tauri::command]
// Os argumentos são os do comando do Tauri (estado injetado + o que a interface manda).
#[allow(clippy::too_many_arguments)]
pub fn open_ssh_session(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: String,
    target: ssh::SshTarget,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    spawn_ssh(app, &sessions, id, target, (cols, rows), on_data)
}

/// Conecta e registra a sessão SSH `id` (com `target.command`, roda o comando no lugar do shell).
pub(crate) fn spawn_ssh(
    app: AppHandle,
    sessions: &Sessions,
    id: String,
    target: ssh::SshTarget,
    (cols, rows): (u16, u16),
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("Id de sessão inválido".into());
    }
    if target.host.trim().is_empty() {
        return Err("Falta o endereço do servidor".into());
    }
    let forwards = ssh::Forwards::default();
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    {
        let mut map = sessions.map.lock().unwrap();
        if map.contains_key(&id) {
            return Err("Essa sessão já existe".into());
        }
        let label = target.label();
        let handle = ssh::SshHandle {
            tx,
            label,
            target: target.clone(),
            forwards: Arc::clone(&forwards),
        };
        map.insert(id.clone(), Session::Ssh(handle));
    }
    let out = output_pump(id.clone(), on_data);
    let map = Arc::clone(&sessions.map);
    tauri::async_runtime::spawn(async move {
        let info_app = app.clone();
        let info_event = format!("session://{id}/info");
        let state_event = format!("session://{id}/state");
        let on_event = move |event: ssh::SshEvent| {
            let _ = match event {
                ssh::SshEvent::Info(info) => info_app.emit(&info_event, info),
                ssh::SshEvent::State(state) => info_app.emit(&state_event, state),
            };
        };
        let options = ssh::Options {
            forwards,
            ..Default::default()
        };
        let code = ssh::run(target, out, rx, cols, rows, options, on_event).await;
        finish(&app, &map, &id, Some(code));
    });
    Ok(())
}

/// Botão "Testar conexão": conecta e autentica sem abrir terminal.
#[tauri::command]
pub async fn test_ssh_connection(target: ssh::SshTarget) -> ssh::TestResult {
    ssh::test_connection(target, ssh::Options::default()).await
}

#[tauri::command]
pub fn write_session(
    sessions: State<'_, Sessions>,
    id: String,
    data: String,
) -> Result<(), String> {
    let mut map = sessions.map.lock().unwrap();
    match map.get_mut(&id).ok_or("Sessão encerrada")? {
        Session::Local(local) => local
            .writer
            .write_all(data.as_bytes())
            .and_then(|_| local.writer.flush())
            .map_err(|e| e.to_string()),
        Session::Ssh(remote) => remote
            .tx
            .send(ssh::Cmd::Input(data.into_bytes()))
            .map_err(|_| "Sessão encerrada".into()),
        Session::Serial(port) => port.write(data.as_bytes()),
    }
}

#[tauri::command]
pub fn resize_session(
    sessions: State<'_, Sessions>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    crate::recording::resize(&id, cols.max(1), rows.max(1));
    let map = sessions.map.lock().unwrap();
    match map.get(&id).ok_or("Sessão encerrada")? {
        Session::Local(local) => local
            .master
            .resize(size(cols, rows))
            .map_err(|e| e.to_string()),
        Session::Ssh(remote) => remote
            .tx
            .send(ssh::Cmd::Resize(cols.max(1), rows.max(1)))
            .map_err(|_| "Sessão encerrada".into()),
        // A porta serial não tem tamanho de tela.
        Session::Serial(_) => Ok(()),
    }
}

/// O que se perde ao fechar a aba: programas rodando dentro do shell local
/// (nomes, sem o `.exe`) ou a conexão SSH aberta.
/// Lista vazia quando o shell local está parado no prompt.
#[tauri::command]
pub fn session_busy(sessions: State<'_, Sessions>, id: String) -> Vec<String> {
    let pid = match sessions.map.lock().unwrap().get(&id) {
        Some(Session::Local(local)) => local.pid,
        Some(Session::Ssh(remote)) => return vec![format!("ssh {}", remote.label)],
        Some(Session::Serial(port)) => return vec![format!("porta serial {}", port.label)],
        None => None,
    };
    pid.map(running_children).unwrap_or_default()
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
pub fn close_session(app: AppHandle, sessions: State<'_, Sessions>, id: String) {
    crate::recording::stop(&id);
    match sessions.map.lock().unwrap().remove(&id) {
        Some(Session::Local(mut local)) => {
            let _ = local.killer.kill();
        }
        Some(Session::Ssh(remote)) => {
            let _ = remote.tx.send(ssh::Cmd::Close);
            crate::tunnel::forget(&app.state::<crate::tunnel::TunnelState>(), &sessions, &id);
            tauri::async_runtime::spawn(async move {
                crate::sftp::forget(&app.state::<crate::sftp::SftpState>(), &id).await;
            });
        }
        Some(Session::Serial(port)) => port.close(),
        None => {}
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

/// Linha de base sem interface: quanto o pty entrega sozinho.
/// `cargo test --release -- --ignored raw_pty_baseline --nocapture`
/// (`HYDRA_BENCH_SHELL` escolhe o programa; padrão: wsl no Windows, bash fora dele)
#[cfg(test)]
mod baseline {
    use portable_pty::{CommandBuilder, PtySize, native_pty_system};
    use std::io::{Read, Write};
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    fn strip(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        let mut chars = s.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '\x1b' {
                if chars.peek() == Some(&'[') {
                    chars.next();
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                } else {
                    chars.next();
                }
            } else if c != '\r' && c != '\n' {
                out.push(c);
            }
        }
        out
    }

    #[test]
    #[ignore]
    fn raw_pty_baseline() {
        let program = std::env::var("HYDRA_BENCH_SHELL")
            .unwrap_or_else(|_| if cfg!(windows) { "wsl.exe" } else { "bash" }.into());
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 42,
                cols: 179,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let mut child = pair
            .slave
            .spawn_command(CommandBuilder::new(&program))
            .unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
        writer.write_all(b"\x1b[1;1R").unwrap();
        std::thread::sleep(Duration::from_secs(4));
        while rx.try_recv().is_ok() {}

        // Eco de tecla.
        let mut echo = Vec::new();
        for _ in 0..30 {
            let t0 = Instant::now();
            writer.write_all(b"a").unwrap();
            writer.flush().unwrap();
            rx.recv_timeout(Duration::from_secs(2)).unwrap();
            echo.push(t0.elapsed().as_secs_f64() * 1000.0);
            std::thread::sleep(Duration::from_millis(30));
            while rx.try_recv().is_ok() {}
        }
        writer.write_all(b"\x15").unwrap();
        echo.sort_by(|a, b| a.partial_cmp(b).unwrap());
        println!(
            "{program}: eco de tecla mediana {:.1} ms, pior {:.1} ms",
            echo[15], echo[29]
        );

        for (n, cmd) in [(1, "yes | head -n 2000000"), (2, "seq 1 1000000")] {
            std::thread::sleep(Duration::from_millis(500));
            while rx.try_recv().is_ok() {}
            let marker = format!("__HB_{n}_FIM__");
            let t0 = Instant::now();
            writer
                .write_all(format!("{cmd}; echo __HB_$(({n}))_FIM__\r").as_bytes())
                .unwrap();
            writer.flush().unwrap();
            let mut bytes = 0usize;
            let mut tail = String::new();
            loop {
                let chunk = rx
                    .recv_timeout(Duration::from_secs(120))
                    .expect("sem saída");
                bytes += chunk.len();
                tail.push_str(&String::from_utf8_lossy(&chunk));
                if tail.len() > 4096 {
                    tail = tail[tail.len() - 2048..].to_string();
                }
                if strip(&tail).contains(&marker) {
                    break;
                }
            }
            let secs = t0.elapsed().as_secs_f64();
            println!(
                "{program}: {cmd}: {secs:.2} s, {:.1} MB, {:.1} MB/s",
                bytes as f64 / 1e6,
                bytes as f64 / 1e6 / secs
            );
        }
        let _ = child.kill();
    }
}
