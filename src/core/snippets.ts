// SPDX-License-Identifier: GPL-3.0-or-later
// Snippets: comandos guardados com variáveis (`snippets.toml`). O arquivo guarda só o
// texto com as variáveis; os valores são preenchidos na hora e não ficam salvos.
import { invoke } from "@tauri-apps/api/core";

export interface Snippet {
  /** Vazio num snippet novo: o núcleo dá o id ao salvar. */
  id: string;
  name: string;
  command: string;
  group?: string;
  description?: string;
  uses?: number;
  /** Última vez que rodou (ms); 0 se nunca. */
  lastUsed?: number;
}

export const listSnippets = () => invoke<Snippet[]>("snippets_list");
export const saveSnippet = (snippet: Snippet) => invoke<Snippet>("snippets_save", { snippet });
export const removeSnippet = (id: string) => invoke<void>("snippets_remove", { id });
export const markSnippetUsed = (id: string) => invoke<void>("snippets_used", { id });
