// SPDX-License-Identifier: GPL-3.0-or-later
// Gravações de sessão (asciicast v2): o núcleo grava o que a sessão mostra; aqui só se lista e se toca.
import { invoke } from "@tauri-apps/api/core";

export interface RecordingInfo {
  id: string;
  title: string;
  host: string;
  icon: string;
  /** Início, em segundos desde 1970. */
  started: number;
  /** Duração em segundos. */
  duration: number;
  size: number;
  /** Sessão gravando agora, se ainda está. */
  sessionId: string | null;
}

/** Um evento da gravação: tempo em segundos, tipo ("o" saída, "r" tamanho, "m" marca) e dado. */
export type CastEvent = [number, string, string];

export interface Cast {
  width: number;
  height: number;
  title: string;
  events: CastEvent[];
}

export function recordingStart(
  sessionId: string,
  title: string,
  host: string,
  icon: string,
  cols: number,
  rows: number,
): Promise<RecordingInfo> {
  return invoke<RecordingInfo>("recording_start", { sessionId, title, host, icon, cols, rows });
}

export function recordingStop(sessionId: string): Promise<void> {
  return invoke("recording_stop", { sessionId });
}

/** Marca um comando na linha do tempo. */
export function recordingMark(sessionId: string, label: string): Promise<void> {
  return invoke("recording_mark", { sessionId, label });
}

export function recordingList(): Promise<RecordingInfo[]> {
  return invoke<RecordingInfo[]>("recording_list");
}

export function recordingDelete(id: string): Promise<void> {
  return invoke("recording_delete", { id });
}

/** Copia para Downloads e mostra o arquivo. Devolve onde ficou. */
export function recordingExport(id: string): Promise<string> {
  return invoke<string>("recording_export", { id });
}

/** Lê e interpreta o arquivo .cast (linhas que não se entendem são puladas). */
export async function recordingRead(id: string): Promise<Cast> {
  const text = await invoke<string>("recording_read", { id });
  const lines = text.split("\n");
  const header = JSON.parse(lines[0] || "{}") as { width?: number; height?: number; title?: string };
  const events: CastEvent[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith("[")) continue;
    try {
      const e = JSON.parse(line) as CastEvent;
      if (typeof e[0] === "number" && typeof e[1] === "string" && typeof e[2] === "string") events.push(e);
    } catch {
      // linha cortada (gravação em andamento): ignora
    }
  }
  return { width: header.width || 80, height: header.height || 24, title: header.title ?? "", events };
}
