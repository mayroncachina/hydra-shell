// SPDX-License-Identifier: GPL-3.0-or-later
// Sessões de terminal (locais e SSH). Única porta de entrada da interface para elas.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { DockerSession } from "./docker";
import type { SerialOptions } from "./serial";
import { logTap } from "./search";
import type { SshTarget } from "./hosts";

export interface ShellProfile {
  id: string;
  name: string;
  program: string;
  args: string[];
  /** Ícone do sistema: "windows", "ubuntu", "apple", "linux", "git". */
  icon: string;
}

export interface OpenSessionOptions {
  shellId?: string;
  /** Com isto, abre uma sessão SSH em vez de um shell local. */
  ssh?: SshTarget;
  /** Com isto, abre o shell ou os logs de um container. */
  docker?: DockerSession;
  /** Com isto, abre uma porta serial. */
  serial?: SerialOptions;
  cols: number;
  rows: number;
  /** Bytes da saída do shell; o xterm.js decodifica o UTF-8. */
  onData: (bytes: Uint8Array) => void;
  onExit: (code: number | null) => void;
  /** SSH: sistema do servidor, descoberto depois de conectar (e de cada reconexão). */
  onInfo?: (info: RemoteInfo) => void;
  /** SSH: estado da conexão. */
  onState?: (state: ConnectionState) => void;
}

export type ConnectionState = "conectando" | "conectado" | "reconectando";

export interface RemoteInfo {
  /** "ubuntu", "debian", "alpine", "macos", "windows", "freebsd", "linux"… */
  os: string;
  osVersion: string;
  /** Tem docker (ou podman) no servidor. */
  docker: boolean;
}

export interface TerminalSession {
  readonly id: string;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Programas rodando no shell, ou a conexão SSH aberta (vazio = fecha sem perguntar). */
  busy(): Promise<string[]>;
  /** Encerra o processo e para de ouvir os eventos. Pode ser chamado mais de uma vez. */
  close(): void;
  /** Tamanho atual (colunas e linhas), para quem precisa começar do mesmo tamanho. */
  readonly size: { cols: number; rows: number };
}

export function listShells(): Promise<ShellProfile[]> {
  return invoke<ShellProfile[]>("list_shells");
}

export async function openSession(opts: OpenSessionOptions): Promise<TerminalSession> {
  const id = crypto.randomUUID();
  const unlisten: UnlistenFn[] = [];
  let closed = false;
  // Só o close() pedido pela interface corta a saída: depois do fim do processo
  // ainda pode chegar o resto do que ele escreveu.
  let dropOutput = false;

  const stopListening = () => {
    while (unlisten.length) unlisten.pop()?.();
  };

  // A saída chega por um canal próprio da sessão; o fim, por evento (ouvido antes de abrir).
  const channel = new Channel<ArrayBuffer>();
  // Abas de logs: as linhas de aviso e erro vão para a busca.
  const tap =
    opts.docker && opts.docker.mode !== "shell"
      ? logTap(opts.docker.name ?? opts.docker.container, opts.docker.where ?? "")
      : null;
  channel.onmessage = (buffer) => {
    if (dropOutput) return;
    const bytes = new Uint8Array(buffer);
    opts.onData(bytes);
    tap?.(bytes);
  };
  unlisten.push(
    await listen<{ code: number | null }>(`session://${id}/exit`, (e) => {
      closed = true;
      stopListening();
      opts.onExit(e.payload.code);
    }),
  );
  if (opts.onInfo) {
    const onInfo = opts.onInfo;
    unlisten.push(await listen<RemoteInfo>(`session://${id}/info`, (e) => onInfo(e.payload)));
  }
  if (opts.onState) {
    const onState = opts.onState;
    unlisten.push(await listen<ConnectionState>(`session://${id}/state`, (e) => onState(e.payload)));
  }

  const size = { cols: opts.cols, rows: opts.rows };
  try {
    if (opts.serial) {
      await invoke("open_serial_session", { id, options: opts.serial, onData: channel });
    } else if (opts.docker) {
      const { context, container, mode } = opts.docker;
      await invoke("open_docker_session", { id, context, container, mode, ...size, onData: channel });
    } else if (opts.ssh) {
      await invoke("open_ssh_session", { id, target: opts.ssh, ...size, onData: channel });
    } else {
      await invoke("open_session", { id, shellId: opts.shellId || null, ...size, onData: channel });
    }
  } catch (err) {
    stopListening();
    throw err;
  }

  return {
    id,
    size,
    write(data) {
      if (!closed) invoke("write_session", { id, data }).catch(() => {});
    },
    resize(cols, rows) {
      size.cols = cols;
      size.rows = rows;
      if (!closed) invoke("resize_session", { id, cols, rows }).catch(() => {});
    },
    busy() {
      if (closed) return Promise.resolve([]);
      return invoke<string[]>("session_busy", { id }).catch(() => []);
    },
    close() {
      dropOutput = true;
      if (closed) return;
      closed = true;
      stopListening();
      invoke("close_session", { id }).catch(() => {});
    },
  };
}

/** Os perfis mudaram (ex.: o ícone de uma distro do WSL foi descoberto). */
export function onShellsChanged(handler: () => void): Promise<UnlistenFn> {
  return listen("hydra://perfis", () => handler());
}
