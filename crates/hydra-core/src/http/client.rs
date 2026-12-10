// SPDX-License-Identifier: GPL-3.0-or-later
//! Envio, direto ou por dentro de uma conexão SSH, com proteção de produção.

use super::{codegen, Body, Pair, Request};
use crate::config::HttpSettings;
use crate::http::env::Environment;
use crate::ssh::tunnel::{Tunnel, TunnelKind, TunnelSpec};
use crate::ssh::SshSession;
use serde::Serialize;
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const CONFIRMATION_WORD: &str = "producao";

#[derive(Debug, Serialize, thiserror::Error)]
#[serde(tag = "tipo", content = "detalhe", rename_all = "snake_case")]
pub enum HttpError {
    #[error("variáveis sem valor: {0:?}")]
    MissingVariables(Vec<String>),
    #[error("este ambiente é só leitura")]
    ReadOnly,
    #[error("confirme digitando \"producao\"")]
    NeedsConfirmation,
    #[error("tempo esgotado")]
    Timeout,
    #[error("endereço não encontrado: {0}")]
    Dns(String),
    #[error("certificado não confiável: {0}")]
    Tls(String),
    #[error("conexão recusada: {0}")]
    Refused(String),
    #[error("resposta maior que o limite de {0} MB")]
    TooLarge(u64),
    #[error("{0}")]
    Other(String),
}

#[derive(Debug, Serialize, Default)]
pub struct Timing {
    pub dns_ms: Option<u128>,
    pub wait_ms: u128,
    pub download_ms: u128,
    pub total_ms: u128,
}

#[derive(Debug, Serialize)]
pub struct Response {
    pub status: u16,
    pub status_text: String,
    pub url: String,
    pub headers: Vec<Pair>,
    pub cookies: Vec<String>,
    pub body: String,
    pub binary: bool,
    pub size: usize,
    pub timing: Timing,
}

/// Regras do ambiente valem no núcleo, não só na tela.
pub fn guard(
    method: &str,
    env: Option<&Environment>,
    confirmation: Option<&str>,
) -> Result<(), HttpError> {
    let Some(env) = env else { return Ok(()) };
    let method = method.to_ascii_uppercase();
    if env.read_only && !matches!(method.as_str(), "GET" | "HEAD" | "OPTIONS") {
        return Err(HttpError::ReadOnly);
    }
    let writes = !matches!(method.as_str(), "GET" | "HEAD" | "OPTIONS");
    if env.confirm_writes && writes && confirmation != Some(CONFIRMATION_WORD) {
        return Err(HttpError::NeedsConfirmation);
    }
    Ok(())
}

fn classify(e: reqwest::Error) -> HttpError {
    if e.is_timeout() {
        return HttpError::Timeout;
    }
    let mut chain = e.to_string();
    let mut source = std::error::Error::source(&e);
    while let Some(s) = source {
        chain.push_str(": ");
        chain.push_str(&s.to_string());
        source = s.source();
    }
    let lower = chain.to_lowercase();
    if lower.contains("dns") || lower.contains("lookup") {
        HttpError::Dns(chain)
    } else if lower.contains("certificate") {
        HttpError::Tls(chain)
    } else if lower.contains("refused") {
        HttpError::Refused(chain)
    } else {
        HttpError::Other(chain)
    }
}

fn other(e: impl std::fmt::Display) -> HttpError {
    HttpError::Other(e.to_string())
}

/// `request` já deve vir resolvida (sem `{{variáveis}}`).
pub async fn send(
    request: &Request,
    settings: &HttpSettings,
    via: Option<Arc<SshSession>>,
) -> Result<Response, HttpError> {
    let url = url::Url::parse(&codegen::full_url(request))
        .map_err(|e| other(format!("URL inválida: {e}")))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(other("só http e https"));
    }
    let host = url.host_str().unwrap_or_default().to_string();

    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(settings.tempo_limite_s.max(1)))
        .user_agent(settings.user_agent.clone())
        .redirect(if settings.seguir_redirecionamentos {
            reqwest::redirect::Policy::limited(10)
        } else {
            reqwest::redirect::Policy::none()
        });
    if settings.tls_excecoes.iter().any(|h| h == &host) {
        // A exceção vale só para este host, então também não seguimos para outro.
        builder = builder
            .danger_accept_invalid_certs(true)
            .redirect(reqwest::redirect::Policy::none());
    }
    let mut tunnel = None;
    if let Some(session) = via {
        // SOCKS dentro do SSH: o nome é resolvido no servidor e o TLS segue ponta a ponta.
        let spec = TunnelSpec {
            kind: TunnelKind::Dinamico,
            listen_port: 0,
            target_host: String::new(),
            target_port: 0,
        };
        let t = Tunnel::open(session, &spec).await.map_err(other)?;
        let proxy =
            reqwest::Proxy::all(format!("socks5h://127.0.0.1:{}", t.port)).map_err(other)?;
        builder = builder.proxy(proxy);
        tunnel = Some(t);
    } else if !settings.proxy.is_empty() {
        builder = builder.proxy(reqwest::Proxy::all(&settings.proxy).map_err(other)?);
    }
    let result = perform(builder, request, url, settings, tunnel.is_none()).await;
    if let Some(t) = tunnel {
        t.close().await;
    }
    result
}

async fn perform(
    builder: reqwest::ClientBuilder,
    request: &Request,
    url: url::Url,
    settings: &HttpSettings,
    direct: bool,
) -> Result<Response, HttpError> {
    let client = builder.build().map_err(classify)?;
    let start = Instant::now();
    let mut timing = Timing::default();
    if direct && settings.proxy.is_empty() {
        if let (Some(host), Some(port)) = (url.host_str(), url.port_or_known_default()) {
            let found = tokio::net::lookup_host((host.trim_matches(['[', ']']), port)).await;
            if let Err(e) = found {
                return Err(HttpError::Dns(format!("{host}: {e}")));
            }
            timing.dns_ms = Some(start.elapsed().as_millis());
        }
    }
    let method = reqwest::Method::from_bytes(request.method.as_bytes()).map_err(other)?;
    let mut call = client.request(method, url);
    for h in codegen::headers(request) {
        call = call.header(h.name, h.value);
    }
    call = match &request.body {
        Body::None => call,
        Body::Json { content } | Body::Text { content } => call.body(content.clone()),
        Body::Form { fields } => call.body(
            url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(fields.iter().map(|f| (&f.name, &f.value)))
                .finish(),
        ),
        Body::Multipart { fields } => {
            let mut form = reqwest::multipart::Form::new();
            for f in fields {
                form = match f.value.strip_prefix('@') {
                    Some(path) => {
                        let data = tokio::fs::read(path)
                            .await
                            .map_err(|e| other(format!("{path}: {e}")))?;
                        let name = std::path::Path::new(path)
                            .file_name()
                            .map(|n| n.to_string_lossy().into_owned())
                            .unwrap_or_default();
                        form.part(
                            f.name.clone(),
                            reqwest::multipart::Part::bytes(data).file_name(name),
                        )
                    }
                    None => form.text(f.name.clone(), f.value.clone()),
                };
            }
            call.multipart(form)
        }
    };
    let mut response = call.send().await.map_err(classify)?;
    timing.wait_ms = start.elapsed().as_millis();
    let status = response.status();
    let final_url = response.url().to_string();
    let headers: Vec<Pair> = response
        .headers()
        .iter()
        .map(|(k, v)| Pair::new(k.as_str(), String::from_utf8_lossy(v.as_bytes())))
        .collect();
    let cookies = headers
        .iter()
        .filter(|h| h.name == "set-cookie")
        .map(|h| h.value.clone())
        .collect();
    let limit = settings.tamanho_maximo_mb.max(1);
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(classify)? {
        data.extend_from_slice(&chunk);
        if data.len() as u64 > limit * 1024 * 1024 {
            return Err(HttpError::TooLarge(limit));
        }
    }
    timing.total_ms = start.elapsed().as_millis();
    timing.download_ms = timing.total_ms - timing.wait_ms;
    let size = data.len();
    let (body, binary) = match String::from_utf8(data) {
        Ok(text) => (text, false),
        Err(_) => (String::new(), true),
    };
    Ok(Response {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").into(),
        url: final_url,
        headers,
        cookies,
        body,
        binary,
        size,
        timing,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn production_rules() {
        let env = Environment {
            confirm_writes: true,
            ..Default::default()
        };
        assert!(guard("get", Some(&env), None).is_ok());
        assert!(matches!(
            guard("DELETE", Some(&env), None),
            Err(HttpError::NeedsConfirmation)
        ));
        assert!(matches!(
            guard("post", Some(&env), Some("sim")),
            Err(HttpError::NeedsConfirmation)
        ));
        assert!(guard("POST", Some(&env), Some("producao")).is_ok());
        let ro = Environment {
            read_only: true,
            ..Default::default()
        };
        assert!(matches!(
            guard("PATCH", Some(&ro), Some("producao")),
            Err(HttpError::ReadOnly)
        ));
    }

    #[tokio::test]
    async fn sends_to_a_local_server_and_limits_size() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let big = String::from_utf8_lossy(&buf[..n]).contains("/big");
                let body = if big {
                    "x".repeat(2 * 1024 * 1024)
                } else {
                    "{\"ok\":true}".into()
                };
                let reply = format!("HTTP/1.1 201 Created\r\nset-cookie: a=1\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
                let _ = socket.write_all(reply.as_bytes()).await;
            }
        });
        let mut request = Request {
            method: "GET".into(),
            url: format!("http://127.0.0.1:{port}/"),
            ..Default::default()
        };
        let settings = HttpSettings {
            tamanho_maximo_mb: 1,
            ..Default::default()
        };
        let response = send(&request, &settings, None).await.unwrap();
        assert_eq!(
            (response.status, response.body.as_str()),
            (201, "{\"ok\":true}")
        );
        assert_eq!(response.cookies, ["a=1"]);
        request.url.push_str("big");
        assert!(matches!(
            send(&request, &settings, None).await,
            Err(HttpError::TooLarge(1))
        ));
        request.url = "http://127.0.0.1:1/".into();
        assert!(matches!(
            send(&request, &settings, None).await,
            Err(HttpError::Refused(_))
        ));
    }
}
