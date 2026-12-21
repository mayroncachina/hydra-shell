// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteHost,
  emptyHost,
  getSettings,
  hostTarget,
  listHosts,
  listShells,
  onSettingsChanged,
  saveHost,
  type Container,
  type DockerSession,
  type Host,
  type Settings,
  type ShellProfile,
  type SshTarget,
  type TerminalSession,
  targetLabel,
} from "./core";
import { TitleBar } from "./components/TitleBar";
import { TabBar, type Tab } from "./components/TabBar";
import { TerminalView, type TerminalAppearance } from "./components/TerminalView";
import { CloseTabDialog } from "./components/CloseTabDialog";
import { QuickConnect } from "./components/QuickConnect";
import { HostDialog } from "./components/HostDialog";
import { ContainersPanel, type DockerPlace } from "./components/ContainersPanel";
import { compile, findAction, label } from "./shortcuts";
import "./App.css";

let tabCounter = 0;

interface PendingClose {
  key: string;
  title: string;
  running: string[];
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [shells, setShells] = useState<ShellProfile[]>([]);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fontDelta, setFontDelta] = useState(0);
  const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);
  const [hosts, setHosts] = useState<Host[]>([]);
  const hostsRef = useRef<Host[]>([]);
  hostsRef.current = hosts;
  const [hostErrors, setHostErrors] = useState<string[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<Host | null>(null);
  const [containersOpen, setContainersOpen] = useState(false);
  const sessions = useRef(new Map<string, TerminalSession>());

  const reloadHosts = useCallback(() => {
    listHosts()
      .then((list) => {
        setHosts(list.hosts);
        setHostErrors(list.errors);
      })
      .catch((err) => setHostErrors([String(err)]));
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
    getSettings().then(load).catch((err) => setError(String(err)));
    const off = onSettingsChanged(load);
    return () => void off.then((fn) => fn());
  }, [reloadHosts]);

  const appearance: TerminalAppearance = useMemo(() => {
    const look = settings?.config.appearance;
    const base = look?.fontSize ?? 13;
    return {
      fontFamily: look?.font ?? "JetBrains Mono",
      fontSize: Math.min(40, Math.max(6, base + fontDelta)),
      cursor: look?.cursor ?? "bloco",
      scrollback: settings?.config.terminal.scrollback ?? 10000,
    };
  }, [settings, fontDelta]);

  const bindings = useMemo(() => compile(settings?.shortcuts ?? {}), [settings]);

  const newTab = useCallback(
    (shellId?: string) => {
      const shell = shells.find((s) => s.id === shellId) ?? shells[0];
      if (!shell) return;
      const tab: Tab = {
        key: `tab-${++tabCounter}`,
        shellId: shell.id,
        title: shell.name,
        icon: shell.icon,
        exited: false,
      };
      setTabs((t) => [...t, tab]);
      setActiveKey(tab.key);
    },
    [shells],
  );

  /** Abre uma aba SSH. */
  const connect = useCallback((target: SshTarget, title: string, host?: Host) => {
    const tab: Tab = {
      key: `tab-${++tabCounter}`,
      shellId: "",
      title,
      icon: host?.icon || host?.os || "ssh",
      fixedIcon: Boolean(host?.icon),
      exited: false,
      ssh: target,
      hostId: host?.id,
    };
    setTabs((t) => [...t, tab]);
    setActiveKey(tab.key);
  }, []);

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
  const openContainer = useCallback((place: DockerPlace, container: Container, mode: "shell" | "logs") => {
    setContainersOpen(false);
    const name = container.service && container.project ? container.service : container.name;
    const docker: DockerSession = { context: place.context, container: container.id, mode };
    const where = place.context.kind === "ssh" ? ` @ ${place.label}` : "";
    const tab: Tab = {
      key: `tab-${++tabCounter}`,
      shellId: "",
      title: `${mode === "logs" ? "logs " : ""}${name}${where}`,
      icon: "docker",
      fixedIcon: true,
      exited: false,
      docker,
    };
    setTabs((t) => [...t, tab]);
    setActiveKey(tab.key);
  }, []);

  /** Logs de um projeto compose numa aba. */
  const openComposeLogs = useCallback((place: DockerPlace, project: string) => {
    setContainersOpen(false);
    const where = place.context.kind === "ssh" ? ` @ ${place.label}` : "";
    const tab: Tab = {
      key: `tab-${++tabCounter}`,
      shellId: "",
      title: `logs ${project}${where}`,
      icon: "docker",
      fixedIcon: true,
      exited: false,
      docker: { context: place.context, container: project, mode: "compose-logs" },
    };
    setTabs((t) => [...t, tab]);
    setActiveKey(tab.key);
  }, []);

  const removeTab = useCallback((key: string) => {
    setPendingClose((p) => (p?.key === key ? null : p));
    setTabs((current) => {
      const index = current.findIndex((t) => t.key === key);
      if (index < 0) return current;
      const next = current.filter((t) => t.key !== key);
      setActiveKey((active) => {
        if (active !== key) return active;
        const neighbor = next[Math.min(index, next.length - 1)];
        return neighbor ? neighbor.key : null;
      });
      return next;
    });
  }, []);

  /** Fecha a aba, perguntando antes se a configuração pedir. */
  const requestClose = useCallback(
    async (key: string) => {
      const tab = tabs.find((t) => t.key === key);
      if (!tab) return;
      const mode = settings?.config.terminal.confirmClose ?? "ativa";
      const session = sessions.current.get(key);
      if (tab.exited || !session || mode === "nunca") {
        removeTab(key);
        return;
      }
      const running = await session.busy();
      if (mode === "sempre" || running.length > 0) {
        setActiveKey(key);
        setPendingClose({ key, title: tab.title, running });
      } else {
        removeTab(key);
      }
    },
    [tabs, settings, removeTab],
  );

  const updateTab = useCallback((key: string, patch: Partial<Tab>) => {
    setTabs((current) => current.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  }, []);

  // Primeira aba, com o perfil padrão, assim que os shells chegam.
  const started = useRef(false);
  useEffect(() => {
    if (shells.length && !started.current) {
      started.current = true;
      newTab();
    }
  }, [shells, newTab]);

  // Atalhos do atalhos.toml. Rodam na fase de captura, antes do terminal receber a tecla.
  const dialogOpen = quickOpen || editingHost !== null || containersOpen;
  const state = useRef({ tabs, activeKey, newTab, requestClose, removeTab, bindings, settings, pendingClose, dialogOpen });
  state.current = { tabs, activeKey, newTab, requestClose, removeTab, bindings, settings, pendingClose, dialogOpen };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = state.current;
      // Com a conexão rápida ou o cadastro aberto, as teclas são deles.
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
        if (match.action === "aba.fechar") s.removeTab(s.pendingClose.key);
        return;
      }

      const index = s.tabs.findIndex((t) => t.key === s.activeKey);
      switch (match.action) {
        case "aba.nova":
          s.newTab();
          break;
        case "aba.fechar":
          if (s.activeKey) void s.requestClose(s.activeKey);
          break;
        case "aba.proxima":
        case "aba.anterior":
          if (s.tabs.length) {
            const step = match.action === "aba.proxima" ? 1 : -1;
            setActiveKey(s.tabs[(index + step + s.tabs.length) % s.tabs.length].key);
          }
          break;
        case "aba.ir_para": {
          const target = s.tabs[(match.index ?? 1) - 1];
          if (target) setActiveKey(target.key);
          break;
        }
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
          setContainersOpen(true);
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
  // Onde há Docker: este computador e as abas SSH conectadas.
  const dockerPlaces: DockerPlace[] = [
    { key: "local", label: "Este computador", icon: localIcon(), context: { kind: "local" }, host: "localhost" },
    ...tabs
      .filter((t) => t.ssh && !t.docker && !t.exited && t.status === "conectado" && sessions.current.has(t.key))
      .map((t) => ({
        key: t.key,
        label: t.title,
        icon: t.icon,
        context: { kind: "ssh" as const, sessionId: sessions.current.get(t.key)!.id },
        host: t.ssh!.host,
        hasDocker: t.hasDocker,
      })),
  ];
  const activeDockerPlace = dockerPlaces.some((p) => p.key === activeKey) ? activeKey! : "local";
  const closeLabel = label(shortcuts, "aba.fechar");
  const cancelClose = useCallback(() => {
    setPendingClose(null);
  }, []);

  return (
    <div className="app">
      <TitleBar />
      <TabBar
        tabs={tabs}
        activeKey={activeKey}
        shells={shells}
        hosts={hosts}
        newTabHint={label(shortcuts, "aba.nova")}
        quickConnectHint={label(shortcuts, "ssh.conexao_rapida")}
        newHostHint={label(shortcuts, "ssh.nova_conexao")}
        onSelect={setActiveKey}
        onClose={(key) => void requestClose(key)}
        onNew={newTab}
        onConnectHost={(host) => connect(hostTarget(host, hosts), host.name, host)}
        onEditHost={setEditingHost}
        onQuickConnect={() => setQuickOpen(true)}
        onNewHost={() => setEditingHost(emptyHost())}
        containersHint={label(shortcuts, "docker.painel")}
        onContainers={() => setContainersOpen(true)}
      />
      <main className="app__body">
        {tabs.map((tab) => (
          <div key={tab.key} className={`app__pane${tab.key === activeKey ? " app__pane--active" : ""}`}>
            <TerminalView
              shellId={tab.shellId}
              ssh={tab.ssh}
              docker={tab.docker}
              active={tab.key === activeKey && !pendingClose && !dialogOpen}
              appearance={appearance}
              onSession={(session) => {
                if (session) sessions.current.set(tab.key, session);
                else sessions.current.delete(tab.key);
              }}
              onTitle={(title) => updateTab(tab.key, { title: cleanTitle(title, tab.title) })}
              onState={(status) => updateTab(tab.key, { status, exited: false })}
              onInfo={(info) => {
                updateTab(tab.key, tab.fixedIcon ? { hasDocker: info.docker } : { icon: info.os, hasDocker: info.docker });
                // Guarda o sistema na conexão salva, para o ícone aparecer antes de conectar.
                const host = hostsRef.current.find((h) => h.id === tab.hostId);
                if (host?.source === "hydra" && (host.os !== info.os || host.osVersion !== info.osVersion)) {
                  saveHost({ ...host, os: info.os, osVersion: info.osVersion })
                    .then(reloadHosts)
                    .catch(() => {});
                }
              }}
              onExit={(code) => {
                // Saída normal fecha a aba; com erro, ela fica aberta para ler a mensagem.
                if (code === 0) removeTab(tab.key);
                else updateTab(tab.key, { exited: true });
              }}
            />
          </div>
        ))}
        {tabs.length === 0 && (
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
      {pendingClose && (
        <CloseTabDialog
          title={pendingClose.title}
          running={pendingClose.running}
          closeShortcut={closeLabel}
          onConfirm={() => removeTab(pendingClose.key)}
          onCancel={cancelClose}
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
      {containersOpen && (
        <ContainersPanel
          places={dockerPlaces}
          initialKey={activeDockerPlace}
          shortcut={label(shortcuts, "docker.painel")}
          onOpen={openContainer}
          onComposeLogs={openComposeLogs}
          onClose={() => setContainersOpen(false)}
        />
      )}
      {editingHost && (
        <HostDialog
          initial={editingHost}
          groups={[...new Set(hosts.filter((h) => h.source === "hydra" && h.group).map((h) => h.group))]}
          jumpChoices={hosts.filter((h) => h.id !== editingHost.id).map((h) => h.name)}
          onSave={saveAndMaybeConnect}
          onDelete={removeHost}
          onClose={() => setEditingHost(null)}
        />
      )}
    </div>
  );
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
