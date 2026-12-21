// SPDX-License-Identifier: GPL-3.0-or-later
//! Índice de busca do Hydra Shell.
//!
//! Guarda "documentos" (um comando do histórico, uma resposta HTTP…) e busca por palavra
//! com o FTS5 do SQLite. Um JSON vira um trecho por caminho de texto (`erro.mensagem`,
//! `itens[].cliente`), para o resultado dizer onde a palavra apareceu. Números, datas e
//! booleanos não viram texto de busca. Caminhos de segredo (`*.senha`, `*.token`…) nunca
//! são indexados e chegam mascarados no corpo guardado.
//!
//! O índice fica em memória. Quem usa o crate decide como guardar os documentos
//! ([`Store::export`] / [`Store::import`]); o Hydra Shell guarda cifrado.
//! A busca por significado (vetores) entra depois, em cima da mesma tabela de trechos.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Máscara no lugar de valores secretos.
pub const MASK: &str = "••••";
/// Trechos maiores que isso são cortados antes de indexar.
const MAX_CHUNK: usize = 2000;
/// Texto total indexado por documento.
const MAX_DOC_TEXT: usize = 256 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Doc {
    /// Único por origem (ex.: `historico:42`).
    pub id: String,
    /// `historico`, `http`, `logs`…
    pub source: String,
    pub title: String,
    /// Onde aconteceu: perfil, host, ambiente.
    pub place: String,
    /// Milissegundos desde 1970.
    pub time: u64,
    /// Texto curto mostrado no resultado (o comando, a linha do log).
    pub summary: String,
    /// Corpo completo (JSON já mascarado), para a prévia.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    /// Dados livres da origem (ex.: método e URL da requisição).
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub meta: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub doc: Doc,
    /// 0 a 1, maior é melhor.
    pub score: f64,
    /// Caminho onde a palavra apareceu ("" = resumo/título).
    pub path: String,
    /// Trecho com as palavras marcadas entre `\u{1}` e `\u{2}`.
    pub snippet: String,
    /// Todos os caminhos que bateram, com a nota de cada um.
    pub paths: Vec<(String, f64)>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    #[serde(default)]
    pub sources: Vec<String>,
    /// Só a partir deste instante (ms).
    #[serde(default)]
    pub since: Option<u64>,
    #[serde(default)]
    pub place: Option<String>,
}

pub struct Store {
    conn: Connection,
}

/// Nome de chave que guarda segredo.
pub fn is_secret_key(key: &str) -> bool {
    let k = key.to_lowercase().replace(['-', '_'], "");
    if matches!(k.as_str(), "auth" | "jwt" | "pass" | "pin") {
        return true;
    }
    [
        "senha",
        "password",
        "passwd",
        "pwd",
        "token",
        "secret",
        "segredo",
        "apikey",
        "authorization",
        "cookie",
        "privatekey",
        "chaveprivada",
        "credential",
        "credencial",
        "clientsecret",
    ]
    .iter()
    .any(|s| k.contains(s))
}

/// Valor que é credencial pelo formato, seja qual for a chave: `Bearer x`, `Basic x`, JWT.
pub fn is_secret_value(text: &str) -> bool {
    let t = text.trim();
    let lower = t.to_ascii_lowercase();
    if (lower.starts_with("bearer ") || lower.starts_with("basic ")) && t.len() > 8 {
        return true;
    }
    let parts: Vec<&str> = t.split('.').collect();
    t.starts_with("eyJ")
        && parts.len() == 3
        && parts.iter().all(|p| {
            p.len() >= 4
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        })
}

/// Troca valores de chaves secretas por [`MASK`] (em qualquer profundidade).
pub fn mask_json(value: &mut Value) {
    match value {
        Value::String(s) if is_secret_value(s) => *value = Value::String(MASK.into()),
        Value::String(s) => {
            // JSON dentro de texto (ex.: um eco do corpo enviado): mascara lá dentro também.
            let inner = s.trim_start();
            if (inner.starts_with('{') || inner.starts_with('['))
                && let Ok(mut nested) = serde_json::from_str::<Value>(s)
            {
                mask_json(&mut nested);
                *value = Value::String(nested.to_string());
            }
        }
        Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if is_secret_key(k) && !v.is_null() {
                    *v = Value::String(MASK.into());
                } else {
                    mask_json(v);
                }
            }
        }
        Value::Array(list) => list.iter_mut().for_each(mask_json),
        _ => {}
    }
}

/// Trechos de texto de um JSON, um por caminho (listas viram `[]`).
pub fn json_chunks(value: &Value) -> Vec<(String, String)> {
    fn walk(v: &Value, path: &str, out: &mut Vec<(String, String)>) {
        match v {
            Value::Object(map) => {
                for (k, child) in map {
                    if is_secret_key(k) {
                        continue;
                    }
                    let p = if path.is_empty() {
                        k.clone()
                    } else {
                        format!("{path}.{k}")
                    };
                    walk(child, &p, out);
                }
            }
            Value::Array(list) => {
                let p = format!("{path}[]");
                for child in list {
                    walk(child, &p, out);
                }
            }
            Value::String(s) => {
                let s = s.trim();
                // Datas, números em texto e identificadores longos sem espaço não ajudam a busca.
                if s.is_empty() || s == MASK || looks_like_scalar(s) {
                    return;
                }
                // Junta textos do mesmo caminho (itens de uma lista).
                if let Some(last) = out.iter_mut().rev().find(|(lp, _)| lp == path) {
                    if last.1.len() < MAX_CHUNK {
                        last.1.push('\n');
                        last.1.push_str(s);
                    }
                } else {
                    out.push((path.to_string(), s.to_string()));
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(value, "", &mut out);
    out
}

fn looks_like_scalar(s: &str) -> bool {
    let digits = s.chars().filter(|c| c.is_ascii_digit()).count();
    let date_like = s.len() <= 40
        && digits * 2 >= s.len()
        && s.chars()
            .all(|c| c.is_ascii_digit() || "-:.TZ+/ ".contains(c));
    let opaque = s.len() >= 24
        && !s.contains(char::is_whitespace)
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.=+/".contains(c));
    date_like || opaque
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

impl Store {
    pub fn new() -> rusqlite::Result<Store> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(
            "CREATE TABLE docs (id TEXT PRIMARY KEY, source TEXT NOT NULL, place TEXT NOT NULL,
                                time INTEGER NOT NULL, json TEXT NOT NULL);
             CREATE INDEX docs_source ON docs(source, time);
             CREATE VIRTUAL TABLE chunks USING fts5(
                 doc_id UNINDEXED, path UNINDEXED, text, h UNINDEXED,
                 tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3');
             CREATE TABLE vecs (h TEXT PRIMARY KEY, v BLOB NOT NULL);",
        )?;
        Ok(Store { conn })
    }

    /// Guarda (ou troca) o documento e os trechos dele.
    /// `extra`: trechos a mais (ex.: o corpo JSON já quebrado por caminho).
    pub fn put(&mut self, doc: &Doc, extra: &[(String, String)]) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM chunks WHERE doc_id = ?1", [&doc.id])?;
        tx.execute(
            "INSERT OR REPLACE INTO docs (id, source, place, time, json) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![doc.id, doc.source, doc.place, doc.time as i64, serde_json::to_string(doc).unwrap_or_default()],
        )?;
        let mut budget = MAX_DOC_TEXT;
        let head = format!("{}\n{}", doc.title, doc.summary);
        let all = std::iter::once(("".to_string(), head)).chain(extra.iter().cloned());
        for (path, text) in all {
            if budget == 0 {
                break;
            }
            let text = cut(&text, MAX_CHUNK.min(budget));
            budget -= text.len();
            tx.execute(
                "INSERT INTO chunks (doc_id, path, text, h) VALUES (?1, ?2, ?3, ?4)",
                params![doc.id, path, text, text_hash(text)],
            )?;
        }
        tx.commit()
    }

    /// Guarda uma resposta (ou qualquer JSON): mascara segredos e indexa por caminho.
    pub fn put_json(&mut self, mut doc: Doc, body: &str) -> rusqlite::Result<()> {
        match serde_json::from_str::<Value>(body) {
            Ok(mut value) => {
                mask_json(&mut value);
                let chunks = json_chunks(&value);
                doc.body = Some(serde_json::to_string_pretty(&value).unwrap_or_default());
                self.put(&doc, &chunks)
            }
            Err(_) => {
                let text = cut(body, MAX_DOC_TEXT).to_string();
                doc.body = Some(text.clone());
                self.put(&doc, &[("corpo".to_string(), text)])
            }
        }
    }

    pub fn remove(&mut self, id: &str) -> rusqlite::Result<()> {
        self.conn
            .execute("DELETE FROM chunks WHERE doc_id = ?1", [id])?;
        self.conn.execute("DELETE FROM docs WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Apaga uma origem inteira (ou tudo, com `None`).
    pub fn clear(&mut self, source: Option<&str>) -> rusqlite::Result<()> {
        match source {
            Some(s) => {
                self.conn.execute(
                    "DELETE FROM chunks WHERE doc_id IN (SELECT id FROM docs WHERE source = ?1)",
                    [s],
                )?;
                self.conn
                    .execute("DELETE FROM docs WHERE source = ?1", [s])?;
            }
            None => self
                .conn
                .execute_batch("DELETE FROM chunks; DELETE FROM docs;")?,
        }
        Ok(())
    }

    /// Apaga o que é mais antigo que `before` e, por origem, o que passa de `keep`.
    pub fn prune(&mut self, source: &str, before: u64, keep: usize) -> rusqlite::Result<usize> {
        let ids: Vec<String> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id FROM docs WHERE source = ?1 AND (time < ?2 OR id NOT IN (SELECT id FROM docs WHERE source = ?1 ORDER BY time DESC LIMIT ?3))")?;
            stmt.query_map(params![source, before as i64, keep as i64], |r| r.get(0))?
                .collect::<Result<_, _>>()?
        };
        for id in &ids {
            self.remove(id)?;
        }
        Ok(ids.len())
    }

    /// Quantos documentos há por origem.
    pub fn counts(&self) -> rusqlite::Result<Vec<(String, usize)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT source, COUNT(*) FROM docs GROUP BY source")?;
        stmt.query_map([], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? as usize)))?
            .collect()
    }

    pub fn ids(&self, source: &str) -> rusqlite::Result<Vec<String>> {
        let mut stmt = self.conn.prepare("SELECT id FROM docs WHERE source = ?1")?;
        stmt.query_map([source], |r| r.get(0))?.collect()
    }

    /// Documentos (e trechos extras) de uma origem, para guardar.
    pub fn export(&self, source: &str) -> rusqlite::Result<Vec<Doc>> {
        let mut stmt = self
            .conn
            .prepare("SELECT json FROM docs WHERE source = ?1 ORDER BY time")?;
        let rows: Vec<String> = stmt
            .query_map([source], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        Ok(rows
            .iter()
            .filter_map(|j| serde_json::from_str(j).ok())
            .collect())
    }

    /// Volta documentos guardados com [`Store::export`]; o corpo JSON é reindexado.
    pub fn import(&mut self, docs: Vec<Doc>) -> rusqlite::Result<()> {
        for doc in docs {
            match doc.body.clone() {
                Some(body) => self.put_json(doc, &body)?,
                None => self.put(&doc, &[])?,
            }
        }
        Ok(())
    }

    /// Busca por palavra: todas as palavras precisam aparecer (no começo de uma palavra).
    pub fn search(&self, query: &str, filter: &Filter, limit: usize) -> rusqlite::Result<Vec<Hit>> {
        let terms: Vec<String> = query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .map(|w| format!("\"{}\"*", w.replace('"', "")))
            .collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let fts = terms.join(" ");
        let mut stmt = self.conn.prepare(
            "SELECT c.doc_id, c.path, snippet(chunks, 2, char(1), char(2), '…', 24), bm25(chunks), d.json
               FROM chunks c JOIN docs d ON d.id = c.doc_id
              WHERE chunks MATCH ?1
                AND (?2 = '' OR instr(?2, ',' || d.source || ',') > 0)
                AND d.time >= ?3
                AND (?4 = '' OR d.place = ?4)
              ORDER BY bm25(chunks)
              LIMIT 2000",
        )?;
        let sources = if filter.sources.is_empty() {
            String::new()
        } else {
            format!(",{},", filter.sources.join(","))
        };
        let rows = stmt.query_map(
            params![
                fts,
                sources,
                filter.since.unwrap_or(0) as i64,
                filter.place.clone().unwrap_or_default()
            ],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, f64>(3)?,
                    r.get::<_, String>(4)?,
                ))
            },
        )?;
        let mut hits: Vec<Hit> = Vec::new();
        for row in rows {
            let (id, path, snippet, rank, json) = row?;
            // bm25 é negativo (mais negativo = melhor): vira 0..1.
            let score = (-rank / (1.0 - rank)).clamp(0.0, 1.0);
            if let Some(hit) = hits.iter_mut().find(|h| h.doc.id == id) {
                hit.paths.push((path, score));
                continue;
            }
            let Ok(doc) = serde_json::from_str::<Doc>(&json) else {
                continue;
            };
            hits.push(Hit {
                doc,
                score,
                path: path.clone(),
                snippet,
                paths: vec![(path, score)],
            });
        }
        // Empate (mesma nota) fica com o mais recente.
        hits.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then(b.doc.time.cmp(&a.doc.time))
        });
        hits.truncate(limit);
        Ok(hits)
    }
}

// ── Vetores (busca por significado) ────────────────────────────────────────
//
// Cada trecho de texto tem um vetor, guardado pela impressão (hash) do texto.
// Assim um texto igual em dois lugares, ou um documento reescrito sem mudança,
// não precisa ser calculado de novo.

/// Impressão do texto de um trecho (FNV-1a de 64 bits, em hexadecimal).
pub fn text_hash(text: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in text.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn from_blob(b: &[u8]) -> Vec<f32> {
    b.as_chunks::<4>()
        .0
        .iter()
        .map(|c| f32::from_le_bytes(*c))
        .collect()
}

/// Deixa o vetor com tamanho 1 (aí o produto escalar é o cosseno).
pub fn normalize(v: &mut [f32]) {
    let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if n > 0.0 {
        v.iter_mut().for_each(|x| *x /= n);
    }
}

impl Store {
    /// Textos ainda sem vetor: (impressão, texto).
    pub fn pending_vectors(&self, limit: usize) -> rusqlite::Result<Vec<(String, String)>> {
        let mut stmt = self.conn.prepare(
            "SELECT h, min(text) FROM chunks
              WHERE h NOT IN (SELECT h FROM vecs)
              GROUP BY h LIMIT ?1",
        )?;
        stmt.query_map([limit as i64], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect()
    }

    pub fn pending_count(&self) -> rusqlite::Result<usize> {
        self.conn.query_row(
            "SELECT COUNT(DISTINCT h) FROM chunks WHERE h NOT IN (SELECT h FROM vecs)",
            [],
            |r| r.get::<_, i64>(0).map(|n| n as usize),
        )
    }

    pub fn vector_count(&self) -> rusqlite::Result<usize> {
        self.conn.query_row("SELECT COUNT(*) FROM vecs", [], |r| {
            r.get::<_, i64>(0).map(|n| n as usize)
        })
    }

    pub fn set_vector(&mut self, hash: &str, vector: &[f32]) -> rusqlite::Result<()> {
        let mut v = vector.to_vec();
        normalize(&mut v);
        self.conn.execute(
            "INSERT OR REPLACE INTO vecs (h, v) VALUES (?1, ?2)",
            params![hash, to_blob(&v)],
        )?;
        Ok(())
    }

    /// Apaga os vetores de textos que não existem mais.
    pub fn gc_vectors(&mut self) -> rusqlite::Result<usize> {
        self.conn
            .execute("DELETE FROM vecs WHERE h NOT IN (SELECT h FROM chunks)", [])
    }

    pub fn clear_vectors(&mut self) -> rusqlite::Result<()> {
        self.conn.execute("DELETE FROM vecs", [])?;
        Ok(())
    }

    pub fn export_vectors(&self) -> rusqlite::Result<Vec<(String, Vec<f32>)>> {
        let mut stmt = self.conn.prepare("SELECT h, v FROM vecs")?;
        stmt.query_map([], |r| Ok((r.get(0)?, from_blob(&r.get::<_, Vec<u8>>(1)?))))?
            .collect()
    }

    pub fn import_vectors(&mut self, vectors: &[(String, Vec<f32>)]) -> rusqlite::Result<()> {
        let tx = self.conn.transaction()?;
        for (h, v) in vectors {
            tx.execute(
                "INSERT OR REPLACE INTO vecs (h, v) VALUES (?1, ?2)",
                params![h, to_blob(v)],
            )?;
        }
        tx.commit()
    }

    /// Busca por significado: compara o vetor da pergunta com o de cada trecho.
    /// `min`: semelhança mínima (cosseno) para entrar; a nota vai de 0 a 1 a partir dela.
    pub fn search_vector(
        &self,
        query: &[f32],
        filter: &Filter,
        limit: usize,
        min: f32,
    ) -> rusqlite::Result<Vec<Hit>> {
        let mut q = query.to_vec();
        normalize(&mut q);
        let sources = if filter.sources.is_empty() {
            String::new()
        } else {
            format!(",{},", filter.sources.join(","))
        };
        let mut stmt = self.conn.prepare(
            "SELECT c.doc_id, c.path, c.text, v.v, d.json
               FROM chunks c JOIN vecs v ON v.h = c.h JOIN docs d ON d.id = c.doc_id
              WHERE (?1 = '' OR instr(?1, ',' || d.source || ',') > 0)
                AND d.time >= ?2
                AND (?3 = '' OR d.place = ?3)",
        )?;
        let rows = stmt.query_map(
            params![
                sources,
                filter.since.unwrap_or(0) as i64,
                filter.place.clone().unwrap_or_default()
            ],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, Vec<u8>>(3)?,
                    r.get::<_, String>(4)?,
                ))
            },
        )?;
        let mut hits: Vec<Hit> = Vec::new();
        for row in rows {
            let (id, path, text, blob, json) = row?;
            let v = from_blob(&blob);
            if v.len() != q.len() {
                continue;
            }
            let cos: f32 = v.iter().zip(&q).map(|(a, b)| a * b).sum();
            if cos < min {
                continue;
            }
            let score = f64::from(((cos - min) / (1.0 - min)).clamp(0.0, 1.0));
            let snippet = cut(&text, 240).to_string();
            if let Some(hit) = hits.iter_mut().find(|h| h.doc.id == id) {
                hit.paths.push((path.clone(), score));
                if score > hit.score {
                    hit.score = score;
                    hit.path = path;
                    hit.snippet = snippet;
                }
                continue;
            }
            let Ok(doc) = serde_json::from_str::<Doc>(&json) else {
                continue;
            };
            hits.push(Hit {
                doc,
                score,
                path: path.clone(),
                snippet,
                paths: vec![(path, score)],
            });
        }
        for h in &mut hits {
            h.paths.sort_by(|a, b| b.1.total_cmp(&a.1));
        }
        hits.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then(b.doc.time.cmp(&a.doc.time))
        });
        hits.truncate(limit);
        Ok(hits)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(id: &str, source: &str, title: &str, summary: &str, time: u64) -> Doc {
        Doc {
            id: id.into(),
            source: source.into(),
            title: title.into(),
            place: "prod-api-01".into(),
            time,
            summary: summary.into(),
            body: None,
            meta: Value::Null,
        }
    }

    #[test]
    fn indexes_json_by_path_and_never_secrets() {
        let mut v: Value = serde_json::from_str(
            r#"{"erro":{"codigo":"GATEWAY_TIMEOUT","mensagem":"Gateway não respondeu em 30s"},
                "pedido_id":88,"criado_em":"2026-12-20T16:40:00Z","token":"abc.def.ghi",
                "usuario":{"nome":"Ana","senha":"x"},"itens":[{"descricao":"Camiseta"},{"descricao":"Boné"}]}"#,
        )
        .unwrap();
        let chunks = json_chunks(&v);
        let paths: Vec<&str> = chunks.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(
            paths,
            [
                "erro.codigo",
                "erro.mensagem",
                "usuario.nome",
                "itens[].descricao"
            ]
        );
        assert_eq!(chunks[3].1, "Camiseta\nBoné");
        mask_json(&mut v);
        assert_eq!(v["token"], MASK);
        assert_eq!(v["usuario"]["senha"], MASK);
        let mut echo: Value = serde_json::json!({
            "auth": "Bearer abc123",
            "outro": "eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl",
            "corpo": "{\"token\":\"segredo-xyz\",\"msg\":\"oi\"}"
        });
        mask_json(&mut echo);
        assert_eq!(echo["auth"], MASK);
        assert_eq!(echo["outro"], MASK);
        assert!(!echo["corpo"].as_str().unwrap().contains("segredo-xyz"));
        assert!(echo["corpo"].as_str().unwrap().contains("oi"));
    }

    #[test]
    fn searches_by_word_prefix_without_accents() {
        let mut s = Store::new().unwrap();
        s.put(
            &doc(
                "historico:1",
                "historico",
                "curl no ping de pagamentos",
                "curl -fsS localhost:3000/v1/pagamentos/ping",
                10,
            ),
            &[],
        )
        .unwrap();
        s.put_json(
            Doc {
                meta: serde_json::json!({"method": "POST"}),
                ..doc("http:1", "http", "POST /v1/pagamentos", "200", 20)
            },
            r#"{"erro":{"mensagem":"Gateway não respondeu em 30s"},"senha":"nao deve achar"}"#,
        )
        .unwrap();
        s.put(
            &doc("historico:2", "historico", "ls -la", "ls -la", 30),
            &[],
        )
        .unwrap();

        let hits = s.search("pagam", &Filter::default(), 10).unwrap();
        assert_eq!(hits.len(), 2);
        let hits = s.search("nao respondeu", &Filter::default(), 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "erro.mensagem");
        assert!(hits[0].snippet.contains('\u{1}'));
        assert!(hits[0].doc.body.as_ref().unwrap().contains(MASK));
        assert!(
            s.search("deve achar", &Filter::default(), 10)
                .unwrap()
                .is_empty()
        );
        let only = Filter {
            sources: vec!["historico".into()],
            ..Default::default()
        };
        assert_eq!(s.search("pagamentos", &only, 10).unwrap().len(), 1);
        let since = Filter {
            since: Some(25),
            ..Default::default()
        };
        assert_eq!(s.search("ls", &since, 10).unwrap().len(), 1);
        assert!(
            s.search("\"); DROP TABLE docs; --", &Filter::default(), 10)
                .is_ok()
        );
    }

    #[test]
    fn searches_by_vector_and_reuses_equal_texts() {
        let mut s = Store::new().unwrap();
        s.put_json(
            doc("http:1", "http", "GET /a", "200", 1),
            r#"{"msg":"pagamento recusado"}"#,
        )
        .unwrap();
        s.put_json(
            doc("http:2", "http", "GET /b", "200", 2),
            r#"{"msg":"pagamento recusado"}"#,
        )
        .unwrap();
        let pending = s.pending_vectors(100).unwrap();
        // os títulos mudam, mas o corpo é igual: 3 textos distintos, não 4.
        assert_eq!(pending.len(), 3);
        for (h, text) in &pending {
            let v = if text.contains("pagamento") {
                [1.0, 0.0]
            } else {
                [0.0, 1.0]
            };
            s.set_vector(h, &v).unwrap();
        }
        assert_eq!(s.pending_count().unwrap(), 0);
        let hits = s
            .search_vector(&[0.9, 0.1], &Filter::default(), 10, 0.5)
            .unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].doc.id, "http:2");
        assert_eq!(hits[0].path, "msg");
        s.clear(Some("http")).unwrap();
        assert_eq!(s.gc_vectors().unwrap(), 3);
    }

    #[test]
    fn exports_imports_and_prunes() {
        let mut s = Store::new().unwrap();
        for i in 0..5 {
            s.put_json(
                doc(&format!("http:{i}"), "http", "GET /x", "200", i),
                r#"{"msg":"olá mundo"}"#,
            )
            .unwrap();
        }
        assert_eq!(s.prune("http", 1, 3).unwrap(), 2);
        let saved = s.export("http").unwrap();
        assert_eq!(saved.len(), 3);
        let mut t = Store::new().unwrap();
        t.import(saved).unwrap();
        assert_eq!(t.search("mundo", &Filter::default(), 10).unwrap().len(), 3);
        assert_eq!(t.counts().unwrap(), vec![("http".to_string(), 3)]);
        t.clear(Some("http")).unwrap();
        assert!(
            t.search("mundo", &Filter::default(), 10)
                .unwrap()
                .is_empty()
        );
    }
}
