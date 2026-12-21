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

fn ssh_sender(
    sessions: &Sessions,
    session_id: &str,
) -> Result<tokio::sync::mpsc::UnboundedSender<ssh::Cmd>, String> {
    match sessions.map.lock().unwrap().get(session_id) {
        Some(Session::Ssh(remote)) => Ok(remote.tx.clone()),
        _ => Err("Essa conexão SSH foi fechada.".into()),
    }
}

/// Roda `docker <args>` no contexto e devolve a saída, ou o erro explicado.
async fn run(sessions: &Sessions, context: &Context, args: &[&str]) -> Result<String, String> {
    let output = match context {
        Context::Local => {
            let program = local_program().ok_or(NOT_FOUND_HERE)?;
            let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
            tauri::async_runtime::spawn_blocking(move || run_local(&program, &args))
                .await
                .map_err(|e| e.to_string())??
        }
        Context::Ssh { session_id } => {
            let tx = ssh_sender(sessions, session_id)?;
            let (reply, answer) = tokio::sync::oneshot::channel();
            tx.send(ssh::Cmd::Exec(remote_command(args), reply))
                .map_err(|_| "Essa conexão SSH foi fechada.")?;
            tokio::time::timeout(TIMEOUT, answer)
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

fn run_local(program: &str, args: &[String]) -> Result<ExecOutput, String> {
    let mut cmd = std::process::Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("Não foi possível rodar o Docker: {e}"))?;
    Ok(ExecOutput {
        code: out.status.code().map(|c| c as u32),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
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
}
