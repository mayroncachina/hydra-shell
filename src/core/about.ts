// SPDX-License-Identifier: GPL-3.0-or-later
// Tela "Sobre": dados desta instalação e verificação de versão nova (só quando pedida).
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface AboutInfo {
  version: string;
  channel: string;
  os: string;
  arch: string;
  tauri: string;
  webview: string;
  configDir: string;
  /** "dono/projeto" no GitHub. */
  repository: string;
  user: string;
}

export interface UpdateCheck {
  newer: boolean;
  latest: string;
  url: string;
  message: string;
  /** Dá para instalar daqui (a assinatura é conferida ao instalar). */
  installable: boolean;
}

export interface UpdateProgress {
  received: number;
  total: number | null;
}

export function aboutInfo(): Promise<AboutInfo> {
  return invoke<AboutInfo>("about_info");
}

export function checkUpdates(): Promise<UpdateCheck> {
  return invoke<UpdateCheck>("check_updates");
}

/** Baixa, confere a assinatura, instala e reinicia o app. */
export async function installUpdate(onProgress: (p: UpdateProgress) => void): Promise<void> {
  const stop = await listen<UpdateProgress>("atualizacao://progresso", (e) => onProgress(e.payload));
  try {
    await invoke("install_update");
  } finally {
    stop();
  }
}

/** Texto para colar num chamado: versão, sistema e motor, sem nada pessoal. */
export function diagnostics(info: AboutInfo): string {
  return [
    `Hydra Shell ${info.version} (${info.channel})`,
    `Sistema: ${info.os} · ${info.arch}`,
    `Base: Tauri ${info.tauri} · WebView ${info.webview}`,
    `Configuração: ${info.configDir}`,
  ].join("\n");
}
