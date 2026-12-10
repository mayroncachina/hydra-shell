// SPDX-License-Identifier: GPL-3.0-or-later
// Barra de título, abas agrupadas, trilho de ícones e barra de status.
import { useEffect, useState } from "react";
import logo from "../assets/brand/hydra-shell-inline.svg";
import { core, system, type Connection, type TunnelInfo } from "../core";
import { sessionsOf } from "../lib/panes";
import { useApp, type Tab, type View } from "../store/app";
import { Icon } from "../theme/icons";
import { requestClose } from "./actions";
import { keepFocus } from "./ui";

export function TitleBar({ mac }: { mac: boolean }) {
  const show = useApp((s) => s.show);
  const shortcut = useApp((s) => s.keymap?.bindings["app.atalhos"]?.[0]);
  return (
    <header className={`titlebar${mac ? " mac" : ""}`} data-tauri-drag-region>
      <img src={logo} alt="Hydra Shell" height={20} data-tauri-drag-region />
      <div className="grow center" data-tauri-drag-region>
        <button className="search-box" onClick={() => show({ type: "palette" })}>
          <Icon name="search" size={13} />
          <span>Buscar host, comando, container ou atalho…</span>
          {shortcut && <kbd>{shortcut}</kbd>}
        </button>
      </div>
      {!mac && (
        <div className="window-buttons">
          <button aria-label="Minimizar" onClick={() => void system.minimize()}><Icon name="minimize" size={12} /></button>
          <button aria-label="Maximizar" onClick={() => void system.toggleMaximize()}><Icon name="maximize" size={12} /></button>
          <button aria-label="Fechar" className="close" onClick={() => void system.closeWindow()}><Icon name="close" size={12} /></button>
        </div>
      )}
    </header>
  );
}

let dragged = "";

function TabItem({ tab }: { tab: Tab }) {
  const active = useApp((s) => s.activeTab === tab.id && s.view === "terminal");
  const sessions = useApp((s) => s.sessions);
  const closing = useApp((s) => s.closing === tab.id);
  const { moveTab, show } = useApp.getState();
  const list = sessionsOf(tab.root).map((id) => sessions[id]).filter(Boolean);
  const focused = sessions[tab.focus];
  const running = list.some((s) => s.running);
  const state = list.some((s) => s.status === "connecting") ? "warn" : list.some((s) => s.status === "ready") ? "ok" : "off";
  const select = () => useApp.setState({ activeTab: tab.id, view: "terminal" });
  return (
    <div className={`tab${active ? " active" : ""}${tab.color ? " colored" : ""}`} style={{ "--tab-color": tab.color || undefined } as React.CSSProperties}
      onPointerDown={(e) => { if (e.button === 0) dragged = tab.id; }}
      onPointerUp={() => { if (dragged && dragged !== tab.id) moveTab(dragged, tab.id); dragged = ""; }}>
      <button role="tab" aria-selected={active} onClick={select} onDoubleClick={() => show({ type: "customize", tab: tab.id })}
        onAuxClick={(e) => e.button === 1 && requestClose(tab.id)}>
        <span className="tab-icon">
          <Icon name={tab.icon || focused?.icon || "terminal"} size={15} />
          {focused?.target.kind !== "local" && <i className={`dot ${state}`} />}
        </span>
        <span className="tab-title">{tab.title}</span>
        {running && <span className="warn" title="Comando rodando"><Icon name="play" size={10} /></span>}
        {!running && focused?.lastExit === 0 && <span className="ok" title="Último comando ok">✓</span>}
        {!running && !!focused?.lastExit && <span className="fail" title="Último comando falhou">✕</span>}
        {list.some((s) => s.recording) && <span className="fail" title="Gravando">●</span>}
      </button>
      {active && <button className="icon-button" aria-label="Personalizar sessão" onClick={() => show({ type: "customize", tab: tab.id })}><Icon name="pencil" size={12} /></button>}
      <button className="icon-button" aria-label={`Fechar aba ${tab.title}`} onClick={() => requestClose(tab.id)}><Icon name="close" size={11} /></button>
      {closing && <div className="close-banner" role="alert">Fechar esta aba? Enter fecha · Esc cancela · o atalho de novo vai para o shell</div>}
    </div>
  );
}

export function TabBar() {
  const tabs = useApp((s) => s.tabs);
  const { openTab, show } = useApp.getState();
  const profile = useApp((s) => s.config?.terminal.perfil_padrao || s.profiles[0]?.id || "");
  let group: string | undefined;
  return (
    <nav className="tabbar" aria-label="Abas" role="tablist" onMouseDown={keepFocus}>
      {tabs.map((tab) => {
        const label = tab.group !== group && tab.group ? tab.group : null;
        group = tab.group;
        return (
          <span key={tab.id} className="tab-slot">
            {label && <span className={`group-label${/prod/i.test(label) ? " danger" : ""}`}>{label}</span>}
            <TabItem tab={tab} />
          </span>
        );
      })}
      <button className="icon-button" aria-label="Nova aba" title="Nova aba" onClick={() => openTab({ kind: "local", profile })}><Icon name="plus" /></button>
      <button className="icon-button" aria-label="Conexão rápida" title="Conexão rápida" onClick={() => show({ type: "quick" })}><Icon name="chevron" /></button>
    </nav>
  );
}

const RAIL: [View, string, string][] = [
  ["terminal", "hosts", "Conexões"], ["containers", "docker", "Docker"], ["kubernetes", "kubernetes", "Kubernetes"],
  ["tunnels", "tunnel", "Túneis"], ["sftp", "folder", "Arquivos (SFTP)"], ["requests", "globe", "Requisições"],
  ["search", "spark", "Busca inteligente"], ["snippets", "code", "Snippets"], ["history", "history", "Histórico"],
  ["recordings", "record", "Gravações"],
];

export function Rail() {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  return (
    <nav className="rail" aria-label="Áreas">
      {[...RAIL, null, ["settings", "gear", "Configurações"] as [View, string, string]].map((item) =>
        item ? (
          <button key={item[0]} aria-label={item[2]} title={item[2]} aria-current={view === item[0] ? "page" : undefined} onClick={() => setView(item[0])}>
            <Icon name={item[1]} size={18} />
          </button>
        ) : <div key="gap" className="grow" />,
      )}
    </nav>
  );
}

export function StatusBar({ version }: { version: string }) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [tunnels, setTunnels] = useState<TunnelInfo[]>([]);
  const focused = useApp((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTab);
    return tab ? s.sessions[tab.focus] : undefined;
  });
  const broadcast = useApp((s) => s.broadcast);
  const shortcut = useApp((s) => s.keymap?.bindings["app.atalhos"]?.[0]);
  const show = useApp((s) => s.show);
  useEffect(() => {
    const refresh = () => {
      core.connections().then(setConnections).catch(() => {});
      core.tunnels().then(setTunnels).catch(() => {});
    };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);
  const host = focused?.target.kind === "ssh" ? focused.target.host : undefined;
  const latency = connections.find((c) => c.host === host)?.latency_ms;
  return (
    <footer className="statusbar" onMouseDown={keepFocus}>
      <span className={connections.length ? "ok" : ""}>● {connections.length} SSH conectado{connections.length === 1 ? "" : "s"}</span>
      {focused && <span>{focused.title}{focused.version && ` · ${focused.version}`}</span>}
      {latency != null && <span>Latência {latency} ms</span>}
      <span>UTF-8</span>
      {tunnels.length > 0 && <span>{tunnels.length} túnel(is) ativo(s)</span>}
      {broadcast && <span className="warn">BROADCAST ligado: o que você digita vai para todos os painéis da aba</span>}
      <div className="grow" />
      <button onClick={() => show({ type: "shortcuts" })}>Atalhos {shortcut && <kbd>{shortcut}</kbd>}</button>
      <button onClick={() => show({ type: "about" })}>Hydra Shell {version}</button>
    </footer>
  );
}
