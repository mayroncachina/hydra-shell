// SPDX-License-Identifier: GPL-3.0-or-later
//! Banco embutido: histórico, logs e respostas, com busca por palavra e por significado.

mod embed;
mod redact;

pub use embed::Embedder;
#[cfg(feature = "local-model")]
pub use embed::LocalModel;
pub use redact::{is_sensitive_path, redact_text};

use anyhow::{anyhow, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::{Mutex, Once};

/// historico, log, resposta, gravacao, snippet
pub type Source = String;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Item {
    pub id: i64,
    pub source: Source,
    pub host: String,
    /// Para voltar ao lugar de origem (id da requisição, arquivo da gravação…).
    pub reference: String,
    pub title: String,
    pub text: String,
    /// segundos desde 1970
    pub created: i64,
}

#[derive(Debug, Serialize)]
pub struct PathScore {
    pub path: String,
    pub score: f32,
}

#[derive(Debug, Serialize)]
pub struct Hit {
    pub item: Item,
    pub snippet: String,
    pub score: f32,
    pub why: String,
    pub paths: Vec<PathScore>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub struct Filter {
    pub sources: Vec<String>,
    pub host: String,
    pub since: i64,
    /// Procurar só num caminho JSON, como `erro.mensagem`.
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct Usage {
    pub items: i64,
    pub vectors: i64,
    pub bytes: u64,
}

pub struct Store {
    db: Mutex<Connection>,
}

fn register_vec() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| unsafe {
        // SAFETY: assinatura documentada pelo sqlite-vec para registro como extensão automática.
        type Init = unsafe extern "C" fn(
            *mut rusqlite::ffi::sqlite3,
            *mut *mut std::os::raw::c_char,
            *const rusqlite::ffi::sqlite3_api_routines,
        ) -> std::os::raw::c_int;
        let init =
            std::mem::transmute::<*const (), Init>(sqlite_vec::sqlite3_vec_init as *const ());
        rusqlite::ffi::sqlite3_auto_extension(Some(init));
    });
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS item(
  id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, host TEXT NOT NULL,
  reference TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS item_source ON item(source, created);
CREATE VIRTUAL TABLE IF NOT EXISTS item_fts USING fts5(title, text, content='item', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS item_ai AFTER INSERT ON item BEGIN
  INSERT INTO item_fts(rowid, title, text) VALUES (new.id, new.title, new.text); END;
CREATE TRIGGER IF NOT EXISTS item_ad AFTER DELETE ON item BEGIN
  INSERT INTO item_fts(item_fts, rowid, title, text) VALUES('delete', old.id, old.title, old.text); END;
CREATE TABLE IF NOT EXISTS chunk(
  id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS chunk_item ON chunk(item_id);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
";

/// Um trecho por caminho de texto. Números, datas e booleanos ficam de fora.
pub fn json_chunks(value: &Value) -> Vec<(String, String)> {
    fn walk(value: &Value, path: &str, out: &mut Vec<(String, String)>) {
        if is_sensitive_path(path) || out.len() >= 200 {
            return;
        }
        match value {
            Value::Object(map) => {
                for (k, v) in map {
                    let next = if path.is_empty() {
                        k.clone()
                    } else {
                        format!("{path}.{k}")
                    };
                    walk(v, &next, out);
                }
            }
            Value::Array(list) => {
                let next = format!("{path}[]");
                for v in list {
                    walk(v, &next, out);
                }
            }
            Value::String(s) if s.chars().filter(|c| c.is_alphabetic()).count() >= 3 => {
                let entry = (
                    path.to_string(),
                    redact_text(s).chars().take(1000).collect(),
                );
                if !out.contains(&entry) {
                    out.push(entry);
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(value, "", &mut out);
    out
}

/// Remove do JSON os campos sensíveis antes de qualquer gravação.
fn scrub(value: &mut Value, path: &str) {
    match value {
        Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                let next = if path.is_empty() {
                    k.clone()
                } else {
                    format!("{path}.{k}")
                };
                if is_sensitive_path(&next) {
                    *v = Value::String("••••••".into());
                } else {
                    scrub(v, &next);
                }
            }
        }
        Value::Array(list) => list.iter_mut().for_each(|v| scrub(v, path)),
        Value::String(s) => *s = redact_text(s),
        _ => {}
    }
}

fn bytes(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|f| f.to_le_bytes()).collect()
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        register_vec();
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let db = Connection::open(path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        }
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;")?;
        db.execute_batch(SCHEMA)?;
        Ok(Self { db: Mutex::new(db) })
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().expect("banco")
    }

    /// Grava já sem segredos. O índice vetorial é preenchido depois por `index_pending`.
    pub fn add(&self, mut item: Item) -> Result<i64> {
        match serde_json::from_str::<Value>(&item.text) {
            Ok(mut json) if json.is_object() || json.is_array() => {
                scrub(&mut json, "");
                item.text = serde_json::to_string(&json)?;
            }
            _ => item.text = redact_text(&item.text),
        }
        item.title = redact_text(&item.title);
        let db = self.db();
        db.execute(
            "INSERT INTO item(source, host, reference, title, text, created) VALUES (?1,?2,?3,?4,?5,?6)",
            params![item.source, item.host, item.reference, item.title, item.text, item.created],
        )?;
        Ok(db.last_insert_rowid())
    }

    pub fn recent(&self, source: &str, query: &str, limit: usize) -> Result<Vec<Item>> {
        let db = self.db();
        let mut stmt = db.prepare(
            "SELECT id, source, host, reference, title, text, created FROM item
             WHERE source = ?1 AND (?2 = '' OR instr(lower(title || ' ' || text), lower(?2)) > 0)
             ORDER BY created DESC, id DESC LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![source, query, limit as i64], row_item)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn delete(&self, id: i64) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        remove_items(&tx, "id = ?1", &[&id])?;
        tx.commit()?;
        Ok(())
    }

    /// Mantém só os `keep` mais recentes de uma origem e referência (histórico de requisições).
    pub fn trim(&self, source: &str, keep: u32) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        remove_items(
            &tx,
            "source = ?1 AND id NOT IN (SELECT id FROM item WHERE source = ?1 ORDER BY created DESC, id DESC LIMIT ?2)",
            &[&source, &keep],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn purge_older_than(&self, timestamp: i64) -> Result<usize> {
        let mut db = self.db();
        let tx = db.transaction()?;
        let removed = remove_items(&tx, "created < ?1", &[&timestamp])?;
        tx.commit()?;
        Ok(removed)
    }

    pub fn clear(&self) -> Result<()> {
        let mut db = self.db();
        let tx = db.transaction()?;
        remove_items(&tx, "1 = 1", &[])?;
        tx.commit()?;
        db.execute_batch("VACUUM")?;
        Ok(())
    }

    pub fn export(&self) -> Result<Vec<Item>> {
        let db = self.db();
        let mut stmt = db.prepare(
            "SELECT id, source, host, reference, title, text, created FROM item ORDER BY id",
        )?;
        let rows = stmt.query_map([], row_item)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn usage(&self) -> Result<Usage> {
        let db = self.db();
        let items = db.query_row("SELECT count(*) FROM item", [], |r| r.get(0))?;
        let has_vectors = table_exists(&db, "vectors")?;
        let vectors = if has_vectors {
            db.query_row("SELECT count(*) FROM vectors", [], |r| r.get(0))?
        } else {
            0
        };
        let size: i64 = db.query_row(
            "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()",
            [],
            |r| r.get(0),
        )?;
        Ok(Usage {
            items,
            vectors,
            bytes: size as u64,
        })
    }

    fn ensure_vectors(&self, dim: usize) -> Result<()> {
        let db = self.db();
        let stored: Option<String> = db
            .query_row("SELECT value FROM meta WHERE key = 'dim'", [], |r| r.get(0))
            .optional()?;
        if stored.as_deref() != Some(&dim.to_string()) {
            // Trocar de modelo invalida os vetores antigos.
            db.execute_batch(&format!(
                "DROP TABLE IF EXISTS vectors; DELETE FROM chunk;
                 CREATE VIRTUAL TABLE vectors USING vec0(chunk_id INTEGER PRIMARY KEY, embedding float[{dim}] distance_metric=cosine);
                 INSERT OR REPLACE INTO meta(key, value) VALUES ('dim', '{dim}');"
            ))?;
        }
        Ok(())
    }

    pub fn reset_index(&self) -> Result<()> {
        let db = self.db();
        db.execute_batch(
            "DROP TABLE IF EXISTS vectors; DELETE FROM chunk; DELETE FROM meta WHERE key = 'dim';",
        )?;
        Ok(())
    }

    /// Indexa até `limit` itens ainda sem vetor. Devolve quantos processou.
    pub fn index_pending(&self, embedder: &dyn Embedder, limit: usize) -> Result<usize> {
        self.ensure_vectors(embedder.dimensions())?;
        let pending: Vec<Item> = {
            let db = self.db();
            let mut stmt = db.prepare(
                "SELECT id, source, host, reference, title, text, created FROM item
                 WHERE id NOT IN (SELECT item_id FROM chunk) ORDER BY id LIMIT ?1",
            )?;
            let rows = stmt.query_map([limit as i64], row_item)?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        for item in &pending {
            let mut chunks = match serde_json::from_str::<Value>(&item.text) {
                Ok(json) if json.is_object() || json.is_array() => json_chunks(&json),
                _ => vec![(String::new(), item.text.chars().take(2000).collect())],
            };
            if chunks.is_empty() {
                chunks.push((String::new(), item.title.clone()));
            }
            let texts: Vec<String> = chunks.iter().map(|c| c.1.clone()).collect();
            // Fora do lock: gerar vetores é lento.
            let vectors = embedder.embed_documents(&texts)?;
            let mut db = self.db();
            let tx = db.transaction()?;
            for ((path, text), vector) in chunks.iter().zip(vectors) {
                tx.execute(
                    "INSERT INTO chunk(item_id, path, text) VALUES (?1, ?2, ?3)",
                    params![item.id, path, text],
                )?;
                tx.execute(
                    "INSERT INTO vectors(chunk_id, embedding) VALUES (?1, ?2)",
                    params![tx.last_insert_rowid(), bytes(&vector)],
                )?;
            }
            tx.commit()?;
        }
        Ok(pending.len())
    }

    pub fn search_words(&self, query: &str, filter: &Filter, limit: usize) -> Result<Vec<Hit>> {
        // Cada palavra vira um termo literal com prefixo: a sintaxe do FTS5 não vaza para o usuário.
        let terms: Vec<String> = query
            .split_whitespace()
            .map(|t| format!("\"{}\"*", t.replace('"', "\"\"")))
            .collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let db = self.db();
        let mut stmt = db.prepare(
            "SELECT i.id, i.source, i.host, i.reference, i.title, i.text, i.created,
                    snippet(item_fts, -1, '', '', '…', 24), bm25(item_fts)
             FROM item_fts JOIN item i ON i.id = item_fts.rowid
             WHERE item_fts MATCH ?1 ORDER BY bm25(item_fts) LIMIT 500",
        )?;
        let rows = stmt.query_map([terms.join(" ")], |r| {
            Ok(Hit {
                item: row_item(r)?,
                snippet: r.get(7)?,
                score: (-r.get::<_, f64>(8)?) as f32,
                why: "contém as palavras buscadas".into(),
                paths: Vec::new(),
            })
        })?;
        let mut out = Vec::new();
        for hit in rows {
            let hit = hit?;
            if matches(&hit.item, filter) {
                out.push(hit);
                if out.len() == limit {
                    break;
                }
            }
        }
        Ok(out)
    }

    pub fn search_meaning(
        &self,
        embedder: &dyn Embedder,
        query: &str,
        filter: &Filter,
        limit: usize,
    ) -> Result<Vec<Hit>> {
        self.ensure_vectors(embedder.dimensions())?;
        let vector = embedder.embed_query(query)?;
        let db = self.db();
        let mut stmt = db.prepare(
            "SELECT c.item_id, c.path, c.text, v.distance FROM
               (SELECT chunk_id, distance FROM vectors WHERE embedding MATCH ?1 AND k = 400) v
             JOIN chunk c ON c.id = v.chunk_id ORDER BY v.distance",
        )?;
        let rows = stmt.query_map([bytes(&vector)], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, f64>(3)?,
            ))
        })?;
        let mut hits: Vec<Hit> = Vec::new();
        for row in rows {
            let (id, path, text, distance) = row?;
            if !filter.path.is_empty() && path != filter.path {
                continue;
            }
            let score = 1.0 - distance as f32;
            if let Some(hit) = hits.iter_mut().find(|h| h.item.id == id) {
                if !path.is_empty() && !hit.paths.iter().any(|p| p.path == path) {
                    hit.paths.push(PathScore { path, score });
                }
                continue;
            }
            if hits.len() == limit {
                continue;
            }
            let item = db.query_row(
                "SELECT id, source, host, reference, title, text, created FROM item WHERE id = ?1",
                [id],
                row_item,
            )?;
            if !matches(&item, filter) {
                continue;
            }
            let why = if path.is_empty() {
                "texto com significado parecido".to_string()
            } else {
                format!("o campo {path} tem significado parecido")
            };
            let paths = if path.is_empty() {
                Vec::new()
            } else {
                vec![PathScore { path, score }]
            };
            hits.push(Hit {
                item,
                snippet: text.chars().take(240).collect(),
                score,
                why,
                paths,
            });
        }
        Ok(hits)
    }
}

fn matches(item: &Item, f: &Filter) -> bool {
    (f.sources.is_empty() || f.sources.contains(&item.source))
        && (f.host.is_empty() || item.host == f.host)
        && item.created >= f.since
}

fn row_item(r: &rusqlite::Row<'_>) -> rusqlite::Result<Item> {
    Ok(Item {
        id: r.get(0)?,
        source: r.get(1)?,
        host: r.get(2)?,
        reference: r.get(3)?,
        title: r.get(4)?,
        text: r.get(5)?,
        created: r.get(6)?,
    })
}

fn table_exists(db: &Connection, name: &str) -> Result<bool> {
    Ok(db
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE name = ?1",
            [name],
            |_| Ok(()),
        )
        .optional()?
        .is_some())
}

fn remove_items(db: &Connection, condition: &str, args: &[&dyn rusqlite::ToSql]) -> Result<usize> {
    let ids = format!("SELECT id FROM item WHERE {condition}");
    let chunks = format!("SELECT id FROM chunk WHERE item_id IN ({ids})");
    if table_exists(db, "vectors").map_err(|e| anyhow!(e))? {
        db.execute(
            &format!("DELETE FROM vectors WHERE chunk_id IN ({chunks})"),
            args,
        )?;
    }
    db.execute(&format!("DELETE FROM chunk WHERE item_id IN ({ids})"), args)?;
    Ok(db.execute(&format!("DELETE FROM item WHERE {condition}"), args)?)
}

#[cfg(test)]
mod tests;
