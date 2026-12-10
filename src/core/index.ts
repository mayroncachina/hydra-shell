// SPDX-License-Identifier: GPL-3.0-or-later
// Única camada que fala com o núcleo (Tauri hoje; trocar aqui para usar Electron).
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type * as T from "./types";

export type * from "./types";

export const core = {
  config: () => invoke<T.AppConfig>("config_get"),
  saveConfig: (config: T.AppConfig) => invoke<void>("config_save", { config }),
  keymap: () => invoke<T.Keymap>("keymap_get"),
  setBinding: (action: string, combo: string | null) => invoke<T.Keymap>("keymap_set", { action, combo }),
  restoreKeymap: () => invoke<T.Keymap>("keymap_restore"),
  profiles: () => invoke<T.Profile[]>("profiles_list"),
  snippets: () => invoke<T.Snippet[]>("snippets_list"),
  saveSnippets: (snippets: T.Snippet[]) => invoke<void>("snippets_save", { snippets }),
  plugins: () => invoke<T.Plugin[]>("plugins_list"),
  approvePlugin: (id: string, approve: boolean) => invoke<T.Plugin[]>("plugin_approve", { id, approve }),
  sync: (direction: "enviar" | "receber") => invoke<string[]>("sync_run", { direction }),
  vaultStatus: () => invoke<string>("vault_status"),
  unlockVault: (password: string) => invoke<string>("vault_unlock", { password }),
  appInfo: () => invoke<T.AppInfo>("app_info"),

  openSession(id: string, target: T.Target, cols: number, rows: number, onData: (bytes: Uint8Array) => void) {
    const channel = new Channel<ArrayBuffer>();
    channel.onmessage = (buffer) => onData(new Uint8Array(buffer));
    return invoke<{ os: string; os_version: string }>("session_open", { id, target, cols, rows, onData: channel });
  },
  write: (id: string, data: string) => invoke<void>("session_write", { id, data }),
  resize: (id: string, cols: number, rows: number) => invoke<void>("session_resize", { id, cols, rows }),
  closeSession: (id: string) => invoke<void>("session_close", { id }),
  isBusy: (id: string) => invoke<boolean>("session_busy", { id }),
  onSessionExit: (handler: (id: string, code: number | null) => void) =>
    listen<{ id: string; code: number | null }>("session-exit", (e) => handler(e.payload.id, e.payload.code)),
  onConfigChanged: (handler: (file: string) => void) => listen<string>("config-changed", (e) => handler(e.payload)),

  startRecording: (id: string, cols: number, rows: number) => invoke<string>("recording_start", { id, cols, rows }),
  stopRecording: (id: string) => invoke<void>("recording_stop", { id }),
  recordings: () => invoke<T.RecordingInfo[]>("recordings_list"),
  recording: (name: string) => invoke<T.Recording>("recording_read", { name }),
  deleteRecording: (name: string) => invoke<void>("recording_delete", { name }),

  hosts: () => invoke<T.Host[]>("hosts_list"),
  saveHost: (host: T.Host, secret?: string) => invoke<T.Host[]>("host_save", { host, secret }),
  deleteHost: (id: string) => invoke<T.Host[]>("host_delete", { id }),
  importHosts: (kind: string, path?: string) => invoke<number>("hosts_import", { kind, path }),
  testHost: (host: T.Host, secret?: string) => invoke<{ os: string; version: string }>("ssh_test", { host, secret }),
  trustHost: (host: string, port: number, key: string) => invoke<void>("ssh_trust", { host, port, key }),
  disconnect: (host: string) => invoke<void>("ssh_disconnect", { host }),
  connections: () => invoke<T.Connection[]>("connections"),
  sftpList: (host: string, path: string) => invoke<{ path: string; entries: T.Entry[] }>("sftp_list", { host, path }),
  sftpTransfer: (host: string, upload: boolean, local: string, remote: string) =>
    invoke<number>("sftp_transfer", { host, upload, local, remote }),
  sftpChange: (host: string, action: string, path: string, target?: string) =>
    invoke<void>("sftp_change", { host, action, path, target }),
  openTunnel: (host: string, spec: T.TunnelSpec) => invoke<number>("tunnel_open", { host, spec }),
  tunnels: () => invoke<T.TunnelInfo[]>("tunnels"),
  closeTunnel: (id: number) => invoke<void>("tunnel_close", { id }),

  containers: (context: string) => invoke<T.Container[]>("docker_containers", { context }),
  containerAction: (context: string, id: string, action: string) => invoke<void>("docker_action", { context, id, action }),
  async containerLogs(context: string, id: string, follow: boolean, onLine: (line: string) => void) {
    const channel = new Channel<string>();
    channel.onmessage = onLine;
    const stream = await invoke<number>("docker_logs", { context, id, follow, onLine: channel });
    return () => void invoke("docker_logs_stop", { stream });
  },
  containerStats: (context: string, id: string) => invoke<T.Stats>("docker_stats", { context, id }),
  containerInspect: (context: string, id: string) => invoke<Record<string, any>>("docker_inspect", { context, id }),
  containerFiles: (context: string, id: string, path: string) => invoke<string>("docker_files", { context, id, path }),
  containerCopy: (context: string, id: string, upload: boolean, local: string, remote: string) =>
    invoke<void>("docker_copy", { context, id, upload, local, remote }),
  dockerResources: (context: string, kind: "images" | "volumes" | "networks") =>
    invoke<Record<string, any>[]>("docker_resources", { context, kind }),
  pods: (context: string) => invoke<T.Pod[]>("kube_pods", { context }),

  collections: (workspace: string) => invoke<T.Collection[]>("collections_list", { workspace }),
  saveCollection: (workspace: string, collection: T.Collection) =>
    invoke<number>("collection_save", { workspace, collection }),
  deleteCollection: (workspace: string, name: string) => invoke<void>("collection_delete", { workspace, name }),
  importCollection: (workspace: string, content: string, name: string) =>
    invoke<{ name: string; requests: number; secrets: number; warnings: string[] }>("collection_import", { workspace, content, name }),
  environments: (workspace: string) => invoke<T.Environment[]>("environments_list", { workspace }),
  saveEnvironment: (workspace: string, environment: T.Environment) =>
    invoke<T.Environment[]>("environment_save", { workspace, environment }),
  deleteEnvironment: (workspace: string, name: string) =>
    invoke<T.Environment[]>("environment_delete", { workspace, name }),
  setVariable: (workspace: string, environment: string, variable: T.Variable) =>
    invoke<void>("environment_set_variable", { workspace, environment, variable }),
  previewRequest: (workspace: string, environment: string, request: T.HttpRequest) =>
    invoke<{ url: string; missing: string[] }>("http_preview", { workspace, environment, request }),
  sendRequest: (id: number, workspace: string, environment: string, request: T.HttpRequest, route: string, confirmation?: string) =>
    invoke<T.HttpResponse>("http_send", { id, workspace, environment, request, route, confirmation }),
  cancelRequest: (id: number) => invoke<void>("http_cancel", { id }),
  generateCode: (workspace: string, environment: string, request: T.HttpRequest, language: string, resolve: boolean) =>
    invoke<string>("http_codegen", { workspace, environment, request, language, resolve }),
  readImport: (path: string) => invoke<string>("read_import", { path }),
  parseCurl: (command: string) => invoke<T.HttpRequest>("curl_parse", { command }),

  addHistory: (host: string, command: string, code: number) => invoke<void>("history_add", { host, command, code }),
  history: (source: string, query: string) => invoke<T.Item[]>("history_list", { source, query }),
  search: (meaning: boolean, query: string, filter: T.Filter) => invoke<T.Hit[]>("search", { meaning, query, filter }),
  dataUsage: () => invoke<[{ items: number; vectors: number; bytes: number }, boolean]>("data_usage"),
  clearData: () => invoke<void>("data_clear"),
  exportData: (path: string) => invoke<number>("data_export", { path }),
  reindex: () => invoke<void>("data_reindex"),
  enableModel: () => invoke<void>("model_enable"),
};

export const system = {
  minimize: () => getCurrentWindow().minimize(),
  toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  closeWindow: () => getCurrentWindow().close(),
  async toggleFullscreen() {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  },
  copy: (text: string) => writeText(text),
  paste: () => readText(),
  openUrl: (url: string) => openUrl(url),
  /** Arquivos arrastados de fora para a janela. */
  onFileDrop: (handler: (paths: string[]) => void) =>
    getCurrentWebview().onDragDropEvent((e) => e.payload.type === "drop" && handler(e.payload.paths)),
  pickFile: async (title: string) => (await open({ title, multiple: false, directory: false })) as string | null,
  pickFolder: async (title: string) => (await open({ title, directory: true })) as string | null,
  saveAs: (title: string, defaultPath: string) => save({ title, defaultPath }),
};
