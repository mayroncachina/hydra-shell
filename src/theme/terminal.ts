// SPDX-License-Identifier: GPL-3.0-or-later
import type { ITheme } from "@xterm/xterm";
import { tokens } from "./tokens";

/** Tema padrão do terminal. As cores ANSI ficam separadas da marca. */
export const terminalTheme: ITheme = {
  background: tokens.bg.base,
  foreground: tokens.text.body,
  cursor: tokens.brand.red,
  cursorAccent: tokens.bg.base,
  selectionBackground: "#ff08084d",
  black: "#1c0e0e",
  red: "#ff5555",
  green: "#3fb950",
  yellow: "#e3b341",
  blue: "#58a6ff",
  magenta: "#d2a8ff",
  cyan: "#56d4dd",
  white: "#e0b4aa",
  brightBlack: "#a8857d",
  brightRed: "#ff7b72",
  brightGreen: "#56d364",
  brightYellow: "#f2cc60",
  brightBlue: "#79c0ff",
  brightMagenta: "#e2c5ff",
  brightCyan: "#7ee6ee",
  brightWhite: "#ffffff",
};

/** Fonte só de ícones (Nerd Fonts), usada de reserva: qualquer fonte mostra os ícones dos temas de prompt. */
export const ICON_FONT = "Symbols Nerd Font Mono";

/** Pilha de fontes do terminal: a escolhida, os ícones e as de sempre. */
export function terminalFontStack(family: string) {
  return `"${family}", "${ICON_FONT}", "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
}

export const terminalFont = {
  family: terminalFontStack("JetBrains Mono"),
  size: 13,
};
