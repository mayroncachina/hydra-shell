// SPDX-License-Identifier: GPL-3.0-or-later
//! IA opcional: explicar um comando e o que ele mostrou, e sugerir um comando a partir de um
//! pedido. Começa desligada e só roda quando a pessoa pede. Dois provedores:
//! - Ollama: roda no computador (ou na rede), nada sai daqui;
//! - Claude: na nuvem, com a chave guardada só no cofre do sistema (nunca vai para a interface).
//!
//! Nada do que é enviado ou recebido vai para o log. O comando sugerido volta como texto: quem
//! decide rodar é a pessoa, na interface.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::config::{AiConfig, SettingsState};

const KEYRING_SERVICE: &str = "Hydra Shell";
const KEYRING_USER: &str = "ia:claude";
/// Teto do que vai para a IA (a saída é cortada pelo começo, que costuma importar menos).
const MAX_OUTPUT: usize = 12_000;
const MAX_TEXT: usize = 2_000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    /// "desligada", "ollama" ou "claude".
    provider: String,
    model: String,
    /// Só para a Claude: se já tem chave no cofre (a chave em si nunca sai daqui).
    has_key: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    /// Vazio quando a IA não achou um comando que faça o pedido.
    command: String,
    explanation: String,
}

fn key_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())
}

fn stored_key() -> Option<String> {
    key_entry()
        .ok()?
        .get_password()
        .ok()
        .filter(|k| !k.trim().is_empty())
}

fn current(state: &State<'_, SettingsState>) -> AiConfig {
    state.0.lock().unwrap().config.ai.clone()
}

fn model_of(cfg: &AiConfig) -> &str {
    match cfg.provider.as_str() {
        "ollama" => &cfg.ollama_model,
        "claude" => &cfg.claude_model,
        _ => "",
    }
}

#[tauri::command]
pub fn ai_status(state: State<'_, SettingsState>) -> AiStatus {
    let cfg = current(&state);
    AiStatus {
        model: model_of(&cfg).to_string(),
        has_key: stored_key().is_some(),
        provider: cfg.provider,
    }
}

/// Guarda a chave da API da Claude no cofre. Vazia apaga.
#[tauri::command]
pub fn ai_set_key(key: String) -> Result<(), String> {
    let key = key.trim();
    let entry = key_entry()?;
    if key.is_empty() {
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        };
    }
    if key.len() > 300 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Essa chave não parece uma chave da API".into());
    }
    entry.set_password(key).map_err(|e| e.to_string())
}

/// Confere se o provedor responde. Para o Ollama, lista os modelos que estão no computador.
#[tauri::command]
pub async fn ai_check(state: State<'_, SettingsState>) -> Result<String, String> {
    let cfg = current(&state);
    match cfg.provider.as_str() {
        "ollama" => {
            let names = ollama_models(&cfg.ollama_url).await?;
            if names.is_empty() {
                return Err(format!(
                    "O Ollama respondeu, mas não tem nenhum modelo. Rode: ollama pull {}",
                    cfg.ollama_model
                ));
            }
            let has = names.iter().any(|n| {
                n == &cfg.ollama_model || n.split(':').next() == Some(cfg.ollama_model.as_str())
            });
            Ok(if has {
                format!("O Ollama respondeu e tem o modelo {}.", cfg.ollama_model)
            } else {
                format!(
                    "O Ollama respondeu, mas não tem o modelo {}. Modelos que tem: {}. Rode: ollama pull {}",
                    cfg.ollama_model,
                    names.join(", "),
                    cfg.ollama_model
                )
            })
        }
        "claude" => {
            if stored_key().is_some() {
                Ok("A chave está guardada no cofre do sistema.".into())
            } else {
                Err("Falta a chave da API da Claude.".into())
            }
        }
        _ => Err("A IA está desligada.".into()),
    }
}

/// Explica o que um comando fez e, se deu erro, o porquê e como resolver.
#[tauri::command]
pub async fn ai_explain(
    state: State<'_, SettingsState>,
    command: String,
    output: String,
    context: String,
) -> Result<String, String> {
    let cfg = current(&state);
    let command = clip_start(&command, MAX_TEXT);
    let output = clip_end(&output, MAX_OUTPUT);
    let context = clip_start(&context, 300);
    if command.trim().is_empty() && output.trim().is_empty() {
        return Err("Não há comando nem saída para explicar".into());
    }
    let system = "Você é o assistente de um terminal. Responda em português do Brasil, curto e direto, \
        em texto simples (pode usar blocos ``` para comandos). Explique o que o comando fez. Se a saída \
        mostra um erro, diga a causa mais provável e como resolver, com o comando exato quando houver. \
        Não invente saídas que não estão no texto.";
    let user = format!(
        "Ambiente: {context}\n\nComando:\n```\n{command}\n```\n\nSaída (pode estar cortada no começo):\n```\n{output}\n```"
    );
    ask(&cfg, system, &user).await
}

/// Sugere um comando para um pedido em português. Não roda nada.
#[tauri::command]
pub async fn ai_suggest(
    state: State<'_, SettingsState>,
    request: String,
    context: String,
) -> Result<Suggestion, String> {
    let cfg = current(&state);
    let request = clip_start(&request, MAX_TEXT);
    if request.trim().is_empty() {
        return Err("Descreva o que você quer fazer".into());
    }
    let context = clip_start(&context, 300);
    let system = "Você sugere comandos de terminal. Responda em português do Brasil. Primeiro, um único \
        bloco ``` com o comando (uma linha; use encadeamento do próprio shell se precisar de mais de um \
        passo). Depois, de uma a três frases dizendo o que ele faz e qualquer risco (apaga dados, pede \
        administrador). Use a sintaxe do shell informado. Se não houver comando seguro para o pedido, não \
        escreva bloco nenhum e explique o porquê.";
    let user = format!("Ambiente: {context}\n\nPedido: {request}");
    let answer = ask(&cfg, system, &user).await?;
    Ok(split_suggestion(&answer))
}

async fn ask(cfg: &AiConfig, system: &str, user: &str) -> Result<String, String> {
    match cfg.provider.as_str() {
        "ollama" => ask_ollama(cfg, system, user).await,
        "claude" => ask_claude(cfg, system, user).await,
        _ => Err("A IA está desligada. Ligue em Configurações › IA.".into()),
    }
}

// ── Ollama ───────────────────────────────────────────────────────────────────

fn http() -> Result<reqwest::Client, String> {
    crate::requests::crypto();
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())
}

fn ollama_base(url: &str) -> Result<String, String> {
    let url = url.trim().trim_end_matches('/');
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("O endereço do Ollama deve começar com http:// ou https://".into());
    }
    Ok(url.to_string())
}

fn ollama_down(e: reqwest::Error) -> String {
    if e.is_connect() {
        "O Ollama não respondeu. Ele está instalado e aberto? (ollama.com)".into()
    } else if e.is_timeout() {
        "O Ollama demorou demais para responder".into()
    } else {
        format!("Erro ao falar com o Ollama: {e}")
    }
}

async fn ollama_models(url: &str) -> Result<Vec<String>, String> {
    #[derive(Deserialize)]
    struct Tags {
        #[serde(default)]
        models: Vec<Tag>,
    }
    #[derive(Deserialize)]
    struct Tag {
        name: String,
    }
    let base = ollama_base(url)?;
    let bytes = http()?
        .get(format!("{base}/api/tags"))
        .send()
        .await
        .map_err(ollama_down)?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .bytes()
        .await
        .map_err(|e| e.to_string())?;
    let tags: Tags = serde_json::from_slice(&bytes)
        .map_err(|_| "O Ollama respondeu algo inesperado".to_string())?;
    Ok(tags.models.into_iter().map(|t| t.name).collect())
}

async fn ask_ollama(cfg: &AiConfig, system: &str, user: &str) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Reply {
        message: Option<Msg>,
        error: Option<String>,
    }
    #[derive(Deserialize)]
    struct Msg {
        content: String,
    }
    let base = ollama_base(&cfg.ollama_url)?;
    let body = serde_json::json!({
        "model": cfg.ollama_model,
        "stream": false,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user },
        ],
    });
    let resp = http()?
        .post(format!("{base}/api/chat"))
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(ollama_down)?;
    let status = resp.status();
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let reply: Reply =
        serde_json::from_slice(&bytes).map_err(|_| format!("O Ollama respondeu {status}"))?;
    if let Some(err) = reply.error {
        return Err(if err.contains("not found") {
            format!(
                "O Ollama não tem o modelo {}. Rode: ollama pull {}",
                cfg.ollama_model, cfg.ollama_model
            )
        } else {
            format!("O Ollama recusou: {err}")
        });
    }
    if !status.is_success() {
        return Err(format!("O Ollama respondeu {status}"));
    }
    let text = reply.message.map(|m| m.content).unwrap_or_default();
    if text.trim().is_empty() {
        return Err("O Ollama não respondeu nada".into());
    }
    Ok(strip_think(&text))
}

/// Alguns modelos locais (os de "raciocínio") mandam o rascunho entre <think> e </think>.
fn strip_think(text: &str) -> String {
    match (text.find("<think>"), text.find("</think>")) {
        (Some(a), Some(b)) if a < b => format!("{}{}", &text[..a], &text[b + "</think>".len()..])
            .trim()
            .to_string(),
        _ => text.trim().to_string(),
    }
}

// ── Claude ───────────────────────────────────────────────────────────────────

async fn ask_claude(cfg: &AiConfig, system: &str, user: &str) -> Result<String, String> {
    use anthropic::types::beta::messages::{
        BetaContentBlock, BetaEffortLevel, BetaFallbacksParam, BetaMessageParam, BetaOutputConfig,
        BetaStopReason, MessageCreateParams,
    };

    let Some(key) = stored_key() else {
        return Err("Falta a chave da API da Claude. Coloque em Configurações › IA.".into());
    };
    crate::requests::crypto();
    let client = anthropic::Client::builder()
        .api_key(key)
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    // Respostas curtas: esforço baixo basta. Se o modelo recusar, o servidor tenta outro
    // modelo na mesma chamada (fallbacks).
    let params = MessageCreateParams::new(
        cfg.claude_model.as_str(),
        [BetaMessageParam::user(user)],
        16000,
    )
    .system(system)
    .output_config(BetaOutputConfig::new().effort(BetaEffortLevel::Low))
    .add_beta("server-side-fallback-2026-07-01")
    .fallbacks(BetaFallbacksParam::Default);
    let message = client
        .beta()
        .messages()
        .create(params)
        .await
        .map_err(claude_error)?;
    if matches!(message.stop_reason, Some(BetaStopReason::Refusal)) {
        return Err("A Claude não quis responder a esse pedido".into());
    }
    let text: String = message
        .content
        .iter()
        .filter_map(|b| match b {
            BetaContentBlock::Text(t) => Some(t.text.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("");
    if text.trim().is_empty() {
        return Err("A Claude não respondeu nada".into());
    }
    Ok(text.trim().to_string())
}

fn claude_error(e: anthropic::CallError) -> String {
    use anthropic::{CallError, error::ApiErrorKind};
    match &e {
        CallError::Api(api) => match api.kind() {
            ApiErrorKind::Authentication => {
                "A chave da API da Claude foi recusada. Confira em Configurações › IA.".into()
            }
            ApiErrorKind::PermissionDenied => {
                "Essa chave não tem permissão para esse modelo.".into()
            }
            ApiErrorKind::NotFound => {
                "Esse modelo da Claude não existe. Confira em Configurações › IA.".into()
            }
            ApiErrorKind::RateLimit => {
                "Muitos pedidos seguidos. Espere um pouco e tente de novo.".into()
            }
            _ if api.status().as_u16() == 400 && api.to_string().contains("credit") => {
                "A conta da API está sem créditos (veja Billing no console da Anthropic).".into()
            }
            _ => format!("A Claude respondeu com erro {}", api.status()),
        },
        CallError::Timeout(_) => "A Claude demorou demais para responder".into(),
        CallError::Connection(_) => "Sem conexão com a API da Claude".into(),
        _ => format!("Erro ao falar com a Claude: {e}"),
    }
}

// ── Texto ────────────────────────────────────────────────────────────────────

/// Os primeiros `max` bytes, sem quebrar um caractere.
fn clip_start(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

/// Os últimos `max` bytes (o fim da saída é onde costuma estar o erro).
fn clip_end(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut start = s.len() - max;
    while !s.is_char_boundary(start) {
        start += 1;
    }
    s[start..].to_string()
}

/// Separa o primeiro bloco ``` (o comando) do resto (a explicação).
fn split_suggestion(answer: &str) -> Suggestion {
    let Some(open) = answer.find("```") else {
        return Suggestion {
            command: String::new(),
            explanation: answer.trim().to_string(),
        };
    };
    let after = &answer[open + 3..];
    // Pula o nome da linguagem (```bash).
    let body_start = after.find('\n').map(|i| i + 1).unwrap_or(0);
    let body = &after[body_start..];
    let (code, rest) = match body.find("```") {
        Some(close) => (&body[..close], &body[close + 3..]),
        None => (body, ""),
    };
    let explanation = format!("{} {}", answer[..open].trim(), rest.trim())
        .trim()
        .to_string();
    Suggestion {
        command: code.trim().to_string(),
        explanation,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_suggestion() {
        let s =
            split_suggestion("```powershell\nGet-ChildItem -Recurse *.log\n```\nLista os logs.");
        assert_eq!(s.command, "Get-ChildItem -Recurse *.log");
        assert_eq!(s.explanation, "Lista os logs.");
        let none = split_suggestion("Não há comando seguro para isso.");
        assert!(none.command.is_empty());
        assert_eq!(none.explanation, "Não há comando seguro para isso.");
    }

    /// Contra um Ollama de verdade ou falso: HYDRA_OLLAMA=http://127.0.0.1:11435 cargo test -- --ignored ollama
    #[tokio::test]
    #[ignore]
    async fn ollama_roundtrip() {
        let Ok(url) = std::env::var("HYDRA_OLLAMA") else {
            return;
        };
        let cfg = AiConfig {
            provider: "ollama".into(),
            ollama_url: url.clone(),
            ..AiConfig::default()
        };
        let models = ollama_models(&url).await.unwrap();
        assert!(!models.is_empty());
        let answer = ask(&cfg, "sistema", "Ambiente: x\n\nPedido: listar arquivos")
            .await
            .unwrap();
        let s = split_suggestion(&answer);
        assert!(!s.command.is_empty(), "{answer}");
        let explained = ask(&cfg, "sistema", "Ambiente: x\n\nComando:\nls")
            .await
            .unwrap();
        assert!(!explained.contains("<think>"), "{explained}");
        let off = AiConfig::default();
        assert!(ask(&off, "s", "u").await.is_err());
    }

    #[test]
    fn clips_on_char_boundaries() {
        assert_eq!(clip_end("ação", 3), "ão");
        assert_eq!(clip_start("ação", 2), "a");
        assert_eq!(strip_think("<think>hmm</think>\nOi"), "Oi");
    }
}
