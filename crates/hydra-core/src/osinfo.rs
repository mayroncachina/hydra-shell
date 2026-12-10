// SPDX-License-Identifier: GPL-3.0-or-later
//! Descobre o sistema de um destino para escolher o ícone.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct OsInfo {
    /// ubuntu, debian, macos, windows, freebsd, router, server…
    pub os: String,
    pub version: String,
}

impl OsInfo {
    pub fn new(os: &str, version: &str) -> Self {
        Self {
            os: os.into(),
            version: version.into(),
        }
    }
}

/// Comando rodado num canal `exec` separado, invisível para o usuário.
pub const PROBE_UNIX: &str = "uname -s -m; cat /etc/os-release 2>/dev/null";
pub const PROBE_WINDOWS: &str = "cmd /c ver";

fn value<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    text.lines()
        .find_map(|l| l.strip_prefix(key)?.strip_prefix('='))
        .map(|v| v.trim().trim_matches(['"', '\'']))
}

pub fn parse_os_release(text: &str) -> Option<OsInfo> {
    let id = value(text, "ID")?.to_lowercase();
    let os = match id.as_str() {
        "raspbian" => "raspberrypi",
        "arch" => "archlinux",
        "alpine" => "alpinelinux",
        "rhel" => "redhat",
        "opensuse-leap" | "opensuse-tumbleweed" => "opensuse",
        other => other,
    };
    Some(OsInfo::new(os, value(text, "VERSION_ID").unwrap_or("")))
}

pub fn parse_probe(output: &str) -> Option<OsInfo> {
    let first = output.lines().next()?.trim();
    if first.contains("Microsoft Windows") || output.contains("Microsoft Windows") {
        return Some(OsInfo::new("windows", ""));
    }
    match first.split_whitespace().next()? {
        "Darwin" => Some(OsInfo::new("macos", "")),
        "FreeBSD" => Some(OsInfo::new("freebsd", "")),
        "Linux" => Some(parse_os_release(output).unwrap_or_else(|| OsInfo::new("linux", ""))),
        _ => None,
    }
}

/// Equipamentos sem shell se identificam pelo banner SSH.
pub fn from_banner(banner: &str) -> Option<OsInfo> {
    (banner.contains("Cisco") || banner.contains("ROSSSH")).then(|| OsInfo::new("router", ""))
}

pub fn local() -> OsInfo {
    match std::env::consts::OS {
        "linux" => std::fs::read_to_string("/etc/os-release")
            .ok()
            .and_then(|t| parse_os_release(&t))
            .unwrap_or_else(|| OsInfo::new("linux", "")),
        other => OsInfo::new(other, ""),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_common_targets() {
        let ubuntu = "Linux x86_64\nNAME=\"Ubuntu\"\nID=ubuntu\nVERSION_ID=\"24.04\"\n";
        assert_eq!(parse_probe(ubuntu), Some(OsInfo::new("ubuntu", "24.04")));
        assert_eq!(
            parse_probe("Linux aarch64\nID=raspbian\n").unwrap().os,
            "raspberrypi"
        );
        assert_eq!(parse_probe("Darwin arm64\n").unwrap().os, "macos");
        assert_eq!(
            parse_probe("\r\nMicrosoft Windows [10]\r\n").unwrap().os,
            "windows"
        );
        assert_eq!(from_banner("SSH-2.0-ROSSSH").unwrap().os, "router");
        assert_eq!(parse_probe(""), None);
    }
}
