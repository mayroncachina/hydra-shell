// SPDX-License-Identifier: GPL-3.0-or-later
// Configuração lida pelo núcleo (config.toml + atalhos.toml), já com os padrões.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Settings {
  config: {
    appearance: { font: string; fontSize: number; cursor: "bloco" | "barra" | "sublinhado" | string };
    terminal: { defaultProfile: string | null; scrollback: number; confirmClose: "ativa" | "sempre" | "nunca" | string };
  };
  /** Ação (ex.: "aba.nova") → combinações. Lista vazia = sem atalho. */
  shortcuts: Record<string, string[]>;
  macros: { keys: string; name: string; send: string; onlyIn: string[] }[];
  /** Pasta onde ficam os arquivos. */
  dir: string;
  errors: string[];
}

export function getSettings(): Promise<Settings> {
  return invoke<Settings>("get_settings");
}

export function onSettingsChanged(handler: (s: Settings) => void): Promise<UnlistenFn> {
  return listen<Settings>("config://changed", (e) => handler(e.payload));
}
