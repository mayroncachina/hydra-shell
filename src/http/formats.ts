// SPDX-License-Identifier: GPL-3.0-or-later
// Formatos das Requisições: o `.http` (como as coleções ficam no disco), `curl` colado,
// coleção do Postman v2.1 e exportação do Insomnia (v4). Também gera `curl` e PowerShell.
import type { Auth, Body, HttpRequest, KeyValue, Variable } from "../core/requests";

export interface RequestItem extends HttpRequest {
  id: string;
  name: string;
  /** Pasta dentro da coleção ("" = raiz). Subpastas com " / ". */
  folder: string;
}

export interface ParsedCollection {
  name: string;
  items: RequestItem[];
}

/** Resultado de uma importação: a coleção e as variáveis achadas (segredos já separados). */
export interface Imported {
  collection: ParsedCollection;
  variables: Variable[];
  /** Avisos para mostrar (ex.: scripts de teste ignorados). */
  notes: string[];
}

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

let counter = 0;
export function newId(): string {
  counter += 1;
  return `r${Date.now().toString(36)}${counter}`;
}

export function emptyRequest(name = "Nova requisição", folder = ""): RequestItem {
  return {
    id: newId(),
    name,
    folder,
    method: "GET",
    url: "",
    headers: [],
    body: { kind: "none" },
    auth: { kind: "none" },
  };
}

const kv = (name: string, value: string, enabled = true): KeyValue => ({ name, value, enabled });

function contentType(headers: KeyValue[]): string {
  return headers.find((h) => h.enabled && h.name.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
}

function decodeForm(text: string): KeyValue[] {
  return text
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
      return kv(dec(k), dec(rest.join("=")));
    });
}

function encodeForm(fields: KeyValue[]): string {
  const enc = (s: string) =>
    // As variáveis ficam legíveis no arquivo.
    s.split(/(\{\{[^{}]*\}\})/).map((part, i) => (i % 2 ? part : encodeURIComponent(part))).join("");
  return fields
    .filter((f) => f.enabled)
    .map((f) => `${enc(f.name)}=${enc(f.value)}`)
    .join("&");
}

/** Fronteira fixa no arquivo .http (no envio o núcleo usa uma aleatória). */
const BOUNDARY = "HydraShell";

/** Partes de um multipart no formato do REST Client: `< caminho` é arquivo. */
function decodeMultipart(text: string, boundary: string): KeyValue[] {
  const fields: KeyValue[] = [];
  for (const chunk of text.split(`--${boundary}`)) {
    const part = chunk.replace(/^\r?\n/, "");
    if (!part.trim() || part.startsWith("--")) continue;
    const [head, ...rest] = part.split(/\r?\n\r?\n/);
    const name = /name="([^"]*)"/.exec(head)?.[1];
    if (name === undefined) continue;
    const value = rest.join("\n\n").replace(/\r?\n$/, "");
    const file = /^<\s+(.+)$/.exec(value.trim());
    fields.push(file ? { name, value: file[1].trim(), enabled: true, file: true } : kv(name, value));
  }
  return fields;
}

function encodeMultipart(fields: KeyValue[]): string {
  const lines: string[] = [];
  for (const f of fields.filter((x) => x.enabled && x.name)) {
    lines.push(`--${BOUNDARY}`);
    if (f.file) {
      const base = f.value.split(/[\\/]/).pop() || "arquivo";
      lines.push(`Content-Disposition: form-data; name="${f.name}"; filename="${base}"`, "", `< ${f.value}`);
    } else lines.push(`Content-Disposition: form-data; name="${f.name}"`, "", f.value);
  }
  lines.push(`--${BOUNDARY}--`);
  return lines.join("\n");
}

/** Corpo a partir do texto e do Content-Type. */
function bodyFrom(text: string, headers: KeyValue[]): Body {
  if (!text.trim()) return { kind: "none" };
  const type = contentType(headers);
  if (type.includes("multipart/form-data")) {
    const raw = headers.find((h) => h.enabled && h.name.toLowerCase() === "content-type")?.value ?? "";
    const boundary = /boundary="?([^";]+)"?/i.exec(raw)?.[1] ?? BOUNDARY;
    return { kind: "multipart", fields: decodeMultipart(text, boundary) };
  }
  if (type.includes("x-www-form-urlencoded")) return { kind: "form", fields: decodeForm(text.trim()) };
  if (type.includes("json") || /^\s*[[{]/.test(text)) return { kind: "json", text };
  return { kind: "text", text };
}

function bodyText(body: Body): string {
  switch (body.kind) {
    case "none":
      return "";
    case "form":
      return encodeForm(body.fields);
    case "multipart":
      return encodeMultipart(body.fields);
    default:
      return body.text;
  }
}

/** Content-Type que o corpo pede (o núcleo põe sozinho se faltar). */
export function bodyContentType(body: Body): string | null {
  switch (body.kind) {
    case "json":
      return "application/json";
    case "form":
      return "application/x-www-form-urlencoded";
    case "multipart":
      return `multipart/form-data; boundary=${BOUNDARY}`;
    case "text":
      return "text/plain; charset=utf-8";
    default:
      return null;
  }
}

/** `Authorization: Bearer x` e `Basic user:senha` viram a aba Auth; o resto fica como header. */
function takeAuth(headers: KeyValue[]): { headers: KeyValue[]; auth: Auth } {
  const i = headers.findIndex((h) => h.enabled && h.name.toLowerCase() === "authorization");
  if (i < 0) return { headers, auth: { kind: "none" } };
  const value = headers[i].value.trim();
  const rest = headers.filter((_, j) => j !== i);
  const bearer = /^Bearer\s+(.+)$/i.exec(value);
  if (bearer) return { headers: rest, auth: { kind: "bearer", token: bearer[1] } };
  const basic = /^Basic\s+([^:\s]+):(.*)$/i.exec(value);
  if (basic) return { headers: rest, auth: { kind: "basic", user: basic[1], password: basic[2] } };
  return { headers, auth: { kind: "none" } };
}

function authHeader(auth: Auth): KeyValue | null {
  switch (auth.kind) {
    case "bearer":
      return kv("Authorization", `Bearer ${auth.token}`);
    case "basic":
      return kv("Authorization", `Basic ${auth.user}:${auth.password}`);
    case "apiKey":
      return auth.inQuery ? null : kv(auth.name, auth.value);
    default:
      return null;
  }
}

// ── .http ──────────────────────────────────────────────────────────────────

const REQUEST_LINE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(\S.*?)(?:\s+HTTP\/[\d.]+)?$/i;

/**
 * Lê um `.http` (formato do REST Client / JetBrains). Requisições separadas por `###`;
 * `# @nome`, `# @pasta` e `# @apikey-na-url` são nossos; `# @off Header: valor` é um header desligado.
 */
export function parseHttpFile(name: string, text: string): ParsedCollection {
  const items: RequestItem[] = [];
  const blocks = text.replace(/\r\n/g, "\n").split(/^###.*$/m);
  for (const block of blocks) {
    const lines = block.split("\n");
    let title = "";
    let folder = "";
    let apiKeyInQuery = "";
    let i = 0;
    let requestLine: RegExpExecArray | null = null;
    const headers: KeyValue[] = [];
    for (; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const meta = /^(?:#|\/\/)\s*@(\S+)\s*(.*)$/.exec(line);
      if (meta) {
        const [, key, value] = meta;
        if (key === "nome" || key === "name") title = value.trim();
        else if (key === "pasta") folder = value.trim();
        else if (key === "apikey-na-url") apiKeyInQuery = value.trim();
        else if (key === "off") {
          const h = /^([^:]+):\s?(.*)$/.exec(value);
          if (h) headers.push(kv(h[1].trim(), h[2], false));
        }
        continue;
      }
      if (line.startsWith("#") || line.startsWith("//")) continue;
      requestLine = REQUEST_LINE.exec(line);
      if (!requestLine && /^https?:\/\//i.test(line)) requestLine = ["", "GET", line] as unknown as RegExpExecArray;
      i++;
      break;
    }
    if (!requestLine) continue;
    let url = requestLine[2].trim();
    // Continuação da URL em linhas com `?` ou `&` na frente.
    while (i < lines.length && /^\s+[?&]/.test(lines[i])) url += lines[i++].trim();
    for (; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        break;
      }
      if (/^\s*(#|\/\/)/.test(line)) {
        const off = /^\s*#\s*@off\s+([^:]+):\s?(.*)$/.exec(line);
        if (off) headers.push(kv(off[1].trim(), off[2], false));
        continue;
      }
      const h = /^([^:]+):\s?(.*)$/.exec(line);
      if (h) headers.push(kv(h[1].trim(), h[2]));
    }
    const bodyLines = lines.slice(i);
    while (bodyLines.length && !bodyLines[bodyLines.length - 1].trim()) bodyLines.pop();
    let { headers: rest, auth } = takeAuth(headers);
    if (apiKeyInQuery) {
      const [key, value] = apiKeyInQuery.split("=");
      if (key) auth = { kind: "apiKey", name: key, value: value ?? "", inQuery: true };
    }
    const method = requestLine[1].toUpperCase();
    const body = bodyFrom(bodyLines.join("\n"), rest);
    items.push({
      id: newId(),
      name: title || `${method} ${url.replace(/^https?:\/\//, "").slice(0, 40)}`,
      folder,
      method,
      url,
      // No multipart o Content-Type (com a fronteira) é automático.
      headers: body.kind === "multipart" ? rest.filter((h) => h.name.toLowerCase() !== "content-type") : rest,
      body,
      auth,
    });
  }
  return { name, items };
}

export function serializeHttpFile(collection: ParsedCollection): string {
  const parts = collection.items.map((item) => {
    const lines = [`# @nome ${item.name}`];
    if (item.folder) lines.push(`# @pasta ${item.folder}`);
    if (item.auth.kind === "apiKey" && item.auth.inQuery) lines.push(`# @apikey-na-url ${item.auth.name}=${item.auth.value}`);
    lines.push(`${item.method} ${item.url}`);
    const auth = authHeader(item.auth);
    const headers = auth ? [...item.headers.filter((h) => h.name.toLowerCase() !== auth.name.toLowerCase()), auth] : item.headers;
    const type = bodyContentType(item.body);
    if (type && !headers.some((h) => h.enabled && h.name.toLowerCase() === "content-type")) lines.push(`Content-Type: ${type}`);
    for (const h of headers) lines.push(h.enabled ? `${h.name}: ${h.value}` : `# @off ${h.name}: ${h.value}`);
    const body = bodyText(item.body);
    if (body) lines.push("", body);
    return lines.join("\n");
  });
  return parts.join("\n\n###\n\n") + "\n";
}

// ── curl ───────────────────────────────────────────────────────────────────

/** Separa como um shell faria (aspas simples, duplas, `\` e `^` de fim de linha). */
export function shellWords(text: string): string[] {
  const src = text.replace(/[\\^`]\r?\n/g, " ");
  const words: string[] = [];
  let cur = "";
  let has = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "'") {
      const end = src.indexOf("'", i + 1);
      cur += src.slice(i + 1, end < 0 ? src.length : end);
      i = end < 0 ? src.length : end;
      has = true;
    } else if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\" && i + 1 < src.length && '"\\$`'.includes(src[i + 1])) i++;
        cur += src[i++];
      }
      has = true;
    } else if (c === "\\" && i + 1 < src.length) {
      cur += src[++i];
      has = true;
    } else if (/\s/.test(c)) {
      if (has) words.push(cur);
      cur = "";
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has) words.push(cur);
  return words;
}

export function parseCurl(text: string): RequestItem | null {
  const words = shellWords(text.trim());
  const start = words.findIndex((w) => /^curl(\.exe)?$/i.test(w));
  if (start < 0) return null;
  let method = "";
  let url = "";
  const headers: KeyValue[] = [];
  const data: string[] = [];
  let user = "";
  let json = false;
  let get = false;
  for (let i = start + 1; i < words.length; i++) {
    const w = words[i];
    const next = () => words[++i] ?? "";
    const long = /^(--[a-z-]+)=(.*)$/.exec(w);
    const flag = long ? long[1] : w;
    const value = long ? () => long[2] : next;
    switch (flag) {
      case "-X":
      case "--request":
        method = value().toUpperCase();
        break;
      case "-H":
      case "--header": {
        const h = /^([^:]+):\s?(.*)$/.exec(value());
        if (h) headers.push(kv(h[1].trim(), h[2]));
        break;
      }
      case "-d":
      case "--data":
      case "--data-raw":
      case "--data-binary":
      case "--data-ascii":
      case "--data-urlencode":
        data.push(value());
        break;
      case "--json":
        data.push(value());
        json = true;
        break;
      case "-u":
      case "--user":
        user = value();
        break;
      case "--url":
        url = value();
        break;
      case "-I":
      case "--head":
        method = "HEAD";
        break;
      case "-G":
      case "--get":
        get = true;
        break;
      case "-A":
      case "--user-agent":
        headers.push(kv("User-Agent", value()));
        break;
      case "-b":
      case "--cookie":
        headers.push(kv("Cookie", value()));
        break;
      case "-e":
      case "--referer":
        headers.push(kv("Referer", value()));
        break;
      case "-o":
      case "--output":
      case "-m":
      case "--max-time":
      case "--connect-timeout":
      case "-w":
      case "--write-out":
      case "--retry":
        if (!long) next();
        break;
      default:
        if (!w.startsWith("-") && !url) url = w;
    }
  }
  if (!url) return null;
  let body = data.join("&");
  if (get && body) {
    url += (url.includes("?") ? "&" : "?") + body;
    body = "";
  }
  if (json && !headers.some((h) => h.name.toLowerCase() === "content-type")) {
    headers.push(kv("Content-Type", "application/json"));
  }
  if (!method) method = body ? "POST" : "GET";
  let { headers: rest, auth } = takeAuth(headers);
  if (user) {
    const [u, ...p] = user.split(":");
    auth = { kind: "basic", user: u, password: p.join(":") };
  }
  // `-d` sem Content-Type: o curl manda como formulário.
  if (body && !contentType(rest) && !/^\s*[[{]/.test(body)) {
    rest = [...rest, kv("Content-Type", "application/x-www-form-urlencoded")];
  }
  return {
    id: newId(),
    name: `${method} ${url.replace(/^https?:\/\//, "").split("?")[0].slice(0, 40)}`,
    folder: "",
    method,
    url,
    headers: rest.filter((h) => !(h.name.toLowerCase() === "content-type" && body === "")),
    body: bodyFrom(body, rest),
    auth,
  };
}

function quoteSh(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

function quotePs(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** Headers como vão no envio (auth incluída, Content-Type automático). */
export function finalHeaders(req: HttpRequest): KeyValue[] {
  const headers = req.headers.filter((h) => h.enabled && h.name.trim());
  const auth = authHeader(req.auth);
  if (auth && req.auth.kind === "basic") {
    // Mostra como o `-u` do curl, e não com a senha codificada.
  } else if (auth && !headers.some((h) => h.name.toLowerCase() === auth.name.toLowerCase())) {
    headers.push(auth);
  }
  // Multipart: cada ferramenta monta a fronteira dela; o Content-Type fica por conta dela.
  if (req.body.kind === "multipart") return headers.filter((h) => h.name.toLowerCase() !== "content-type");
  const type = bodyContentType(req.body);
  if (type && !headers.some((h) => h.name.toLowerCase() === "content-type")) headers.push(kv("Content-Type", type));
  return headers;
}

/** Campos ligados de um multipart. */
function multipartFields(req: HttpRequest): KeyValue[] {
  return req.body.kind === "multipart" ? req.body.fields.filter((f) => f.enabled && f.name) : [];
}

const baseName = (path: string) => path.split(/[\\/]/).pop() || "arquivo";

export function finalUrl(req: HttpRequest): string {
  if (req.auth.kind === "apiKey" && req.auth.inQuery) {
    const sep = req.url.includes("?") ? "&" : "?";
    return `${req.url}${sep}${encodeURIComponent(req.auth.name)}=${req.auth.value}`;
  }
  return req.url;
}

export function toCurl(req: HttpRequest): string {
  const parts = ["curl"];
  if (req.method !== "GET" || req.body.kind !== "none") parts.push("-X", req.method);
  parts.push(quoteSh(finalUrl(req)));
  if (req.auth.kind === "basic") parts.push("-u", quoteSh(`${req.auth.user}:${req.auth.password}`));
  for (const h of finalHeaders(req)) parts.push("-H", quoteSh(`${h.name}: ${h.value}`));
  if (req.body.kind === "multipart") {
    for (const f of multipartFields(req)) parts.push("-F", quoteSh(`${f.name}=${f.file ? "@" : ""}${f.value}`));
    return parts.join(" ");
  }
  const body = bodyText(req.body);
  if (body) parts.push("--data-raw", quoteSh(body));
  return parts.join(" ");
}

export function toPowerShell(req: HttpRequest): string {
  const lines = [];
  const headers = finalHeaders(req);
  if (req.auth.kind === "basic") {
    lines.push(
      `$basic = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(${quotePs(`${req.auth.user}:${req.auth.password}`)}))`,
    );
  }
  const entries = headers.map((h) => `${quotePs(h.name)} = ${quotePs(h.value)}`);
  if (req.auth.kind === "basic") entries.push(`'Authorization' = "Basic $basic"`);
  let cmd = `Invoke-RestMethod -Method ${req.method} -Uri ${quotePs(finalUrl(req))}`;
  if (entries.length) cmd += ` -Headers @{ ${entries.join("; ")} }`;
  if (req.body.kind === "multipart") {
    const form = multipartFields(req).map((f) => `${quotePs(f.name)} = ${f.file ? `Get-Item ${quotePs(f.value)}` : quotePs(f.value)}`);
    cmd += ` -Form @{ ${form.join("; ")} }`;
    lines.push("# -Form precisa do PowerShell 7 ou mais novo", cmd);
    return lines.join("\n");
  }
  const body = bodyText(req.body);
  if (body) cmd += ` -Body ${quotePs(body)}`;
  lines.push(cmd);
  return lines.join("\n");
}

const json = (s: string) => JSON.stringify(s);

/** O corpo como objeto JSON, se for JSON válido (para gerar código mais legível). */
function parsedJson(req: HttpRequest): unknown {
  if (req.body.kind !== "json") return undefined;
  try {
    return JSON.parse(req.body.text);
  } catch {
    return undefined;
  }
}

function basicValue(req: HttpRequest): string | null {
  return req.auth.kind === "basic" ? `${req.auth.user}:${req.auth.password}` : null;
}

export function toFetch(req: HttpRequest): string {
  const headers = finalHeaders(req).map((h) => `    ${json(h.name)}: ${json(h.value)},`);
  const basic = basicValue(req);
  if (basic) headers.push(`    "Authorization": "Basic " + btoa(${json(basic)}),`);
  const opts = [`  method: ${json(req.method)},`];
  if (headers.length) opts.push(`  headers: {\n${headers.join("\n")}\n  },`);
  const parsed = parsedJson(req);
  const body = bodyText(req.body);
  if (req.body.kind === "multipart") {
    const fields = multipartFields(req);
    const form = ["const form = new FormData();"];
    for (const f of fields) {
      form.push(
        f.file
          ? `form.append(${json(f.name)}, await openAsBlob(${json(f.value)}), ${json(baseName(f.value))});`
          : `form.append(${json(f.name)}, ${json(f.value)});`,
      );
    }
    opts.push("  body: form,");
    const head = fields.some((f) => f.file) ? ['import { openAsBlob } from "node:fs";', ""] : [];
    return [
      ...head,
      ...form,
      "",
      `const response = await fetch(${json(finalUrl(req))}, {`,
      ...opts,
      `});`,
      `console.log(response.status, await response.text());`,
    ].join("\n");
  }
  if (parsed !== undefined) opts.push(`  body: JSON.stringify(${JSON.stringify(parsed, null, 2).replace(/\n/g, "\n  ")}),`);
  else if (body) opts.push(`  body: ${json(body)},`);
  return [
    `const response = await fetch(${json(finalUrl(req))}, {`,
    ...opts,
    `});`,
    `console.log(response.status, await response.text());`,
  ].join("\n");
}

const pyStr = (s: string) => json(s);

function pyValue(v: unknown, indent = ""): string {
  if (v === null) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return pyStr(v);
  const next = indent + "    ";
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => next + pyValue(x, next)).join(",\n")},\n${indent}]` : "[]";
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length ? `{\n${entries.map(([k, x]) => `${next}${pyStr(k)}: ${pyValue(x, next)}`).join(",\n")},\n${indent}}` : "{}";
}

export function toPython(req: HttpRequest): string {
  const lines = ["import requests", ""];
  const headers = finalHeaders(req).filter((h) => !(parsedJson(req) !== undefined && h.name.toLowerCase() === "content-type"));
  const args = [pyStr(req.method), pyStr(finalUrl(req))];
  if (headers.length) {
    lines.push(`headers = {\n${headers.map((h) => `    ${pyStr(h.name)}: ${pyStr(h.value)},`).join("\n")}\n}`);
    args.push("headers=headers");
  }
  if (req.auth.kind === "basic") args.push(`auth=(${pyStr(req.auth.user)}, ${pyStr(req.auth.password)})`);
  const parsed = parsedJson(req);
  if (parsed !== undefined) {
    lines.push(`payload = ${pyValue(parsed)}`);
    args.push("json=payload");
  } else if (req.body.kind === "multipart") {
    const fields = multipartFields(req);
    const data = fields.filter((f) => !f.file);
    const files = fields.filter((f) => f.file);
    if (data.length) {
      lines.push(`data = {\n${data.map((f) => `    ${pyStr(f.name)}: ${pyStr(f.value)},`).join("\n")}\n}`);
      args.push("data=data");
    }
    if (files.length) {
      lines.push(`files = {\n${files.map((f) => `    ${pyStr(f.name)}: open(${pyStr(f.value)}, "rb"),`).join("\n")}\n}`);
      args.push("files=files");
    }
  } else if (req.body.kind === "form") {
    lines.push(`data = {\n${req.body.fields.filter((f) => f.enabled && f.name).map((f) => `    ${pyStr(f.name)}: ${pyStr(f.value)},`).join("\n")}\n}`);
    args.push("data=data");
  } else {
    const body = bodyText(req.body);
    if (body) {
      lines.push(`data = ${pyStr(body)}`);
      args.push("data=data.encode()");
    }
  }
  if (lines.length > 2) lines.push("");
  lines.push(`response = requests.request(${args.join(", ")})`);
  lines.push("print(response.status_code, response.text)");
  return lines.join("\n");
}

export function toHttpie(req: HttpRequest): string {
  const parts = ["http"];
  if (req.auth.kind === "basic") parts.push("-a", quoteSh(`${req.auth.user}:${req.auth.password}`));
  const body = bodyText(req.body);
  if (req.body.kind === "form") parts.push("--form");
  if (req.body.kind === "multipart") parts.push("--multipart");
  parts.push(req.method, quoteSh(finalUrl(req)));
  for (const h of finalHeaders(req)) {
    if (req.body.kind === "form" && h.name.toLowerCase() === "content-type") continue;
    parts.push(quoteSh(`${h.name}:${h.value}`));
  }
  if (req.body.kind === "form") {
    for (const f of req.body.fields.filter((x) => x.enabled && x.name)) parts.push(quoteSh(`${f.name}=${f.value}`));
    return parts.join(" ");
  }
  if (req.body.kind === "multipart") {
    for (const f of multipartFields(req)) parts.push(quoteSh(`${f.name}${f.file ? "@" : "="}${f.value}`));
    return parts.join(" ");
  }
  if (body) return `printf '%s' ${quoteSh(body)} | ${parts.join(" ")}`;
  return parts.join(" ");
}

/** Linguagens de "Gerar código", na ordem da tela. */
export const CODE_LANGS = [
  { id: "curl", label: "curl", make: toCurl },
  { id: "fetch", label: "JavaScript (fetch)", make: toFetch },
  { id: "python", label: "Python (requests)", make: toPython },
  { id: "httpie", label: "HTTPie", make: toHttpie },
  { id: "powershell", label: "PowerShell", make: toPowerShell },
] as const;

// ── Variáveis e segredos na importação ─────────────────────────────────────

const looksLikeVariable = (s: string) => /^\s*\{\{[^{}]+\}\}\s*$/.test(s);

function slug(text: string): string {
  return (
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 30) || "api"
  );
}

/** Tira valores secretos escritos direto na requisição e põe uma variável no lugar. */
function extractSecrets(collection: ParsedCollection, variables: Variable[]) {
  const base = slug(collection.name);
  const known = new Map<string, string>();
  const put = (value: string, suffix: string): string => {
    if (looksLikeVariable(value)) {
      // Variável usada como senha, token ou chave: o valor dela também é segredo.
      const ref = variables.find((v) => v.name === value.trim().slice(2, -2).trim());
      if (ref && ref.value) ref.secret = true;
      return value;
    }
    if (!value) return value;
    let name = known.get(value);
    if (!name) {
      name = `${base}_${suffix}`;
      let n = 2;
      while (variables.some((v) => v.name === name)) name = `${base}_${suffix}${n++}`;
      variables.push({ name, value, secret: true, origin: "importado" });
      known.set(value, name);
    }
    return `{{${name}}}`;
  };
  for (const item of collection.items) {
    const a = item.auth;
    if (a.kind === "bearer") item.auth = { ...a, token: put(a.token, "token") };
    else if (a.kind === "basic") item.auth = { ...a, password: put(a.password, "senha") };
    else if (a.kind === "apiKey") item.auth = { ...a, value: put(a.value, "chave") };
    item.headers = item.headers.map((h) =>
      /^(x-api-key|api-key|apikey|x-auth-token|cookie)$/i.test(h.name) ? { ...h, value: put(h.value, "chave") } : h,
    );
  }
}

const SECRET_NAME = /pass|senha|secret|token|key|chave|auth|credential/i;

function variable(name: string, value: unknown): Variable {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  return { name, value: text, secret: SECRET_NAME.test(name) && text !== "", origin: "importado" };
}

// ── Postman v2.1 ───────────────────────────────────────────────────────────

interface PmKv {
  key?: string;
  value?: unknown;
  disabled?: boolean;
  type?: string;
  /** Arquivo de um formdata (caminho). */
  src?: unknown;
}

function pmValue(list: PmKv[] | undefined, key: string): string {
  const v = list?.find((x) => x.key === key)?.value;
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

export function parsePostman(data: unknown): Imported | null {
  const root = data as {
    info?: { name?: string; schema?: string };
    item?: unknown[];
    variable?: PmKv[];
    auth?: unknown;
  };
  if (!root?.info || !Array.isArray(root.item)) return null;
  const notes = new Set<string>();
  const items: RequestItem[] = [];
  const authOf = (raw: unknown): Auth | null => {
    const a = raw as { type?: string; bearer?: PmKv[]; basic?: PmKv[]; apikey?: PmKv[] } | undefined;
    if (!a?.type) return null;
    if (a.type === "bearer") return { kind: "bearer", token: pmValue(a.bearer, "token") };
    if (a.type === "basic") return { kind: "basic", user: pmValue(a.basic, "username"), password: pmValue(a.basic, "password") };
    if (a.type === "apikey")
      return {
        kind: "apiKey",
        name: pmValue(a.apikey, "key") || "X-API-Key",
        value: pmValue(a.apikey, "value"),
        inQuery: pmValue(a.apikey, "in") === "query",
      };
    if (a.type === "noauth") return { kind: "none" };
    notes.add(`Autenticação "${a.type}" do Postman não é suportada; ficou sem autenticação.`);
    return { kind: "none" };
  };
  const walk = (list: unknown[], folder: string, inherited: Auth) => {
    for (const raw of list) {
      const it = raw as {
        name?: string;
        item?: unknown[];
        auth?: unknown;
        event?: { listen?: string }[];
        request?: {
          method?: string;
          url?: string | { raw?: string };
          header?: PmKv[];
          auth?: unknown;
          body?: {
            mode?: string;
            raw?: string;
            urlencoded?: PmKv[];
            formdata?: PmKv[];
            options?: { raw?: { language?: string } };
          };
        };
      };
      if (it.event?.some((e) => e.listen === "test" || e.listen === "prerequest")) {
        notes.add("Scripts de teste e de pré-requisição (pm.test) foram ignorados.");
      }
      const auth = authOf(it.auth) ?? inherited;
      if (Array.isArray(it.item)) {
        walk(it.item, folder ? `${folder} / ${it.name ?? ""}` : (it.name ?? ""), auth);
        continue;
      }
      const r = it.request;
      if (!r) continue;
      const url = typeof r.url === "string" ? r.url : (r.url?.raw ?? "");
      const headers = (r.header ?? []).filter((h) => h.key).map((h) => kv(h.key!, String(h.value ?? ""), !h.disabled));
      let body: Body = { kind: "none" };
      const b = r.body;
      if (b?.mode === "raw" && b.raw) {
        body = b.options?.raw?.language === "json" || /^\s*[[{]/.test(b.raw) ? { kind: "json", text: b.raw } : { kind: "text", text: b.raw };
      } else if (b?.mode === "urlencoded") {
        body = { kind: "form", fields: (b.urlencoded ?? []).filter((f) => f.key).map((f) => kv(f.key!, String(f.value ?? ""), !f.disabled)) };
      } else if (b?.mode === "formdata") {
        body = {
          kind: "multipart",
          fields: (b.formdata ?? [])
            .filter((f) => f.key)
            .map((f) =>
              f.type === "file"
                ? { name: f.key!, value: String((Array.isArray(f.src) ? f.src[0] : f.src) ?? ""), enabled: !f.disabled, file: true }
                : kv(f.key!, String(f.value ?? ""), !f.disabled),
            ),
        };
      } else if (b?.mode) {
        notes.add(`Corpo "${b.mode}" do Postman não é suportado.`);
      }
      items.push({
        id: newId(),
        name: it.name || url,
        folder,
        method: (r.method ?? "GET").toUpperCase(),
        url,
        headers,
        body,
        auth: authOf(r.auth) ?? auth,
      });
    }
  };
  walk(root.item, "", authOf(root.auth) ?? { kind: "none" });
  const collection = { name: root.info.name?.trim() || "Postman", items };
  const variables = (root.variable ?? []).filter((v) => v.key && !v.disabled).map((v) => variable(v.key!, v.value));
  extractSecrets(collection, variables);
  return { collection, variables, notes: [...notes] };
}

// ── Insomnia (exportação v4) ───────────────────────────────────────────────

/** `{{ _.nome }}` do Insomnia vira `{{nome}}`. */
function fromInsomnia(text: string): string {
  return text.replace(/\{\{\s*_\.([\w.-]+)\s*\}\}/g, "{{$1}}");
}

export function parseInsomnia(data: unknown): Imported | null {
  const root = data as { _type?: string; resources?: Record<string, unknown>[] };
  if (root?._type !== "export" || !Array.isArray(root.resources)) return null;
  const notes = new Set<string>();
  const byId = new Map(root.resources.map((r) => [r._id as string, r]));
  const workspace = root.resources.find((r) => r._type === "workspace");
  const folderOf = (parentId: unknown): string => {
    const names: string[] = [];
    let p = byId.get(parentId as string);
    while (p && p._type === "request_group") {
      names.unshift(String(p.name ?? ""));
      p = byId.get(p.parentId as string);
    }
    return names.join(" / ");
  };
  const items: RequestItem[] = [];
  for (const r of root.resources) {
    if (r._type !== "request") continue;
    const headers = ((r.headers as { name?: string; value?: string; disabled?: boolean }[]) ?? [])
      .filter((h) => h.name)
      .map((h) => kv(fromInsomnia(h.name!), fromInsomnia(h.value ?? ""), !h.disabled));
    const b = (r.body ?? {}) as { mimeType?: string; text?: string; params?: { name?: string; value?: string; disabled?: boolean; type?: string; fileName?: string }[] };
    let body: Body = { kind: "none" };
    if (b.mimeType === "multipart/form-data") {
      body = {
        kind: "multipart",
        fields: (b.params ?? [])
          .filter((p) => p.name)
          .map((p) =>
            p.type === "file"
              ? { name: p.name!, value: p.fileName ?? "", enabled: !p.disabled, file: true }
              : kv(p.name!, fromInsomnia(p.value ?? ""), !p.disabled),
          ),
      };
    } else if (b.mimeType === "application/x-www-form-urlencoded") {
      body = { kind: "form", fields: (b.params ?? []).filter((p) => p.name).map((p) => kv(p.name!, fromInsomnia(p.value ?? ""), !p.disabled)) };
    } else if (b.text) {
      const text = fromInsomnia(b.text);
      body = b.mimeType?.includes("json") ? { kind: "json", text } : { kind: "text", text };
    }
    const a = (r.authentication ?? {}) as { type?: string; token?: string; username?: string; password?: string; key?: string; value?: string; addTo?: string };
    let auth: Auth = { kind: "none" };
    if (a.type === "bearer") auth = { kind: "bearer", token: fromInsomnia(a.token ?? "") };
    else if (a.type === "basic") auth = { kind: "basic", user: fromInsomnia(a.username ?? ""), password: fromInsomnia(a.password ?? "") };
    else if (a.type === "apikey")
      auth = { kind: "apiKey", name: a.key ?? "X-API-Key", value: fromInsomnia(a.value ?? ""), inQuery: a.addTo === "queryParams" };
    else if (a.type) notes.add(`Autenticação "${a.type}" do Insomnia não é suportada.`);
    items.push({
      id: newId(),
      name: String(r.name ?? r.url ?? "Requisição"),
      folder: folderOf(r.parentId),
      method: String(r.method ?? "GET").toUpperCase(),
      url: fromInsomnia(String(r.url ?? "")),
      headers,
      body,
      auth,
    });
  }
  const variables: Variable[] = [];
  for (const env of root.resources.filter((r) => r._type === "environment")) {
    for (const [name, value] of Object.entries((env.data as Record<string, unknown>) ?? {})) {
      if (!variables.some((v) => v.name === name)) variables.push(variable(name, value));
    }
  }
  const collection = { name: String(workspace?.name ?? "Insomnia").trim(), items };
  extractSecrets(collection, variables);
  return { collection, variables, notes: [...notes] };
}

/** Descobre o formato do texto colado ou do arquivo e importa. */
export function importText(text: string, fileName = ""): Imported | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/^[[{]/.test(trimmed)) {
    try {
      const data = JSON.parse(trimmed);
      return parsePostman(data) ?? parseInsomnia(data);
    } catch {
      return null;
    }
  }
  if (/^curl(\.exe)?\s/i.test(trimmed)) {
    const item = parseCurl(trimmed);
    if (!item) return null;
    const collection = { name: "Importadas", items: [item] };
    const variables: Variable[] = [];
    extractSecrets(collection, variables);
    return { collection, variables, notes: [] };
  }
  const name = fileName.replace(/\.(http|rest)$/i, "") || "Importadas";
  const collection = parseHttpFile(name, trimmed);
  if (!collection.items.length) return null;
  const variables: Variable[] = [];
  // Variáveis do arquivo `@nome = valor` (REST Client).
  for (const m of trimmed.matchAll(/^@([\w.-]+)\s*=\s*(.*)$/gm)) variables.push(variable(m[1], m[2].trim()));
  extractSecrets(collection, variables);
  return { collection, variables, notes: [] };
}
