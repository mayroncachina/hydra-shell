// SPDX-License-Identifier: GPL-3.0-or-later
// Mesmos valores de tokens.css, para uso em código (por exemplo, no tema do xterm.js).
export const tokens = {
  brand: {
    redLight: "#FF4132",
    red: "#FF0808",
    redDark: "#D90000",
    white: "#FFFFFF",
    blush: "#FFD2C8",
  },
  bg: {
    base: "#000000",
    titlebar: "#070303",
    sidebar: "#0B0606",
    panel: "#110909",
    selected: "#1C0E0E",
  },
  border: "#2E1616",
  text: {
    body: "#FFE4DE",
    secondary: "#E0B4AA",
    muted: "#A8857D",
  },
  status: {
    ok: "#3FB950",
    warn: "#E3B341",
  },
} as const;
