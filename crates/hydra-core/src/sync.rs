// SPDX-License-Identifier: GPL-3.0-or-later
//! Sincronização por pasta (nuvem) ou git. Só vão arquivos sem segredos.

use crate::paths::write_atomic;
use anyhow::{bail, Context, Result};
use std::path::Path;
use std::process::Command;

pub const FILES: [&str; 4] = ["config.toml", "hosts.toml", "atalhos.toml", "snippets.toml"];

fn copy(from: &Path, to: &Path) -> Result<Vec<String>> {
    let mut copied = Vec::new();
    for name in FILES {
        match std::fs::read(from.join(name)) {
            Ok(data) => {
                write_atomic(&to.join(name), &data)?;
                copied.push(name.to_string());
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(copied)
}

fn git(dir: &Path, args: &[&str]) -> Result<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .context("git não encontrado")?;
    if !out.status.success() {
        bail!(
            "git {}: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        );
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Envia a configuração local para o destino.
pub fn push(app: &Path, mode: &str, dest: &Path) -> Result<Vec<String>> {
    match mode {
        "pasta" => copy(app, dest),
        "git" => {
            if !dest.join(".git").exists() {
                bail!("a pasta de destino precisa ser um repositório git já clonado");
            }
            let copied = copy(app, dest)?;
            for name in &copied {
                git(dest, &["add", "--", name])?;
            }
            if !git(dest, &["status", "--porcelain"])?.trim().is_empty() {
                git(
                    dest,
                    &["commit", "-m", "Sincroniza configurações do Hydra Shell"],
                )?;
            }
            if !git(dest, &["remote"])?.trim().is_empty() {
                git(dest, &["push"])?;
            }
            Ok(copied)
        }
        other => bail!("modo de sincronização desconhecido: {other}"),
    }
}

/// Traz do destino, guardando uma cópia `.antes-da-sincronizacao` do que for substituído.
pub fn pull(app: &Path, mode: &str, dest: &Path) -> Result<Vec<String>> {
    if mode == "git" && !git(dest, &["remote"])?.trim().is_empty() {
        git(dest, &["pull", "--ff-only"])?;
    }
    for name in FILES {
        if dest.join(name).exists() && app.join(name).exists() {
            std::fs::copy(
                app.join(name),
                app.join(format!("{name}.antes-da-sincronizacao")),
            )?;
        }
    }
    copy(dest, app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_sync_keeps_a_backup_and_skips_the_vault() {
        let app = tempfile::tempdir().unwrap();
        let dest = tempfile::tempdir().unwrap();
        std::fs::write(app.path().join("config.toml"), "a=1").unwrap();
        std::fs::write(app.path().join("cofre.json"), "x").unwrap();
        assert_eq!(
            push(app.path(), "pasta", dest.path()).unwrap(),
            ["config.toml"]
        );
        assert!(!dest.path().join("cofre.json").exists());
        std::fs::write(dest.path().join("config.toml"), "a=2").unwrap();
        pull(app.path(), "pasta", dest.path()).unwrap();
        assert_eq!(
            std::fs::read_to_string(app.path().join("config.toml")).unwrap(),
            "a=2"
        );
        assert!(app
            .path()
            .join("config.toml.antes-da-sincronizacao")
            .exists());
    }
}
