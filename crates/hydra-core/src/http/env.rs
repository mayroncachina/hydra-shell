// SPDX-License-Identifier: GPL-3.0-or-later
//! Ambientes e variáveis. Valores secretos ficam no cofre, nunca no arquivo.

use super::{Auth, Body, Pair, Request};
use crate::paths::write_atomic;
use crate::vault::Vault;
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Variable {
    pub name: String,
    pub value: String,
    pub secret: bool,
    /// manual, importado, cofre ou nome da requisição que preencheu
    pub source: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Environment {
    pub name: String,
    pub color: String,
    /// Pede confirmação para POST, PUT, PATCH e DELETE.
    pub confirm_writes: bool,
    pub read_only: bool,
    /// id do host SSH usado como rota padrão
    pub route: String,
    pub variables: Vec<Variable>,
}

/// Nomes de ambiente viram nomes de arquivo.
fn file_name(name: &str) -> Result<String> {
    let ok = !name.trim().is_empty()
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|', '\0']);
    if !ok {
        bail!("nome de ambiente inválido: {name:?}");
    }
    Ok(format!("{name}.json"))
}

fn vault_key(scope: &str, env: &str, name: &str) -> String {
    format!("env:{scope}:{env}:{name}")
}

/// `dir` é a pasta `.hydra/requisicoes/ambientes` (ou a pasta do app).
pub fn save(dir: &Path, env: &Environment, vault: &dyn Vault) -> Result<()> {
    let mut stored = env.clone();
    let scope = dir.to_string_lossy();
    for var in &mut stored.variables {
        if var.secret {
            // Valor vazio significa "não mudou": a interface nunca recebe o segredo de volta.
            if !var.value.is_empty() {
                vault.set(&vault_key(&scope, &env.name, &var.name), &var.value)?;
            }
            var.value.clear();
        }
    }
    write_atomic(
        &dir.join(file_name(&env.name)?),
        serde_json::to_string_pretty(&stored)?.as_bytes(),
    )?;
    Ok(())
}

pub fn list(dir: &Path) -> Result<Vec<Environment>> {
    let mut out = Vec::new();
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(e.into()),
    };
    for entry in entries {
        let path = entry?.path();
        if path.extension().is_some_and(|e| e == "json") {
            let mut env: Environment = serde_json::from_slice(&std::fs::read(&path)?)?;
            // Um arquivo vindo do git não pode se passar por outro ambiente.
            env.name = path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            out.push(env);
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// Junta as variáveis globais com as do ambiente (o ambiente vence) e busca os segredos.
pub fn values(
    dir: &Path,
    globals: Option<&Environment>,
    env: Option<&Environment>,
    vault: &dyn Vault,
) -> Result<BTreeMap<String, String>> {
    let mut out = BTreeMap::new();
    let scope = dir.to_string_lossy();
    for source in [globals, env].into_iter().flatten() {
        for var in &source.variables {
            if var.secret {
                if let Some(secret) = vault.get(&vault_key(&scope, &source.name, &var.name))? {
                    out.insert(var.name.clone(), secret);
                }
            } else {
                out.insert(var.name.clone(), var.value.clone());
            }
        }
    }
    Ok(out)
}

fn dynamic(name: &str) -> Option<String> {
    match name {
        "$uuid" => Some(uuid::Uuid::new_v4().to_string()),
        "$timestamp" => std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .ok()
            .map(|d| d.as_secs().to_string()),
        "$randomInt" => Some((rand::random::<u32>() % 1000).to_string()),
        other => other
            .strip_prefix("$env.")
            .and_then(|n| std::env::var(n).ok()),
    }
}

/// Troca `{{nome}}`. O que não tem valor fica como está e entra em `missing`.
pub fn interpolate(
    text: &str,
    values: &BTreeMap<String, String>,
    missing: &mut Vec<String>,
) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("{{") {
        let Some(end) = rest[start + 2..].find("}}") else {
            break;
        };
        out.push_str(&rest[..start]);
        let raw = &rest[start..start + 2 + end + 2];
        let name = rest[start + 2..start + 2 + end].trim();
        match values.get(name).cloned().or_else(|| dynamic(name)) {
            Some(v) => out.push_str(&v),
            None => {
                out.push_str(raw);
                if !missing.iter().any(|m| m == name) {
                    missing.push(name.to_string());
                }
            }
        }
        rest = &rest[start + raw.len()..];
    }
    out.push_str(rest);
    out
}

/// Devolve a requisição com as variáveis aplicadas e a lista do que faltou.
pub fn resolve(request: &Request, values: &BTreeMap<String, String>) -> (Request, Vec<String>) {
    let mut missing = Vec::new();
    let mut f = |s: &str| interpolate(s, values, &mut missing);
    let pairs = |list: &[Pair], f: &mut dyn FnMut(&str) -> String| -> Vec<Pair> {
        list.iter()
            .filter(|p| !p.disabled)
            .map(|p| Pair::new(f(&p.name), f(&p.value)))
            .collect()
    };
    let resolved = Request {
        name: request.name.clone(),
        folder: request.folder.clone(),
        method: request.method.to_uppercase(),
        url: f(&request.url),
        headers: pairs(&request.headers, &mut f),
        params: pairs(&request.params, &mut f),
        body: match &request.body {
            Body::None => Body::None,
            Body::Json { content } => Body::Json {
                content: f(content),
            },
            Body::Text { content } => Body::Text {
                content: f(content),
            },
            Body::Form { fields } => Body::Form {
                fields: pairs(fields, &mut f),
            },
            Body::Multipart { fields } => Body::Multipart {
                fields: pairs(fields, &mut f),
            },
        },
        auth: match &request.auth {
            Auth::None => Auth::None,
            Auth::Bearer { token } => Auth::Bearer { token: f(token) },
            Auth::Basic { user, password } => Auth::Basic {
                user: f(user),
                password: f(password),
            },
            Auth::ApiKey {
                name,
                value,
                in_query,
            } => Auth::ApiKey {
                name: f(name),
                value: f(value),
                in_query: *in_query,
            },
        },
    };
    (resolved, missing)
}

/// Segredos achados numa importação viram variáveis; a requisição fica só com `{{nome}}`.
pub fn extract_secrets(requests: &mut [Request]) -> Vec<Variable> {
    let mut vars: Vec<Variable> = Vec::new();
    let mut take = |hint: &str, value: &mut String| {
        if value.is_empty() || value.contains("{{") {
            return;
        }
        let existing = vars
            .iter()
            .find(|v| v.value == *value)
            .map(|v| v.name.clone());
        let name = existing.unwrap_or_else(|| {
            let mut name = hint.to_string();
            let mut n = 1;
            while vars.iter().any(|v| v.name == name) {
                n += 1;
                name = format!("{hint}_{n}");
            }
            vars.push(Variable {
                name: name.clone(),
                value: value.clone(),
                secret: true,
                source: "importado".into(),
            });
            name
        });
        *value = format!("{{{{{name}}}}}");
    };
    for r in requests {
        match &mut r.auth {
            Auth::Bearer { token } => take("token", token),
            Auth::Basic { password, .. } => take("senha", password),
            Auth::ApiKey { value, .. } => take("api_key", value),
            Auth::None => {}
        }
        for h in &mut r.headers {
            match h.name.to_ascii_lowercase().as_str() {
                "authorization" => {
                    if let Some(rest) = h.value.strip_prefix("Bearer ") {
                        let mut token = rest.to_string();
                        take("token", &mut token);
                        h.value = format!("Bearer {token}");
                    } else {
                        take("authorization", &mut h.value);
                    }
                }
                "x-api-key" | "api-key" => take("api_key", &mut h.value),
                "cookie" => take("cookie", &mut h.value),
                _ => {}
            }
        }
    }
    vars
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemoryVault;

    #[test]
    fn secrets_never_reach_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let vault = MemoryVault::default();
        let env = Environment {
            name: "producao".into(),
            variables: vec![
                Variable {
                    name: "token".into(),
                    value: "s3cr3t".into(),
                    secret: true,
                    ..Default::default()
                },
                Variable {
                    name: "base".into(),
                    value: "https://x".into(),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        save(dir.path(), &env, &vault).unwrap();
        let file = std::fs::read_to_string(dir.path().join("producao.json")).unwrap();
        assert!(!file.contains("s3cr3t"));
        let loaded = list(dir.path()).unwrap();
        // salvar de novo sem valor não apaga o segredo
        save(dir.path(), &loaded[0], &vault).unwrap();
        let values = values(dir.path(), None, Some(&loaded[0]), &vault).unwrap();
        assert_eq!(values["token"], "s3cr3t");
        assert!(save(
            dir.path(),
            &Environment {
                name: "../x".into(),
                ..Default::default()
            },
            &vault
        )
        .is_err());
    }

    #[test]
    fn interpolation_reports_missing() {
        let values = BTreeMap::from([("base".to_string(), "http://a".to_string())]);
        let mut missing = Vec::new();
        let out = interpolate("{{base}}/x/{{ id }}?u={{$uuid}}", &values, &mut missing);
        assert!(out.starts_with("http://a/x/{{ id }}?u="));
        assert_eq!(out.len(), "http://a/x/{{ id }}?u=".len() + 36);
        assert_eq!(missing, ["id"]);
    }

    #[test]
    fn imported_secrets_become_variables() {
        let mut requests = vec![Request {
            auth: Auth::Bearer {
                token: "abc".into(),
            },
            headers: vec![
                Pair::new("Authorization", "Bearer abc"),
                Pair::new("X-Api-Key", "k"),
            ],
            ..Default::default()
        }];
        let vars = extract_secrets(&mut requests);
        assert_eq!(vars.len(), 2);
        assert_eq!(requests[0].headers[0].value, "Bearer {{token}}");
        assert_eq!(
            requests[0].auth,
            Auth::Bearer {
                token: "{{token}}".into()
            }
        );
    }
}
