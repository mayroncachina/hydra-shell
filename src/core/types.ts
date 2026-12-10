// SPDX-License-Identifier: GPL-3.0-or-later
// Contrato com o núcleo: os nomes seguem o que o Rust serializa.

export interface Profile { id: string; nome: string; comando: string; args: string[]; icone: string }

export interface AppConfig {
  aparencia: { tema: string; fonte: string; tamanho_fonte: number; cursor: string; opacidade: number };
  terminal: { perfil_padrao: string; scrollback: number; copiar_ao_selecionar: boolean; confirmar_fechar_aba: boolean; webgl: boolean };
  requisicoes: {
    tempo_limite_s: number; seguir_redirecionamentos: boolean; user_agent: string; tamanho_maximo_mb: number;
    tls_excecoes: string[]; proxy: string; tamanho_historico: number;
  };
  dados: { indexar: boolean; busca_por_significado: boolean; retencao_dias: number };
  sincronizacao: { modo: string; destino: string };
  perfis: Profile[];
  plugins: string[];
}

export interface Macro { teclas: string; nome: string; enviar: string; so_em: string[] }
export interface Keymap {
  bindings: Record<string, string[]>;
  defaults: Record<string, string[]>;
  macros: Macro[];
  conflicts: { combo: string; actions: string[] }[];
}

export interface Host {
  id: string; nome: string; grupo: string; endereco: string; porta: number; usuario: string;
  auth: "agente" | "senha" | "chave"; chave: string; certificado: string; salto: string; tags: string[];
  nome_aba: string; icone: string; cor: string; os: string; os_version: string;
}

export type Target =
  | { kind: "local"; profile: string; cwd?: string }
  | { kind: "ssh"; host: string; secret?: string }
  | { kind: "container"; context: string; container: string }
  | { kind: "pod"; context: string; namespace: string; pod: string; logs: boolean };

export type SshError =
  | { tipo: "unknown_host"; host: string; port: number; fingerprint: string; key: string }
  | { tipo: "host_key_changed"; host: string; fingerprint: string; line: number }
  | { tipo: "auth_failed"; user: string }
  | { tipo: "secret_needed" }
  | { tipo: "other"; message: string };

export interface Entry { name: string; dir: boolean; link: boolean; size: number; modified: number }
export interface TunnelSpec { kind: "local" | "remoto" | "dinamico"; listen_port: number; target_host: string; target_port: number }
export interface TunnelInfo { id: number; host: string; port: number; spec: TunnelSpec }
export interface Connection { host: string; latency_ms: number | null }

export interface Container {
  id: string; name: string; image: string; state: string; status: string; ports: string[];
  public_port: number | null; project: string; service: string;
}
export interface Stats { cpu_percent: number; memory: number; memory_limit: number; rx: number; tx: number }
export interface Pod { namespace: string; name: string; phase: string; ready: string; restarts: number }

export interface Pair { name: string; value: string; disabled: boolean }
export type Body =
  | { kind: "none" }
  | { kind: "json"; content: string }
  | { kind: "text"; content: string }
  | { kind: "form"; fields: Pair[] }
  | { kind: "multipart"; fields: Pair[] };
export type Auth =
  | { kind: "none" }
  | { kind: "bearer"; token: string }
  | { kind: "basic"; user: string; password: string }
  | { kind: "api_key"; name: string; value: string; in_query: boolean };
export interface HttpRequest {
  name: string; folder: string; method: string; url: string; headers: Pair[]; params: Pair[]; body: Body; auth: Auth;
}
export interface Collection { name: string; source: string; requests: HttpRequest[] }
export interface Variable { name: string; value: string; secret: boolean; source: string }
export interface Environment {
  name: string; color: string; confirm_writes: boolean; read_only: boolean; route: string; variables: Variable[];
}
export interface HttpResponse {
  status: number; status_text: string; url: string; headers: Pair[]; cookies: string[]; body: string;
  binary: boolean; size: number;
  timing: { dns_ms: number | null; wait_ms: number; download_ms: number; total_ms: number };
}
export interface HttpError { tipo: string; detalhe?: unknown }

export interface Item { id: number; source: string; host: string; reference: string; title: string; text: string; created: number }
export interface Hit { item: Item; snippet: string; score: number; why: string; paths: { path: string; score: number }[] }
export interface Filter { sources: string[]; host: string; since: number; path: string }

export interface Snippet { id: string; nome: string; comando: string; tags: string[] }
export interface RecordingInfo { name: string; title: string; timestamp: number; duration: number; size: number }
export interface Recording { title: string; cols: number; rows: number; timestamp: number; events: [number, string][] }
export interface Plugin {
  id: string; nome: string; versao: string; descricao: string; permissoes: string[]; script: string; tema: string;
  approved: boolean; script_source: string; theme: Record<string, string> | null;
}
export interface AppInfo { version: string; os: string; os_version: string; platform: string; config_dir: string; webview: string }
