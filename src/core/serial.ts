// SPDX-License-Identifier: GPL-3.0-or-later
// Conexão serial (COM3, /dev/ttyUSB0): o núcleo abre a porta; a aba usa o mesmo terminal.
import { invoke } from "@tauri-apps/api/core";

export interface SerialOptions {
  port: string;
  baud: number;
  dataBits: 5 | 6 | 7 | 8;
  parity: "nenhuma" | "par" | "impar";
  stopBits: 1 | 2;
  flow: "nenhum" | "hardware" | "software";
  /** O que o Enter manda. */
  enter: "cr" | "crlf" | "lf";
  /** Mostrar o que se digita (aparelhos que não devolvem o eco). */
  echo: boolean;
}

export interface SerialPortInfo {
  name: string;
  description: string;
}

export const SERIAL_BAUDS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

export function serialPorts(): Promise<SerialPortInfo[]> {
  return invoke<SerialPortInfo[]>("serial_ports");
}
