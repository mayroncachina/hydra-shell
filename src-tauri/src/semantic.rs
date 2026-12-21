// SPDX-License-Identifier: GPL-3.0-or-later
//! Busca por significado: um modelo de vetores local (multilingual-e5-small, versão
//! compactada int8) roda na CPU pelo ONNX Runtime, dentro do próprio app.
//!
//! - Nada é baixado até a pessoa ligar o recurso. O download vem do Hugging Face numa
//!   revisão fixa e cada arquivo é conferido pelo SHA-256 antes de ser usado.
//! - O modelo fica em `<config>/modelos/multilingual-e5-small`. Desligar apaga a pasta.
//! - O modelo só carrega quando precisa (indexar ou buscar) e sai da memória depois de
//!   alguns minutos parado.
//! - Os vetores ficam no índice da busca e são guardados cifrados em `vetores.dat`.

use crate::config::config_dir;
use crate::history;
use crate::search::SearchState;
use fastembed::{
    InitOptionsUserDefined, Pooling, TextEmbedding, TokenizerFiles, UserDefinedEmbeddingModel,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const MODEL_NAME: &str = "multilingual-e5-small";
const REPO: &str = "intfloat/multilingual-e5-small";
/// Revisão fixa do repositório: o que é baixado não muda por baixo da gente.
const REVISION: &str = "614241f622f53c4eeff9890bdc4f31cfecc418b3";
const ONNX: &str = "model_qint8_avx512_vnni.onnx";
/// (arquivo no repositório, tamanho, SHA-256)
const FILES: [(&str, u64, &str); 5] = [
    (
        ONNX,
        118_346_824,
        "dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88",
    ),
    (
        "tokenizer.json",
        17_082_730,
        "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
    ),
    (
        "config.json",
        653,
        "bbb7c1333fc4b3e27fbc9cd5d2070aabcc1d4dfb99917c3633e772f97545a6b6",
    ),
    (
        "special_tokens_map.json",
        167,
        "d05497f1da52c5e09554c0cd874037a083e1dc1b9cfd48034d1c717f1afc07a7",
    ),
    (
        "tokenizer_config.json",
        443,
        "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
    ),
];
/// Marca que o download terminou e foi conferido.
const READY_MARK: &str = "pronto";
const VECTORS_FILE: &str = "vetores.dat";
/// Semelhança mínima para um trecho entrar no resultado. O e5 dá notas altas mesmo
/// para textos sem relação, então o corte fica alto.
const MIN_SIMILARITY: f32 = 0.86;
/// Tempo parado até tirar o modelo da memória.
const IDLE_UNLOAD: Duration = Duration::from_secs(5 * 60);
/// Trechos calculados por rodada antes de soltar o índice.
const BATCH: usize = 16;

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Download {
    done: u64,
    total: u64,
}

#[derive(Default)]
struct Inner {
    model: Option<TextEmbedding>,
    last_use: Option<Instant>,
    download: Option<Download>,
    error: Option<String>,
}

#[derive(Default)]
pub struct SemanticState {
    inner: Mutex<Inner>,
    cancel: AtomicBool,
    indexing: AtomicBool,
    vectors_loaded: AtomicBool,
}

fn model_dir() -> PathBuf {
    config_dir().join("modelos").join(MODEL_NAME)
}

fn is_ready() -> bool {
    model_dir().join(READY_MARK).exists()
}

fn total_size() -> u64 {
    FILES.iter().map(|f| f.1).sum()
}

// ── Download ───────────────────────────────────────────────────────────────

async fn download_all(state: &SemanticState) -> Result<(), String> {
    crate::requests::crypto();
    let dir = model_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .user_agent(concat!("HydraShell/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let mut done_before = 0;
    for (name, size, sha) in FILES {
        let target = dir.join(name);
        if file_matches(&target, size, sha) {
            done_before += size;
            set_progress(state, done_before);
            continue;
        }
        let url = format!("https://huggingface.co/{REPO}/resolve/{REVISION}/onnx/{name}");
        let mut response = client
            .get(&url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("Não consegui baixar {name}: {e}"))?;
        let part = dir.join(format!("{name}.parte"));
        let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut got: u64 = 0;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|e| format!("O download de {name} parou: {e}"))?
        {
            if state.cancel.load(Ordering::Relaxed) {
                drop(file);
                let _ = std::fs::remove_file(&part);
                return Err("Download cancelado.".into());
            }
            hasher.update(&chunk);
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            got += chunk.len() as u64;
            if got > size {
                break;
            }
            set_progress(state, done_before + got);
        }
        file.flush().map_err(|e| e.to_string())?;
        drop(file);
        let digest = hex(&hasher.finalize());
        if got != size || digest != sha {
            let _ = std::fs::remove_file(&part);
            return Err(format!(
                "{name} chegou diferente do esperado (tamanho ou SHA-256). Nada foi usado."
            ));
        }
        std::fs::rename(&part, &target).map_err(|e| e.to_string())?;
        done_before += size;
    }
    std::fs::write(dir.join(READY_MARK), REVISION).map_err(|e| e.to_string())
}

fn set_progress(state: &SemanticState, done: u64) {
    if let Some(d) = state.inner.lock().unwrap().download.as_mut() {
        d.done = done;
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn file_matches(path: &std::path::Path, size: u64, sha: &str) -> bool {
    match std::fs::metadata(path) {
        Ok(m) if m.len() == size => {}
        _ => return false,
    }
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        match std::io::Read::read(&mut file, &mut buf) {
            Ok(0) => break,
            Ok(n) => hasher.update(&buf[..n]),
            Err(_) => return false,
        }
    }
    hex(&hasher.finalize()) == sha
}

// ── Modelo ─────────────────────────────────────────────────────────────────

fn load_model() -> Result<TextEmbedding, String> {
    let dir = model_dir();
    let read = |name: &str| std::fs::read(dir.join(name)).map_err(|e| format!("{name}: {e}"));
    let tokenizer = TokenizerFiles {
        tokenizer_file: read("tokenizer.json")?,
        config_file: read("config.json")?,
        special_tokens_map_file: read("special_tokens_map.json")?,
        tokenizer_config_file: read("tokenizer_config.json")?,
    };
    let model = UserDefinedEmbeddingModel::new(read(ONNX)?, tokenizer).with_pooling(Pooling::Mean);
    // Poucas threads: a indexação roda em segundo plano e não deve pesar no terminal.
    let threads = std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 4));
    let options = InitOptionsUserDefined::new()
        .with_max_length(256)
        .with_intra_threads(threads);
    TextEmbedding::try_new_from_user_defined(model, options)
        .map_err(|e| format!("Não consegui abrir o modelo: {e}"))
}

/// Calcula vetores. O e5 pede o prefixo "query: " para perguntas e "passage: " para
/// os textos guardados. Um texto por vez: a versão compactada ajusta a escala pelo lote,
/// então lotes misturados dariam vetores um pouco diferentes para o mesmo texto.
fn embed(state: &SemanticState, texts: &[String], query: bool) -> Result<Vec<Vec<f32>>, String> {
    let mut inner = state.inner.lock().unwrap();
    if inner.model.is_none() {
        inner.model = Some(load_model()?);
    }
    inner.last_use = Some(Instant::now());
    let model = inner.model.as_mut().unwrap();
    let prefix = if query { "query: " } else { "passage: " };
    let mut out = Vec::with_capacity(texts.len());
    for text in texts {
        let input = [format!("{prefix}{text}")];
        let mut v = model
            .embed(input, Some(1))
            .map_err(|e| format!("Erro no modelo: {e}"))?;
        out.push(v.pop().unwrap_or_default());
    }
    Ok(out)
}

/// Tira o modelo da memória depois de um tempo parado.
fn spawn_unloader(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(30));
            let state = app.state::<SemanticState>();
            let mut inner = state.inner.lock().unwrap();
            if inner.model.is_none() {
                return;
            }
            if inner.last_use.is_some_and(|t| t.elapsed() > IDLE_UNLOAD) {
                inner.model = None;
                return;
            }
        }
    });
}

// ── Vetores no disco ───────────────────────────────────────────────────────

fn load_vectors(app: &AppHandle) {
    let state = app.state::<SemanticState>();
    if state.vectors_loaded.swap(true, Ordering::SeqCst) {
        return;
    }
    let Ok(data) = std::fs::read(config_dir().join(VECTORS_FILE)) else {
        return;
    };
    let vectors = history::key()
        .and_then(|k| history::open(&k, &data))
        .and_then(|plain| {
            serde_json::from_slice::<Vec<(String, Vec<f32>)>>(&plain).map_err(|e| e.to_string())
        });
    match vectors {
        Ok(v) => {
            let search = app.state::<SearchState>();
            if let Err(e) = crate::search::with_store(&search, |s| {
                s.import_vectors(&v).map_err(|e| e.to_string())
            }) {
                eprintln!("busca: {e}");
            }
        }
        Err(e) => eprintln!("busca: vetores: {e}"),
    }
}

fn save_vectors(app: &AppHandle) -> Result<(), String> {
    let search = app.state::<SearchState>();
    let vectors = crate::search::with_store(&search, |s| {
        s.gc_vectors().map_err(|e| e.to_string())?;
        s.export_vectors().map_err(|e| e.to_string())
    })?;
    let plain = serde_json::to_vec(&vectors).map_err(|e| e.to_string())?;
    let data = history::seal(&history::key()?, &plain)?;
    let dir = config_dir();
    let tmp = dir.join(format!("{VECTORS_FILE}.tmp"));
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(VECTORS_FILE)).map_err(|e| e.to_string())
}

// ── Indexação em segundo plano ─────────────────────────────────────────────

/// Calcula os vetores que faltam, em lotes, sem segurar o índice enquanto o modelo roda.
pub fn index_in_background(app: &AppHandle) {
    if !is_ready() {
        return;
    }
    let state = app.state::<SemanticState>();
    if state.indexing.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        load_vectors(&app);
        let state = app.state::<SemanticState>();
        let search = app.state::<SearchState>();
        let mut changed = false;
        let mut loaded_here = false;
        loop {
            let pending = crate::search::with_store(&search, |s| {
                s.pending_vectors(BATCH).map_err(|e| e.to_string())
            });
            let pending = match pending {
                Ok(p) if !p.is_empty() => p,
                Ok(_) => break,
                Err(e) => {
                    eprintln!("busca: {e}");
                    break;
                }
            };
            if !loaded_here {
                loaded_here = state.inner.lock().unwrap().model.is_none();
            }
            let texts: Vec<String> = pending.iter().map(|p| p.1.clone()).collect();
            match embed(&state, &texts, false) {
                Ok(vectors) => {
                    let result = crate::search::with_store(&search, |s| {
                        for ((hash, _), v) in pending.iter().zip(&vectors) {
                            s.set_vector(hash, v).map_err(|e| e.to_string())?;
                        }
                        Ok(())
                    });
                    if let Err(e) = result {
                        eprintln!("busca: {e}");
                        break;
                    }
                    changed = true;
                }
                Err(e) => {
                    state.inner.lock().unwrap().error = Some(e);
                    break;
                }
            }
        }
        if changed && let Err(e) = save_vectors(&app) {
            eprintln!("busca: não guardou os vetores: {e}");
        }
        state.indexing.store(false, Ordering::SeqCst);
        if loaded_here {
            spawn_unloader(app.clone());
        }
    });
}

/// Vetor de uma pergunta (carrega o modelo se precisar).
pub fn query_vector(app: &AppHandle, query: &str) -> Result<Vec<f32>, String> {
    if !is_ready() {
        return Err("A busca por significado está desligada.".into());
    }
    load_vectors(app);
    let state = app.state::<SemanticState>();
    let was_loaded = state.inner.lock().unwrap().model.is_some();
    let v = embed(&state, &[query.to_string()], true)?
        .pop()
        .unwrap_or_default();
    if !was_loaded && !state.indexing.load(Ordering::SeqCst) {
        spawn_unloader(app.clone());
    }
    Ok(v)
}

pub fn min_similarity() -> f32 {
    MIN_SIMILARITY
}

// ── Comandos ───────────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SemanticStatus {
    /// "desligado", "baixando", "pronto"
    state: &'static str,
    download: Option<Download>,
    /// Tamanho do download (bytes).
    size: u64,
    /// Onde o modelo fica.
    folder: String,
    loaded: bool,
    indexing: bool,
    vectors: usize,
    pending: usize,
    error: Option<String>,
}

#[tauri::command]
pub fn semantic_status(
    state: tauri::State<'_, SemanticState>,
    search: tauri::State<'_, SearchState>,
) -> SemanticStatus {
    let inner = state.inner.lock().unwrap();
    let ready = is_ready();
    let (vectors, pending) = if ready {
        crate::search::with_store(&search, |s| {
            Ok((
                s.vector_count().unwrap_or(0),
                s.pending_count().unwrap_or(0),
            ))
        })
        .unwrap_or((0, 0))
    } else {
        (0, 0)
    };
    SemanticStatus {
        state: if inner.download.is_some() {
            "baixando"
        } else if ready {
            "pronto"
        } else {
            "desligado"
        },
        download: inner.download.clone(),
        size: total_size(),
        folder: model_dir().display().to_string(),
        loaded: inner.model.is_some(),
        indexing: state.indexing.load(Ordering::SeqCst),
        vectors,
        pending,
        error: inner.error.clone(),
    }
}

/// Liga: baixa o modelo (se ainda não tem) e começa a indexar.
#[tauri::command]
pub fn semantic_enable(app: AppHandle, state: tauri::State<'_, SemanticState>) {
    {
        let mut inner = state.inner.lock().unwrap();
        if inner.download.is_some() {
            return;
        }
        inner.error = None;
        if is_ready() {
            drop(inner);
            index_in_background(&app);
            return;
        }
        inner.download = Some(Download {
            done: 0,
            total: total_size(),
        });
    }
    state.cancel.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn(async move {
        let state = app.state::<SemanticState>();
        let result = download_all(&state).await;
        {
            let mut inner = state.inner.lock().unwrap();
            inner.download = None;
            if let Err(e) = &result {
                inner.error = Some(e.clone());
            }
        }
        if result.is_ok() {
            index_in_background(&app);
        }
    });
}

#[tauri::command]
pub fn semantic_cancel(state: tauri::State<'_, SemanticState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

/// Desliga: tira o modelo da memória, apaga a pasta do modelo e os vetores.
#[tauri::command]
pub fn semantic_disable(
    state: tauri::State<'_, SemanticState>,
    search: tauri::State<'_, SearchState>,
) -> Result<(), String> {
    state.cancel.store(true, Ordering::SeqCst);
    {
        let mut inner = state.inner.lock().unwrap();
        inner.model = None;
        inner.error = None;
    }
    crate::search::with_store(&search, |s| s.clear_vectors().map_err(|e| e.to_string()))?;
    let _ = std::fs::remove_file(config_dir().join(VECTORS_FILE));
    let dir = model_dir();
    if dir.exists() {
        std::fs::remove_dir_all(&dir)
            .map_err(|e| format!("Não consegui apagar {}: {e}", dir.display()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Precisa do modelo baixado (ligue a busca por significado no app antes).
    #[test]
    #[ignore]
    fn model_ranks_by_meaning() {
        let state = SemanticState::default();
        let texts = [
            "Gateway de pagamento não respondeu em 30s".to_string(),
            "git push origin main".to_string(),
            "docker compose up -d".to_string(),
        ];
        let started = Instant::now();
        let docs = embed(&state, &texts, false).unwrap();
        let per_text = started.elapsed() / texts.len() as u32;
        let q = embed(&state, &["timeout no pagamento".to_string()], true).unwrap();
        let cos = |a: &[f32], b: &[f32]| {
            let dot: f32 = a.iter().zip(b).map(|(x, y)| x * y).sum();
            let n = |v: &[f32]| v.iter().map(|x| x * x).sum::<f32>().sqrt();
            dot / (n(a) * n(b))
        };
        let scores: Vec<f32> = docs.iter().map(|d| cos(d, &q[0])).collect();
        eprintln!(
            "dim {} · {:?} por texto · notas {scores:?}",
            q[0].len(),
            per_text
        );
        assert_eq!(q[0].len(), 384);
        assert!(scores[0] > scores[1] && scores[0] > scores[2]);
        assert!(scores[0] >= MIN_SIMILARITY);
    }
}
