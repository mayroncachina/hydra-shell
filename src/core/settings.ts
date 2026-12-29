// SPDX-License-Identifier: GPL-3.0-or-later
// Configuração lida pelo núcleo (config.toml + atalhos.toml), já com os padrões.
import type { AiProvider } from "./ai";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** `[http]` do config.toml: como as Requisições enviam. */
export interface HttpConfig {
  timeout: number;
  followRedirects: boolean;
  cookies: boolean;
  userAgent: string;
  maxBodyMb: number;
  verifyTls: boolean;
  insecureHosts: string[];
  proxy: "sistema" | "nenhum" | "manual" | string;
  proxyUrl: string;
  noProxy: string[];
  historyPerCollection: number;
  indexResponses: boolean;
  /** Certificados de cliente (mTLS): só os caminhos dos arquivos. */
  clientCerts: ClientCert[];
}

export interface ClientCert {
  hosts: string[];
  /** PEM com o certificado (pode trazer a chave junto). */
  cert: string;
  /** PEM com a chave, se estiver em outro arquivo ("" quando vem junto). */
  key: string;
}

export interface Settings {
  config: {
    appearance: { font: string; fontSize: number; cursor: "bloco" | "barra" | "sublinhado" | string; theme: string };
    terminal: {
      defaultProfile: string | null;
      scrollback: number;
      confirmClose: "ativa" | "sempre" | "nunca" | string;
      restoreSessions: boolean;
      welcome: boolean;
    };
    recording: { groups: string[]; days: number };
    ai: { provider: AiProvider; ollamaModel: string; ollamaUrl: string; claudeModel: string };
    http: HttpConfig;
  };
  /** Ação (ex.: "aba.nova") → combinações. Lista vazia = sem atalho. */
  shortcuts: Record<string, string[]>;
  /** Ações que o atalhos.toml do usuário muda. */
  custom: string[];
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

/** Grava o tema no config.toml; a recarga do arquivo traz as configurações novas. */
export function setTheme(theme: string): Promise<void> {
  return invoke("set_theme", { theme });
}

/** Grava uma opção da tela de Configurações (só as que o núcleo aceita). */
/** Grava a lista inteira de certificados de cliente em [http]. */
export function setClientCerts(certs: ClientCert[]): Promise<void> {
  return invoke("set_client_certs", { certs });
}

/** Confere se o certificado e a chave abrem (a chave fica no Rust). */
export function checkClientCert(cert: string, key: string): Promise<void> {
  return invoke("http_check_client_cert", { cert, key });
}

export function setConfigValue(
  section: "aparencia" | "terminal" | "gravacao" | "ia" | "http",
  key: string,
  value: string | number | boolean | string[],
): Promise<void> {
  return invoke("set_config_value", { section, key, value });
}

/** Nerd Fonts instaladas no computador (as que têm ícones de prompt). */
export function nerdFonts(): Promise<string[]> {
  return invoke("nerd_fonts");
}

export function openConfigFolder(): Promise<void> {
  return invoke("open_config_folder");
}

/** Muda o atalho de uma ação: "" = sem atalho, null = volta ao padrão. */
export function setShortcut(action: string, combo: string | null): Promise<void> {
  return invoke("set_shortcut", { action, combo });
}

export function resetShortcuts(): Promise<void> {
  return invoke("reset_shortcuts");
}

export function openShortcutsFile(): Promise<void> {
  return invoke("open_shortcuts_file");
}
