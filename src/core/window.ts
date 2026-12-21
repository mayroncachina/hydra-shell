// SPDX-License-Identifier: GPL-3.0-or-later
// Ponte com a janela nativa. Os componentes usam só este módulo, nunca
// @tauri-apps/api direto, para que trocar o núcleo (Tauri ou Electron) seja barato.
import { getCurrentWindow } from "@tauri-apps/api/window";

const win = () => getCurrentWindow();

export const appWindow = {
  minimize: () => win().minimize(),
  toggleMaximize: () => win().toggleMaximize(),
  close: () => win().close(),
  isMaximized: () => win().isMaximized(),
  onResized: (handler: () => void) => win().onResized(handler),
};
