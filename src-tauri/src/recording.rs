// SPDX-License-Identifier: GPL-3.0-or-later
//! Gravação de sessões no formato asciicast v2 (o do asciinema).
//!
//! Grava só o que a sessão mostra na tela, com o tempo de cada pedaço, as
//! mudanças de tamanho e marcas nos comandos. O que se digita não entra: uma
//! senha que o servidor não ecoa não aparece na gravação.
//! Os arquivos ficam em `<pasta de configuração>/gravacoes/<id>.cast`.
//!
//! Comandos: `recording_start`, `recording_stop`, `recording_mark`, `recording_list`,
//! `recording_read`, `recording_delete`, `recording_export`.

use crate::config::SettingsState;
use crate::pty::Sessions;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

/// Uma gravação para sozinha ao passar disso (saída sem fim não enche o disco).
const MAX_FILE: u64 = 500 * 1024 * 1024;
/// Maior gravação que a tela abre para assistir.
const MAX_READ: u64 = 100 * 1024 * 1024;

struct Recorder {
    id: String,
    file: BufWriter<File>,
    start: Instant,
    last_flush: Instant,
    /// Fim de um caractere UTF-8 que ainda não chegou inteiro.
    carry: Vec<u8>,
    written: u64,
}

impl Recorder {
    fn event(&mut self, kind: &str, data: &str) -> std::io::Result<()> {
        let t = (self.start.elapsed().as_secs_f64() * 1000.0).round() / 1000.0;
        let line = serde_json::to_string(&(t, kind, data)).map_err(std::io::Error::other)?;
        self.file.write_all(line.as_bytes())?;
        self.file.write_all(b"\n")?;
        self.written += line.len() as u64 + 1;
        if self.last_flush.elapsed() > Duration::from_secs(1) {
            self.file.flush()?;
            self.last_flush = Instant::now();
        }
        if self.written > MAX_FILE {
            return Err(std::io::Error::other("gravação grande demais"));
        }
        Ok(())
    }

    fn output(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        let mut data = std::mem::take(&mut self.carry);
        data.extend_from_slice(bytes);
        let cut = match std::str::from_utf8(&data) {
            Ok(_) => data.len(),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => data.len(),
        };
        self.carry = data.split_off(cut);
        if data.is_empty() {
            return Ok(());
        }
        self.event("o", &String::from_utf8_lossy(&data))
    }

    fn finish(mut self) {
        if !self.carry.is_empty() {
            let rest = String::from_utf8_lossy(&std::mem::take(&mut self.carry)).into_owned();
            let _ = self.event("o", &rest);
        }
        let _ = self.file.flush();
    }
}

/// Gravações em andamento, pela sessão.
fn active() -> &'static Mutex<HashMap<String, Recorder>> {
    static ACTIVE: OnceLock<Mutex<HashMap<String, Recorder>>> = OnceLock::new();
    ACTIVE.get_or_init(Default::default)
}

fn folder() -> PathBuf {
    crate::config::config_dir().join("gravacoes")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn path_of(id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("gravação inválida".into());
    }
    Ok(folder().join(format!("{id}.cast")))
}

/// Saída da sessão `session` (chamado pelo envio para a tela).
pub fn feed(session: &str, bytes: &[u8]) {
    let mut map = active().lock().unwrap();
    let Some(rec) = map.get_mut(session) else {
        return;
    };
    if rec.output(bytes).is_err()
        && let Some(rec) = map.remove(session)
    {
        rec.finish();
    }
}

/// A sessão mudou de tamanho.
pub fn resize(session: &str, cols: u16, rows: u16) {
    if let Some(rec) = active().lock().unwrap().get_mut(session) {
        let _ = rec.event("r", &format!("{cols}x{rows}"));
    }
}

/// A sessão acabou: fecha a gravação dela.
pub fn stop(session: &str) {
    let rec = active().lock().unwrap().remove(session);
    if let Some(rec) = rec {
        rec.finish();
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct HydraMeta {
    #[serde(default)]
    host: String,
    #[serde(default)]
    icon: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct Header {
    version: u32,
    width: u16,
    height: u16,
    #[serde(default)]
    timestamp: u64,
    #[serde(default)]
    title: String,
    #[serde(default)]
    hydra: HydraMeta,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingInfo {
    pub id: String,
    pub title: String,
    pub host: String,
    pub icon: String,
    /// Início, em segundos desde 1970.
    pub started: u64,
    /// Duração em segundos (até o último pedaço gravado).
    pub duration: f64,
    pub size: u64,
    /// Sessão que está gravando agora, se ainda está.
    pub session_id: Option<String>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn clean(text: &str, max: usize) -> String {
    text.chars().filter(|c| !c.is_control()).take(max).collect()
}

#[tauri::command]
// Os argumentos são os do comando do Tauri (estado injetado + o que a interface manda).
#[allow(clippy::too_many_arguments)]
pub fn recording_start(
    sessions: State<'_, Sessions>,
    session_id: String,
    title: String,
    host: String,
    icon: String,
    cols: u16,
    rows: u16,
) -> Result<RecordingInfo, String> {
    if !sessions.map.lock().unwrap().contains_key(&session_id) {
        return Err("Sessão encerrada".into());
    }
    let mut map = active().lock().unwrap();
    if map.contains_key(&session_id) {
        return Err("Esta aba já está sendo gravada".into());
    }
    std::fs::create_dir_all(folder()).map_err(|e| e.to_string())?;
    let started = now_secs();
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let short: String = session_id
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(8)
        .collect();
    let id = format!("{millis}-{short}");
    let header = Header {
        version: 2,
        width: cols.max(1),
        height: rows.max(1),
        timestamp: started,
        title: clean(&title, 120),
        hydra: HydraMeta {
            host: clean(&host, 120),
            icon: clean(&icon, 40),
        },
    };
    let path = path_of(&id)?;
    let mut file =
        BufWriter::new(File::create(&path).map_err(|e| format!("{}: {e}", path.display()))?);
    let line = serde_json::to_string(&header).map_err(|e| e.to_string())?;
    writeln!(file, "{line}").map_err(|e| e.to_string())?;
    file.flush().map_err(|e| e.to_string())?;
    map.insert(
        session_id.clone(),
        Recorder {
            id: id.clone(),
            file,
            start: Instant::now(),
            last_flush: Instant::now(),
            carry: Vec::new(),
            written: line.len() as u64 + 1,
        },
    );
    Ok(RecordingInfo {
        id,
        title: header.title,
        host: header.hydra.host,
        icon: header.hydra.icon,
        started,
        duration: 0.0,
        size: 0,
        session_id: Some(session_id),
    })
}

#[tauri::command]
pub fn recording_stop(session_id: String) {
    stop(&session_id);
}

/// Marca na linha do tempo (um comando que começou).
#[tauri::command]
pub fn recording_mark(session_id: String, label: String) {
    if let Some(rec) = active().lock().unwrap().get_mut(&session_id) {
        let _ = rec.event("m", &clean(&label, 200));
    }
}

/// Tempo do último evento: lê só o fim do arquivo.
fn last_time(file: &mut File, size: u64) -> f64 {
    let from = size.saturating_sub(64 * 1024);
    if file.seek(SeekFrom::Start(from)).is_err() {
        return 0.0;
    }
    let mut tail = String::new();
    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return 0.0;
    }
    tail.push_str(&String::from_utf8_lossy(&bytes));
    tail.lines()
        .rev()
        .filter(|l| l.starts_with('['))
        .find_map(|l| {
            serde_json::from_str::<(f64, String, String)>(l)
                .ok()
                .map(|e| e.0)
        })
        .unwrap_or(0.0)
}

fn read_info(path: &std::path::Path, id: &str) -> Option<RecordingInfo> {
    let mut file = File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    let mut first = String::new();
    BufReader::new(&mut file)
        .take(16 * 1024)
        .read_line(&mut first)
        .ok()?;
    let header: Header = serde_json::from_str(first.trim()).ok()?;
    let duration = last_time(&mut file, size);
    Some(RecordingInfo {
        id: id.into(),
        title: header.title,
        host: header.hydra.host,
        icon: header.hydra.icon,
        started: header.timestamp,
        duration,
        size,
        session_id: None,
    })
}

/// Gravações deste computador, da mais nova para a mais velha.
/// Apaga antes as que passaram do prazo de `[gravacao] dias`.
#[tauri::command]
pub fn recording_list(settings: State<'_, SettingsState>) -> Vec<RecordingInfo> {
    let days = settings.0.lock().unwrap().config.recording.days;
    let recording: HashMap<String, String> = active()
        .lock()
        .unwrap()
        .iter()
        .map(|(session, rec)| (rec.id.clone(), session.clone()))
        .collect();
    let Ok(entries) = std::fs::read_dir(folder()) else {
        return Vec::new();
    };
    let limit = u64::from(days) * 86_400;
    let now = now_secs();
    let mut list = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(id) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".cast"))
        else {
            continue;
        };
        if !valid_id(id) {
            continue;
        }
        let Some(mut info) = read_info(&path, id) else {
            continue;
        };
        info.session_id = recording.get(id).cloned();
        let old = limit > 0 && now.saturating_sub(info.started) > limit;
        if old && info.session_id.is_none() {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        list.push(info);
    }
    list.sort_by(|a, b| b.started.cmp(&a.started).then(b.id.cmp(&a.id)));
    list
}

/// Comandos marcados numa gravação: (segundo, comando).
pub(crate) type Marks = Vec<(f64, String)>;

/// Gravações para a busca: informações e as marcas (comandos) com o segundo de cada uma.
/// Só lê de novo um arquivo que mudou de tamanho desde `known`.
pub(crate) fn for_search(known: &HashMap<String, u64>) -> Vec<(RecordingInfo, Option<Marks>)> {
    let Ok(entries) = std::fs::read_dir(folder()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(id) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".cast"))
        else {
            continue;
        };
        if !valid_id(id) {
            continue;
        }
        let size = entry.metadata().map_or(0, |m| m.len());
        if known.get(id) == Some(&size) {
            // Igual: só o tamanho, para a busca saber que continua lá.
            out.push((
                RecordingInfo {
                    id: id.into(),
                    title: String::new(),
                    host: String::new(),
                    icon: String::new(),
                    started: 0,
                    duration: 0.0,
                    size,
                    session_id: None,
                },
                None,
            ));
            continue;
        }
        let Some(info) = read_info(&path, id) else {
            continue;
        };
        out.push((info, Some(marks(&path))));
    }
    out
}

/// As marcas (`"m"`) de uma gravação, até 2000, lidas linha a linha.
fn marks(path: &std::path::Path) -> Marks {
    let Ok(file) = File::open(path) else {
        return Vec::new();
    };
    BufReader::new(file)
        .lines()
        .skip(1)
        .map_while(Result::ok)
        .filter(|l| l.contains(",\"m\","))
        .filter_map(|l| serde_json::from_str::<(f64, String, String)>(&l).ok())
        .filter(|e| e.1 == "m" && !e.2.trim().is_empty())
        .map(|e| (e.0, e.2))
        .take(2000)
        .collect()
}

/// O arquivo inteiro, para a tela tocar.
#[tauri::command]
pub fn recording_read(id: String) -> Result<String, String> {
    let path = path_of(&id)?;
    // Uma gravação em andamento: o que está no buffer vai para o arquivo antes.
    for rec in active().lock().unwrap().values_mut() {
        if rec.id == id {
            let _ = rec.file.flush();
        }
    }
    let size = std::fs::metadata(&path)
        .map_err(|_| "gravação não encontrada")?
        .len();
    if size > MAX_READ {
        return Err("gravação grande demais para abrir aqui; use Exportar .cast".into());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn recording_delete(id: String) -> Result<(), String> {
    let path = path_of(&id)?;
    if active().lock().unwrap().values().any(|r| r.id == id) {
        return Err("pare a gravação antes de apagar".into());
    }
    std::fs::remove_file(path).map_err(|e| e.to_string())
}

/// Copia a gravação para Downloads (com o título no nome) e mostra o arquivo.
#[tauri::command]
pub fn recording_export(app: AppHandle, id: String) -> Result<String, String> {
    let path = path_of(&id)?;
    let info = read_info(&path, &id).ok_or("gravação não encontrada")?;
    let dir = app
        .path()
        .download_dir()
        .map_err(|_| "pasta Downloads não encontrada")?;
    let name: String = info
        .title
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " -_.".contains(c) {
                c
            } else {
                '-'
            }
        })
        .collect();
    let name = name.trim().trim_matches('.');
    let base = if name.is_empty() { id.as_str() } else { name };
    let mut dest = dir.join(format!("{base}.cast"));
    let mut n = 2;
    while dest.exists() {
        dest = dir.join(format!("{base} ({n}).cast"));
        n += 1;
    }
    std::fs::copy(&path, &dest).map_err(|e| e.to_string())?;
    let _ = tauri_plugin_opener::reveal_item_in_dir(&dest);
    Ok(dest.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_marks_for_search() {
        let path = std::env::temp_dir().join(format!("hydra-marks-{}.cast", std::process::id()));
        std::fs::write(
            &path,
            "{\"version\":2}\n[0.5,\"o\",\"ls \\\"m\\\",\"]\n[1.25,\"m\",\"docker ps\"]\n[2.0,\"m\",\" \"]\n[3.5,\"m\",\"git status\"]\n",
        )
        .unwrap();
        let found = marks(&path);
        std::fs::remove_file(&path).unwrap();
        assert_eq!(
            found,
            vec![
                (1.25, "docker ps".to_string()),
                (3.5, "git status".to_string())
            ]
        );
    }

    fn recorder(path: &std::path::Path) -> Recorder {
        Recorder {
            id: "t".into(),
            file: BufWriter::new(File::create(path).unwrap()),
            start: Instant::now(),
            last_flush: Instant::now(),
            carry: Vec::new(),
            written: 0,
        }
    }

    #[test]
    fn splits_utf8_across_chunks() {
        let path = std::env::temp_dir().join(format!("hydra-rec-{}.cast", std::process::id()));
        let mut rec = recorder(&path);
        let text = "ação ✓".as_bytes();
        // Corta no meio do "ç" (2 bytes) e do "✓" (3 bytes).
        rec.output(&text[..2]).unwrap();
        rec.output(&text[2..8]).unwrap();
        rec.output(&text[8..]).unwrap();
        rec.finish();
        let body = std::fs::read_to_string(&path).unwrap();
        let joined: String = body
            .lines()
            .map(|l| serde_json::from_str::<(f64, String, String)>(l).unwrap().2)
            .collect();
        assert_eq!(joined, "ação ✓");
        assert!(!body.contains('\u{fffd}'));
        let mut file = File::open(&path).unwrap();
        let size = file.metadata().unwrap().len();
        assert!(last_time(&mut file, size) >= 0.0);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn rejects_bad_ids() {
        assert!(path_of("../x").is_err());
        assert!(path_of("a/b").is_err());
        assert!(path_of("1700000000-abc").is_ok());
    }
}
