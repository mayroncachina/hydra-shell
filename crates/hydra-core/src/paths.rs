// SPDX-License-Identifier: GPL-3.0-or-later
//! Onde o app guarda arquivos. `HYDRA_SHELL_HOME` troca tudo (testes e modo portátil).

use std::path::{Path, PathBuf};

pub fn app_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("HYDRA_SHELL_HOME") {
        return PathBuf::from(dir);
    }
    let name = if cfg!(target_os = "linux") {
        "hydra-shell"
    } else {
        "HydraShell"
    };
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(name)
}

/// Grava por arquivo temporário + rename, para nunca deixar um arquivo pela metade.
/// No Unix o arquivo nasce legível só pelo dono.
pub fn write_atomic(path: &Path, content: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp)?;
    file.write_all(content)?;
    file.sync_all()?;
    std::fs::rename(&tmp, path)
}
