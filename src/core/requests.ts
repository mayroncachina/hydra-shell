// SPDX-License-Identifier: GPL-3.0-or-later
// Requisições HTTP: coleções, ambientes e envio. As variáveis `{{nome}}` são trocadas no
// núcleo, na hora de enviar; os segredos ficam no cofre e só voltam com "Mostrar".
import { invoke } from "@tauri-apps/api/core";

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

/** `label`: nome da requisição, para a busca. */
export function sendHttp(
  id: string,
  request: HttpRequest,
  environment: string | null,
  label = "",
): Promise<HttpResponse> {
  return invoke<HttpResponse>("http_send", { id, request, environment, label });
}

export function cancelHttp(id: string): Promise<void> {
  return invoke("http_cancel", { id });
}

/** Grava o corpo da última resposta de `id` em `path` (escolhido pela pessoa). Devolve os bytes gravados. */
export function saveResponseBody(id: string, path: string): Promise<number> {
  return invoke<number>("http_save_body", { id, path });
}
