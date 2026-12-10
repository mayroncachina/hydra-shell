// SPDX-License-Identifier: GPL-3.0-or-later
//! Túneis local (-L), remoto (-R) e dinâmico (-D / SOCKS5).

use super::{Result, SshError, SshSession};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinSet;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum TunnelKind {
    Local,
    Remoto,
    Dinamico,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TunnelSpec {
    pub kind: TunnelKind,
    /// Porta que escuta: local (-L, -D) ou no servidor (-R). 0 = escolher uma livre.
    pub listen_port: u16,
    #[serde(default)]
    pub target_host: String,
    #[serde(default)]
    pub target_port: u16,
}

pub struct Tunnel {
    pub port: u16,
    session: Arc<SshSession>,
    kind: TunnelKind,
    task: Option<tokio::task::JoinHandle<()>>,
}

impl Tunnel {
    /// Escuta sempre em 127.0.0.1: o túnel não fica exposto para a rede.
    pub async fn open(session: Arc<SshSession>, spec: &TunnelSpec) -> Result<Self> {
        if spec.kind == TunnelKind::Remoto {
            let asked = u32::from(spec.listen_port);
            // Registrar antes: a primeira conexão pode chegar junto com a resposta.
            let target = (spec.target_host.clone(), spec.target_port);
            session
                .forwards
                .lock()
                .expect("forwards")
                .insert(asked, target.clone());
            let granted = session.handle.tcpip_forward("127.0.0.1", asked).await?;
            let port = if granted == 0 { asked } else { granted };
            session
                .forwards
                .lock()
                .expect("forwards")
                .insert(port, target);
            return Ok(Self {
                port: port as u16,
                session,
                kind: spec.kind,
                task: None,
            });
        }
        let listener = TcpListener::bind(("127.0.0.1", spec.listen_port))
            .await
            .map_err(|e| SshError::other(format!("porta {}: {e}", spec.listen_port)))?;
        let port = listener.local_addr().map_err(SshError::other)?.port();
        let (kind, host, target_port) = (spec.kind, spec.target_host.clone(), spec.target_port);
        let shared = session.clone();
        let task = tokio::spawn(async move {
            // JoinSet: fechar o túnel derruba também as conexões abertas por ele.
            let mut connections = JoinSet::new();
            while let Ok((socket, _)) = listener.accept().await {
                let session = shared.clone();
                let host = host.clone();
                connections.spawn(async move {
                    let _ = match kind {
                        TunnelKind::Dinamico => socks5(session, socket).await,
                        _ => forward(session, socket, &host, target_port).await,
                    };
                });
                while connections.try_join_next().is_some() {}
            }
        });
        Ok(Self {
            port,
            session,
            kind,
            task: Some(task),
        })
    }

    pub async fn close(self) {
        if self.kind == TunnelKind::Remoto {
            let port = u32::from(self.port);
            let _ = self
                .session
                .handle
                .cancel_tcpip_forward("127.0.0.1", port)
                .await;
            self.session
                .forwards
                .lock()
                .expect("forwards")
                .remove(&port);
        }
        if let Some(task) = &self.task {
            task.abort();
        }
    }
}

async fn forward(
    session: Arc<SshSession>,
    mut socket: TcpStream,
    host: &str,
    port: u16,
) -> Result<()> {
    let channel = session
        .handle
        .channel_open_direct_tcpip(host, port.into(), "127.0.0.1", 0)
        .await?;
    let mut stream = channel.into_stream();
    tokio::io::copy_bidirectional(&mut socket, &mut stream)
        .await
        .map_err(SshError::other)?;
    Ok(())
}

/// SOCKS5 mínimo: sem autenticação, só CONNECT.
async fn socks5(session: Arc<SshSession>, mut socket: TcpStream) -> Result<()> {
    let io = |e: std::io::Error| SshError::other(e);
    let mut head = [0u8; 2];
    socket.read_exact(&mut head).await.map_err(io)?;
    if head[0] != 5 {
        return Err(SshError::other("não é SOCKS5"));
    }
    let mut methods = vec![0u8; head[1].into()];
    socket.read_exact(&mut methods).await.map_err(io)?;
    socket.write_all(&[5, 0]).await.map_err(io)?;

    let mut request = [0u8; 4];
    socket.read_exact(&mut request).await.map_err(io)?;
    if request[1] != 1 {
        socket
            .write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0])
            .await
            .map_err(io)?;
        return Err(SshError::other("comando SOCKS não suportado"));
    }
    let host = match request[3] {
        1 => {
            let mut ip = [0u8; 4];
            socket.read_exact(&mut ip).await.map_err(io)?;
            std::net::Ipv4Addr::from(ip).to_string()
        }
        4 => {
            let mut ip = [0u8; 16];
            socket.read_exact(&mut ip).await.map_err(io)?;
            std::net::Ipv6Addr::from(ip).to_string()
        }
        3 => {
            let len = socket.read_u8().await.map_err(io)?;
            let mut name = vec![0u8; len.into()];
            socket.read_exact(&mut name).await.map_err(io)?;
            String::from_utf8(name).map_err(SshError::other)?
        }
        _ => return Err(SshError::other("endereço SOCKS inválido")),
    };
    let port = socket.read_u16().await.map_err(io)?;
    socket
        .write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0])
        .await
        .map_err(io)?;
    forward(session, socket, &host, port).await
}
