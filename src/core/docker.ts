// SPDX-License-Identifier: GPL-3.0-or-later
// Docker (ou Podman) deste computador ou de um servidor SSH aberto numa aba.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Onde está o Docker. `sessionId` é o da aba SSH (a conexão já aberta). */
export type DockerContext = { kind: "local" } | { kind: "ssh"; sessionId: string };

export interface Container {
  id: string;
  name: string;
  image: string;
  /** "running", "exited", "restarting", "paused", "created", "dead". */
  state: string;
  status: string;
  ports: string;
  /** Projeto do docker compose; vazio se não veio de um. */
  project: string;
  service: string;
}

export interface ContainerStats {
  id: string;
  cpu: string;
  memory: string;
  memoryPercent: string;
}

export type ContainerAction = "start" | "stop" | "restart" | "remove";

/** Shell (`docker exec -it`) ou logs (`docker logs -f`) numa aba. */
export interface DockerSession {
  context: DockerContext;
  container: string;
  /** "compose-logs": `container` é o nome do projeto compose. */
  mode: "shell" | "logs" | "compose-logs";
  /** Nome que aparece na busca (logs): o serviço ou o container. */
  name?: string;
  /** Onde roda (para a busca): o nome do lugar, como "Este computador" ou o host SSH. */
  where?: string;
}

export function listContainers(context: DockerContext): Promise<Container[]> {
  return invoke("docker_list", { context });
}

export function containerStats(context: DockerContext): Promise<ContainerStats[]> {
  return invoke("docker_stats", { context });
}

export function containerAction(context: DockerContext, container: string, action: ContainerAction): Promise<void> {
  return invoke("docker_action", { context, container, action });
}

/** Portas publicadas que dá para abrir no navegador: "0.0.0.0:8080->80/tcp" → 8080. */
export function publishedPorts(ports: string): number[] {
  const found = new Set<number>();
  for (const match of ports.matchAll(/(?:^|[\s,])(?:[\d.]+|\[::\]|::):(\d+)->\d+\/tcp/g)) {
    found.add(Number(match[1]));
  }
  return [...found];
}

/** Abre `http://host:porta` no navegador padrão. */
export function openPort(host: string, port: number): Promise<void> {
  const name = host.includes(":") ? `[${host}]` : host;
  return openUrl(`http://${name}:${port}/`);
}

export interface EnvVar {
  key: string;
  /** null quando parece segredo: veja com `envValue`. */
  value: string | null;
  secret: boolean;
}

export interface ContainerInspect {
  id: string;
  name: string;
  image: string;
  created: string;
  started: string;
  state: string;
  health: string;
  restartPolicy: string;
  restartCount: number;
  command: string;
  workingDir: string;
  user: string;
  env: EnvVar[];
  mounts: { kind: string; source: string; destination: string; readOnly: boolean }[];
  networks: { name: string; ip: string; gateway: string; aliases: string[] }[];
  ports: string[];
  labels: [string, string][];
}

export function inspectContainer(context: DockerContext, container: string): Promise<ContainerInspect> {
  return invoke("docker_inspect", { context, container });
}

/** Valor de uma variável escondida, só quando a pessoa pede para ver. */
export function envValue(context: DockerContext, container: string, key: string): Promise<string> {
  return invoke("docker_env_value", { context, container, key });
}

export interface FileEntry {
  name: string;
  path: string;
  kind: "dir" | "file" | "link" | "other";
  size: number;
  /** Segundos desde 1970. */
  modified: number;
}

/** O que há numa pasta do container (ele precisa estar rodando). */
export function listFiles(context: DockerContext, container: string, path: string): Promise<FileEntry[]> {
  return invoke("docker_files", { context, container, path });
}

/** Baixa para a pasta Downloads (pasta vira .tar). Devolve onde salvou. */
export function downloadFile(context: DockerContext, container: string, path: string, isDir: boolean): Promise<string> {
  return invoke("docker_download", { context, container, path, isDir });
}

/** Envia `file` para `path` (caminho completo de destino) no container. */
export async function uploadFile(
  context: DockerContext,
  container: string,
  path: string,
  file: File,
  overwrite = false,
): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  await invoke("docker_upload", bytes, {
    headers: {
      "x-context": encodeURIComponent(JSON.stringify(context)),
      "x-container": encodeURIComponent(container),
      "x-path": encodeURIComponent(path),
      "x-overwrite": overwrite ? "1" : "0",
    },
  });
}

export type ResourceKind = "images" | "volumes" | "networks" | "compose";

/** Linhas como o Docker devolve (campos com inicial maiúscula: Name, ID, Size…). */
export type DockerRow = Record<string, string | number | boolean | null>;

export function listResources(context: DockerContext, kind: ResourceKind): Promise<DockerRow[]> {
  return invoke("docker_resources", { context, kind });
}

export type ResourceAction = "remove" | "up" | "start" | "stop" | "restart" | "down";

export function resourceAction(
  context: DockerContext,
  kind: ResourceKind,
  name: string,
  action: ResourceAction,
): Promise<void> {
  return invoke("docker_resource_action", { context, kind, name, action });
}
