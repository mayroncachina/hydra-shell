// SPDX-License-Identifier: GPL-3.0-or-later
// Cores ANSI do terminal (separadas da marca) por tema.
import type { ITheme } from "@xterm/xterm";

const ansi: ITheme = {
  black: "#1c1c1c", red: "#ff6b5e", green: "#3fb950", yellow: "#e3b341", blue: "#79c0ff", magenta: "#d2a8ff",
  cyan: "#56d4dd", white: "#e6e6e6", brightBlack: "#7d7d7d", brightRed: "#ff8a7a", brightGreen: "#6fdd8b",
  brightYellow: "#f2cc60", brightBlue: "#a5d6ff", brightMagenta: "#e2c5ff", brightCyan: "#b3f0ff", brightWhite: "#ffffff",
};

export const TERMINAL_THEMES: Record<string, ITheme> = {
  "hydra-escuro": { ...ansi, background: "#000000", foreground: "#ffe4de", cursor: "#ff0808", selectionBackground: "#5a1a1a" },
  "hydra-claro": {
    ...ansi, background: "#ffffff", foreground: "#231514", cursor: "#d90000", selectionBackground: "#ffd2c8",
    green: "#1d7a32", yellow: "#8a5d00", blue: "#0b5cad", cyan: "#0a6e75", magenta: "#7a3fb8", white: "#6b6b6b",
    brightWhite: "#3a3a3a", brightGreen: "#1d7a32", brightYellow: "#8a5d00",
  },
  "alto-contraste": { ...ansi, background: "#000000", foreground: "#ffffff", cursor: "#ffff00", selectionBackground: "#0050a0" },
};

/** Tema de terminal vindo de um plugin ou de um arquivo do Windows Terminal. */
export function importTheme(raw: Record<string, string>): ITheme {
  const out: Record<string, string> = {};
  const rename: Record<string, string> = { purple: "magenta", brightPurple: "brightMagenta", cursorColor: "cursor" };
  for (const [k, v] of Object.entries(raw)) {
    if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(String(v))) out[rename[k] ?? k] = v;
  }
  return out as ITheme;
}
