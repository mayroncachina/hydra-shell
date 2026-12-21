// SPDX-License-Identifier: GPL-3.0-or-later
// Painéis divididos de uma aba: uma árvore binária em que cada folha é uma sessão.

/** "row" = um ao lado do outro; "col" = um embaixo do outro. */
export type Dir = "row" | "col";
export type Arrow = "left" | "right" | "up" | "down";

export type LayoutNode = { pane: string } | { dir: Dir; ratio: number; a: LayoutNode; b: LayoutNode };

/** Posição em frações da área da aba (0 a 1). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Divisória entre dois painéis: `path` leva até o nó da divisão. */
export interface Bar {
  path: string;
  dir: Dir;
  rect: Rect;
  /** Área do nó dividido, para converter o arrasto em proporção. */
  area: Rect;
}

const MIN = 0.1;
const STEP = 0.05;

export function isLeaf(node: LayoutNode): node is { pane: string } {
  return "pane" in node;
}

export function leaves(node: LayoutNode): string[] {
  return isLeaf(node) ? [node.pane] : [...leaves(node.a), ...leaves(node.b)];
}

/** Troca a folha `target` por uma divisão com o painel novo depois dela. */
export function split(node: LayoutNode, target: string, pane: string, dir: Dir): LayoutNode {
  if (isLeaf(node)) return node.pane === target ? { dir, ratio: 0.5, a: node, b: { pane } } : node;
  return { ...node, a: split(node.a, target, pane, dir), b: split(node.b, target, pane, dir) };
}

/** Tira o painel; a divisão que sobra com um lado só vira esse lado. */
export function remove(node: LayoutNode, target: string): LayoutNode | null {
  if (isLeaf(node)) return node.pane === target ? null : node;
  const a = remove(node.a, target);
  const b = remove(node.b, target);
  if (!a) return b;
  if (!b) return a;
  return { ...node, a, b };
}

function clamp(ratio: number) {
  return Math.min(1 - MIN, Math.max(MIN, ratio));
}

export function setRatio(node: LayoutNode, path: string, ratio: number): LayoutNode {
  if (isLeaf(node)) return node;
  if (path === "") return { ...node, ratio: clamp(ratio) };
  const side = path[0] as "a" | "b";
  return { ...node, [side]: setRatio(node[side], path.slice(1), ratio) };
}

/** Caminho até a folha (ex.: "ab"), ou null. */
function pathTo(node: LayoutNode, target: string, path = ""): string | null {
  if (isLeaf(node)) return node.pane === target ? path : null;
  return pathTo(node.a, target, path + "a") ?? pathTo(node.b, target, path + "b");
}

function at(node: LayoutNode, path: string): LayoutNode {
  let n = node;
  for (const side of path) if (!isLeaf(n)) n = n[side as "a" | "b"];
  return n;
}

/** Move a divisória mais próxima do painel na direção da seta. */
export function resize(node: LayoutNode, target: string, arrow: Arrow): LayoutNode {
  const path = pathTo(node, target);
  if (path === null) return node;
  const dir: Dir = arrow === "left" || arrow === "right" ? "row" : "col";
  for (let i = path.length - 1; i >= 0; i--) {
    const parent = at(node, path.slice(0, i));
    if (!isLeaf(parent) && parent.dir === dir) {
      const delta = arrow === "right" || arrow === "down" ? STEP : -STEP;
      return setRatio(node, path.slice(0, i), parent.ratio + delta);
    }
  }
  return node;
}

/** Posição de cada painel e de cada divisória. */
export function compute(node: LayoutNode): { panes: Map<string, Rect>; bars: Bar[] } {
  const panes = new Map<string, Rect>();
  const bars: Bar[] = [];
  const walk = (n: LayoutNode, r: Rect, path: string) => {
    if (isLeaf(n)) {
      panes.set(n.pane, r);
      return;
    }
    if (n.dir === "row") {
      const w = r.w * n.ratio;
      walk(n.a, { ...r, w }, path + "a");
      walk(n.b, { ...r, x: r.x + w, w: r.w - w }, path + "b");
      bars.push({ path, dir: n.dir, rect: { x: r.x + w, y: r.y, w: 0, h: r.h }, area: r });
    } else {
      const h = r.h * n.ratio;
      walk(n.a, { ...r, h }, path + "a");
      walk(n.b, { ...r, y: r.y + h, h: r.h - h }, path + "b");
      bars.push({ path, dir: n.dir, rect: { x: r.x, y: r.y + h, w: r.w, h: 0 }, area: r });
    }
  };
  walk(node, { x: 0, y: 0, w: 1, h: 1 }, "");
  return { panes, bars };
}

/** Painel vizinho na direção da seta: o que encosta nessa borda e fica mais perto do centro. */
export function neighbor(node: LayoutNode, from: string, arrow: Arrow): string | null {
  const { panes } = compute(node);
  const r = panes.get(from);
  if (!r) return null;
  const eps = 1e-6;
  let best: string | null = null;
  let bestScore = Infinity;
  for (const [key, o] of panes) {
    if (key === from) continue;
    let touches = false;
    let overlap = 0;
    if (arrow === "left" || arrow === "right") {
      touches = arrow === "left" ? Math.abs(o.x + o.w - r.x) < eps : Math.abs(r.x + r.w - o.x) < eps;
      overlap = Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y);
    } else {
      touches = arrow === "up" ? Math.abs(o.y + o.h - r.y) < eps : Math.abs(r.y + r.h - o.y) < eps;
      overlap = Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x);
    }
    if (!touches || overlap <= eps) continue;
    const vertical = arrow === "left" || arrow === "right";
    const score = vertical
      ? Math.abs(o.y + o.h / 2 - (r.y + r.h / 2))
      : Math.abs(o.x + o.w / 2 - (r.x + r.w / 2));
    if (score < bestScore) {
      bestScore = score;
      best = key;
    }
  }
  return best;
}

/** Confere uma árvore lida do disco. */
export function validNode(value: unknown): value is LayoutNode {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (typeof v.pane === "string") return true;
  return (
    (v.dir === "row" || v.dir === "col") &&
    typeof v.ratio === "number" &&
    validNode(v.a) &&
    validNode(v.b)
  );
}

/** Troca os nomes das folhas (ao restaurar, as sessões ganham chaves novas). */
export function rename(node: LayoutNode, names: Map<string, string>): LayoutNode {
  if (isLeaf(node)) return { pane: names.get(node.pane) ?? node.pane };
  return { ...node, a: rename(node.a, names), b: rename(node.b, names) };
}
