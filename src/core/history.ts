// SPDX-License-Identifier: GPL-3.0-or-later
// Histórico de comandos (guardado cifrado pelo núcleo; senhas e tokens já chegam como ••••).
import { invoke } from "@tauri-apps/api/core";

export interface HistoryEntry {
  id: number;
  command: string;
  /** Onde rodou: perfil, conexão ou container. */
  place: string;
  icon: string;
  /** Milissegundos desde 1970. */
  time: number;
  favorite: boolean;
}

export function listHistory(): Promise<HistoryEntry[]> {
  return invoke<HistoryEntry[]>("history_list");
}

/** Guarda o comando; `null` quando ele não entra (por exemplo, começa com espaço). */
export function addHistory(command: string, place: string, icon: string): Promise<HistoryEntry | null> {
  return invoke<HistoryEntry | null>("history_add", { command, place, icon });
}

export function setHistoryFavorite(id: number, favorite: boolean): Promise<void> {
  return invoke("history_favorite", { id, favorite });
}

export function removeHistory(id: number): Promise<void> {
  return invoke("history_remove", { id });
}

export function clearHistory(keepFavorites: boolean): Promise<void> {
  return invoke("history_clear", { keepFavorites });
}
