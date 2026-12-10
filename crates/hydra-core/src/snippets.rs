// SPDX-License-Identifier: GPL-3.0-or-later
//! Snippets com variáveis `{{nome}}`.

use crate::paths::{app_dir, write_atomic};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Snippet {
    pub id: String,
    pub nome: String,
    pub comando: String,
    pub tags: Vec<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct File {
    #[serde(default)]
    snippet: Vec<Snippet>,
}

pub fn snippets_path() -> PathBuf {
    app_dir().join("snippets.toml")
}

pub fn load(path: &Path) -> Result<Vec<Snippet>> {
    match std::fs::read_to_string(path) {
        Ok(t) => Ok(toml::from_str::<File>(&t)?.snippet),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

pub fn save(path: &Path, snippets: &[Snippet]) -> Result<()> {
    let file = File {
        snippet: snippets.to_vec(),
    };
    write_atomic(path, toml::to_string_pretty(&file)?.as_bytes())?;
    Ok(())
}
