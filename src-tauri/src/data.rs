// SPDX-License-Identifier: GPL-3.0-or-later
//! Histórico de comandos e busca.

use crate::state::{now, text, AppState, Result};
use hydra_core::paths::{app_dir, write_atomic};
use hydra_store::{Filter, Hit, Item, Usage};
use tauri::State;

#[tauri::command]
pub fn history_add(
    state: State<'_, AppState>,
    host: String,
    command: String,
    code: i32,
) -> Result<()> {
    let config = hydra_core::config::load(&hydra_core::config::config_path()).map_err(text)?;
    // Começar com espaço deixa o comando fora do histórico, como no bash.
    if !config.dados.indexar || command.trim().is_empty() || command.starts_with(' ') {
        return Ok(());
    }
    let item = Item {
        source: "historico".into(),
        host,
        reference: code.to_string(),
        title: command.clone(),
        text: command,
        created: now(),
        ..Default::default()
    };
    state.store.add(item).map(|_| ()).map_err(text)
}

#[tauri::command]
pub fn history_list(
    state: State<'_, AppState>,
    source: String,
    query: String,
) -> Result<Vec<Item>> {
    state.store.recent(&source, &query, 500).map_err(text)
}

#[tauri::command]
pub async fn search(
    state: State<'_, AppState>,
    meaning: bool,
    query: String,
    filter: Filter,
) -> Result<Vec<Hit>> {
    let store = state.store.clone();
    let embedder = state.embedder.read().expect("modelo").clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !meaning {
            return store.search_words(&query, &filter, 50);
        }
        let Some(model) = embedder else {
            anyhow::bail!("ligue a busca por significado em Configurações › Dados e busca");
        };
        while store.index_pending(model.as_ref(), 64)? > 0 {}
        store.search_meaning(model.as_ref(), &query, &filter, 50)
    })
    .await
    .map_err(text)?
    .map_err(text)
}

#[tauri::command]
pub fn data_usage(state: State<'_, AppState>) -> Result<(Usage, bool)> {
    let usage = state.store.usage().map_err(text)?;
    Ok((usage, state.embedder.read().expect("modelo").is_some()))
}

#[tauri::command]
pub fn data_clear(state: State<'_, AppState>) -> Result<()> {
    state.store.clear().map_err(text)
}

#[tauri::command]
pub fn data_export(state: State<'_, AppState>, path: String) -> Result<usize> {
    let items = state.store.export().map_err(text)?;
    let json = serde_json::to_vec_pretty(&items).map_err(text)?;
    write_atomic(std::path::Path::new(&path), &json).map_err(text)?;
    Ok(items.len())
}

#[tauri::command]
pub fn data_reindex(state: State<'_, AppState>) -> Result<()> {
    state.store.reset_index().map_err(text)
}

/// Carrega o modelo (baixando na primeira vez). Só é chamado a pedido do usuário.
#[tauri::command]
pub async fn model_enable(state: State<'_, AppState>) -> Result<()> {
    #[cfg(feature = "local-model")]
    {
        let cache = app_dir().join("modelos");
        let model =
            tauri::async_runtime::spawn_blocking(move || hydra_store::LocalModel::load(&cache))
                .await
                .map_err(text)?
                .map_err(text)?;
        *state.embedder.write().expect("modelo") = Some(std::sync::Arc::new(model));
        Ok(())
    }
    #[cfg(not(feature = "local-model"))]
    {
        let _ = (app_dir(), state);
        Err("esta versão foi compilada sem o modelo local".into())
    }
}
