// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getSettings,
  listShells,
  onSettingsChanged,
  type Settings,
  type ShellProfile,
  type TerminalSession,
} from "./core";
import { TitleBar } from "./components/TitleBar";
import { TabBar, type Tab } from "./components/TabBar";
import { TerminalView, type TerminalAppearance } from "./components/TerminalView";
import { CloseTabDialog } from "./components/CloseTabDialog";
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
  const sessions = useRef(new Map<string, TerminalSession>());

  // Configuração: carrega e recarrega quando um dos arquivos é salvo.
  useEffect(() => {
    const load = (s: Settings) => {
      setSettings(s);
      listShells()
        .then(setShells)
        .catch((err) => setError(String(err)));
    };
    getSettings().then(load).catch((err) => setError(String(err)));
    const off = onSettingsChanged(load);
    return () => void off.then((fn) => fn());
  }, []);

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
  const state = useRef({ tabs, activeKey, newTab, requestClose, removeTab, bindings, settings, pendingClose });
  state.current = { tabs, activeKey, newTab, requestClose, removeTab, bindings, settings, pendingClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = state.current;
      const match = findAction(s.bindings, e);
      const macro =
        !match &&
        s.settings?.macros.find((m) => {
          const found = findAction(compile({ macro: [m.keys] }), e);
          if (!found) return false;
          const tab = s.tabs.find((t) => t.key === s.activeKey);
          return m.onlyIn.length === 0 || (tab && m.onlyIn.includes(`perfil:${tab.shellId}`));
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
        default:
          // Ação ainda não implementada: deixa a tecla seguir para o terminal.
          return;
      }
      stop();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const closeLabel = label(settings?.shortcuts ?? {}, "aba.fechar");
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
        newTabHint={label(settings?.shortcuts ?? {}, "aba.nova")}
        onSelect={setActiveKey}
        onClose={(key) => void requestClose(key)}
        onNew={newTab}
      />
      <main className="app__body">
        {tabs.map((tab) => (
          <div key={tab.key} className={`app__pane${tab.key === activeKey ? " app__pane--active" : ""}`}>
            <TerminalView
              shellId={tab.shellId}
              active={tab.key === activeKey && !pendingClose}
              appearance={appearance}
              onSession={(session) => {
                if (session) sessions.current.set(tab.key, session);
                else sessions.current.delete(tab.key);
              }}
              onTitle={(title) => updateTab(tab.key, { title: cleanTitle(title, tab.title) })}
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
        {settings && settings.errors.length > 0 && (
          <div className="app__config-error" role="status">
            <strong>Problema na configuração</strong> (o resto continua no padrão)
            {settings.errors.map((e) => (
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
    </div>
  );
}

/** Shells como o PowerShell põem o caminho do executável no título; aí mantém o nome do perfil. */
function cleanTitle(title: string, fallback: string): string {
  const t = title.trim();
  if (!t || /\.exe$/i.test(t)) return fallback;
  return t;
}
