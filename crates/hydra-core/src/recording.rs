// SPDX-License-Identifier: GPL-3.0-or-later
//! Gravação de sessões no formato asciinema v2.

use anyhow::Result;
use serde::Serialize;
use std::fs::File;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

pub struct Recorder {
    file: File,
    start: Instant,
    pending: Vec<u8>,
}

impl Recorder {
    pub fn create(path: &Path, cols: u16, rows: u16, title: &str) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(path)?;
        let timestamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
        let header = serde_json::json!({
            "version": 2, "width": cols, "height": rows,
            "timestamp": timestamp, "title": title,
        });
        writeln!(file, "{header}")?;
        Ok(Self {
            file,
            start: Instant::now(),
            pending: Vec::new(),
        })
    }

    /// Só a saída é gravada: o que se digita (inclusive senhas) nunca entra.
    pub fn output(&mut self, data: &[u8]) -> Result<()> {
        self.pending.extend_from_slice(data);
        // Não cortar um caractere UTF-8 no meio entre dois blocos.
        let valid = match std::str::from_utf8(&self.pending) {
            Ok(_) => self.pending.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => self.pending.len(),
        };
        if valid == 0 {
            return Ok(());
        }
        let text = String::from_utf8_lossy(&self.pending[..valid]).into_owned();
        self.pending.drain(..valid);
        let line = serde_json::json!([self.start.elapsed().as_secs_f64(), "o", text]);
        writeln!(self.file, "{line}")?;
        Ok(())
    }
}

#[derive(Debug, Serialize)]
pub struct Recording {
    pub title: String,
    pub cols: u16,
    pub rows: u16,
    pub timestamp: u64,
    /// (segundos desde o início, texto)
    pub events: Vec<(f64, String)>,
}

pub fn read(path: &Path) -> Result<Recording> {
    let mut lines = BufReader::new(File::open(path)?).lines();
    let header: serde_json::Value = serde_json::from_str(
        &lines
            .next()
            .ok_or_else(|| anyhow::anyhow!("gravação vazia"))??,
    )?;
    let mut events = Vec::new();
    for line in lines {
        let Ok((time, kind, text)) = serde_json::from_str::<(f64, String, String)>(&line?) else {
            continue;
        };
        if kind == "o" {
            events.push((time, text));
        }
    }
    Ok(Recording {
        title: header["title"].as_str().unwrap_or("").into(),
        cols: header["width"].as_u64().unwrap_or(80) as u16,
        rows: header["height"].as_u64().unwrap_or(24) as u16,
        timestamp: header["timestamp"].as_u64().unwrap_or(0),
        events,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_keeps_split_utf8() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.cast");
        let mut rec = Recorder::create(&path, 80, 24, "t").unwrap();
        let bytes = "ação".as_bytes();
        rec.output(&bytes[..2]).unwrap();
        rec.output(&bytes[2..]).unwrap();
        let back = read(&path).unwrap();
        assert_eq!(
            back.events.iter().map(|e| e.1.as_str()).collect::<String>(),
            "ação"
        );
        assert_eq!(back.cols, 80);
    }
}
