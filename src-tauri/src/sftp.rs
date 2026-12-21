// SPDX-License-Identifier: GPL-3.0-or-later
//! Arquivos por SFTP, pela mesma conexão SSH da aba (sem logar de novo), e o lado do
//! computador para a tela de dois lados. Envios e downloads rodam em segundo plano e
//! avisam o progresso pelo evento [`PROGRESS_EVENT`].

use crate::docker::ssh_sender;
use crate::pty::Sessions;
use crate::ssh;
use russh_sftp::client::SftpSession;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

pub const PROGRESS_EVENT: &str = "sftp:progresso";
const CHUNK: usize = 256 * 1024;
/// Quantas pastas, no máximo, uma transferência percorre (evita copiar o disco inteiro sem querer).
const MAX_ENTRIES: usize = 20_000;

#[derive(Default)]
pub struct SftpState {
    /// Uma sessão SFTP por aba SSH.
    open: Mutex<HashMap<String, Arc<SftpSession>>>,
    cancel: std::sync::Mutex<HashMap<u64, Arc<AtomicBool>>>,
    next: AtomicU64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    dir: bool,
    link: bool,
    size: u64,
    /// Segundos desde 1970.
    modified: Option<u64>,
    /// `drwxr-xr-x` no servidor; `d----`/`-a---` no Windows.
    mode: String,
}

fn mode_string(dir: bool, link: bool, perm: u32) -> String {
    let mut s = String::with_capacity(10);
    s.push(if link {
        'l'
    } else if dir {
        'd'
    } else {
        '-'
    });
    for shift in [6, 3, 0] {
        let bits = (perm >> shift) & 7;
        s.push(if bits & 4 != 0 { 'r' } else { '-' });
        s.push(if bits & 2 != 0 { 'w' } else { '-' });
        s.push(if bits & 1 != 0 { 'x' } else { '-' });
    }
    s
}

/// Junta caminhos do servidor (sempre com `/`).
fn join_remote(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

fn remote_name(path: &str) -> &str {
    path.trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or(path)
}

/// Nome que veio do servidor e vai virar arquivo aqui: sem separadores nem `..`.
fn safe_local_name(name: &str) -> Result<&str, String> {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':', '\0']) {
        return Err(format!("nome de arquivo inválido: {name}"));
    }
    Ok(name)
}

async fn session(
    state: &SftpState,
    sessions: &Sessions,
    id: &str,
) -> Result<Arc<SftpSession>, String> {
    if let Some(s) = state.open.lock().await.get(id) {
        return Ok(s.clone());
    }
    let tx = ssh_sender(sessions, id)?;
    let (reply, answer) = tokio::sync::oneshot::channel();
    tx.send(ssh::Cmd::Subsystem("sftp".into(), reply))
        .map_err(|_| "Essa conexão SSH foi fechada.")?;
    let channel = tokio::time::timeout(Duration::from_secs(15), answer)
        .await
        .map_err(|_| "O servidor demorou demais para abrir o SFTP.")?
        .map_err(|_| "Essa conexão SSH foi fechada.")??;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("O servidor não tem SFTP: {e}"))?;
    sftp.set_timeout(30);
    let sftp = Arc::new(sftp);
    state.open.lock().await.insert(id.to_string(), sftp.clone());
    Ok(sftp)
}

/// Roda `f` na sessão; se a sessão caiu (reconexão), abre outra e tenta uma vez mais.
async fn with_session<T, F, Fut>(
    state: &SftpState,
    sessions: &Sessions,
    id: &str,
    f: F,
) -> Result<T, String>
where
    F: Fn(Arc<SftpSession>) -> Fut,
    Fut: std::future::Future<Output = Result<T, russh_sftp::client::error::Error>>,
{
    let s = session(state, sessions, id).await?;
    match f(s).await {
        Ok(v) => Ok(v),
        Err(russh_sftp::client::error::Error::Status(st)) => Err(explain_status(&st.error_message)),
        Err(_) => {
            state.open.lock().await.remove(id);
            let s = session(state, sessions, id).await?;
            f(s).await.map_err(|e| explain(&e))
        }
    }
}

fn explain_status(msg: &str) -> String {
    let lower = msg.to_lowercase();
    if lower.contains("permission") {
        "Permissão negada no servidor.".into()
    } else if lower.contains("no such file") {
        "Arquivo ou pasta não existe no servidor.".into()
    } else if msg.is_empty() {
        "O servidor recusou.".into()
    } else {
        msg.to_string()
    }
}

fn explain(e: &russh_sftp::client::error::Error) -> String {
    match e {
        russh_sftp::client::error::Error::Status(st) => explain_status(&st.error_message),
        other => other.to_string(),
    }
}

/// Abre o SFTP da aba e devolve a pasta inicial do usuário no servidor.
#[tauri::command(async)]
pub async fn sftp_open(
    state: State<'_, SftpState>,
    sessions: State<'_, Sessions>,
    session_id: String,
) -> Result<String, String> {
    with_session(&state, &sessions, &session_id, |s| async move {
        s.canonicalize(".").await
    })
    .await
    .map(|p| p.to_string())
}

#[tauri::command(async)]
pub async fn sftp_list(
    state: State<'_, SftpState>,
    sessions: State<'_, Sessions>,
    session_id: String,
    path: String,
) -> Result<Vec<Entry>, String> {
    let entries = with_session(&state, &sessions, &session_id, |s| {
        let path = path.clone();
        async move { s.read_dir(path).await }
    })
    .await?;
    let mut out: Vec<Entry> = entries
        .filter(|e| e.file_name() != "." && e.file_name() != "..")
        .map(|e| {
            let m = e.metadata();
            let link = m.is_symlink();
            let dir = m.is_dir();
            Entry {
                name: e.file_name(),
                dir,
                link,
                size: m.size.unwrap_or(0),
                modified: m.mtime.map(u64::from),
                mode: mode_string(dir, link, m.permissions.unwrap_or(0)),
            }
        })
        .collect();
    sort(&mut out);
    Ok(out)
}

fn sort(list: &mut [Entry]) {
    list.sort_by(|a, b| {
        b.dir
            .cmp(&a.dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

#[tauri::command(async)]
pub async fn sftp_mkdir(
    state: State<'_, SftpState>,
    sessions: State<'_, Sessions>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    with_session(&state, &sessions, &session_id, |s| {
        let path = path.clone();
        async move { s.create_dir(path).await }
    })
    .await
}

#[tauri::command(async)]
pub async fn sftp_rename(
    state: State<'_, SftpState>,
    sessions: State<'_, Sessions>,
    session_id: String,
    from: String,
    to: String,
) -> Result<(), String> {
    with_session(&state, &sessions, &session_id, |s| {
        let (from, to) = (from.clone(), to.clone());
        async move { s.rename(from, to).await }
    })
    .await
}

/// Apaga no servidor (pasta com tudo dentro). A tela confirma antes.
#[tauri::command(async)]
pub async fn sftp_remove(
    state: State<'_, SftpState>,
    sessions: State<'_, Sessions>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    let s = session(&state, &sessions, &session_id).await?;
    remove_tree(&s, &path, 0).await.map_err(|e| explain(&e))
}

async fn remove_tree(
    s: &SftpSession,
    path: &str,
    depth: usize,
) -> Result<(), russh_sftp::client::error::Error> {
    let meta = s.symlink_metadata(path).await?;
    if meta.is_dir() && depth < 64 {
        for e in s.read_dir(path).await? {
            let name = e.file_name();
            if name == "." || name == ".." {
                continue;
            }
            Box::pin(remove_tree(s, &join_remote(path, &name), depth + 1)).await?;
        }
        s.remove_dir(path).await
    } else {
        s.remove_file(path).await
    }
}

/// Lado do computador: pasta inicial.
#[tauri::command]
pub fn local_home() -> String {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .display()
        .to_string()
}

/// Lado do computador: conteúdo da pasta. Sem caminho no Windows, lista os discos.
#[tauri::command(async)]
pub fn local_list(path: String) -> Result<Vec<Entry>, String> {
    #[cfg(windows)]
    if path.is_empty() {
        return Ok(('A'..='Z')
            .filter(|l| Path::new(&format!("{l}:\\")).exists())
            .map(|l| Entry {
                name: format!("{l}:\\"),
                dir: true,
                link: false,
                size: 0,
                modified: None,
                mode: String::new(),
            })
            .collect());
    }
    let read = std::fs::read_dir(&path).map_err(|e| format!("{path}: {e}"))?;
    let mut out = Vec::new();
    for e in read.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        let link = e.file_type().is_ok_and(|t| t.is_symlink());
        let dir = meta.is_dir();
        out.push(Entry {
            name: e.file_name().to_string_lossy().into_owned(),
            dir,
            link,
            size: if dir { 0 } else { meta.len() },
            modified: meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs()),
            mode: local_mode(&meta, dir),
        });
    }
    sort(&mut out);
    Ok(out)
}

#[cfg(windows)]
fn local_mode(meta: &std::fs::Metadata, dir: bool) -> String {
    use std::os::windows::fs::MetadataExt;
    let a = meta.file_attributes();
    format!(
        "{}{}{}{}{}",
        if dir { 'd' } else { '-' },
        if a & 0x20 != 0 { 'a' } else { '-' },
        if a & 0x1 != 0 { 'r' } else { '-' },
        if a & 0x2 != 0 { 'h' } else { '-' },
        if a & 0x4 != 0 { 's' } else { '-' },
    )
}

#[cfg(not(windows))]
fn local_mode(meta: &std::fs::Metadata, dir: bool) -> String {
    use std::os::unix::fs::PermissionsExt;
    mode_string(dir, false, meta.permissions().mode())
}

#[tauri::command]
pub fn local_mkdir(path: String) -> Result<(), String> {
    std::fs::create_dir(&path).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
pub fn local_rename(from: String, to: String) -> Result<(), String> {
    if Path::new(&to).exists() {
        return Err("Já existe um arquivo com esse nome.".into());
    }
    std::fs::rename(&from, &to).map_err(|e| e.to_string())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    id: u64,
    /// "contando", "copiando", "concluido", "erro" ou "cancelado".
    state: &'static str,
    done: u64,
    total: u64,
    files: u64,
    total_files: u64,
    current: String,
    error: Option<String>,
}

/// Um arquivo a copiar, já com o caminho de destino.
struct Item {
    from: String,
    to: String,
    size: u64,
}

/// Envia (do computador para o servidor) ou baixa. Devolve o id para acompanhar e cancelar.
#[tauri::command(async)]
pub async fn sftp_transfer(
    app: AppHandle,
    state: State<'_, SftpState>,
    sessions: State<'_, Sessions>,
    session_id: String,
    upload: bool,
    sources: Vec<String>,
    target_dir: String,
) -> Result<u64, String> {
    let s = session(&state, &sessions, &session_id).await?;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    let cancel = Arc::new(AtomicBool::new(false));
    state.cancel.lock().unwrap().insert(id, cancel.clone());
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut p = Progress {
            id,
            state: "contando",
            done: 0,
            total: 0,
            files: 0,
            total_files: 0,
            current: String::new(),
            error: None,
        };
        let _ = app2.emit(PROGRESS_EVENT, p.clone());
        let result = transfer(&app2, &s, upload, &sources, &target_dir, &cancel, &mut p).await;
        p.state = match &result {
            Ok(()) => "concluido",
            Err(_) if cancel.load(Ordering::Relaxed) => "cancelado",
            Err(e) => {
                p.error = Some(e.clone());
                "erro"
            }
        };
        let _ = app2.emit(PROGRESS_EVENT, p);
        app2.state::<SftpState>().cancel.lock().unwrap().remove(&id);
    });
    Ok(id)
}

#[tauri::command]
pub fn sftp_cancel(state: State<'_, SftpState>, id: u64) {
    if let Some(c) = state.cancel.lock().unwrap().get(&id) {
        c.store(true, Ordering::Relaxed);
    }
}

async fn transfer(
    app: &AppHandle,
    s: &SftpSession,
    upload: bool,
    sources: &[String],
    target_dir: &str,
    cancel: &AtomicBool,
    p: &mut Progress,
) -> Result<(), String> {
    // 1. Lista tudo (pastas viram as pastas a criar + os arquivos dentro).
    let mut dirs: Vec<String> = Vec::new();
    let mut items: Vec<Item> = Vec::new();
    for src in sources {
        if upload {
            let src_path = PathBuf::from(src);
            let name = src_path
                .file_name()
                .ok_or("caminho sem nome")?
                .to_string_lossy()
                .into_owned();
            walk_local(
                &src_path,
                &join_remote(target_dir, &name),
                &mut dirs,
                &mut items,
            )?;
        } else {
            let name = safe_local_name(remote_name(src))?.to_string();
            let to = Path::new(target_dir).join(&name).display().to_string();
            walk_remote(s, src, &to, &mut dirs, &mut items, 0)
                .await
                .map_err(|e| explain(&e))?;
        }
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelado".into());
        }
    }
    p.total = items.iter().map(|i| i.size).sum();
    p.total_files = items.len() as u64;
    p.state = "copiando";
    let _ = app.emit(PROGRESS_EVENT, p.clone());

    // 2. Cria as pastas e copia os arquivos.
    for d in &dirs {
        if upload {
            if !s.try_exists(d.as_str()).await.unwrap_or(false) {
                s.create_dir(d.as_str())
                    .await
                    .map_err(|e| format!("{d}: {}", explain(&e)))?;
            }
        } else {
            std::fs::create_dir_all(d).map_err(|e| format!("{d}: {e}"))?;
        }
    }
    let mut last = Instant::now();
    let mut buf = vec![0u8; CHUNK];
    for item in &items {
        p.current = item.from.clone();
        let copied = if upload {
            let mut from = tokio::fs::File::open(&item.from)
                .await
                .map_err(|e| format!("{}: {e}", item.from))?;
            let mut to = s
                .create(item.to.as_str())
                .await
                .map_err(|e| format!("{}: {}", item.to, explain(&e)))?;
            let r = pump(app, &mut from, &mut to, &mut buf, cancel, p, &mut last).await;
            let _ = to.shutdown().await;
            r
        } else {
            let mut from = s
                .open(item.from.as_str())
                .await
                .map_err(|e| format!("{}: {}", item.from, explain(&e)))?;
            // Baixa para um arquivo temporário e só troca no fim (não deixa arquivo pela metade).
            let part = format!("{}.parte", item.to);
            let mut to = tokio::fs::File::create(&part)
                .await
                .map_err(|e| format!("{}: {e}", item.to))?;
            let r = pump(app, &mut from, &mut to, &mut buf, cancel, p, &mut last).await;
            let _ = to.flush().await;
            drop(to);
            match r {
                Ok(()) => std::fs::rename(&part, &item.to).map_err(|e| format!("{}: {e}", item.to)),
                Err(e) => {
                    let _ = std::fs::remove_file(&part);
                    Err(e)
                }
            }
        };
        copied?;
        p.files += 1;
    }
    Ok(())
}

async fn pump<R, W>(
    app: &AppHandle,
    from: &mut R,
    to: &mut W,
    buf: &mut [u8],
    cancel: &AtomicBool,
    p: &mut Progress,
    last: &mut Instant,
) -> Result<(), String>
where
    R: tokio::io::AsyncRead + Unpin,
    W: tokio::io::AsyncWrite + Unpin,
{
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("cancelado".into());
        }
        let n = from.read(buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        to.write_all(&buf[..n]).await.map_err(|e| e.to_string())?;
        p.done += n as u64;
        if last.elapsed() > Duration::from_millis(200) {
            *last = Instant::now();
            let _ = app.emit(PROGRESS_EVENT, p.clone());
        }
    }
}

fn walk_local(
    from: &Path,
    to: &str,
    dirs: &mut Vec<String>,
    items: &mut Vec<Item>,
) -> Result<(), String> {
    if dirs.len() + items.len() > MAX_ENTRIES {
        return Err(format!(
            "mais de {MAX_ENTRIES} arquivos: escolha uma pasta menor"
        ));
    }
    let meta = std::fs::symlink_metadata(from).map_err(|e| format!("{}: {e}", from.display()))?;
    if meta.is_dir() {
        dirs.push(to.to_string());
        let mut children: Vec<_> = std::fs::read_dir(from)
            .map_err(|e| format!("{}: {e}", from.display()))?
            .flatten()
            .collect();
        children.sort_by_key(|e| e.file_name());
        for e in children {
            let name = e.file_name().to_string_lossy().into_owned();
            walk_local(&e.path(), &join_remote(to, &name), dirs, items)?;
        }
    } else if meta.is_file() {
        items.push(Item {
            from: from.display().to_string(),
            to: to.to_string(),
            size: meta.len(),
        });
    }
    // Atalhos (links) ficam de fora.
    Ok(())
}

async fn walk_remote(
    s: &SftpSession,
    from: &str,
    to: &str,
    dirs: &mut Vec<String>,
    items: &mut Vec<Item>,
    depth: usize,
) -> Result<(), russh_sftp::client::error::Error> {
    let meta = s.symlink_metadata(from).await?;
    if meta.is_dir() && depth < 64 && dirs.len() + items.len() <= MAX_ENTRIES {
        dirs.push(to.to_string());
        for e in s.read_dir(from).await? {
            let name = e.file_name();
            // Nomes que não servem aqui (com `\` ou `:`, por exemplo) ficam de fora.
            let Ok(safe) = safe_local_name(&name) else {
                continue;
            };
            let child_to = Path::new(to).join(safe).display().to_string();
            Box::pin(walk_remote(
                s,
                &join_remote(from, &name),
                &child_to,
                dirs,
                items,
                depth + 1,
            ))
            .await?;
        }
    } else if meta.is_regular() {
        items.push(Item {
            from: from.to_string(),
            to: to.to_string(),
            size: meta.size.unwrap_or(0),
        });
    }
    Ok(())
}

/// A aba fechou: esquece a sessão SFTP dela.
pub async fn forget(state: &SftpState, session_id: &str) {
    state.open.lock().await.remove(session_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_modes_and_paths() {
        assert_eq!(mode_string(true, false, 0o755), "drwxr-xr-x");
        assert_eq!(mode_string(false, false, 0o600), "-rw-------");
        assert_eq!(join_remote("/home/x", "a"), "/home/x/a");
        assert_eq!(join_remote("/", "a"), "/a");
        assert_eq!(remote_name("/var/log/"), "log");
        assert!(safe_local_name("..").is_err());
        assert!(safe_local_name("a\\b").is_err());
        assert!(safe_local_name("ok.txt").is_ok());
    }
}
