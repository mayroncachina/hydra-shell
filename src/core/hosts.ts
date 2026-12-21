// SPDX-License-Identifier: GPL-3.0-or-later
// Conexões SSH salvas (hosts.toml + ~/.ssh/config). Sem segredos: ficam só no núcleo.
import { invoke } from "@tauri-apps/api/core";

/** Para onde conectar: só endereço e nomes. */
export interface SshTarget {
  host: string;
  port?: number | null;
  user?: string | null;
  identityFile?: string | null;
}

export interface Host {
  id: string;
  name: string;
  group: string;
  address: string;
  port: number | null;
  user: string;
  identityFile: string;
  jump: string;
  os: string;
  /** "hydra" (hosts.toml, editável) ou "ssh_config" (só leitura). */
  source: "hydra" | "ssh_config";
}

export interface HostList {
  hosts: Host[];
  errors: string[];
}

export function listHosts(): Promise<HostList> {
  return invoke<HostList>("list_hosts");
}

export function saveHost(host: Host): Promise<Host> {
  return invoke<Host>("save_host", { host });
}

export function deleteHost(id: string): Promise<void> {
  return invoke("delete_host", { id });
}

export function emptyHost(): Host {
  return {
    id: "",
    name: "",
    group: "",
    address: "",
    port: null,
    user: "",
    identityFile: "",
    jump: "",
    os: "",
    source: "hydra",
  };
}

export function hostTarget(host: Host): SshTarget {
  return {
    host: host.address,
    port: host.port,
    user: host.user || null,
    identityFile: host.identityFile || null,
  };
}

/** `usuario@host` (com `:porta` se não for a 22). */
export function targetLabel(target: SshTarget): string {
  const user = target.user ? `${target.user}@` : "";
  const port = target.port && target.port !== 22 ? `:${target.port}` : "";
  return `${user}${target.host}${port}`;
}

/**
 * Entende o que se digita na conexão rápida, como no comando `ssh`:
 * `deploy@10.0.2.15 -p 2222 -i ~/.ssh/id_ed25519`, `ssh host:2222`, `-l usuario host`.
 * Devolve null enquanto não houver um host.
 */
export function parseSshCommand(text: string): SshTarget | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words[0] === "ssh") words.shift();
  const target: SshTarget = { host: "" };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = () => words[++i] ?? "";
    if (word === "-p") {
      const port = Number(next());
      if (Number.isInteger(port) && port > 0 && port < 65536) target.port = port;
    } else if (word === "-i") {
      target.identityFile = next() || null;
    } else if (word === "-l") {
      target.user = next() || null;
    } else if (word.startsWith("-")) {
      // Outras opções do ssh ainda não são usadas; as que levam valor pulam o valor.
      if (/^-[bcDEeFIJLmOoQRSWw]$/.test(word)) next();
    } else if (!target.host) {
      let rest = word;
      const at = rest.lastIndexOf("@");
      if (at > 0) {
        target.user = rest.slice(0, at);
        rest = rest.slice(at + 1);
      }
      // host:porta (sem confundir com IPv6, que tem vários ":").
      const colon = rest.lastIndexOf(":");
      if (colon > 0 && rest.indexOf(":") === colon) {
        const port = Number(rest.slice(colon + 1));
        if (Number.isInteger(port) && port > 0 && port < 65536) {
          target.port = port;
          rest = rest.slice(0, colon);
        }
      }
      target.host = rest.replace(/^\[|\]$/g, "");
    }
  }
  return target.host ? target : null;
}
