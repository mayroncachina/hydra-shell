// SPDX-License-Identifier: GPL-3.0-or-later
export { appWindow } from "./window";
export { listShells, onShellsChanged, openSession } from "./session";
export type { ConnectionState, RemoteInfo, ShellProfile, TerminalSession } from "./session";
export {
  getSettings,
  onSettingsChanged,
  nerdFonts,
  openConfigFolder,
  openShortcutsFile,
  resetShortcuts,
  setConfigValue,
  setShortcut,
  setTheme,
} from "./settings";
export { loadWorkspace, saveWorkspace } from "./workspace";
export type { HttpConfig, Settings } from "./settings";
export {
  deleteHost,
  emptyHost,
  hostTarget,
  listHosts,
  parseSshCommand,
  saveHost,
  targetLabel,
  testSshConnection,
} from "./hosts";
export type { Host, HostList, SshTarget, SshTestResult } from "./hosts";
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
export { addHistory, clearHistory, listHistory, removeHistory, setHistoryFavorite } from "./history";
export type { HistoryEntry } from "./history";
export {
  cancelSemantic,
  clearSearchIndex,
  disableSemantic,
  enableSemantic,
  exportSearch,
  reindexSearch,
  search,
  semanticStatus,
} from "./search";
export type { SearchDoc, SearchFilter, SearchHit, SearchResult, SemanticStatus } from "./search";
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
export {
  localHome,
  localList,
  localMkdir,
  localRename,
  onTransferProgress,
  sftpCancel,
  sftpList,
  sftpMkdir,
  sftpOpen,
  sftpRemove,
  sftpRename,
  sftpTransfer,
} from "./sftp";
export type { RemoteFile, TransferProgress } from "./sftp";
export { tunnelList, tunnelStart, tunnelStop } from "./tunnels";
export type { TunnelInfo, TunnelKind } from "./tunnels";
export {
  recordingDelete,
  recordingExport,
  recordingList,
  recordingMark,
  recordingRead,
  recordingStart,
  recordingStop,
} from "./recordings";
export type { Cast, CastEvent, RecordingInfo } from "./recordings";
export { SERIAL_BAUDS, serialPorts } from "./serial";
export type { SerialOptions, SerialPortInfo } from "./serial";
export { aiCheck, aiExplain, aiSetKey, aiStatus, aiSuggest } from "./ai";
export type { AiProvider, AiStatus, AiSuggestion } from "./ai";
export {
  onSynced,
  syncDisable,
  syncEnable,
  syncExport,
  syncImport,
  syncNow,
  syncRemoveDevice,
  syncSetItem,
  syncStatus,
  syncCloudFolders,
} from "./sync";
export type { CloudFolder, SyncDevice, SyncItem, SyncMode, SyncOutcome, SyncStatus } from "./sync";
export { aboutInfo, checkUpdates, diagnostics } from "./about";
export type { AboutInfo, UpdateCheck } from "./about";
export { pickFile, pickFolder, pickSavePath } from "./dialog";
export { listSnippets, markSnippetUsed, removeSnippet, saveSnippet } from "./snippets";
export type { Snippet } from "./snippets";
export { CUSTOM_PREFIX, importIcon, removeIcon, useCustomIcons } from "./icons";
export type { CustomIcon } from "./icons";
