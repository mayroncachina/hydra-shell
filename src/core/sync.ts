// SPDX-License-Identifier: GPL-3.0-or-later
// Sincronização entre computadores (Configurações › Sincronização). A frase de recuperação
// só entra: fica no cofre do sistema e nunca volta para a tela.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type SyncMode = "pasta" | "git" | "arquivo";
export type SyncItem = "conexoes" | "config" | "atalhos" | "snippets" | "segredos";

export interface SyncDevice {
  id: string;
  name: string;
  os: string;
  app: string;
  lastSync: number;
}

export interface SyncOutcome {
  received: SyncItem[];
  sent: SyncItem[];
  conflicts: SyncItem[];
}

export interface SyncStatus {
  enabled: boolean;
  mode: SyncMode;
  folder: string;
  gitUrl: string;
  items: Record<SyncItem, boolean>;
  lastSync: number;
  lastError: string;
  hasPhrase: boolean;
  deviceId: string;
  devices: SyncDevice[];
  outcome: SyncOutcome | null;
}

/** Pasta de um serviço de nuvem achado no computador (Google Drive, OneDrive, Dropbox, iCloud). */
export interface CloudFolder {
  service: string;
  /** Sugestão de pasta para o Hydra, dentro da do serviço. */
  path: string;
}

export function syncCloudFolders(): Promise<CloudFolder[]> {
  return invoke<CloudFolder[]>("sync_cloud_folders");
}

export function syncStatus(): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_status");
}

/** Liga numa pasta ou num repositório git e já sincroniza. Frase vazia usa a que está no cofre. */
export function syncEnable(mode: "pasta" | "git", target: string, phrase: string): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_enable", { mode, target, phrase });
}

export function syncDisable(forgetPhrase: boolean): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_disable", { forgetPhrase });
}

export function syncSetItem(item: SyncItem, on: boolean): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_set_item", { item, on });
}

export function syncNow(): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_now");
}

export function syncRemoveDevice(id: string): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_remove_device", { id });
}

/** Grava um .hydra cifrado em Downloads e devolve o caminho. */
export function syncExport(phrase: string): Promise<string> {
  return invoke<string>("sync_export", { phrase });
}

/** Lê um .hydra: o que está nele passa a valer aqui (o que havia fica no histórico). */
export function syncImport(path: string, phrase: string): Promise<SyncStatus> {
  return invoke<SyncStatus>("sync_import", { path, phrase });
}

/** Chamado quando uma sincronização trouxe arquivos de outro computador. */
export function onSynced(handler: (items: SyncItem[]) => void): Promise<UnlistenFn> {
  return listen<SyncItem[]>("hydra://sincronizado", (e) => handler(e.payload));
}
