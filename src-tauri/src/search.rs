// SPDX-License-Identifier: GPL-3.0-or-later
//! Busca inteligente: junta o histórico de comandos e as respostas HTTP num índice
//! (`hydra-store`) e busca por palavra.
//!
//! Dos logs de container entram só as linhas de aviso e erro, já mascaradas.
//!
//! O índice vive em memória. As respostas HTTP e os logs indexados são guardados em `busca.dat`,
//! cifradas com a mesma chave do histórico (no cofre do sistema), para nada sensível
//! ficar em texto puro no disco. O histórico não é copiado: o índice lê o próprio histórico.

use crate::config::config_dir;
use crate::history::{self, HistoryState};
use hydra_store::{Doc, Filter, Hit, Store};
use regex::Regex;
use serde::Serialize;
use std::sync::{LazyLock, Mutex};

const FILE: &str = "busca.dat";
/// Retenção das respostas HTTP.
const RETENTION_DAYS: u64 = 90;
const KEEP_HTTP: usize = 500;
/// Linhas de log guardadas, no máximo (as mais novas ficam).
const KEEP_LOGS: usize = 5000;
/// Tamanho de uma linha de log no índice.
const MAX_LOG_LINE: usize = 500;
/// Origens guardadas no disco (o resto o índice relê de onde vem).
const SAVED: [&str; 2] = ["http", "logs"];
/// Corpo guardado por resposta.
const MAX_BODY: usize = 64 * 1024;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;

struct Index {
    store: Store,
    /// Muda quando o histórico muda: (quantidade, último id, última hora).
    history_sig: (usize, u64, u64),
    /// Muda quando o snippets.toml muda (hash do conteúdo).
    snippets_sig: u64,
    /// Tamanho de cada gravação já indexada.
    recordings: std::collections::HashMap<String, u64>,
}

#[derive(Default)]
pub struct SearchState(Mutex<Option<Index>>);

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn load() -> Result<Index, String> {
    let mut store = Store::new().map_err(|e| e.to_string())?;
    if let Ok(data) = std::fs::read(config_dir().join(FILE)) {
        let docs = history::key()
            .and_then(|k| history::open(&k, &data))
            .and_then(|plain| {
                serde_json::from_slice::<Vec<Doc>>(&plain).map_err(|e| e.to_string())
            });
        match docs {
            Ok(docs) => store.import(docs).map_err(|e| e.to_string())?,
            Err(e) => eprintln!("busca: {e}"),
        }
    }
    Ok(Index {
        store,
        history_sig: (0, 0, 0),
        snippets_sig: 0,
        recordings: Default::default(),
    })
}

fn save(index: &Index) -> Result<(), String> {
    let mut docs = Vec::new();
    for source in SAVED {
        docs.extend(index.store.export(source).map_err(|e| e.to_string())?);
    }
    let plain = serde_json::to_vec(&docs).map_err(|e| e.to_string())?;
    let data = history::seal(&history::key()?, &plain)?;
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(FILE)).map_err(|e| e.to_string())
}

fn with<T>(
    state: &SearchState,
    f: impl FnOnce(&mut Index) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state.0.lock().unwrap();
    if guard.is_none() {
        *guard = Some(load()?);
    }
    f(guard.as_mut().unwrap())
}

/// Põe o histórico no índice, se ele mudou desde a última busca.
fn sync_history(index: &mut Index, history: &HistoryState) -> Result<(), String> {
    let entries = history::snapshot(history);
    let sig = (
        entries.len(),
        entries.last().map_or(0, |e| e.id),
        entries.last().map_or(0, |e| e.time),
    );
    if sig == index.history_sig {
        return Ok(());
    }
    let store = &mut index.store;
    store.clear(Some("historico")).map_err(|e| e.to_string())?;
    for e in entries {
        let doc = Doc {
            id: format!("historico:{}", e.id),
            source: "historico".into(),
            title: e.command.clone(),
            place: e.place,
            time: e.time,
            summary: String::new(),
            body: None,
            meta: serde_json::json!({ "icon": e.icon, "favorite": e.favorite }),
        };
        store.put(&doc, &[]).map_err(|e| e.to_string())?;
    }
    index.history_sig = sig;
    Ok(())
}

/// Põe os snippets no índice, se o arquivo mudou. Os valores das variáveis não são
/// guardados nos snippets, então nada sensível entra aqui.
fn sync_snippets(index: &mut Index) -> Result<(), String> {
    use std::hash::{Hash, Hasher};
    let snippets = crate::snippets::snippets_list().unwrap_or_default();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    for s in &snippets {
        (
            &s.id,
            &s.name,
            &s.command,
            &s.group,
            &s.description,
            s.last_used,
        )
            .hash(&mut hasher);
    }
    let sig = hasher.finish() | 1;
    if sig == index.snippets_sig {
        return Ok(());
    }
    let store = &mut index.store;
    store.clear(Some("snippets")).map_err(|e| e.to_string())?;
    for s in snippets {
        let doc = Doc {
            id: format!("snippets:{}", s.id),
            source: "snippets".into(),
            title: s.name.clone(),
            place: if s.group.is_empty() {
                "Sem grupo".into()
            } else {
                s.group.clone()
            },
            time: s.last_used,
            summary: s.command.clone(),
            body: None,
            meta: serde_json::json!({ "id": s.id, "uses": s.uses }),
        };
        let extra: Vec<(String, String)> = (!s.description.is_empty())
            .then(|| ("descrição".to_string(), s.description.clone()))
            .into_iter()
            .collect();
        store.put(&doc, &extra).map_err(|e| e.to_string())?;
    }
    index.snippets_sig = sig;
    Ok(())
}

/// Põe as gravações no índice: título, host e os comandos marcados (com o segundo de
/// cada um, para abrir no ponto exato). O que a tela mostrou não entra.
fn sync_recordings(index: &mut Index) -> Result<(), String> {
    let found = crate::recording::for_search(&index.recordings);
    let store = &mut index.store;
    let present: std::collections::HashSet<&str> =
        found.iter().map(|(info, _)| info.id.as_str()).collect();
    for id in index.recordings.keys() {
        if !present.contains(id.as_str()) {
            store
                .remove(&format!("gravacoes:{id}"))
                .map_err(|e| e.to_string())?;
        }
    }
    index
        .recordings
        .retain(|id, _| present.contains(id.as_str()));
    for (info, marks) in found {
        let Some(marks) = marks else { continue };
        let title = if info.title.is_empty() {
            info.host.clone()
        } else {
            info.title.clone()
        };
        let doc = Doc {
            id: format!("gravacoes:{}", info.id),
            source: "gravacoes".into(),
            title,
            place: info.host.clone(),
            time: info.started * 1000,
            summary: marks
                .iter()
                .take(5)
                .map(|m| m.1.as_str())
                .collect::<Vec<_>>()
                .join(" · "),
            body: None,
            meta: serde_json::json!({
                "id": info.id,
                "icon": info.icon,
                "duration": info.duration,
                "marks": marks,
            }),
        };
        let extra: Vec<(String, String)> = marks
            .iter()
            .map(|(t, label)| (format!("{t:.1}"), label.clone()))
            .collect();
        store.put(&doc, &extra).map_err(|e| e.to_string())?;
        index.recordings.insert(info.id, info.size);
    }
    Ok(())
}

fn cut(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Guarda uma resposta HTTP no índice. `url` é a da requisição, com as `{{variáveis}}`
/// ainda sem trocar (assim nenhum segredo entra no índice).
#[allow(clippy::too_many_arguments)]
pub fn record_http(
    state: &SearchState,
    // Coleção e chave da requisição, para abrir a mesma depois.
    (collection, key): (&str, &str),
    title: &str,
    method: &str,
    url: &str,
    environment: Option<&str>,
    status: u16,
    time_ms: u64,
    body: &str,
) {
    let result = with(state, |index| {
        let time = now();
        let doc = Doc {
            id: format!("http:{time}"),
            source: "http".into(),
            title: if title.is_empty() {
                format!("{method} {url}")
            } else {
                title.to_string()
            },
            place: environment.unwrap_or("sem ambiente").to_string(),
            time,
            summary: format!("{method} {url} · {status}"),
            body: None,
            meta: serde_json::json!({
                "method": method,
                "url": url,
                "status": status,
                "timeMs": time_ms,
                "collection": collection,
                "key": key,
            }),
        };
        index
            .store
            .put_json(doc, cut(body, MAX_BODY))
            .map_err(|e| e.to_string())?;
        index
            .store
            .prune(
                "http",
                time.saturating_sub(RETENTION_DAYS * DAY_MS),
                KEEP_HTTP,
            )
            .map_err(|e| e.to_string())?;
        save(index)
    });
    if let Err(e) = result {
        eprintln!("busca: não indexou a resposta: {e}");
    }
}

#[derive(Serialize)]
pub struct SearchResult {
    hits: Vec<Hit>,
    /// Itens indexados por origem.
    counts: Vec<(String, usize)>,
}

#[tauri::command(async)]
pub fn search_query(
    app: tauri::AppHandle,
    state: tauri::State<'_, SearchState>,
    history: tauri::State<'_, HistoryState>,
    query: String,
    filter: Filter,
    limit: Option<usize>,
    meaning: Option<bool>,
) -> Result<SearchResult, String> {
    let limit = limit.unwrap_or(100).min(500);
    // `status>=500`, `pago=true`: filtros por campo; o resto é o texto da busca.
    let (text, conds) = hydra_store::parse_conditions(&query);
    // O vetor da pergunta é calculado antes, sem segurar o índice.
    let vector = match meaning {
        Some(true) if !text.trim().is_empty() => {
            with(&state, |index| {
                sync_history(index, &history)?;
                sync_snippets(index)?;
                sync_recordings(index)
            })?;
            Some(crate::semantic::query_vector(&app, text.trim())?)
        }
        _ => None,
    };
    let result = with(&state, |index| {
        sync_history(index, &history)?;
        sync_snippets(index)?;
        sync_recordings(index)?;
        let store = &index.store;
        let find = |text: &str, limit: usize| match &vector {
            Some(v) => store.search_vector(v, &filter, limit, crate::semantic::min_similarity()),
            None => store.search(text, &filter, limit),
        };
        let hits = if conds.is_empty() {
            find(&query, limit)
        } else {
            let allowed = store.matching(&conds).map_err(|e| e.to_string())?;
            let mut hits = if text.trim().is_empty() {
                store.docs_in(&allowed, &filter, limit)
            } else {
                find(&text, 2000).map(|mut h| {
                    h.retain(|hit| allowed.contains(&hit.doc.id));
                    h.truncate(limit);
                    h
                })
            }
            .map_err(|e| e.to_string())?;
            // Nada com o filtro (ex.: `NODE_ENV=production` no histórico): busca o texto inteiro.
            if hits.is_empty() && vector.is_none() {
                hits = store
                    .search(&query, &filter, limit)
                    .map_err(|e| e.to_string())?;
            }
            Ok(hits)
        }
        .map_err(|e| e.to_string())?;
        let counts = index.store.counts().map_err(|e| e.to_string())?;
        Ok(SearchResult { hits, counts })
    });
    // Textos novos (histórico, respostas) ganham vetor em segundo plano.
    crate::semantic::index_in_background(&app);
    result
}

/// Apaga as respostas HTTP indexadas (o histórico tem a tela dele).
#[tauri::command]
pub fn search_clear(state: tauri::State<'_, SearchState>) -> Result<(), String> {
    with(&state, |index| {
        for source in SAVED {
            index.store.clear(Some(source)).map_err(|e| e.to_string())?;
        }
        save(index)
    })
}

// ── Logs ───────────────────────────────────────────────────────────────────

static ANSI: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\x1b\[[0-?]*[ -/]*[@-\x7e]|\x1b\][^\x07]*\x07|[\x00-\x08\x0b-\x1f\x7f]").unwrap()
});
static LOG_ERROR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(fatal|panic|critical|crit|error|erro|err|exception|falha|failed|failure|traceback)\b").unwrap()
});
static LOG_WARN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(warn|warning|aviso|deprecated)\b").unwrap());

/// Linha de log que vale indexar: sem cores, mascarada, com o nível ("erro" ou "aviso").
fn log_line(raw: &str) -> Option<(&'static str, String)> {
    let plain = ANSI.replace_all(raw, "");
    let text = cut(plain.trim(), MAX_LOG_LINE);
    let level = if LOG_ERROR.is_match(text) {
        "erro"
    } else if LOG_WARN.is_match(text) {
        "aviso"
    } else {
        return None;
    };
    history::prepare(text).map(|t| (level, t))
}

fn text_hash(text: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    text.hash(&mut h);
    h.finish()
}

/// Guarda as linhas de aviso e erro de uma aba de logs. Linha repetida (o `--tail` mostra
/// de novo ao reabrir) troca a anterior. Volta quantas entraram.
#[tauri::command(async)]
pub fn search_record_log(
    state: tauri::State<'_, SearchState>,
    container: String,
    place: String,
    lines: Vec<String>,
) -> Result<usize, String> {
    let container = cut(container.trim(), 200).to_string();
    let place = cut(place.trim(), 200).to_string();
    let found: Vec<_> = lines.iter().take(500).filter_map(|l| log_line(l)).collect();
    if found.is_empty() {
        return Ok(0);
    }
    with(&state, |index| {
        let time = now();
        for (level, line) in &found {
            let doc = Doc {
                id: format!(
                    "logs:{:016x}",
                    text_hash(&format!("{place}\n{container}\n{line}"))
                ),
                source: "logs".into(),
                title: line.clone(),
                place: place.clone(),
                time,
                summary: format!("{level} · {container}"),
                body: None,
                meta: serde_json::json!({ "container": container, "level": level }),
            };
            index.store.put(&doc, &[]).map_err(|e| e.to_string())?;
        }
        index
            .store
            .prune(
                "logs",
                time.saturating_sub(RETENTION_DAYS * DAY_MS),
                KEEP_LOGS,
            )
            .map_err(|e| e.to_string())?;
        save(index)
    })?;
    Ok(found.len())
}

/// Refaz o índice: relê histórico, snippets e gravações, recorta de novo as respostas
/// guardadas e solta os vetores que ninguém usa (os que faltam são feitos em segundo plano).
#[tauri::command(async)]
pub fn search_reindex(
    app: tauri::AppHandle,
    state: tauri::State<'_, SearchState>,
    history: tauri::State<'_, HistoryState>,
) -> Result<Vec<(String, usize)>, String> {
    let counts = with(&state, |index| {
        let mut kept = Vec::new();
        for source in SAVED {
            kept.extend(index.store.export(source).map_err(|e| e.to_string())?);
        }
        index.store.clear(None).map_err(|e| e.to_string())?;
        index.store.import(kept).map_err(|e| e.to_string())?;
        index.history_sig = (0, 0, 0);
        index.snippets_sig = 0;
        index.recordings.clear();
        sync_history(index, &history)?;
        sync_snippets(index)?;
        sync_recordings(index)?;
        index.store.gc_vectors().map_err(|e| e.to_string())?;
        save(index)?;
        index.store.counts().map_err(|e| e.to_string())
    })?;
    crate::semantic::index_in_background(&app);
    Ok(counts)
}

/// Grava o que está indexado num arquivo JSON escolhido pela pessoa. Os corpos já
/// estão mascarados (senhas e tokens nunca entram no índice). Volta quantos itens.
#[tauri::command(async)]
pub fn search_export(
    state: tauri::State<'_, SearchState>,
    history: tauri::State<'_, HistoryState>,
    path: String,
) -> Result<usize, String> {
    let docs = with(&state, |index| {
        sync_history(index, &history)?;
        sync_snippets(index)?;
        sync_recordings(index)?;
        let mut docs = Vec::new();
        for (source, _) in index.store.counts().map_err(|e| e.to_string())? {
            docs.extend(index.store.export(&source).map_err(|e| e.to_string())?);
        }
        Ok(docs)
    })?;
    let json = serde_json::to_vec_pretty(&serde_json::json!({
        "formato": "hydra-busca",
        "versao": 1,
        "exportadoEm": now(),
        "itens": docs,
    }))
    .map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("{path}: {e}"))?;
    Ok(docs.len())
}

/// Acesso ao índice para outros módulos (ex.: a busca por significado).
pub fn with_store<T>(
    state: &SearchState,
    f: impl FnOnce(&mut Store) -> Result<T, String>,
) -> Result<T, String> {
    with(state, |index| f(&mut index.store))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_warning_and_error_log_lines() {
        assert_eq!(log_line("GET /saude 200 3ms"), None);
        assert_eq!(log_line("   "), None);
        let (level, text) = log_line("\x1b[31mERROR\x1b[0m conexão com o banco caiu").unwrap();
        assert_eq!(level, "erro");
        assert_eq!(text, "ERROR conexão com o banco caiu");
        assert_eq!(log_line("WARN pool quase cheio").unwrap().0, "aviso");
        // Senha na linha de log não entra no índice.
        let (_, text) = log_line("error: falhou login password=segredo123").unwrap();
        assert!(!text.contains("segredo123"), "{text}");
        // Linha comprida é cortada.
        let long = format!("error {}", "x".repeat(2000));
        assert!(log_line(&long).unwrap().1.len() <= MAX_LOG_LINE);
    }
}
