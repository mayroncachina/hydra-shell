// SPDX-License-Identifier: GPL-3.0-or-later
//! Docker (ou Podman): containers deste computador ou de um servidor SSH.
//!
//! Usa o próprio comando `docker` em vez da API do daemon. No servidor, o comando
//! roda num canal separado da conexão SSH já aberta na aba, sem expor a porta
//! nem o socket do Docker. Assim Podman funciona igual, e o que precisa de
//! permissão (grupo `docker`) é o mesmo que no terminal.
//!
//! Comandos: `docker_list`, `docker_stats`, `docker_action`, `open_docker_session`.

use crate::pty::{self, Session, Sessions};
use crate::ssh::{self, ExecOutput};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, State};

/// Onde está o Docker.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Context {
    /// Este computador.
    Local,
    /// O servidor da aba SSH `session_id`.
    #[serde(rename_all = "camelCase")]
    Ssh { session_id: String },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    /// "running", "exited", "restarting", "paused", "created", "dead".
    pub state: String,
    /// Texto do Docker: "Up 3 hours", "Exited (0) 2 days ago".
    pub status: String,
    pub ports: String,
    /// Projeto do docker compose (vazio se o container não veio de um).
    pub project: String,
    pub service: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub id: String,
    pub cpu: String,
    pub memory: String,
    pub memory_percent: String,
}

const NOT_FOUND_HERE: &str = "Docker não encontrado neste computador. Instale o Docker Desktop (ou o Podman) e abra de novo.";
const TIMEOUT: Duration = Duration::from_secs(30);

/// Converte a saída de `docker ps -a --format '{{json .}}'` (um JSON por linha).
pub fn parse_containers(output: &str) -> Vec<Container> {
    output
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line.trim()).ok())
        .map(|v| {
            let text = |key: &str| v[key].as_str().unwrap_or_default().to_string();
            let labels = label_map(&text("Labels"));
            let label = |key: &str| {
                labels
                    .iter()
                    .find(|(k, _)| k == key)
                    .map(|(_, v)| v.clone())
                    .unwrap_or_default()
            };
            Container {
                id: text("ID"),
                name: text("Names"),
                image: text("Image"),
                state: text("State").to_lowercase(),
                status: text("Status"),
                ports: text("Ports"),
                project: label("com.docker.compose.project"),
                service: label("com.docker.compose.service"),
            }
        })
        .filter(|c| !c.id.is_empty())
        .collect()
}

/// `Labels` vem como "chave=valor,chave=valor".
fn label_map(labels: &str) -> Vec<(String, String)> {
    labels
        .split(',')
        .filter_map(|pair| pair.split_once('='))
        .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        .collect()
}

pub fn parse_stats(output: &str) -> Vec<Stats> {
    output
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line.trim()).ok())
        .map(|v| {
            let text = |key: &str| v[key].as_str().unwrap_or_default().to_string();
            Stats {
                id: text("ID"),
                cpu: text("CPUPerc"),
                memory: text("MemUsage"),
                memory_percent: text("MemPerc"),
            }
        })
        .filter(|s| !s.id.is_empty())
        .collect()
}

/// Id ou nome de container: nada que o shell do servidor possa interpretar.
fn valid_container(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
        && !id.starts_with(['-', '.'])
}

/// Aspas simples do sh: `'it'\''s'`.
fn quote(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', r"'\''"))
}

/// Comando para o shell do servidor: usa docker ou, sem ele, podman.
fn remote_command(args: &[&str]) -> String {
    let args: Vec<String> = args.iter().map(|a| quote(a)).collect();
    format!(
        "D=$(command -v docker || command -v podman) || {{ echo 'Docker não encontrado neste servidor.' >&2; exit 127; }}; \"$D\" {}",
        args.join(" ")
    )
}

/// `docker` (ou `podman`) deste computador.
fn local_program() -> Option<String> {
    ["docker", "podman"].iter().find_map(|name| {
        crate::shells::find_in_path(name).map(|p| p.to_string_lossy().into_owned())
    })
}

/// Mensagem clara para os erros comuns; o resto passa como o Docker escreveu.
fn explain(output: &ExecOutput) -> String {
    let err = output.stderr.trim();
    let lower = err.to_lowercase();
    if lower.contains("cannot connect to the docker daemon")
        || lower.contains("error during connect")
        || lower.contains("docker_engine")
    {
        return "O Docker está instalado, mas não está rodando.".into();
    }
    if lower.contains("permission denied") && lower.contains("docker.sock") {
        return "Sem permissão para usar o Docker (o usuário precisa estar no grupo docker)."
            .into();
    }
    if err.is_empty() {
        return format!(
            "O Docker saiu com o código {}.",
            output.code.map_or("?".into(), |c| c.to_string())
        );
    }
    err.lines().take(6).collect::<Vec<_>>().join("\n")
}

pub(crate) fn ssh_sender(
    sessions: &Sessions,
    session_id: &str,
) -> Result<tokio::sync::mpsc::UnboundedSender<ssh::Cmd>, String> {
    match sessions.map.lock().unwrap().get(session_id) {
        Some(Session::Ssh(remote)) => Ok(remote.tx.clone()),
        _ => Err("Essa conexão SSH foi fechada.".into()),
    }
}

/// Roda `docker <args>` no contexto e devolve a saída como texto, ou o erro explicado.
async fn run(sessions: &Sessions, context: &Context, args: &[&str]) -> Result<String, String> {
    run_bytes(sessions, context, args, Vec::new(), TIMEOUT)
        .await
        .map(|out| String::from_utf8_lossy(&out).into_owned())
}

/// Roda `docker <args>` com `stdin` na entrada e devolve a saída em bytes.
async fn run_bytes(
    sessions: &Sessions,
    context: &Context,
    args: &[&str],
    stdin: Vec<u8>,
    timeout: Duration,
) -> Result<Vec<u8>, String> {
    let output = match context {
        Context::Local => {
            let program = local_program().ok_or(NOT_FOUND_HERE)?;
            let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
            let task =
                tauri::async_runtime::spawn_blocking(move || run_local(&program, &args, stdin));
            tokio::time::timeout(timeout, task)
                .await
                .map_err(|_| "O Docker demorou demais para responder.")?
                .map_err(|e| e.to_string())??
        }
        Context::Ssh { session_id } => {
            let tx = ssh_sender(sessions, session_id)?;
            let (reply, answer) = tokio::sync::oneshot::channel();
            let request = ssh::ExecRequest {
                command: remote_command(args),
                stdin,
            };
            tx.send(ssh::Cmd::Exec(request, reply))
                .map_err(|_| "Essa conexão SSH foi fechada.")?;
            tokio::time::timeout(timeout, answer)
                .await
                .map_err(|_| "O servidor demorou demais para responder.")?
                .map_err(|_| "Essa conexão SSH foi fechada.")??
        }
    };
    if output.code == Some(0) {
        Ok(output.stdout)
    } else {
        Err(explain(&output))
    }
}

fn run_local(program: &str, args: &[String], stdin: Vec<u8>) -> Result<ExecOutput, String> {
    use std::io::{Read, Write};
    use std::process::Stdio;
    let mut cmd = std::process::Command::new(program);
    cmd.args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Não foi possível rodar o Docker: {e}"))?;
    // Entrada e erros em threads, para nenhum dos lados travar esperando o outro.
    let mut input = child.stdin.take();
    let writer = std::thread::spawn(move || {
        if let Some(input) = input.as_mut() {
            let _ = input.write_all(&stdin);
        }
    });
    let mut errors = child.stderr.take();
    let error_reader = std::thread::spawn(move || {
        let mut text = Vec::new();
        if let Some(errors) = errors.as_mut() {
            let _ = errors.take(64 * 1024).read_to_end(&mut text);
        }
        text
    });
    let mut stdout = Vec::new();
    if let Some(out) = child.stdout.as_mut() {
        out.take(ssh::EXEC_LIMIT as u64 + 1)
            .read_to_end(&mut stdout)
            .map_err(|e| e.to_string())?;
    }
    if stdout.len() > ssh::EXEC_LIMIT {
        let _ = child.kill();
        return Err("A saída passou de 512 MiB.".into());
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let _ = writer.join();
    let stderr = error_reader.join().unwrap_or_default();
    Ok(ExecOutput {
        code: status.code().map(|c| c as u32),
        stdout,
        stderr: String::from_utf8_lossy(&stderr).into_owned(),
    })
}

#[tauri::command]
pub async fn docker_list(
    sessions: State<'_, Sessions>,
    context: Context,
) -> Result<Vec<Container>, String> {
    let out = run(
        &sessions,
        &context,
        &["ps", "-a", "--no-trunc", "--format", "{{json .}}"],
    )
    .await?;
    Ok(parse_containers(&out))
}

/// CPU e memória dos containers rodando. Demora um ou dois segundos.
#[tauri::command]
pub async fn docker_stats(
    sessions: State<'_, Sessions>,
    context: Context,
) -> Result<Vec<Stats>, String> {
    let out = run(
        &sessions,
        &context,
        &[
            "stats",
            "--no-stream",
            "--no-trunc",
            "--format",
            "{{json .}}",
        ],
    )
    .await?;
    Ok(parse_stats(&out))
}

/// Iniciar, parar, reiniciar ou remover (remover também para, se estiver rodando).
#[tauri::command]
pub async fn docker_action(
    sessions: State<'_, Sessions>,
    context: Context,
    container: String,
    action: String,
) -> Result<(), String> {
    if !valid_container(&container) {
        return Err("Container inválido".into());
    }
    let args: &[&str] = match action.as_str() {
        "start" => &["start"],
        "stop" => &["stop"],
        "restart" => &["restart"],
        "remove" => &["rm", "-f"],
        _ => return Err(format!("Ação desconhecida: {action}")),
    };
    let mut args = args.to_vec();
    args.push(&container);
    run(&sessions, &context, &args).await.map(|_| ())
}

// ── Inspecionar ────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EnvVar {
    pub key: String,
    /// `None` quando parece segredo: o valor só vem com [`docker_env_value`].
    pub value: Option<String>,
    pub secret: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mount {
    pub kind: String,
    pub source: String,
    pub destination: String,
    pub read_only: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NetworkLink {
    pub name: String,
    pub ip: String,
    pub gateway: String,
    pub aliases: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Inspect {
    pub id: String,
    pub name: String,
    pub image: String,
    pub created: String,
    pub started: String,
    pub state: String,
    pub health: String,
    pub restart_policy: String,
    pub restart_count: u64,
    pub command: String,
    pub working_dir: String,
    pub user: String,
    pub env: Vec<EnvVar>,
    pub mounts: Vec<Mount>,
    pub networks: Vec<NetworkLink>,
    /// "8080/tcp → 0.0.0.0:8080".
    pub ports: Vec<String>,
    pub labels: Vec<(String, String)>,
}

/// Nomes de variável que costumam guardar senha, token ou chave.
fn looks_secret(key: &str, value: &str) -> bool {
    const WORDS: &[&str] = &[
        "PASS",
        "PWD",
        "SECRET",
        "TOKEN",
        "KEY",
        "PRIVATE",
        "CREDENTIAL",
        "AUTH",
        "SALT",
        "COOKIE",
        "SESSION",
        "DSN",
        "CERT",
    ];
    let upper = key.to_uppercase();
    // URL com usuário e senha: postgres://app:senha@db/app
    let url_with_password = value.split_once("://").is_some_and(|(_, rest)| {
        rest.split('/')
            .next()
            .is_some_and(|host| host.contains(':') && host.contains('@'))
    });
    WORDS.iter().any(|w| upper.contains(w)) || url_with_password
}

fn env_pairs(v: &Value) -> Vec<(String, String)> {
    v["Config"]["Env"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|e| e.as_str())
        .map(|e| match e.split_once('=') {
            Some((k, v)) => (k.to_string(), v.to_string()),
            None => (e.to_string(), String::new()),
        })
        .collect()
}

pub fn parse_inspect(output: &str) -> Result<Inspect, String> {
    let all: Value =
        serde_json::from_str(output).map_err(|e| format!("Resposta inesperada: {e}"))?;
    let v = all.get(0).ok_or("O Docker não devolveu o container.")?;
    let text = |v: &Value| match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    };
    let words = |v: &Value| -> String {
        v.as_array()
            .map(|a| a.iter().map(text).collect::<Vec<_>>().join(" "))
            .unwrap_or_default()
    };
    let env = env_pairs(v)
        .into_iter()
        .map(|(key, value)| {
            let secret = looks_secret(&key, &value);
            EnvVar {
                value: (!secret).then_some(value),
                key,
                secret,
            }
        })
        .collect();
    let mounts = v["Mounts"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|m| Mount {
            kind: text(&m["Type"]),
            source: if m["Name"].is_string() {
                text(&m["Name"])
            } else {
                text(&m["Source"])
            },
            destination: text(&m["Destination"]),
            read_only: m["RW"] == Value::Bool(false),
        })
        .collect();
    let networks = v["NetworkSettings"]["Networks"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, n)| NetworkLink {
            name: name.clone(),
            ip: text(&n["IPAddress"]),
            gateway: text(&n["Gateway"]),
            aliases: n["Aliases"]
                .as_array()
                .into_iter()
                .flatten()
                .map(text)
                .collect(),
        })
        .collect();
    let mut ports = Vec::new();
    for (inside, bound) in v["NetworkSettings"]["Ports"]
        .as_object()
        .into_iter()
        .flatten()
    {
        match bound.as_array().filter(|b| !b.is_empty()) {
            Some(list) => {
                for b in list {
                    ports.push(format!(
                        "{inside} → {}:{}",
                        text(&b["HostIp"]),
                        text(&b["HostPort"])
                    ));
                }
            }
            None => ports.push(format!("{inside} (não publicada)")),
        }
    }
    let mut labels: Vec<(String, String)> = v["Config"]["Labels"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(k, val)| (k.clone(), text(val)))
        .collect();
    labels.sort();
    let mut command = words(&v["Config"]["Entrypoint"]);
    let cmd = words(&v["Config"]["Cmd"]);
    if !cmd.is_empty() {
        if !command.is_empty() {
            command.push(' ');
        }
        command.push_str(&cmd);
    }
    Ok(Inspect {
        id: text(&v["Id"]),
        name: text(&v["Name"]).trim_start_matches('/').to_string(),
        image: text(&v["Config"]["Image"]),
        created: text(&v["Created"]),
        started: text(&v["State"]["StartedAt"]),
        state: text(&v["State"]["Status"]),
        health: text(&v["State"]["Health"]["Status"]),
        restart_policy: text(&v["HostConfig"]["RestartPolicy"]["Name"]),
        restart_count: v["RestartCount"].as_u64().unwrap_or(0),
        command,
        working_dir: text(&v["Config"]["WorkingDir"]),
        user: text(&v["Config"]["User"]),
        env,
        mounts,
        networks,
        ports,
        labels,
    })
}

#[tauri::command]
pub async fn docker_inspect(
    sessions: State<'_, Sessions>,
    context: Context,
    container: String,
) -> Result<Inspect, String> {
    if !valid_container(&container) {
        return Err("Container inválido".into());
    }
    let out = run(
        &sessions,
        &context,
        &["inspect", "--type", "container", &container],
    )
    .await?;
    parse_inspect(&out)
}

/// Valor de uma variável que a inspeção escondeu (só quando a pessoa pede para ver).
#[tauri::command]
pub async fn docker_env_value(
    sessions: State<'_, Sessions>,
    context: Context,
    container: String,
    key: String,
) -> Result<String, String> {
    if !valid_container(&container) {
        return Err("Container inválido".into());
    }
    let out = run(
        &sessions,
        &context,
        &["inspect", "--type", "container", &container],
    )
    .await?;
    let all: Value = serde_json::from_str(&out).map_err(|e| e.to_string())?;
    env_pairs(&all[0])
        .into_iter()
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v)
        .ok_or_else(|| format!("{key} não existe neste container."))
}

// ── Arquivos ───────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    /// "dir", "file", "link" ou "other".
    pub kind: String,
    pub size: u64,
    /// Segundos desde 1970.
    pub modified: i64,
}

/// Caminho absoluto, sem nada que quebre a linha de comando.
fn valid_path(path: &str) -> bool {
    path.starts_with('/') && path.len() < 4096 && !path.contains(['\0', '\n', '\r'])
}

/// Lista o que está em `path` com `find … -exec stat` (existe no busybox também).
const LIST_SCRIPT: &str =
    r#"cd -- "$1" && find . -mindepth 1 -maxdepth 1 -exec stat -c '%F|%s|%Y|%n' {} +"#;

pub fn parse_listing(dir: &str, output: &str) -> Vec<FileEntry> {
    let mut list: Vec<FileEntry> = output
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(4, '|');
            let kind = parts.next()?;
            let size = parts.next()?.parse().unwrap_or(0);
            let modified = parts.next()?.parse().unwrap_or(0);
            let name = parts.next()?.trim_start_matches("./").to_string();
            let kind = match kind {
                "directory" => "dir",
                k if k.contains("regular") => "file",
                "symbolic link" => "link",
                _ => "other",
            };
            let path = format!("{}/{name}", dir.trim_end_matches('/'));
            Some(FileEntry {
                name,
                path,
                kind: kind.into(),
                size,
                modified,
            })
        })
        .collect();
    list.sort_by(|a, b| {
        (b.kind == "dir")
            .cmp(&(a.kind == "dir"))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    list
}

#[tauri::command]
pub async fn docker_files(
    sessions: State<'_, Sessions>,
    context: Context,
    container: String,
    path: String,
) -> Result<Vec<FileEntry>, String> {
    if !valid_container(&container) || !valid_path(&path) {
        return Err("Caminho inválido".into());
    }
    let out = run(
        &sessions,
        &context,
        &["exec", &container, "sh", "-c", LIST_SCRIPT, "sh", &path],
    )
    .await
    .map_err(|e| {
        if e.contains("is not running") {
            "O container precisa estar rodando para ver os arquivos.".into()
        } else {
            e
        }
    })?;
    Ok(parse_listing(&path, &out))
}

/// Nome livre em `dir`: "app.log", depois "app (1).log"…
fn free_name(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, format!(".{e}")),
        _ => (name, String::new()),
    };
    (1..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .expect("sempre há um nome livre")
}

/// Baixa um arquivo (ou uma pasta, como .tar) do container para a pasta Downloads.
/// Devolve onde salvou.
#[tauri::command]
pub async fn docker_download(
    sessions: State<'_, Sessions>,
    context: Context,
    container: String,
    path: String,
    is_dir: bool,
) -> Result<String, String> {
    if !valid_container(&container) || !valid_path(&path) || path == "/" {
        return Err("Caminho inválido".into());
    }
    let (parent, name) = path
        .trim_end_matches('/')
        .rsplit_once('/')
        .ok_or("Caminho inválido")?;
    let parent = if parent.is_empty() { "/" } else { parent };
    let args: Vec<&str> = if is_dir {
        vec!["exec", &container, "tar", "-C", parent, "-cf", "-", name]
    } else {
        vec!["exec", &container, "cat", "--", &path]
    };
    let bytes = run_bytes(
        &sessions,
        &context,
        &args,
        Vec::new(),
        Duration::from_secs(600),
    )
    .await?;
    let dir = dirs::download_dir()
        .or_else(dirs::home_dir)
        .ok_or("Não achei a pasta Downloads.")?;
    // Só o nome final: nada de "../" vindo do container.
    let safe: String = name
        .chars()
        .map(|c| {
            if c == '\\' || c == ':' || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let file = free_name(&dir, &if is_dir { format!("{safe}.tar") } else { safe });
    std::fs::write(&file, bytes).map_err(|e| format!("Não foi possível salvar: {e}"))?;
    Ok(file.to_string_lossy().into_owned())
}

/// Maior arquivo enviado de uma vez para o container.
const UPLOAD_LIMIT: usize = 200 * 1024 * 1024;

/// Envia um arquivo para uma pasta do container. Corpo: os bytes do arquivo.
/// Cabeçalhos: `x-context` (JSON), `x-container`, `x-path` (destino, codificado
/// com encodeURIComponent) e `x-overwrite` ("1" para substituir).
#[tauri::command]
pub async fn docker_upload(
    sessions: State<'_, Sessions>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let header = |name: &str| -> Result<String, String> {
        let raw = request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or(format!("Falta {name}"))?;
        percent_decode(raw)
    };
    let context: Context =
        serde_json::from_str(&header("x-context")?).map_err(|e| e.to_string())?;
    let container = header("x-container")?;
    let path = header("x-path")?;
    let overwrite = header("x-overwrite").is_ok_and(|v| v == "1");
    if !valid_container(&container) || !valid_path(&path) {
        return Err("Caminho inválido".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("O arquivo não chegou.".into());
    };
    if bytes.len() > UPLOAD_LIMIT {
        return Err("Arquivo grande demais (o limite é 200 MiB).".into());
    }
    let script = if overwrite {
        r#"cat > "$1""#
    } else {
        r#"if [ -e "$1" ]; then echo "Já existe $1" >&2; exit 17; fi; cat > "$1""#
    };
    run_bytes(
        &sessions,
        &context,
        &["exec", "-i", &container, "sh", "-c", script, "sh", &path],
        bytes.clone(),
        Duration::from_secs(600),
    )
    .await
    .map(|_| ())
}

/// Desfaz o encodeURIComponent do JavaScript.
fn percent_decode(text: &str) -> Result<String, String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|e| e.to_string())?;
            out.push(u8::from_str_radix(hex, 16).map_err(|e| e.to_string())?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

// ── Imagens, volumes, redes e Compose ──────────────────────────────────────

/// Nome de imagem, volume, rede ou projeto: letras, números e `_ . : / @ -`.
fn valid_resource(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 256
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '/' | '@' | '-'))
}

/// Lê JSON por linha (`--format '{{json .}}'`) ou uma lista JSON (`compose ls`).
pub fn parse_json_rows(output: &str) -> Vec<Value> {
    let trimmed = output.trim();
    if trimmed.starts_with('[') {
        return serde_json::from_str::<Vec<Value>>(trimmed).unwrap_or_default();
    }
    trimmed
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l.trim()).ok())
        .collect()
}

/// Imagens, volumes, redes ou projetos compose, com os campos do próprio Docker.
#[tauri::command]
pub async fn docker_resources(
    sessions: State<'_, Sessions>,
    context: Context,
    kind: String,
) -> Result<Vec<Value>, String> {
    let args: &[&str] = match kind.as_str() {
        "images" => &["images", "--format", "{{json .}}"],
        "volumes" => &["volume", "ls", "--format", "{{json .}}"],
        "networks" => &["network", "ls", "--format", "{{json .}}"],
        "compose" => &["compose", "ls", "-a", "--format", "json"],
        _ => return Err(format!("Tipo desconhecido: {kind}")),
    };
    let out = run(&sessions, &context, args).await?;
    Ok(parse_json_rows(&out))
}

/// Arquivos do projeto compose, como o próprio Docker lembra (`compose ls`).
async fn compose_files(
    sessions: &Sessions,
    context: &Context,
    project: &str,
) -> Result<Vec<String>, String> {
    let out = run(
        sessions,
        context,
        &["compose", "ls", "-a", "--format", "json"],
    )
    .await?;
    parse_json_rows(&out)
        .iter()
        .find(|p| p["Name"].as_str() == Some(project))
        .and_then(|p| p["ConfigFiles"].as_str())
        .map(|files| {
            files
                .split(',')
                .map(|f| f.trim().to_string())
                .filter(|f| !f.is_empty() && !f.contains(['\n', '\0']))
                .collect()
        })
        .ok_or_else(|| format!("Não achei o projeto {project}."))
}

/// Remover imagem, volume ou rede; subir, parar, reiniciar ou derrubar um projeto compose.
#[tauri::command]
pub async fn docker_resource_action(
    sessions: State<'_, Sessions>,
    context: Context,
    kind: String,
    name: String,
    action: String,
) -> Result<(), String> {
    if !valid_resource(&name) {
        return Err("Nome inválido".into());
    }
    let mut args: Vec<String> = match (kind.as_str(), action.as_str()) {
        ("images", "remove") => vec!["rmi".into()],
        ("volumes", "remove") => vec!["volume".into(), "rm".into()],
        ("networks", "remove") => vec!["network".into(), "rm".into()],
        ("compose", "up") => {
            let mut args = vec!["compose".to_string(), "-p".into(), name.clone()];
            for file in compose_files(&sessions, &context, &name).await? {
                args.push("-f".into());
                args.push(file);
            }
            args.extend(["up".into(), "-d".into()]);
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            return run_bytes(
                &sessions,
                &context,
                &args,
                Vec::new(),
                Duration::from_secs(600),
            )
            .await
            .map(|_| ());
        }
        ("compose", "stop" | "start" | "restart" | "down") => {
            let args = ["compose", "-p", &name, &action];
            return run_bytes(
                &sessions,
                &context,
                &args,
                Vec::new(),
                Duration::from_secs(300),
            )
            .await
            .map(|_| ());
        }
        _ => return Err(format!("Ação desconhecida: {kind} {action}")),
    };
    args.push(name);
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    run(&sessions, &context, &args).await.map(|_| ())
}

/// Argumentos do `docker` para o shell ou os logs de um container.
fn session_args(container: &str, mode: &str) -> Result<Vec<String>, String> {
    let args: Vec<&str> = match mode {
        // bash se tiver, senão sh.
        "shell" => vec![
            "exec",
            "-it",
            container,
            "sh",
            "-c",
            "command -v bash >/dev/null 2>&1 && exec bash || exec sh",
        ],
        "logs" => vec!["logs", "-f", "--tail", "1000", container],
        // Aqui `container` é o nome do projeto compose.
        "compose-logs" => vec!["compose", "-p", container, "logs", "-f", "--tail", "200"],
        _ => return Err(format!("Modo desconhecido: {mode}")),
    };
    Ok(args.into_iter().map(String::from).collect())
}

/// Abre numa aba o shell (`docker exec -it`) ou os logs (`docker logs -f`) de um container.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn open_docker_session(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: String,
    context: Context,
    container: String,
    mode: String,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if !valid_container(&container) {
        return Err("Container inválido".into());
    }
    let args = session_args(&container, &mode)?;
    match context {
        Context::Local => {
            let program = local_program().ok_or(NOT_FOUND_HERE)?;
            pty::spawn_local(
                app,
                &sessions,
                id,
                &program,
                &args,
                "docker",
                (cols, rows),
                on_data,
            )
        }
        Context::Ssh { session_id } => {
            let mut target = match sessions.map.lock().unwrap().get(&session_id) {
                Some(Session::Ssh(remote)) => remote.target.clone(),
                _ => return Err("Essa conexão SSH foi fechada.".into()),
            };
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            target.command = Some(remote_command(&args));
            pty::spawn_ssh(app, &sessions, id, target, (cols, rows), on_data)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_docker_ps() {
        let out = concat!(
            r#"{"ID":"abc123","Names":"api-1","Image":"scrumium-api:dev","State":"running","Status":"Up 3 hours","Ports":"0.0.0.0:8080->80/tcp","Labels":"com.docker.compose.project=scrumium,com.docker.compose.service=api"}"#,
            "\n",
            r#"{"ID":"def456","Names":"solto","Image":"nginx","State":"exited","Status":"Exited (0) 2 days ago","Ports":"","Labels":""}"#,
            "\nlixo\n"
        );
        let list = parse_containers(out);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].project, "scrumium");
        assert_eq!(list[0].service, "api");
        assert_eq!(list[0].state, "running");
        assert_eq!(list[1].project, "");
    }

    #[test]
    fn reads_docker_stats() {
        let out =
            r#"{"ID":"abc123","CPUPerc":"0.52%","MemUsage":"21.3MiB / 7.6GiB","MemPerc":"0.27%"}"#;
        let stats = parse_stats(out);
        assert_eq!(stats[0].cpu, "0.52%");
        assert_eq!(stats[0].memory_percent, "0.27%");
    }

    #[test]
    fn rejects_unsafe_container_names() {
        assert!(valid_container("scrumium-api-1"));
        assert!(valid_container("abc123def"));
        assert!(!valid_container("x; rm -rf /"));
        assert!(!valid_container("-it"));
        assert!(!valid_container("$(id)"));
        assert!(!valid_container(""));
    }

    #[test]
    fn hides_secrets_in_inspect() {
        let out = r#"[{"Id":"abc","Name":"/api-1","RestartCount":2,
          "Config":{"Image":"api:dev","Env":["PORT=80","DB_PASSWORD=x","DATABASE_URL=postgres://app:s3nha@db/app","PLAIN_URL=http://site/a"],
            "Cmd":["node","server.js"],"Entrypoint":null,"Labels":{"b":"2","a":"1"}},
          "State":{"Status":"running","StartedAt":"2026","Health":{"Status":"healthy"}},
          "HostConfig":{"RestartPolicy":{"Name":"always"}},
          "Mounts":[{"Type":"volume","Name":"dados","Source":"/var/lib/x","Destination":"/data","RW":false}],
          "NetworkSettings":{"Networks":{"web":{"IPAddress":"172.18.0.2","Gateway":"172.18.0.1","Aliases":["api"]}},
            "Ports":{"80/tcp":[{"HostIp":"0.0.0.0","HostPort":"8080"}],"9229/tcp":null}}}]"#;
        let info = parse_inspect(out).unwrap();
        assert_eq!(info.name, "api-1");
        assert_eq!(info.command, "node server.js");
        assert_eq!(info.health, "healthy");
        let value = |k: &str| info.env.iter().find(|e| e.key == k).unwrap().value.clone();
        assert_eq!(value("PORT").as_deref(), Some("80"));
        assert_eq!(value("DB_PASSWORD"), None);
        assert_eq!(value("DATABASE_URL"), None);
        assert_eq!(value("PLAIN_URL").as_deref(), Some("http://site/a"));
        assert_eq!(info.mounts[0].source, "dados");
        assert!(info.mounts[0].read_only);
        assert_eq!(info.networks[0].ip, "172.18.0.2");
        assert!(info.ports.contains(&"80/tcp → 0.0.0.0:8080".to_string()));
        assert!(info.ports.contains(&"9229/tcp (não publicada)".to_string()));
        assert_eq!(info.labels[0].0, "a");
    }

    #[test]
    fn reads_file_listing() {
        let out = "regular file|12|1700000000|./b.txt\ndirectory|4096|1700000000|./etc\nsymbolic link|7|1|./lib\nregular empty file|0|1|./A\n";
        let list = parse_listing("/", out);
        let names: Vec<_> = list.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["etc", "A", "b.txt", "lib"]);
        assert_eq!(list[0].path, "/etc");
        assert_eq!(list[1].kind, "file");
        assert_eq!(parse_listing("/app/", out)[0].path, "/app/etc");
    }

    #[test]
    fn checks_paths_names_and_decoding() {
        assert!(valid_path("/app/dados com espaço"));
        assert!(!valid_path("app"));
        assert!(!valid_path("/a\nb"));
        assert!(valid_resource("registry.gitlab.com/dd/api:a176ee8"));
        assert!(valid_resource("sha256:abc"));
        assert!(!valid_resource("x y"));
        assert!(!valid_resource("--force"));
        assert_eq!(percent_decode("%2Fapp%2Fa%20b%C3%A7").unwrap(), "/app/a bç");
        assert_eq!(parse_json_rows("[{\"Name\":\"a\"}]").len(), 1);
        assert_eq!(
            parse_json_rows("{\"Name\":\"a\"}\n{\"Name\":\"b\"}\n").len(),
            2
        );
    }

    #[test]
    fn quotes_for_remote_shell() {
        assert_eq!(quote("it's"), r"'it'\''s'");
        let cmd = remote_command(&["ps", "--format", "{{json .}}"]);
        assert!(
            cmd.ends_with(r#""$D" 'ps' '--format' '{{json .}}'"#),
            "{cmd}"
        );
    }
}

/// Usa o Docker deste computador (só lê): `cargo test -- --ignored docker_live`.
#[cfg(test)]
mod live {
    use super::*;

    #[tokio::test]
    #[ignore]
    async fn docker_live_lists_the_test_server() {
        let sessions = Sessions::default();
        let out = run(
            &sessions,
            &Context::Local,
            &["ps", "-a", "--no-trunc", "--format", "{{json .}}"],
        )
        .await
        .expect("docker ps");
        let list = parse_containers(&out);
        let test = list
            .iter()
            .find(|c| c.name == "hydra-ssh-teste")
            .expect("suba o servidor de teste com dev/ssh-teste/subir.ps1");
        assert_eq!(test.state, "running");
        let stats = run(
            &sessions,
            &Context::Local,
            &[
                "stats",
                "--no-stream",
                "--no-trunc",
                "--format",
                "{{json .}}",
            ],
        )
        .await
        .expect("docker stats");
        assert!(parse_stats(&stats).iter().any(|s| s.id == test.id));
        // SSH fechada: erro claro, sem travar.
        let closed = Context::Ssh {
            session_id: "nao-existe".into(),
        };
        assert!(run(&sessions, &closed, &["ps"]).await.is_err());
    }

    #[tokio::test]
    #[ignore]
    async fn docker_live_inspect_files_and_resources() {
        let sessions = Sessions::default();
        let ctx = Context::Local;
        let c = "hydra-ssh-teste";
        let out = run(&sessions, &ctx, &["inspect", "--type", "container", c])
            .await
            .unwrap();
        let info = parse_inspect(&out).unwrap();
        assert_eq!(info.name, c);
        assert!(
            info.ports.iter().any(|p| p.contains("2222")),
            "{:?}",
            info.ports
        );

        let out = run(
            &sessions,
            &ctx,
            &["exec", c, "sh", "-c", LIST_SCRIPT, "sh", "/etc"],
        )
        .await
        .unwrap();
        let list = parse_listing("/etc", &out);
        assert!(list.iter().any(|f| f.name == "os-release"), "{list:?}");
        assert!(list.iter().any(|f| f.kind == "dir"));

        // Envia, lê de volta (binário) e apaga.
        let data: Vec<u8> = (0..=255).collect();
        let dest = "/tmp/hydra teste.bin";
        let send = ["exec", "-i", c, "sh", "-c", r#"cat > "$1""#, "sh", dest];
        run_bytes(&sessions, &ctx, &send, data.clone(), TIMEOUT)
            .await
            .unwrap();
        let back = run_bytes(
            &sessions,
            &ctx,
            &["exec", c, "cat", "--", dest],
            Vec::new(),
            TIMEOUT,
        )
        .await
        .unwrap();
        assert_eq!(back, data);
        let tar = run_bytes(
            &sessions,
            &ctx,
            &["exec", c, "tar", "-C", "/etc", "-cf", "-", "ssh"],
            Vec::new(),
            TIMEOUT,
        )
        .await
        .unwrap();
        assert!(tar.len() > 1024);
        run(&sessions, &ctx, &["exec", c, "rm", "-f", "--", dest])
            .await
            .unwrap();

        for kind in [
            ["images", "--format", "{{json .}}"],
            ["network", "ls", "--format"],
        ] {
            let mut args = kind.to_vec();
            if args.len() == 3 && args[0] == "network" {
                args.push("{{json .}}");
            }
            let out = run(&sessions, &ctx, &args).await.unwrap();
            assert!(!parse_json_rows(&out).is_empty(), "{args:?}");
        }
        let out = run(
            &sessions,
            &ctx,
            &["compose", "ls", "-a", "--format", "json"],
        )
        .await
        .unwrap();
        assert!(parse_json_rows(&out).iter().all(|p| p["Name"].is_string()));
    }
}
