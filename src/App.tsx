// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  aboutInfo,
  deleteHost,
  emptyHost,
  getSettings,
  hostTarget,
  listHosts,
  listShells,
  onShellsChanged,
  loadWorkspace,
  onSettingsChanged,
  saveHost,
  saveWorkspace,
  setTheme,
  addHistory,
  clearHistory,
  listHistory,
  removeHistory,
  setHistoryFavorite,
  setConfigValue,
  listSnippets,
  markSnippetUsed,
  removeSnippet,
  saveSnippet,
  type HistoryEntry,
  type Snippet,
  type Container,
  type DockerSession,
  type Host,
  type Settings,
  type ShellProfile,
  type SerialOptions,
  type SshTarget,
  type TerminalSession,
  targetLabel,
} from "./core";
import { TitleBar } from "./components/TitleBar";
import { TabBar, type Tab } from "./components/TabBar";
import {
  sendTerminalAction,
  TerminalView,
  setPasteFilter,
  type TerminalAppearance,
  type TerminalHandle,
  atEmptyPrompt,
} from "./components/TerminalView";
import { CloseTabDialog } from "./components/CloseTabDialog";
import { SessionDialog, type CustomizeScope, type SessionDraft } from "./components/SessionDialog";
import { setLocalUser, withName } from "./tabName";
import { QuickConnect } from "./components/QuickConnect";
import { HostDialog } from "./components/HostDialog";
import { ContainersPanel, type DockerPlace } from "./components/ContainersPanel";
import { CommandPalette, type PaletteItem } from "./components/CommandPalette";
import { HistoryPanel } from "./components/HistoryPanel";
import { SnippetsPanel } from "./components/SnippetsPanel";
import { WelcomeBanner } from "./components/WelcomeBanner";
import { programOf } from "./tabs/program";
import { RequestsPanel, type RequestsCommand } from "./components/RequestsPanel";
import { listCollections } from "./core/requests";
import { parseHttpFile } from "./http/formats";
import { SearchPanel } from "./components/SearchPanel";
import { compile, findAction, label } from "./shortcuts";
import {
  compute,
  leaves,
  neighbor,
  remove,
  rename,
  resize,
  setRatio,
  split,
  validNode,
  type Bar,
  type Dir,
  type LayoutNode,
  type Rect,
} from "./layout";
import { applyTheme, findTheme, THEMES, type Theme } from "./theme/themes";
import { PluginHost, type PluginCommand, type PluginStatus } from "./plugins/host";
import { Rail, type Area } from "./components/Rail";
import { ConnectionsSidebar, rememberRecent } from "./components/ConnectionsSidebar";
import { StatusBar } from "./components/StatusBar";
import { FilesPage } from "./components/FilesPage";
import { TunnelsPage, useTunnels, type TunnelPlace } from "./components/TunnelsPage";
import type { NewServer } from "./components/RemoteServerPicker";
import { SerialDialog } from "./components/SerialDialog";
import { ShortcutsSheet } from "./components/ShortcutsSheet";
import { AiPanel, type AiMode } from "./components/AiPanel";
import { RecordingsPage, useRecordings, type RecordPlace } from "./components/RecordingsPage";
import { ConfigPage, type ConfigSection } from "./components/ConfigPage";
import { listPlugins, type PluginInfo } from "./core";
import "./App.css";

let paneCounter = 0;
let groupCounter = 0;

/** Uma aba da barra: um ou mais painéis (sessões) dispostos numa árvore. */
interface Group {
  key: string;
  root: LayoutNode;
  /** Painel com o foco. */
  focus: string;
  /** Painel maximizado (os outros ficam escondidos). */
  zoom?: string | null;
  /** O que for digitado vai para todos os painéis da aba. */
  broadcast?: boolean;
}

interface PendingClose {
  keys: string[];
  title: string;
  running: string[];
}

/** O que vai para o `sessoes.json`: só o necessário para reabrir. */
interface SavedPane {
  title: string;
  icon: string;
  fixedIcon?: boolean;
  shellId?: string;
  ssh?: SshTarget;
  hostId?: string;
  name?: string;
  allowTitle?: boolean;
  color?: string;
}

interface SavedWorkspace {
  version: 1;
  active: number;
  groups: {
    root: LayoutNode;
    focus: string;
    panes: Record<string, SavedPane>;
  }[];
}

// Sufixo ao acaso: o contador volta a zero quando o módulo recarrega (HMR) e as abas continuam.
const unique = () => Math.random().toString(36).slice(2, 7);
const newPaneKey = () => `painel-${++paneCounter}-${unique()}`;

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [shells, setShells] = useState<ShellProfile[]>([]);
  /** Sessões abertas (cada uma é um painel). */
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const activeGroupRef = useRef<string | null>(null);
  activeGroupRef.current = activeGroup;
  const [error, setError] = useState<string | null>(null);
  const [fontDelta, setFontDelta] = useState(0);
  const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);
  const [hosts, setHosts] = useState<Host[]>([]);
  const hostsRef = useRef<Host[]>([]);
  hostsRef.current = hosts;
  const [hostErrors, setHostErrors] = useState<string[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [serialOpen, setSerialOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [ai, setAi] = useState<{
    mode: AiMode;
    key: string | null;
    command: string;
    output: string;
    context: string;
  } | null>(null);
  const [editingHost, setEditingHost] = useState<Host | null>(null);
  /** Aba (painel) aberta em "Personalizar sessão". */
  const [customizing, setCustomizing] = useState<string | null>(null);
  /** Pedido da paleta para recolher/expandir os grupos da lateral. */
  const [fold, setFold] = useState<{ open: boolean; n: number } | undefined>(undefined);
  const [containersOpen, setContainersOpen] = useState(false);
  /** Texto inicial da paleta aberta (">" para ações), ou null com ela fechada. */
  const [palette, setPalette] = useState<string | null>(null);
  /** Pedidos da paleta para as Requisições e a busca (cada um com um `n` novo). */
  const [reqCommand, setReqCommand] = useState<RequestsCommand | null>(null);
  const [searchCommand, setSearchCommand] = useState<{ kind: "palavra" | "significado"; n: number } | null>(null);
  /** Requisições salvas, para "abrir" pela paleta (lidas quando ela abre). */
  const [savedRequests, setSavedRequests] = useState<
    { collection: string; key: string; name: string; method: string; url: string }[]
  >([]);
  useEffect(() => {
    if (palette === null) return;
    listCollections()
      .then((cols) =>
        setSavedRequests(
          cols.flatMap((c) =>
            parseHttpFile(c.name, c.content).items.map((i) => ({
              collection: c.name,
              key: i.folder ? `${i.folder}/${i.name}` : i.name,
              name: i.folder ? `${i.folder} / ${i.name}` : i.name,
              method: i.method,
              url: i.url,
            })),
          ),
        ),
      )
      .catch(() => setSavedRequests([]));
  }, [palette]);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [snippetsLoading, setSnippetsLoading] = useState(true);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  /** Snippet a revisar antes de salvar (das Requisições) e o que abrir pela paleta. */
  const [snippetDraft, setSnippetDraft] = useState<Snippet | null>(null);
  const [snippetFocus, setSnippetFocus] = useState<string | null>(null);
  const reloadSnippets = useCallback(() => {
    listSnippets()
      .then(setSnippets)
      .catch(() => {})
      .finally(() => setSnippetsLoading(false));
  }, []);
  // Lê ao abrir o app, ao abrir a tela e ao abrir a paleta (a sincronização pode ter trazido outros).
  useEffect(() => {
    if (palette !== null || snippetsOpen || snippetsLoading) reloadSnippets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [palette !== null, snippetsOpen]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const historyRef = useRef<HistoryEntry[]>([]);
  historyRef.current = history;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [tunnelsOpen, setTunnelsOpen] = useState(false);
  const [recordingsOpen, setRecordingsOpen] = useState(false);
  /** Gravação a abrir num segundo (pedido da busca). */
  const [recordingFocus, setRecordingFocus] = useState<{ id: string; at: number; n: number } | null>(null);
  const [configSection, setConfigSection] = useState<ConfigSection | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem("hydra.lateral") !== "fechada");
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [pluginCommands, setPluginCommands] = useState<PluginCommand[]>([]);
  const [pluginStatus, setPluginStatus] = useState<PluginStatus[]>([]);
  const [toasts, setToasts] = useState<{ id: number; from: string; text: string }[]>([]);
  const activeKeyRef = useRef<string | null>(null);
  const hostRef = useRef<PluginHost | null>(null);
  const sessions = useRef(new Map<string, TerminalSession>());
  // Terminal de cada aba e o último comando rodado nela (com a linha onde começou), para a IA.
  const terms = useRef(new Map<string, TerminalHandle["term"]>());
  const lastCommand = useRef(new Map<string, { command: string; row: number }>());
  /** Quando cada aba ganhou o ícone de programa: o prompt redesenhado logo depois não conta. */
  const programAt = useRef(new Map<string, number>());

  const group = groups.find((g) => g.key === activeGroup) ?? null;
  const activeKey = group?.focus ?? null;
  activeKeyRef.current = activeKey;

  const reloadHosts = useCallback(() => {
    listHosts()
      .then((list) => {
        setHosts(list.hosts);
        setHostErrors(list.errors);
      })
      .catch((err) => setHostErrors([String(err)]));
  }, []);

  // Boas-vindas: só na aba que abre primeiro (ou a restaurada com foco), até a primeira tecla, o ✕ ou outra aba.
  const [appVersion, setAppVersion] = useState("");
  const [welcomeKey, setWelcomeKey] = useState<string | null | false>(null);
  useEffect(() => {
    if (welcomeKey === null && activeKey) setWelcomeKey(activeKey);
  }, [activeKey, welcomeKey]);
  const closeWelcome = useCallback(() => setWelcomeKey(false), []);
  useEffect(() => {
    if (welcomeKey && activeKey && activeKey !== welcomeKey) setWelcomeKey(false);
  }, [activeKey, welcomeKey]);

  // O {usuario} das abas locais.
  useEffect(() => {
    aboutInfo()
      .then((info) => {
        setLocalUser(info.user);
        setAppVersion(info.version);
      })
      .catch(() => {});
  }, []);

  // Configuração: carrega e recarrega quando um dos arquivos é salvo.
  useEffect(() => {
    const load = (s: Settings) => {
      setSettings(s);
      listShells()
        .then(setShells)
        .catch((err) => setError(String(err)));
      reloadHosts();
    };
    getSettings()
      .then(load)
      .catch((err) => setError(String(err)));
    const off = onSettingsChanged(load);
    // O ícone de uma distro do WSL descoberto depois (pelo os-release).
    const offShells = onShellsChanged(() => void listShells().then(setShells));
    return () => {
      void off.then((fn) => fn());
      void offShells.then((fn) => fn());
    };
  }, [reloadHosts]);

  // Temas que vêm de plugins ligados: id "<plugin>--<tema>".
  const pluginThemes: Theme[] = useMemo(
    () =>
      plugins
        .filter((p) => p.enabled)
        .flatMap((p) =>
          p.themes.map((t) => ({
            id: `${p.id}--${t.id}`,
            name: `${t.name} (${p.name})`,
            ui: t.ui,
            terminal: { ...THEMES[0].terminal, ...t.terminal },
          })),
        ),
    [plugins],
  );
  const theme = findTheme(settings?.config.appearance.theme, pluginThemes);
  useEffect(() => applyTheme(theme), [theme]);

  const appearance: TerminalAppearance = useMemo(() => {
    const look = settings?.config.appearance;
    const base = look?.fontSize ?? 13;
    return {
      fontFamily: look?.font ?? "JetBrains Mono",
      fontSize: Math.min(40, Math.max(6, base + fontDelta)),
      cursor: look?.cursor ?? "bloco",
      scrollback: settings?.config.terminal.scrollback ?? 10000,
      theme: theme.terminal,
    };
  }, [settings, fontDelta, theme]);

  const bindings = useMemo(() => compile(settings?.shortcuts ?? {}), [settings]);
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  useEffect(() => {
    listHistory()
      .then(setHistory)
      .catch(() => {});
  }, []);

  /** Nome do lugar onde o comando rodou, como aparece no histórico. */
  const placeOf = useCallback(
    (tab: Tab): string => {
      if (tab.ssh) return hostsRef.current.find((h) => h.id === tab.hostId)?.name ?? targetLabel(tab.ssh);
      if (tab.docker) return tab.title;
      return shells.find((s) => s.id === tab.shellId)?.name ?? tab.title;
    },
    [shells],
  );

  // Plugins: o host roda cada um isolado; aqui ficam as respostas aos pedidos deles.
  const toast = useCallback((from: string, text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, from, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);
  const reloadPlugins = useCallback(() => {
    listPlugins()
      .then(setPlugins)
      .catch((e) => toast("Plugins", `Não foi possível ler os plugins: ${e}`));
  }, [toast]);
  useEffect(() => {
    const host = new PluginHost({
      notify: (p, text) => toast(p.name, text),
      writeTerminal: (_p, text) => {
        const key = activeKeyRef.current;
        if (key) sessions.current.get(key)?.write(text);
      },
      commandsChanged: setPluginCommands,
      statusChanged: setPluginStatus,
      log: (p, text) => console.info(`[plugin ${p.id}] ${text}`),
    });
    hostRef.current = host;
    reloadPlugins();
    // Colar no terminal passa pelos plugins que interceptam "colar".
    setPasteFilter(async (text) => {
      if (!host.intercepts("colar")) return text;
      const r = await host.intercept("colar", text);
      if (r.cancel) toast(r.by ?? "Plugin", "A colagem foi barrada por este plugin.");
      return r.cancel ? null : r.value;
    });
    return () => {
      setPasteFilter(null);
      host.dispose();
      hostRef.current = null;
    };
  }, [toast, reloadPlugins]);
  useEffect(() => hostRef.current?.sync(plugins), [plugins]);

  const recordCommand = useCallback(
    (tab: Tab, command: string) => {
      hostRef.current?.emit("comando", { comando: command, aba: tab.title });
      addHistory(command, placeOf(tab), tab.icon)
        .then((entry) => {
          if (!entry) return;
          setHistory((h) => [...h.filter((e) => e.id !== entry.id), entry]);
        })
        .catch(() => {});
    },
    [placeOf],
  );

  /** Comando mais recente que começa com o que foi digitado; o do mesmo lugar vem antes. */
  const suggestFor = useCallback(
    (tab: Tab, typed: string): string | null => {
      const list = historyRef.current;
      const place = placeOf(tab);
      let other: string | null = null;
      for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i].command;
        if (c.length <= typed.length || !c.startsWith(typed) || c.includes("••••")) continue;
        if (list[i].place === place) return c;
        other ??= c;
      }
      return other;
    },
    [placeOf],
  );

  const isAcceptKey = useCallback(
    (e: KeyboardEvent) => findAction(bindingsRef.current, e)?.action === "terminal.sugestao",
    [],
  );

  const updateGroup = useCallback((key: string, change: (g: Group) => Group) => {
    setGroups((current) => current.map((g) => (g.key === key ? change(g) : g)));
  }, []);

  /** Põe a sessão numa aba nova ou ao lado do painel com foco. */
  const place = useCallback(
    (tab: Tab, where: "tab" | Dir = "tab") => {
      setTabs((t) => [...t, tab]);
      const current = activeGroupRef.current;
      if (where === "tab" || !current) {
        const g: Group = {
          key: `aba-${++groupCounter}-${unique()}`,
          root: { pane: tab.key },
          focus: tab.key,
        };
        setGroups((gs) => [...gs, g]);
        setActiveGroup(g.key);
      } else {
        updateGroup(current, (g) => ({
          ...g,
          root: split(g.root, g.focus, tab.key, where),
          focus: tab.key,
          zoom: null,
        }));
      }
    },
    [updateGroup],
  );

  const localTab = useCallback(
    (shellId?: string): Tab | null => {
      const shell = shells.find((s) => s.id === shellId) ?? shells[0];
      if (!shell) return null;
      return {
        key: newPaneKey(),
        shellId: shell.id,
        title: shell.name,
        icon: shell.icon,
        exited: false,
      };
    },
    [shells],
  );

  const newTab = useCallback(
    (shellId?: string, where: "tab" | Dir = "tab") => {
      const tab = localTab(shellId);
      if (tab) place(tab, where);
    },
    [localTab, place],
  );

  /** Abre uma sessão SSH. */
  const connect = useCallback(
    (target: SshTarget, title: string, host?: Host, where: "tab" | Dir = "tab") => {
      if (host) rememberRecent(host.id);
      place(
        withName({
          key: newPaneKey(),
          shellId: "",
          title,
          icon: host?.icon || host?.os || "ssh",
          fixedIcon: Boolean(host?.icon),
          exited: false,
          ssh: target,
          hostId: host?.id,
          osIcon: host?.os || undefined,
          name: host?.tabName || undefined,
          nameBase: title,
          color: host?.color || undefined,
        }),
        where,
      );
    },
    [place],
  );

  /** Ícone automático de uma aba: o sistema detectado, o da conexão ou o do perfil. */
  const autoIconOf = (tab: Tab): string => {
    if (tab.osIcon) return tab.osIcon;
    if (tab.ssh) return hostsRef.current.find((h) => h.id === tab.hostId)?.os || "ssh";
    return shells.find((s) => s.id === tab.shellId)?.icon ?? tab.icon;
  };

  /** "Personalizar sessão": aplica na aba e, se pedido, guarda na conexão ou no grupo todo. */
  const customizeTab = async (key: string, draft: SessionDraft, scope: CustomizeScope) => {
    const tab = tabs.find((t) => t.key === key);
    if (!tab) return;
    const host = hostsRef.current.find((h) => h.id === tab.hostId);
    const name = draft.name.trim();
    const targets =
      scope === "aba" || host?.source !== "hydra"
        ? []
        : scope === "host"
          ? [host]
          : hostsRef.current.filter((h) => h.source === "hydra" && h.group === host.group);
    for (const h of targets) {
      await saveHost({ ...h, tabName: name, icon: draft.icon, color: draft.color });
    }
    if (targets.length) reloadHosts();
    const ids = new Set(targets.map((h) => h.id));
    setTabs((current) =>
      current.map((t) => {
        if (t.key !== key && !(t.hostId && ids.has(t.hostId))) return t;
        const auto = t.autoTitle ?? t.title;
        return withName({
          ...t,
          name: name || undefined,
          allowTitle: draft.allowTitle,
          nameBase: auto,
          autoTitle: auto,
          title: auto,
          color: draft.color || undefined,
          icon: draft.icon || autoIconOf(t),
          fixedIcon: Boolean(draft.icon),
        });
      }),
    );
  };

  /** Abre a IA para a aba em foco: o último comando e o que ele mostrou, ou um pedido novo. */
  const openAi = (mode: AiMode) => {
    const key = activeKeyRef.current;
    const tab = tabs.find((t) => t.key === key);
    const term = key ? terms.current.get(key) : undefined;
    let command = "";
    let output = "";
    if (mode === "explicar" && term && key) {
      const b = term.buffer.active;
      const last = lastCommand.current.get(key);
      // Do comando até o fim; sem comando, a tela visível.
      const from = last && last.row <= b.length - 1 ? last.row + 1 : b.viewportY;
      const lines: string[] = [];
      for (let y = from; y < b.length; y++) lines.push(b.getLine(y)?.translateToString(true) ?? "");
      output = lines.join("\n").replace(/\n+$/, "");
      command = last?.command ?? "";
    }
    setAi({ mode, key, command, output, context: describeTab(tab, shells) });
  };

  /** Aba ligada a uma porta serial. */
  const openSerial = useCallback(
    (options: SerialOptions) => {
      place(
        {
          key: newPaneKey(),
          shellId: "",
          title: `${options.port} · ${options.baud}`,
          icon: "serial",
          fixedIcon: true,
          exited: false,
          serial: options,
        },
        "tab",
      );
    },
    [place],
  );

  /** Divide o painel com foco abrindo outra sessão igual (o mesmo perfil ou o mesmo servidor). */
  const splitFocused = useCallback(
    (dir: Dir) => {
      const source = tabs.find((t) => t.key === activeKey);
      // Container e porta serial não se abrem duas vezes: o painel novo ganha um shell local.
      if (!source || source.docker || source.serial) {
        newTab(source?.docker || source?.serial ? undefined : source?.shellId, source ? dir : "tab");
        return;
      }
      if (source.ssh) {
        place({ ...source, key: newPaneKey(), exited: false, status: undefined }, dir);
        return;
      }
      newTab(source.shellId, dir);
    },
    [tabs, activeKey, newTab, place],
  );

  const saveAndMaybeConnect = useCallback(
    async (host: Host, andConnect: boolean) => {
      const saved = await saveHost(host);
      setEditingHost(null);
      reloadHosts();
      if (andConnect) connect(hostTarget(saved, hosts), saved.name, saved);
    },
    [connect, reloadHosts, hosts],
  );

  const removeHost = useCallback(
    async (host: Host) => {
      await deleteHost(host.id);
      setEditingHost(null);
      reloadHosts();
    },
    [reloadHosts],
  );

  /** Abre o shell ou os logs de um container numa aba. */
  const openContainer = useCallback(
    (place_: DockerPlace, container: Container, mode: "shell" | "logs") => {
      setContainersOpen(false);
      const name = container.service && container.project ? container.service : container.name;
      const docker: DockerSession = {
        context: place_.context,
        container: container.id,
        mode,
        name,
        where: place_.label,
      };
      const where = place_.context.kind === "ssh" ? ` @ ${place_.label}` : "";
      place({
        key: newPaneKey(),
        shellId: "",
        title: `${mode === "logs" ? "logs " : ""}${name}${where}`,
        icon: "docker",
        fixedIcon: true,
        exited: false,
        docker,
      });
    },
    [place],
  );

  /** Logs de um projeto compose numa aba. */
  const openComposeLogs = useCallback(
    (place_: DockerPlace, project: string) => {
      setContainersOpen(false);
      const where = place_.context.kind === "ssh" ? ` @ ${place_.label}` : "";
      place({
        key: newPaneKey(),
        shellId: "",
        title: `logs ${project}${where}`,
        icon: "docker",
        fixedIcon: true,
        exited: false,
        docker: {
          context: place_.context,
          container: project,
          mode: "compose-logs",
          name: project,
          where: place_.label,
        },
      });
    },
    [place],
  );

  /** Tira painéis; uma aba que fica sem nenhum fecha. */
  const removePanes = useCallback((keys: string[]) => {
    setPendingClose((p) => (p && p.keys.some((k) => keys.includes(k)) ? null : p));
    setTabs((current) => current.filter((t) => !keys.includes(t.key)));
    setGroups((current) => {
      const next: Group[] = [];
      let closedActive = -1;
      current.forEach((g, i) => {
        const before = leaves(g.root);
        let root: LayoutNode | null = g.root;
        for (const k of keys) root = root && remove(root, k);
        if (!root) {
          if (g.key === activeGroupRef.current) closedActive = i;
          return;
        }
        const after = leaves(root);
        const focus = after.includes(g.focus)
          ? g.focus
          : after[Math.min(Math.max(0, before.indexOf(g.focus) - 1), after.length - 1)];
        next.push({
          ...g,
          root,
          focus,
          zoom: g.zoom && after.includes(g.zoom) ? g.zoom : null,
        });
      });
      if (closedActive >= 0) {
        const neighborGroup = next[Math.min(closedActive, next.length - 1)];
        setActiveGroup(neighborGroup ? neighborGroup.key : null);
      }
      return next;
    });
  }, []);

  /** Fecha sessões, perguntando antes se a configuração pedir. */
  const requestClose = useCallback(
    async (keys: string[], title: string) => {
      const mode = settings?.config.terminal.confirmClose ?? "ativa";
      const live = keys.filter((k) => {
        const tab = tabs.find((t) => t.key === k);
        return tab && !tab.exited && sessions.current.has(k);
      });
      if (live.length === 0 || mode === "nunca") {
        removePanes(keys);
        return;
      }
      const running = (await Promise.all(live.map((k) => sessions.current.get(k)!.busy()))).flat();
      if (mode === "sempre" || running.length > 0) setPendingClose({ keys, title, running });
      else removePanes(keys);
    },
    [tabs, settings, removePanes],
  );

  const moveGroup = useCallback((key: string, index: number) => {
    setGroups((gs) => {
      const from = gs.findIndex((g) => g.key === key);
      if (from < 0) return gs;
      const next = [...gs];
      const [g] = next.splice(from, 1);
      next.splice(Math.max(0, Math.min(index, next.length)), 0, g);
      return next;
    });
  }, []);

  const closeGroup = useCallback(
    (key: string) => {
      const g = groups.find((x) => x.key === key);
      if (!g) return;
      setActiveGroup(key);
      const title = tabs.find((t) => t.key === g.focus)?.title ?? "aba";
      void requestClose(leaves(g.root), title);
    },
    [groups, tabs, requestClose],
  );

  const closePane = useCallback(() => {
    if (!activeKey) return;
    const title = tabs.find((t) => t.key === activeKey)?.title ?? "painel";
    void requestClose([activeKey], title);
  }, [activeKey, tabs, requestClose]);

  const updateTab = useCallback((key: string, patch: Partial<Tab>) => {
    setTabs((current) => current.map((t) => (t.key === key ? withName({ ...t, ...patch }) : t)));
  }, []);

  const toggleBroadcast = useCallback(() => {
    if (activeGroupRef.current)
      updateGroup(activeGroupRef.current, (g) => ({
        ...g,
        broadcast: !g.broadcast,
      }));
  }, [updateGroup]);

  const toggleZoom = useCallback(() => {
    if (activeGroupRef.current)
      updateGroup(activeGroupRef.current, (g) => ({
        ...g,
        zoom: g.zoom ? null : g.focus,
      }));
  }, [updateGroup]);

  // Primeira abertura: restaura as abas da última vez ou abre o perfil padrão.
  const started = useRef(false);
  const restored = useRef(false);
  useEffect(() => {
    if (!shells.length || !settings || started.current) return;
    started.current = true;
    const fresh = () => {
      restored.current = true;
      newTab();
    };
    if (!settings.config.terminal.restoreSessions) {
      fresh();
      return;
    }
    loadWorkspace()
      .then((text) => {
        const saved = text ? restoreWorkspace(text, shells) : null;
        if (!saved || saved.groups.length === 0) {
          fresh();
          return;
        }
        setTabs(saved.tabs);
        setGroups(saved.groups);
        setActiveGroup(saved.groups[Math.min(saved.active, saved.groups.length - 1)].key);
        restored.current = true;
      })
      .catch(fresh);
  }, [shells, settings, newTab]);

  // Guarda as abas a cada mudança (com uma pequena espera para juntar várias).
  const restoreOn = settings?.config.terminal.restoreSessions ?? true;
  useEffect(() => {
    if (!restored.current || !restoreOn) return;
    const timer = window.setTimeout(() => {
      void saveWorkspace(serializeWorkspace(groups, tabs, activeGroup)).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [groups, tabs, activeGroup, restoreOn]);

  // Atalhos do atalhos.toml. Rodam na fase de captura, antes do terminal receber a tecla.
  // Área do trilho: cada tela é uma página no lugar do terminal (uma de cada vez).
  const area: Area = containersOpen
    ? "containers"
    : requestsOpen
      ? "requisicoes"
      : searchOpen
        ? "busca"
        : snippetsOpen
          ? "snippets"
          : historyOpen
            ? "historico"
            : filesOpen
              ? "arquivos"
              : tunnelsOpen
                ? "tuneis"
                : recordingsOpen
                  ? "gravacoes"
                  : "terminal";
  const openArea = (next: Area) => {
    if (next === "terminal" && area === "terminal") {
      setSidebarOpen((open) => {
        localStorage.setItem("hydra.lateral", open ? "fechada" : "aberta");
        return !open;
      });
    }
    setContainersOpen(next === "containers");
    setRequestsOpen(next === "requisicoes");
    setSearchOpen(next === "busca");
    setHistoryOpen(next === "historico");
    setSnippetsOpen(next === "snippets");
    if (next !== "snippets") {
      setSnippetDraft(null);
      setSnippetFocus(null);
    }
    setFilesOpen(next === "arquivos");
    setTunnelsOpen(next === "tuneis");
    setRecordingsOpen(next === "gravacoes");
  };
  const dialogOpen =
    quickOpen ||
    serialOpen ||
    sheetOpen ||
    ai !== null ||
    editingHost !== null ||
    customizing !== null ||
    containersOpen ||
    filesOpen ||
    tunnelsOpen ||
    recordingsOpen ||
    palette !== null ||
    historyOpen ||
    snippetsOpen ||
    requestsOpen ||
    searchOpen ||
    configSection !== null;
  const state = useRef({
    tabs,
    groups,
    group,
    activeKey,
    newTab,
    splitFocused,
    closeGroup,
    closePane,
    removePanes,
    toggleBroadcast,
    toggleZoom,
    bindings,
    settings,
    pendingClose,
    dialogOpen,
  });
  state.current = {
    tabs,
    groups,
    group,
    activeKey,
    newTab,
    splitFocused,
    closeGroup,
    closePane,
    removePanes,
    toggleBroadcast,
    toggleZoom,
    bindings,
    settings,
    pendingClose,
    dialogOpen,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = state.current;
      // Com a conexão rápida, a paleta ou o cadastro aberto, as teclas são deles.
      if (s.dialogOpen) return;
      const match = findAction(s.bindings, e);
      const macro =
        !match &&
        s.settings?.macros.find((m) => {
          const found = findAction(compile({ macro: [m.keys] }), e);
          if (!found) return false;
          const tab = s.tabs.find((t) => t.key === s.activeKey);
          if (m.onlyIn.length === 0 || !tab) return m.onlyIn.length === 0;
          const scope = tab.hostId ? `host:${tab.hostId}` : `perfil:${tab.shellId}`;
          return m.onlyIn.includes(scope);
        });
      if (!match && !macro) return;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };

      if (macro) {
        stop();
        if (s.activeKey) sessions.current.get(s.activeKey)?.write(macro.send.replace(/\n/g, "\r"));
        return;
      }
      if (!match) return;

      // Com a confirmação aberta, o mesmo atalho de fechar confirma.
      if (s.pendingClose) {
        stop();
        if (match.action === "aba.fechar" || match.action === "painel.fechar") s.removePanes(s.pendingClose.keys);
        return;
      }

      const g = s.group;
      const index = s.groups.findIndex((x) => x.key === g?.key);
      const panes = g ? leaves(g.root).length : 0;
      switch (match.action) {
        case "aba.renomear":
          if (!g) return;
          setCustomizing(g.focus);
          break;
        case "aba.nova":
          s.newTab();
          break;
        case "aba.fechar":
          if (g) s.closeGroup(g.key);
          break;
        case "aba.proxima":
        case "aba.anterior":
          if (s.groups.length) {
            const step = match.action === "aba.proxima" ? 1 : -1;
            setActiveGroup(s.groups[(index + step + s.groups.length) % s.groups.length].key);
          }
          break;
        case "aba.ir_para": {
          const target = s.groups[(match.index ?? 1) - 1];
          if (target) setActiveGroup(target.key);
          break;
        }
        case "painel.dividir_lado":
          s.splitFocused("row");
          break;
        case "painel.dividir_baixo":
          s.splitFocused("col");
          break;
        case "painel.foco": {
          // Sem painel nessa direção, a tecla segue para o shell.
          const next = g && match.arrow ? neighbor(g.root, g.focus, match.arrow) : null;
          if (!g || !next) return;
          setGroups((gs) => gs.map((x) => (x.key === g.key ? { ...x, focus: next, zoom: x.zoom ? next : null } : x)));
          break;
        }
        case "painel.redimensionar": {
          if (!g || !match.arrow || panes < 2) return;
          const root = resize(g.root, g.focus, match.arrow);
          if (root === g.root) return;
          setGroups((gs) => gs.map((x) => (x.key === g.key ? { ...x, root } : x)));
          break;
        }
        case "painel.maximizar":
          if (panes < 2) return;
          s.toggleZoom();
          break;
        case "painel.fechar":
          s.closePane();
          break;
        case "painel.broadcast":
          if (panes < 2) return;
          s.toggleBroadcast();
          break;
        case "terminal.copiar":
        case "terminal.colar":
        case "terminal.buscar":
        case "terminal.limpar":
          if (!g) return;
          sendTerminalAction(match.action);
          break;
        case "terminal.fonte_maior":
          setFontDelta((d) => d + 1);
          break;
        case "terminal.fonte_menor":
          setFontDelta((d) => d - 1);
          break;
        case "terminal.fonte_padrao":
          setFontDelta(0);
          break;
        case "ssh.conexao_rapida":
          setQuickOpen(true);
          break;
        case "ssh.nova_conexao":
          setEditingHost(emptyHost());
          break;
        case "docker.painel":
          openArea("containers");
          break;
        case "app.atalhos":
          setSheetOpen(true);
          break;
        case "app.paleta":
          setPalette(">");
          break;
        case "app.historico":
          openArea("historico");
          break;
        case "app.snippets":
          openArea("snippets");
          break;
        case "req.painel":
          openArea("requisicoes");
          break;
        case "busca.abrir":
          openArea("busca");
          break;
        default:
          // Ação ainda não implementada: deixa a tecla seguir para o terminal.
          return;
      }
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const shortcuts = settings?.shortcuts ?? {};
  // "Rodar no terminal" usa curl.exe no PowerShell/cmd local (lá `curl` pode ser o Invoke-WebRequest).
  const activeTab = tabs.find((t) => t.key === activeKey);
  const isWindowsTerminal =
    !!activeTab && !activeTab.ssh && !activeTab.docker && navigator.userAgent.includes("Windows");
  // Onde há Docker: este computador e as abas SSH conectadas.
  const dockerPlaces: DockerPlace[] = [
    {
      key: "local",
      label: "Este computador",
      icon: localIcon(),
      context: { kind: "local" },
      host: "localhost",
    },
    ...tabs
      .filter((t) => t.ssh && !t.docker && !t.exited && t.status === "conectado" && sessions.current.has(t.key))
      .map((t) => ({
        key: t.key,
        label: t.title,
        icon: t.icon,
        context: {
          kind: "ssh" as const,
          sessionId: sessions.current.get(t.key)!.id,
        },
        host: t.ssh!.host,
        hasDocker: t.hasDocker,
      })),
  ];
  const sshPlaces: TunnelPlace[] = tabs
    .filter((t) => t.ssh && !t.docker && !t.exited && t.status === "conectado" && sessions.current.has(t.key))
    .map((t) => ({
      key: t.key,
      label: t.title,
      icon: t.icon,
      hostId: t.hostId,
      sessionId: sessions.current.get(t.key)!.id,
    }));
  const tunnels = useTunnels(sshPlaces);
  // Conectar pelos túneis ou pelos containers: a página sai da frente enquanto conecta (senha e
  // confirmação do servidor são perguntadas no terminal) e volta quando a conexão abre.
  const returnTo = useRef<{ area: Area; at: number } | null>(null);
  const connectAndReturn = (host: Host, back: Area) => {
    returnTo.current = { area: back, at: Date.now() };
    openArea("terminal");
    connect(hostTarget(host, hosts), host.name, host);
  };
  const saveServer = async ({ user, address, port }: NewServer) => {
    const saved = await saveHost({ ...emptyHost(), name: user ? `${user}@${address}` : address, address, port, user });
    reloadHosts();
    return saved;
  };
  const sshCount = sshPlaces.length;
  const lastSshCount = useRef(sshCount);
  useEffect(() => {
    const back = returnTo.current;
    if (sshCount > lastSshCount.current && back && back.at > Date.now() - 120_000) {
      returnTo.current = null;
      openArea(back.area);
    }
    lastSshCount.current = sshCount;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sshCount]);
  /** Mostra uma aba (painel) pelo seu key, saindo da página aberta. */
  const showPane = (key: string) => {
    const g = groups.find((x) => leaves(x.root).includes(key));
    if (!g) return false;
    setGroups((gs) => gs.map((x) => (x.key === g.key ? { ...x, focus: key } : x)));
    setActiveGroup(g.key);
    openArea("terminal");
    return true;
  };
  const recordPlaces: RecordPlace[] = tabs.flatMap((t) => {
    const session = sessions.current.get(t.key);
    if (!session || t.exited || (t.ssh && t.status !== "conectado")) return [];
    const host = t.hostId ? hosts.find((h) => h.id === t.hostId) : undefined;
    return [
      {
        key: t.key,
        sessionId: session.id,
        title: t.ssh && !t.docker ? placeOf(t) : t.title,
        host: placeOf(t),
        icon: t.icon,
        group: t.ssh && !t.docker ? host?.group : undefined,
        size: session.size,
      },
    ];
  });
  const recordingRules = settings?.config.recording ?? { groups: [], days: 30 };
  const recordings = useRecordings(recordPlaces, recordingRules.groups);
  const activeDockerPlace = dockerPlaces.some((p) => p.key === activeKey) ? activeKey! : "local";
  const closeLabel = label(shortcuts, "aba.fechar");
  const cancelClose = useCallback(() => {
    setPendingClose(null);
  }, []);

  // A barra mostra uma entrada por aba, com o título e o ícone do painel com foco.
  const barTabs: Tab[] = groups.flatMap((g) => {
    const t = tabs.find((x) => x.key === g.focus);
    return t
      ? [
          {
            ...t,
            key: g.key,
            panes: leaves(g.root).length,
            broadcast: g.broadcast,
          },
        ]
      : [];
  });

  const paletteCommands = (): PaletteItem[] => {
    const key = (action: string) => ({
      hint: label(shortcuts, action),
      hintIsKey: true,
    });
    const panes = group ? leaves(group.root).length : 0;
    const items: PaletteItem[] = [
      {
        id: "aba.nova",
        group: "Abas",
        label: "Nova aba",
        ...key("aba.nova"),
        run: () => newTab(),
      },
      {
        id: "aba.fechar",
        group: "Abas",
        label: "Fechar aba",
        ...key("aba.fechar"),
        run: () => group && closeGroup(group.key),
      },
      {
        id: "lateral.recolher",
        group: "Conexões",
        label: "Recolher todos os grupos da lateral",
        run: () => {
          setSidebarOpen(true);
          setFold((f) => ({ open: false, n: (f?.n ?? 0) + 1 }));
        },
      },
      {
        id: "lateral.expandir",
        group: "Conexões",
        label: "Expandir todos os grupos da lateral",
        run: () => {
          setSidebarOpen(true);
          setFold((f) => ({ open: true, n: (f?.n ?? 0) + 1 }));
        },
      },
      {
        id: "aba.renomear",
        group: "Abas",
        label: "Personalizar sessão (nome, ícone e cor)",
        ...key("aba.renomear"),
        run: () => group && setCustomizing(group.focus),
      },
      {
        id: "painel.lado",
        group: "Painéis",
        label: "Dividir lado a lado",
        ...key("painel.dividir_lado"),
        run: () => splitFocused("row"),
      },
      {
        id: "painel.baixo",
        group: "Painéis",
        label: "Dividir em cima e embaixo",
        ...key("painel.dividir_baixo"),
        run: () => splitFocused("col"),
      },
    ];
    if (panes > 1) {
      items.push(
        {
          id: "painel.max",
          group: "Painéis",
          label: group?.zoom ? "Restaurar painéis" : "Maximizar painel",
          ...key("painel.maximizar"),
          run: toggleZoom,
        },
        {
          id: "painel.fechar",
          group: "Painéis",
          label: "Fechar painel",
          ...key("painel.fechar"),
          run: closePane,
        },
        {
          id: "painel.broadcast",
          group: "Painéis",
          label: group?.broadcast ? "Desligar broadcast" : "Ligar broadcast (digitar em todos os painéis)",
          ...key("painel.broadcast"),
          run: toggleBroadcast,
        },
      );
    }
    items.push(
      {
        id: "ssh.rapida",
        group: "Conexões",
        label: "Conexão rápida",
        ...key("ssh.conexao_rapida"),
        icon: "ssh",
        run: () => setQuickOpen(true),
      },
      {
        id: "ssh.nova",
        group: "Conexões",
        label: "Nova conexão SSH",
        ...key("ssh.nova_conexao"),
        icon: "ssh",
        run: () => setEditingHost(emptyHost()),
      },
      {
        id: "serial.nova",
        group: "Conexões",
        label: "Conexão serial (COM, USB)",
        icon: "serial",
        run: () => setSerialOpen(true),
      },
      {
        id: "ia.explicar",
        group: "IA",
        label: "IA: explicar o último comando",
        run: () => openAi("explicar"),
      },
      {
        id: "ia.sugerir",
        group: "IA",
        label: "IA: sugerir um comando",
        run: () => openAi("sugerir"),
      },
      {
        id: "app.historico",
        group: "Histórico",
        label: "Histórico de comandos",
        ...key("app.historico"),
        run: () => openArea("historico"),
      },
      {
        id: "app.snippets",
        group: "Snippets",
        label: "Snippets",
        ...key("app.snippets"),
        run: () => openArea("snippets"),
      },
      {
        id: "app.snippets.novo",
        group: "Snippets",
        label: "Novo snippet",
        run: () => {
          setSnippetDraft({ id: "", name: "", command: "", group: "" });
          openArea("snippets");
        },
      },
      {
        id: "app.gravacoes",
        group: "Gravações",
        label: "Gravações de sessão",
        run: () => openArea("gravacoes"),
      },
      ...recordPlaces
        .filter((p) => p.key === activeKey)
        .map((p) => ({
          id: "aba.gravar",
          group: "Gravações",
          label: recordings.active[p.sessionId] ? `Parar a gravação de ${p.title}` : `Gravar ${p.title}`,
          run: () => void (recordings.active[p.sessionId] ? recordings.stop(p.sessionId) : recordings.start(p)),
        })),
      {
        id: "app.tuneis",
        group: "Túneis",
        label: "Túneis (redirecionar portas)",
        run: () => openArea("tuneis"),
      },
      {
        id: "app.arquivos",
        group: "Arquivos",
        label: "Arquivos (SFTP) da conexão",
        run: () => openArea("arquivos"),
      },
      {
        id: "docker.painel",
        group: "Docker",
        label: "Docker: abrir tela de containers",
        ...key("docker.painel"),
        icon: "docker",
        run: () => openArea("containers"),
      },
      {
        id: "req.painel",
        group: "Requisições",
        label: "Requisições HTTP",
        ...key("req.painel"),
        run: () => openArea("requisicoes"),
      },
      ...(
        [
          ["req.nova", "Nova requisição", "nova"],
          ["req.importar", "Importar coleção (Postman, Insomnia, .http ou curl)", "importar"],
          ["req.historico", "Histórico de envios", "historico"],
          ["req.ambientes", "Ambientes e variáveis", "ambientes"],
          ["req.enviar", "Enviar a requisição aberta", "enviar"],
          ["req.curl", "Copiar a requisição aberta como curl", "curl"],
        ] as const
      ).map(([id, text, kind]) => ({
        id,
        group: "Requisições",
        label: text,
        run: () => {
          setReqCommand({ kind, n: Date.now() });
          openArea("requisicoes");
        },
      })),
      {
        id: "busca.significado",
        group: "Busca",
        label: "Buscar por significado",
        run: () => {
          setSearchCommand({ kind: "significado", n: Date.now() });
          openArea("busca");
        },
      },
      {
        id: "busca.palavra",
        group: "Busca",
        label: "Buscar por palavra",
        run: () => {
          setSearchCommand({ kind: "palavra", n: Date.now() });
          openArea("busca");
        },
      },
      {
        id: "busca.abrir",
        group: "Busca",
        label: "Busca inteligente (comandos e respostas HTTP)",
        ...key("busca.abrir"),
        run: () => openArea("busca"),
      },
      {
        id: "fonte.maior",
        group: "Terminal",
        label: "Aumentar a fonte",
        ...key("terminal.fonte_maior"),
        run: () => setFontDelta((d) => d + 1),
      },
      {
        id: "fonte.menor",
        group: "Terminal",
        label: "Diminuir a fonte",
        ...key("terminal.fonte_menor"),
        run: () => setFontDelta((d) => d - 1),
      },
      {
        id: "fonte.padrao",
        group: "Terminal",
        label: "Fonte no tamanho padrão",
        ...key("terminal.fonte_padrao"),
        run: () => setFontDelta(0),
      },
      {
        id: "app.plugins",
        group: "Plugins",
        label: "Plugins: gerenciar",
        run: () => setConfigSection("plugins"),
      },
      ...pluginCommands.map((c) => ({
        id: `plugin.${c.plugin}.${c.id}`,
        group: "Plugins",
        label: `${c.pluginName}: ${c.label}`,
        run: () => hostRef.current?.runCommand(c.plugin, c.id),
      })),
      ...[...THEMES, ...pluginThemes].map((t) => ({
        id: `tema.${t.id}`,
        group: "Tema",
        label: `Tema: ${t.name}`,
        hint: t.id === theme.id ? "atual" : undefined,
        run: () => void setTheme(t.id).catch((err) => setError(String(err))),
      })),
      ...shells.map((s) => ({
        id: `perfil.${s.id}`,
        group: "Perfis",
        label: `Nova aba: ${s.name}`,
        icon: s.icon,
        run: () => newTab(s.id),
      })),
    );
    return items;
  };

  const palettePlaces = (): PaletteItem[] => [
    ...groups.flatMap((g, i) => {
      const t = tabs.find((x) => x.key === g.focus);
      if (!t) return [];
      const count = leaves(g.root).length;
      return [
        {
          id: `aba.${g.key}`,
          group: "Abas abertas",
          label: t.title,
          hint: count > 1 ? `${count} painéis` : i < 9 ? `aba ${i + 1}` : undefined,
          icon: t.icon,
          run: () => setActiveGroup(g.key),
        },
      ];
    }),
    ...hosts.map((h) => ({
      id: `host.${h.id}`,
      group: "Conexões",
      label: h.name,
      hint: `${h.user ? `${h.user}@` : ""}${h.address}`,
      icon: h.icon || h.os || "ssh",
      run: () => connect(hostTarget(h, hosts), h.name, h),
    })),
    ...savedRequests.map((r) => ({
      id: `req.${r.collection}.${r.key}`,
      group: "Requisições salvas",
      label: r.name.toUpperCase().startsWith(`${r.method} `) ? r.name : `${r.method} ${r.name}`,
      hint: r.collection,
      run: () => {
        setReqCommand({ kind: "abrir", collection: r.collection, key: r.key, n: Date.now() });
        openArea("requisicoes");
      },
    })),
    ...snippets.map((s) => ({
      id: `snippet.${s.id}`,
      group: "Snippets",
      label: s.name,
      hint: s.command.split("\n")[0],
      run: () => {
        setSnippetFocus(s.id);
        openArea("snippets");
      },
    })),
    ...shells.map((s) => ({
      id: `perfil.${s.id}`,
      group: "Perfis",
      label: s.name,
      icon: s.icon,
      run: () => newTab(s.id),
    })),
  ];

  return (
    <div className="app">
      <TitleBar
        pluginStatus={pluginStatus}
        onPluginStatus={(s) => s.command && hostRef.current?.runCommand(s.plugin, s.command)}
        onSearch={() => setPalette("")}
        searchHint={label(shortcuts, "app.paleta")}
      />
      <TabBar
        tabs={barTabs}
        activeKey={activeGroup}
        shells={shells}
        hosts={hosts}
        newTabHint={label(shortcuts, "aba.nova")}
        quickConnectHint={label(shortcuts, "ssh.conexao_rapida")}
        newHostHint={label(shortcuts, "ssh.nova_conexao")}
        onSelect={setActiveGroup}
        onClose={closeGroup}
        onCustomize={(key) => {
          const g = groups.find((x) => x.key === key);
          if (g) setCustomizing(g.focus);
        }}
        onMove={moveGroup}
        onNew={newTab}
        onConnectHost={(host) => connect(hostTarget(host, hosts), host.name, host)}
        onEditHost={setEditingHost}
        onQuickConnect={() => setQuickOpen(true)}
        onNewHost={() => setEditingHost(emptyHost())}
        onSerial={() => setSerialOpen(true)}
        containersHint={label(shortcuts, "docker.painel")}
        onContainers={() => openArea("containers")}
      />
      <div className="app__frame">
        <Rail
          area={area}
          sidebarOpen={sidebarOpen}
          hints={{
            containers: label(shortcuts, "docker.painel"),
            requisicoes: label(shortcuts, "req.painel"),
            busca: label(shortcuts, "busca.abrir"),
            historico: label(shortcuts, "app.historico"),
            snippets: label(shortcuts, "app.snippets"),
          }}
          onArea={openArea}
          onConfig={() => setConfigSection("aparencia")}
        />
        {area === "terminal" && sidebarOpen && (
          <ConnectionsSidebar
            hosts={hosts}
            shells={shells}
            tabs={tabs}
            newHostHint={label(shortcuts, "ssh.nova_conexao")}
            onConnect={(host) => connect(hostTarget(host, hosts), host.name, host)}
            onEdit={setEditingHost}
            onNewHost={() => setEditingHost(emptyHost())}
            onOpenShell={(id) => newTab(id)}
            onSerial={() => setSerialOpen(true)}
            fold={fold}
            onFoldDone={() => setFold(undefined)}
          />
        )}
        <div className="app__content">
          <main className="app__body">
            {groups.map((g) => {
              const { panes: rects, bars } = compute(g.root);
              const multi = rects.size > 1;
              const zoomed = multi && g.zoom ? g.zoom : null;
              const receiving = leaves(g.root).filter((k) => !tabs.find((t) => t.key === k)?.muted);
              return (
                <div key={g.key} className={`app__group${g.key === activeGroup ? " app__group--active" : ""}`}>
                  {multi && g.broadcast && (
                    <div className="broadcast-bar" role="status">
                      <strong>Broadcast ligado</strong>
                      <span>
                        tudo que você digitar vai para {receiving.length} de {rects.size} painéis
                      </span>
                      <button
                        className="row-btn"
                        onClick={() => updateGroup(g.key, (x) => ({ ...x, broadcast: false }))}
                      >
                        Desligar
                      </button>
                    </div>
                  )}
                  <div className="app__panes">
                    {tabs
                      .filter((tab) => rects.has(tab.key))
                      .map((tab) => {
                        const rect = zoomed ? (zoomed === tab.key ? FULL : null) : rects.get(tab.key)!;
                        const focused = tab.key === g.focus;
                        return (
                          <div
                            key={tab.key}
                            className={`app__pane${multi ? " app__pane--split" : ""}${focused && multi ? " is-focused" : ""}${
                              g.broadcast && multi && !tab.muted ? " is-receiving" : ""
                            }`}
                            style={rect ? rectStyle(rect) : { visibility: "hidden" }}
                            onMouseDown={() => {
                              if (!focused)
                                updateGroup(g.key, (x) => ({
                                  ...x,
                                  focus: tab.key,
                                }));
                            }}
                          >
                            {multi && (
                              <div className="pane-head">
                                <span className="pane-head__title">{tab.title}</span>
                                {g.broadcast && (
                                  <label className="pane-head__check">
                                    <input
                                      type="checkbox"
                                      checked={!tab.muted}
                                      onChange={(e) =>
                                        updateTab(tab.key, {
                                          muted: !e.target.checked,
                                        })
                                      }
                                    />
                                    {tab.muted ? "fora do broadcast" : "recebendo"}
                                  </label>
                                )}
                                <button
                                  className="pane-head__close"
                                  aria-label={`Fechar painel ${tab.title}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void requestClose([tab.key], tab.title);
                                  }}
                                >
                                  ×
                                </button>
                              </div>
                            )}
                            <div className="app__term">
                              <TerminalView
                                shellId={tab.shellId}
                                ssh={tab.ssh}
                                docker={tab.docker}
                                serial={tab.serial}
                                active={g.key === activeGroup && focused && !pendingClose && !dialogOpen}
                                appearance={appearance}
                                onInput={
                                  multi && g.broadcast && !tab.muted
                                    ? (data) => {
                                        for (const k of receiving) sessions.current.get(k)?.write(data);
                                      }
                                    : undefined
                                }
                                onPrompt={() => {
                                  // Logo depois de começar, o prompt na tela ainda é o de antes: confere de novo depois.
                                  const early = 1500 - (Date.now() - (programAt.current.get(tab.key) ?? 0));
                                  if (early > 0) {
                                    window.setTimeout(() => {
                                      const t = terms.current.get(tab.key);
                                      if (t && atEmptyPrompt(t))
                                        setTabs((cur) =>
                                          cur.map((x) =>
                                            x.key === tab.key && x.program ? { ...x, program: undefined } : x,
                                          ),
                                        );
                                    }, early + 50);
                                    return;
                                  }
                                  // A aba deste fechamento pode estar velha (o terminal não redesenha): confere no estado atual.
                                  setTabs((cur) =>
                                    cur.some((t) => t.key === tab.key && t.program)
                                      ? cur.map((t) => (t.key === tab.key ? { ...t, program: undefined } : t))
                                      : cur,
                                  );
                                }}
                                onCommand={
                                  tab.docker?.mode === "shell" || !tab.docker
                                    ? (command) => {
                                        recordCommand(tab, command);
                                        const program = programOf(command);
                                        if (program) {
                                          programAt.current.set(tab.key, Date.now());
                                          updateTab(tab.key, { program });
                                        }
                                        const t = terms.current.get(tab.key);
                                        if (t) {
                                          const b = t.buffer.active;
                                          lastCommand.current.set(tab.key, { command, row: b.baseY + b.cursorY });
                                        }
                                        const s = sessions.current.get(tab.key);
                                        if (s) recordings.mark(s.id, command);
                                      }
                                    : undefined
                                }
                                suggest={
                                  (tab.docker && tab.docker.mode !== "shell") || tab.serial
                                    ? undefined
                                    : (typed) => suggestFor(tab, typed)
                                }
                                isAcceptKey={isAcceptKey}
                                onReady={(handle) => terms.current.set(tab.key, handle.term)}
                                onSession={(session) => {
                                  if (session) sessions.current.set(tab.key, session);
                                  else {
                                    sessions.current.delete(tab.key);
                                    terms.current.delete(tab.key);
                                    lastCommand.current.delete(tab.key);
                                  }
                                }}
                                onTitle={(title) => {
                                  const clean = cleanTitle(title, tab.autoTitle ?? tab.title);
                                  const program = programOf(title);
                                  updateTab(
                                    tab.key,
                                    program
                                      ? { title: clean, autoTitle: clean, program }
                                      : { title: clean, autoTitle: clean },
                                  );
                                }}
                                onState={(status) => updateTab(tab.key, { status, exited: false })}
                                onInfo={(info) => {
                                  updateTab(
                                    tab.key,
                                    tab.fixedIcon
                                      ? { hasDocker: info.docker, osIcon: info.os }
                                      : { icon: info.os, hasDocker: info.docker, osIcon: info.os },
                                  );
                                  // Guarda o sistema na conexão salva, para o ícone aparecer antes de conectar.
                                  const host = hostsRef.current.find((h) => h.id === tab.hostId);
                                  if (
                                    host?.source === "hydra" &&
                                    (host.os !== info.os || host.osVersion !== info.osVersion)
                                  ) {
                                    saveHost({
                                      ...host,
                                      os: info.os,
                                      osVersion: info.osVersion,
                                    })
                                      .then(reloadHosts)
                                      .catch(() => {});
                                  }
                                }}
                                onExit={(code) => {
                                  // Saída normal fecha o painel; com erro, ele fica aberto para ler a mensagem.
                                  if (code === 0) removePanes([tab.key]);
                                  else updateTab(tab.key, { exited: true });
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    {!zoomed &&
                      bars.map((bar) => (
                        <Divider
                          key={bar.path}
                          bar={bar}
                          onRatio={(ratio) =>
                            updateGroup(g.key, (x) => ({
                              ...x,
                              root: setRatio(x.root, bar.path, ratio),
                            }))
                          }
                        />
                      ))}
                  </div>
                </div>
              );
            })}
            {welcomeKey &&
              welcomeKey === activeKey &&
              area === "terminal" &&
              settings &&
              settings.config.terminal.welcome !== false && (
                <WelcomeBanner
                  version={appVersion}
                  hints={[
                    { label: "paleta de comandos", keys: label(shortcuts, "app.paleta") },
                    { label: "nova conexão SSH", keys: label(shortcuts, "ssh.nova_conexao") },
                    { label: "snippets", keys: label(shortcuts, "app.snippets") },
                    { label: "todos os atalhos", keys: label(shortcuts, "app.atalhos") },
                  ]}
                  onClose={closeWelcome}
                  onNever={() => {
                    closeWelcome();
                    void setConfigValue("terminal", "boas_vindas", false).catch(() => {});
                  }}
                />
              )}
            {groups.length === 0 && (
              <div className="app__empty">
                {error ? <p>Não foi possível listar os shells: {error}</p> : <p>Nenhuma aba aberta.</p>}
                {shells.length > 0 && <button onClick={() => newTab()}>Nova aba</button>}
              </div>
            )}
            {settings && settings.errors.length + hostErrors.length > 0 && (
              <div className="app__config-error" role="status">
                <strong>Problema na configuração</strong> (o resto continua no padrão)
                {[...settings.errors, ...hostErrors].map((e) => (
                  <pre key={e}>{e}</pre>
                ))}
              </div>
            )}
          </main>
          {area !== "terminal" && (
            <div className="app__page">
              {snippetsOpen && (
                <SnippetsPanel
                  snippets={snippets}
                  loading={snippetsLoading}
                  target={activeTab && !activeTab.exited ? activeTab.title : ""}
                  shortcut={label(shortcuts, "app.snippets")}
                  draft={snippetDraft}
                  focusId={snippetFocus}
                  onRun={(snippet, command, run) => {
                    const session = activeKey ? sessions.current.get(activeKey) : undefined;
                    if (!session) return;
                    openArea("terminal");
                    session.write(command + (run ? "\r" : ""));
                    const program = run ? programOf(command) : null;
                    if (program && activeKey) {
                      programAt.current.set(activeKey, Date.now());
                      updateTab(activeKey, { program });
                    }
                    setSnippets((all) =>
                      all.map((s) =>
                        s.id === snippet.id ? { ...s, uses: (s.uses ?? 0) + 1, lastUsed: Date.now() } : s,
                      ),
                    );
                    void markSnippetUsed(snippet.id).catch(() => {});
                  }}
                  onSave={async (snippet) => {
                    const saved = await saveSnippet(snippet);
                    setSnippetDraft(null);
                    setSnippets((all) =>
                      all.some((s) => s.id === saved.id)
                        ? all.map((s) => (s.id === saved.id ? saved : s))
                        : [...all, saved],
                    );
                    return saved;
                  }}
                  onRemove={(snippet) => {
                    setSnippets((all) => all.filter((s) => s.id !== snippet.id));
                    void removeSnippet(snippet.id).catch(() => reloadSnippets());
                  }}
                  onClose={() => openArea("terminal")}
                />
              )}
              {historyOpen && (
                <HistoryPanel
                  entries={history}
                  shortcut={label(shortcuts, "app.historico")}
                  onUse={(command, run) => {
                    setHistoryOpen(false);
                    if (activeKey) sessions.current.get(activeKey)?.write(command + (run ? "\r" : ""));
                  }}
                  onFavorite={(entry) => {
                    setHistory((h) => h.map((e) => (e.id === entry.id ? { ...e, favorite: !e.favorite } : e)));
                    void setHistoryFavorite(entry.id, !entry.favorite).catch(() => {});
                  }}
                  onRemove={(entry) => {
                    setHistory((h) => h.filter((e) => e.id !== entry.id));
                    void removeHistory(entry.id).catch(() => {});
                  }}
                  onClear={(keepFavorites) => {
                    setHistory((h) => (keepFavorites ? h.filter((e) => e.favorite) : []));
                    void clearHistory(keepFavorites).catch(() => {});
                  }}
                  onClose={() => setHistoryOpen(false)}
                />
              )}
              {searchOpen && (
                <SearchPanel
                  command={searchCommand}
                  onCommandDone={() => setSearchCommand(null)}
                  shortcut={label(shortcuts, "busca.abrir")}
                  onUseCommand={(command, run) => {
                    setSearchOpen(false);
                    if (activeKey) sessions.current.get(activeKey)?.write(command + (run ? "\r" : ""));
                  }}
                  onOpenRequests={(target) => {
                    setSearchOpen(false);
                    openArea("requisicoes");
                    if (target) setReqCommand({ kind: "abrir", ...target, n: Date.now() });
                  }}
                  onOpenRecording={(id, at) => {
                    setSearchOpen(false);
                    openArea("gravacoes");
                    setRecordingFocus((f) => ({ id, at, n: (f?.n ?? 0) + 1 }));
                  }}
                  onOpenSnippet={(id) => {
                    setSearchOpen(false);
                    openArea("snippets");
                    setSnippetFocus(id);
                  }}
                  onClose={() => setSearchOpen(false)}
                />
              )}
              {requestsOpen && (
                <RequestsPanel
                  command={reqCommand}
                  routes={sshPlaces.map((p) => ({ hostId: p.hostId, label: p.label, sessionId: p.sessionId }))}
                  onCommandDone={() => setReqCommand(null)}
                  onSaveSnippet={(draft) => {
                    setSnippetDraft({ id: "", ...draft });
                    openArea("snippets");
                  }}
                  shortcut={label(shortcuts, "req.painel")}
                  terminalIsWindows={isWindowsTerminal}
                  onRunInTerminal={
                    activeKey
                      ? (command) => {
                          setRequestsOpen(false);
                          sessions.current.get(activeKey)?.write(command);
                        }
                      : null
                  }
                  onClose={() => setRequestsOpen(false)}
                />
              )}
              {recordingsOpen && (
                <RecordingsPage
                  recordings={recordings}
                  places={recordPlaces}
                  activeKey={activeKey}
                  appearance={appearance}
                  rules={recordingRules}
                  hostGroups={hosts.map((h) => h.group)}
                  focus={recordingFocus}
                  onClose={() => setRecordingsOpen(false)}
                />
              )}
              {tunnelsOpen && (
                <TunnelsPage
                  tunnels={tunnels}
                  places={sshPlaces}
                  hosts={hosts}
                  initialKey={sshPlaces.some((p) => p.key === activeKey) ? activeKey : null}
                  localIcon={localIcon()}
                  onConnectHost={(host) => connectAndReturn(host, "tuneis")}
                  onSaveServer={saveServer}
                  onOpenTerminal={(d) => {
                    const place = tunnels.placeFor(d);
                    if (place && showPane(place.key)) return;
                    const host = hosts.find((h) => h.id === d.hostId);
                    if (!host) return;
                    setTunnelsOpen(false);
                    connect(hostTarget(host, hosts), host.name, host);
                  }}
                  onClose={() => setTunnelsOpen(false)}
                />
              )}
              {filesOpen && (
                <FilesPage
                  places={dockerPlaces
                    .filter((p) => p.context.kind === "ssh")
                    .map((p) => {
                      const tab = tabs.find((t) => t.key === p.key);
                      return {
                        key: p.key,
                        label: p.label,
                        icon: p.icon,
                        who: tab?.ssh ? `${tab.ssh.user ? `${tab.ssh.user}@` : ""}${tab.ssh.host}` : p.label,
                        sessionId: p.context.kind === "ssh" ? p.context.sessionId : "",
                      };
                    })}
                  initialKey={activeDockerPlace === "local" ? null : activeDockerPlace}
                  localIcon={localIcon()}
                  onConnect={() => openArea("terminal")}
                  onClose={() => setFilesOpen(false)}
                />
              )}
              {containersOpen && (
                <ContainersPanel
                  places={dockerPlaces}
                  initialKey={activeDockerPlace}
                  shortcut={label(shortcuts, "docker.painel")}
                  onOpen={openContainer}
                  onComposeLogs={openComposeLogs}
                  hosts={hosts.filter((h) => !sshPlaces.some((p) => p.hostId === h.id))}
                  onConnectHost={(host) => connectAndReturn(host, "containers")}
                  onSaveServer={saveServer}
                  onClose={() => setContainersOpen(false)}
                />
              )}
            </div>
          )}
        </div>
      </div>
      <StatusBar
        tabs={tabs}
        tunnels={tunnels.active}
        recording={recordings.count}
        active={tabs.find((t) => t.key === activeKey) ?? null}
        paletteHint={label(shortcuts, "app.paleta")}
        onPalette={() => setPalette(">")}
        shortcutsHint={label(shortcuts, "app.atalhos")}
        onShortcuts={() => setSheetOpen(true)}
        onAbout={() => setConfigSection("sobre")}
      />
      {customizing &&
        (() => {
          const tab = tabs.find((t) => t.key === customizing);
          if (!tab) return null;
          return (
            <SessionDialog
              tab={tab}
              host={hosts.find((h) => h.id === tab.hostId)}
              autoIcon={autoIconOf(tab)}
              onApply={(draft, scope) => customizeTab(tab.key, draft, scope)}
              onClose={() => {
                setCustomizing(null);
                terms.current.get(tab.key)?.focus();
              }}
            />
          );
        })()}
      {pendingClose && (
        <CloseTabDialog
          title={pendingClose.title}
          running={pendingClose.running}
          closeShortcut={closeLabel}
          onConfirm={() => removePanes(pendingClose.keys)}
          onCancel={cancelClose}
        />
      )}
      {palette !== null && (
        <CommandPalette
          commands={paletteCommands().map((item) => ({
            ...item,
            // Ações da paleta passam pelos plugins que interceptam "acao".
            run: () => {
              const host = hostRef.current;
              if (!host?.intercepts("acao")) return item.run();
              void host.intercept("acao", item.id).then((r) => {
                if (r.cancel) toast(r.by ?? "Plugin", `A ação "${item.label}" foi barrada por este plugin.`);
                else item.run();
              });
            },
          }))}
          places={palettePlaces()}
          initial={palette}
          shortcut={label(shortcuts, "app.paleta")}
          onClose={() => setPalette(null)}
        />
      )}
      {ai && (
        <AiPanel
          mode={ai.mode}
          command={ai.command}
          output={ai.output}
          context={ai.context}
          onClose={() => setAi(null)}
          onOpenSettings={() => {
            setAi(null);
            setConfigSection("ia");
          }}
          onPaste={(command) => {
            // Sem Enter: a pessoa confere e roda.
            if (ai.key) sessions.current.get(ai.key)?.write(command.replace(/[\r\n]+/g, " "));
            setAi(null);
          }}
        />
      )}
      {sheetOpen && (
        <ShortcutsSheet
          shortcuts={shortcuts}
          onClose={() => setSheetOpen(false)}
          onPassThrough={() => {
            setSheetOpen(false);
            // Ctrl+letra vira o caractere de controle (Ctrl+K = 0x0B), como o shell esperaria.
            const m = /^Ctrl\+([A-Za-z])$/.exec(shortcuts["app.atalhos"]?.[0] ?? "");
            if (m && activeKey) {
              sessions.current.get(activeKey)?.write(String.fromCharCode(m[1].toUpperCase().charCodeAt(0) - 64));
              terms.current.get(activeKey)?.focus();
            }
          }}
          onCustomize={() => {
            setSheetOpen(false);
            setConfigSection("atalhos");
          }}
        />
      )}
      {serialOpen && (
        <SerialDialog
          onClose={() => setSerialOpen(false)}
          onOpen={(options) => {
            setSerialOpen(false);
            openSerial(options);
          }}
        />
      )}
      {quickOpen && (
        <QuickConnect
          hosts={hosts}
          shortcut={label(shortcuts, "ssh.conexao_rapida")}
          onClose={() => setQuickOpen(false)}
          onConnect={(target, title, save, host) => {
            setQuickOpen(false);
            if (save && !host) {
              const toSave: Host = {
                ...emptyHost(),
                name: title,
                address: target.host,
                port: target.port ?? null,
                user: target.user ?? "",
                identityFile: target.identityFile ?? "",
                jump: target.jump ? targetLabel(target.jump) : "",
              };
              saveHost(toSave)
                .then((saved) => {
                  reloadHosts();
                  connect(hostTarget(saved, hosts), saved.name, saved);
                })
                .catch((err) => setHostErrors([`hosts.toml: ${String(err)}`]));
            } else {
              connect(target, title, host);
            }
          }}
        />
      )}
      {configSection !== null && (
        <ConfigPage
          section={configSection}
          settings={settings}
          themes={[...THEMES, ...pluginThemes]}
          currentTheme={theme.id}
          shells={shells}
          hosts={hosts}
          plugins={plugins}
          onSection={setConfigSection}
          onPluginsChanged={reloadPlugins}
          onNewHost={() => setEditingHost(emptyHost())}
          onEditHost={setEditingHost}
          onClose={() => setConfigSection(null)}
        />
      )}
      {toasts.length > 0 && (
        <div className="toasts" role="status">
          {toasts.map((t) => (
            <div key={t.id} className="toast">
              <b>{t.from}</b>
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      )}
      {editingHost && (
        <HostDialog
          initial={editingHost}
          groups={[...new Set(hosts.filter((h) => h.source === "hydra" && h.group).map((h) => h.group))]}
          jumpChoices={hosts.filter((h) => h.id !== editingHost.id).map((h) => h.name)}
          hosts={hosts}
          onSave={saveAndMaybeConnect}
          onDelete={removeHost}
          onClose={() => setEditingHost(null)}
        />
      )}
    </div>
  );
}

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

function pct(n: number) {
  return `${(n * 100).toFixed(4)}%`;
}

function rectStyle(r: Rect): React.CSSProperties {
  return { left: pct(r.x), top: pct(r.y), width: pct(r.w), height: pct(r.h) };
}

/** Divisória arrastável entre dois painéis. */
function Divider({ bar, onRatio }: { bar: Bar; onRatio: (ratio: number) => void }) {
  const row = bar.dir === "row";
  const style: React.CSSProperties = row
    ? { left: pct(bar.rect.x), top: pct(bar.rect.y), height: pct(bar.rect.h) }
    : { left: pct(bar.rect.x), top: pct(bar.rect.y), width: pct(bar.rect.w) };
  return (
    <div
      className={`divider divider--${bar.dir}`}
      style={style}
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      onPointerDown={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        const box = el.parentElement!.getBoundingClientRect();
        el.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
          const ratio = row
            ? ((ev.clientX - box.left) / box.width - bar.area.x) / bar.area.w
            : ((ev.clientY - box.top) / box.height - bar.area.y) / bar.area.h;
          onRatio(ratio);
        };
        const up = () => {
          el.removeEventListener("pointermove", move);
          el.removeEventListener("pointerup", up);
        };
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
      }}
    />
  );
}

function serializeWorkspace(groups: Group[], tabs: Tab[], activeGroup: string | null): string {
  const out: SavedWorkspace = { version: 1, active: 0, groups: [] };
  for (const g of groups) {
    const panes: Record<string, SavedPane> = {};
    let root: LayoutNode | null = g.root;
    for (const key of leaves(g.root)) {
      const t = tabs.find((x) => x.key === key);
      // Containers, portas seriais e sessões que caíram não voltam.
      if (!t || t.docker || t.serial || t.exited) {
        root = root && remove(root, key);
        continue;
      }
      const custom = { name: t.name, allowTitle: t.allowTitle, color: t.color };
      panes[key] = t.ssh
        ? {
            title: t.autoTitle ?? t.title,
            icon: t.icon,
            fixedIcon: t.fixedIcon,
            ssh: t.ssh,
            hostId: t.hostId,
            ...custom,
          }
        : {
            title: t.autoTitle ?? t.title,
            icon: t.icon,
            fixedIcon: t.fixedIcon,
            shellId: t.shellId,
            ...custom,
          };
    }
    if (!root) continue;
    if (g.key === activeGroup) out.active = out.groups.length;
    out.groups.push({
      root,
      focus: panes[g.focus] ? g.focus : leaves(root)[0],
      panes,
    });
  }
  return JSON.stringify(out);
}

function restoreWorkspace(
  text: string,
  shells: ShellProfile[],
): { tabs: Tab[]; groups: Group[]; active: number } | null {
  let data: SavedWorkspace;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (data?.version !== 1 || !Array.isArray(data.groups)) return null;
  const tabs: Tab[] = [];
  const groups: Group[] = [];
  for (const saved of data.groups) {
    if (!validNode(saved.root) || !saved.panes) continue;
    const names = new Map<string, string>();
    let root: LayoutNode | null = saved.root;
    for (const old of leaves(saved.root)) {
      const p = saved.panes[old];
      const shell = p && !p.ssh ? (shells.find((s) => s.id === p.shellId) ?? shells[0]) : null;
      if (!p || (!p.ssh && !shell) || (p.ssh && typeof p.ssh.host !== "string")) {
        root = root && remove(root, old);
        continue;
      }
      const key = newPaneKey();
      names.set(old, key);
      const custom = {
        name: typeof p.name === "string" && p.name ? p.name : undefined,
        allowTitle: p.allowTitle === true,
        color: typeof p.color === "string" && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : undefined,
      };
      const base: Tab = p.ssh
        ? {
            key,
            shellId: "",
            title: p.title,
            icon: p.icon || "ssh",
            fixedIcon: p.fixedIcon,
            exited: false,
            ssh: p.ssh,
            hostId: p.hostId,
          }
        : {
            key,
            shellId: shell!.id,
            title: shell!.name,
            icon: p.fixedIcon && p.icon ? p.icon : shell!.icon,
            fixedIcon: p.fixedIcon && Boolean(p.icon),
            exited: false,
          };
      tabs.push(withName({ ...base, ...custom, nameBase: base.title }));
    }
    if (!root) continue;
    root = rename(root, names);
    const all = leaves(root);
    const focus = names.get(saved.focus);
    groups.push({
      key: `aba-${++groupCounter}-${unique()}`,
      root,
      focus: focus && all.includes(focus) ? focus : all[0],
    });
  }
  return {
    tabs,
    groups,
    active: typeof data.active === "number" ? data.active : 0,
  };
}

/** Shells como o PowerShell põem o caminho do executável no título; aí mantém o nome do perfil. */
function cleanTitle(title: string, fallback: string): string {
  const t = title.trim();
  if (!t || /\.exe$/i.test(t)) return fallback;
  return t;
}

/** Ícone deste computador. */
function localIcon(): string {
  const ua = navigator.userAgent;
  if (ua.includes("Windows")) return "windows";
  if (ua.includes("Mac")) return "apple";
  return "linux";
}

/** Onde a aba roda, em poucas palavras, para a IA usar a sintaxe certa. */
function describeTab(tab: Tab | undefined, shells: ShellProfile[]): string {
  const system = navigator.userAgent.includes("Windows")
    ? "Windows"
    : navigator.userAgent.includes("Mac")
      ? "macOS"
      : "Linux";
  if (!tab) return `terminal no ${system}`;
  if (tab.serial) return `console de um aparelho pela porta serial ${tab.serial.port}`;
  if (tab.docker) return `shell dentro de um container Docker (Linux)`;
  if (tab.ssh)
    return `sessão SSH num servidor${tab.icon && tab.icon !== "ssh" ? ` (${tab.icon})` : ""}, provavelmente Linux com bash`;
  const shell = shells.find((s) => s.id === tab.shellId);
  return `${shell?.name ?? "shell"} no ${system}`;
}
