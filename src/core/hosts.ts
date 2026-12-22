// SPDX-License-Identifier: GPL-3.0-or-later
// Conexões SSH salvas (hosts.toml + ~/.ssh/config). Sem segredos: ficam só no núcleo.
import { invoke } from "@tauri-apps/api/core";

/** Para onde conectar: só endereço e nomes. */
export interface SshTarget {
  host: string;
  port?: number | null;
  user?: string | null;
  identityFile?: string | null;
  /** Servidor por onde passar antes (ProxyJump). */
  jump?: SshTarget | null;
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
  osVersion: string;
  /** Ícone escolhido à mão; vazio = automático (o do sistema detectado). */
  icon: string;
  /** Nome da aba ao abrir (aceita {usuario}, {host}, {pasta}, {programa}, {so}); vazio = o de sempre. */
  tabName: string;
  /** Cor da aba ("#rrggbb"); vazio = sem cor. */
  color: string;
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
    osVersion: "",
    icon: "",
    tabName: "",
    color: "",
    source: "hydra",
  };
}

/**
 * Para onde conectar, com os saltos resolvidos. `jump` pode ser o nome (ou id) de
 * outra conexão, `usuario@host:porta`, ou uma lista separada por vírgulas, como
 * no ProxyJump do OpenSSH (o primeiro da lista é o primeiro a conectar).
 */
export function hostTarget(host: Host, hosts: Host[] = [], depth = 0): SshTarget {
  return {
    host: host.address,
    port: host.port,
    user: host.user || null,
    identityFile: host.identityFile || null,
    jump: resolveJump(host.jump, hosts, depth),
  };
}

export function resolveJump(jump: string, hosts: Host[], depth = 0): SshTarget | null {
  const parts = jump
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && p.toLowerCase() !== "none");
  if (!parts.length || depth > 8) return null;
  let chain: SshTarget | null = null;
  for (const part of parts) {
    const saved = hosts.find((h) => h.id === part || h.name === part);
    const hop = saved ? hostTarget(saved, hosts, depth + 1) : parseSshCommand(part);
    if (!hop) continue;
    // O salto anterior da lista vem antes deste (e depois dos saltos do próprio host).
    chain = chain ? { ...hop, jump: appendJump(hop.jump ?? null, chain) } : hop;
  }
  return chain;
}

/** Põe `first` no fim da cadeia de saltos de `target` (o mais de fora). */
function appendJump(target: SshTarget | null, first: SshTarget): SshTarget {
  if (!target) return first;
  return { ...target, jump: appendJump(target.jump ?? null, first) };
}

/** `usuario@host` (com `:porta` se não for a 22). */
export function targetLabel(target: SshTarget): string {
  const user = target.user ? `${target.user}@` : "";
  const port = target.port && target.port !== 22 ? `:${target.port}` : "";
  return `${user}${target.host}${port}`;
}

/**
 * Entende o que se digita na conexão rápida, como no comando `ssh`:
 * `deploy@10.0.2.15 -p 2222 -i ~/.ssh/id_ed25519`, `ssh host:2222`, `-l usuario host`,
 * `-J bastiao@salto host`.
 * Devolve null enquanto não houver um host.
 */
export function parseSshCommand(text: string, hosts: Host[] = []): SshTarget | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words[0] === "ssh") words.shift();
  const target: SshTarget = { host: "" };
  let jumpText = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = () => words[++i] ?? "";
    if (word === "-p") {
      const port = Number(next());
      if (Number.isInteger(port) && port > 0 && port < 65536) target.port = port;
    } else if (word === "-i") {
      target.identityFile = next() || null;
    } else if (word === "-J") {
      jumpText = next();
    } else if (word === "-l") {
      target.user = next() || null;
    } else if (word.startsWith("-")) {
      // Outras opções do ssh ainda não são usadas; as que levam valor pulam o valor.
      if (/^-[bcDEeFILmOoQRSWw]$/.test(word)) next();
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
  if (jumpText) target.jump = resolveJump(jumpText, hosts);
  return target.host ? target : null;
}

/** Resultado do botão "Testar conexão". */
export interface SshTestResult {
  ok: boolean;
  message: string;
  /** O que a conexão escreveu, para ver os detalhes. */
  detail: string;
  millis: number;
  info: { os: string; osVersion: string; docker: boolean } | null;
}

/** Conecta e autentica sem abrir terminal. Não pergunta nada: diz o que faltou. */
export function testSshConnection(target: SshTarget): Promise<SshTestResult> {
  return invoke<SshTestResult>("test_ssh_connection", { target });
}
