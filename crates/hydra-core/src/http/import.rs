// SPDX-License-Identifier: GPL-3.0-or-later
//! Importadores: Postman v2.1, Insomnia v4, arquivos `.http` e `curl` colado.

use super::{Auth, Body, Collection, Pair, Request};
use anyhow::{bail, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::Value;

#[derive(Debug, Default)]
pub struct Imported {
    pub collection: Collection,
    pub variables: Vec<Pair>,
    pub warnings: Vec<String>,
}

fn s(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn pairs(v: &Value, key: &str) -> Vec<Pair> {
    v.as_array()
        .into_iter()
        .flatten()
        .map(|i| Pair {
            name: s(&i[key]),
            value: s(&i["value"]),
            disabled: i["disabled"].as_bool().unwrap_or(false),
        })
        .collect()
}

/// Escolhe o formato pelo conteúdo.
pub fn auto(text: &str, name: &str) -> Result<Imported> {
    let trimmed = text.trim_start();
    if trimmed.starts_with("curl ") {
        let request = curl(trimmed)?;
        return Ok(Imported {
            collection: Collection {
                name: name.into(),
                source: "curl".into(),
                requests: vec![request],
            },
            ..Default::default()
        });
    }
    if trimmed.starts_with('{') {
        let v: Value = serde_json::from_str(trimmed).context("JSON inválido")?;
        if v["info"]["schema"]
            .as_str()
            .is_some_and(|x| x.contains("v2"))
        {
            return Ok(postman(&v));
        }
        if v["__export_format"].is_number() {
            return Ok(insomnia(&v));
        }
        bail!("JSON não reconhecido: use uma coleção Postman v2.1 ou uma exportação do Insomnia");
    }
    let imported = http_file(text, name);
    if imported.collection.requests.is_empty() {
        bail!("nenhuma requisição encontrada");
    }
    Ok(imported)
}

fn postman_auth(v: &Value) -> Auth {
    let kind = v["type"].as_str().unwrap_or("");
    let field = |k: &str| {
        v[kind]
            .as_array()
            .into_iter()
            .flatten()
            .find(|i| i["key"] == k)
            .map(|i| s(&i["value"]))
            .unwrap_or_default()
    };
    match kind {
        "bearer" => Auth::Bearer {
            token: field("token"),
        },
        "basic" => Auth::Basic {
            user: field("username"),
            password: field("password"),
        },
        "apikey" => Auth::ApiKey {
            name: field("key"),
            value: field("value"),
            in_query: field("in") == "query",
        },
        _ => Auth::None,
    }
}

fn postman_items(items: &Value, folder: &str, inherited: &Auth, out: &mut Imported) {
    for item in items.as_array().into_iter().flatten() {
        let name = s(&item["name"]);
        if item["event"].as_array().is_some_and(|e| !e.is_empty()) {
            out.warnings
                .push(format!("{name}: scripts do Postman foram ignorados"));
        }
        if item["item"].is_array() {
            let auth = if item["auth"].is_object() {
                postman_auth(&item["auth"])
            } else {
                inherited.clone()
            };
            let path = if folder.is_empty() {
                name
            } else {
                format!("{folder}/{name}")
            };
            postman_items(&item["item"], &path, &auth, out);
            continue;
        }
        let r = &item["request"];
        let url = &r["url"];
        let raw = if url.is_string() {
            s(url)
        } else {
            s(&url["raw"])
        };
        let params = pairs(&url["query"], "key");
        let url = if params.is_empty() {
            raw
        } else {
            raw.split('?').next().unwrap_or_default().to_string()
        };
        let body = &r["body"];
        let body = match body["mode"].as_str() {
            Some("raw") => {
                let content = s(&body["raw"]);
                if body["options"]["raw"]["language"] == "json"
                    || content.trim_start().starts_with(['{', '['])
                {
                    Body::Json { content }
                } else {
                    Body::Text { content }
                }
            }
            Some("urlencoded") => Body::Form {
                fields: pairs(&body["urlencoded"], "key"),
            },
            Some("formdata") => Body::Multipart {
                fields: body["formdata"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|f| {
                        let value = if f["type"] == "file" {
                            format!("@{}", s(&f["src"]))
                        } else {
                            s(&f["value"])
                        };
                        Pair::new(s(&f["key"]), value)
                    })
                    .collect(),
            },
            _ => Body::None,
        };
        out.collection.requests.push(Request {
            name,
            folder: folder.to_string(),
            method: r["method"].as_str().unwrap_or("GET").to_uppercase(),
            url,
            headers: pairs(&r["header"], "key"),
            params,
            body,
            auth: if r["auth"].is_object() {
                postman_auth(&r["auth"])
            } else {
                inherited.clone()
            },
        });
    }
}

fn postman(v: &Value) -> Imported {
    let mut out = Imported::default();
    out.collection.name = s(&v["info"]["name"]);
    out.collection.source = "Postman".into();
    out.variables = pairs(&v["variable"], "key");
    let auth = postman_auth(&v["auth"]);
    postman_items(&v["item"], "", &auth, &mut out);
    out
}

fn insomnia(v: &Value) -> Imported {
    let mut out = Imported::default();
    out.collection.source = "Insomnia".into();
    let resources = v["resources"].as_array().cloned().unwrap_or_default();
    let folder_of = |mut parent: String| {
        let mut names = Vec::new();
        // limite evita laço em arquivo malformado
        for _ in 0..32 {
            let Some(group) = resources
                .iter()
                .find(|r| r["_id"] == parent.as_str() && r["_type"] == "request_group")
            else {
                break;
            };
            names.push(s(&group["name"]));
            parent = s(&group["parentId"]);
        }
        names.reverse();
        names.join("/")
    };
    // O Insomnia usa {{ _.nome }}
    let fix = |t: String| {
        t.replace("{{ _.", "{{")
            .replace("{{_.", "{{")
            .replace(" }}", "}}")
    };
    for r in &resources {
        match r["_type"].as_str() {
            Some("workspace") => out.collection.name = s(&r["name"]),
            Some("environment") => {
                for (k, val) in r["data"].as_object().into_iter().flatten() {
                    out.variables.push(Pair::new(k.clone(), s(val)));
                }
            }
            Some("request") => {
                let body = &r["body"];
                let mime = body["mimeType"].as_str().unwrap_or("");
                let content = fix(s(&body["text"]));
                let body = if mime.contains("json") {
                    Body::Json { content }
                } else if mime.contains("urlencoded") {
                    Body::Form {
                        fields: pairs(&body["params"], "name"),
                    }
                } else if mime.contains("multipart") {
                    Body::Multipart {
                        fields: pairs(&body["params"], "name"),
                    }
                } else if content.is_empty() {
                    Body::None
                } else {
                    Body::Text { content }
                };
                let a = &r["authentication"];
                let auth = match a["type"].as_str() {
                    Some("bearer") => Auth::Bearer {
                        token: fix(s(&a["token"])),
                    },
                    Some("basic") => Auth::Basic {
                        user: fix(s(&a["username"])),
                        password: fix(s(&a["password"])),
                    },
                    Some("apikey") => Auth::ApiKey {
                        name: s(&a["key"]),
                        value: fix(s(&a["value"])),
                        in_query: a["addTo"] == "queryParams",
                    },
                    _ => Auth::None,
                };
                let mut headers = pairs(&r["headers"], "name");
                for h in &mut headers {
                    h.value = fix(std::mem::take(&mut h.value));
                }
                out.collection.requests.push(Request {
                    name: s(&r["name"]),
                    folder: folder_of(s(&r["parentId"])),
                    method: r["method"].as_str().unwrap_or("GET").to_uppercase(),
                    url: fix(s(&r["url"])),
                    headers,
                    params: pairs(&r["parameters"], "name"),
                    body,
                    auth,
                });
            }
            _ => {}
        }
    }
    out
}

const METHODS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/// Formato do REST Client: blocos separados por `###`.
pub fn http_file(text: &str, name: &str) -> Imported {
    let mut out = Imported::default();
    out.collection.name = name.into();
    out.collection.source = ".http".into();
    let mut blocks: Vec<(String, Vec<&str>)> = vec![(String::new(), Vec::new())];
    for line in text.lines() {
        if let Some(title) = line.strip_prefix("###") {
            blocks.push((title.trim().to_string(), Vec::new()));
        } else if let Some(block) = blocks.last_mut() {
            block.1.push(line);
        }
    }
    for (title, lines) in blocks {
        let mut lines = lines.into_iter();
        let mut request = Request {
            name: title,
            ..Default::default()
        };
        for line in lines.by_ref() {
            let line = line.trim();
            if let Some(var) = line.strip_prefix('@') {
                if let Some((k, v)) = var.split_once('=') {
                    out.variables.push(Pair::new(k.trim(), v.trim()));
                }
                continue;
            }
            if let Some(comment) = line.strip_prefix('#').or_else(|| line.strip_prefix("//")) {
                let comment = comment.trim();
                if let Some(n) = comment.strip_prefix("@name ") {
                    request.name = n.trim().into();
                } else if let Some(f) = comment.strip_prefix("@folder ") {
                    request.folder = f.trim().into();
                }
                continue;
            }
            if line.is_empty() {
                continue;
            }
            let mut parts = line.split_whitespace();
            let first = parts.next().unwrap_or_default();
            if METHODS.contains(&first) {
                request.method = first.into();
                request.url = parts.next().unwrap_or_default().into();
            } else if first.starts_with("http") || first.starts_with("{{") {
                request.method = "GET".into();
                request.url = first.into();
            }
            break;
        }
        if request.url.is_empty() {
            continue;
        }
        for line in lines.by_ref() {
            if line.trim().is_empty() {
                break;
            }
            let t = line.trim();
            if t.starts_with(['?', '&']) {
                request.url.push_str(t);
            } else if let Some((k, v)) = t.split_once(':') {
                request.headers.push(Pair::new(k.trim(), v.trim()));
            }
        }
        let content = lines.collect::<Vec<_>>().join("\n").trim().to_string();
        if !content.is_empty() {
            let json = content.starts_with(['{', '[']);
            request.body = if json {
                Body::Json { content }
            } else {
                Body::Text { content }
            };
        }
        restore_auth_and_forms(&mut request);
        if let Some((path, query)) = request.url.split_once('?') {
            request.params = query
                .split('&')
                .filter(|p| !p.is_empty())
                .map(|p| {
                    let (k, v) = p.split_once('=').unwrap_or((p, ""));
                    Pair::new(k, v)
                })
                .collect();
            request.url = path.to_string();
        }
        if request.name.is_empty() {
            request.name = format!("{} {}", request.method, request.url);
        }
        out.collection.requests.push(request);
    }
    out
}

fn restore_auth_and_forms(r: &mut Request) {
    let find = |r: &Request, name: &str| {
        r.headers
            .iter()
            .position(|h| h.name.eq_ignore_ascii_case(name))
    };
    if let Some(i) = find(r, "authorization") {
        let words: Vec<&str> = r.headers[i].value.split_whitespace().collect();
        let auth = match words.as_slice() {
            ["Bearer", token] => Some(Auth::Bearer {
                token: token.to_string(),
            }),
            // sintaxe do REST Client: Basic usuário senha
            ["Basic", user, password] => Some(Auth::Basic {
                user: user.to_string(),
                password: password.to_string(),
            }),
            _ => None,
        };
        if let Some(auth) = auth {
            r.auth = auth;
            r.headers.remove(i);
        }
    }
    let Some(i) = find(r, "content-type") else {
        return;
    };
    let (Body::Text { content } | Body::Json { content }) = &r.body else {
        return;
    };
    let kind = r.headers[i].value.to_lowercase();
    let fields = || {
        content
            .split(['&', '\n'])
            .filter(|p| !p.is_empty())
            .map(|p| {
                let (k, v) = p.split_once('=').unwrap_or((p, ""));
                Pair::new(k, v)
            })
            .collect::<Vec<_>>()
    };
    if kind == "application/x-www-form-urlencoded" {
        r.body = Body::Form { fields: fields() };
        r.headers.remove(i);
    } else if kind == "multipart/form-data" {
        r.body = Body::Multipart { fields: fields() };
        r.headers.remove(i);
    }
}

/// Escreve a coleção como `.http` (vai bem no git).
pub fn to_http_file(collection: &Collection) -> String {
    let mut out = String::new();
    for r in &collection.requests {
        out.push_str(&format!("### {}\n", r.name.replace('\n', " ")));
        if !r.folder.is_empty() {
            out.push_str(&format!("# @folder {}\n", r.folder));
        }
        let mut query: Vec<String> = r
            .params
            .iter()
            .filter(|p| !p.disabled)
            .map(|p| format!("{}={}", p.name, p.value))
            .collect();
        if let Auth::ApiKey {
            name,
            value,
            in_query: true,
        } = &r.auth
        {
            query.push(format!("{name}={value}"));
        }
        let separator = if query.is_empty() { "" } else { "?" };
        out.push_str(&format!(
            "{} {}{separator}{}\n",
            r.method,
            r.url,
            query.join("&")
        ));
        for h in r.headers.iter().filter(|h| !h.disabled) {
            out.push_str(&format!("{}: {}\n", h.name, h.value));
        }
        match &r.auth {
            Auth::Bearer { token } => out.push_str(&format!("Authorization: Bearer {token}\n")),
            Auth::Basic { user, password } => {
                out.push_str(&format!("Authorization: Basic {user} {password}\n"))
            }
            Auth::ApiKey {
                name,
                value,
                in_query: false,
            } => out.push_str(&format!("{name}: {value}\n")),
            _ => {}
        }
        match &r.body {
            Body::Json { content } | Body::Text { content } => {
                out.push_str(&format!("\n{content}\n"))
            }
            Body::Form { fields } => {
                let joined: Vec<String> = fields
                    .iter()
                    .map(|f| format!("{}={}", f.name, f.value))
                    .collect();
                out.push_str(&format!(
                    "Content-Type: application/x-www-form-urlencoded\n\n{}\n",
                    joined.join("&")
                ));
            }
            Body::Multipart { fields } => {
                let joined: Vec<String> = fields
                    .iter()
                    .map(|f| format!("{}={}", f.name, f.value))
                    .collect();
                out.push_str(&format!(
                    "Content-Type: multipart/form-data\n\n{}\n",
                    joined.join("\n")
                ));
            }
            Body::None => {}
        }
        out.push('\n');
    }
    out
}

/// Divide como um shell POSIX (aspas e `\` no fim da linha). Nada é executado.
pub fn split_command(text: &str) -> Result<Vec<String>> {
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            ' ' | '\t' | '\n' | '\r' => words.extend(word.take()),
            '\'' => {
                let w = word.get_or_insert_with(String::new);
                loop {
                    match chars.next() {
                        Some('\'') => break,
                        Some(c) => w.push(c),
                        None => bail!("aspas não fechadas"),
                    }
                }
            }
            '$' if chars.peek() == Some(&'\'') => {}
            '"' => {
                let w = word.get_or_insert_with(String::new);
                loop {
                    match chars.next() {
                        Some('"') => break,
                        Some('\\') if matches!(chars.peek(), Some('"' | '\\' | '$' | '`')) => {
                            w.extend(chars.next())
                        }
                        Some(c) => w.push(c),
                        None => bail!("aspas não fechadas"),
                    }
                }
            }
            '\\' => match chars.next() {
                Some('\n') => {}
                Some('\r') => {
                    chars.next();
                }
                Some(c) => word.get_or_insert_with(String::new).push(c),
                None => {}
            },
            c => word.get_or_insert_with(String::new).push(c),
        }
    }
    words.extend(word);
    Ok(words)
}

pub fn curl(command: &str) -> Result<Request> {
    let words = split_command(command)?;
    let mut args = words.into_iter().skip_while(|w| w != "curl").skip(1);
    let mut r = Request::default();
    let mut data: Vec<String> = Vec::new();
    let mut form = Vec::new();
    let mut get = false;
    while let Some(arg) = args.next() {
        let mut value = || {
            args.next()
                .with_context(|| format!("falta o valor de {arg}"))
        };
        match arg.as_str() {
            "-X" | "--request" => r.method = value()?.to_uppercase(),
            "-H" | "--header" => {
                let h = value()?;
                if let Some((k, v)) = h.split_once(':') {
                    r.headers.push(Pair::new(k.trim(), v.trim()));
                }
            }
            "-d" | "--data" | "--data-raw" | "--data-binary" | "--data-urlencode" => {
                data.push(value()?)
            }
            "--json" => {
                data.push(value()?);
                r.headers
                    .push(Pair::new("Content-Type", "application/json"));
            }
            "-F" | "--form" => {
                let f = value()?;
                let (k, v) = f.split_once('=').unwrap_or((&f, ""));
                form.push(Pair::new(k, v));
            }
            "-u" | "--user" => {
                let u = value()?;
                let (user, password) = u.split_once(':').unwrap_or((&u, ""));
                r.auth = Auth::Basic {
                    user: user.into(),
                    password: password.into(),
                };
            }
            "-A" | "--user-agent" => r.headers.push(Pair::new("User-Agent", value()?)),
            "-b" | "--cookie" => r.headers.push(Pair::new("Cookie", value()?)),
            "--url" => r.url = value()?,
            "-G" | "--get" => get = true,
            "-I" | "--head" => r.method = "HEAD".into(),
            "-o" | "--output" | "-m" | "--max-time" | "--connect-timeout" | "-x" | "--proxy" => {
                value()?;
            }
            a if a.starts_with('-') => {}
            _ => r.url = arg,
        }
    }
    if r.url.is_empty() {
        bail!("não achei a URL no comando curl");
    }
    // Basic em header vira autenticação, para o segredo poder ir para o cofre.
    if let Some(i) = r
        .headers
        .iter()
        .position(|h| h.name.eq_ignore_ascii_case("authorization") && h.value.starts_with("Basic "))
    {
        let decoded = B64.decode(r.headers[i].value[6..].trim()).ok();
        if let Some(text) = decoded.and_then(|d| String::from_utf8(d).ok()) {
            if let Some((user, password)) = text.split_once(':') {
                r.auth = Auth::Basic {
                    user: user.into(),
                    password: password.into(),
                };
                r.headers.remove(i);
            }
        }
    }
    if get && !data.is_empty() {
        for d in data.drain(..) {
            let (k, v) = d.split_once('=').unwrap_or((&d, ""));
            r.params.push(Pair::new(k, v));
        }
    }
    if !form.is_empty() {
        r.body = Body::Multipart { fields: form };
    } else if !data.is_empty() {
        let content = data.join("&");
        r.body = if content.trim_start().starts_with(['{', '[']) {
            Body::Json { content }
        } else {
            Body::Text { content }
        };
        if r.method.is_empty() {
            r.method = "POST".into();
        }
        if matches!(r.body, Body::Text { .. })
            && !r
                .headers
                .iter()
                .any(|h| h.name.eq_ignore_ascii_case("content-type"))
        {
            r.headers.push(Pair::new(
                "Content-Type",
                "application/x-www-form-urlencoded",
            ));
        }
    }
    if r.method.is_empty() {
        r.method = if matches!(r.body, Body::Multipart { .. }) {
            "POST"
        } else {
            "GET"
        }
        .into();
    }
    r.name = format!("{} {}", r.method, r.url);
    Ok(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn curl_with_quotes_and_continuations() {
        let r = curl("curl -X POST 'https://a.dev/v1' \\\n  -H \"Content-Type: application/json\" \\\n  -d '{\"a\": \"b c\"}'").unwrap();
        assert_eq!(r.method, "POST");
        assert_eq!(
            r.body,
            Body::Json {
                content: "{\"a\": \"b c\"}".into()
            }
        );
        let r = curl("curl -u ana:pw https://a.dev").unwrap();
        assert_eq!(
            (r.method.as_str(), r.auth),
            (
                "GET",
                Auth::Basic {
                    user: "ana".into(),
                    password: "pw".into()
                }
            )
        );
        assert!(curl("curl -H 'a: b'").is_err());
        assert!(curl("curl 'aberto").is_err());
    }

    #[test]
    fn http_file_roundtrip() {
        let imported = http_file("@base = http://x\n### Entrar\nPOST {{base}}/login?v=1\nContent-Type: application/json\n\n{\"u\":1}\n### \nGET http://y\n", "api");
        let reqs = &imported.collection.requests;
        assert_eq!(reqs.len(), 2);
        assert_eq!(reqs[0].name, "Entrar");
        assert_eq!(reqs[0].params, [Pair::new("v", "1")]);
        assert_eq!(imported.variables[0].value, "http://x");
        let again = http_file(&to_http_file(&imported.collection), "api");
        assert_eq!(again.collection.requests, *reqs);
    }

    #[test]
    fn saved_requests_keep_auth_and_forms() {
        let original = Collection {
            requests: vec![
                Request {
                    name: "a".into(),
                    method: "POST".into(),
                    url: "http://x".into(),
                    auth: Auth::Basic {
                        user: "{{u}}".into(),
                        password: "{{p}}".into(),
                    },
                    body: Body::Form {
                        fields: vec![Pair::new("k", "v"), Pair::new("z", "1")],
                    },
                    ..Default::default()
                },
                Request {
                    name: "b".into(),
                    method: "POST".into(),
                    url: "http://y".into(),
                    auth: Auth::Bearer {
                        token: "{{t}}".into(),
                    },
                    body: Body::Multipart {
                        fields: vec![Pair::new("f", "@/tmp/a b.png")],
                    },
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let back = http_file(&to_http_file(&original), "");
        assert_eq!(back.collection.requests, original.requests);
    }

    #[test]
    fn postman_and_insomnia() {
        let p = auto(r#"{"info":{"name":"API","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
          "auth":{"type":"bearer","bearer":[{"key":"token","value":"t"}]},
          "item":[{"name":"Pedidos","item":[{"name":"Listar","event":[{}],"request":{"method":"GET","url":{"raw":"{{base}}/p?s=1","query":[{"key":"s","value":"1"}]}}}]}]}"#, "x").unwrap();
        assert_eq!(p.collection.requests[0].folder, "Pedidos");
        assert_eq!(p.collection.requests[0].url, "{{base}}/p");
        assert_eq!(
            p.collection.requests[0].auth,
            Auth::Bearer { token: "t".into() }
        );
        assert_eq!(p.warnings.len(), 1);
        let i = auto(r#"{"__export_format":4,"resources":[{"_id":"g","_type":"request_group","name":"G","parentId":"w"},
          {"_id":"r","_type":"request","parentId":"g","name":"R","method":"get","url":"{{ _.base }}/a"}]}"#, "x").unwrap();
        assert_eq!(i.collection.requests[0].url, "{{base}}/a");
        assert_eq!(i.collection.requests[0].folder, "G");
    }
}
