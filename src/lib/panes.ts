// SPDX-License-Identifier: GPL-3.0-or-later
// Árvore de painéis divididos.

export type Pane =
  | { type: "leaf"; session: string }
  | { type: "split"; dir: "row" | "column"; ratio: number; a: Pane; b: Pane };

export const leaf = (session: string): Pane => ({ type: "leaf", session });

export function sessionsOf(pane: Pane): string[] {
  return pane.type === "leaf" ? [pane.session] : [...sessionsOf(pane.a), ...sessionsOf(pane.b)];
}

/** Muda o tamanho de uma divisão específica (arraste com o mouse). */
export function withRatio(pane: Pane, node: Pane, ratio: number): Pane {
  if (pane.type === "leaf") return pane;
  if (pane === node) return { ...pane, ratio: Math.min(0.9, Math.max(0.1, ratio)) };
  const a = withRatio(pane.a, node, ratio);
  const b = withRatio(pane.b, node, ratio);
  return a === pane.a && b === pane.b ? pane : { ...pane, a, b };
}

export function mapPane(pane: Pane, f: (session: string) => string): Pane {
  return pane.type === "leaf" ? leaf(f(pane.session)) : { ...pane, a: mapPane(pane.a, f), b: mapPane(pane.b, f) };
}

export function split(pane: Pane, target: string, dir: "row" | "column", added: string): Pane {
  if (pane.type === "leaf") {
    return pane.session === target ? { type: "split", dir, ratio: 0.5, a: pane, b: leaf(added) } : pane;
  }
  return { ...pane, a: split(pane.a, target, dir, added), b: split(pane.b, target, dir, added) };
}

/** `null` quando não sobra nada. */
export function remove(pane: Pane, session: string): Pane | null {
  if (pane.type === "leaf") return pane.session === session ? null : pane;
  const a = remove(pane.a, session);
  const b = remove(pane.b, session);
  if (!a) return b;
  if (!b) return a;
  return { ...pane, a, b };
}

export function swap(pane: Pane, from: string, to: string): Pane {
  if (pane.type === "leaf") return pane.session === from ? leaf(to) : pane;
  return { ...pane, a: swap(pane.a, from, to), b: swap(pane.b, from, to) };
}

/** Ajusta a divisão mais próxima do painel, na direção pedida. */
export function resize(pane: Pane, session: string, dir: "row" | "column", delta: number): Pane {
  if (pane.type === "leaf") return pane;
  const inA = sessionsOf(pane.a).includes(session);
  if (!inA && !sessionsOf(pane.b).includes(session)) return pane;
  const child = inA ? pane.a : pane.b;
  const updated = resize(child, session, dir, delta);
  if (updated !== child) return inA ? { ...pane, a: updated } : { ...pane, b: updated };
  if (pane.dir !== dir) return pane;
  return { ...pane, ratio: Math.min(0.9, Math.max(0.1, pane.ratio + delta)) };
}
