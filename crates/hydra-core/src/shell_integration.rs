// SPDX-License-Identifier: GPL-3.0-or-later
//! Faz os shells locais avisarem início e fim de cada comando (OSC 133 e 6973),
//! para as marcas na margem, o estado da aba e o histórico.
//! Nada é injetado em servidores remotos.

use crate::config::Profile;
use crate::paths::write_atomic;
use anyhow::Result;
use std::path::Path;

const BASH: &str = include_str!("../shell/hydra.bash");
const ZSH: &str = include_str!("../shell/hydra.zsh");
const PWSH: &str = include_str!("../shell/hydra.ps1");

pub struct Integrated {
    pub profile: Profile,
    pub env: Vec<(String, String)>,
}

/// Devolve o perfil ajustado. Shells desconhecidos seguem como estão.
pub fn apply(profile: &Profile, dir: &Path) -> Result<Integrated> {
    let mut out = Integrated {
        profile: profile.clone(),
        env: Vec::new(),
    };
    let program = profile
        .comando
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .trim_end_matches(".exe")
        .to_lowercase();
    // Argumentos próprios do usuário (scripts, -c…) não são mexidos.
    let plain = profile
        .args
        .iter()
        .all(|a| matches!(a.as_str(), "-l" | "-i" | "--login" | "-NoLogo"));
    if !plain {
        return Ok(out);
    }
    match program.as_str() {
        "bash" => {
            let script = dir.join("hydra.bash");
            write_atomic(&script, BASH.as_bytes())?;
            let login = profile.args.iter().any(|a| a == "-l" || a == "--login");
            if login {
                out.env.push(("HYDRA_LOGIN_SHELL".into(), "1".into()));
            }
            out.profile.args = vec![
                "--rcfile".into(),
                script.to_string_lossy().into_owned(),
                "-i".into(),
            ];
        }
        "zsh" => {
            let zdotdir = dir.join("zsh");
            write_atomic(&zdotdir.join(".zshrc"), ZSH.as_bytes())?;
            let user = std::env::var("ZDOTDIR")
                .or_else(|_| std::env::var("HOME"))
                .unwrap_or_default();
            out.env.push(("HYDRA_USER_ZDOTDIR".into(), user));
            out.env
                .push(("ZDOTDIR".into(), zdotdir.to_string_lossy().into_owned()));
        }
        "pwsh" | "powershell" => {
            out.profile.args.extend([
                "-NoExit".to_string(),
                "-Command".to_string(),
                PWSH.to_string(),
            ]);
        }
        _ => {}
    }
    Ok(out)
}
