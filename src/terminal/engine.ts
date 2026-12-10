// SPDX-License-Identifier: GPL-3.0-or-later
// Os terminais vivem fora do React, para trocar de aba ou dividir sem perder o conteúdo.
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type IMarker, type ITheme } from "@xterm/xterm";
import { core, system, type SshError } from "../core";
import { decodeBase64, errorText } from "../lib/text";
import { useApp } from "../store/app";
import { TERMINAL_THEMES } from "../theme/themes";
import { sessionsOf } from "../lib/panes";
import { emitOutput } from "./hooks";

export interface Command { command: string; code: number; marker: IMarker; end: number; ms: number }

export interface Handle {
  term: Terminal;
  element: HTMLDivElement;
  search: SearchAddon;
  fit: () => void;
  commands: Command[];
  onCommands: Set<() => void>;
}

const handles = new Map<string, Handle>();
export const getHandle = (id: string) => handles.get(id);

export let pluginTheme: ITheme | null = null;

function options() {
  const { config } = useApp.getState();
  const look = config?.aparencia;
  const cursor = ({ bloco: "block", barra: "bar", sublinhado: "underline" } as const)[look?.cursor as "bloco"] ?? "block";
  return {
    fontFamily: `"${look?.fonte ?? "JetBrains Mono"}", "JetBrains Mono", monospace`,
    fontSize: look?.tamanho_fonte ?? 13,
    cursorStyle: cursor,
    scrollback: config?.terminal.scrollback ?? 10000,
    theme: pluginTheme ?? TERMINAL_THEMES[look?.tema ?? ""] ?? TERMINAL_THEMES["hydra-escuro"],
  };
}

export function applyOptions(theme?: ITheme | null) {
  if (theme !== undefined) pluginTheme = theme;
  for (const handle of handles.values()) {
    Object.assign(handle.term.options, options());
    handle.fit();
  }
}

/** Envia o que foi digitado; no modo broadcast, para todos os painéis da aba. */
export function sendInput(id: string, data: string) {
  const { broadcast, tabs } = useApp.getState();
  const tab = broadcast ? tabs.find((t) => sessionsOf(t.root).includes(id)) : undefined;
  for (const target of tab ? sessionsOf(tab.root) : [id]) {
    core.write(target, data).catch(() => {});
  }
}

export function outputOf(id: string, command: Command): string {
  const handle = handles.get(id);
  if (!handle || command.marker.line < 0) return "";
  const buffer = handle.term.buffer.active;
  const lines: string[] = [];
  for (let y = command.marker.line + 1; y < command.end && y < buffer.length; y++) {
    lines.push(buffer.getLine(y)?.translateToString(true) ?? "");
  }
  return lines.join("\n").trimEnd();
}

/** Marcas ✓ ✕ na margem, a partir dos avisos OSC 133 do shell. */
function trackCommands(id: string, handle: Handle) {
  const { term } = handle;
  let pending: { marker: IMarker; started: number } | null = null;
  let text = "";
  term.parser.registerOscHandler(6973, (data) => {
    try {
      text = decodeBase64(data);
    } catch {
      text = "";
    }
    return true;
  });
  term.parser.registerOscHandler(7, (data) => {
    const path = data.match(/^file:\/\/[^/]*(\/.*)$/)?.[1];
    if (path) useApp.getState().patchSession(id, { cwd: path });
    return true;
  });
  term.parser.registerOscHandler(133, (data) => {
    const [kind, value] = data.split(";");
    if (kind === "C") {
      const marker = term.registerMarker(-1);
      if (marker) pending = { marker, started: Date.now() };
      useApp.getState().patchSession(id, { running: true });
    } else if (kind === "D") {
      const code = Number(value ?? 0);
      if (pending) {
        const command: Command = {
          command: text,
          code,
          marker: pending.marker,
          end: term.buffer.active.baseY + term.buffer.active.cursorY,
          ms: Date.now() - pending.started,
        };
        handle.commands.push(command);
        if (handle.commands.length > 500) handle.commands.shift();
        const decoration = term.registerDecoration({ marker: command.marker, x: 0, width: 1 });
        decoration?.onRender((el) => {
          // acrescentar, nunca substituir: a classe do xterm é quem posiciona a marca
          el.classList.add("mark", code === 0 ? "ok" : "fail");
          el.textContent = code === 0 ? "✓" : "✕";
          el.title = code === 0 ? "Comando concluído" : `Código de saída ${code}`;
        });
        useApp.getState().patchSession(id, { running: false, lastExit: code });
        handle.onCommands.forEach((f) => f());
      }
      if (text) {
        const session = useApp.getState().sessions[id];
        const host = session?.target.kind === "ssh" ? session.target.host : "local";
        core.addHistory(host, text, code).catch(() => {});
      }
      pending = null;
      text = "";
    }
    return true;
  });
}

function connect(id: string, handle: Handle, retry?: number) {
  const { term } = handle;
  const app = useApp.getState();
  const session = app.sessions[id];
  if (!session) return;
  const target = session.target;
  const decoder = new TextDecoder();
  core
    .openSession(id, target, term.cols, term.rows, (data) => {
      term.write(data);
      emitOutput(id, () => decoder.decode(data, { stream: true }));
    })
    .then((opened) => {
      const host = target.kind === "ssh" ? app.hosts.find((h) => h.id === target.host) : undefined;
      const icon = host?.icone || opened.os || session.icon;
      useApp.getState().patchSession(id, { status: "ready", icon, version: opened.os_version });
      const tab = useApp.getState().tabs.find((t) => t.focus === id);
      if (tab && (!host?.icone || !tab.icon)) useApp.getState().updateTab(tab.id, { icon });
      if (target.kind === "ssh") void core.hosts().then((hosts) => useApp.setState({ hosts }));
      // o terminal pode ter mudado de tamanho enquanto conectava
      void core.resize(id, term.cols, term.rows);
    })
    .catch((error: SshError | string) => {
      if (!useApp.getState().sessions[id]) return;
      // na reconexão, falha de rede tenta de novo; o resto precisa da pessoa
      if (retry !== undefined && (typeof error !== "object" || error.tipo === "other")) {
        void reconnectLost(id, retry + 1);
        return;
      }
      useApp.getState().patchSession(id, { status: "error" });
      handleOpenError(id, error);
    });
}

const RETRY_SECONDS = [2, 5, 15];

/** Conexão SSH que caiu: reconecta no mesmo painel, sem apagar o que está na tela. */
export async function reconnectLost(id: string, attempt = 0) {
  const handle = handles.get(id);
  if (!handle || !useApp.getState().sessions[id]) return;
  const say = (text: string) => handle.term.write(`\r\n\x1b[33m${text}\x1b[0m\r\n`);
  const wait = RETRY_SECONDS[attempt];
  if (wait === undefined) {
    useApp.getState().patchSession(id, { status: "exited" });
    say("Não foi possível reconectar.");
    return;
  }
  useApp.getState().patchSession(id, { status: "connecting", running: false });
  say(`Conexão perdida. Tentando de novo em ${wait} s…`);
  await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  if (!handles.has(id)) return;
  await core.closeSession(id).catch(() => {});
  connect(id, handle, attempt);
}

function handleOpenError(id: string, error: SshError | string) {
  const app = useApp.getState();
  const target = app.sessions[id]?.target;
  const term = handles.get(id)?.term;
  const say = (text: string) => term?.write(`\r\n\x1b[31m${text.replace(/\n/g, "\r\n")}\x1b[0m\r\n`);
  const kind = typeof error === "object" ? error.tipo : "other";
  if (typeof error === "object" && error.tipo === "unknown_host") {
    say(`Servidor desconhecido: ${error.host}:${error.port}\n${error.fingerprint}`);
    app.show({
      type: "confirm",
      title: "Confiar neste servidor?",
      message: `Primeira conexão com ${error.host}:${error.port}. Compare a impressão digital com a informada por quem administra o servidor:\n\n${error.fingerprint}`,
      action: "Confiar e conectar",
      onConfirm: () => void core.trustHost(error.host, error.port, error.key).then(() => useApp.getState().reconnect(id)),
    });
  } else if (typeof error === "object" && error.tipo === "host_key_changed") {
    say(`ATENÇÃO: a chave do servidor ${error.host} mudou.\n${error.fingerprint}\nA conexão foi bloqueada. Se a troca é esperada, apague a linha ${error.line} do arquivo ~/.ssh/known_hosts.`);
  } else if ((kind === "secret_needed" || kind === "auth_failed") && target?.kind === "ssh") {
    say("Autenticação necessária.");
    app.show({
      type: "prompt",
      title: "Autenticação",
      label: `Senha ou frase da chave de ${target.host}`,
      secret: true,
      onSubmit: (secret) => useApp.getState().reconnect(id, { ...target, secret }),
    });
  } else {
    say(`Não foi possível abrir: ${errorText(error)}`);
  }
}

export function ensureTerminal(id: string): Handle {
  const existing = handles.get(id);
  if (existing) return existing;
  const element = document.createElement("div");
  element.className = "xterm-host";
  const term = new Terminal({ ...options(), allowProposedApi: true, cursorBlink: true });
  const fitter = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fitter);
  term.loadAddon(search);
  term.loadAddon(new WebLinksAddon((_, uri) => void system.openUrl(uri)));
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  const handle: Handle = {
    term,
    element,
    search,
    commands: [],
    onCommands: new Set(),
    fit: () => {
      if (element.isConnected && element.clientWidth > 0 && element.clientHeight > 0) fitter.fit();
    },
  };
  handles.set(id, handle);
  trackCommands(id, handle);

  let opened = false;
  const observer = new ResizeObserver(() => {
    if (!element.isConnected || element.clientWidth === 0) return;
    if (!opened) {
      opened = true;
      term.open(element);
      if (useApp.getState().config?.terminal.webgl !== false) {
        try {
          const webgl = new WebglAddon();
          // Sem WebGL o xterm volta sozinho para o renderizador DOM.
          webgl.onContextLoss(() => webgl.dispose());
          term.loadAddon(webgl);
        } catch (e) {
          console.warn("WebGL indisponível", e);
        }
      }
      handle.fit();
      connect(id, handle);
    }
    handle.fit();
  });
  observer.observe(element);

  term.onData((data) => sendInput(id, data));
  term.onResize(({ cols, rows }) => void core.resize(id, cols, rows));
  term.onSelectionChange(() => {
    if (useApp.getState().config?.terminal.copiar_ao_selecionar && term.hasSelection()) {
      void system.copy(term.getSelection());
    }
  });
  term.onTitleChange((title) => {
    const app = useApp.getState();
    const tab = app.tabs.find((t) => t.focus === id);
    const session = app.sessions[id];
    // Só quando o usuário pediu "deixar o programa mudar o título".
    if (tab && session && localStorage.getItem(`osc-title:${tab.id}`) === "1") app.updateTab(tab.id, { title });
  });
  return handle;
}

export function disposeTerminal(id: string) {
  const handle = handles.get(id);
  if (!handle) return;
  handles.delete(id);
  handle.term.dispose();
  handle.element.remove();
}

// Limpa terminais de sessões que deixaram de existir.
useApp.subscribe((state, previous) => {
  if (state.sessions === previous.sessions) return;
  for (const id of Object.keys(previous.sessions)) {
    if (!state.sessions[id]) disposeTerminal(id);
  }
});
