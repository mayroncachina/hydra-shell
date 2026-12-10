// SPDX-License-Identifier: GPL-3.0-or-later
//! Estado compartilhado entre os comandos.

use hydra_core::paths::app_dir;
use hydra_core::pty::PtySession;
use hydra_core::recording::Recorder;
use hydra_core::ssh::tunnel::{Tunnel, TunnelSpec};
use hydra_core::ssh::{ShellHandle, SshSession};
use hydra_core::vault::{MemoryVault, SystemVault, Vault};
use hydra_store::{Embedder, Store};
use std::collections::HashMap;
use std::sync::atomic::AtomicU32;
use std::sync::{Arc, Mutex, RwLock};
use tauri::{AppHandle, Emitter};

pub type Result<T> = std::result::Result<T, String>;

pub fn text(e: impl std::fmt::Display) -> String {
    format!("{e:#}")
}

pub type SharedRecorder = Arc<Mutex<Option<Recorder>>>;

pub enum Backend {
    Local(PtySession),
    Ssh(ShellHandle),
}

pub struct Session {
    pub backend: Backend,
    pub title: String,
    pub recorder: SharedRecorder,
}

pub struct ActiveTunnel {
    pub tunnel: Tunnel,
    pub host: String,
    pub spec: TunnelSpec,
}

pub struct AppState {
    pub app: AppHandle,
    pub sessions: Mutex<HashMap<String, Session>>,
    /// Uma conexão por host, reaproveitada por SFTP, Docker, túneis e HTTP.
    pub connections: tokio::sync::Mutex<HashMap<String, Arc<SshSession>>>,
    pub tunnels: tokio::sync::Mutex<HashMap<u32, ActiveTunnel>>,
    pub log_streams: Mutex<HashMap<u32, tauri::async_runtime::JoinHandle<()>>>,
    /// Envios HTTP em andamento, para poder cancelar.
    pub http_pending: Mutex<HashMap<u32, tokio::sync::oneshot::Sender<()>>>,
    next_id: AtomicU32,
    pub vault: RwLock<Arc<dyn Vault>>,
    pub store: Arc<Store>,
    pub embedder: RwLock<Option<Arc<dyn Embedder>>>,
    _watcher: Mutex<Option<Box<dyn std::any::Any + Send>>>,
}

impl AppState {
    pub fn new(app: AppHandle) -> anyhow::Result<Self> {
        let dir = app_dir();
        std::fs::create_dir_all(&dir)?;
        // Sem chaveiro, os segredos ficam só em memória até criar a senha mestra.
        let vault: Arc<dyn Vault> = match SystemVault::probe() {
            Some(v) => Arc::new(v),
            None => Arc::new(MemoryVault::default()),
        };
        let store = Arc::new(Store::open(&dir.join("dados").join("hydra.db"))?);
        let config =
            hydra_core::config::load(&hydra_core::config::config_path()).unwrap_or_default();
        let days = i64::from(config.dados.retencao_dias);
        if days > 0 {
            store.purge_older_than(now() - days * 86_400)?;
        }
        let events = app.clone();
        let watcher = hydra_core::config::watch(&dir, move |path| {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
            let _ = events.emit("config-changed", name);
        })
        .ok();
        Ok(Self {
            app,
            sessions: Default::default(),
            connections: Default::default(),
            tunnels: Default::default(),
            log_streams: Default::default(),
            http_pending: Default::default(),
            next_id: AtomicU32::new(1),
            vault: RwLock::new(vault),
            store,
            embedder: RwLock::new(None),
            _watcher: Mutex::new(watcher.map(|w| Box::new(w) as Box<dyn std::any::Any + Send>)),
        })
    }

    pub fn vault(&self) -> Arc<dyn Vault> {
        self.vault.read().expect("cofre").clone()
    }

    pub fn id(&self) -> u32 {
        self.next_id
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
