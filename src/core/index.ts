// SPDX-License-Identifier: GPL-3.0-or-later
export { appWindow } from "./window";
export { listShells, openSession } from "./session";
export type {
  ConnectionState,
  RemoteInfo,
  ShellProfile,
  TerminalSession,
} from "./session";
export { getSettings, onSettingsChanged, setTheme } from "./settings";
export { loadWorkspace, saveWorkspace } from "./workspace";
export type { Settings } from "./settings";
export {
  deleteHost,
  emptyHost,
  hostTarget,
  listHosts,
  parseSshCommand,
  saveHost,
  targetLabel,
} from "./hosts";
export type { Host, HostList, SshTarget } from "./hosts";
export {
  containerAction,
  containerStats,
  downloadFile,
  envValue,
  inspectContainer,
  listContainers,
  listFiles,
  listResources,
  openPort,
  publishedPorts,
  resourceAction,
  uploadFile,
} from "./docker";
export type {
  Container,
  ContainerAction,
  ContainerInspect,
  ContainerStats,
  DockerContext,
  DockerRow,
  DockerSession,
  FileEntry,
  ResourceAction,
  ResourceKind,
} from "./docker";
export {
  addHistory,
  clearHistory,
  listHistory,
  removeHistory,
  setHistoryFavorite,
} from "./history";
export type { HistoryEntry } from "./history";
export {
  cancelSemantic,
  clearSearchIndex,
  disableSemantic,
  enableSemantic,
  search,
  semanticStatus,
} from "./search";
export type {
  SearchDoc,
  SearchFilter,
  SearchHit,
  SearchResult,
  SemanticStatus,
} from "./search";
export {
  listPlugins,
  openPluginsFolder,
  PERMISSION_LABEL,
  pluginDataDelete,
  pluginDataList,
  pluginDataRead,
  pluginDataWrite,
  pluginFetch,
  setPluginEnabled,
} from "./plugins";
export type { PluginInfo, PluginTheme } from "./plugins";
