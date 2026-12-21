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
  /** Endereços que o plugin pode chamar (permissão "rede"). */
  network: string[];
  /** Variáveis que ele põe nos shells locais (permissão "ambiente"). */
  env: Record<string, string>;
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
  rede: "acessar só os endereços listados",
  arquivos: "guardar arquivos na própria pasta dele",
  ambiente: "pôr variáveis de ambiente nos shells locais",
};

export const listPlugins = () => invoke<PluginInfo[]>("plugins_list");
/** Ligar aprova as permissões que o plugin pede. */
export const setPluginEnabled = (id: string, enabled: boolean) =>
  invoke<void>("plugins_set", { id, enabled });
export const openPluginsFolder = () => invoke<void>("plugins_open_folder");

export interface PluginFetchReply {
  status: number;
  headers: [string, string][];
  body: string;
}

/** `hydra.fetch` de um plugin: o núcleo confere a permissão e os endereços. */
export const pluginFetch = (
  id: string,
  url: string,
  method?: string,
  headers?: [string, string][],
  body?: string,
) =>
  invoke<PluginFetchReply>("plugins_fetch", { id, url, method, headers, body });
export const pluginDataRead = (id: string, name: string) =>
  invoke<string | null>("plugins_data_read", { id, name });
export const pluginDataWrite = (id: string, name: string, content: string) =>
  invoke<void>("plugins_data_write", { id, name, content });
export const pluginDataList = (id: string) =>
  invoke<string[]>("plugins_data_list", { id });
export const pluginDataDelete = (id: string, name: string) =>
  invoke<void>("plugins_data_delete", { id, name });
