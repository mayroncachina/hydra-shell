// SPDX-License-Identifier: GPL-3.0-or-later
// Túneis pela conexão SSH de uma aba: local, remoto e SOCKS.
import { invoke } from "@tauri-apps/api/core";

export type TunnelKind = "local" | "remoto" | "socks";

export interface TunnelInfo {
  id: number;
  kind: TunnelKind;
  sessionId: string;
  bindHost: string;
  bindPort: number;
  destHost: string;
  destPort: number;
  lan: boolean;
  /** Bytes que chegaram a este computador. */
  down: number;
  up: number;
  /** Conexões abertas agora. */
  open: number;
  total: number;
}

export const tunnelStart = (
  sessionId: string,
  kind: TunnelKind,
  bindPort: number,
  destHost: string,
  destPort: number,
  lan: boolean,
) => invoke<TunnelInfo>("tunnel_start", { sessionId, kind, bindPort, destHost, destPort, lan });
export const tunnelStop = (id: number) => invoke<void>("tunnel_stop", { id });
export const tunnelList = () => invoke<TunnelInfo[]>("tunnel_list");
