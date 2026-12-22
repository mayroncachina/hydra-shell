// SPDX-License-Identifier: GPL-3.0-or-later
//! Túneis pela conexão SSH de uma aba: local (`-L`), remoto (`-R`) e SOCKS (`-D`).
//!
//! Ficam ativos enquanto a aba estiver aberta. Numa reconexão, o local e o SOCKS
//! seguem escutando (conexões novas esperam a conexão voltar) e o remoto é pedido de novo.

use crate::docker::ssh_sender;
use crate::pty::{Session, Sessions};
use crate::ssh::{self, Cmd, ForwardTarget, Traffic};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::oneshot;

#[derive(Default)]
pub struct TunnelState {
    map: Mutex<HashMap<u64, Tunnel>>,
    next: AtomicU64,
}

struct Tunnel {
    info: TunnelInfo,
    traffic: Arc<Traffic>,
    /// Escuta do túnel local ou SOCKS.
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelInfo {
    id: u64,
    /// "local", "remoto" ou "socks".
    kind: String,
    session_id: String,
    /// Onde escuta: neste computador (local, SOCKS) ou no servidor (remoto).
    bind_host: String,
    bind_port: u16,
    /// Para onde vai: visto do servidor (local) ou deste computador (remoto). Vazio no SOCKS.
    dest_host: String,
    dest_port: u16,
    lan: bool,
    down: u64,
    up: u64,
    open: u64,
    total: u64,
}

impl Tunnel {
    fn snapshot(&self) -> TunnelInfo {
        let mut info = self.info.clone();
        info.down = self.traffic.down.load(Ordering::Relaxed);
        info.up = self.traffic.up.load(Ordering::Relaxed);
        info.open = self.traffic.open.load(Ordering::Relaxed);
        info.total = self.traffic.total.load(Ordering::Relaxed);
        info
    }
}

fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '[' | ']'))
}

/// Abre o canal até `host:port` pela conexão da aba.
pub(crate) async fn open_channel(
    tx: &UnboundedSender<Cmd>,
    host: String,
    port: u16,
) -> Result<russh::Channel<russh::client::Msg>, String> {
    let (reply, answer) = oneshot::channel();
    tx.send(Cmd::DirectTcpip(host, port, reply))
        .map_err(|_| "A conexão SSH foi fechada.".to_string())?;
    answer
        .await
        .map_err(|_| "A conexão SSH foi fechada.".to_string())?
}

async fn bind(lan: bool, port: u16) -> Result<TcpListener, String> {
    let host = if lan { "0.0.0.0" } else { "127.0.0.1" };
    TcpListener::bind((host, port)).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::AddrInUse {
            format!("porta em uso: a porta {port} deste computador já está ocupada.")
        } else if e.kind() == std::io::ErrorKind::PermissionDenied {
            format!("O sistema não deixou usar a porta {port}.")
        } else {
            format!("Não deu para escutar na porta {port}: {e}")
        }
    })
}

/// Cria e inicia um túnel na conexão SSH da aba `session_id`.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub async fn tunnel_start(
    state: State<'_, TunnelState>,
    sessions: State<'_, Sessions>,
    session_id: String,
    kind: String,
    bind_port: u16,
    dest_host: String,
    dest_port: u16,
    lan: bool,
) -> Result<TunnelInfo, String> {
    let tx = ssh_sender(&sessions, &session_id)?;
    let dest_host = dest_host.trim().to_string();
    if kind != "socks" && (!valid_host(&dest_host) || dest_port == 0) {
        return Err("Destino inválido: use host:porta, como redis:6379.".into());
    }
    if bind_port == 0 {
        return Err("Escolha a porta.".into());
    }
    let traffic = Arc::new(Traffic::default());
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    let mut info = TunnelInfo {
        id,
        kind: kind.clone(),
        session_id: session_id.clone(),
        bind_host: if lan { "0.0.0.0" } else { "localhost" }.into(),
        bind_port,
        dest_host: dest_host.clone(),
        dest_port,
        lan,
        down: 0,
        up: 0,
        open: 0,
        total: 0,
    };
    let task = match kind.as_str() {
        "local" => {
            let listener = bind(lan, bind_port).await?;
            let traffic = Arc::clone(&traffic);
            Some(tauri::async_runtime::spawn(async move {
                while let Ok((tcp, _)) = listener.accept().await {
                    let (tx, host, traffic) = (tx.clone(), dest_host.clone(), Arc::clone(&traffic));
                    tokio::spawn(async move {
                        if let Ok(channel) = open_channel(&tx, host, dest_port).await {
                            ssh::pump(channel, tcp, traffic).await;
                        }
                    });
                }
            }))
        }
        "socks" => {
            let listener = bind(lan, bind_port).await?;
            info.dest_host = String::new();
            info.dest_port = 0;
            let traffic = Arc::clone(&traffic);
            Some(tauri::async_runtime::spawn(async move {
                while let Ok((tcp, _)) = listener.accept().await {
                    let (tx, traffic) = (tx.clone(), Arc::clone(&traffic));
                    tokio::spawn(async move {
                        let _ = socks(tcp, &tx, traffic).await;
                    });
                }
            }))
        }
        "remoto" => {
            let forwards = match sessions.map.lock().unwrap().get(&session_id) {
                Some(Session::Ssh(remote)) => Arc::clone(&remote.forwards),
                _ => return Err("Essa conexão SSH foi fechada.".into()),
            };
            let port = u32::from(bind_port);
            let bind_on = if lan { "0.0.0.0" } else { "localhost" }.to_string();
            {
                let mut map = forwards.lock().unwrap();
                if map.contains_key(&port) {
                    return Err(format!(
                        "porta em uso: já existe um túnel na porta {bind_port} do servidor."
                    ));
                }
                map.insert(
                    port,
                    ForwardTarget {
                        bind: bind_on.clone(),
                        host: dest_host.clone(),
                        port: dest_port,
                        traffic: Arc::clone(&traffic),
                    },
                );
            }
            let (reply, answer) = oneshot::channel();
            let sent = tx.send(Cmd::Forward(bind_on, port, reply)).is_ok();
            let result = if sent {
                answer
                    .await
                    .unwrap_or_else(|_| Err("A conexão SSH foi fechada.".into()))
            } else {
                Err("A conexão SSH foi fechada.".into())
            };
            if let Err(e) = result {
                forwards.lock().unwrap().remove(&port);
                return Err(e);
            }
            None
        }
        _ => return Err("Tipo de túnel desconhecido.".into()),
    };
    let tunnel = Tunnel {
        info,
        traffic,
        task,
    };
    let snapshot = tunnel.snapshot();
    state.map.lock().unwrap().insert(id, tunnel);
    Ok(snapshot)
}

#[tauri::command]
pub fn tunnel_list(
    state: State<'_, TunnelState>,
    sessions: State<'_, Sessions>,
) -> Vec<TunnelInfo> {
    // Abas que acabaram sozinhas (o shell saiu): solta as portas delas.
    let alive: Vec<String> = sessions.map.lock().unwrap().keys().cloned().collect();
    let dead: Vec<String> = {
        let map = state.map.lock().unwrap();
        map.values()
            .map(|t| t.info.session_id.clone())
            .filter(|s| !alive.contains(s))
            .collect()
    };
    for id in dead {
        forget(&state, &sessions, &id);
    }
    let map = state.map.lock().unwrap();
    let mut list: Vec<TunnelInfo> = map.values().map(Tunnel::snapshot).collect();
    list.sort_by_key(|t| t.id);
    list
}

#[tauri::command]
pub fn tunnel_stop(state: State<'_, TunnelState>, sessions: State<'_, Sessions>, id: u64) {
    let tunnel = state.map.lock().unwrap().remove(&id);
    if let Some(tunnel) = tunnel {
        stop(tunnel, &sessions);
    }
}

fn stop(tunnel: Tunnel, sessions: &Sessions) {
    if let Some(task) = tunnel.task {
        task.abort();
    }
    if tunnel.info.kind == "remoto"
        && let Some(Session::Ssh(remote)) =
            sessions.map.lock().unwrap().get(&tunnel.info.session_id)
    {
        let port = u32::from(tunnel.info.bind_port);
        if let Some(t) = remote.forwards.lock().unwrap().remove(&port) {
            let _ = remote.tx.send(Cmd::Unforward(t.bind, port));
        }
    }
}

/// A aba fechou: para os túneis dela.
pub fn forget(state: &TunnelState, sessions: &Sessions, session_id: &str) {
    let gone: Vec<Tunnel> = {
        let mut map = state.map.lock().unwrap();
        let ids: Vec<u64> = map
            .iter()
            .filter(|(_, t)| t.info.session_id == session_id)
            .map(|(id, _)| *id)
            .collect();
        ids.into_iter().filter_map(|id| map.remove(&id)).collect()
    };
    for tunnel in gone {
        stop(tunnel, sessions);
    }
}

/// SOCKS5 sem senha, só CONNECT (o que navegadores e `curl --socks5-hostname` usam).
/// Atende um cliente SOCKS5 (só CONNECT) abrindo o canal pela conexão SSH.
/// Devolve o motivo quando o servidor SSH recusou o canal.
pub(crate) async fn socks(
    mut tcp: TcpStream,
    tx: &UnboundedSender<Cmd>,
    traffic: Arc<Traffic>,
) -> std::io::Result<Option<String>> {
    let mut head = [0u8; 2];
    tcp.read_exact(&mut head).await?;
    if head[0] != 5 {
        return Ok(None);
    }
    let mut methods = vec![0u8; head[1] as usize];
    tcp.read_exact(&mut methods).await?;
    if !methods.contains(&0) {
        tcp.write_all(&[5, 0xff]).await?;
        return Ok(None);
    }
    tcp.write_all(&[5, 0]).await?;
    let mut req = [0u8; 4];
    tcp.read_exact(&mut req).await?;
    let host = match req[3] {
        1 => {
            let mut a = [0u8; 4];
            tcp.read_exact(&mut a).await?;
            std::net::Ipv4Addr::from(a).to_string()
        }
        3 => {
            let mut len = [0u8; 1];
            tcp.read_exact(&mut len).await?;
            let mut name = vec![0u8; len[0] as usize];
            tcp.read_exact(&mut name).await?;
            String::from_utf8_lossy(&name).into_owned()
        }
        4 => {
            let mut a = [0u8; 16];
            tcp.read_exact(&mut a).await?;
            std::net::Ipv6Addr::from(a).to_string()
        }
        _ => {
            tcp.write_all(&[5, 8, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
            return Ok(None);
        }
    };
    let mut port = [0u8; 2];
    tcp.read_exact(&mut port).await?;
    let port = u16::from_be_bytes(port);
    if req[1] != 1 {
        // Só CONNECT.
        tcp.write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
        return Ok(None);
    }
    match open_channel(tx, host, port).await {
        Ok(channel) => {
            tcp.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
            ssh::pump(channel, tcp, traffic).await;
            Ok(None)
        }
        Err(e) => {
            tcp.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
            Ok(Some(e))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_hosts() {
        assert!(valid_host("redis"));
        assert!(valid_host("10.0.3.20"));
        assert!(valid_host("[::1]"));
        assert!(!valid_host(""));
        assert!(!valid_host("a b"));
        assert!(!valid_host("x;rm"));
    }
}
