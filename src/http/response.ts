// SPDX-License-Identifier: GPL-3.0-or-later
// Leitura da resposta: tipo do corpo, cookies, filtro por caminho e tabela para a prévia.
import type { HttpResponse } from "../core/requests";

export function headerOf(res: HttpResponse, name: string): string {
  return res.headers.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? "";
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/** O corpo como JSON, quando é JSON. */
export function parseJson(res: HttpResponse): { ok: true; value: unknown } | { ok: false } {
  const type = headerOf(res, "content-type").toLowerCase();
  if (!type.includes("json") && !/^\s*[[{]/.test(res.body)) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(res.body) };
  } catch {
    return { ok: false };
  }
}

export type PreviewKind = "imagem" | "html" | "tabela" | null;

export function previewKind(res: HttpResponse, json: unknown | undefined): PreviewKind {
  if (res.image) return "imagem";
  if (headerOf(res, "content-type").toLowerCase().includes("text/html")) return "html";
  if (json !== undefined && tableOf(json)) return "tabela";
  return null;
}

// ── Cookies ─────────────────────────────────────────────────────────────────

export interface Cookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: string;
}

/** Cookies que o servidor mandou guardar (`Set-Cookie`). */
export function cookiesOf(res: HttpResponse): Cookie[] {
  return res.headers
    .filter(([k]) => k.toLowerCase() === "set-cookie")
    .map(([, v]) => parseSetCookie(v))
    .filter((c): c is Cookie => c !== null);
}

export function parseSetCookie(line: string): Cookie | null {
  const [first, ...attrs] = line.split(";");
  const eq = first.indexOf("=");
  if (eq <= 0) return null;
  const cookie: Cookie = {
    name: first.slice(0, eq).trim(),
    value: first.slice(eq + 1).trim(),
    httpOnly: false,
    secure: false,
  };
  for (const attr of attrs) {
    const i = attr.indexOf("=");
    const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
    const val = i < 0 ? "" : attr.slice(i + 1).trim();
    if (key === "domain") cookie.domain = val;
    else if (key === "path") cookie.path = val;
    else if (key === "expires") cookie.expires = cookie.expires ?? val;
    else if (key === "max-age") cookie.expires = `em ${val} s`;
    else if (key === "httponly") cookie.httpOnly = true;
    else if (key === "secure") cookie.secure = true;
    else if (key === "samesite") cookie.sameSite = val;
  }
  return cookie;
}

// ── Filtro por caminho ──────────────────────────────────────────────────────

type Step = { key: string } | { index: number } | { all: true };

/**
 * Caminho no estilo `itens[0].cliente`, `itens[*].id` ou `$.total`.
 * Devolve null quando o caminho não é válido.
 */
export function parsePath(path: string): Step[] | null {
  let rest = path.trim().replace(/^\$\.?/, "");
  const steps: Step[] = [];
  while (rest) {
    let m: RegExpExecArray | null;
    if ((m = /^\.?([^.[\]]+)/.exec(rest))) steps.push({ key: m[1] });
    else if ((m = /^\[(\d+)\]/.exec(rest))) steps.push({ index: Number(m[1]) });
    else if ((m = /^\[\*\]/.exec(rest))) steps.push({ all: true });
    else if ((m = /^\["([^"]*)"\]/.exec(rest))) steps.push({ key: m[1] });
    else return null;
    rest = rest.slice(m[0].length);
  }
  return steps;
}

/** Aplica o caminho; com `[*]` o resultado vira uma lista. `undefined` quando não acha nada. */
export function filterPath(value: unknown, path: string): unknown {
  const steps = parsePath(path);
  if (!steps) return undefined;
  let current: unknown[] = [value];
  let many = false;
  for (const step of steps) {
    const next: unknown[] = [];
    for (const v of current) {
      if ("all" in step) {
        many = true;
        if (Array.isArray(v)) next.push(...v);
        else if (v && typeof v === "object") next.push(...Object.values(v));
      } else if ("index" in step) {
        if (Array.isArray(v) && step.index < v.length) next.push(v[step.index]);
      } else if (v && typeof v === "object" && step.key in (v as Record<string, unknown>)) {
        next.push((v as Record<string, unknown>)[step.key]);
      }
    }
    current = next;
  }
  if (many) return current;
  return current.length ? current[0] : undefined;
}

// ── Tabela ──────────────────────────────────────────────────────────────────

export interface Table {
  columns: string[];
  rows: unknown[][];
}

/** Uma lista de objetos (no topo ou na primeira lista dentro dele) vira tabela. */
export function tableOf(value: unknown): Table | null {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? Object.values(value).find((v) => Array.isArray(v) && v.length > 0)
      : undefined;
  if (!Array.isArray(list) || !list.length) return null;
  if (!list.every((r) => r && typeof r === "object" && !Array.isArray(r))) return null;
  const columns: string[] = [];
  for (const row of list.slice(0, 500)) {
    for (const k of Object.keys(row as object)) if (!columns.includes(k)) columns.push(k);
  }
  if (!columns.length) return null;
  const rows = list.slice(0, 500).map((r) => columns.map((c) => (r as Record<string, unknown>)[c]));
  return { columns, rows };
}

export function cellText(v: unknown): string {
  if (v === undefined) return "";
  if (v === null) return "null";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Nome sugerido para salvar o corpo. */
export function fileNameFor(res: HttpResponse): string {
  const disposition = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(headerOf(res, "content-disposition"))?.[1];
  if (disposition) return decodeURIComponent(disposition);
  const last = res.url.split("?")[0].split("/").filter(Boolean).pop() ?? "resposta";
  if (/\.[a-z0-9]{1,5}$/i.test(last)) return last;
  const type = headerOf(res, "content-type").toLowerCase();
  const ext = type.includes("json")
    ? "json"
    : type.includes("html")
      ? "html"
      : type.includes("xml")
        ? "xml"
        : (/image\/(png|jpeg|gif|webp|svg)/.exec(type)?.[1]?.replace("jpeg", "jpg") ?? "txt");
  return `${last.replace(/[^\w.-]/g, "_") || "resposta"}.${ext}`;
}

/** Uma linha do JSON formatado, com o caminho do valor quando dá para guardá-lo. */
export interface JsonLine {
  indent: number;
  key: string | null;
  /** Texto do valor (ou `{`, `[`, `}`, `]`). */
  text: string;
  kind: "str" | "num" | "lit" | "punct";
  /** Caminho do valor (`usuario.id`, `itens[0]`); null nas linhas de fechamento. */
  path: string | null;
  comma: boolean;
  /** O valor, nas linhas de valor simples. */
  value?: unknown;
}

const PLAIN_KEY = /^[A-Za-z_$][\w$-]*$/;

/** Junta uma chave ou posição ao caminho, no formato que o núcleo entende. */
export function joinPath(base: string, step: string | number): string {
  if (typeof step === "number") return `${base}[${step}]`;
  if (PLAIN_KEY.test(step)) return base ? `${base}.${step}` : step;
  return `${base}[${JSON.stringify(step)}]`;
}

/** O JSON formatado em linhas, como `JSON.stringify(v, null, 2)`, com o caminho de cada valor. */
export function jsonLines(value: unknown, limit = 5000): JsonLine[] | null {
  const out: JsonLine[] = [];
  const walk = (v: unknown, indent: number, key: string | null, path: string, comma: boolean): boolean => {
    if (out.length > limit) return false;
    if (v !== null && typeof v === "object") {
      const isArray = Array.isArray(v);
      const entries: [string | number, unknown][] = isArray
        ? (v as unknown[]).map((x, i) => [i, x])
        : Object.entries(v as Record<string, unknown>);
      const [open, close] = isArray ? ["[", "]"] : ["{", "}"];
      if (!entries.length) {
        out.push({ indent, key, text: open + close, kind: "punct", path, comma });
        return true;
      }
      out.push({ indent, key, text: open, kind: "punct", path, comma: false });
      for (let i = 0; i < entries.length; i++) {
        const [k, x] = entries[i];
        if (!walk(x, indent + 1, isArray ? null : String(k), joinPath(path, k), i < entries.length - 1)) return false;
      }
      out.push({ indent, key: null, text: close, kind: "punct", path: null, comma });
      return true;
    }
    const kind = typeof v === "string" ? "str" : typeof v === "number" ? "num" : "lit";
    out.push({ indent, key, text: JSON.stringify(v) ?? "null", kind, path, comma, value: v });
    return true;
  };
  return walk(value, 0, null, "", false) ? out : null;
}

/** Valor no caminho como texto: texto sem aspas, o resto em JSON (igual ao núcleo). */
export function captureText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Nome de variável sugerido pelo caminho: a última chave (`usuario.id` → `id`). */
export function suggestName(path: string): string {
  const keys = path.match(/[A-Za-z_$][\w$-]*|"(?:[^"\\]|\\.)*"/g) ?? [];
  const last = keys.length ? keys[keys.length - 1].replace(/^"|"$/g, "") : "valor";
  return last.replace(/[^\w.$-]+/g, "_") || "valor";
}
