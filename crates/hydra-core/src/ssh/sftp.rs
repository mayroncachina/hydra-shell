// SPDX-License-Identifier: GPL-3.0-or-later
//! Arquivos do servidor.

use super::{Result, SshError, SshSession};
use russh_sftp::client::SftpSession;
use serde::Serialize;
use std::path::Path;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Serialize)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    pub link: bool,
    pub size: u64,
    pub modified: u32,
}

pub struct Sftp(SftpSession);

fn err(e: impl std::fmt::Display) -> SshError {
    SshError::other(format!("SFTP: {e}"))
}

impl Sftp {
    pub async fn open(session: &SshSession) -> Result<Self> {
        let channel = session.handle.channel_open_session().await?;
        channel.request_subsystem(true, "sftp").await?;
        Ok(Self(
            SftpSession::new(channel.into_stream()).await.map_err(err)?,
        ))
    }

    pub async fn realpath(&self, path: &str) -> Result<String> {
        let full = self.0.canonicalize(path).await.map_err(err)?;
        Ok(full.to_string())
    }

    pub async fn list(&self, path: &str) -> Result<Vec<Entry>> {
        let mut entries: Vec<Entry> = self
            .0
            .read_dir(path)
            .await
            .map_err(err)?
            .map(|e| {
                let meta = e.metadata();
                Entry {
                    name: e.file_name().to_string(),
                    dir: meta.is_dir(),
                    link: meta.is_symlink(),
                    size: meta.size.unwrap_or(0),
                    modified: meta.mtime.unwrap_or(0),
                }
            })
            .collect();
        entries
            .sort_by(|a, b| (!a.dir, a.name.to_lowercase()).cmp(&(!b.dir, b.name.to_lowercase())));
        Ok(entries)
    }

    /// Baixa em blocos para um temporário e só então renomeia.
    pub async fn download(&self, remote: &str, local: &Path) -> Result<u64> {
        let mut source = self.0.open(remote).await.map_err(err)?;
        let partial = local.with_extension("hydra-part");
        let mut target = tokio::fs::File::create(&partial).await.map_err(err)?;
        let size = tokio::io::copy(&mut source, &mut target)
            .await
            .map_err(err)?;
        target.flush().await.map_err(err)?;
        tokio::fs::rename(&partial, local).await.map_err(err)?;
        Ok(size)
    }

    pub async fn upload(&self, local: &Path, remote: &str) -> Result<u64> {
        let mut source = tokio::fs::File::open(local).await.map_err(err)?;
        let mut target = self.0.create(remote).await.map_err(err)?;
        let size = tokio::io::copy(&mut source, &mut target)
            .await
            .map_err(err)?;
        target.shutdown().await.map_err(err)?;
        Ok(size)
    }

    pub async fn read_text(&self, path: &str, limit: u64) -> Result<String> {
        let file = self.0.open(path).await.map_err(err)?;
        let mut data = Vec::new();
        file.take(limit).read_to_end(&mut data).await.map_err(err)?;
        Ok(String::from_utf8_lossy(&data).into_owned())
    }

    pub async fn mkdir(&self, path: &str) -> Result<()> {
        self.0.create_dir(path).await.map_err(err)
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<()> {
        self.0.rename(from, to).await.map_err(err)
    }

    /// Remove um arquivo ou uma pasta vazia.
    pub async fn remove(&self, path: &str, dir: bool) -> Result<()> {
        if dir {
            self.0.remove_dir(path).await.map_err(err)
        } else {
            self.0.remove_file(path).await.map_err(err)
        }
    }
}
