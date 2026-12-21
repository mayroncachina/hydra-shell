// SPDX-License-Identifier: GPL-3.0-or-later
//! Modo de medição de desempenho, só ligado pela variável `HYDRA_BENCH_OUT`.
//!
//! ```powershell
//! $env:HYDRA_BENCH_OUT = "resultado.json"; $env:HYDRA_BENCH_RENDERER = "webgl"  # ou "dom"
//! .\src-tauri\target\release\hydra-shell.exe
//! ```
//! A interface roda o roteiro (ver `src/bench.ts`), grava o resultado e o app fecha.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Default)]
pub struct BenchState(Mutex<Option<System>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchSettings {
    out: String,
    renderer: String,
    shell: Option<String>,
}

#[tauri::command]
pub fn bench_settings() -> Option<BenchSettings> {
    let out = std::env::var("HYDRA_BENCH_OUT").ok()?;
    Some(BenchSettings {
        out,
        renderer: std::env::var("HYDRA_BENCH_RENDERER").unwrap_or_else(|_| "webgl".into()),
        shell: std::env::var("HYDRA_BENCH_SHELL").ok(),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStats {
    /// Soma do uso de CPU do app e dos processos filhos (WebView), em % de um núcleo.
    cpu_percent: f32,
    memory_mb: f64,
    processes: usize,
    cores: usize,
}

/// CPU e memória do app inteiro: o processo principal e todos os descendentes
/// (no Windows, os processos do WebView2; os shells das abas também entram).
#[tauri::command]
pub fn app_stats(state: tauri::State<'_, BenchState>) -> AppStats {
    let mut guard = state.0.lock().unwrap();
    if guard.is_none() {
        *guard = System::new().ok();
    }
    let Some(system) = guard.as_mut() else {
        return AppStats {
            cpu_percent: 0.0,
            memory_mb: 0.0,
            processes: 0,
            cores: 0,
        };
    };
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cpu().with_memory(),
    );

    let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
    for (pid, p) in system.processes() {
        // No Linux o sysinfo também lista as threads, cada uma com a memória do processo.
        if p.thread_kind().is_some() {
            continue;
        }
        if let Some(parent) = p.parent() {
            children.entry(parent).or_default().push(*pid);
        }
    }
    let me = Pid::from_u32(std::process::id());
    let mut seen = HashSet::new();
    let mut stack = vec![me];
    while let Some(pid) = stack.pop() {
        if seen.insert(pid)
            && let Some(kids) = children.get(&pid)
        {
            stack.extend(kids);
        }
    }

    let (mut cpu, mut mem) = (0.0f32, 0u64);
    for pid in &seen {
        if let Some(p) = system.process(*pid) {
            cpu += p.cpu_usage();
            mem += p.memory();
        }
    }
    AppStats {
        cpu_percent: cpu,
        memory_mb: mem as f64 / (1024.0 * 1024.0),
        processes: seen.len(),
        cores: std::thread::available_parallelism().map_or(1, |n| n.get()),
    }
}

#[tauri::command]
pub fn bench_finish(app: tauri::AppHandle, report: serde_json::Value) -> Result<(), String> {
    let out = std::env::var("HYDRA_BENCH_OUT").map_err(|_| "modo de medição desligado")?;
    let text = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    std::fs::write(&out, text).map_err(|e| format!("{out}: {e}"))?;
    app.exit(0);
    Ok(())
}
