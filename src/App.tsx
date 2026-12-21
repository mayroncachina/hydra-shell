// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import { listShells, type ShellProfile } from "./core";
import { TitleBar } from "./components/TitleBar";
import { TabBar, type Tab } from "./components/TabBar";
import { TerminalView } from "./components/TerminalView";
import "./App.css";

let tabCounter = 0;

export default function App() {
  const [shells, setShells] = useState<ShellProfile[]>([]);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const closeTab = useCallback((key: string) => {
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

  const updateTab = useCallback((key: string, patch: Partial<Tab>) => {
    setTabs((current) => current.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  }, []);

  // Carrega os shells e abre a primeira aba com o padrão.
  const started = useRef(false);
  useEffect(() => {
    listShells()
      .then(setShells)
      .catch((err) => setError(String(err)));
  }, []);
  useEffect(() => {
    if (shells.length && !started.current) {
      started.current = true;
      newTab();
    }
  }, [shells, newTab]);

  // Atalhos das abas (config/atalhos.toml). Vêm antes do terminal, na fase de captura.
  const state = useRef({ tabs, activeKey, newTab, closeTab });
  state.current = { tabs, activeKey, newTab, closeTab };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { tabs, activeKey, newTab, closeTab } = state.current;
      const index = tabs.findIndex((t) => t.key === activeKey);
      const key = e.key.toLowerCase();
      let handled = true;

      if (e.ctrlKey && e.shiftKey && !e.altKey && key === "t") {
        newTab();
      } else if (e.ctrlKey && !e.shiftKey && !e.altKey && key === "w") {
        if (activeKey) closeTab(activeKey);
      } else if (e.ctrlKey && !e.altKey && key === "tab") {
        if (tabs.length) {
          const step = e.shiftKey ? -1 : 1;
          setActiveKey(tabs[(index + step + tabs.length) % tabs.length].key);
        }
      } else if (e.ctrlKey && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const n = Number(e.key);
        const target = tabs[n - 1];
        if (target) setActiveKey(target.key);
      } else {
        handled = false;
      }

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="app">
      <TitleBar />
      <TabBar
        tabs={tabs}
        activeKey={activeKey}
        shells={shells}
        onSelect={setActiveKey}
        onClose={closeTab}
        onNew={newTab}
      />
      <main className="app__body">
        {tabs.map((tab) => (
          <div key={tab.key} className={`app__pane${tab.key === activeKey ? " app__pane--active" : ""}`}>
            <TerminalView
              shellId={tab.shellId}
              active={tab.key === activeKey}
              onTitle={(title) => updateTab(tab.key, { title: cleanTitle(title, tab.title) })}
              onExit={(code) => {
                // Saída normal fecha a aba; com erro, ela fica aberta para ler a mensagem.
                if (code === 0) closeTab(tab.key);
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
      </main>
    </div>
  );
}

/** Shells como o PowerShell põem o caminho do executável no título; aí mantém o nome do perfil. */
function cleanTitle(title: string, fallback: string): string {
  const t = title.trim();
  if (!t || /\.exe$/i.test(t)) return fallback;
  return t;
}
