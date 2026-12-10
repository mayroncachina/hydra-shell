// SPDX-License-Identifier: GPL-3.0-or-later

export const bytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`;

export const when = (seconds: number) => new Date(seconds * 1000).toLocaleString("pt-BR");

export const errorText = (e: unknown): string => {
  if (typeof e === "string") return e;
  if (e && typeof e === "object") {
    const o = e as Record<string, unknown>;
    if (typeof o.message === "string") return o.message;
    if (typeof o.detalhe === "string") return o.detalhe;
    return JSON.stringify(e);
  }
  return String(e);
};

/** Variáveis `{{nome}}` de um snippet, sem repetir. */
export const variablesOf = (text: string) => [...new Set([...text.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((m) => m[1]))];

export const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (all, name) => values[name] ?? all);

/** Nome da aba com `{usuario}`, `{host}`, `{pasta}`, `{programa}`, `{so}`. */
export const tabTitle = (template: string, values: Record<string, string>) =>
  template.replace(/\{(usuario|host|pasta|programa|so)\}/g, (_, k) => values[k] ?? "");

/** Caminho (`itens.0.id`) → valor dentro de um JSON. */
export function atPath(value: unknown, path: string): unknown {
  return path
    .split(".")
    .filter(Boolean)
    .reduce<any>((v, k) => (v == null ? undefined : v[k]), value);
}

export const decodeBase64 = (data: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
