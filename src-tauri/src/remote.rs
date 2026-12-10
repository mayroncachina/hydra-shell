// SPDX-License-Identifier: GPL-3.0-or-later
//! Hosts, conexões SSH, SFTP, túneis, Docker e Kubernetes.

use crate::state::{text, ActiveTunnel, AppState, Result};
use hydra_core::docker::{self, kube, Engine};
use hydra_core::hosts::{self, Host};
use hydra_core::osinfo::OsInfo;
use hydra_core::ssh::sftp::{Entry, Sftp};
use hydra_core::ssh::tunnel::{Tunnel, TunnelSpec};
use hydra_core::ssh::{self, Hop, SshError, SshSession};
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::State;

fn load_hosts() -> Result<Vec<Host>> {
    hosts::load(&hosts::hosts_path()).map_err(text)
}

fn secret_key(host: &str) -> String {
    format!("host:{host}")
}

/// Cada salto usa o segredo do cofre; o digitado agora vale para o destino.
fn hops(state: &AppState, chain: Vec<Host>, typed: Option<String>) -> Vec<Hop> {
    let last = chain.len().saturating_sub(1);
    let vault = state.vault();
    chain
        .into_iter()
        .enumerate()
        .map(|(i, host)| {
            let stored = vault.get(&secret_key(&host.id)).ok().flatten();
            let secret = if i == last {
                typed.clone().or(stored)
            } else {
                stored
            };
            Hop { host, secret }
        })
        .collect()
}

/// Reaproveita a conexão aberta do host ou abre uma nova.
pub async fn connect(
    state: &AppState,
    host: &str,
    secret: Option<String>,
) -> std::result::Result<Arc<SshSession>, SshError> {
    if let Some(open) = state.connections.lock().await.get(host) {
        if !open.is_closed() {
            return Ok(open.clone());
        }
    }
    let all = load_hosts().map_err(SshError::other)?;
    let chain = hosts::chain(&all, host).map_err(SshError::other)?;
    let hops = hops(state, chain, secret);
    let session = Arc::new(SshSession::connect(&hops, &ssh::default_known_hosts()).await?);
    state
        .connections
        .lock()
        .await
        .insert(host.to_string(), session.clone());
    Ok(session)
}

pub fn remember_os(host: &str, info: &OsInfo) {
    let path = hosts::hosts_path();
    let Ok(mut all) = hosts::load(&path) else {
        return;
    };
    if let Some(h) = all.iter_mut().find(|h| h.id == host) {
        if h.os != info.os || h.os_version != info.version {
            h.os = info.os.clone();
            h.os_version = info.version.clone();
            let _ = hosts::save(&path, &all);
        }
    }
}

#[tauri::command]
pub fn hosts_list() -> Result<Vec<Host>> {
    load_hosts()
}

/// `secret` vazio mantém o que já está no cofre.
#[tauri::command]
pub async fn host_save(
    state: State<'_, AppState>,
    host: Host,
    secret: Option<String>,
) -> Result<Vec<Host>> {
    if host.id.trim().is_empty() || host.endereco.trim().is_empty() {
        return Err("preencha o nome e o endereço".into());
    }
    let mut all = load_hosts()?;
    match all.iter_mut().find(|h| h.id == host.id) {
        Some(existing) => *existing = host.clone(),
        None => all.push(host.clone()),
    }
    hosts::chain(&all, &host.id).map_err(text)?;
    if let Some(secret) = secret.filter(|s| !s.is_empty()) {
        state
            .vault()
            .set(&secret_key(&host.id), &secret)
            .map_err(text)?;
    }
    hosts::save(&hosts::hosts_path(), &all).map_err(text)?;
    state.connections.lock().await.remove(&host.id);
    Ok(all)
}

#[tauri::command]
pub async fn host_delete(state: State<'_, AppState>, id: String) -> Result<Vec<Host>> {
    let mut all = load_hosts()?;
    all.retain(|h| h.id != id);
    hosts::save(&hosts::hosts_path(), &all).map_err(text)?;
    state.vault().delete(&secret_key(&id)).map_err(text)?;
    state.connections.lock().await.remove(&id);
    Ok(all)
}

/// Importa sem sobrescrever hosts que já existem.
#[tauri::command]
pub fn hosts_import(kind: String, path: Option<String>) -> Result<usize> {
    let path = ssh::expand_home(path.as_deref().unwrap_or("~/.ssh/config"));
    let raw = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    // O PuTTY exporta .reg em UTF-16.
    let content = match raw.strip_prefix(&[0xff, 0xfe]) {
        Some(rest) => {
            let units: Vec<u16> = rest
                .as_chunks::<2>()
                .0
                .iter()
                .map(|c| u16::from_le_bytes(*c))
                .collect();
            String::from_utf16_lossy(&units)
        }
        None => String::from_utf8_lossy(&raw).into_owned(),
    };
    let imported = match kind.as_str() {
        "ssh_config" => hosts::import_ssh_config(&content),
        "putty" => hosts::import_putty_reg(&content),
        "mobaxterm" => hosts::import_mobaxterm(&content),
        other => return Err(format!("origem desconhecida: {other}")),
    };
    let mut all = load_hosts()?;
    let before = all.len();
    for host in imported {
        if !all.iter().any(|h| h.id == host.id) {
            all.push(host);
        }
    }
    hosts::save(&hosts::hosts_path(), &all).map_err(text)?;
    Ok(all.len() - before)
}

/// "Testar conexão" de um host ainda não salvo.
#[tauri::command]
pub async fn ssh_test(
    state: State<'_, AppState>,
    host: Host,
    secret: Option<String>,
) -> std::result::Result<OsInfo, SshError> {
    let mut all = load_hosts().map_err(SshError::other)?;
    all.retain(|h| h.id != host.id);
    let id = host.id.clone();
    all.push(host);
    let chain = hosts::chain(&all, &id).map_err(SshError::other)?;
    let hops = hops(&state, chain, secret.filter(|s| !s.is_empty()));
    let session = SshSession::connect(&hops, &ssh::default_known_hosts()).await?;
    let info = session.detect_os().await;
    session.disconnect().await;
    Ok(info)
}

#[tauri::command]
pub fn ssh_trust(host: String, port: u16, key: String) -> std::result::Result<(), SshError> {
    ssh::trust_host(&host, port, &key, &ssh::default_known_hosts())
}

#[tauri::command]
pub async fn ssh_disconnect(state: State<'_, AppState>, host: String) -> Result<()> {
    if let Some(session) = state.connections.lock().await.remove(&host) {
        session.disconnect().await;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Connection {
    host: String,
    latency_ms: Option<u128>,
}

#[tauri::command]
pub async fn connections(state: State<'_, AppState>) -> Result<Vec<Connection>> {
    let open: Vec<(String, Arc<SshSession>)> = {
        let mut map = state.connections.lock().await;
        map.retain(|_, s| !s.is_closed());
        map.iter().map(|(k, v)| (k.clone(), v.clone())).collect()
    };
    let mut out = Vec::new();
    for (host, session) in open {
        let ping = tokio::time::timeout(std::time::Duration::from_secs(3), session.ping()).await;
        out.push(Connection {
            host,
            latency_ms: ping.ok().and_then(|p| p.ok()).map(|d| d.as_millis()),
        });
    }
    Ok(out)
}

async fn sftp(state: &AppState, host: &str) -> Result<Sftp> {
    let session = connect(state, host, None).await.map_err(text)?;
    Sftp::open(&session).await.map_err(text)
}

#[derive(Serialize)]
pub struct Listing {
    path: String,
    entries: Vec<Entry>,
}

#[tauri::command]
pub async fn sftp_list(state: State<'_, AppState>, host: String, path: String) -> Result<Listing> {
    let client = sftp(&state, &host).await?;
    let path = if path.is_empty() { "." } else { &path };
    let path = client.realpath(path).await.map_err(text)?;
    let entries = client.list(&path).await.map_err(text)?;
    Ok(Listing { path, entries })
}

#[tauri::command]
pub async fn sftp_transfer(
    state: State<'_, AppState>,
    host: String,
    upload: bool,
    local: String,
    remote: String,
) -> Result<u64> {
    let client = sftp(&state, &host).await?;
    let local = std::path::PathBuf::from(local);
    if upload {
        client.upload(&local, &remote).await.map_err(text)
    } else {
        client.download(&remote, &local).await.map_err(text)
    }
}

#[tauri::command]
pub async fn sftp_change(
    state: State<'_, AppState>,
    host: String,
    action: String,
    path: String,
    target: Option<String>,
) -> Result<()> {
    let client = sftp(&state, &host).await?;
    match action.as_str() {
        "mkdir" => client.mkdir(&path).await,
        "rename" => {
            let target = target.ok_or("falta o novo nome")?;
            client.rename(&path, &target).await
        }
        "remove" => client.remove(&path, false).await,
        "rmdir" => client.remove(&path, true).await,
        other => return Err(format!("ação desconhecida: {other}")),
    }
    .map_err(text)
}

#[tauri::command]
pub async fn tunnel_open(
    state: State<'_, AppState>,
    host: String,
    spec: TunnelSpec,
) -> Result<u32> {
    let session = connect(&state, &host, None).await.map_err(text)?;
    let tunnel = Tunnel::open(session, &spec).await.map_err(text)?;
    let id = state.id();
    state
        .tunnels
        .lock()
        .await
        .insert(id, ActiveTunnel { tunnel, host, spec });
    Ok(id)
}

#[derive(Serialize)]
pub struct TunnelInfo {
    id: u32,
    host: String,
    port: u16,
    spec: TunnelSpec,
}

#[tauri::command]
pub async fn tunnels(state: State<'_, AppState>) -> Result<Vec<TunnelInfo>> {
    let map = state.tunnels.lock().await;
    let mut out: Vec<TunnelInfo> = map
        .iter()
        .map(|(id, t)| TunnelInfo {
            id: *id,
            host: t.host.clone(),
            port: t.tunnel.port,
            spec: t.spec.clone(),
        })
        .collect();
    out.sort_by_key(|t| t.id);
    Ok(out)
}

#[tauri::command]
pub async fn tunnel_close(state: State<'_, AppState>, id: u32) -> Result<()> {
    if let Some(active) = state.tunnels.lock().await.remove(&id) {
        active.tunnel.close().await;
    }
    Ok(())
}

/// `context` vazio = Docker desta máquina.
async fn engine(state: &AppState, context: &str) -> Result<Engine> {
    if context.is_empty() {
        return Engine::local().map_err(text);
    }
    let session = connect(state, context, None).await.map_err(text)?;
    Engine::remote(session, "/var/run/docker.sock").map_err(text)
}

#[tauri::command]
pub async fn docker_containers(
    state: State<'_, AppState>,
    context: String,
) -> Result<Vec<docker::Container>> {
    let engine = engine(&state, &context).await?;
    engine.containers().await.map_err(text)
}

#[tauri::command]
pub async fn docker_action(
    state: State<'_, AppState>,
    context: String,
    id: String,
    action: String,
) -> Result<()> {
    let engine = engine(&state, &context).await?;
    engine.action(&id, &action).await.map_err(text)
}

#[tauri::command]
pub async fn docker_logs(
    state: State<'_, AppState>,
    context: String,
    id: String,
    follow: bool,
    on_line: Channel<String>,
) -> Result<u32> {
    let engine = engine(&state, &context).await?;
    let stream = state.id();
    let task = tauri::async_runtime::spawn(async move {
        let sender = on_line.clone();
        let result = engine
            .logs(&id, follow, move |line| sender.send(line).is_ok())
            .await;
        if let Err(e) = result {
            let _ = on_line.send(format!("erro nos logs: {e}\n"));
        }
    });
    state.log_streams.lock().expect("logs").insert(stream, task);
    Ok(stream)
}

#[tauri::command]
pub fn docker_logs_stop(state: State<'_, AppState>, stream: u32) {
    if let Some(task) = state.log_streams.lock().expect("logs").remove(&stream) {
        task.abort();
    }
}

#[tauri::command]
pub async fn docker_stats(
    state: State<'_, AppState>,
    context: String,
    id: String,
) -> Result<docker::Stats> {
    let engine = engine(&state, &context).await?;
    engine.stats(&id).await.map_err(text)
}

#[tauri::command]
pub async fn docker_inspect(
    state: State<'_, AppState>,
    context: String,
    id: String,
) -> Result<Value> {
    let engine = engine(&state, &context).await?;
    engine.inspect(&id).await.map_err(text)
}

#[tauri::command]
pub async fn docker_files(
    state: State<'_, AppState>,
    context: String,
    id: String,
    path: String,
) -> Result<String> {
    let engine = engine(&state, &context).await?;
    engine.list_files(&id, &path).await.map_err(text)
}

#[tauri::command]
pub async fn docker_copy(
    state: State<'_, AppState>,
    context: String,
    id: String,
    upload: bool,
    local: String,
    remote: String,
) -> Result<()> {
    let engine = engine(&state, &context).await?;
    let local = std::path::PathBuf::from(local);
    if upload {
        engine.upload(&id, &local, &remote).await.map_err(text)
    } else {
        engine.download(&id, &remote, &local).await.map_err(text)
    }
}

#[tauri::command]
pub async fn docker_resources(
    state: State<'_, AppState>,
    context: String,
    kind: String,
) -> Result<Value> {
    let engine = engine(&state, &context).await?;
    match kind.as_str() {
        "images" => engine.images().await,
        "volumes" => engine.volumes().await,
        "networks" => engine.networks().await,
        other => return Err(format!("tipo desconhecido: {other}")),
    }
    .map_err(text)
}

#[tauri::command]
pub async fn kube_pods(state: State<'_, AppState>, context: String) -> Result<Vec<kube::Pod>> {
    let json = if context.is_empty() {
        let output = tokio::process::Command::new("kubectl")
            .args(["get", "pods", "-A", "-o", "json"])
            .output()
            .await
            .map_err(|e| format!("kubectl não encontrado: {e}"))?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        String::from_utf8_lossy(&output.stdout).into_owned()
    } else {
        let session = connect(&state, &context, None).await.map_err(text)?;
        let (code, out) = session.exec(kube::LIST_COMMAND).await.map_err(text)?;
        if code != 0 {
            return Err(out);
        }
        out
    };
    kube::parse_pods(&json).map_err(text)
}
