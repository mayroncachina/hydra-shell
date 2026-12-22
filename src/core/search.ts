// SPDX-License-Identifier: GPL-3.0-or-later
// Busca inteligente: histórico de comandos e respostas HTTP num índice só (no núcleo).
import { invoke } from "@tauri-apps/api/core";

export interface SearchDoc {
  id: string;
  /** "historico", "http"… */
  source: string;
  title: string;
  place: string;
  time: number;
  summary: string;
  /** Corpo (JSON já com segredos mascarados). */
  body?: string;
  meta?: Record<string, unknown>;
}

export interface SearchHit {
  doc: SearchDoc;
  score: number;
  path: string;
  /** Palavras achadas entre \u0001 e \u0002. */
  snippet: string;
  paths: [string, number][];
}

export interface SearchFilter {
  sources?: string[];
  since?: number;
  place?: string;
}

export interface SearchResult {
  hits: SearchHit[];
  counts: [string, number][];
}

/** `meaning`: busca por significado (precisa do modelo local ligado). */
export function search(query: string, filter: SearchFilter = {}, limit = 100, meaning = false): Promise<SearchResult> {
  return invoke<SearchResult>("search_query", { query, filter, limit, meaning });
}

export interface SemanticStatus {
  state: "desligado" | "baixando" | "pronto";
  download: { done: number; total: number } | null;
  /** Tamanho do download, em bytes. */
  size: number;
  folder: string;
  loaded: boolean;
  indexing: boolean;
  vectors: number;
  pending: number;
  error: string | null;
}

export const semanticStatus = () => invoke<SemanticStatus>("semantic_status");
/** Baixa o modelo (se preciso) e começa a indexar. */
export const enableSemantic = () => invoke<void>("semantic_enable");
export const cancelSemantic = () => invoke<void>("semantic_cancel");
/** Apaga o modelo e os vetores. */
export const disableSemantic = () => invoke<void>("semantic_disable");

/** Apaga as respostas HTTP do índice. */
export function clearSearchIndex(): Promise<void> {
  return invoke("search_clear");
}

/** Refaz o índice; volta os itens por origem. */
export function reindexSearch(): Promise<[string, number][]> {
  return invoke("search_reindex");
}

/** Grava o que está indexado num JSON; volta quantos itens. */
export function exportSearch(path: string): Promise<number> {
  return invoke("search_export", { path });
}

/** Linhas de uma aba de logs: o núcleo guarda só as de aviso e erro, já mascaradas. */
export function recordLogLines(container: string, place: string, lines: string[]): Promise<number> {
  return invoke<number>("search_record_log", { container, place, lines });
}

const LEVEL = /\b(fatal|panic|critical|crit|error|erro|err|exception|falha|failed|failure|traceback|warn|warning|aviso|deprecated)\b/i;

/**
 * Lê a saída de uma aba de logs e manda as linhas que parecem aviso ou erro para o índice,
 * em lotes (a cada 2 s ou 200 linhas). A decisão final, e a máscara de segredos, é do núcleo.
 */
export function logTap(container: string, place: string): (bytes: Uint8Array) => void {
  const decoder = new TextDecoder();
  let rest = "";
  let batch: string[] = [];
  let timer: number | undefined;
  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    const lines = batch;
    batch = [];
    if (lines.length) recordLogLines(container, place, lines).catch(() => {});
  };
  return (bytes) => {
    const parts = (rest + decoder.decode(bytes, { stream: true })).split(/\r?\n|\r/);
    rest = parts.pop() ?? "";
    if (rest.length > 8000) rest = "";
    for (const line of parts) if (LEVEL.test(line)) batch.push(line.slice(0, 2000));
    if (batch.length >= 200) flush();
    else if (batch.length && timer === undefined) timer = window.setTimeout(flush, 2000);
  };
}
