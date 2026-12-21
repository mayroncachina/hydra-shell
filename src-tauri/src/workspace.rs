// SPDX-License-Identifier: GPL-3.0-or-later
//! Abas e painéis abertos, para restaurar ao abrir o app (`sessoes.json` na pasta de configuração).
//!
//! O arquivo guarda só o que reabre a sessão: perfil, endereço SSH e a árvore de painéis.
//! Nada de senha, saída do terminal ou o que foi digitado.

use crate::config::config_dir;

pub const WORKSPACE_FILE: &str = "sessoes.json";
/// Um arquivo maior que isso não é de abas: não lê nem grava.
const LIMIT: usize = 1024 * 1024;

#[tauri::command]
pub fn load_workspace() -> Result<Option<String>, String> {
    let path = config_dir().join(WORKSPACE_FILE);
    match std::fs::read_to_string(&path) {
        Ok(text) if text.len() <= LIMIT => Ok(Some(text)),
        Ok(_) => Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

#[tauri::command]
pub fn save_workspace(content: String) -> Result<(), String> {
    if content.len() > LIMIT {
        return Err("sessões grandes demais para salvar".into());
    }
    serde_json::from_str::<serde_json::Value>(&content).map_err(|e| e.to_string())?;
    let dir = config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Grava ao lado e troca: o app fechando no meio não deixa o arquivo pela metade.
    let tmp = dir.join(format!("{WORKSPACE_FILE}.tmp"));
    let path = dir.join(WORKSPACE_FILE);
    std::fs::write(&tmp, content).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("{}: {e}", path.display()))
}
