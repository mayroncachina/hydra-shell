// SPDX-License-Identifier: GPL-3.0-or-later
// Abas e painéis abertos, guardados para reabrir com o app.
import { invoke } from "@tauri-apps/api/core";

export function loadWorkspace(): Promise<string | null> {
  return invoke<string | null>("load_workspace");
}

export function saveWorkspace(content: string): Promise<void> {
  return invoke("save_workspace", { content });
}
