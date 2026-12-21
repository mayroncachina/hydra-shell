// SPDX-License-Identifier: GPL-3.0-or-later
// Roda cada plugin num iframe isolado: `sandbox="allow-scripts"` sem `allow-same-origin`
// (origem opaca: sem acesso ao app, ao armazenamento nem ao núcleo) e CSP sem rede.
// O plugin só conversa por mensagens, e o host confere a permissão de cada pedido.
// Rede e arquivos passam pelo núcleo, que confere de novo a permissão e os limites.
import {
  pluginDataDelete,
  pluginDataList,
  pluginDataRead,
  pluginDataWrite,
  pluginFetch,
  type PluginInfo,
} from "../core";

export interface PluginCommand {
  plugin: string;
  pluginName: string;
  id: string;
  label: string;
}

/** Item que um plugin põe na barra de título. Clicar roda um comando do plugin. */
export interface PluginStatus {
  plugin: string;
  pluginName: string;
  text: string;
  command?: string;
}

export interface HostCallbacks {
  notify: (plugin: PluginInfo, text: string) => void;
  writeTerminal: (plugin: PluginInfo, text: string) => void;
  commandsChanged: (commands: PluginCommand[]) => void;
  statusChanged: (items: PluginStatus[]) => void;
  log: (plugin: PluginInfo, text: string) => void;
}

/** A API que o plugin vê como `hydra`. Roda dentro do iframe. */
const SHIM = `
(() => {
  const handlers = new Map();
  const listeners = new Map();
  const interceptors = new Map();
  const pending = new Map();
  let next = 0;
  const post = (msg) => parent.postMessage(msg, "*");
  const request = (op, args) =>
    new Promise((resolve, reject) => {
      const rid = ++next;
      pending.set(rid, { resolve, reject });
      post({ t: "req", rid, op, args });
    });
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
    intercept: (kind, fn) => {
      const list = interceptors.get(kind) || [];
      list.push(fn);
      interceptors.set(kind, list);
      post({ t: "intercept.register", kind: String(kind) });
    },
    status: {
      set: (text, command) => post({ t: "status", text: text == null ? null : String(text), command: command == null ? null : String(command) }),
      clear: () => post({ t: "status", text: null }),
    },
    fetch: (url, options = {}) =>
      request("fetch", {
        url: String(url),
        method: options.method,
        headers: options.headers ? Object.entries(options.headers).map(([k, v]) => [String(k), String(v)]) : undefined,
        body: options.body == null ? undefined : String(options.body),
      }).then((r) => ({ ...r, ok: r.status >= 200 && r.status < 300, json: () => JSON.parse(r.body), text: () => r.body })),
    arquivos: {
      ler: (nome) => request("files.read", { name: String(nome) }),
      gravar: (nome, conteudo) => request("files.write", { name: String(nome), content: String(conteudo) }),
      listar: () => request("files.list", {}),
      apagar: (nome) => request("files.delete", { name: String(nome) }),
    },
    log: (...args) => post({ t: "log", text: args.map(String).join(" ") }),
  };
  const errText = (err) => (err && err.message ? err.message : String(err));
  window.addEventListener("message", async (e) => {
    if (e.source !== parent) return;
    const m = e.data || {};
    try {
      if (m.t === "command.run") await handlers.get(m.id)?.();
      if (m.t === "event") for (const cb of listeners.get(m.event) || []) cb(m.data);
      if (m.t === "res") {
        const p = pending.get(m.rid);
        pending.delete(m.rid);
        if (p) m.ok ? p.resolve(m.value) : p.reject(new Error(m.error));
      }
      if (m.t === "intercept") {
        let value = m.data;
        let cancel = false;
        for (const fn of interceptors.get(m.kind) || []) {
          try {
            const out = await fn(value);
            if (out === false) { cancel = true; break; }
            if (typeof out === "string") value = out;
          } catch (err) {
            post({ t: "log", text: "erro: " + errText(err) });
          }
        }
        post({ t: "intercepted", rid: m.rid, cancel, value });
      }
    } catch (err) {
      post({ t: "log", text: "erro: " + errText(err) });
    }
  });
  window.addEventListener("error", (e) => post({ t: "log", text: "erro: " + e.message }));
  window.addEventListener("unhandledrejection", (e) => post({ t: "log", text: "erro: " + errText(e.reason) }));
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
/** O que um plugin pode interceptar, e a permissão que pede ("" = nenhuma). */
const INTERCEPT_PERMISSION: Record<string, string> = {
  colar: "sessoes",
  acao: "",
};
/** Tempo máximo que um plugin tem para responder a uma interceptação. */
const INTERCEPT_TIMEOUT = 1500;

const escapeScript = (code: string) =>
  code.replace(/<\/script/gi, "<\\/script");

interface Running {
  info: PluginInfo;
  frame: HTMLIFrameElement;
  events: Set<string>;
  intercepts: Set<string>;
}

export interface InterceptResult<T> {
  cancel: boolean;
  /** Plugin que barrou, para avisar a pessoa. */
  by?: string;
  value: T;
}

export class PluginHost {
  private running = new Map<string, Running>();
  private commands: PluginCommand[] = [];
  private status = new Map<string, PluginStatus>();
  private waiting = new Map<
    number,
    (r: { cancel: boolean; value: unknown }) => void
  >();
  private nextRid = 0;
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
      if (
        !next ||
        next.code !== r.info.code ||
        next.approved.join() !== r.info.approved.join()
      )
        this.stop(id);
    }
    for (const [id, info] of wanted)
      if (!this.running.has(id)) this.start(info);
    this.emitCommands();
    this.emitStatus();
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

  /** Há algum plugin interceptando isto? (para não atrasar nada à toa) */
  intercepts(kind: string): boolean {
    return [...this.running.values()].some((r) => r.intercepts.has(kind));
  }

  /**
   * Passa `value` pelos plugins que interceptam `kind`, um de cada vez. Cada um pode trocar
   * o valor (texto) ou barrar. Quem não responde a tempo é ignorado.
   */
  async intercept<T>(kind: string, value: T): Promise<InterceptResult<T>> {
    let current: unknown = value;
    for (const r of [...this.running.values()]) {
      if (!r.intercepts.has(kind)) continue;
      const rid = ++this.nextRid;
      const reply = await new Promise<{
        cancel: boolean;
        value: unknown;
      } | null>((resolve) => {
        const timer = window.setTimeout(() => {
          this.waiting.delete(rid);
          this.cb.log(
            r.info,
            `não respondeu à interceptação "${kind}" a tempo`,
          );
          resolve(null);
        }, INTERCEPT_TIMEOUT);
        this.waiting.set(rid, (res) => {
          window.clearTimeout(timer);
          resolve(res);
        });
        r.frame.contentWindow?.postMessage(
          { t: "intercept", rid, kind, data: current },
          "*",
        );
      });
      if (!reply) continue;
      if (reply.cancel)
        return { cancel: true, by: r.info.name, value: current as T };
      // Só aceita a troca se for do mesmo tipo do valor original.
      if (typeof reply.value === typeof value) current = reply.value;
    }
    return { cancel: false, value: current as T };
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
    this.running.set(info.id, {
      info,
      frame,
      events: new Set(),
      intercepts: new Set(),
    });
  }

  private stop(id: string) {
    this.running.get(id)?.frame.remove();
    this.running.delete(id);
    this.commands = this.commands.filter((c) => c.plugin !== id);
    this.status.delete(id);
  }

  private emitCommands() {
    this.cb.commandsChanged([...this.commands]);
  }

  private emitStatus() {
    this.cb.statusChanged([...this.status.values()]);
  }

  private async answer(
    r: Running,
    rid: unknown,
    op: string,
    args: Record<string, unknown>,
  ) {
    const reply = (msg: Record<string, unknown>) =>
      r.frame.contentWindow?.postMessage({ t: "res", rid, ...msg }, "*");
    const need =
      op === "fetch" ? "rede" : op.startsWith("files.") ? "arquivos" : null;
    if (!need) return reply({ ok: false, error: `pedido desconhecido: ${op}` });
    if (!r.info.approved.includes(need))
      return reply({ ok: false, error: `precisa da permissão "${need}"` });
    const id = r.info.id;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    try {
      let value: unknown;
      switch (op) {
        case "fetch": {
          const headers = Array.isArray(args.headers)
            ? (args.headers as unknown[]).filter(
                (h): h is [string, string] =>
                  Array.isArray(h) &&
                  h.length === 2 &&
                  h.every((x) => typeof x === "string"),
              )
            : undefined;
          value = await pluginFetch(
            id,
            str(args.url),
            str(args.method) || undefined,
            headers,
            typeof args.body === "string" ? args.body : undefined,
          );
          break;
        }
        case "files.read":
          value = await pluginDataRead(id, str(args.name));
          break;
        case "files.write":
          value = await pluginDataWrite(id, str(args.name), str(args.content));
          break;
        case "files.list":
          value = await pluginDataList(id);
          break;
        case "files.delete":
          value = await pluginDataDelete(id, str(args.name));
          break;
      }
      reply({ ok: true, value });
    } catch (err) {
      reply({ ok: false, error: String(err) });
    }
  }

  private handle(e: MessageEvent) {
    const r = [...this.running.values()].find(
      (x) => x.frame.contentWindow === e.source,
    );
    if (!r) return;
    const m = (e.data ?? {}) as Record<string, unknown>;
    const text = typeof m.text === "string" ? m.text.slice(0, 2000) : "";
    const can = (perm: string) => {
      if (!perm || r.info.approved.includes(perm)) return true;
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
        if (!(event in EVENT_PERMISSION))
          this.cb.log(r.info, `evento desconhecido: ${event}`);
        else if (can(EVENT_PERMISSION[event])) r.events.add(event);
        break;
      }
      case "intercept.register": {
        const kind = String(m.kind);
        if (!(kind in INTERCEPT_PERMISSION))
          this.cb.log(r.info, `não dá para interceptar: ${kind}`);
        else if (can(INTERCEPT_PERMISSION[kind])) r.intercepts.add(kind);
        break;
      }
      case "intercepted": {
        const done = this.waiting.get(Number(m.rid));
        this.waiting.delete(Number(m.rid));
        done?.({ cancel: m.cancel === true, value: m.value });
        break;
      }
      case "status": {
        if (m.text === null || m.text === undefined || m.text === "")
          this.status.delete(r.info.id);
        else
          this.status.set(r.info.id, {
            plugin: r.info.id,
            pluginName: r.info.name,
            text: String(m.text).slice(0, 40),
            command: typeof m.command === "string" ? m.command : undefined,
          });
        this.emitStatus();
        break;
      }
      case "req":
        if (typeof m.op === "string")
          void this.answer(
            r,
            m.rid,
            m.op,
            (m.args ?? {}) as Record<string, unknown>,
          );
        break;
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
