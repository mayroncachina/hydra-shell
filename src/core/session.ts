// SPDX-License-Identifier: GPL-3.0-or-later
// Sessões de terminal locais. Única porta de entrada da interface para o pty do núcleo.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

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
  cols: number;
  rows: number;
  /** Bytes da saída do shell; o xterm.js decodifica o UTF-8. */
  onData: (bytes: Uint8Array) => void;
  onExit: (code: number | null) => void;
}

export interface TerminalSession {
  readonly id: string;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Programas rodando dentro do shell (vazio = parado no prompt). */
  busy(): Promise<string[]>;
  /** Encerra o processo e para de ouvir os eventos. Pode ser chamado mais de uma vez. */
  close(): void;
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
  channel.onmessage = (buffer) => {
    if (!dropOutput) opts.onData(new Uint8Array(buffer));
  };
  unlisten.push(
    await listen<{ code: number | null }>(`session://${id}/exit`, (e) => {
      closed = true;
      stopListening();
      opts.onExit(e.payload.code);
    }),
  );

  try {
    await invoke("open_session", {
      id,
      shellId: opts.shellId || null,
      cols: opts.cols,
      rows: opts.rows,
      onData: channel,
    });
  } catch (err) {
    stopListening();
    throw err;
  }

  return {
    id,
    write(data) {
      if (!closed) invoke("write_session", { id, data }).catch(() => {});
    },
    resize(cols, rows) {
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
