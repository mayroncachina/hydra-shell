// SPDX-License-Identifier: GPL-3.0-or-later
// Roda cada plugin num iframe isolado: `sandbox="allow-scripts"` sem `allow-same-origin`
// (origem opaca: sem acesso ao app, ao armazenamento nem ao núcleo) e CSP sem rede.
// O plugin só conversa por mensagens, e o host confere a permissão de cada pedido.
import type { PluginInfo } from "../core";

export interface PluginCommand {
  plugin: string;
  pluginName: string;
  id: string;
  label: string;
}

export interface HostCallbacks {
  notify: (plugin: PluginInfo, text: string) => void;
  writeTerminal: (plugin: PluginInfo, text: string) => void;
  commandsChanged: (commands: PluginCommand[]) => void;
  log: (plugin: PluginInfo, text: string) => void;
}

/** A API que o plugin vê como `hydra`. Roda dentro do iframe. */
const SHIM = `
(() => {
  const handlers = new Map();
  const listeners = new Map();
  const post = (msg) => parent.postMessage(msg, "*");
  const hydra = {
    notify: (text) => post({ t: "notify", text: String(text) }),
    commands: {
      register: (id, label, run) => {
        handlers.set(String(id), run);
        post({ t: "command.register", id: String(id), label: String(label) });
      },
    },
    terminal: { write: (text) => post({ t: "terminal.write", text: String(text) }) },
    on: (event, cb) => {
      const list = listeners.get(event) || [];
      list.push(cb);
      listeners.set(event, list);
      post({ t: "subscribe", event: String(event) });
    },
    log: (...args) => post({ t: "log", text: args.map(String).join(" ") }),
  };
  window.addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data || {};
    try {
      if (m.t === "command.run") handlers.get(m.id)?.();
      if (m.t === "event") for (const cb of listeners.get(m.event) || []) cb(m.data);
    } catch (err) {
      post({ t: "log", text: "erro: " + (err && err.message ? err.message : String(err)) });
    }
  });
  window.addEventListener("error", (e) => post({ t: "log", text: "erro: " + e.message }));
  // O WebView injeta o objeto do núcleo também nos iframes. O núcleo não atende pedidos de um
  // frame sem origem (conferido); ainda assim tiramos do alcance o que der para tirar.
  try { delete window.__TAURI_INTERNALS__; } catch {}
  try { delete window.__TAURI__; } catch {}
  try { if (window.chrome) Object.defineProperty(window.chrome, "webview", { value: undefined }); } catch {}
  window.hydra = hydra;
})();
`;

/** Eventos que um plugin pode ouvir, e a permissão que cada um pede. */
const EVENT_PERMISSION: Record<string, string> = { comando: "sessoes" };

const escapeScript = (code: string) =>
  code.replace(/<\/script/gi, "<\\/script");

interface Running {
  info: PluginInfo;
  frame: HTMLIFrameElement;
  events: Set<string>;
}

export class PluginHost {
  private running = new Map<string, Running>();
  private commands: PluginCommand[] = [];
  private readonly onMessage = (e: MessageEvent) => this.handle(e);

  constructor(private readonly cb: HostCallbacks) {
    window.addEventListener("message", this.onMessage);
  }

  /** Liga os plugins com código e desliga os que saíram. */
  sync(plugins: PluginInfo[]) {
    const wanted = new Map(
      plugins.filter((p) => p.enabled && p.code).map((p) => [p.id, p]),
    );
    for (const [id, r] of this.running) {
      const next = wanted.get(id);
      if (!next || next.code !== r.info.code) this.stop(id);
    }
    for (const [id, info] of wanted)
      if (!this.running.has(id)) this.start(info);
    this.emitCommands();
  }

  /** Manda um evento para quem pediu e tem permissão. */
  emit(event: string, data: unknown) {
    const need = EVENT_PERMISSION[event];
    for (const r of this.running.values()) {
      if (!r.events.has(event) || (need && !r.info.approved.includes(need)))
        continue;
      r.frame.contentWindow?.postMessage({ t: "event", event, data }, "*");
    }
  }

  runCommand(plugin: string, id: string) {
    this.running
      .get(plugin)
      ?.frame.contentWindow?.postMessage({ t: "command.run", id }, "*");
  }

  dispose() {
    window.removeEventListener("message", this.onMessage);
    for (const id of [...this.running.keys()]) this.stop(id);
  }

  private start(info: PluginInfo) {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.display = "none";
    frame.title = `plugin ${info.id}`;
    frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
</head><body><script>${SHIM}</script><script>${escapeScript(info.code ?? "")}</script></body></html>`;
    document.body.appendChild(frame);
    this.running.set(info.id, { info, frame, events: new Set() });
  }

  private stop(id: string) {
    this.running.get(id)?.frame.remove();
    this.running.delete(id);
    this.commands = this.commands.filter((c) => c.plugin !== id);
  }

  private emitCommands() {
    this.cb.commandsChanged([...this.commands]);
  }

  private handle(e: MessageEvent) {
    const r = [...this.running.values()].find(
      (x) => x.frame.contentWindow === e.source,
    );
    if (!r) return;
    const m = (e.data ?? {}) as Record<string, unknown>;
    const text = typeof m.text === "string" ? m.text.slice(0, 2000) : "";
    const can = (perm: string) => {
      if (r.info.approved.includes(perm)) return true;
      this.cb.log(r.info, `pedido negado: precisa da permissão "${perm}"`);
      return false;
    };
    switch (m.t) {
      case "notify":
        if (can("notificacoes")) this.cb.notify(r.info, text);
        break;
      case "terminal.write":
        if (can("sessoes")) this.cb.writeTerminal(r.info, text);
        break;
      case "subscribe": {
        const event = String(m.event);
        const need = EVENT_PERMISSION[event];
        if (!(event in EVENT_PERMISSION))
          this.cb.log(r.info, `evento desconhecido: ${event}`);
        else if (!need || can(need)) r.events.add(event);
        break;
      }
      case "command.register": {
        const id = String(m.id).slice(0, 80);
        const label = String(m.label).slice(0, 120);
        if (this.commands.filter((c) => c.plugin === r.info.id).length >= 50)
          break;
        this.commands = [
          ...this.commands.filter(
            (c) => !(c.plugin === r.info.id && c.id === id),
          ),
          { plugin: r.info.id, pluginName: r.info.name, id, label },
        ];
        this.emitCommands();
        break;
      }
      case "log":
        this.cb.log(r.info, text);
        break;
    }
  }
}
