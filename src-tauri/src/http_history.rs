// SPDX-License-Identifier: GPL-3.0-or-later
//! Histórico das requisições enviadas: as últimas por coleção, com a resposta
//! (cortada), para reenviar e comparar. Fica cifrado com a chave do histórico,
//! porque respostas e cabeçalhos podem ter tokens.

use crate::requests::HttpRequest;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

const FILE: &str = ".historico.dat";
/// Mais que isso por coleção, mesmo que o config.toml peça.
pub const MAX_PER_COLLECTION: usize = 5000;
/// Quanto do corpo da resposta fica guardado.
const MAX_STORED_BODY: usize = 64 * 1024;

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    /// Milissegundos desde 1970.
    pub at: u64,
    /// Coleção da requisição; vazio quando não era de nenhuma.
    pub collection: String,
    pub request_id: String,
    pub name: String,
    pub method: String,
    /// Endereço como foi escrito (com `{{variáveis}}`).
    pub url: String,
    /// Endereço final, já resolvido.
    pub final_url: String,
    pub environment: Option<String>,
    /// O ambiente era de produção.
    pub production: bool,
    pub status: Option<u16>,
    pub status_text: String,
    pub error: Option<String>,
    pub time_ms: u64,
    pub size: usize,
    pub headers: Vec<(String, String)>,
    pub body: String,
    /// O corpo guardado é só o começo da resposta.
    pub body_cut: bool,
    /// A requisição como estava, para reenviar.
    pub request: HttpRequest,
}

fn path() -> std::path::PathBuf {
    crate::requests::dir().join(FILE)
}

fn load() -> Result<Vec<HistoryEntry>, String> {
    let Ok(data) = std::fs::read(path()) else {
        return Ok(Vec::new());
    };
    let plain = crate::history::open(&crate::history::key()?, &data)?;
    serde_json::from_slice(&plain).map_err(|e| e.to_string())
}

fn store(list: &[HistoryEntry]) -> Result<(), String> {
    let plain = serde_json::to_vec(list).map_err(|e| e.to_string())?;
    let data = crate::history::seal(&crate::history::key()?, &plain)?;
    std::fs::create_dir_all(crate::requests::dir()).map_err(|e| e.to_string())?;
    let tmp = path().with_extension("tmp");
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path()).map_err(|e| e.to_string())
}

/// Corta o corpo num limite de caractere.
pub fn cut_body(body: &str) -> (String, bool) {
    if body.len() <= MAX_STORED_BODY {
        return (body.to_string(), false);
    }
    let mut end = MAX_STORED_BODY;
    while !body.is_char_boundary(end) {
        end -= 1;
    }
    (body[..end].to_string(), true)
}

/// Junta a entrada e deixa só as últimas `limit` de cada coleção.
pub fn push(list: &mut Vec<HistoryEntry>, entry: HistoryEntry, limit: usize) {
    let collection = entry.collection.clone();
    list.push(entry);
    let count = list.iter().filter(|e| e.collection == collection).count();
    if count > limit {
        let mut extra = count - limit;
        list.retain(|e| {
            if extra > 0 && e.collection == collection {
                extra -= 1;
                false
            } else {
                true
            }
        });
    }
}

/// Guarda uma entrada. Falha de disco não atrapalha o envio: só vai para o log.
/// Guarda o envio; `limit` por coleção (0 = não guarda nada).
pub fn record(entry: HistoryEntry, limit: usize) {
    if limit == 0 {
        return;
    }
    let _guard = LOCK.lock().unwrap();
    let result = load().and_then(|mut list| {
        push(&mut list, entry, limit.min(MAX_PER_COLLECTION));
        store(&list)
    });
    if let Err(e) = result {
        eprintln!("histórico de requisições não gravado: {e}");
    }
}

/// Mais novas primeiro.
#[tauri::command]
pub fn req_history_list() -> Result<Vec<HistoryEntry>, String> {
    let _guard = LOCK.lock().unwrap();
    let mut list = load()?;
    list.reverse();
    Ok(list)
}

/// Apaga o histórico de uma coleção, ou tudo quando `collection` é `None`.
#[tauri::command]
pub fn req_history_clear(collection: Option<String>) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap();
    match collection {
        None => {
            let _ = std::fs::remove_file(path());
            Ok(())
        }
        Some(c) => {
            let mut list = load()?;
            list.retain(|e| e.collection != c);
            store(&list)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(collection: &str, id: &str) -> HistoryEntry {
        HistoryEntry {
            id: id.into(),
            at: 0,
            collection: collection.into(),
            request_id: String::new(),
            name: String::new(),
            method: "GET".into(),
            url: String::new(),
            final_url: String::new(),
            environment: None,
            production: false,
            status: Some(200),
            status_text: String::new(),
            error: None,
            time_ms: 0,
            size: 0,
            headers: Vec::new(),
            body: String::new(),
            body_cut: false,
            request: serde_json::from_value(serde_json::json!({"method": "GET", "url": "x"}))
                .unwrap(),
        }
    }

    #[test]
    fn keeps_the_last_ones_per_collection() {
        let mut list = Vec::new();
        for i in 0..5 {
            push(&mut list, entry("a", &format!("a{i}")), 3);
        }
        push(&mut list, entry("b", "b0"), 3);
        let ids: Vec<_> = list.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, ["a2", "a3", "a4", "b0"]);
    }

    #[test]
    fn cuts_body_on_char_boundary() {
        let big = "é".repeat(MAX_STORED_BODY);
        let (cut, was_cut) = cut_body(&big);
        assert!(was_cut);
        assert!(cut.len() <= MAX_STORED_BODY);
        assert_eq!(cut_body("curto"), ("curto".to_string(), false));
    }
}
