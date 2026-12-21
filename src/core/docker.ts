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
  mode: "shell" | "logs";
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
