// SPDX-License-Identifier: GPL-3.0-or-later
// Troca de variáveis na interface, só para a prévia e para "Copiar como curl".
// O envio de verdade troca no núcleo, que é quem lê os segredos no cofre.
import { GLOBALS, type Environment, type HttpRequest, type KeyValue } from "../core/requests";

export interface VarScope {
  /** Valores conhecidos (sem segredos). */
  values: Map<string, string>;
  /** Nomes que são segredo (o valor só existe no cofre). */
  secrets: Set<string>;
}

const VAR = /\{\{\s*([^{}\s]+)\s*\}\}/g;

export function scopeFor(environments: Environment[], current: string | null): VarScope {
  const values = new Map<string, string>();
  const secrets = new Set<string>();
  for (const name of [GLOBALS, current]) {
    const env = environments.find((e) => e.name === name);
    if (!env) continue;
    for (const v of env.variables) {
      if (v.secret) {
        secrets.add(v.name);
        values.delete(v.name);
      } else if (v.value != null) {
        values.set(v.name, v.value);
        secrets.delete(v.name);
      }
    }
  }
  return { values, secrets };
}

const AUTO = new Set(["$uuid", "$timestamp", "$randomInt"]);

/** Nomes usados no texto que não têm valor em lugar nenhum. */
export function missingIn(texts: string[], scope: VarScope): string[] {
  const out = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(VAR)) {
      const name = m[1];
      if (AUTO.has(name) || name.startsWith("$env.")) continue;
      if (!scope.values.has(name) && !scope.secrets.has(name)) out.add(name);
    }
  }
  return [...out];
}

/** Troca o que é conhecido; segredos viram `••••` (`secretMark`) ou ficam como `{{nome}}`. */
export function fill(text: string, scope: VarScope, secretMark: string | null = "••••"): string {
  return text.replace(VAR, (whole, name: string) => {
    if (scope.secrets.has(name)) return secretMark ?? whole;
    return scope.values.get(name) ?? whole;
  });
}

/** Todos os textos da requisição em que pode haver variável. */
export function requestTexts(req: HttpRequest): string[] {
  const out = [req.url, ...req.headers.filter((h) => h.enabled).flatMap((h) => [h.name, h.value])];
  const b = req.body;
  if (b.kind === "json" || b.kind === "text") out.push(b.text);
  if (b.kind === "form" || b.kind === "multipart")
    out.push(...b.fields.filter((f) => f.enabled).flatMap((f) => [f.name, f.value]));
  const a = req.auth;
  if (a.kind === "bearer") out.push(a.token);
  if (a.kind === "basic") out.push(a.user, a.password);
  if (a.kind === "apiKey") out.push(a.name, a.value);
  return out;
}

/** Cópia da requisição com as variáveis conhecidas trocadas (segredos ficam como `{{nome}}`). */
export function fillRequest(req: HttpRequest, scope: VarScope): HttpRequest {
  const f = (t: string) => fill(t, scope, null);
  const kv = (list: KeyValue[]) => list.map((h) => ({ ...h, name: f(h.name), value: f(h.value) }));
  const b = req.body;
  const a = req.auth;
  return {
    method: req.method,
    url: f(req.url),
    headers: kv(req.headers),
    body:
      b.kind === "json" || b.kind === "text"
        ? { ...b, text: f(b.text) }
        : b.kind === "form" || b.kind === "multipart"
          ? { ...b, fields: kv(b.fields) }
          : b,
    auth:
      a.kind === "bearer"
        ? { ...a, token: f(a.token) }
        : a.kind === "basic"
          ? { ...a, user: f(a.user), password: f(a.password) }
          : a.kind === "apiKey"
            ? { ...a, name: f(a.name), value: f(a.value) }
            : a,
  };
}

/** Parâmetros da URL (aba Params). */
export function queryParams(url: string): KeyValue[] {
  const q = url.indexOf("?");
  if (q < 0) return [];
  const hash = url.indexOf("#", q);
  return url
    .slice(q + 1, hash < 0 ? undefined : hash)
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const [k, ...rest] = pair.split("=");
      const dec = (s: string) => {
        try {
          return decodeURIComponent(s.replace(/\+/g, " "));
        } catch {
          return s;
        }
      };
      return { name: dec(k), value: dec(rest.join("=")), enabled: true };
    });
}

export function withQuery(url: string, params: KeyValue[]): string {
  const q = url.indexOf("?");
  const base = q < 0 ? url : url.slice(0, q);
  const enc = (s: string) =>
    s
      .split(/(\{\{[^{}]*\}\})/)
      .map((p, i) => (i % 2 ? p : encodeURIComponent(p)))
      .join("");
  const query = params
    .filter((p) => p.enabled && p.name)
    .map((p) => `${enc(p.name)}=${enc(p.value)}`)
    .join("&");
  return query ? `${base}?${query}` : base;
}

/** Distância de edição (Levenshtein), para sugerir o nome certo de um host. */
export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** Hosts que aparecem em textos (`https://api.x.dev/...`). */
export function hostsIn(text: string): string[] {
  return [...text.matchAll(/https?:\/\/([^/:?#\s{}]+)/gi)].map((m) => m[1].toLowerCase());
}

/** O host parecido (até 2 letras de diferença) entre os candidatos, se houver um. */
export function closestHost(host: string, candidates: { host: string; source: string }[]): { host: string; source: string } | null {
  let best: { host: string; source: string; d: number } | null = null;
  for (const c of candidates) {
    if (c.host === host) continue;
    const d = editDistance(host, c.host);
    if (d <= 2 && (!best || d < best.d)) best = { ...c, d };
  }
  return best && { host: best.host, source: best.source };
}

/** Host do endereço (sem porta), ou "" quando não dá para ler. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}
