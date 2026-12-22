// SPDX-License-Identifier: GPL-3.0-or-later
// Arquivos: SFTP pela conexão SSH já aberta na aba, e a lista de pastas deste computador.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface RemoteFile {
  name: string;
  dir: boolean;
  link: boolean;
  size: number;
  /** Segundos desde 1970. */
  modified: number | null;
  /** `drwxr-xr-x` no servidor; `d----`/`-a---` no Windows. */
  mode: string;
}

export interface TransferProgress {
  id: number;
  state: "contando" | "copiando" | "concluido" | "erro" | "cancelado";
  done: number;
  total: number;
  files: number;
  totalFiles: number;
  current: string;
  error: string | null;
}

/** Abre o SFTP da aba e devolve a pasta do usuário no servidor. */
export const sftpOpen = (sessionId: string) => invoke<string>("sftp_open", { sessionId });
export const sftpList = (sessionId: string, path: string) => invoke<RemoteFile[]>("sftp_list", { sessionId, path });
export const sftpMkdir = (sessionId: string, path: string) => invoke<void>("sftp_mkdir", { sessionId, path });
export const sftpRename = (sessionId: string, from: string, to: string) =>
  invoke<void>("sftp_rename", { sessionId, from, to });
/** Apaga no servidor, com tudo dentro se for pasta. */
export const sftpRemove = (sessionId: string, path: string) => invoke<void>("sftp_remove", { sessionId, path });
/** Envia (`upload`) ou baixa. Devolve o id da transferência. */
export const sftpTransfer = (sessionId: string, upload: boolean, sources: string[], targetDir: string) =>
  invoke<number>("sftp_transfer", { sessionId, upload, sources, targetDir });
export const sftpCancel = (id: number) => invoke<void>("sftp_cancel", { id });
export const onTransferProgress = (handler: (p: TransferProgress) => void): Promise<UnlistenFn> =>
  listen<TransferProgress>("sftp:progresso", (e) => handler(e.payload));

export const localHome = () => invoke<string>("local_home");
/** Caminho vazio no Windows lista as unidades (C:\, D:\…). */
export const localList = (path: string) => invoke<RemoteFile[]>("local_list", { path });
export const localMkdir = (path: string) => invoke<void>("local_mkdir", { path });
export const localRename = (from: string, to: string) => invoke<void>("local_rename", { from, to });
