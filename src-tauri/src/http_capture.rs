// SPDX-License-Identifier: GPL-3.0-or-later
//! Guardar um valor da resposta numa variável do ambiente (ex.: o `token` do Entrar).
//!
//! O valor sai do corpo guardado aqui no núcleo, pelo caminho no JSON: um segredo vai
//! direto para o cofre e não volta para a interface. As regras "atualizar sempre que esta
//! requisição rodar" ficam em `requisicoes/capturas.json` (só caminhos e nomes, nada de
//! valores) e rodam a cada envio com sucesso.

use crate::requests::{
    Environment, GLOBALS, Variable, env_dir, last_body, load_environment, secret_entry, valid_name,
    write_atomic,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Mutex;

const FILE: &str = "capturas.json";

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    pub collection: String,
    /// Pasta e nome da requisição (`Autenticação/Entrar`), que não muda entre aberturas.
    pub request_id: String,
    /// Nome da requisição, para mostrar.
    #[serde(default)]
    pub request_name: String,
    /// Caminho no JSON da resposta: `token`, `dados.itens[0].id`, `["a.b"]`.
    pub path: String,
    pub variable: String,
    /// Ambiente onde guardar; vazio é o ambiente em uso no envio.
    #[serde(default)]
    pub environment: Option<String>,
    #[serde(default)]
    pub secret: bool,
}

fn path() -> std::path::PathBuf {
    crate::requests::dir().join(FILE)
}

fn load() -> Vec<Capture> {
    std::fs::read_to_string(path())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn store(list: &[Capture]) -> Result<(), String> {
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    write_atomic(&path(), &text)
}

/// Uma parte do caminho: chave de objeto ou posição na lista.
#[derive(Debug, PartialEq)]
enum Step {
    Key(String),
    Index(usize),
}

fn parse_path(path: &str) -> Result<Vec<Step>, String> {
    let bad = || format!("caminho inválido: {path}");
    let mut text = path.trim();
    text = text.strip_prefix('$').unwrap_or(text);
    let chars: Vec<char> = text.chars().collect();
    let mut steps = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '.' => i += 1,
            '[' => {
                let close = chars[i..].iter().position(|&c| c == ']').ok_or_else(bad)? + i;
                let inner: String = chars[i + 1..close].iter().collect();
                let inner = inner.trim();
                if let Some(quoted) = inner.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
                    steps.push(Step::Key(quoted.replace("\\\"", "\"")));
                } else {
                    steps.push(Step::Index(inner.parse().map_err(|_| bad())?));
                }
                i = close + 1;
            }
            _ => {
                let start = i;
                while i < chars.len() && chars[i] != '.' && chars[i] != '[' {
                    i += 1;
                }
                steps.push(Step::Key(chars[start..i].iter().collect()));
            }
        }
    }
    Ok(steps)
}

/// O valor no caminho, como texto: texto sem aspas, o resto em JSON.
fn extract(body: &[u8], path: &str) -> Result<String, String> {
    let root: Value =
        serde_json::from_slice(body).map_err(|_| "A resposta não é JSON.".to_string())?;
    let mut at = &root;
    for step in parse_path(path)? {
        at = match (&step, at) {
            (Step::Key(k), Value::Object(map)) => map.get(k),
            (Step::Index(n), Value::Array(list)) => list.get(*n),
            _ => None,
        }
        .ok_or_else(|| format!("Nada em \"{path}\" nesta resposta."))?;
    }
    Ok(match at {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    })
}

fn valid_variable(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 100
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | '$'));
    if ok {
        Ok(())
    } else {
        Err(format!(
            "Nome de variável inválido: {name}. Use letras, números, _ - ."
        ))
    }
}

/// Grava a variável no ambiente (cria o ambiente de globais se ainda não existe).
fn set_variable(
    env_name: &str,
    name: &str,
    value: &str,
    secret: bool,
    origin: &str,
) -> Result<(), String> {
    valid_name(env_name)?;
    let mut env = match load_environment(env_name)? {
        Some(env) => env,
        None if env_name == GLOBALS => Environment {
            name: GLOBALS.into(),
            ..Default::default()
        },
        None => return Err(format!("O ambiente {env_name} não existe mais.")),
    };
    env.name = env_name.to_string();
    if secret {
        secret_entry(env_name, name)?
            .set_password(value)
            .map_err(|e| e.to_string())?;
    }
    let var = Variable {
        name: name.to_string(),
        value: (!secret).then(|| value.to_string()),
        secret,
        origin: origin.to_string(),
    };
    match env.variables.iter_mut().find(|v| v.name == name) {
        Some(old) => {
            // Deixou de ser segredo: o valor antigo sai do cofre.
            if old.secret
                && !secret
                && let Ok(entry) = secret_entry(env_name, name)
            {
                let _ = entry.delete_credential();
            }
            *old = var;
        }
        None => env.variables.push(var),
    }
    let text = serde_json::to_string_pretty(&env).map_err(|e| e.to_string())?;
    write_atomic(&env_dir().join(format!("{env_name}.json")), &text)
}

fn target_env(capture: &Capture, in_use: Option<&str>) -> String {
    capture
        .environment
        .clone()
        .filter(|e| !e.is_empty())
        .or_else(|| in_use.filter(|e| !e.is_empty()).map(String::from))
        .unwrap_or_else(|| GLOBALS.to_string())
}

fn origin(capture: &Capture) -> String {
    if capture.request_name.is_empty() {
        "resposta".into()
    } else {
        format!("resposta de {}", capture.request_name)
    }
}

/// Roda as regras desta requisição sobre a resposta. Devolve os nomes atualizados.
pub fn apply(collection: &str, request_id: &str, in_use: Option<&str>, body: &[u8]) -> Vec<String> {
    let _guard = LOCK.lock().unwrap();
    let mut done = Vec::new();
    for c in load()
        .into_iter()
        .filter(|c| c.collection == collection && c.request_id == request_id)
    {
        let result = extract(body, &c.path).and_then(|value| {
            set_variable(
                &target_env(&c, in_use),
                &c.variable,
                &value,
                c.secret,
                &origin(&c),
            )
        });
        match result {
            Ok(()) => done.push(c.variable.clone()),
            // Sem o valor: a resposta veio diferente desta vez. Fica como estava.
            Err(e) => eprintln!("captura de {}: {e}", c.variable),
        }
    }
    done
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// Ambiente onde ficou.
    pub environment: String,
    /// O valor, quando não é segredo.
    pub value: Option<String>,
}

/// Guarda agora o valor da resposta `id` e, com `always`, cria (ou troca) a regra.
#[tauri::command]
pub fn req_capture_save(
    id: String,
    capture: Capture,
    always: bool,
    in_use: Option<String>,
) -> Result<Saved, String> {
    valid_variable(&capture.variable)?;
    let body = last_body(&id).ok_or("Essa resposta não está mais na memória: envie de novo.")?;
    let value = extract(&body, &capture.path)?;
    let env = target_env(&capture, in_use.as_deref());
    let _guard = LOCK.lock().unwrap();
    set_variable(
        &env,
        &capture.variable,
        &value,
        capture.secret,
        &origin(&capture),
    )?;
    let mut list = load();
    let same = |c: &Capture| {
        c.collection == capture.collection
            && c.request_id == capture.request_id
            && c.variable == capture.variable
    };
    let before = list.len();
    list.retain(|c| !same(c));
    if always && !capture.request_id.is_empty() {
        list.push(capture.clone());
    }
    if always || list.len() != before {
        store(&list)?;
    }
    Ok(Saved {
        environment: env,
        value: (!capture.secret).then_some(value),
    })
}

#[tauri::command]
pub fn req_capture_list() -> Vec<Capture> {
    load()
}

#[tauri::command]
pub fn req_capture_delete(
    collection: String,
    request_id: String,
    variable: String,
) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap();
    let mut list = load();
    list.retain(|c| {
        !(c.collection == collection && c.request_id == request_id && c.variable == variable)
    });
    store(&list)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_paths() {
        assert_eq!(
            parse_path("$.dados.itens[2][\"a.b\"]").unwrap(),
            vec![
                Step::Key("dados".into()),
                Step::Key("itens".into()),
                Step::Index(2),
                Step::Key("a.b".into()),
            ]
        );
        assert!(parse_path("itens[x]").is_err());
    }

    #[test]
    fn extracts_values() {
        let body =
            br#"{"token":"abc","expira":3600,"usuario":{"id":1,"tags":["x","y"]},"a.b":true}"#;
        assert_eq!(extract(body, "token").unwrap(), "abc");
        assert_eq!(extract(body, "expira").unwrap(), "3600");
        assert_eq!(extract(body, "usuario.tags[1]").unwrap(), "y");
        assert_eq!(
            extract(body, "usuario").unwrap(),
            r#"{"id":1,"tags":["x","y"]}"#
        );
        assert_eq!(extract(body, "[\"a.b\"]").unwrap(), "true");
        assert!(extract(body, "usuario.nome").is_err());
        assert!(extract(b"<html>", "x").is_err());
    }

    #[test]
    fn picks_where_to_store() {
        let mut c = Capture {
            collection: "API".into(),
            request_id: "1".into(),
            request_name: String::new(),
            path: "token".into(),
            variable: "token".into(),
            environment: None,
            secret: false,
        };
        assert_eq!(target_env(&c, Some("staging")), "staging");
        assert_eq!(target_env(&c, None), GLOBALS);
        c.environment = Some("producao".into());
        assert_eq!(target_env(&c, Some("staging")), "producao");
        assert!(valid_variable("token_2").is_ok());
        assert!(valid_variable("{{token}}").is_err());
    }
}
