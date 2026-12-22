// SPDX-License-Identifier: GPL-3.0-or-later
// Ícones próprios (SVG/PNG) das abas e conexões. Ficam em `icones/` na pasta de configuração;
// a lista é lida uma vez e compartilhada por todos os ShellIcon.
import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";

export interface CustomIcon {
  /** `proprio:<hash>.svg` ou `.png`: o que fica gravado na conexão ou na aba. */
  id: string;
  name: string;
  dataUrl: string;
}

export const CUSTOM_PREFIX = "proprio:";

let icons: CustomIcon[] = [];
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: CustomIcon[]) {
  icons = next;
  for (const l of listeners) l();
}

function load(): Promise<void> {
  loaded ??= invoke<CustomIcon[]>("icons_list")
    .then(publish)
    .catch(() => {});
  return loaded;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => listeners.delete(listener);
}

/** Todos os ícones próprios (lê na primeira vez que alguém pede). */
export function useCustomIcons(): CustomIcon[] {
  return useSyncExternalStore(subscribe, () => icons);
}

/** Copia o arquivo escolhido para a pasta de ícones; recusa SVG com script ou links externos. */
export async function importIcon(path: string): Promise<CustomIcon> {
  const icon = await invoke<CustomIcon>("icons_import", { path });
  await load();
  if (!icons.some((i) => i.id === icon.id)) publish([...icons, icon]);
  return icon;
}

export async function removeIcon(id: string): Promise<void> {
  await invoke("icons_remove", { id });
  publish(icons.filter((i) => i.id !== id));
}
