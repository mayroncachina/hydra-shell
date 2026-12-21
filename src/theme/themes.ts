// SPDX-License-Identifier: GPL-3.0-or-later
// Temas: cores da interface (variáveis CSS de tokens.css) e do terminal (ANSI).
// O tema vem de `[aparencia] tema = "..."` no config.toml.
import type { ITheme } from "@xterm/xterm";
import { terminalTheme } from "./terminal";

export interface Theme {
  id: string;
  name: string;
  /** Variáveis CSS, sem o "--". As que faltarem ficam como em tokens.css. */
  ui: Record<string, string>;
  terminal: ITheme;
}

const HYDRA: Theme = {
  id: "hydra",
  name: "Hydra (padrão)",
  ui: {},
  terminal: terminalTheme,
};

const GRAFITE: Theme = {
  id: "grafite",
  name: "Grafite",
  ui: {
    "bg-base": "#0e1013",
    "bg-titlebar": "#121418",
    "bg-sidebar": "#14171b",
    "bg-panel": "#181b20",
    "bg-selected": "#22262d",
    border: "#2d323a",
    "text-body": "#e3e6ea",
    "text-secondary": "#b3bac4",
    "text-muted": "#7f8894",
    "text-strong": "#ffffff",
    "brand-blush": "#f3d0cb",
  },
  terminal: {
    background: "#0e1013",
    foreground: "#d8dce2",
    cursor: "#ff4132",
    cursorAccent: "#0e1013",
    selectionBackground: "#ffffff30",
    black: "#22262d",
    red: "#f0605a",
    green: "#7cc47a",
    yellow: "#e2c06b",
    blue: "#6aa6e8",
    magenta: "#c49be8",
    cyan: "#5fc4c9",
    white: "#c9ced6",
    brightBlack: "#6b7380",
    brightRed: "#ff8580",
    brightGreen: "#9ad898",
    brightYellow: "#f0d48c",
    brightBlue: "#8fbdf0",
    brightMagenta: "#d7b8f2",
    brightCyan: "#85d8dc",
    brightWhite: "#ffffff",
  },
};

const OCEANO: Theme = {
  id: "oceano",
  name: "Oceano",
  ui: {
    "brand-red-light": "#5cb8ff",
    "brand-red": "#2f9bff",
    "brand-red-dark": "#1a73d1",
    "accent-rgb": "47 155 255",
    "brand-blush": "#cfe6ff",
    "bg-base": "#06101a",
    "bg-titlebar": "#081420",
    "bg-sidebar": "#0a1724",
    "bg-panel": "#0d1c2c",
    "bg-selected": "#13283d",
    border: "#1d3651",
    "text-body": "#dcebfa",
    "text-secondary": "#a7c3de",
    "text-muted": "#6f8ca8",
    "text-strong": "#ffffff",
  },
  terminal: {
    background: "#06101a",
    foreground: "#d3e4f5",
    cursor: "#2f9bff",
    cursorAccent: "#06101a",
    selectionBackground: "#2f9bff40",
    black: "#13283d",
    red: "#f2706b",
    green: "#5fcf9a",
    yellow: "#e8c56d",
    blue: "#4ea8ff",
    magenta: "#b99cf5",
    cyan: "#4fd2e0",
    white: "#c4d6e8",
    brightBlack: "#5f7d99",
    brightRed: "#ff918c",
    brightGreen: "#82e0b4",
    brightYellow: "#f3d68f",
    brightBlue: "#7cc0ff",
    brightMagenta: "#d0bbfa",
    brightCyan: "#7fe3ed",
    brightWhite: "#ffffff",
  },
};

const CLARO: Theme = {
  id: "claro",
  name: "Claro",
  ui: {
    "brand-red-light": "#e0201a",
    "brand-red": "#d40d0d",
    "brand-red-dark": "#b30000",
    "accent-rgb": "212 13 13",
    "brand-blush": "#8a2a1c",
    "bg-base": "#fbf9f8",
    "bg-titlebar": "#f0ebe9",
    "bg-sidebar": "#f4f0ee",
    "bg-panel": "#ffffff",
    "bg-selected": "#f4e1dc",
    border: "#e0d3cf",
    "text-body": "#2b1b17",
    "text-secondary": "#5a4540",
    "text-muted": "#8b7570",
    "text-strong": "#160b09",
    "status-ok": "#1a7f37",
    "status-warn": "#9a6700",
  },
  terminal: {
    background: "#fbf9f8",
    foreground: "#2b1b17",
    cursor: "#d40d0d",
    cursorAccent: "#fbf9f8",
    selectionBackground: "#d40d0d30",
    black: "#2b1b17",
    red: "#c4161c",
    green: "#1a7f37",
    yellow: "#8a6100",
    blue: "#0b5cc4",
    magenta: "#8540c4",
    cyan: "#0a7c86",
    white: "#c9bcb8",
    brightBlack: "#6e5a55",
    brightRed: "#e0201a",
    brightGreen: "#2a9a4c",
    brightYellow: "#a57800",
    brightBlue: "#2a74d8",
    brightMagenta: "#9b5bd6",
    brightCyan: "#12939e",
    brightWhite: "#160b09",
  },
};

export const THEMES: Theme[] = [HYDRA, GRAFITE, OCEANO, CLARO];

export function findTheme(id: string | undefined, extra: Theme[] = []): Theme {
  return [...THEMES, ...extra].find((t) => t.id === id) ?? HYDRA;
}

let applied: string[] = [];

/** Troca as variáveis CSS da interface. As do tema anterior voltam ao padrão. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement.style;
  for (const key of applied) root.removeProperty(`--${key}`);
  applied = Object.keys(theme.ui);
  for (const [key, value] of Object.entries(theme.ui))
    root.setProperty(`--${key}`, value);
  document.documentElement.dataset.theme = theme.id;
}
