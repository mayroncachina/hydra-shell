// SPDX-License-Identifier: GPL-3.0-or-later
//! Detecção dos shells locais.

use crate::config::Profile;
use std::path::PathBuf;

fn find_in_path(name: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths)
        .map(|dir| dir.join(name))
        .find(|p| p.is_file())
}

fn profile(id: &str, nome: &str, comando: &str, args: &[&str], icone: &str) -> Profile {
    Profile {
        id: id.into(),
        nome: nome.into(),
        comando: comando.into(),
        args: args.iter().map(|a| a.to_string()).collect(),
        icone: icone.into(),
    }
}

/// `wsl -l -q` responde em UTF-16LE.
pub fn parse_wsl_list(output: &[u8]) -> Vec<String> {
    let units: Vec<u16> = output
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| u16::from_le_bytes(*c))
        .collect();
    String::from_utf16_lossy(&units)
        .lines()
        .map(|l| l.trim_matches(['\u{feff}', '\r', ' ', '\0']).to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

fn detect_windows() -> Vec<Profile> {
    let mut found = Vec::new();
    if find_in_path("pwsh.exe").is_some() {
        found.push(profile(
            "pwsh",
            "PowerShell 7",
            "pwsh.exe",
            &["-NoLogo"],
            "windows",
        ));
    }
    if find_in_path("powershell.exe").is_some() {
        found.push(profile(
            "powershell",
            "Windows PowerShell",
            "powershell.exe",
            &["-NoLogo"],
            "windows",
        ));
    }
    if find_in_path("cmd.exe").is_some() {
        found.push(profile("cmd", "cmd", "cmd.exe", &[], "windows"));
    }
    if let Ok(out) = std::process::Command::new("wsl.exe")
        .args(["-l", "-q"])
        .output()
    {
        if out.status.success() {
            for distro in parse_wsl_list(&out.stdout) {
                let icon = distro
                    .to_lowercase()
                    .split(['-', ' '])
                    .next()
                    .unwrap_or("linux")
                    .to_string();
                found.push(profile(
                    &format!("wsl-{distro}"),
                    &format!("{distro} (WSL)"),
                    "wsl.exe",
                    &["-d", &distro],
                    &icon,
                ));
            }
        }
    }
    found
}

fn detect_unix() -> Vec<Profile> {
    let os = crate::osinfo::local().os;
    let default_shell = std::env::var("SHELL").unwrap_or_default();
    let mut found: Vec<Profile> = ["bash", "zsh", "fish"]
        .iter()
        .filter_map(|name| {
            let path = find_in_path(name)?;
            Some(profile(name, name, &path.to_string_lossy(), &["-l"], &os))
        })
        .collect();
    if found.is_empty() {
        found.push(profile("sh", "sh", "/bin/sh", &[], &os));
    }
    // O shell padrão do usuário vem primeiro.
    found.sort_by_key(|p| !default_shell.ends_with(&p.id));
    found
}

/// Perfis do `config.toml` têm prioridade sobre os detectados com o mesmo id.
pub fn all(custom: &[Profile]) -> Vec<Profile> {
    let mut list = if cfg!(windows) {
        detect_windows()
    } else {
        detect_unix()
    };
    for p in custom {
        match list.iter_mut().find(|d| d.id == p.id) {
            Some(existing) => *existing = p.clone(),
            None => list.push(p.clone()),
        }
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wsl_output_is_utf16() {
        let bytes: Vec<u8> = "\u{feff}Ubuntu\r\nDebian\r\n"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert_eq!(parse_wsl_list(&bytes), ["Ubuntu", "Debian"]);
    }

    #[test]
    fn custom_profile_replaces_detected_one() {
        let custom = profile("bash", "Meu bash", "/bin/bash", &[], "linux");
        let list = all(std::slice::from_ref(&custom));
        assert_eq!(list.iter().filter(|p| p.id == "bash").count(), 1);
        assert!(list.contains(&custom));
    }
}
