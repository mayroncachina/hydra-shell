// SPDX-License-Identifier: GPL-3.0-or-later
// Requisições HTTP: coleções, ambientes e envio. As variáveis `{{nome}}` são trocadas no
// núcleo, na hora de enviar; os segredos ficam no cofre e só voltam com "Mostrar".
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface KeyValue {
  name: string;
  value: string;
  enabled: boolean;
  /** Multipart: o valor é o caminho de um arquivo. */
  file?: boolean;
}

export type Body =
  | { kind: "none" }
  | { kind: "json"; text: string }
  | { kind: "text"; text: string }
  | { kind: "form"; fields: KeyValue[] }
  | { kind: "multipart"; fields: KeyValue[] };

export type Auth =
  | { kind: "none" }
  | { kind: "bearer"; token: string }
  | { kind: "basic"; user: string; password: string }
  | { kind: "apiKey"; name: string; value: string; inQuery: boolean };

export interface HttpRequest {
  method: string;
  url: string;
  headers: KeyValue[];
  body: Body;
  auth: Auth;
}

export interface HttpResponse {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  size: number;
  truncated: boolean;
  timeMs: number;
  url: string;
  timing: HttpTiming;
  /** HTTP/1.1, HTTP/2… */
  version: string;
  /** Imagem em base64, para a prévia. */
  image: string | null;
  /** Variáveis atualizadas sozinhas por regras desta requisição. */
  captured?: string[];
  /** HTTPS sem verificar o certificado (desligado ou host liberado). */
  insecure?: boolean;
}

/** Onde o tempo foi gasto; a conexão junta TCP e TLS. */
export interface HttpTiming {
  dnsMs: number | null;
  connectMs: number | null;
  waitMs: number;
  downloadMs: number;
}

export interface Collection {
  name: string;
  /** Conteúdo do arquivo `.http`. */
  content: string;
}

export interface Variable {
  name: string;
  /** Sem valor quando é segredo: o valor fica no cofre. */
  value?: string | null;
  secret: boolean;
  /** "manual", "importado"… */
  origin: string;
}

export interface Environment {
  name: string;
  color: string;
  /** Produção: métodos que alteram dados pedem confirmação. */
  protected: boolean;
  /** Só GET, HEAD e OPTIONS. */
  readOnly: boolean;
  variables: Variable[];
}

/** Ambiente com as variáveis que valem em todos. */
export const GLOBALS = "_globais";

export function listCollections(): Promise<Collection[]> {
  return invoke<Collection[]>("req_list_collections");
}

export function saveCollection(name: string, content: string, previous?: string): Promise<void> {
  return invoke("req_save_collection", { name, content, previous: previous ?? null });
}

export function deleteCollection(name: string): Promise<void> {
  return invoke("req_delete_collection", { name });
}

/** Pasta de projeto: as coleções dela ficam em `<path>/.hydra/requisicoes/` e se chamam `@name/…`. */
export interface Project {
  name: string;
  path: string;
}

export function listProjects(): Promise<Project[]> {
  return invoke<Project[]>("req_projects");
}

export function addProject(path: string): Promise<Project> {
  return invoke<Project>("req_add_project", { path });
}

/** Tira da lista; os arquivos do projeto ficam onde estão. */
export function removeProject(name: string): Promise<void> {
  return invoke("req_remove_project", { name });
}

/** "@api/Pedidos" → { project: "api", base: "Pedidos" }. */
export function splitCollection(name: string): { project: string | null; base: string } {
  const m = /^@([^/]+)\/(.+)$/.exec(name);
  return m ? { project: m[1], base: m[2] } : { project: null, base: name };
}

/** Rascunho do que não foi salvo (guardado cifrado no núcleo). `null` apaga. */
export function saveDraft(content: string | null): Promise<void> {
  return invoke("req_save_draft", { content });
}

export function loadDraft(): Promise<string | null> {
  return invoke<string | null>("req_load_draft");
}

export function listEnvironments(): Promise<Environment[]> {
  return invoke<Environment[]>("req_list_environments");
}

/** `secrets`: valores digitados agora, que vão direto para o cofre. */
export function saveEnvironment(
  environment: Environment,
  secrets: { name: string; value: string }[],
  previous?: string,
): Promise<void> {
  return invoke("req_save_environment", { environment, secrets, previous: previous ?? null });
}

export function deleteEnvironment(name: string): Promise<void> {
  return invoke("req_delete_environment", { name });
}

export function revealSecret(environment: string, name: string): Promise<string> {
  return invoke<string>("req_reveal_secret", { environment, name });
}

/** De onde veio a requisição: para a busca e o histórico. */
export interface SendInfo {
  /** Nome da requisição. */
  label: string;
  collection: string;
  requestId: string;
  /** Pasta e nome (`Autenticação/Entrar`): liga a requisição às regras de captura. */
  key: string;
  /** Tempo limite só para este envio. */
  timeoutS?: number;
  /** Sessão SSH (de uma aba aberta) por onde a requisição sai. */
  via?: string;
}

export function sendHttp(
  id: string,
  request: HttpRequest,
  environment: string | null,
  info?: SendInfo,
): Promise<HttpResponse> {
  return invoke<HttpResponse>("http_send", { id, request, environment, info: info ?? null });
}

/** Uma requisição enviada, com a resposta (o corpo pode estar cortado). */
export interface HistoryEntry {
  id: string;
  /** Milissegundos desde 1970. */
  at: number;
  collection: string;
  requestId: string;
  name: string;
  method: string;
  url: string;
  finalUrl: string;
  environment: string | null;
  production: boolean;
  status: number | null;
  statusText: string;
  error: string | null;
  timeMs: number;
  size: number;
  headers: [string, string][];
  body: string;
  bodyCut: boolean;
  request: HttpRequest;
}

/** Mais novas primeiro. */
export function listHistory(): Promise<HistoryEntry[]> {
  return invoke<HistoryEntry[]>("req_history_list");
}

/** Apaga o histórico de uma coleção, ou todo quando `collection` é null. */
export function clearHistory(collection: string | null): Promise<void> {
  return invoke("req_history_clear", { collection });
}

export function cancelHttp(id: string): Promise<void> {
  return invoke("http_cancel", { id });
}

/** Grava o corpo da última resposta de `id` em `path` (escolhido pela pessoa). Devolve os bytes gravados. */
export function saveResponseBody(id: string, path: string): Promise<number> {
  return invoke<number>("http_save_body", { id, path });
}

/** Regra "guardar este valor da resposta numa variável". */
export interface Capture {
  collection: string;
  requestId: string;
  requestName: string;
  /** Caminho no JSON: `token`, `dados.itens[0].id`. */
  path: string;
  variable: string;
  /** Ambiente onde guardar; null é o ambiente em uso no envio. */
  environment: string | null;
  secret: boolean;
}

export interface CaptureSaved {
  environment: string;
  /** null quando é segredo (o valor fica só no cofre). */
  value: string | null;
}

/** Guarda agora o valor da resposta `id`; com `always`, toda vez que a requisição rodar. */
export function saveCapture(
  id: string,
  capture: Capture,
  always: boolean,
  inUse: string | null,
): Promise<CaptureSaved> {
  return invoke<CaptureSaved>("req_capture_save", { id, capture, always, inUse });
}

export function listCaptures(): Promise<Capture[]> {
  return invoke<Capture[]>("req_capture_list");
}

export function deleteCapture(collection: string, requestId: string, variable: string): Promise<void> {
  return invoke<void>("req_capture_delete", { collection, requestId, variable });
}

/** Esquece os cookies guardados de um ambiente (ou de todos, com null). */
export function clearCookies(environment: string | null): Promise<void> {
  return invoke<void>("http_clear_cookies", { environment });
}

/** Uma fase do envio: "inicio" (ms = tempo limite), "dns", "conexao", "resposta" ou "baixando". */
export interface HttpProgress {
  phase: "inicio" | "dns" | "conexao" | "resposta" | "baixando";
  ms: number;
  bytes: number;
}

/** Acompanha o envio `id` (registre antes de chamar sendHttp). */
export function onHttpProgress(id: string, cb: (p: HttpProgress) => void): Promise<UnlistenFn> {
  return listen<HttpProgress>(`http://progress/${id}`, (e) => cb(e.payload));
}

/** Erro do envio, com o tipo para a tela explicar e oferecer o próximo passo. */
export interface HttpError {
  kind: "tempo" | "dns" | "certificado" | "recusada" | "variavel" | "cancelado" | "outro";
  message: string;
  /** Variáveis sem valor ("variavel"). */
  missing: string[];
  /** Tempo limite usado, em segundos ("tempo"). */
  timeoutS: number;
}

/** O que o envio rejeitou, sempre como HttpError. */
export function asHttpError(e: unknown): HttpError {
  if (e && typeof e === "object" && "kind" in e && "message" in e) return e as HttpError;
  return { kind: "outro", message: String(e), missing: [], timeoutS: 0 };
}

/** Um arquivo `.http` achado nas pastas do usuário. */
export interface FoundFile {
  path: string;
  name: string;
  /** Pasta, a partir da pasta do usuário (`~/projetos/loja`). */
  folder: string;
}

/** Procura arquivos `.http`/`.rest` nas pastas do usuário (até 3 níveis). */
export function findHttpFiles(): Promise<FoundFile[]> {
  return invoke("req_find_http_files");
}

/** Lê um `.http` achado, para importar. */
export function readHttpFile(path: string): Promise<string> {
  return invoke("req_read_http_file", { path });
}

/** Certificado que um servidor https mostra (só para exibir; nada é enviado). */
export interface PeerCert {
  subject: string;
  issuer: string;
  notBefore: number;
  notAfter: number;
  names: string[];
  sha256: string;
  selfSigned: boolean;
  intermediates: number;
}

export function peerCertificate(url: string): Promise<PeerCert> {
  return invoke<PeerCert>("http_peer_certificate", { url });
}
