// SPDX-License-Identifier: GPL-3.0-or-later
//! Gera o código de uma requisição. Quem chama decide se resolve as variáveis antes.

use super::{Auth, Body, Pair, Request};
use base64::{engine::general_purpose::STANDARD as B64, Engine};

fn sh(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn ps(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// Literal válido em JavaScript e Python.
fn js(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

pub fn full_url(r: &Request) -> String {
    let mut query: Vec<(&str, &str)> = r
        .params
        .iter()
        .filter(|p| !p.disabled)
        .map(|p| (p.name.as_str(), p.value.as_str()))
        .collect();
    if let Auth::ApiKey {
        name,
        value,
        in_query: true,
    } = &r.auth
    {
        query.push((name, value));
    }
    if query.is_empty() {
        return r.url.clone();
    }
    let encode = |s: &str| {
        // Mantém {{variável}} legível quando ainda não foi resolvida.
        url::form_urlencoded::byte_serialize(s.as_bytes())
            .collect::<String>()
            .replace("%7B%7B", "{{")
            .replace("%7D%7D", "}}")
    };
    let joined: Vec<String> = query
        .iter()
        .map(|(k, v)| format!("{}={}", encode(k), encode(v)))
        .collect();
    let separator = if r.url.contains('?') { '&' } else { '?' };
    format!("{}{separator}{}", r.url, joined.join("&"))
}

/// Cabeçalhos finais, já com autenticação e Content-Type.
pub fn headers(r: &Request) -> Vec<Pair> {
    let mut out: Vec<Pair> = r.headers.iter().filter(|h| !h.disabled).cloned().collect();
    let mut add = |name: &str, value: String| {
        if !out.iter().any(|h| h.name.eq_ignore_ascii_case(name)) {
            out.push(Pair::new(name, value));
        }
    };
    match &r.auth {
        Auth::Bearer { token } => add("Authorization", format!("Bearer {token}")),
        Auth::Basic { user, password } => add(
            "Authorization",
            format!("Basic {}", B64.encode(format!("{user}:{password}"))),
        ),
        Auth::ApiKey {
            name,
            value,
            in_query: false,
        } => add(name, value.clone()),
        _ => {}
    }
    match &r.body {
        Body::Json { .. } => add("Content-Type", "application/json".into()),
        Body::Form { .. } => add("Content-Type", "application/x-www-form-urlencoded".into()),
        _ => {}
    }
    out
}

fn body_text(body: &Body) -> Option<String> {
    match body {
        Body::Json { content } | Body::Text { content } => Some(content.clone()),
        Body::Form { fields } => Some(
            url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(fields.iter().map(|f| (&f.name, &f.value)))
                .finish(),
        ),
        _ => None,
    }
}

pub fn generate(request: &Request, language: &str) -> Option<String> {
    let url = full_url(request);
    let headers = headers(request);
    let body = body_text(&request.body);
    let parts: &[Pair] = match &request.body {
        Body::Multipart { fields } => fields,
        _ => &[],
    };
    let method = request.method.as_str();
    Some(match language {
        "curl" => {
            let mut lines = vec![format!("curl -X {method} {}", sh(&url))];
            for h in &headers {
                lines.push(format!("-H {}", sh(&format!("{}: {}", h.name, h.value))));
            }
            if let Some(b) = &body {
                lines.push(format!("--data-raw {}", sh(b)));
            }
            for p in parts {
                lines.push(format!("-F {}", sh(&format!("{}={}", p.name, p.value))));
            }
            lines.join(" \\\n  ")
        }
        "javascript" => {
            let mut out = String::new();
            if !parts.is_empty() {
                out.push_str("const form = new FormData();\n");
                for p in parts {
                    out.push_str(&format!(
                        "form.append({}, {});\n",
                        js(&p.name),
                        js(&p.value)
                    ));
                }
            }
            out.push_str(&format!(
                "const resposta = await fetch({}, {{\n  method: {},\n",
                js(&url),
                js(method)
            ));
            if !headers.is_empty() {
                out.push_str("  headers: {\n");
                for h in &headers {
                    out.push_str(&format!("    {}: {},\n", js(&h.name), js(&h.value)));
                }
                out.push_str("  },\n");
            }
            if let Some(b) = &body {
                out.push_str(&format!("  body: {},\n", js(b)));
            } else if !parts.is_empty() {
                out.push_str("  body: form,\n");
            }
            out.push_str("});\nconsole.log(resposta.status, await resposta.text());");
            out
        }
        "python" => {
            let mut out = format!(
                "import requests\n\nresposta = requests.request(\n    {},\n    {},\n",
                js(method),
                js(&url)
            );
            if !headers.is_empty() {
                out.push_str("    headers={\n");
                for h in &headers {
                    out.push_str(&format!("        {}: {},\n", js(&h.name), js(&h.value)));
                }
                out.push_str("    },\n");
            }
            if let Some(b) = &body {
                out.push_str(&format!("    data={}.encode(),\n", js(b)));
            }
            if !parts.is_empty() {
                out.push_str("    files={\n");
                for p in parts {
                    match p.value.strip_prefix('@') {
                        Some(path) => out.push_str(&format!(
                            "        {}: open({}, \"rb\"),\n",
                            js(&p.name),
                            js(path)
                        )),
                        None => out.push_str(&format!(
                            "        {}: (None, {}),\n",
                            js(&p.name),
                            js(&p.value)
                        )),
                    }
                }
                out.push_str("    },\n");
            }
            out.push_str(")\nprint(resposta.status_code, resposta.text)");
            out
        }
        "httpie" => {
            let mut words = vec!["http".to_string()];
            if !parts.is_empty() {
                words.push("--multipart".into());
            }
            if let Some(b) = &body {
                words.push(format!("--raw {}", sh(b)));
            }
            words.push(method.to_string());
            words.push(sh(&url));
            for h in &headers {
                words.push(sh(&format!("{}:{}", h.name, h.value)));
            }
            for p in parts {
                let sep = if p.value.starts_with('@') { "" } else { "=" };
                words.push(sh(&format!("{}{sep}{}", p.name, p.value)));
            }
            words.join(" ")
        }
        "powershell" => {
            let mut out = String::new();
            // Content-Type tem parâmetro próprio no Invoke-RestMethod.
            let (content_type, rest): (Vec<&Pair>, Vec<&Pair>) = headers
                .iter()
                .partition(|h| h.name.eq_ignore_ascii_case("content-type"));
            if !rest.is_empty() {
                out.push_str("$headers = @{\n");
                for h in &rest {
                    out.push_str(&format!("  {} = {}\n", ps(&h.name), ps(&h.value)));
                }
                out.push_str("}\n");
            }
            out.push_str(&format!(
                "Invoke-RestMethod -Method {method} -Uri {}",
                ps(&url)
            ));
            if !rest.is_empty() {
                out.push_str(" -Headers $headers");
            }
            if let Some(t) = content_type.first() {
                out.push_str(&format!(" -ContentType {}", ps(&t.value)));
            }
            if let Some(b) = &body {
                out.push_str(&format!(" -Body {}", ps(b)));
            }
            out
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoting_survives_apostrophes() {
        let r = Request {
            method: "POST".into(),
            url: "http://a".into(),
            params: vec![Pair::new("q", "a b")],
            body: Body::Text {
                content: "d'água".into(),
            },
            ..Default::default()
        };
        let curl = generate(&r, "curl").unwrap();
        assert!(curl.contains("'http://a?q=a+b'"));
        assert!(curl.contains(r"'d'\''água'"));
        assert!(generate(&r, "powershell").unwrap().contains("'d''água'"));
        for lang in ["javascript", "python", "httpie"] {
            assert!(generate(&r, lang).is_some());
        }
        assert!(generate(&r, "cobol").is_none());
    }

    #[test]
    fn curl_output_imports_back() {
        let r = Request {
            method: "PUT".into(),
            url: "http://a/x".into(),
            body: Body::Json {
                content: "{\"n\":\"d'e\"}".into(),
            },
            ..Default::default()
        };
        let back = crate::http::import::curl(&generate(&r, "curl").unwrap()).unwrap();
        assert_eq!(
            (back.method, back.url, back.body),
            (r.method, r.url, r.body)
        );
    }
}
