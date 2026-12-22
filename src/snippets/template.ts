// SPDX-License-Identifier: GPL-3.0-or-later
// Variáveis de snippet: `{nome}` ou `{nome=padrão}` no meio do comando.
//
// Chaves comuns em shell continuam como estão: `${HOME}`, `{{.Names}}` (Go templates),
// `{print $1}` (awk) e `{a,b}` não são variáveis.

export interface SnippetVar {
  name: string;
  /** Valor sugerido (`{linhas=200}`); vazio quando não há. */
  fallback: string;
}

export type Part = { text: string } | { variable: string; fallback: string };

const VAR = /\{([A-Za-zÀ-ÿ_][\wÀ-ÿ-]*)(?:=([^{}\n]*))?\}/g;

/** Uma variável só conta quando não está grudada em `$` nem em outra chave. */
function isVariable(text: string, start: number, end: number): boolean {
  const before = text[start - 1];
  const after = text[end];
  return before !== "$" && before !== "{" && after !== "}";
}

/** O comando em pedaços: texto puro e variáveis, na ordem. */
export function splitTemplate(command: string): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const m of command.matchAll(VAR)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (!isVariable(command, start, end)) continue;
    if (start > last) parts.push({ text: command.slice(last, start) });
    parts.push({ variable: m[1], fallback: m[2] ?? "" });
    last = end;
  }
  if (last < command.length) parts.push({ text: command.slice(last) });
  return parts;
}

/** As variáveis, sem repetir; o primeiro padrão que aparecer vale. */
export function templateVars(command: string): SnippetVar[] {
  const seen = new Map<string, SnippetVar>();
  for (const p of splitTemplate(command)) {
    if (!("variable" in p)) continue;
    const old = seen.get(p.variable);
    if (!old) seen.set(p.variable, { name: p.variable, fallback: p.fallback });
    else if (!old.fallback && p.fallback) old.fallback = p.fallback;
  }
  return [...seen.values()];
}

/** O comando pronto: cada variável vira o valor dado, ou o padrão. */
export function fillTemplate(command: string, values: Record<string, string>): string {
  const vars = new Map(templateVars(command).map((v) => [v.name, v.fallback]));
  return splitTemplate(command)
    .map((p) => ("variable" in p ? (values[p.variable] ?? "") || vars.get(p.variable) || "" : p.text))
    .join("");
}

/** Variáveis ainda sem valor (nem dado, nem padrão). */
export function missingVars(command: string, values: Record<string, string>): string[] {
  return templateVars(command)
    .filter((v) => !(values[v.name] ?? "").trim() && !v.fallback)
    .map((v) => v.name);
}

/** `{{base}}` das Requisições vira `{base}`: o mesmo nome, preenchido na hora de rodar. */
export function fromRequestVars(text: string): string {
  return text.replace(/\{\{\s*([A-Za-zÀ-ÿ_][\wÀ-ÿ.-]*)\s*\}\}/g, (_, name: string) => `{${name.replace(/\./g, "_")}}`);
}
