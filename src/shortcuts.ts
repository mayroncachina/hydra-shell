// SPDX-License-Identifier: GPL-3.0-or-later
// Interpreta as combinações do atalhos.toml ("Mod+T", "Ctrl+Tab", "Ctrl+1…9")
// e diz qual ação um KeyboardEvent dispara.

import type { Arrow } from "./layout";

export const isMac = navigator.userAgent.includes("Mac");

interface Combo {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  /** KeyboardEvent.code esperado, "digit1-9" para a faixa 1…9 ou "arrows" para as quatro setas. */
  code: string;
}

const NAMED: Record<string, string> = {
  enter: "Enter",
  tab: "Tab",
  esc: "Escape",
  espaco: "Space",
  backspace: "Backspace",
  delete: "Delete",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  cima: "ArrowUp",
  baixo: "ArrowDown",
  esquerda: "ArrowLeft",
  direita: "ArrowRight",
  "=": "Equal",
  "-": "Minus",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  ";": "Semicolon",
  "'": "Quote",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  "`": "Backquote",
};

function keyCode(key: string): string | null {
  const k = key.trim();
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  if (/^f([1-9]|1[0-2])$/i.test(k)) return k.toUpperCase();
  if (/^1(…|\.\.\.?)9$/.test(k)) return "digit1-9";
  if (/^setas$/i.test(k)) return "arrows";
  return NAMED[k.toLowerCase()] ?? null;
}

export function parseCombo(text: string): Combo | null {
  // "+" sozinho no fim é a tecla de mais, não separador: "Ctrl++" não é usado no modelo.
  const parts = text.split("+").map((p) => p.trim());
  const key = parts.pop();
  if (!key) return null;
  const combo: Combo = { ctrl: false, shift: false, alt: false, meta: false, code: "" };
  for (const mod of parts.map((p) => p.toLowerCase())) {
    if (mod === "mod") {
      if (isMac) combo.meta = true;
      else {
        combo.ctrl = true;
        combo.shift = true;
      }
    } else if (mod === "ctrl") combo.ctrl = true;
    else if (mod === "shift") combo.shift = true;
    else if (mod === "alt") combo.alt = true;
    else if (mod === "cmd" || mod === "meta") combo.meta = true;
    else return null;
  }
  const code = keyCode(key);
  if (!code) return null;
  combo.code = code;
  return combo;
}

export interface Match {
  action: string;
  /** Para "aba.ir_para": o número apertado (1…9). */
  index?: number;
  /** Para atalhos com "Setas": a seta apertada. */
  arrow?: Arrow;
}

export interface Binding {
  action: string;
  combo: Combo;
}

export function compile(shortcuts: Record<string, string[]>): Binding[] {
  const out: Binding[] = [];
  for (const [action, list] of Object.entries(shortcuts)) {
    for (const text of list) {
      const combo = parseCombo(text);
      if (combo) out.push({ action, combo });
    }
  }
  return out;
}

const ARROWS: Record<string, Arrow> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

export function matchCombo(combo: Combo, e: KeyboardEvent): number | Arrow | true | false {
  // No Windows, Ctrl+Alt vira AltGr em teclados como o ABNT2 (AltGr+W escreve "?"): conta como Ctrl+Alt.
  const altGr = e.getModifierState?.("AltGraph") ?? false;
  const ctrl = e.ctrlKey || altGr;
  const alt = e.altKey || altGr;
  if (combo.ctrl !== ctrl || combo.shift !== e.shiftKey || combo.alt !== alt || combo.meta !== e.metaKey) {
    return false;
  }
  if (combo.code === "digit1-9") {
    const m = /^Digit([1-9])$/.exec(e.code);
    return m ? Number(m[1]) : false;
  }
  if (combo.code === "arrows") return ARROWS[e.code] ?? false;
  return combo.code === e.code;
}

export function findAction(bindings: Binding[], e: KeyboardEvent): Match | null {
  for (const b of bindings) {
    const r = matchCombo(b.combo, e);
    if (r === true) return { action: b.action };
    if (typeof r === "number") return { action: b.action, index: r };
    if (typeof r === "string") return { action: b.action, arrow: r };
  }
  return null;
}

/** Texto curto para mostrar na interface ("Ctrl+W"). */
export function label(shortcuts: Record<string, string[]>, action: string): string {
  const first = shortcuts[action]?.[0];
  if (!first) return "";
  return first.replace(/^Mod\+/, isMac ? "⌘" : "Ctrl+Shift+");
}
