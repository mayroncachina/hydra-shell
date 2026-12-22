// SPDX-License-Identifier: GPL-3.0-or-later
//! Requisições HTTP: coleções (`.http`), ambientes com variáveis e o envio.
//!
//! Arquivos, na pasta de configuração:
//! - `requisicoes/<coleção>.http`: as requisições, no formato `.http` (vai bem no git);
//! - `requisicoes/ambientes/<nome>.json`: variáveis de cada ambiente. Os valores marcados
//!   como segredo não ficam no arquivo: vão para o cofre do sistema.
//!
//! As variáveis `{{nome}}` são trocadas aqui no núcleo, na hora de enviar, para que os
//! segredos não passem pela interface. Sobram para a interface só os nomes.

use crate::config::config_dir;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

const KEYRING_SERVICE: &str = "Hydra Shell";
/// Ambiente com as variáveis que valem em todos.
pub const GLOBALS: &str = "_globais";
/// Limites para o que vem do config.toml.
const MAX_TIMEOUT_S: u32 = 3600;
const MAX_BODY_MB: u32 = 500;
/// Redirecionamentos seguidos, no máximo.
const MAX_REDIRECTS: usize = 10;

static VAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{\{\s*([^{}\s]+)\s*\}\}").unwrap());

pub(crate) fn dir() -> PathBuf {
    config_dir().join("requisicoes")
}

pub(crate) fn env_dir() -> PathBuf {
    dir().join("ambientes")
}

/// Nome de arquivo seguro: letras, números, espaço, `_ . -`, sem começar com ponto.
pub(crate) fn valid_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 100
        && !name.starts_with('.')
        && !name.ends_with(' ')
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.'));
    if ok {
        Ok(())
    } else {
        Err(format!("nome inválido: {name}"))
    }
}

pub(crate) fn write_atomic(path: &std::path::Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, content).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

// ── Coleções ───────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct Collection {
    pub name: String,
    pub content: String,
}

/// As coleções `.http` de uma pasta, com o prefixo (`@projeto/`) no nome.
fn read_collections(folder: &std::path::Path, prefix: &str, out: &mut Vec<Collection>) {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("http") {
            continue;
        }
        let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if valid_name(name).is_err() {
            continue;
        }
        if let Ok(content) = std::fs::read_to_string(&path) {
            out.push(Collection {
                name: format!("{prefix}{name}"),
                content,
            });
        }
    }
}

#[tauri::command]
pub fn req_list_collections() -> Result<Vec<Collection>, String> {
    let mut out = Vec::new();
    match std::fs::metadata(dir()) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
        _ => read_collections(&dir(), "", &mut out),
    }
    for p in projects() {
        read_collections(&project_dir(&p.path), &format!("@{}/", p.name), &mut out);
    }
    out.sort_by_key(|c| c.name.to_lowercase());
    Ok(out)
}

/// Arquivo de uma coleção: `nome` fica neste computador; `@projeto/nome`, na pasta
/// `.hydra/requisicoes/` do projeto (vai no git).
fn collection_path(name: &str) -> Result<PathBuf, String> {
    collection_path_in(&projects(), name)
}

fn collection_path_in(projects: &[Project], name: &str) -> Result<PathBuf, String> {
    match name.strip_prefix('@') {
        Some(rest) => {
            let (project, col) = rest
                .split_once('/')
                .ok_or_else(|| format!("nome inválido: {name}"))?;
            valid_name(col)?;
            let p = projects
                .iter()
                .find(|p| p.name == project)
                .ok_or_else(|| format!("A pasta do projeto {project} não está mais na lista."))?;
            Ok(project_dir(&p.path).join(format!("{col}.http")))
        }
        None => {
            valid_name(name)?;
            Ok(dir().join(format!("{name}.http")))
        }
    }
}

#[tauri::command]
pub fn req_save_collection(
    name: String,
    content: String,
    previous: Option<String>,
) -> Result<(), String> {
    write_atomic(&collection_path(&name)?, &content)?;
    if let Some(old) = previous.filter(|p| *p != name) {
        let _ = std::fs::remove_file(collection_path(&old)?);
    }
    Ok(())
}

#[tauri::command]
pub fn req_delete_collection(name: String) -> Result<(), String> {
    std::fs::remove_file(collection_path(&name)?).map_err(|e| e.to_string())
}

// ── Pastas de projeto ──────────────────────────────────────────────────────
//
// Uma pasta de projeto guarda coleções em `<pasta>/.hydra/requisicoes/`, para irem no git.
// A lista fica em `requisicoes/projetos.json` (só nome e caminho).

const PROJECTS: &str = "projetos.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Project {
    pub name: String,
    pub path: String,
}

fn project_dir(path: &str) -> PathBuf {
    PathBuf::from(path).join(".hydra").join("requisicoes")
}

fn projects() -> Vec<Project> {
    std::fs::read_to_string(dir().join(PROJECTS))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn save_projects(list: &[Project]) -> Result<(), String> {
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    write_atomic(&dir().join(PROJECTS), &text)
}

/// Nome curto de uma pasta (o último pedaço), só com o que vale num nome de coleção.
fn project_name(path: &std::path::Path, taken: &[Project]) -> String {
    let base: String = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("projeto")
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
        .collect();
    let base = base.trim_start_matches('.');
    let base = if base.is_empty() { "projeto" } else { base };
    let mut name = base.chars().take(40).collect::<String>();
    let mut n = 2;
    while taken.iter().any(|p| p.name == name) {
        name = format!("{base}-{n}");
        n += 1;
    }
    name
}

#[tauri::command]
pub fn req_projects() -> Vec<Project> {
    projects()
}

#[tauri::command]
pub fn req_add_project(path: String) -> Result<Project, String> {
    let folder = PathBuf::from(path.trim());
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(format!("{} não é uma pasta.", folder.display()));
    }
    let mut list = projects();
    let shown = folder.to_string_lossy().into_owned();
    if let Some(p) = list.iter().find(|p| p.path == shown) {
        return Ok(p.clone());
    }
    if list.len() >= 30 {
        return Err("No máximo 30 pastas de projeto.".into());
    }
    let project = Project {
        name: project_name(&folder, &list),
        path: shown,
    };
    list.push(project.clone());
    save_projects(&list)?;
    Ok(project)
}

/// Tira a pasta da lista; os arquivos do projeto ficam onde estão.
#[tauri::command]
pub fn req_remove_project(name: String) -> Result<(), String> {
    let mut list = projects();
    list.retain(|p| p.name != name);
    save_projects(&list)
}

// ── Rascunho ───────────────────────────────────────────────────────────────
//
// O que não foi salvo nas coleções fica guardado aqui, cifrado com a chave do histórico,
// para não se perder se o app fechar. Um arquivo só, trocado a cada mudança.

const DRAFT: &str = ".rascunho.dat";

#[tauri::command]
pub fn req_save_draft(content: Option<String>) -> Result<(), String> {
    let path = dir().join(DRAFT);
    let Some(content) = content else {
        let _ = std::fs::remove_file(&path);
        return Ok(());
    };
    let data = crate::history::seal(&crate::history::key()?, content.as_bytes())?;
    std::fs::create_dir_all(dir()).map_err(|e| e.to_string())?;
    let tmp = dir().join(format!("{DRAFT}.tmp"));
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn req_load_draft() -> Result<Option<String>, String> {
    let Ok(data) = std::fs::read(dir().join(DRAFT)) else {
        return Ok(None);
    };
    let plain = crate::history::open(&crate::history::key()?, &data)?;
    String::from_utf8(plain)
        .map(Some)
        .map_err(|e| e.to_string())
}

// ── Ambientes ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Variable {
    pub name: String,
    /// Sem valor quando é segredo (o valor fica no cofre).
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub secret: bool,
    /// Manual, importado, resposta…
    #[serde(default)]
    pub origin: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    pub name: String,
    #[serde(default)]
    pub color: String,
    /// Produção: métodos que alteram dados pedem confirmação.
    #[serde(default)]
    pub protected: bool,
    /// Só GET, HEAD e OPTIONS.
    #[serde(default)]
    pub read_only: bool,
    #[serde(default)]
    pub variables: Vec<Variable>,
}

pub(crate) fn secret_entry(env: &str, var: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("req:{env}:{var}")).map_err(|e| e.to_string())
}

pub(crate) fn load_environment(name: &str) -> Result<Option<Environment>, String> {
    valid_name(name)?;
    let path = env_dir().join(format!("{name}.json"));
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text)
            .map(Some)
            .map_err(|e| format!("{}: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn req_list_environments() -> Result<Vec<Environment>, String> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(env_dir()) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if let Ok(Some(mut env)) = load_environment(name) {
                env.name = name.to_string();
                for v in &mut env.variables {
                    if v.secret {
                        v.value = None;
                    }
                }
                out.push(env);
            }
        }
    }
    out.sort_by_key(|e| (e.name != GLOBALS, e.name.to_lowercase()));
    Ok(out)
}

/// Um segredo digitado na interface (vai direto para o cofre).
#[derive(Debug, Deserialize)]
pub struct SecretValue {
    pub name: String,
    pub value: String,
}

#[tauri::command]
pub fn req_save_environment(
    environment: Environment,
    secrets: Vec<SecretValue>,
    previous: Option<String>,
) -> Result<(), String> {
    valid_name(&environment.name)?;
    let mut env = environment;
    for s in &secrets {
        secret_entry(&env.name, &s.name)?
            .set_password(&s.value)
            .map_err(|e| e.to_string())?;
    }
    // Renomeado: os segredos mudam de chave no cofre.
    if let Some(old) = previous.as_deref().filter(|p| *p != env.name) {
        valid_name(old)?;
        for v in env.variables.iter().filter(|v| v.secret) {
            if secrets.iter().any(|s| s.name == v.name) {
                continue;
            }
            if let Ok(value) =
                secret_entry(old, &v.name).and_then(|e| e.get_password().map_err(|e| e.to_string()))
            {
                secret_entry(&env.name, &v.name)?
                    .set_password(&value)
                    .map_err(|e| e.to_string())?;
            }
        }
        req_delete_environment(old.to_string())?;
    }
    // Segredo que deixou de existir sai do cofre.
    if let Ok(Some(before)) = load_environment(&env.name) {
        for v in before.variables.iter().filter(|v| v.secret) {
            if !env.variables.iter().any(|n| n.secret && n.name == v.name)
                && let Ok(entry) = secret_entry(&env.name, &v.name)
            {
                let _ = entry.delete_credential();
            }
        }
    }
    for v in &mut env.variables {
        if v.secret {
            v.value = None;
        }
    }
    let text = serde_json::to_string_pretty(&env).map_err(|e| e.to_string())?;
    write_atomic(&env_dir().join(format!("{}.json", env.name)), &text)
}

#[tauri::command]
pub fn req_delete_environment(name: String) -> Result<(), String> {
    if let Some(env) = load_environment(&name)? {
        for v in env.variables.iter().filter(|v| v.secret) {
            if let Ok(entry) = secret_entry(&name, &v.name) {
                let _ = entry.delete_credential();
            }
        }
    }
    match std::fs::remove_file(env_dir().join(format!("{name}.json"))) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// Mostra um segredo, a pedido (botão "Mostrar").
#[tauri::command]
pub fn req_reveal_secret(environment: String, name: String) -> Result<String, String> {
    valid_name(&environment)?;
    secret_entry(&environment, &name)?
        .get_password()
        .map_err(|_| "segredo não encontrado no cofre".to_string())
}

// ── Variáveis ──────────────────────────────────────────────────────────────

/// Valores para trocar `{{nome}}`: globais, depois o ambiente (que vence).
fn variables_for(
    environment: Option<&str>,
) -> Result<(HashMap<String, String>, Option<Environment>), String> {
    let mut values = HashMap::new();
    let mut chosen = None;
    let names: Vec<&str> = std::iter::once(GLOBALS).chain(environment).collect();
    for name in names {
        let Some(env) = load_environment(name)? else {
            continue;
        };
        for v in &env.variables {
            let value = if v.secret {
                secret_entry(name, &v.name)
                    .ok()
                    .and_then(|e| e.get_password().ok())
            } else {
                v.value.clone()
            };
            if let Some(value) = value {
                values.insert(v.name.clone(), value);
            }
        }
        if name != GLOBALS {
            chosen = Some(env);
        }
    }
    Ok((values, chosen))
}

fn uuid_v4() -> String {
    let mut b = [0u8; 16];
    let _ = getrandom::fill(&mut b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &h[0..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

/// Troca as variáveis do texto; as que não têm valor vão para `missing`.
pub fn resolve(text: &str, values: &HashMap<String, String>, missing: &mut Vec<String>) -> String {
    VAR.replace_all(text, |c: &regex::Captures| {
        let name = &c[1];
        let auto = match name {
            "$uuid" => Some(uuid_v4()),
            "$timestamp" => std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .map(|d| d.as_secs().to_string()),
            "$randomInt" => {
                let mut b = [0u8; 2];
                let _ = getrandom::fill(&mut b);
                Some((u16::from_le_bytes(b) % 1000).to_string())
            }
            _ => name
                .strip_prefix("$env.")
                .and_then(|n| std::env::var(n).ok()),
        };
        match auto.or_else(|| values.get(name).cloned()) {
            Some(v) => v,
            None => {
                if !missing.iter().any(|m| m == name) {
                    missing.push(name.to_string());
                }
                c[0].to_string()
            }
        }
    })
    .into_owned()
}

// ── Envio ──────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KeyValue {
    pub name: String,
    pub value: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// Multipart: o valor é o caminho de um arquivo a enviar.
    #[serde(default)]
    pub file: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Body {
    #[default]
    None,
    Json {
        text: String,
    },
    Text {
        text: String,
    },
    Form {
        fields: Vec<KeyValue>,
    },
    /// multipart/form-data: campos de texto e arquivos (o valor é o caminho).
    Multipart {
        fields: Vec<KeyValue>,
    },
}

/// Maior arquivo que vai num multipart (o corpo todo fica na memória).
const MAX_UPLOAD: u64 = 50 * 1024 * 1024;

fn mime_for(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "json" => "application/json",
        "txt" | "log" | "md" => "text/plain",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "xml" => "application/xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// Aspas e quebras de linha não podem ir no nome do campo nem do arquivo.
fn header_safe(text: &str) -> String {
    text.chars()
        .map(|c| {
            if c == '"' || c == '\r' || c == '\n' {
                '_'
            } else {
                c
            }
        })
        .collect()
}

/// Monta o corpo multipart/form-data. `fields` já vem com as variáveis trocadas.
fn multipart_body(boundary: &str, fields: &[(String, String, bool)]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    for (name, value, file) in fields {
        out.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        let name = header_safe(name);
        if *file {
            let path = std::path::Path::new(value.trim());
            let meta = std::fs::metadata(path)
                .map_err(|e| format!("arquivo do campo \"{name}\" ({}): {e}", path.display()))?;
            if meta.len() > MAX_UPLOAD {
                return Err(format!(
                    "o arquivo do campo \"{name}\" passa de {} MB",
                    MAX_UPLOAD / 1024 / 1024
                ));
            }
            let file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "arquivo".into());
            let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
            out.extend_from_slice(
                format!(
                    "Content-Disposition: form-data; name=\"{name}\"; filename=\"{}\"\r\nContent-Type: {}\r\n\r\n",
                    header_safe(&file_name),
                    mime_for(&file_name)
                )
                .as_bytes(),
            );
            out.extend_from_slice(&bytes);
        } else {
            out.extend_from_slice(
                format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
            );
            out.extend_from_slice(value.as_bytes());
        }
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    Ok(out)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(
    rename_all = "camelCase",
    tag = "kind",
    rename_all_fields = "camelCase"
)]
pub enum Auth {
    #[default]
    None,
    Bearer {
        token: String,
    },
    Basic {
        user: String,
        password: String,
    },
    ApiKey {
        name: String,
        value: String,
        #[serde(default)]
        in_query: bool,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<KeyValue>,
    #[serde(default)]
    pub body: Body,
    #[serde(default)]
    pub auth: Auth,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    /// Corpo em bytes (antes de cortar).
    pub size: usize,
    pub truncated: bool,
    pub time_ms: u64,
    pub url: String,
    pub timing: Timing,
    /// Versão do HTTP usada (HTTP/1.1, HTTP/2).
    pub version: String,
    /// Imagem até [`MAX_IMAGE`], em base64, para a prévia.
    pub image: Option<String>,
    /// Corpo cru, guardado para "Salvar em arquivo" (não vai para a tela).
    #[serde(skip)]
    pub raw: Vec<u8>,
    /// Variáveis atualizadas por regras "atualizar sempre que esta requisição rodar".
    pub captured: Vec<String>,
    /// HTTPS sem verificar o certificado (desligado ou host liberado): aviso na tela.
    pub insecure: bool,
}

/// Onde o tempo foi gasto. A conexão junta TCP e TLS (o reqwest faz os dois juntos).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timing {
    /// Resolução do nome; `None` quando o endereço já é um IP.
    pub dns_ms: Option<u64>,
    /// TCP + TLS; somado quando há redirecionamentos.
    pub connect_ms: Option<u64>,
    /// Envio e espera até chegar o cabeçalho da resposta.
    pub wait_ms: u64,
    /// Leitura do corpo.
    pub download_ms: u64,
}

const MAX_IMAGE: usize = 5 * 1024 * 1024;

/// Camada no conector do reqwest que mede quanto cada conexão (TCP + TLS) levou.
/// Uma fase do envio, para a tela de "Enviando".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// "inicio", "dns", "conexao", "resposta" ou "baixando".
    pub phase: &'static str,
    /// Duração da fase (ou, em "inicio", o tempo limite).
    pub ms: u64,
    /// Bytes recebidos até agora ("baixando").
    pub bytes: u64,
}

type OnProgress = std::sync::Arc<dyn Fn(Progress) + Send + Sync>;

fn step(on: &Option<OnProgress>, phase: &'static str, ms: u64, bytes: u64) {
    if let Some(f) = on {
        f(Progress { phase, ms, bytes });
    }
}

#[derive(Clone)]
struct ConnectTimer(std::sync::Arc<Mutex<Duration>>, Option<OnProgress>);

#[derive(Clone)]
struct TimedConnect<S> {
    inner: S,
    total: std::sync::Arc<Mutex<Duration>>,
    on: Option<OnProgress>,
}

impl<S> tower_layer::Layer<S> for ConnectTimer {
    type Service = TimedConnect<S>;
    fn layer(&self, inner: S) -> Self::Service {
        TimedConnect {
            inner,
            total: self.0.clone(),
            on: self.1.clone(),
        }
    }
}

impl<S, R> tower_service::Service<R> for TimedConnect<S>
where
    S: tower_service::Service<R>,
    S::Future: Send + 'static,
{
    type Response = S::Response;
    type Error = S::Error;
    type Future =
        std::pin::Pin<Box<dyn std::future::Future<Output = Result<S::Response, S::Error>> + Send>>;

    fn poll_ready(
        &mut self,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Result<(), Self::Error>> {
        self.inner.poll_ready(cx)
    }

    fn call(&mut self, req: R) -> Self::Future {
        let start = Instant::now();
        let total = self.total.clone();
        let on = self.on.clone();
        let fut = self.inner.call(req);
        Box::pin(async move {
            let out = fut.await;
            let took = start.elapsed();
            *total.lock().unwrap() += took;
            step(&on, "conexao", took.as_millis() as u64, 0);
            out
        })
    }
}

/// Últimos corpos recebidos, por requisição, para salvar em arquivo.
/// (id da requisição, corpo cru)
type Bodies = Vec<(String, Vec<u8>)>;
static LAST_BODIES: LazyLock<Mutex<Bodies>> = LazyLock::new(|| Mutex::new(Vec::new()));
const KEEP_BODIES: usize = 8;

fn keep_body(id: &str, raw: Vec<u8>) {
    let mut list = LAST_BODIES.lock().unwrap();
    list.retain(|(k, _)| k != id);
    list.push((id.to_string(), raw));
    if list.len() > KEEP_BODIES {
        list.remove(0);
    }
}

/// Corpo cru da última resposta de `id`, se ainda está na memória.
pub(crate) fn last_body(id: &str) -> Option<Vec<u8>> {
    LAST_BODIES
        .lock()
        .unwrap()
        .iter()
        .find(|(k, _)| k == id)
        .map(|(_, raw)| raw.clone())
}

/// Grava o corpo da última resposta de `id` no arquivo que a pessoa escolheu.
#[tauri::command]
pub fn http_save_body(id: String, path: String) -> Result<usize, String> {
    let list = LAST_BODIES.lock().unwrap();
    let (_, raw) = list
        .iter()
        .find(|(k, _)| *k == id)
        .ok_or("Essa resposta não está mais na memória: envie de novo.")?;
    std::fs::write(&path, raw).map_err(|e| format!("Não deu para gravar o arquivo: {e}"))?;
    Ok(raw.len())
}

#[derive(Default)]
pub struct HttpState(Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>);

const SAFE_METHODS: [&str; 3] = ["GET", "HEAD", "OPTIONS"];

/// Instala o `ring` como criptografia do rustls (uma vez por processo).
/// O `ring` não tem troca de chaves pós-quântica (daí o aviso de obsoleto), mas evita o
/// `aws-lc-rs`, que pede NASM para compilar no Windows; o SSH já usa `ring`.
#[allow(deprecated)]
pub(crate) fn crypto() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

fn explain(err: &reqwest::Error) -> String {
    let text = format!("{err:?}").to_lowercase();
    if err.is_timeout() {
        "Tempo esgotado: o servidor não respondeu a tempo.".into()
    } else if text.contains("dns") || text.contains("resolve") || text.contains("no such host") {
        "Endereço não encontrado: confira o nome do servidor.".into()
    } else if text.contains("certificaterequired") || text.contains("certificate required") {
        "O servidor pede um certificado de cliente (mTLS): adicione um para este host em Configurações › Requisições HTTP.".into()
    } else if text.contains("alertreceived")
        && [
            "badcertificate",
            "unknownca",
            "certificateunknown",
            "accessdenied",
        ]
        .iter()
        .any(|a| text.contains(a))
    {
        "O servidor recusou o certificado de cliente: confira se é o certificado certo para este host.".into()
    } else if text.contains("certificate") || text.contains("invalidcertificate") {
        let why = if text.contains("expired") {
            " (vencido)"
        } else if text.contains("notvalidforname") || text.contains("not valid for") {
            " (emitido para outro nome)"
        } else if text.contains("unknownissuer")
            || text.contains("self-signed")
            || text.contains("self signed")
        {
            " (emitido por quem o sistema não conhece; certificado próprio?)"
        } else {
            ""
        };
        format!("Certificado não confiável para este endereço{why}.")
    } else if text.contains("refused") || text.contains("10061") {
        "Conexão recusada: nada respondendo nesse endereço e porta.".into()
    } else if err.is_builder() {
        format!("Requisição inválida: {err}")
    } else {
        // A causa de verdade costuma estar no fim da corrente de erros.
        let mut cause = String::new();
        let mut source = std::error::Error::source(err);
        while let Some(s) = source {
            cause = s.to_string();
            source = s.source();
        }
        if cause.is_empty() {
            format!("Falha ao enviar: {err}")
        } else {
            format!("Falha ao enviar: {cause}")
        }
    }
}

/// Erro do envio, com o tipo para a tela explicar e oferecer o próximo passo.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HttpError {
    /// "tempo", "dns", "certificado", "recusada", "variavel", "cancelado" ou "outro".
    pub kind: &'static str,
    pub message: String,
    /// Variáveis sem valor ("variavel").
    pub missing: Vec<String>,
    /// Tempo limite usado, em segundos ("tempo").
    pub timeout_s: u32,
}

impl HttpError {
    /// O tipo sai da mensagem, que é escrita aqui mesmo (em `explain` e no envio).
    fn from_message(message: String, timeout_s: u32) -> Self {
        let kind = if message == "Cancelado." {
            "cancelado"
        } else if message.starts_with("Tempo esgotado") {
            "tempo"
        } else if message.starts_with("Endereço não encontrado") {
            "dns"
        } else if message.starts_with("Certificado não confiável") {
            "certificado"
        } else if message.starts_with("Conexão recusada") {
            "recusada"
        } else if message.starts_with("Variável sem valor") {
            "variavel"
        } else {
            "outro"
        };
        let missing = if kind == "variavel" {
            message
                .trim_start_matches("Variável sem valor: ")
                .split(". ")
                .next()
                .unwrap_or("")
                .split(", ")
                .map(String::from)
                .filter(|s| !s.is_empty())
                .collect()
        } else {
            Vec::new()
        };
        Self {
            kind,
            message,
            missing,
            timeout_s,
        }
    }
}

/// De onde veio a requisição: para a busca e o histórico.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SendInfo {
    /// Nome da requisição.
    pub label: String,
    pub collection: String,
    pub request_id: String,
    /// Pasta e nome da requisição (`Autenticação/Entrar`): o id muda a cada vez que o
    /// app abre, isto não. Liga a requisição às regras de captura.
    pub key: String,
    /// Tempo limite só para este envio ("Esperar até 2 min").
    pub timeout_s: Option<u32>,
    /// Enviar pela conexão SSH desta aba (id da sessão), em vez de direto.
    pub via: Option<String>,
}

/// Envia a requisição. `id` serve para cancelar com [`http_cancel`].
#[tauri::command]
pub async fn http_send(
    state: tauri::State<'_, HttpState>,
    search: tauri::State<'_, crate::search::SearchState>,
    app: tauri::AppHandle,
    id: String,
    request: HttpRequest,
    environment: Option<String>,
    info: Option<SendInfo>,
) -> Result<HttpResponse, HttpError> {
    let SendInfo {
        label,
        collection,
        request_id,
        key,
        timeout_s,
        via,
    } = info.unwrap_or_default();
    let via = match via.filter(|v| !v.is_empty()) {
        Some(session) => Some(
            crate::docker::ssh_sender(&app.state::<crate::pty::Sessions>(), &session)
                .map_err(|e| HttpError::from_message(e, 0))?,
        ),
        None => None,
    };
    let (method, url) = (
        request.method.trim().to_uppercase(),
        request.url.trim().to_string(),
    );
    let env = environment.clone().filter(|e| !e.is_empty());
    let production = env
        .as_deref()
        .and_then(|n| load_environment(n).ok().flatten())
        .is_some_and(|e| e.protected);
    let sent = request.clone();
    let cfg = app
        .state::<crate::config::SettingsState>()
        .0
        .lock()
        .unwrap()
        .config
        .http
        .clone();
    let mut cfg = cfg;
    if let Some(t) = timeout_s {
        cfg.timeout = t;
    }
    let keep = cfg.history_per_collection as usize;
    let event = format!("http://progress/{id}");
    let on: OnProgress = std::sync::Arc::new(move |p| {
        let _ = app.emit(&event, p);
    });
    let result = perform(
        &state.0,
        id.clone(),
        request,
        environment,
        &cfg,
        Some(on),
        via,
    )
    .await;
    let mut entry = crate::http_history::HistoryEntry {
        id: id.clone(),
        at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0),
        collection,
        request_id,
        name: label.clone(),
        method: method.clone(),
        url: url.clone(),
        final_url: url.clone(),
        environment: env.clone(),
        production,
        status: None,
        status_text: String::new(),
        error: None,
        time_ms: 0,
        size: 0,
        headers: Vec::new(),
        body: String::new(),
        body_cut: false,
        request: sent,
    };
    let mut response = match result {
        Ok(r) => r,
        Err(e) => {
            // Cancelar não é erro do servidor: não entra no histórico.
            if e != "Cancelado." {
                entry.error = Some(e.clone());
                crate::http_history::record(entry, keep);
            }
            return Err(HttpError::from_message(
                e,
                cfg.timeout.clamp(1, MAX_TIMEOUT_S),
            ));
        }
    };
    if response.status < 400 && !key.is_empty() {
        response.captured =
            crate::http_capture::apply(&entry.collection, &key, env.as_deref(), &response.raw);
    }
    keep_body(&id, std::mem::take(&mut response.raw));
    let (body, body_cut) = crate::http_history::cut_body(&response.body);
    entry.final_url = response.url.clone();
    entry.status = Some(response.status);
    entry.status_text = response.status_text.clone();
    entry.time_ms = response.time_ms;
    entry.size = response.size;
    entry.headers = response.headers.clone();
    entry.body = body;
    entry.body_cut = body_cut || response.truncated;
    let collection = entry.collection.clone();
    crate::http_history::record(entry, keep);
    if !cfg.index_responses {
        return Ok(response);
    }
    crate::search::record_http(
        &search,
        (&collection, &key),
        &label,
        &method,
        &url,
        env.as_deref(),
        response.status,
        response.time_ms,
        &response.body,
    );
    Ok(response)
}

/// O host está na lista (`localhost`, `*.interno`)?
pub(crate) fn host_matches(host: &str, patterns: &[String]) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    patterns.iter().any(|p| {
        let p = p.trim().to_ascii_lowercase();
        match p.strip_prefix("*.") {
            Some(suffix) => host.ends_with(&format!(".{suffix}")),
            None => !p.is_empty() && host == p,
        }
    })
}

// ── Certificado de cliente (mTLS) ──────────────────────────────────────────

const MAX_PEM: u64 = 1024 * 1024;

fn read_pem(path: &str, what: &str) -> Result<String, String> {
    let p = std::path::Path::new(path);
    let size = std::fs::metadata(p)
        .map_err(|e| format!("{what} ({path}): {e}"))?
        .len();
    if size > MAX_PEM {
        return Err(format!("{what} ({path}) grande demais para um PEM."));
    }
    let bytes = std::fs::read(p).map_err(|e| format!("{what} ({path}): {e}"))?;
    String::from_utf8(bytes).map_err(|_| {
        format!(
            "{what} ({path}) não está em PEM (texto). Arquivos .p12/.pfx precisam ser convertidos."
        )
    })
}

/// Lê certificado e chave (PEM) e monta a identidade. A chave não sai deste processo.
pub(crate) fn load_identity(cert_path: &str, key_path: &str) -> Result<reqwest::Identity, String> {
    let cert = read_pem(cert_path, "Certificado")?;
    if !cert.contains("-----BEGIN CERTIFICATE-----") {
        return Err(format!(
            "{cert_path} não tem um certificado PEM (-----BEGIN CERTIFICATE-----)."
        ));
    }
    let key = if key_path.trim().is_empty() {
        cert.clone()
    } else {
        read_pem(key_path, "Chave")?
    };
    if key.contains("ENCRYPTED") {
        return Err(
            "A chave está protegida por senha, e isso ainda não é aceito. Use uma chave PEM sem senha guardada num lugar só seu."
                .into(),
        );
    }
    if !key.contains("PRIVATE KEY-----") {
        return Err("Falta a chave privada: escolha o arquivo da chave (PEM).".into());
    }
    let mut pem = cert;
    if !key_path.trim().is_empty() {
        pem.push('\n');
        pem.push_str(&key);
    }
    crypto();
    reqwest::Identity::from_pem(pem.as_bytes())
        .map_err(|e| format!("Certificado ou chave inválidos: {e}"))
}

/// O certificado de cliente para este host, se houver um configurado.
fn client_cert_for<'a>(
    cfg: &'a crate::config::HttpConfig,
    host: &str,
) -> Option<&'a crate::config::ClientCert> {
    cfg.client_certs
        .iter()
        .find(|c| host_matches(host, &c.hosts))
}

/// Confere certificado e chave pela tela de Configurações (sem enviar nada).
#[tauri::command]
pub fn http_check_client_cert(cert: String, key: String) -> Result<(), String> {
    load_identity(&cert, &key).map(|_| ())
}

/// Cookies recebidos, um pote por ambiente ("" = sem ambiente), enquanto o app está aberto.
static JARS: LazyLock<Mutex<HashMap<String, std::sync::Arc<reqwest::cookie::Jar>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn jar_for(environment: Option<&str>) -> std::sync::Arc<reqwest::cookie::Jar> {
    JARS.lock()
        .unwrap()
        .entry(environment.unwrap_or_default().to_string())
        .or_default()
        .clone()
}

/// Esquece os cookies guardados (de um ambiente ou de todos).
#[tauri::command]
pub fn http_clear_cookies(environment: Option<String>) {
    let mut jars = JARS.lock().unwrap();
    match environment {
        Some(e) => {
            jars.remove(&e);
        }
        None => jars.clear(),
    }
}

/// Cliente HTTP conforme a seção `[http]` do config.toml.
/// Ponte local pela conexão SSH de uma aba: um SOCKS5 em 127.0.0.1 em que cada conexão vira
/// um canal `direct-tcpip`. O nome vai inteiro para o servidor (TLS e Host continuam certos,
/// e redirecionamentos para outros hosts também passam por lá). Some quando sai de cena.
struct SshBridge {
    addr: std::net::SocketAddr,
    task: tauri::async_runtime::JoinHandle<()>,
    /// Por que o servidor SSH recusou o canal (a última vez), para explicar o erro.
    failure: std::sync::Arc<Mutex<Option<String>>>,
}

impl Drop for SshBridge {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn ssh_bridge(
    tx: tokio::sync::mpsc::UnboundedSender<crate::ssh::Cmd>,
) -> Result<SshBridge, String> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("Não deu para abrir a ponte local: {e}"))?;
    let addr = listener.local_addr().map_err(|e| e.to_string())?;
    let failure = std::sync::Arc::new(Mutex::new(None));
    let seen = failure.clone();
    let traffic = std::sync::Arc::new(crate::ssh::Traffic::default());
    let task = tauri::async_runtime::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            let (tx, seen, traffic) = (tx.clone(), seen.clone(), traffic.clone());
            tokio::spawn(async move {
                if let Ok(Some(why)) = crate::tunnel::socks(tcp, &tx, traffic).await {
                    *seen.lock().unwrap() = Some(why);
                }
            });
        }
    });
    Ok(SshBridge {
        addr,
        task,
        failure,
    })
}

fn client_for(
    cfg: &crate::config::HttpConfig,
    url: &reqwest::Url,
    environment: Option<&str>,
    connect_total: std::sync::Arc<Mutex<Duration>>,
    on: Option<OnProgress>,
    bridge: Option<std::net::SocketAddr>,
) -> Result<(reqwest::Client, bool), String> {
    let insecure = url.scheme() == "https"
        && (!cfg.verify_tls
            || url
                .host_str()
                .is_some_and(|h| host_matches(h, &cfg.insecure_hosts)));
    let user_agent = if cfg.user_agent.trim().is_empty() {
        concat!("HydraShell/", env!("CARGO_PKG_VERSION")).to_string()
    } else {
        cfg.user_agent.trim().to_string()
    };
    let mut builder = reqwest::Client::builder()
        .connector_layer(ConnectTimer(connect_total, on))
        .timeout(Duration::from_secs(
            cfg.timeout.clamp(1, MAX_TIMEOUT_S) as u64
        ))
        .user_agent(user_agent)
        .redirect(if cfg.follow_redirects {
            reqwest::redirect::Policy::limited(MAX_REDIRECTS)
        } else {
            reqwest::redirect::Policy::none()
        })
        .tls_danger_accept_invalid_certs(insecure);
    if cfg.cookies {
        builder = builder.cookie_provider(jar_for(environment));
    }
    // Certificado de cliente: só para os hosts dele. Um redirecionamento para outro host
    // para ali, para o certificado não ser apresentado a quem não devia.
    let client_cert = (url.scheme() == "https")
        .then(|| url.host_str().and_then(|h| client_cert_for(cfg, h)))
        .flatten();
    if let Some(c) = client_cert {
        builder = builder.identity(load_identity(&c.cert, &c.key)?);
        let origin = url.host_str().unwrap_or_default().to_ascii_lowercase();
        let follow = cfg.follow_redirects;
        builder = builder.redirect(reqwest::redirect::Policy::custom(move |attempt| {
            let same = attempt
                .url()
                .host_str()
                .is_some_and(|h| h.eq_ignore_ascii_case(&origin));
            if !follow || !same || attempt.previous().len() >= MAX_REDIRECTS {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }));
    }
    builder = match cfg.proxy.as_str() {
        "nenhum" => builder.no_proxy(),
        "manual" => {
            let address = cfg.proxy_url.trim();
            if address.is_empty() {
                return Err(
                    "Proxy manual sem endereço: preencha em Configurações › Requisições HTTP."
                        .into(),
                );
            }
            let no_proxy = reqwest::NoProxy::from_string(&cfg.no_proxy.join(","));
            let proxy = reqwest::Proxy::all(address)
                .map_err(|e| format!("Proxy inválido ({address}): {e}"))?
                .no_proxy(no_proxy);
            builder.proxy(proxy)
        }
        _ => builder,
    };
    // Pela conexão SSH: tudo vai pela ponte SOCKS (o nome é resolvido do outro lado).
    if let Some(addr) = bridge {
        builder = builder
            .no_proxy()
            .proxy(reqwest::Proxy::all(format!("socks5h://{addr}")).map_err(|e| e.to_string())?);
    }
    let client = builder.build().map_err(|e| e.to_string())?;
    Ok((client, insecure))
}

/// O host é um IP (`10.0.0.5`, `[::1]`), não um nome.
fn is_ip_host(host: &str) -> bool {
    host.trim_start_matches('[')
        .trim_end_matches(']')
        .parse::<std::net::IpAddr>()
        .is_ok()
}

pub(crate) async fn perform(
    pending: &Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>,
    id: String,
    request: HttpRequest,
    environment: Option<String>,
    cfg: &crate::config::HttpConfig,
    on: Option<OnProgress>,
    via: Option<tokio::sync::mpsc::UnboundedSender<crate::ssh::Cmd>>,
) -> Result<HttpResponse, String> {
    let max_body = cfg.max_body_mb.clamp(1, MAX_BODY_MB) as usize * 1024 * 1024;
    crypto();
    let env_name = environment.filter(|e| !e.is_empty());
    let (values, env) = variables_for(env_name.as_deref())?;
    let method_name = request.method.trim().to_uppercase();
    if env.as_ref().is_some_and(|e| e.read_only) && !SAFE_METHODS.contains(&method_name.as_str()) {
        return Err(format!(
            "O ambiente {} é só leitura: {method_name} não é enviado.",
            env_name.unwrap_or_default()
        ));
    }

    let mut missing = Vec::new();
    let mut r = |t: &str| resolve(t, &values, &mut missing);
    let url = r(request.url.trim());
    let headers: Vec<(String, String)> = request
        .headers
        .iter()
        .filter(|h| h.enabled && !h.name.trim().is_empty())
        .map(|h| (r(h.name.trim()), r(&h.value)))
        .collect();
    let mut multipart: Option<Vec<(String, String, bool)>> = None;
    let body = match &request.body {
        Body::None => None,
        Body::Multipart { fields } => {
            multipart = Some(
                fields
                    .iter()
                    .filter(|f| f.enabled && !f.name.is_empty())
                    .map(|f| (r(&f.name), r(&f.value), f.file))
                    .collect(),
            );
            None
        }
        Body::Json { text } => Some(("application/json", r(text).into_bytes())),
        Body::Text { text } => Some(("text/plain; charset=utf-8", r(text).into_bytes())),
        Body::Form { fields } => {
            let pairs: Vec<(String, String)> = fields
                .iter()
                .filter(|f| f.enabled && !f.name.is_empty())
                .map(|f| (r(&f.name), r(&f.value)))
                .collect();
            let encoded = pairs
                .iter()
                .map(|(k, v)| format!("{}={}", form_encode(k), form_encode(v)))
                .collect::<Vec<_>>()
                .join("&");
            Some(("application/x-www-form-urlencoded", encoded.into_bytes()))
        }
    };
    let auth = match &request.auth {
        Auth::None => None,
        Auth::Bearer { token } => {
            Some(("Authorization".to_string(), format!("Bearer {}", r(token))))
        }
        Auth::Basic { user, password } => {
            let raw = format!("{}:{}", r(user), r(password));
            Some((
                "Authorization".to_string(),
                format!("Basic {}", base64(raw.as_bytes())),
            ))
        }
        Auth::ApiKey {
            name,
            value,
            in_query,
        } => {
            if *in_query {
                None
            } else {
                Some((r(name), r(value)))
            }
        }
    };
    let query_key = match &request.auth {
        Auth::ApiKey {
            name,
            value,
            in_query: true,
        } => Some((r(name), r(value))),
        _ => None,
    };
    if !missing.is_empty() {
        return Err(format!(
            "Variável sem valor: {}. Nada foi enviado.",
            missing.join(", ")
        ));
    }

    // Multipart: a fronteira é nossa, então o Content-Type também (o do usuário sairia errado).
    let body: Option<(String, Vec<u8>)> = match multipart {
        Some(fields) => {
            let mut random = [0u8; 8];
            let _ = getrandom::fill(&mut random);
            let boundary = format!(
                "----HydraShell{}",
                random
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect::<String>()
            );
            let bytes = multipart_body(&boundary, &fields)?;
            Some((format!("multipart/form-data; boundary={boundary}"), bytes))
        }
        None => body.map(|(t, b)| (t.to_string(), b)),
    };
    let is_multipart = matches!(request.body, Body::Multipart { .. });

    let method = reqwest::Method::from_bytes(method_name.as_bytes())
        .map_err(|_| format!("método inválido: {method_name}"))?;
    let mut parsed =
        reqwest::Url::parse(&url).map_err(|e| format!("Endereço inválido ({e}): {url}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Só http:// e https://".into());
    }
    if let Some((k, v)) = query_key {
        parsed.query_pairs_mut().append_pair(&k, &v);
    }
    let host = parsed.host_str().unwrap_or("").to_string();
    let port = parsed.port_or_known_default().unwrap_or(80);
    // Pela conexão SSH de uma aba: o servidor de lá abre a conexão até host:porta.
    let bridge = match via {
        Some(tx) => Some(ssh_bridge(tx).await?),
        None => None,
    };
    let connect_total = std::sync::Arc::new(Mutex::new(Duration::ZERO));
    let (client, insecure) = client_for(
        cfg,
        &parsed,
        env_name.as_deref(),
        connect_total.clone(),
        on.clone(),
        bridge.as_ref().map(|b| b.addr),
    )?;
    let mut builder = client.request(method, parsed.clone());
    let has_content_type = !is_multipart
        && headers
            .iter()
            .any(|(k, _)| k.eq_ignore_ascii_case("content-type"));
    for (k, v) in &headers {
        if is_multipart && k.eq_ignore_ascii_case("content-type") {
            continue;
        }
        builder = builder.header(k.as_str(), v.as_str());
    }
    if let Some((k, v)) = auth
        && !headers.iter().any(|(h, _)| h.eq_ignore_ascii_case(&k))
    {
        builder = builder.header(k.as_str(), v.as_str());
    }
    if let Some((content_type, bytes)) = body {
        if !has_content_type {
            builder = builder.header("Content-Type", content_type);
        }
        builder = builder.body(bytes);
    }

    let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel();
    pending.lock().unwrap().insert(id.clone(), cancel_tx);
    let start = Instant::now();
    step(
        &on,
        "inicio",
        cfg.timeout.clamp(1, MAX_TIMEOUT_S) as u64 * 1000,
        0,
    );
    let work = async {
        // O nome é resolvido antes, só para medir: o reqwest resolve de novo, já do cache.
        let dns_ms = if bridge.is_none() && !is_ip_host(&host) && !host.is_empty() {
            let t = Instant::now();
            let found = tokio::net::lookup_host((host.as_str(), port)).await.is_ok();
            let ms = t.elapsed().as_millis() as u64;
            if found {
                step(&on, "dns", ms, 0);
            }
            Some(ms)
        } else {
            None
        };
        let response = builder.send().await.map_err(|e| {
            // O canal pelo SSH foi recusado: o motivo é mais útil que "conexão fechada".
            match bridge
                .as_ref()
                .and_then(|b| b.failure.lock().unwrap().take())
            {
                Some(why) => format!("O servidor SSH não chegou em {host}:{port}: {why}"),
                None => explain(&e),
            }
        })?;
        let headers_at = start.elapsed();
        step(&on, "resposta", headers_at.as_millis() as u64, 0);
        let version = format!("{:?}", response.version());
        let status = response.status();
        let final_url = response.url().to_string();
        let headers: Vec<(String, String)> = response
            .headers()
            .iter()
            .map(|(k, v)| {
                (
                    k.to_string(),
                    String::from_utf8_lossy(v.as_bytes()).into_owned(),
                )
            })
            .collect();
        let mut response = response;
        let mut bytes = Vec::new();
        let mut size = 0usize;
        let mut told = Instant::now();
        while let Some(chunk) = response.chunk().await.map_err(|e| explain(&e))? {
            size += chunk.len();
            if told.elapsed() >= Duration::from_millis(200) {
                told = Instant::now();
                step(
                    &on,
                    "baixando",
                    start.elapsed().as_millis() as u64,
                    size as u64,
                );
            }
            if bytes.len() < max_body {
                let room = max_body - bytes.len();
                bytes.extend_from_slice(&chunk[..chunk.len().min(room)]);
            }
        }
        let total = start.elapsed();
        let connect = *connect_total.lock().unwrap();
        let connect_ms = (!connect.is_zero()).then_some(connect.as_millis() as u64);
        let before_wait = dns_ms.unwrap_or(0) + connect_ms.unwrap_or(0);
        let timing = Timing {
            dns_ms,
            connect_ms,
            wait_ms: (headers_at.as_millis() as u64).saturating_sub(before_wait),
            download_ms: (total - headers_at).as_millis() as u64,
        };
        let image = headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("content-type"))
            .filter(|(_, v)| v.trim().to_ascii_lowercase().starts_with("image/"))
            .filter(|_| size <= MAX_IMAGE && size == bytes.len())
            .map(|_| base64(&bytes));
        Ok::<_, String>(HttpResponse {
            status: status.as_u16(),
            status_text: status.canonical_reason().unwrap_or("").to_string(),
            headers,
            truncated: size > bytes.len(),
            body: String::from_utf8_lossy(&bytes).into_owned(),
            size,
            time_ms: total.as_millis() as u64,
            url: final_url,
            timing,
            version,
            image,
            raw: bytes,
            captured: Vec::new(),
            insecure,
        })
    };
    let result = tokio::select! {
        r = work => r,
        _ = cancel_rx => Err("Cancelado.".to_string()),
    };
    pending.lock().unwrap().remove(&id);
    result
}

#[tauri::command]
pub fn http_cancel(state: tauri::State<'_, HttpState>, id: String) {
    if let Some(tx) = state.0.lock().unwrap().remove(&id) {
        let _ = tx.send(());
    }
}

fn form_encode(text: &str) -> String {
    let mut out = String::new();
    for b in text.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub(crate) fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Um arquivo `.http` (ou `.rest`) achado nas pastas do usuário.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FoundFile {
    pub path: String,
    pub name: String,
    /// Pasta onde está, a partir da pasta do usuário (`~/projetos/loja`).
    pub folder: String,
}

/// Pastas que nunca têm projeto do usuário, ou que custam caro percorrer.
const SKIP_DIRS: [&str; 9] = [
    "node_modules",
    "target",
    "AppData",
    "Library",
    "OneDrive",
    "vendor",
    "dist",
    "build",
    "go",
];

fn is_http_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".http") || lower.ends_with(".rest")
}

/// Procura `.http` a até `depth` níveis de `root`, olhando no máximo `budget` pastas.
/// Pastas ocultas e as de `SKIP_DIRS` ficam de fora; só lista nomes, não abre arquivos.
fn find_http_files(
    root: &std::path::Path,
    depth: usize,
    budget: usize,
    max: usize,
) -> Vec<FoundFile> {
    let mut out = Vec::new();
    let mut queue = std::collections::VecDeque::from([(root.to_path_buf(), 0usize)]);
    let mut visited = 0;
    while let Some((dir, level)) = queue.pop_front() {
        visited += 1;
        if visited > budget || out.len() >= max {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                let skip = name.starts_with('.')
                    || name.starts_with('$')
                    || SKIP_DIRS.iter().any(|s| name.starts_with(s));
                if !skip && level < depth {
                    queue.push_back((entry.path(), level + 1));
                }
            } else if kind.is_file() && is_http_file(&name) && out.len() < max {
                let folder = dir
                    .strip_prefix(root)
                    .map(|p| {
                        let rel = p.to_string_lossy().replace('\\', "/");
                        if rel.is_empty() {
                            "~".to_string()
                        } else {
                            format!("~/{rel}")
                        }
                    })
                    .unwrap_or_else(|_| dir.to_string_lossy().into_owned());
                out.push(FoundFile {
                    path: entry.path().to_string_lossy().into_owned(),
                    name,
                    folder,
                });
            }
        }
    }
    out
}

/// Arquivos `.http` nas pastas do usuário, para o "Achamos api.http" da tela vazia.
#[tauri::command]
pub async fn req_find_http_files() -> Result<Vec<FoundFile>, String> {
    let Some(home) = dirs::home_dir() else {
        return Ok(Vec::new());
    };
    tauri::async_runtime::spawn_blocking(move || find_http_files(&home, 3, 3000, 5))
        .await
        .map_err(|e| e.to_string())
}

/// Lê um `.http` achado (só essa extensão, até 20 MB) para importar.
#[tauri::command]
pub fn req_read_http_file(path: String) -> Result<String, String> {
    let p = std::path::Path::new(&path);
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !is_http_file(&name) {
        return Err("Só arquivos .http ou .rest.".into());
    }
    let size = std::fs::metadata(p).map_err(|e| e.to_string())?.len();
    if size > 20 * 1024 * 1024 {
        return Err("Arquivo grande demais (máximo 20 MB).".into());
    }
    std::fs::read_to_string(p).map_err(|e| format!("Não deu para ler {name}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_variables_and_reports_missing() {
        let values = HashMap::from([("base".to_string(), "https://api".to_string())]);
        let mut missing = Vec::new();
        let out = resolve(
            "{{base}}/v1?x={{ falta }}&t={{$timestamp}}",
            &values,
            &mut missing,
        );
        assert!(out.starts_with("https://api/v1?x={{ falta }}&t="));
        assert_eq!(missing, vec!["falta"]);
        let id = resolve("{{$uuid}}", &values, &mut missing);
        assert_eq!((id.len(), &id[14..15]), (36, "4"));
    }

    #[test]
    fn encodes_basic_auth_and_forms() {
        assert_eq!(base64(b"user:pass"), "dXNlcjpwYXNz");
        assert_eq!(base64(b"a"), "YQ==");
        assert_eq!(form_encode("a b&c=ç"), "a+b%26c%3D%C3%A7");
    }

    #[test]
    fn classifies_errors() {
        let e = HttpError::from_message(
            "Variável sem valor: token, base. Nada foi enviado.".into(),
            30,
        );
        assert_eq!(e.kind, "variavel");
        assert_eq!(e.missing, vec!["token", "base"]);
        assert_eq!(
            HttpError::from_message("Cancelado.".into(), 30).kind,
            "cancelado"
        );
        assert_eq!(
            HttpError::from_message("Tempo esgotado: x".into(), 30).kind,
            "tempo"
        );
        assert_eq!(
            HttpError::from_message("Conexão recusada: x".into(), 30).kind,
            "recusada"
        );
        assert_eq!(
            HttpError::from_message("Só http:// e https://".into(), 30).kind,
            "outro"
        );
    }

    #[test]
    fn finds_http_files() {
        let root = std::env::temp_dir().join(format!("hydra-http-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("loja/api")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/x")).unwrap();
        std::fs::create_dir_all(root.join(".oculto")).unwrap();
        std::fs::write(root.join("loja/api/pedidos.http"), "GET http://x/").unwrap();
        std::fs::write(root.join("node_modules/x/a.http"), "").unwrap();
        std::fs::write(root.join(".oculto/b.http"), "").unwrap();
        std::fs::write(root.join("loja/notas.txt"), "").unwrap();
        let found = find_http_files(&root, 3, 100, 5);
        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "pedidos.http");
        assert_eq!(found[0].folder, "~/loja/api");
    }

    #[test]
    fn matches_hosts() {
        let list = vec!["localhost".to_string(), "*.interno".to_string()];
        assert!(host_matches("localhost", &list));
        assert!(host_matches("API.Interno", &list));
        assert!(host_matches("a.b.interno.", &list));
        assert!(!host_matches("interno", &list));
        assert!(!host_matches("localhost.evil.com", &list));
        assert!(!host_matches("x", &[String::new()]));
    }

    #[test]
    fn client_follows_config() {
        crypto();
        let cfg = crate::config::HttpConfig::default();
        let t = std::sync::Arc::new(Mutex::new(Duration::ZERO));
        let https = |u: &str| reqwest::Url::parse(u).unwrap();
        assert!(
            client_for(
                &cfg,
                &https("https://localhost/"),
                None,
                t.clone(),
                None,
                None
            )
            .unwrap()
            .1
        );
        assert!(
            !client_for(
                &cfg,
                &https("https://exemplo.com/"),
                None,
                t.clone(),
                None,
                None
            )
            .unwrap()
            .1
        );
        assert!(
            !client_for(
                &cfg,
                &https("http://localhost/"),
                None,
                t.clone(),
                None,
                None
            )
            .unwrap()
            .1
        );
        let manual = crate::config::HttpConfig {
            proxy: "manual".into(),
            ..Default::default()
        };
        assert!(client_for(&manual, &https("https://exemplo.com/"), None, t, None, None).is_err());
    }

    #[test]
    fn builds_multipart_with_files() {
        let path = std::env::temp_dir().join(format!("hydra-mp-{}.json", std::process::id()));
        std::fs::write(&path, b"{\"a\":1}").unwrap();
        let fields = vec![
            ("nome".to_string(), "Ana \"A\"".to_string(), false),
            (
                "arquivo".to_string(),
                path.to_string_lossy().into_owned(),
                true,
            ),
        ];
        let body = String::from_utf8(multipart_body("XYZ", &fields).unwrap()).unwrap();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        assert!(body.starts_with(
            "--XYZ\r\nContent-Disposition: form-data; name=\"nome\"\r\n\r\nAna \"A\"\r\n"
        ));
        assert!(body.contains(&format!("name=\"arquivo\"; filename=\"{name}\"\r\nContent-Type: application/json\r\n\r\n{{\"a\":1}}\r\n")));
        assert!(body.ends_with("--XYZ--\r\n"));
        let _ = std::fs::remove_file(&path);
        let missing = vec![("f".to_string(), "C:/nao/existe.bin".to_string(), true)];
        assert!(
            multipart_body("XYZ", &missing)
                .unwrap_err()
                .contains("\"f\"")
        );
        assert_eq!(header_safe("a\"b\nc"), "a_b_c");
    }

    #[test]
    fn rejects_unsafe_names() {
        assert!(valid_name("API Pagamentos").is_ok());
        for bad in ["", "../x", "a/b", ".oculto", "a\\b"] {
            assert!(valid_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn names_project_folders() {
        let p = |name: &str| Project {
            name: name.into(),
            path: String::new(),
        };
        let path = std::path::Path::new;
        assert_eq!(project_name(path("/repo/minha-api"), &[]), "minha-api");
        assert_eq!(
            project_name(path("/repo/minha-api"), &[p("minha-api")]),
            "minha-api-2"
        );
        assert_eq!(project_name(path("/repo/.oculto"), &[]), "oculto");
        assert_eq!(project_name(path("/repo/a b+c"), &[]), "abc");
        assert!(collection_path("@nao-existe/x").is_err());
        assert!(collection_path("@sem-barra").is_err());
        assert!(collection_path("../fora").is_err());
        let list = [Project {
            name: "api".into(),
            path: "/repo/api".into(),
        }];
        assert_eq!(
            collection_path_in(&list, "@api/Pedidos").unwrap(),
            PathBuf::from("/repo/api")
                .join(".hydra")
                .join("requisicoes")
                .join("Pedidos.http")
        );
        assert!(collection_path_in(&list, "@api/../x").is_err());
        assert!(collection_path_in(&list, "@api/a/b").is_err());
        assert!(collection_path_in(&list, "@outro/x").is_err());
    }

    #[test]
    fn client_cert_errors_are_clear() {
        let dir = std::env::temp_dir().join(format!("hydra-mtls-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = |n: &str| dir.join(n).to_string_lossy().into_owned();
        std::fs::write(dir.join("so-chave.pem"), "-----BEGIN PRIVATE KEY-----\nx\n").unwrap();
        std::fs::write(dir.join("cert.pem"), "-----BEGIN CERTIFICATE-----\nx\n").unwrap();
        std::fs::write(
            dir.join("cifrada.pem"),
            "-----BEGIN ENCRYPTED PRIVATE KEY-----\nx\n",
        )
        .unwrap();
        std::fs::write(dir.join("binario.p12"), [0x30u8, 0x82, 0xff, 0xfe]).unwrap();
        let err = |c: &str, k: &str| {
            load_identity(
                &path(c),
                &k.is_empty().then(String::new).unwrap_or_else(|| path(k)),
            )
            .err()
            .unwrap()
        };
        assert!(err("so-chave.pem", "").contains("BEGIN CERTIFICATE"));
        assert!(err("cert.pem", "").contains("Falta a chave"));
        assert!(err("cert.pem", "cifrada.pem").contains("senha"));
        assert!(err("binario.p12", "").contains(".p12"));
        assert!(err("nao-existe.pem", "").contains("Certificado"));
        assert!(err("cert.pem", "so-chave.pem").contains("inválidos"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Servidor que exige certificado de cliente em 127.0.0.1:8443 e os PEM de teste em
    /// HYDRA_MTLS (ca/cli/cli-junto), feitos com openssl.
    #[test]
    #[ignore]
    fn http_local_mtls() {
        let dir = std::path::PathBuf::from(std::env::var("HYDRA_MTLS").unwrap());
        let path = |n: &str| dir.join(n).to_string_lossy().into_owned();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let pending = Mutex::new(HashMap::new());
        let send = |cfg: &crate::config::HttpConfig| {
            let request: HttpRequest = serde_json::from_value(
                serde_json::json!({"method": "GET", "url": "https://localhost:8443/"}),
            )
            .unwrap();
            rt.block_on(perform(
                &pending,
                "m".into(),
                request,
                None,
                cfg,
                None,
                None,
            ))
        };
        let mut cfg = crate::config::HttpConfig {
            insecure_hosts: vec!["localhost".into()],
            ..Default::default()
        };
        let without = send(&cfg).unwrap_err();
        assert!(!without.is_empty());
        assert!(without.contains("certificado de cliente"), "{without}");
        cfg.client_certs = vec![crate::config::ClientCert {
            hosts: vec!["localhost".into()],
            cert: path("cli.crt"),
            key: path("cli.key"),
        }];
        assert_eq!(send(&cfg).unwrap().status, 200);
        cfg.client_certs[0].cert = path("cli-junto.pem");
        cfg.client_certs[0].key = String::new();
        assert_eq!(send(&cfg).unwrap().status, 200);
        // Outro host: o certificado não vai.
        cfg.client_certs[0].hosts = vec!["outro.local".into()];
        assert!(send(&cfg).is_err());
    }

    /// Precisa de um eco em 127.0.0.1:8765 (o teste da tela de Requisições sobe um).
    #[test]
    #[ignore]
    fn http_local_echo_sends_auth_and_body() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let pending = Mutex::new(HashMap::new());
        let request: HttpRequest = serde_json::from_value(serde_json::json!({
            "method": "post",
            "url": "http://127.0.0.1:8765/pedidos?x=1",
            "headers": [{"name": "X-Off", "value": "nao", "enabled": false}],
            "body": {"kind": "form", "fields": [{"name": "a b", "value": "ç&1"}]},
            "auth": {"kind": "apiKey", "name": "chave", "value": "{{$uuid}}", "inQuery": true}
        }))
        .unwrap();
        let r = rt
            .block_on(perform(
                &pending,
                "t".into(),
                request,
                None,
                &crate::config::HttpConfig::default(),
                None,
                None,
            ))
            .unwrap();
        assert_eq!(r.status, 200);
        let echo: serde_json::Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(echo["metodo"], "POST");
        assert!(
            echo["caminho"]
                .as_str()
                .unwrap()
                .starts_with("/pedidos?x=1&chave=")
        );
        assert_eq!(echo["corpo"], "a+b=%C3%A7%261");
        assert_eq!(echo["tipo"], "application/x-www-form-urlencoded");
        let missing: HttpRequest = serde_json::from_value(serde_json::json!({
            "method": "GET", "url": "{{nada_aqui}}/x", "auth": {"kind": "bearer", "token": "t"}
        }))
        .unwrap();
        let err = rt
            .block_on(perform(
                &pending,
                "u".into(),
                missing,
                None,
                &crate::config::HttpConfig::default(),
                None,
                None,
            ))
            .unwrap_err();
        assert!(err.contains("nada_aqui"), "{err}");
        let refused: HttpRequest = serde_json::from_value(
            serde_json::json!({"method": "GET", "url": "http://127.0.0.1:9/"}),
        )
        .unwrap();
        let err = rt
            .block_on(perform(
                &pending,
                "v".into(),
                refused,
                None,
                &crate::config::HttpConfig::default(),
                None,
                None,
            ))
            .unwrap_err();
        assert!(err.contains("recusada"), "{err}");
    }

    /// Precisa de um eco em 127.0.0.1:8799 que devolva o corpo recebido.
    #[test]
    #[ignore]
    fn http_local_echo_sends_multipart() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let pending = Mutex::new(HashMap::new());
        let path = std::env::temp_dir().join("hydra-mp-eco.txt");
        std::fs::write(&path, "conteudo do arquivo").unwrap();
        let request: HttpRequest = serde_json::from_value(serde_json::json!({
            "method": "POST",
            "url": "http://127.0.0.1:8799/upload",
            "headers": [{"name": "Content-Type", "value": "text/plain"}],
            "body": {"kind": "multipart", "fields": [
                {"name": "nome", "value": "{{$uuid}}"},
                {"name": "arq", "value": path.to_string_lossy(), "file": true}
            ]}
        }))
        .unwrap();
        let r = rt
            .block_on(perform(
                &pending,
                "m".into(),
                request,
                None,
                &crate::config::HttpConfig::default(),
                None,
                None,
            ))
            .unwrap();
        assert!(r.timing.dns_ms.is_none(), "IP não resolve nome");
        assert!(r.timing.connect_ms.is_some(), "mede a conexão");
        assert_eq!(r.version, "HTTP/1.1");
        assert!(r.image.is_none());
        let echo: serde_json::Value = serde_json::from_str(&r.body).unwrap();
        let tipo = echo["tipo"].as_str().unwrap();
        assert!(
            tipo.starts_with("multipart/form-data; boundary=----HydraShell"),
            "{tipo}"
        );
        let corpo = echo["corpo"].as_str().unwrap();
        assert!(corpo.contains("filename=\"hydra-mp-eco.txt\"\r\nContent-Type: text/plain\r\n\r\nconteudo do arquivo"), "{corpo}");
        assert!(!corpo.contains("{{"), "{corpo}");
        let _ = std::fs::remove_file(&path);
    }

    /// Precisa de rede: `cargo test http_live -- --ignored`.
    #[test]
    #[ignore]
    fn http_live_sends_over_https() {
        crypto();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let client = reqwest::Client::builder().build().unwrap();
            let r = client.get("https://example.com").send().await.unwrap();
            assert!(r.status().is_success());
        });
    }
}
