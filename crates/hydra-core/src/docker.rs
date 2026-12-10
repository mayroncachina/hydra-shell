// SPDX-License-Identifier: GPL-3.0-or-later
//! Docker/Podman local ou remoto (pelo SSH, sem abrir porta) e pods do Kubernetes.

use crate::ssh::SshSession;
use anyhow::{anyhow, bail, Context, Result};
use bollard::query_parameters as q;
use bollard::{Docker, API_DEFAULT_VERSION};
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;

#[derive(Debug, Serialize, Default)]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub ports: Vec<String>,
    pub public_port: Option<u16>,
    pub project: String,
    pub service: String,
}

#[derive(Debug, Serialize, Default)]
pub struct Stats {
    pub cpu_percent: f64,
    pub memory: u64,
    pub memory_limit: u64,
    pub rx: u64,
    pub tx: u64,
}

pub struct Engine(Docker);

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

pub fn parse_container(v: &Value) -> Container {
    let mut ports = Vec::new();
    let mut public_port = None;
    for p in v["Ports"].as_array().into_iter().flatten() {
        let private = p["PrivatePort"].as_u64().unwrap_or(0);
        let shown = match p["PublicPort"].as_u64() {
            Some(public) => {
                public_port.get_or_insert(public as u16);
                format!(":{public}→{private}")
            }
            None => private.to_string(),
        };
        if !ports.contains(&shown) {
            ports.push(shown);
        }
    }
    Container {
        id: text(&v["Id"]),
        name: text(&v["Names"][0]).trim_start_matches('/').to_string(),
        image: text(&v["Image"]),
        state: text(&v["State"]),
        status: text(&v["Status"]),
        ports,
        public_port,
        project: text(&v["Labels"]["com.docker.compose.project"]),
        service: text(&v["Labels"]["com.docker.compose.service"]),
    }
}

const SECRET_HINTS: [&str; 7] = [
    "PASS",
    "SECRET",
    "TOKEN",
    "KEY",
    "CREDENTIAL",
    "DSN",
    "AUTH",
];

/// Oculta valores de variáveis que parecem segredo (nome suspeito ou URL com senha).
pub fn mask_env(entry: &str) -> String {
    let Some((name, value)) = entry.split_once('=') else {
        return entry.to_string();
    };
    let upper = name.to_uppercase();
    let url_with_password = value
        .split_once("://")
        .and_then(|(_, rest)| rest.split('/').next())
        .is_some_and(|authority| {
            authority
                .rsplit_once('@')
                .is_some_and(|(user, _)| user.contains(':'))
        });
    if !value.is_empty() && (SECRET_HINTS.iter().any(|h| upper.contains(h)) || url_with_password) {
        format!("{name}=••••••")
    } else {
        entry.to_string()
    }
}

pub fn parse_stats(v: &Value) -> Stats {
    let n = |p: &str| v.pointer(p).and_then(Value::as_u64).unwrap_or(0);
    let cpu = n("/cpu_stats/cpu_usage/total_usage")
        .saturating_sub(n("/precpu_stats/cpu_usage/total_usage"));
    let system =
        n("/cpu_stats/system_cpu_usage").saturating_sub(n("/precpu_stats/system_cpu_usage"));
    let cpus = n("/cpu_stats/online_cpus").max(1);
    let cache = n("/memory_stats/stats/inactive_file");
    let (mut rx, mut tx) = (0, 0);
    for net in v["networks"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.values())
    {
        rx += net["rx_bytes"].as_u64().unwrap_or(0);
        tx += net["tx_bytes"].as_u64().unwrap_or(0);
    }
    Stats {
        cpu_percent: if system > 0 {
            cpu as f64 / system as f64 * cpus as f64 * 100.0
        } else {
            0.0
        },
        memory: n("/memory_stats/usage").saturating_sub(cache),
        memory_limit: n("/memory_stats/limit"),
        rx,
        tx,
    }
}

/// Ids e nomes vão para linhas de comando: só caracteres que o Docker permite.
pub fn check_name(name: &str) -> Result<()> {
    let ok = !name.is_empty()
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c));
    if ok {
        Ok(())
    } else {
        bail!("nome inválido: {name}")
    }
}

/// Comando que abre um shell dentro do container (bash, com volta para sh).
pub fn shell_args(id: &str) -> Result<Vec<String>> {
    check_name(id)?;
    Ok([
        "exec",
        "-it",
        id,
        "sh",
        "-c",
        "command -v bash >/dev/null && exec bash || exec sh",
    ]
    .map(String::from)
    .to_vec())
}

impl Engine {
    /// Socket local ou named pipe; respeita `DOCKER_HOST`.
    pub fn local() -> Result<Self> {
        Ok(Self(Docker::connect_with_defaults()?))
    }

    /// Fala com o socket do Docker do servidor por dentro da conexão SSH.
    pub fn remote(session: Arc<SshSession>, socket: &str) -> Result<Self> {
        let socket = socket.to_string();
        let transport = move |mut request: bollard::BollardRequest| {
            let session = session.clone();
            let socket = socket.clone();
            async move {
                let io = |e: String| bollard::errors::Error::IOError {
                    err: std::io::Error::other(e),
                };
                let channel = session
                    .handle
                    .channel_open_direct_streamlocal(socket)
                    .await
                    .map_err(|e| io(format!("socket do Docker no servidor: {e}")))?;
                let stream = hyper_util::rt::TokioIo::new(channel.into_stream());
                let (mut sender, connection) = hyper::client::conn::http1::handshake(stream)
                    .await
                    .map_err(|e| io(e.to_string()))?;
                tokio::spawn(connection.with_upgrades());
                let path = request
                    .uri()
                    .path_and_query()
                    .map(|p| p.as_str().to_string())
                    .unwrap_or_else(|| "/".into());
                *request.uri_mut() = path.parse().map_err(|e| io(format!("{e}")))?;
                request
                    .headers_mut()
                    .insert("host", hyper::header::HeaderValue::from_static("docker"));
                sender
                    .send_request(request)
                    .await
                    .map_err(|e| io(e.to_string()))
            }
        };
        Ok(Self(Docker::connect_with_custom_transport(
            transport,
            Some("http://docker"),
            60,
            API_DEFAULT_VERSION,
        )?))
    }

    pub async fn version(&self) -> Result<String> {
        let v = serde_json::to_value(self.0.version().await?)?;
        Ok(text(&v["Version"]))
    }

    pub async fn containers(&self) -> Result<Vec<Container>> {
        let options = q::ListContainersOptionsBuilder::default().all(true).build();
        let list = self.0.list_containers(Some(options)).await?;
        let mut out = Vec::with_capacity(list.len());
        for item in list {
            out.push(parse_container(&serde_json::to_value(item)?));
        }
        out.sort_by(|a, b| (&a.project, &a.name).cmp(&(&b.project, &b.name)));
        Ok(out)
    }

    pub async fn action(&self, id: &str, action: &str) -> Result<()> {
        match action {
            "start" => {
                self.0
                    .start_container(id, None::<q::StartContainerOptions>)
                    .await?;
            }
            "stop" => {
                self.0
                    .stop_container(id, None::<q::StopContainerOptions>)
                    .await?;
            }
            "restart" => {
                self.0
                    .restart_container(id, None::<q::RestartContainerOptions>)
                    .await?;
            }
            "remove" => {
                self.0
                    .remove_container(id, None::<q::RemoveContainerOptions>)
                    .await?;
            }
            other => bail!("ação desconhecida: {other}"),
        }
        Ok(())
    }

    /// Envia cada trecho a `on_line` até o fluxo acabar ou o callback devolver `false`.
    pub async fn logs(
        &self,
        id: &str,
        follow: bool,
        mut on_line: impl FnMut(String) -> bool,
    ) -> Result<()> {
        let options = q::LogsOptionsBuilder::default()
            .follow(follow)
            .stdout(true)
            .stderr(true)
            .tail("500")
            .build();
        let mut stream = self.0.logs(id, Some(options));
        while let Some(chunk) = stream.next().await {
            if !on_line(chunk?.to_string()) {
                break;
            }
        }
        Ok(())
    }

    pub async fn stats(&self, id: &str) -> Result<Stats> {
        let options = q::StatsOptionsBuilder::default().stream(false).build();
        let first = self
            .0
            .stats(id, Some(options))
            .next()
            .await
            .ok_or_else(|| anyhow!("sem estatísticas"))??;
        Ok(parse_stats(&serde_json::to_value(first)?))
    }

    /// JSON do `docker inspect` com os segredos das variáveis ocultos.
    pub async fn inspect(&self, id: &str) -> Result<Value> {
        let info = self
            .0
            .inspect_container(id, None::<q::InspectContainerOptions>)
            .await?;
        let mut value = serde_json::to_value(info)?;
        if let Some(env) = value
            .pointer_mut("/Config/Env")
            .and_then(Value::as_array_mut)
        {
            for item in env {
                *item = Value::String(mask_env(item.as_str().unwrap_or_default()));
            }
        }
        Ok(value)
    }

    /// Roda um comando sem TTY e devolve a saída.
    pub async fn exec(&self, id: &str, command: &[&str]) -> Result<String> {
        let config = bollard::models::ExecConfig {
            attach_stdout: Some(true),
            attach_stderr: Some(true),
            cmd: Some(command.iter().map(|s| s.to_string()).collect()),
            ..Default::default()
        };
        let exec = self.0.create_exec(id, config).await?;
        let mut out = String::new();
        if let bollard::exec::StartExecResults::Attached { mut output, .. } =
            self.0.start_exec(&exec.id, None).await?
        {
            while let Some(chunk) = output.next().await {
                out.push_str(&chunk?.to_string());
                if out.len() > 1024 * 1024 {
                    break;
                }
            }
        }
        Ok(out)
    }

    pub async fn list_files(&self, id: &str, path: &str) -> Result<String> {
        self.exec(id, &["ls", "-lAp", "--", path]).await
    }

    /// Copia um arquivo (ou pasta, como .tar) do container para a máquina.
    pub async fn download(&self, id: &str, path: &str, target_dir: &std::path::Path) -> Result<()> {
        let options = q::DownloadFromContainerOptionsBuilder::default()
            .path(path)
            .build();
        let mut stream = self.0.download_from_container(id, Some(options));
        let mut data = Vec::new();
        while let Some(chunk) = stream.next().await {
            data.extend_from_slice(&chunk?);
            if data.len() > 512 * 1024 * 1024 {
                bail!("arquivo grande demais");
            }
        }
        // `unpack` recusa entradas que escapem da pasta de destino.
        tar::Archive::new(data.as_slice())
            .unpack(target_dir)
            .context("extraindo o arquivo")?;
        Ok(())
    }

    pub async fn upload(&self, id: &str, local: &std::path::Path, target_dir: &str) -> Result<()> {
        let name = local.file_name().context("caminho sem nome de arquivo")?;
        let mut builder = tar::Builder::new(Vec::new());
        builder.append_path_with_name(local, name)?;
        let data = builder.into_inner()?;
        let options = q::UploadToContainerOptionsBuilder::default()
            .path(target_dir)
            .build();
        self.0
            .upload_to_container(id, Some(options), bollard::body_full(data.into()))
            .await?;
        Ok(())
    }

    pub async fn images(&self) -> Result<Value> {
        let list = self.0.list_images(None::<q::ListImagesOptions>).await?;
        Ok(serde_json::to_value(list)?)
    }

    pub async fn volumes(&self) -> Result<Value> {
        let list = self.0.list_volumes(None::<q::ListVolumesOptions>).await?;
        Ok(serde_json::to_value(list.volumes.unwrap_or_default())?)
    }

    pub async fn networks(&self) -> Result<Value> {
        let list = self.0.list_networks(None::<q::ListNetworksOptions>).await?;
        Ok(serde_json::to_value(list)?)
    }
}

pub mod kube {
    //! Usa o `kubectl` já configurado (local ou no servidor).
    use super::*;

    #[derive(Debug, Serialize)]
    pub struct Pod {
        pub namespace: String,
        pub name: String,
        pub phase: String,
        pub ready: String,
        pub restarts: u64,
    }

    pub const LIST_COMMAND: &str = "kubectl get pods -A -o json";

    pub fn parse_pods(json: &str) -> Result<Vec<Pod>> {
        let v: Value = serde_json::from_str(json).context("resposta do kubectl")?;
        Ok(v["items"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|item| {
                let statuses = item["status"]["containerStatuses"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                let ready = statuses.iter().filter(|s| s["ready"] == true).count();
                Pod {
                    namespace: text(&item["metadata"]["namespace"]),
                    name: text(&item["metadata"]["name"]),
                    phase: text(&item["status"]["phase"]),
                    ready: format!("{ready}/{}", statuses.len()),
                    restarts: statuses
                        .iter()
                        .filter_map(|s| s["restartCount"].as_u64())
                        .sum(),
                }
            })
            .collect())
    }

    pub fn logs_args(namespace: &str, pod: &str) -> Result<Vec<String>> {
        check_name(namespace)?;
        check_name(pod)?;
        Ok(["logs", "--tail=500", "-f", "-n", namespace, pod]
            .map(String::from)
            .to_vec())
    }

    pub fn shell_args(namespace: &str, pod: &str) -> Result<Vec<String>> {
        check_name(namespace)?;
        check_name(pod)?;
        Ok(["exec", "-it", "-n", namespace, pod, "--", "sh"]
            .map(String::from)
            .to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_summary_and_masks_secrets() {
        let c = parse_container(&json!({
            "Id": "abc", "Names": ["/api-web-1"], "State": "running",
            "Ports": [{"PrivatePort": 3000, "PublicPort": 8080}, {"PrivatePort": 3000, "PublicPort": 8080}],
            "Labels": {"com.docker.compose.project": "api"}
        }));
        assert_eq!(
            (c.name.as_str(), c.project.as_str(), c.public_port),
            ("api-web-1", "api", Some(8080))
        );
        assert_eq!(c.ports, [":8080→3000"]);
        assert_eq!(mask_env("DB_PASSWORD=x"), "DB_PASSWORD=••••••");
        assert_eq!(
            mask_env("DATABASE_URL=postgres://u:p@db/x"),
            "DATABASE_URL=••••••"
        );
        assert_eq!(mask_env("PORT=3000"), "PORT=3000");
        assert_eq!(mask_env("URL=http://host/a@b"), "URL=http://host/a@b");
    }

    #[test]
    fn rejects_names_that_could_inject_commands() {
        assert!(shell_args("abc123").is_ok());
        for bad in ["a;rm -rf /", "-it", "$(id)", ""] {
            assert!(shell_args(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn computes_cpu_percent() {
        let s = parse_stats(&json!({
            "cpu_stats": {"cpu_usage": {"total_usage": 200}, "system_cpu_usage": 2000, "online_cpus": 4},
            "precpu_stats": {"cpu_usage": {"total_usage": 100}, "system_cpu_usage": 1000},
            "memory_stats": {"usage": 500, "limit": 1000, "stats": {"inactive_file": 100}}
        }));
        assert_eq!((s.cpu_percent, s.memory), (40.0, 400));
    }

    #[test]
    fn parses_pods() {
        let pods = kube::parse_pods(r#"{"items":[{"metadata":{"namespace":"d","name":"p"},"status":{"phase":"Running","containerStatuses":[{"ready":true,"restartCount":2}]}}]}"#).unwrap();
        assert_eq!((pods[0].ready.as_str(), pods[0].restarts), ("1/1", 2));
    }
}
