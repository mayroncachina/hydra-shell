// SPDX-License-Identifier: GPL-3.0-or-later
//! Coleções, ambientes e envio de requisições. Os segredos são aplicados aqui,
//! no Rust, e nunca voltam para a interface.

use crate::remote::connect;
use crate::state::{now, text, AppState, Result};
use hydra_core::http::client::{self, HttpError, Response};
use hydra_core::http::env::{self, Environment, Variable};
use hydra_core::http::{codegen, import, Collection, Request};
use hydra_core::paths::{app_dir, write_atomic};
use hydra_store::Item;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::PathBuf;
use tauri::State;

const GLOBALS: &str = "Globais";

/// "" = só neste computador; senão, a pasta do projeto (vai junto no git).
fn root(workspace: &str) -> PathBuf {
    if workspace.is_empty() {
        app_dir().join("requisicoes")
    } else {
        hydra_core::ssh::expand_home(workspace)
            .join(".hydra")
            .join("requisicoes")
    }
}

fn env_dir(workspace: &str) -> PathBuf {
    root(workspace).join("ambientes")
}

fn collection_path(workspace: &str, name: &str) -> Result<PathBuf> {
    if name.trim().is_empty() || name.starts_with('.') || name.contains(['/', '\\', ':', '\0']) {
        return Err("nome de coleção inválido".into());
    }
    Ok(root(workspace).join(format!("{name}.http")))
}

#[tauri::command]
pub fn collections_list(workspace: String) -> Result<Vec<Collection>> {
    let Ok(entries) = std::fs::read_dir(root(&workspace)) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for path in entries.flatten().map(|e| e.path()) {
        if path.extension().is_some_and(|e| e == "http") {
            let content = std::fs::read_to_string(&path).map_err(text)?;
            let name = path.file_stem().unwrap_or_default().to_string_lossy();
            out.push(import::http_file(&content, &name).collection);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// Variáveis vindas de importação ou extração vão para o ambiente "Globais".
fn store_globals(state: &AppState, workspace: &str, new: Vec<Variable>) -> Result<()> {
    if new.is_empty() {
        return Ok(());
    }
    let dir = env_dir(workspace);
    let mut globals = env::list(&dir)
        .map_err(text)?
        .into_iter()
        .find(|e| e.name == GLOBALS)
        .unwrap_or_else(|| Environment {
            name: GLOBALS.into(),
            ..Default::default()
        });
    for var in new {
        match globals.variables.iter_mut().find(|v| v.name == var.name) {
            Some(existing) => *existing = var,
            None => globals.variables.push(var),
        }
    }
    env::save(&dir, &globals, state.vault().as_ref()).map_err(text)
}

/// Tira segredos escritos direto nas requisições, sem sobrescrever variáveis existentes.
fn extract(state: &AppState, workspace: &str, requests: &mut [Request]) -> Result<usize> {
    let existing: Vec<String> = env::list(&env_dir(workspace))
        .map_err(text)?
        .into_iter()
        .flat_map(|e| e.variables)
        .map(|v| v.name)
        .collect();
    let mut found = env::extract_secrets(requests);
    let mut renames = Vec::new();
    for var in &mut found {
        if existing.contains(&var.name) {
            let unique = format!("{}_{}{}", var.name, now(), state.id());
            renames.push((format!("{{{{{}}}}}", var.name), format!("{{{{{unique}}}}}")));
            var.name = unique;
        }
    }
    if !renames.is_empty() {
        let mut json = serde_json::to_string(requests).map_err(text)?;
        for (from, to) in renames {
            json = json.replace(&from, &to);
        }
        let renamed: Vec<Request> = serde_json::from_str(&json).map_err(text)?;
        requests.clone_from_slice(&renamed);
    }
    let count = found.len();
    store_globals(state, workspace, found)?;
    Ok(count)
}

#[tauri::command]
pub fn collection_save(
    state: State<'_, AppState>,
    workspace: String,
    mut collection: Collection,
) -> Result<usize> {
    let path = collection_path(&workspace, &collection.name)?;
    let moved = extract(&state, &workspace, &mut collection.requests)?;
    write_atomic(&path, import::to_http_file(&collection).as_bytes()).map_err(text)?;
    Ok(moved)
}

#[tauri::command]
pub fn collection_delete(workspace: String, name: String) -> Result<()> {
    std::fs::remove_file(collection_path(&workspace, &name)?).map_err(text)
}

#[derive(Serialize)]
pub struct ImportReport {
    name: String,
    requests: usize,
    secrets: usize,
    warnings: Vec<String>,
}

#[tauri::command]
pub fn collection_import(
    state: State<'_, AppState>,
    workspace: String,
    content: String,
    name: String,
) -> Result<ImportReport> {
    let imported = import::auto(&content, &name).map_err(text)?;
    let mut collection = imported.collection;
    let clean: String = collection
        .name
        .chars()
        .map(|c| if "/\\:*?\"<>|".contains(c) { '-' } else { c })
        .collect();
    let base = match clean.trim().trim_start_matches('.') {
        "" => "Importada".to_string(),
        other => other.to_string(),
    };
    collection.name = base.clone();
    let mut n = 1;
    while collection_path(&workspace, &collection.name)?.exists() {
        n += 1;
        collection.name = format!("{base} {n}");
    }
    let variables = imported
        .variables
        .into_iter()
        .map(|p| Variable {
            secret: hydra_store::is_sensitive_path(&p.name),
            name: p.name,
            value: p.value,
            source: "importado".into(),
        })
        .collect();
    store_globals(&state, &workspace, variables)?;
    let secrets = extract(&state, &workspace, &mut collection.requests)?;
    let path = collection_path(&workspace, &collection.name)?;
    write_atomic(&path, import::to_http_file(&collection).as_bytes()).map_err(text)?;
    Ok(ImportReport {
        requests: collection.requests.len(),
        name: collection.name,
        secrets,
        warnings: imported.warnings,
    })
}

#[tauri::command]
pub fn environments_list(workspace: String) -> Result<Vec<Environment>> {
    env::list(&env_dir(&workspace)).map_err(text)
}

#[tauri::command]
pub fn environment_save(
    state: State<'_, AppState>,
    workspace: String,
    environment: Environment,
) -> Result<Vec<Environment>> {
    env::save(&env_dir(&workspace), &environment, state.vault().as_ref()).map_err(text)?;
    environments_list(workspace)
}

#[tauri::command]
pub fn environment_delete(workspace: String, name: String) -> Result<Vec<Environment>> {
    if name.contains(['/', '\\']) || name.starts_with('.') {
        return Err("nome inválido".into());
    }
    let path = env_dir(&workspace).join(format!("{name}.json"));
    std::fs::remove_file(path).map_err(text)?;
    environments_list(workspace)
}

#[tauri::command]
pub fn environment_set_variable(
    state: State<'_, AppState>,
    workspace: String,
    environment: String,
    variable: Variable,
) -> Result<()> {
    let dir = env_dir(&workspace);
    let target = if environment.is_empty() {
        GLOBALS.to_string()
    } else {
        environment
    };
    let mut found = env::list(&dir)
        .map_err(text)?
        .into_iter()
        .find(|e| e.name == target)
        .unwrap_or_else(|| Environment {
            name: target,
            ..Default::default()
        });
    match found.variables.iter_mut().find(|v| v.name == variable.name) {
        Some(existing) => *existing = variable,
        None => found.variables.push(variable),
    }
    env::save(&dir, &found, state.vault().as_ref()).map_err(text)
}

struct Context {
    environment: Option<Environment>,
    values: BTreeMap<String, String>,
    secrets: Vec<String>,
}

fn context(state: &AppState, workspace: &str, environment: &str) -> Result<Context> {
    let dir = env_dir(workspace);
    let all = env::list(&dir).map_err(text)?;
    let globals = all.iter().find(|e| e.name == GLOBALS);
    let selected = if environment.is_empty() {
        None
    } else {
        let found = all.iter().find(|e| e.name == environment);
        Some(found.ok_or_else(|| format!("ambiente \"{environment}\" não encontrado"))?)
    };
    let values = env::values(&dir, globals, selected, state.vault().as_ref()).map_err(text)?;
    let secrets = [globals, selected]
        .into_iter()
        .flatten()
        .flat_map(|e| &e.variables)
        .filter(|v| v.secret)
        .map(|v| v.name.clone())
        .collect();
    Ok(Context {
        environment: selected.cloned(),
        values,
        secrets,
    })
}

/// Para mostrar na tela: segredos ficam como `{{nome}}`.
fn public_values(mut context: Context) -> (BTreeMap<String, String>, Vec<String>) {
    for name in &context.secrets {
        context.values.remove(name);
    }
    (context.values, context.secrets)
}

#[derive(Serialize)]
pub struct Preview {
    url: String,
    missing: Vec<String>,
}

#[tauri::command]
pub fn http_preview(
    state: State<'_, AppState>,
    workspace: String,
    environment: String,
    request: Request,
) -> Result<Preview> {
    let (values, secrets) = public_values(context(&state, &workspace, &environment)?);
    let (resolved, mut missing) = env::resolve(&request, &values);
    missing.retain(|m| !secrets.contains(m));
    Ok(Preview {
        url: codegen::full_url(&resolved),
        missing,
    })
}

#[tauri::command]
pub fn http_codegen(
    state: State<'_, AppState>,
    workspace: String,
    environment: String,
    request: Request,
    language: String,
    resolve: bool,
) -> Result<String> {
    let request = if resolve {
        let (values, _) = public_values(context(&state, &workspace, &environment)?);
        env::resolve(&request, &values).0
    } else {
        request
    };
    codegen::generate(&request, &language).ok_or_else(|| "linguagem desconhecida".into())
}

#[tauri::command]
pub fn curl_parse(command: String) -> Result<Request> {
    import::curl(&command).map_err(text)
}

/// Lê um arquivo escolhido pelo usuário para importar (coleção ou tema).
#[tauri::command]
pub fn read_import(path: String) -> Result<String> {
    let size = std::fs::metadata(&path).map_err(text)?.len();
    if size > 20 * 1024 * 1024 {
        return Err("arquivo grande demais para importar".into());
    }
    std::fs::read_to_string(&path).map_err(text)
}

#[tauri::command]
pub fn http_cancel(state: State<'_, AppState>, id: u32) {
    if let Some(cancel) = state.http_pending.lock().expect("envios").remove(&id) {
        let _ = cancel.send(());
    }
}

#[tauri::command]
pub async fn http_send(
    state: State<'_, AppState>,
    workspace: String,
    environment: String,
    request: Request,
    route: String,
    confirmation: Option<String>,
    id: u32,
) -> std::result::Result<Response, HttpError> {
    let ctx = context(&state, &workspace, &environment).map_err(HttpError::Other)?;
    client::guard(
        &request.method,
        ctx.environment.as_ref(),
        confirmation.as_deref(),
    )?;
    let (resolved, missing) = env::resolve(&request, &ctx.values);
    if !missing.is_empty() {
        return Err(HttpError::MissingVariables(missing));
    }
    let config = hydra_core::config::load(&hydra_core::config::config_path())
        .map_err(|e| HttpError::Other(text(e)))?;
    let via = if route.is_empty() {
        None
    } else {
        let session = connect(&state, &route, None)
            .await
            .map_err(|e| HttpError::Other(format!("SSH: {e}")))?;
        Some(session)
    };
    let (cancel, cancelled) = tokio::sync::oneshot::channel::<()>();
    state
        .http_pending
        .lock()
        .expect("envios")
        .insert(id, cancel);
    // Largar o futuro fecha a conexão.
    let sent = tokio::select! {
        sent = client::send(&resolved, &config.requisicoes, via) => sent,
        _ = cancelled => Err(HttpError::Other("envio cancelado".into())),
    };
    state.http_pending.lock().expect("envios").remove(&id);
    let response = sent?;
    if config.dados.indexar {
        // Guarda a requisição como foi escrita (com {{variáveis}}), não os valores.
        let title = format!("{} {} → {}", request.method, request.url, response.status);
        let entry = serde_json::json!({
            "ambiente": environment, "status": response.status, "ms": response.timing.total_ms,
        });
        let _ = state.store.add(Item {
            source: "requisicao".into(),
            host: environment.clone(),
            title: title.clone(),
            reference: entry.to_string(),
            text: serde_json::to_string(&request).unwrap_or_default(),
            created: now(),
            ..Default::default()
        });
        let _ = state.store.add(Item {
            source: "resposta".into(),
            host: environment,
            title,
            reference: request.name.clone(),
            text: response.body.chars().take(200_000).collect(),
            created: now(),
            ..Default::default()
        });
        let _ = state
            .store
            .trim("requisicao", config.requisicoes.tamanho_historico);
        let _ = state
            .store
            .trim("resposta", config.requisicoes.tamanho_historico);
    }
    Ok(response)
}
