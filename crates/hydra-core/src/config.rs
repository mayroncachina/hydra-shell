// SPDX-License-Identifier: GPL-3.0-or-later
//! `config.toml`: leitura, gravação e recarga ao salvar.

use crate::paths::{app_dir, write_atomic};
use anyhow::{Context, Result};
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AppConfig {
    pub aparencia: Appearance,
    pub terminal: Terminal,
    pub requisicoes: HttpSettings,
    pub dados: DataSettings,
    pub sincronizacao: SyncSettings,
    pub perfis: Vec<Profile>,
    pub plugins: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Appearance {
    pub tema: String,
    pub fonte: String,
    pub tamanho_fonte: u16,
    pub cursor: String,
    pub opacidade: f32,
}

impl Default for Appearance {
    fn default() -> Self {
        Self {
            tema: "hydra-escuro".into(),
            fonte: "JetBrains Mono".into(),
            tamanho_fonte: 13,
            cursor: "bloco".into(),
            opacidade: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Terminal {
    pub perfil_padrao: String,
    pub scrollback: u32,
    pub copiar_ao_selecionar: bool,
    pub confirmar_fechar_aba: bool,
    pub webgl: bool,
}

impl Default for Terminal {
    fn default() -> Self {
        Self {
            perfil_padrao: String::new(),
            scrollback: 10_000,
            copiar_ao_selecionar: false,
            confirmar_fechar_aba: true,
            webgl: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct HttpSettings {
    pub tempo_limite_s: u64,
    pub seguir_redirecionamentos: bool,
    pub user_agent: String,
    pub tamanho_maximo_mb: u64,
    /// Hosts em que a verificação TLS fica desligada, um a um.
    pub tls_excecoes: Vec<String>,
    pub proxy: String,
    pub tamanho_historico: u32,
}

impl Default for HttpSettings {
    fn default() -> Self {
        Self {
            tempo_limite_s: 30,
            seguir_redirecionamentos: true,
            user_agent: concat!("HydraShell/", env!("CARGO_PKG_VERSION")).into(),
            tamanho_maximo_mb: 10,
            tls_excecoes: Vec::new(),
            proxy: String::new(),
            tamanho_historico: 500,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DataSettings {
    pub indexar: bool,
    pub busca_por_significado: bool,
    pub retencao_dias: u32,
}

impl Default for DataSettings {
    fn default() -> Self {
        Self {
            indexar: true,
            busca_por_significado: false,
            retencao_dias: 90,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct SyncSettings {
    /// "", "git" ou "pasta"
    pub modo: String,
    pub destino: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Profile {
    pub id: String,
    pub nome: String,
    pub comando: String,
    pub args: Vec<String>,
    pub icone: String,
}

pub fn config_path() -> PathBuf {
    app_dir().join("config.toml")
}

/// Arquivo inexistente vale como configuração padrão; arquivo inválido é erro.
pub fn load(path: &Path) -> Result<AppConfig> {
    match std::fs::read_to_string(path) {
        Ok(text) => toml::from_str(&text).with_context(|| format!("{}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(AppConfig::default()),
        Err(e) => Err(e).with_context(|| format!("{}", path.display())),
    }
}

pub fn save(path: &Path, config: &AppConfig) -> Result<()> {
    write_atomic(path, toml::to_string_pretty(config)?.as_bytes())?;
    Ok(())
}

/// Chama `on_change` quando um dos arquivos da pasta muda. Manter o retorno vivo.
pub fn watch(
    dir: &Path,
    on_change: impl Fn(PathBuf) + Send + 'static,
) -> Result<notify::RecommendedWatcher> {
    std::fs::create_dir_all(dir)?;
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        if !(event.kind.is_modify() || event.kind.is_create()) {
            return;
        }
        for path in event.paths {
            if path.extension().is_some_and(|e| e == "toml") {
                on_change(path);
            }
        }
    })?;
    watcher.watch(dir, RecursiveMode::NonRecursive)?;
    Ok(watcher)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_gives_defaults_and_roundtrip_keeps_values() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        let mut config = load(&path).unwrap();
        assert_eq!(config, AppConfig::default());
        config.aparencia.tamanho_fonte = 18;
        save(&path, &config).unwrap();
        assert_eq!(load(&path).unwrap().aparencia.tamanho_fonte, 18);
    }

    #[test]
    fn partial_file_from_the_plan_is_accepted() {
        let config: AppConfig = toml::from_str(
            "[aparencia]\ntema = \"x\"\n[[perfis]]\nid = \"p\"\ncomando = \"pwsh.exe\"\nargs = [\"-NoLogo\"]\n",
        )
        .unwrap();
        assert_eq!(config.aparencia.tema, "x");
        assert_eq!(config.perfis[0].args, ["-NoLogo"]);
        assert_eq!(config.terminal.scrollback, 10_000);
    }

    #[test]
    fn invalid_file_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        std::fs::write(&path, "[aparencia\n").unwrap();
        assert!(load(&path).is_err());
    }
}
