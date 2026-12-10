// SPDX-License-Identifier: GPL-3.0-or-later
//! Abas de terminal: shell local, SSH, container e pod.

use crate::remote::connect;
use crate::state::{text, AppState, Backend, Result, Session, SharedRecorder};
use hydra_core::config::Profile;
use hydra_core::docker;
use hydra_core::paths::app_dir;
use hydra_core::pty::PtySession;
use hydra_core::recording::{self, Recorder};
use hydra_core::ssh::SshError;
use hydra_core::{profiles, shell_integration};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{Emitter, State};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Target {
    Local {
        profile: String,
        #[serde(default)]
        cwd: Option<String>,
    },
    Ssh {
        host: String,
        /// digitada agora; não é guardada aqui
        #[serde(default)]
        secret: Option<String>,
    },
    Container {
        /// "" = Docker local, ou o id do host
        context: String,
        container: String,
    },
    Pod {
        context: String,
        namespace: String,
        pod: String,
        logs: bool,
    },
}

#[derive(Serialize)]
pub struct Opened {
    os: String,
    os_version: String,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum OpenError {
    Ssh(SshError),
    Text { tipo: &'static str, message: String },
}

fn other(e: impl std::fmt::Display) -> OpenError {
    OpenError::Text {
        tipo: "other",
        message: format!("{e:#}"),
    }
}

#[derive(Clone, Serialize)]
struct Exit {
    id: String,
    code: Option<u32>,
}

/// Para onde vai a saída de uma sessão.
struct Output {
    id: String,
    size: (u16, u16),
    channel: Channel<InvokeResponseBody>,
    recorder: SharedRecorder,
}

impl Output {
    fn sink(&self) -> impl FnMut(&[u8]) + Send + 'static {
        let (channel, recorder) = (self.channel.clone(), self.recorder.clone());
        move |data: &[u8]| {
            if let Some(r) = recorder.lock().expect("gravação").as_mut() {
                let _ = r.output(data);
            }
            let _ = channel.send(InvokeResponseBody::Raw(data.to_vec()));
        }
    }
}

fn spawn_local(
    state: &AppState,
    out: &Output,
    profile: &Profile,
    env: &[(String, String)],
    cwd: Option<&str>,
) -> std::result::Result<Backend, OpenError> {
    let app = state.app.clone();
    let id = out.id.clone();
    PtySession::spawn(
        profile,
        env,
        cwd,
        out.size.0,
        out.size.1,
        out.sink(),
        move || {
            let _ = app.emit("session-exit", Exit { id, code: None });
        },
    )
    .map(Backend::Local)
    .map_err(other)
}

async fn spawn_ssh(
    state: &AppState,
    out: &Output,
    session: &hydra_core::ssh::SshSession,
    command: Option<&str>,
) -> std::result::Result<Backend, OpenError> {
    let app = state.app.clone();
    let id = out.id.clone();
    session
        .open_shell(command, out.size.0, out.size.1, out.sink(), move |code| {
            let _ = app.emit("session-exit", Exit { id, code });
        })
        .await
        .map(Backend::Ssh)
        .map_err(OpenError::Ssh)
}

fn shell_quote(args: &[String]) -> String {
    args.iter()
        .map(|a| format!("'{}'", a.replace('\'', r"'\''")))
        .collect::<Vec<_>>()
        .join(" ")
}

/// `docker`/`kubectl` nesta máquina ou no servidor.
async fn spawn_tool(
    state: &AppState,
    out: &Output,
    context: &str,
    program: &str,
    args: Vec<String>,
) -> std::result::Result<Backend, OpenError> {
    if context.is_empty() {
        let profile = Profile {
            comando: program.into(),
            args,
            ..Default::default()
        };
        return spawn_local(state, out, &profile, &[], None);
    }
    let session = connect(state, context, None)
        .await
        .map_err(OpenError::Ssh)?;
    let command = format!("{program} {}", shell_quote(&args));
    spawn_ssh(state, out, &session, Some(&command)).await
}

#[tauri::command]
pub async fn session_open(
    state: State<'_, AppState>,
    id: String,
    target: Target,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
) -> std::result::Result<Opened, OpenError> {
    let out = Output {
        id: id.clone(),
        size: (cols, rows),
        channel: on_data,
        recorder: SharedRecorder::default(),
    };
    let mut opened = Opened {
        os: String::new(),
        os_version: String::new(),
    };
    let (backend, title) = match target {
        Target::Local { profile, cwd } => {
            let custom = hydra_core::config::load(&hydra_core::config::config_path())
                .map_err(other)?
                .perfis;
            let list = tauri::async_runtime::spawn_blocking(move || profiles::all(&custom))
                .await
                .map_err(other)?;
            let found = list
                .iter()
                .find(|p| p.id == profile)
                .or_else(|| list.first())
                .ok_or_else(|| other("nenhum shell encontrado"))?;
            let ready = shell_integration::apply(found, &app_dir().join("shell")).map_err(other)?;
            opened.os = found.icone.clone();
            let backend = spawn_local(&state, &out, &ready.profile, &ready.env, cwd.as_deref())?;
            (backend, found.nome.clone())
        }
        Target::Ssh { host, secret } => {
            let session = connect(&state, &host, secret)
                .await
                .map_err(OpenError::Ssh)?;
            let info = session.detect_os().await;
            crate::remote::remember_os(&host, &info);
            let backend = spawn_ssh(&state, &out, &session, None).await?;
            opened = Opened {
                os: info.os,
                os_version: info.version,
            };
            (backend, host)
        }
        Target::Container { context, container } => {
            let args = docker::shell_args(&container).map_err(other)?;
            opened.os = "docker".into();
            let backend = spawn_tool(&state, &out, &context, "docker", args).await?;
            (backend, container)
        }
        Target::Pod {
            context,
            namespace,
            pod,
            logs,
        } => {
            let args = if logs {
                docker::kube::logs_args(&namespace, &pod)
            } else {
                docker::kube::shell_args(&namespace, &pod)
            }
            .map_err(other)?;
            opened.os = "kubernetes".into();
            let backend = spawn_tool(&state, &out, &context, "kubectl", args).await?;
            (backend, pod)
        }
    };
    state.sessions.lock().expect("sessões").insert(
        id,
        Session {
            backend,
            title,
            recorder: out.recorder,
        },
    );
    Ok(opened)
}

#[tauri::command]
pub fn session_write(state: State<'_, AppState>, id: String, data: String) -> Result<()> {
    let sessions = state.sessions.lock().expect("sessões");
    match &sessions.get(&id).ok_or("sessão encerrada")?.backend {
        Backend::Local(pty) => pty.write(data.as_bytes()).map_err(text),
        Backend::Ssh(shell) => shell.write(data.as_bytes()).map_err(text),
    }
}

#[tauri::command]
pub fn session_resize(state: State<'_, AppState>, id: String, cols: u16, rows: u16) -> Result<()> {
    let sessions = state.sessions.lock().expect("sessões");
    match sessions.get(&id).map(|s| &s.backend) {
        Some(Backend::Local(pty)) => pty.resize(cols, rows).map_err(text),
        Some(Backend::Ssh(shell)) => {
            shell.resize(cols, rows);
            Ok(())
        }
        None => Ok(()),
    }
}

#[tauri::command]
pub fn session_close(state: State<'_, AppState>, id: String) {
    let removed = state.sessions.lock().expect("sessões").remove(&id);
    if let Some(Session {
        backend: Backend::Ssh(shell),
        ..
    }) = removed
    {
        shell.close();
    }
}

/// Há algo rodando que se perderia ao fechar?
#[tauri::command]
pub fn session_busy(state: State<'_, AppState>, id: String) -> bool {
    match state
        .sessions
        .lock()
        .expect("sessões")
        .get(&id)
        .map(|s| &s.backend)
    {
        Some(Backend::Local(pty)) => pty.is_busy(),
        Some(Backend::Ssh(_)) => true,
        None => false,
    }
}

fn recordings_dir() -> std::path::PathBuf {
    app_dir().join("gravacoes")
}

/// Aceita só nomes simples, para não sair da pasta de gravações.
fn recording_path(name: &str) -> Result<std::path::PathBuf> {
    if name.contains(['/', '\\']) || name.starts_with('.') || !name.ends_with(".cast") {
        return Err("nome de gravação inválido".into());
    }
    Ok(recordings_dir().join(name))
}

#[tauri::command]
pub fn recording_start(
    state: State<'_, AppState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<String> {
    let name = format!("{}-{}.cast", crate::state::now(), state.id());
    let sessions = state.sessions.lock().expect("sessões");
    let session = sessions.get(&id).ok_or("sessão encerrada")?;
    let recorder = Recorder::create(&recordings_dir().join(&name), cols, rows, &session.title)
        .map_err(text)?;
    *session.recorder.lock().expect("gravação") = Some(recorder);
    Ok(name)
}

#[tauri::command]
pub fn recording_stop(state: State<'_, AppState>, id: String) {
    if let Some(session) = state.sessions.lock().expect("sessões").get(&id) {
        session.recorder.lock().expect("gravação").take();
    }
}

#[derive(Serialize)]
pub struct RecordingInfo {
    name: String,
    title: String,
    timestamp: u64,
    duration: f64,
    size: u64,
}

#[tauri::command]
pub fn recordings_list() -> Result<Vec<RecordingInfo>> {
    let Ok(entries) = std::fs::read_dir(recordings_dir()) else {
        return Ok(Vec::new());
    };
    let mut out: Vec<RecordingInfo> = entries
        .flatten()
        .filter_map(|e| {
            let r = recording::read(&e.path()).ok()?;
            Some(RecordingInfo {
                name: e.file_name().to_string_lossy().into_owned(),
                title: r.title,
                timestamp: r.timestamp,
                duration: r.events.last().map_or(0.0, |e| e.0),
                size: e.metadata().ok()?.len(),
            })
        })
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(r.timestamp));
    Ok(out)
}

#[tauri::command]
pub fn recording_read(name: String) -> Result<recording::Recording> {
    recording::read(&recording_path(&name)?).map_err(text)
}

#[tauri::command]
pub fn recording_delete(name: String) -> Result<()> {
    std::fs::remove_file(recording_path(&name)?).map_err(text)
}
