// SPDX-License-Identifier: GPL-3.0-or-later
// Plugins: o núcleo lê as pastas e guarda o que está ligado; o código roda isolado na interface.
import { invoke } from "@tauri-apps/api/core";

export interface PluginTheme {
  id: string;
  name: string;
  ui: Record<string, string>;
  terminal: Record<string, string>;
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  themes: PluginTheme[];
  /** O código, só quando o plugin está ligado. */
  code: string | null;
  hasCode: boolean;
  enabled: boolean;
  approved: string[];
  error: string | null;
  folder: string;
}

/** O que cada permissão libera, para a tela e para o pedido de aprovação. */
export const PERMISSION_LABEL: Record<string, string> = {
  sessoes: "ver os comandos que você roda e escrever no terminal",
  notificacoes: "mostrar avisos",
};

export const listPlugins = () => invoke<PluginInfo[]>("plugins_list");
/** Ligar aprova as permissões que o plugin pede. */
export const setPluginEnabled = (id: string, enabled: boolean) =>
  invoke<void>("plugins_set", { id, enabled });
export const openPluginsFolder = () => invoke<void>("plugins_open_folder");
