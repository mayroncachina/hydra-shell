// SPDX-License-Identifier: GPL-3.0-or-later
//! Nada que pareça senha ou token entra no banco.

const SENSITIVE: [&str; 9] = [
    "senha",
    "password",
    "passwd",
    "token",
    "secret",
    "authorization",
    "api_key",
    "apikey",
    "cookie",
];
const MASK: &str = "••••••";

/// `*.senha`, `*.password`, `*.token`, `*.secret`, `headers.authorization`…
pub fn is_sensitive_path(path: &str) -> bool {
    let last = path
        .rsplit('.')
        .next()
        .unwrap_or(path)
        .trim_end_matches("[]");
    let last = last.to_lowercase().replace('-', "_");
    SENSITIVE.iter().any(|s| last.ends_with(s))
}

fn sensitive_name(name: &str) -> bool {
    let name = name.to_lowercase().replace('-', "_");
    let name = name.trim_matches(|c: char| !c.is_alphanumeric() && c != '_');
    SENSITIVE.iter().any(|s| name.ends_with(s))
}

fn redact_word(word: &str) -> Option<String> {
    // nome=valor
    if let Some((name, value)) = word.split_once('=') {
        if !value.is_empty() && sensitive_name(name) {
            return Some(format!("{name}={MASK}"));
        }
    }
    // esquema://usuario:senha@host
    if let Some((scheme, rest)) = word.split_once("://") {
        let end = rest.find('/').unwrap_or(rest.len());
        if let Some(at) = rest[..end].rfind('@') {
            if let Some((user, _)) = rest[..at].split_once(':') {
                return Some(format!("{scheme}://{user}:{MASK}{}", &rest[at..]));
            }
        }
    }
    // tokens com cara conhecida (JWT, GitHub, chaves de API)
    let bare = word.trim_matches(['"', '\'', ',', ';']);
    let known = ["ghp_", "gho_", "github_pat_", "sk-", "xoxb-", "AKIA", "eyJ"];
    if bare.len() >= 20 && known.iter().any(|p| bare.starts_with(p)) {
        return Some(MASK.into());
    }
    None
}

/// Redação conservadora de uma linha de comando ou log.
pub fn redact_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    // quantas das próximas palavras devem sumir
    let mut hide_next = false;
    let mut previous = String::new();
    for piece in text.split_inclusive(char::is_whitespace) {
        let word = piece.trim_end();
        let spacing = &piece[word.len()..];
        if word.is_empty() {
            out.push_str(piece);
            continue;
        }
        let lower = word.to_lowercase();
        if hide_next && !matches!(lower.trim_matches(['"', '\'']), "bearer" | "basic") {
            out.push_str(MASK);
            hide_next = false;
        } else {
            match redact_word(word) {
                Some(masked) => out.push_str(&masked),
                None => out.push_str(word),
            }
            let header = lower.trim_matches(['"', '\'']);
            let flag = word.starts_with("--") && !word.contains('=') && sensitive_name(word);
            let label = header.ends_with(':') && sensitive_name(header);
            let scheme = matches!(header, "bearer" | "basic");
            let user_flag = previous == "-u" && word.contains(':');
            if flag || label || scheme {
                hide_next = true;
            }
            if user_flag {
                out.truncate(out.len() - word.len());
                out.push_str(&format!(
                    "{}:{MASK}",
                    word.split(':').next().unwrap_or_default()
                ));
            }
        }
        out.push_str(spacing);
        previous = word.to_string();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_common_secrets() {
        for (input, secret) in [
            ("export DB_PASSWORD=hunter2", "hunter2"),
            (
                "curl -H 'Authorization: Bearer abc.def' http://x",
                "abc.def",
            ),
            ("mysql --password s3nha", "s3nha"),
            ("curl -u ana:pw123 http://x", "pw123"),
            ("psql postgres://u:topsecret@db/app", "topsecret"),
            ("git clone x ghp_012345678901234567890123", "ghp_0123"),
        ] {
            let out = redact_text(input);
            assert!(!out.contains(secret), "{out}");
        }
        assert_eq!(redact_text("ls -la\n /tmp"), "ls -la\n /tmp");
        assert!(is_sensitive_path("headers.authorization"));
        assert!(is_sensitive_path("user.access_token"));
        assert!(!is_sensitive_path("erro.mensagem"));
    }
}
