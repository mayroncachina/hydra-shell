// SPDX-License-Identifier: GPL-3.0-or-later
// Comparar duas respostas: linhas lado a lado e campos do JSON que mudaram.

export type DiffKind = "same" | "removed" | "added" | "changed";

/** Uma linha da comparação: `a` é a linha da esquerda, `b` a da direita (null quando falta). */
export interface DiffRow {
  kind: DiffKind;
  a: string | null;
  b: string | null;
}

/** Acima disso a comparação é linha a linha, sem procurar o melhor alinhamento. */
const MAX_LCS = 3000;

export function diffLines(left: string, right: string): DiffRow[] {
  const a = left.split("\n");
  const b = right.split("\n");
  if (a.length > MAX_LCS || b.length > MAX_LCS) {
    const rows: DiffRow[] = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i] ?? null;
      const y = b[i] ?? null;
      rows.push({ kind: x === y ? "same" : x === null ? "added" : y === null ? "removed" : "changed", a: x, b: y });
    }
    return rows;
  }
  // Maior subsequência comum, de trás para frente.
  const n = a.length;
  const m = b.length;
  const lcs = new Uint16Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * (m + 1) + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(lcs[(i + 1) * (m + 1) + j], lcs[i * (m + 1) + j + 1]);
    }
  }
  const raw: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      raw.push({ kind: "same", a: a[i++], b: b[j++] });
    } else if (lcs[(i + 1) * (m + 1) + j] >= lcs[i * (m + 1) + j + 1]) {
      raw.push({ kind: "removed", a: a[i++], b: null });
    } else {
      raw.push({ kind: "added", a: null, b: b[j++] });
    }
  }
  while (i < n) raw.push({ kind: "removed", a: a[i++], b: null });
  while (j < m) raw.push({ kind: "added", a: null, b: b[j++] });
  return pairUp(raw);
}

/** Junta blocos de "tirou" seguidos de "pôs" na mesma altura, como mudança. */
function pairUp(rows: DiffRow[]): DiffRow[] {
  const out: DiffRow[] = [];
  let k = 0;
  while (k < rows.length) {
    if (rows[k].kind !== "removed") {
      out.push(rows[k++]);
      continue;
    }
    const removed: string[] = [];
    while (k < rows.length && rows[k].kind === "removed") removed.push(rows[k++].a!);
    const added: string[] = [];
    while (k < rows.length && rows[k].kind === "added") added.push(rows[k++].b!);
    for (let x = 0; x < Math.max(removed.length, added.length); x++) {
      const a = removed[x] ?? null;
      const b = added[x] ?? null;
      out.push({ kind: a !== null && b !== null ? "changed" : a !== null ? "removed" : "added", a, b });
    }
  }
  return out;
}

/** Campos que costumam mudar a cada chamada e não interessam na comparação. */
export const VOLATILE =
  /^(id|_id|uuid|guid|request_?id|trace_?id|timestamp|ts|time|date|now|created(_?at)?|updated(_?at)?|modified(_?at)?|expires(_?at)?|exp|iat|nonce|etag)$/i;

/** Tira os campos voláteis de um JSON, em qualquer nível. */
export function withoutVolatile(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutVolatile);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (!VOLATILE.test(k)) out[k] = withoutVolatile(v);
    return out;
  }
  return value;
}

/** Caminhos das folhas do JSON (`itens[0].status`) e seus valores. */
function leaves(value: unknown, path = "", out = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(value)) {
    if (!value.length) out.set(path, "[]");
    value.forEach((v, i) => leaves(v, `${path}[${i}]`, out));
  } else if (value && typeof value === "object") {
    const entries = Object.entries(value);
    if (!entries.length) out.set(path, "{}");
    for (const [k, v] of entries) leaves(v, path ? `${path}.${k}` : k, out);
  } else {
    out.set(path, JSON.stringify(value));
  }
  return out;
}

/** Campos (caminhos) que mudaram, apareceram ou sumiram entre dois JSON. */
export function changedFields(a: unknown, b: unknown): string[] {
  const la = leaves(a);
  const lb = leaves(b);
  const out: string[] = [];
  for (const [k, v] of la) if (lb.get(k) !== v) out.push(k || "(raiz)");
  for (const k of lb.keys()) if (!la.has(k)) out.push(k || "(raiz)");
  return out;
}
