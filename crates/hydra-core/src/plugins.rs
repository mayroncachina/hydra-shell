// SPDX-License-Identifier: GPL-3.0-or-later
//! Plugins: manifesto com permissões declaradas; só valem as que o usuário aprovou.

use crate::paths::write_atomic;
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

pub const PERMISSIONS: [&str; 4] = ["tema", "comandos", "sessoes.ler", "sessoes.escrever"];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Manifest {
    pub id: String,
    pub nome: String,
    pub versao: String,
    pub descricao: String,
    pub permissoes: Vec<String>,
    /// Script que roda isolado num worker.
    pub script: String,
    /// Arquivo JSON de tema.
    pub tema: String,
}

#[derive(Debug, Serialize)]
pub struct Plugin {
    #[serde(flatten)]
    pub manifest: Manifest,
    pub approved: bool,
    pub script_source: String,
    pub theme: Option<serde_json::Value>,
}

type Approvals = BTreeMap<String, Vec<String>>;

fn approvals(dir: &Path) -> Approvals {
    std::fs::read_to_string(dir.join("aprovados.toml"))
        .ok()
        .and_then(|t| toml::from_str(&t).ok())
        .unwrap_or_default()
}

/// Lê um arquivo do plugin sem deixar o caminho escapar da pasta dele.
fn read_inside(root: &Path, relative: &str) -> Result<String> {
    let root = root.canonicalize()?;
    let path = root.join(relative).canonicalize()?;
    if !path.starts_with(&root) {
        bail!("caminho fora da pasta do plugin: {relative}");
    }
    Ok(std::fs::read_to_string(path)?)
}

pub fn list(dir: &Path) -> Result<Vec<Plugin>> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let approved = approvals(dir);
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let root = entry.path();
        let Ok(text) = std::fs::read_to_string(root.join("plugin.toml")) else {
            continue;
        };
        let Ok(mut manifest) = toml::from_str::<Manifest>(&text) else {
            continue;
        };
        manifest.id = entry.file_name().to_string_lossy().into_owned();
        // Uma atualização que pede mais permissões volta a ficar desligada.
        let ok = approved
            .get(&manifest.id)
            .is_some_and(|given| manifest.permissoes.iter().all(|p| given.contains(p)));
        let script_source = if ok && !manifest.script.is_empty() {
            read_inside(&root, &manifest.script).unwrap_or_default()
        } else {
            String::new()
        };
        let theme = (!manifest.tema.is_empty())
            .then(|| read_inside(&root, &manifest.tema).ok())
            .flatten()
            .and_then(|t| serde_json::from_str(&t).ok());
        out.push(Plugin {
            manifest,
            approved: ok,
            script_source,
            theme,
        });
    }
    out.sort_by(|a, b| a.manifest.id.cmp(&b.manifest.id));
    Ok(out)
}

pub fn set_approved(dir: &Path, id: &str, approve: bool) -> Result<()> {
    let mut all = approvals(dir);
    if approve {
        let Some(plugin) = list(dir)?.into_iter().find(|p| p.manifest.id == id) else {
            bail!("plugin não encontrado: {id}");
        };
        if let Some(unknown) = plugin
            .manifest
            .permissoes
            .iter()
            .find(|p| !PERMISSIONS.contains(&p.as_str()))
        {
            bail!("permissão desconhecida: {unknown}");
        }
        all.insert(id.into(), plugin.manifest.permissoes);
    } else {
        all.remove(id);
    }
    write_atomic(
        &dir.join("aprovados.toml"),
        toml::to_string_pretty(&all)?.as_bytes(),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn script_only_loads_after_approval_and_cannot_escape() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("p");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(dir.path().join("fora.js"), "x").unwrap();
        std::fs::write(root.join("main.js"), "ok").unwrap();
        let manifest = |script: &str, perms: &str| {
            format!("nome=\"P\"\nscript=\"{script}\"\npermissoes=[{perms}]\n")
        };
        std::fs::write(
            root.join("plugin.toml"),
            manifest("main.js", "\"comandos\""),
        )
        .unwrap();
        assert_eq!(list(dir.path()).unwrap()[0].script_source, "");
        set_approved(dir.path(), "p", true).unwrap();
        assert_eq!(list(dir.path()).unwrap()[0].script_source, "ok");
        std::fs::write(
            root.join("plugin.toml"),
            manifest("main.js", "\"comandos\",\"sessoes.ler\""),
        )
        .unwrap();
        assert!(!list(dir.path()).unwrap()[0].approved);
        std::fs::write(root.join("plugin.toml"), manifest("../fora.js", "")).unwrap();
        assert_eq!(list(dir.path()).unwrap()[0].script_source, "");
    }
}
