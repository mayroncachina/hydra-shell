// SPDX-License-Identifier: GPL-3.0-or-later
// Modo de medição de desempenho (só com HYDRA_BENCH_OUT definido).
import { invoke } from "@tauri-apps/api/core";

export interface BenchSettings {
  out: string;
  renderer: "webgl" | "dom" | string;
  shell: string | null;
}

export interface AppStats {
  cpuPercent: number;
  memoryMb: number;
  processes: number;
  cores: number;
}

export const getBenchSettings = () => invoke<BenchSettings | null>("bench_settings");
export const appStats = () => invoke<AppStats>("app_stats");
export const benchFinish = (report: unknown) => invoke("bench_finish", { report });
