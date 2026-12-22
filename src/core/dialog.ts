// SPDX-License-Identifier: GPL-3.0-or-later
// Janelas do sistema para escolher arquivos e pastas.
import { open, save } from "@tauri-apps/plugin-dialog";

/** Caminho de um arquivo escolhido pela pessoa, ou null se ela cancelar. */
export async function pickFile(
  title: string,
  filters?: { name: string; extensions: string[] }[],
): Promise<string | null> {
  const path = await open({ multiple: false, directory: false, title, filters });
  return typeof path === "string" ? path : null;
}

/** Caminho de uma pasta escolhida pela pessoa, ou null se ela cancelar. */
export async function pickFolder(title: string): Promise<string | null> {
  const path = await open({ multiple: false, directory: true, title });
  return typeof path === "string" ? path : null;
}

/** Onde salvar um arquivo, ou null se a pessoa cancelar. */
export async function pickSavePath(title: string, defaultPath: string): Promise<string | null> {
  return save({ title, defaultPath });
}
