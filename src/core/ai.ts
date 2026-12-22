// SPDX-License-Identifier: GPL-3.0-or-later
// IA opcional (Configurações › IA). A chave da Claude fica no cofre: daqui ela só entra, nunca sai.
import { invoke } from "@tauri-apps/api/core";

export type AiProvider = "desligada" | "ollama" | "claude";

export interface AiStatus {
  provider: AiProvider;
  model: string;
  hasKey: boolean;
}

export interface AiSuggestion {
  /** Vazio quando a IA não achou um comando seguro para o pedido. */
  command: string;
  explanation: string;
}

export function aiStatus(): Promise<AiStatus> {
  return invoke<AiStatus>("ai_status");
}

/** Guarda a chave da API da Claude no cofre do sistema. Vazia apaga. */
export function aiSetKey(key: string): Promise<void> {
  return invoke("ai_set_key", { key });
}

/** Confere se o provedor escolhido responde. */
export function aiCheck(): Promise<string> {
  return invoke<string>("ai_check");
}

/** Explica um comando e o que ele mostrou (só quando a pessoa pede). */
export function aiExplain(command: string, output: string, context: string): Promise<string> {
  return invoke<string>("ai_explain", { command, output, context });
}

/** Sugere um comando. Não roda nada: quem decide é a pessoa. */
export function aiSuggest(request: string, context: string): Promise<AiSuggestion> {
  return invoke<AiSuggestion>("ai_suggest", { request, context });
}
