// SPDX-License-Identifier: GPL-3.0-or-later
//! Detecção dos shells locais (perfis) disponíveis nesta máquina.

use serde::Serialize;
use std::path::{Path, PathBuf};

/// Um shell local que o usuário pode abrir numa aba.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellProfile {
    /// Identificador estável, usado na configuração (ex.: "powershell").
    pub id: String,
    /// Nome mostrado na interface.
    pub name: String,
    pub program: String,
    pub args: Vec<String>,
    /// Ícone do sistema: "windows", "ubuntu", "linux", "apple"...
    pub icon: String,
}

impl ShellProfile {
    fn new(id: &str, name: &str, program: PathBuf, args: &[&str], icon: &str) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            program: program.to_string_lossy().into_owned(),
            args: args.iter().map(|a| a.to_string()).collect(),
            icon: icon.into(),
        }
    }
}

/// Procura um executável no PATH, como o `which`.
pub fn find_in_path(program: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
            .split(';')
            .map(|e| e.to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    for dir in std::env::split_paths(&path) {
        let base = dir.join(program);
        if Path::new(program).extension().is_some() && base.is_file() {
            return Some(base);
        }
        for ext in &exts {
            let candidate = dir.join(format!("{program}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Lista os shells encontrados, na ordem em que aparecem no menu de nova aba.
/// O primeiro é o padrão.
pub fn detect() -> Vec<ShellProfile> {
    let mut found = Vec::new();

    #[cfg(windows)]
    {
        if let Some(p) = find_in_path("pwsh.exe") {
            found.push(ShellProfile::new(
                "pwsh",
                "PowerShell 7",
                p,
                &["-NoLogo"],
                "windows",
            ));
        }
        if let Some(p) = find_in_path("powershell.exe") {
            found.push(ShellProfile::new(
                "powershell",
                "Windows PowerShell",
                p,
                &["-NoLogo"],
                "windows",
            ));
        }
        if let Some(p) = find_in_path("cmd.exe") {
            found.push(ShellProfile::new(
                "cmd",
                "Prompt de Comando",
                p,
                &[],
                "windows",
            ));
        }
        if let Some(p) = find_in_path("wsl.exe") {
            found.extend(wsl_profiles(&p));
        }
        // Git Bash, se instalado no lugar padrão.
        let git_bash = PathBuf::from(r"C:\Program Files\Git\bin\bash.exe");
        if git_bash.is_file() {
            found.push(ShellProfile::new(
                "git-bash",
                "Git Bash",
                git_bash,
                &["--login", "-i"],
                "git",
            ));
        }
    }

    #[cfg(not(windows))]
    {
        // No Linux, o ícone da própria distro (lido do /etc/os-release).
        let icon = if cfg!(target_os = "macos") {
            "apple"
        } else {
            std::fs::read_to_string("/etc/os-release")
                .map(|text| os_release_icon(&text))
                .unwrap_or("linux")
        };
        // O shell do usuário vem primeiro.
        if let Some(user_shell) = std::env::var_os("SHELL").map(PathBuf::from)
            && user_shell.is_file()
        {
            let name = user_shell
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "shell".into());
            found.push(ShellProfile::new(&name, &name, user_shell, &["-l"], icon));
        }
        for name in ["zsh", "bash", "fish"] {
            if found.iter().any(|s| s.id == name) {
                continue;
            }
            if let Some(p) = find_in_path(name) {
                found.push(ShellProfile::new(name, name, p, &["-l"], icon));
            }
        }
    }

    found
}

/// Ícone a partir do nome da distro do WSL ("Ubuntu-22.04", "Debian", "kali-linux"…).
pub fn distro_icon(name: &str) -> &'static str {
    let name = name.to_lowercase();
    const KNOWN: &[(&str, &str)] = &[
        ("ubuntu", "ubuntu"),
        ("debian", "debian"),
        ("kali", "kali"),
        ("alpine", "alpine"),
        ("fedora", "fedora"),
        ("opensuse", "opensuse"),
        ("suse", "opensuse"),
        ("arch", "arch"),
        ("almalinux", "almalinux"),
        ("rocky", "rocky"),
        ("nixos", "nixos"),
        ("rhel", "rhel"),
        ("redhat", "rhel"),
        ("centos", "centos"),
        ("linuxmint", "linuxmint"),
        ("raspbian", "raspbian"),
    ];
    KNOWN
        .iter()
        .find(|(key, _)| name.contains(key))
        .map(|(_, icon)| *icon)
        .unwrap_or("linux")
}

/// Ícone pelo `/etc/os-release` (o `ID`, e o `ID_LIKE` se o `ID` não for conhecido).
pub fn os_release_icon(text: &str) -> &'static str {
    let field = |key: &str| {
        text.lines().find_map(|l| {
            l.trim()
                .strip_prefix(key)
                .and_then(|v| v.strip_prefix('='))
                .map(|v| v.trim().trim_matches('"').to_string())
        })
    };
    let id = field("ID").unwrap_or_default();
    match distro_icon(&id) {
        "linux" => field("ID_LIKE")
            .and_then(|like| {
                like.split_whitespace()
                    .map(distro_icon)
                    .find(|icon| *icon != "linux")
            })
            .unwrap_or("linux"),
        icon => icon,
    }
}

/// Distros do WSL cujo nome não diz o sistema ("dev", "trabalho"…): o ícone vem do
/// `/etc/os-release` delas, lido uma vez em segundo plano e guardado em `wsl-sistemas.json`.
#[cfg(windows)]
mod wsl_os {
    use std::collections::BTreeMap;
    use std::path::{Path, PathBuf};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    const FILE: &str = "wsl-sistemas.json";
    /// Chamado quando um ícone novo foi descoberto (a interface recarrega os perfis).
    pub static ON_CHANGE: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();
    static CACHE: OnceLock<Mutex<BTreeMap<String, String>>> = OnceLock::new();
    static STARTED: OnceLock<()> = OnceLock::new();

    fn path() -> PathBuf {
        crate::config::config_dir().join(FILE)
    }

    fn cache() -> &'static Mutex<BTreeMap<String, String>> {
        CACHE.get_or_init(|| {
            let map = std::fs::read(path())
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default();
            Mutex::new(map)
        })
    }

    pub fn known(name: &str) -> Option<String> {
        cache().lock().unwrap().get(name).cloned()
    }

    /// `wsl -d <distro> -e cat /etc/os-release`, com limite de tempo (a distro pode estar quebrada).
    pub(super) fn read_os_release(wsl: &Path, name: &str) -> Option<String> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut child = std::process::Command::new(wsl)
            .args(["-d", name, "-e", "cat", "/etc/os-release"])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .ok()?;
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(100))
                }
                _ => {
                    let _ = child.kill();
                    return None;
                }
            }
        }
        let out = child.wait_with_output().ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    }

    /// Descobre, uma vez por execução, o sistema das distros que ainda não estão no cache.
    pub fn probe(wsl: &Path, names: Vec<String>) {
        let missing: Vec<String> = names.into_iter().filter(|n| known(n).is_none()).collect();
        if missing.is_empty() || STARTED.set(()).is_err() {
            return;
        }
        let wsl = wsl.to_path_buf();
        std::thread::spawn(move || {
            let mut changed = false;
            for name in missing {
                let Some(text) = read_os_release(&wsl, &name) else {
                    continue;
                };
                let icon = super::os_release_icon(&text).to_string();
                cache().lock().unwrap().insert(name, icon);
                changed = true;
            }
            if changed {
                let map = cache().lock().unwrap().clone();
                if let Ok(json) = serde_json::to_vec_pretty(&map) {
                    let _ = std::fs::write(path(), json);
                }
                if let Some(notify) = ON_CHANGE.get() {
                    notify();
                }
            }
        });
    }
}

#[cfg(windows)]
pub use wsl_os::ON_CHANGE as WSL_ICONS_CHANGED;

/// Ícone de uma distro: pelo nome; se o nome não diz, pelo que o os-release mostrou.
#[cfg(windows)]
fn wsl_icon(name: &str) -> String {
    match distro_icon(name) {
        "linux" => wsl_os::known(name).unwrap_or_else(|| "linux".into()),
        icon => icon.into(),
    }
}

/// Distros da saída de `wsl -l -v` (em UTF-16): nome e se é a padrão.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_wsl_list(raw: &[u8]) -> Vec<(String, bool)> {
    let text = if raw.len() >= 2 && raw.iter().skip(1).step_by(2).take(8).all(|b| *b == 0) {
        let units: Vec<u16> = raw
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes(*c))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(raw).into_owned()
    };
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let line = line.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
            let (default, rest) = match line.strip_prefix('*') {
                Some(rest) => (true, rest.trim_start()),
                None => (false, line),
            };
            let name = rest.split_whitespace().next()?;
            // As distros internas do Docker Desktop não são para abrir.
            (!name.starts_with("docker-desktop")).then(|| (name.to_string(), default))
        })
        .collect()
}

/// Um perfil por distro do WSL. A padrão fica com o id "wsl". A lista é lida uma vez.
#[cfg(windows)]
fn wsl_profiles(wsl: &Path) -> Vec<ShellProfile> {
    use std::os::windows::process::CommandExt;
    use std::sync::OnceLock;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    static DISTROS: OnceLock<Vec<(String, bool)>> = OnceLock::new();
    let distros = DISTROS.get_or_init(|| {
        std::process::Command::new(wsl)
            .args(["-l", "-v"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| parse_wsl_list(&o.stdout))
            .unwrap_or_default()
    });
    if distros.is_empty() {
        return vec![ShellProfile::new(
            "wsl",
            "WSL",
            wsl.to_path_buf(),
            &["--cd", "~"],
            "linux",
        )];
    }
    wsl_os::probe(
        wsl,
        distros
            .iter()
            .filter(|(name, _)| distro_icon(name) == "linux")
            .map(|(name, _)| name.clone())
            .collect(),
    );
    let mut list: Vec<ShellProfile> = distros
        .iter()
        .map(|(name, default)| {
            if *default {
                ShellProfile::new(
                    "wsl",
                    name,
                    wsl.to_path_buf(),
                    &["--cd", "~"],
                    &wsl_icon(name),
                )
            } else {
                ShellProfile::new(
                    &format!("wsl-{name}"),
                    name,
                    wsl.to_path_buf(),
                    &["-d", name, "--cd", "~"],
                    &wsl_icon(name),
                )
            }
        })
        .collect();
    list.sort_by_key(|p| p.id != "wsl");
    list
}

/// Shells detectados mais os perfis do `config.toml`. Um perfil com o mesmo id
/// substitui o detectado, e o `perfil_padrao` vai para o começo da lista.
pub fn profiles(config: &crate::config::Config) -> Vec<ShellProfile> {
    let mut list = detect();
    for p in &config.profiles {
        let profile = ShellProfile {
            id: p.id.clone(),
            name: p.name.clone(),
            program: p.command.clone(),
            args: p.args.clone(),
            icon: p.icon.clone().unwrap_or_else(|| "terminal".into()),
        };
        match list.iter_mut().find(|s| s.id == p.id) {
            Some(existing) => *existing = profile,
            None => list.push(profile),
        }
    }
    if let Some(default) = &config.terminal.default_profile
        && let Some(pos) = list.iter().position(|s| &s.id == default)
    {
        let item = list.remove(pos);
        list.insert(0, item);
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_wsl_list_in_utf16() {
        let text = "  NAME              STATE           VERSION\r\n* Ubuntu-22.04      Running         2\r\n  docker-desktop    Running         2\r\n  Debian            Stopped         2\r\n";
        let raw: Vec<u8> = text.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        assert_eq!(
            parse_wsl_list(&raw),
            vec![
                ("Ubuntu-22.04".to_string(), true),
                ("Debian".to_string(), false)
            ]
        );
        assert_eq!(distro_icon("Ubuntu-22.04"), "ubuntu");
        assert_eq!(distro_icon("kali-linux"), "kali");
        assert_eq!(distro_icon("OracleLinux_9_1"), "linux");
        assert_eq!(
            os_release_icon("NAME=\"Ubuntu\"\nID=ubuntu\nVERSION_ID=\"24.04\"\n"),
            "ubuntu"
        );
        assert_eq!(os_release_icon("ID=\"ol\"\nID_LIKE=\"fedora\"\n"), "fedora");
        assert_eq!(os_release_icon("ID=pengwin\nID_LIKE=debian\n"), "debian");
        assert_eq!(os_release_icon("ID=void\n"), "linux");
    }

    #[test]
    fn detects_at_least_one_shell() {
        let shells = detect();
        assert!(!shells.is_empty(), "nenhum shell encontrado");
    }
}

/// Abre cada shell detectado num pty de verdade, roda um `echo` e confere a saída.
/// Lento e depende da máquina, por isso fica fora do `cargo test` normal:
/// `cargo test -- --ignored every_shell_runs_a_command --nocapture`
#[cfg(all(test, windows))]
mod wsl_live {
    /// `cargo test -- --ignored reads_os_release_of_a_distro` (precisa de uma distro do WSL).
    #[test]
    #[ignore]
    fn reads_os_release_of_a_distro() {
        let wsl = super::find_in_path("wsl.exe").expect("sem wsl.exe");
        let text = super::wsl_os::read_os_release(&wsl, "Ubuntu").expect("sem resposta");
        assert_eq!(super::os_release_icon(&text), "ubuntu", "{text}");
    }
}

#[cfg(test)]
mod live {
    use super::detect;
    use portable_pty::{CommandBuilder, PtySize, native_pty_system};
    use std::io::{Read, Write};
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    #[test]
    #[ignore]
    fn every_shell_runs_a_command() {
        for profile in detect() {
            let pair = native_pty_system()
                .openpty(PtySize {
                    rows: 24,
                    cols: 100,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .unwrap();
            let mut cmd = CommandBuilder::new(&profile.program);
            cmd.args(&profile.args);
            let mut child = pair.slave.spawn_command(cmd).unwrap();
            drop(pair.slave);
            let mut reader = pair.master.try_clone_reader().unwrap();
            let mut writer = pair.master.take_writer().unwrap();

            let (tx, rx) = mpsc::channel::<Vec<u8>>();
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            });

            // O ConPTY pergunta a posição do cursor (ESC[6n) e espera a resposta,
            // que no app vem do xterm.js. Aqui respondemos na mão.
            writer.write_all(b"\x1b[1;1R").unwrap();
            writer.flush().unwrap();
            std::thread::sleep(Duration::from_millis(2500));
            writer.write_all(b"echo hydra-ok\r").unwrap();
            writer.flush().unwrap();

            let deadline = Instant::now() + Duration::from_secs(15);
            let mut out = Vec::new();
            let mut ok = false;
            while Instant::now() < deadline {
                if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(200)) {
                    out.extend(chunk);
                }
                let text = String::from_utf8_lossy(&out);
                // Procura a saída do echo, não o eco da linha digitada.
                if text.replace("echo hydra-ok", "").contains("hydra-ok") {
                    ok = true;
                    break;
                }
            }
            let _ = child.kill();
            println!("{:<20} {}", profile.name, if ok { "ok" } else { "FALHOU" });
            assert!(
                ok,
                "{} não respondeu:\n{}",
                profile.name,
                String::from_utf8_lossy(&out)
            );
        }
    }
}
