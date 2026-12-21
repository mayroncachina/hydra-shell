// SPDX-License-Identifier: GPL-3.0-or-later
// Sessões de terminal locais. Única porta de entrada da interface para o pty do núcleo.
import { invoke } from "@tauri-apps/api/core";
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
  onData: (text: string) => void;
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

  const stopListening = () => {
    while (unlisten.length) unlisten.pop()?.();
  };

  // Ouve antes de abrir, para não perder o primeiro prompt.
  unlisten.push(await listen<string>(`session://${id}/data`, (e) => opts.onData(e.payload)));
  unlisten.push(
    await listen<{ code: number | null }>(`session://${id}/exit`, (e) => {
      closed = true;
      stopListening();
      opts.onExit(e.payload.code);
    }),
  );

  try {
    await invoke("open_session", { id, shellId: opts.shellId || null, cols: opts.cols, rows: opts.rows });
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
      if (closed) return;
      closed = true;
      stopListening();
      invoke("close_session", { id }).catch(() => {});
    },
  };
}
