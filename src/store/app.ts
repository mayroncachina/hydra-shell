// SPDX-License-Identifier: GPL-3.0-or-later
// Estado central. Mudanças passam pelas ações daqui.
import { create } from "zustand";
import { core, type AppConfig, type Host, type Keymap, type Profile, type Target } from "../core";
import { leaf, mapPane, remove, resize, sessionsOf, split, swap, withRatio, type Pane } from "../lib/panes";

export type View =
  | "terminal" | "containers" | "kubernetes" | "tunnels" | "sftp" | "requests" | "search"
  | "snippets" | "history" | "recordings" | "settings";

export interface Session {
  id: string;
  target: Target;
  title: string;
  icon: string;
  status: "connecting" | "ready" | "exited" | "error";
  running: boolean;
  lastExit: number | null;
  recording: boolean;
  /** muda a cada reconexão, para recriar o terminal */
  attempt: number;
  version: string;
  /** pasta atual, informada pelo shell (OSC 7) */
  cwd: string;
}

export interface Tab {
  id: string;
  root: Pane;
  focus: string;
  title: string;
  icon: string;
  color: string;
  group: string;
  maximized: boolean;
}

export type Dialog =
  | { type: "host"; host?: Host }
  | { type: "quick" }
  | { type: "shortcuts" }
  | { type: "palette" }
  | { type: "customize"; tab: string }
  | { type: "about" }
  | { type: "welcome" }
  | { type: "confirm"; title: string; message: string; action: string; danger?: boolean; onConfirm: () => void }
  | { type: "prompt"; title: string; label: string; initial?: string; secret?: boolean; onSubmit: (value: string) => void };

interface State {
  view: View;
  sidebar: boolean;
  tabs: Tab[];
  activeTab: string;
  sessions: Record<string, Session>;
  closed: Target[];
  closing: string | null;
  broadcast: boolean;
  hosts: Host[];
  profiles: Profile[];
  config: AppConfig | null;
  keymap: Keymap | null;
  dialog: Dialog | null;
  toast: string;
  dockerContext: string;
  settingsPage: string;
  recents: string[];

  setView: (view: View) => void;
  show: (dialog: Dialog | null) => void;
  notify: (message: string) => void;
  load: () => Promise<void>;
  saveConfig: (change: (c: AppConfig) => void) => Promise<void>;
  openTab: (target: Target, options?: Partial<Tab>) => string;
  splitPane: (dir: "row" | "column") => void;
  closePane: (session: string) => void;
  closeTab: (tab: string) => void;
  reopen: () => void;
  focusPane: (session: string) => void;
  resizePane: (dir: "row" | "column", delta: number) => void;
  setRatio: (tab: string, node: Pane, ratio: number) => void;
  updateTab: (id: string, change: Partial<Tab>) => void;
  moveTab: (id: string, before: string) => void;
  patchSession: (id: string, change: Partial<Session>) => void;
  reconnect: (id: string, target?: Target) => void;
  saveLayout: () => void;
  restoreLayout: () => void;
}

let counter = 0;
const newId = () => `s${Date.now().toString(36)}-${++counter}`;

function describe(target: Target, hosts: Host[], profiles: Profile[]) {
  switch (target.kind) {
    case "local": {
      const p = profiles.find((x) => x.id === target.profile);
      return { title: p?.nome ?? "Terminal", icon: p?.icone || "terminal", group: "Local", color: "" };
    }
    case "ssh": {
      const h = hosts.find((x) => x.id === target.host);
      return {
        title: h?.nome_aba || h?.nome || target.host,
        icon: h?.icone || h?.os || "server",
        group: h?.grupo ?? "",
        color: h?.cor ?? "",
      };
    }
    case "container":
      return { title: target.container.slice(0, 20), icon: "docker", group: "", color: "" };
    case "pod":
      return { title: target.pod, icon: "kubernetes", group: "", color: "" };
  }
}

function newSession(target: Target, title: string, icon: string): Session {
  return {
    id: newId(), target, title, icon, status: "connecting", running: false, lastExit: null,
    recording: false, attempt: 0, version: "", cwd: "",
  };
}

export const useApp = create<State>((set, get) => ({
  view: "terminal",
  sidebar: true,
  tabs: [],
  activeTab: "",
  sessions: {},
  closed: [],
  closing: null,
  broadcast: false,
  hosts: [],
  profiles: [],
  config: null,
  keymap: null,
  dialog: null,
  toast: "",
  dockerContext: "",
  settingsPage: "aparencia",
  recents: JSON.parse(globalThis.localStorage?.getItem("recents") ?? "[]"),

  setView: (view) => set({ view }),
  show: (dialog) => set({ dialog }),
  notify: (toast) => {
    set({ toast });
    setTimeout(() => get().toast === toast && set({ toast: "" }), 6000);
  },

  load: async () => {
    const results = await Promise.allSettled([core.config(), core.keymap(), core.hosts(), core.profiles()]);
    const [config, keymap, hosts, profiles] = results;
    set({
      config: config.status === "fulfilled" ? config.value : get().config,
      keymap: keymap.status === "fulfilled" ? keymap.value : get().keymap,
      hosts: hosts.status === "fulfilled" ? hosts.value : get().hosts,
      profiles: profiles.status === "fulfilled" ? profiles.value : get().profiles,
    });
    const failed = results.find((r) => r.status === "rejected");
    if (failed?.status === "rejected") get().notify(String(failed.reason));
  },

  saveConfig: async (change) => {
    const current = get().config;
    if (!current) return;
    const next = structuredClone(current);
    change(next);
    set({ config: next });
    await core.saveConfig(next).catch((e) => get().notify(String(e)));
  },

  openTab: (target, options) => {
    const { hosts, profiles } = get();
    const info = describe(target, hosts, profiles);
    const session = newSession(target, info.title, info.icon);
    const tab: Tab = {
      id: `t${session.id}`, root: leaf(session.id), focus: session.id, maximized: false, ...info, ...options,
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTab: tab.id, view: "terminal", sessions: { ...s.sessions, [session.id]: session } }));
    if (target.kind === "ssh") {
      const recents = [target.host, ...get().recents.filter((h) => h !== target.host)].slice(0, 5);
      globalThis.localStorage?.setItem("recents", JSON.stringify(recents));
      set({ recents });
    }
    return session.id;
  },

  splitPane: (dir) => {
    const { tabs, activeTab, sessions } = get();
    const tab = tabs.find((t) => t.id === activeTab);
    if (!tab) return;
    const source = sessions[tab.focus];
    const target = source.target.kind === "ssh" ? { kind: "ssh" as const, host: source.target.host } : source.target;
    const session = newSession(target, source.title, source.icon);
    set({
      sessions: { ...sessions, [session.id]: session },
      tabs: tabs.map((t) => (t.id === tab.id ? { ...t, root: split(t.root, tab.focus, dir, session.id), focus: session.id, maximized: false } : t)),
    });
  },

  closePane: (id) => {
    const { tabs, sessions } = get();
    const tab = tabs.find((t) => sessionsOf(t.root).includes(id));
    if (!tab) return;
    const root = remove(tab.root, id);
    if (!root) return get().closeTab(tab.id);
    void core.closeSession(id);
    const rest = { ...sessions };
    delete rest[id];
    const focus = tab.focus === id ? sessionsOf(root)[0] : tab.focus;
    set({ sessions: rest, closing: null, tabs: tabs.map((t) => (t.id === tab.id ? { ...t, root, focus, maximized: false } : t)) });
  },

  closeTab: (id) => {
    const { tabs, sessions, activeTab, closed } = get();
    const index = tabs.findIndex((t) => t.id === id);
    if (index < 0) return;
    const rest = { ...sessions };
    const reopenable: Target[] = [];
    for (const session of sessionsOf(tabs[index].root)) {
      void core.closeSession(session);
      const target = rest[session]?.target;
      // a senha digitada não fica guardada para reabrir
      if (target) reopenable.push(target.kind === "ssh" ? { kind: "ssh", host: target.host } : target);
      delete rest[session];
    }
    const remaining = tabs.filter((t) => t.id !== id);
    const next = activeTab === id ? (remaining[Math.min(index, remaining.length - 1)]?.id ?? "") : activeTab;
    set({ tabs: remaining, sessions: rest, activeTab: next, closing: null, closed: [...closed, ...reopenable.slice(0, 1)].slice(-10) });
  },

  reopen: () => {
    const { closed, openTab } = get();
    const target = closed[closed.length - 1];
    if (!target) return;
    set({ closed: closed.slice(0, -1) });
    openTab(target);
  },

  focusPane: (session) =>
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === s.activeTab ? { ...t, focus: session } : t)) })),

  resizePane: (dir, delta) =>
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === s.activeTab ? { ...t, root: resize(t.root, t.focus, dir, delta) } : t)) })),

  setRatio: (id, node, ratio) =>
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, root: withRatio(t.root, node, ratio) } : t)) })),

  updateTab: (id, change) => set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...change } : t)) })),

  moveTab: (id, before) =>
    set((s) => {
      const moving = s.tabs.find((t) => t.id === id);
      if (!moving || id === before) return {};
      const rest = s.tabs.filter((t) => t.id !== id);
      const target = rest.findIndex((t) => t.id === before);
      rest.splice(target < 0 ? rest.length : target, 0, { ...moving, group: rest[target]?.group ?? moving.group });
      return { tabs: rest };
    }),

  patchSession: (id, change) =>
    set((s) => (s.sessions[id] ? { sessions: { ...s.sessions, [id]: { ...s.sessions[id], ...change } } } : {})),

  saveLayout: () => {
    const { tabs, sessions } = get();
    const layout = tabs.map(({ root, title, icon, color, group }) => ({
      title, icon, color, group,
      // só o destino de cada painel; senha digitada nunca é gravada
      root: mapPane(root, (id) => {
        const target = sessions[id].target;
        return JSON.stringify(target.kind === "ssh" ? { kind: "ssh", host: target.host } : target);
      }),
    }));
    globalThis.localStorage?.setItem("layout", JSON.stringify(layout));
    get().notify(`Layout salvo: ${layout.length} aba(s)`);
  },

  restoreLayout: () => {
    const saved: Omit<Tab, "id" | "focus" | "maximized">[] = JSON.parse(globalThis.localStorage?.getItem("layout") ?? "[]");
    if (!saved.length) return get().notify("Não há layout salvo.");
    const { hosts, profiles } = get();
    const sessions: Record<string, Session> = {};
    const tabs = saved.map((entry) => {
      const root = mapPane(entry.root, (json) => {
        const target = JSON.parse(json) as Target;
        const info = describe(target, hosts, profiles);
        const session = newSession(target, info.title, info.icon);
        sessions[session.id] = session;
        return session.id;
      });
      const focus = sessionsOf(root)[0];
      return { ...entry, root, focus, id: `t${focus}`, maximized: false };
    });
    set((s) => ({ tabs: [...s.tabs, ...tabs], sessions: { ...s.sessions, ...sessions }, activeTab: tabs[0].id, view: "terminal" }));
  },

  reconnect: (id, target) => {
    const old = get().sessions[id];
    if (!old) return;
    const session: Session = {
      ...newSession(target ?? old.target, old.title, old.icon), attempt: old.attempt + 1,
    };
    void core.closeSession(id);
    set((s) => {
      const sessions = { ...s.sessions, [session.id]: session };
      delete sessions[id];
      return {
        sessions,
        tabs: s.tabs.map((t) => ({ ...t, root: swap(t.root, id, session.id), focus: t.focus === id ? session.id : t.focus })),
      };
    });
  },
}));
