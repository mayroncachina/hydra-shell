// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import type { ConnectionState, DockerSession, Host, ShellProfile, SshTarget } from "../core";
import { ShellIcon } from "./ShellIcon";
import "./TabBar.css";

export interface Tab {
  key: string;
  shellId: string;
  title: string;
  icon: string;
  exited: boolean;
  /** Conexão SSH desta aba (sem ela, é um shell local). */
  ssh?: SshTarget;
  /** Id da conexão salva, para macros com `so_em = ["host:..."]`. */
  hostId?: string;
  /** Estado da conexão SSH, para a bolinha no ícone. */
  status?: ConnectionState;
  /** Ícone escolhido à mão: a detecção do sistema não troca. */
  fixedIcon?: boolean;
  /** Shell ou logs de um container. */
  docker?: DockerSession;
  /** SSH: o servidor tem docker (descoberto ao conectar). */
  hasDocker?: boolean;
  /** Fora do broadcast da aba. */
  muted?: boolean;
  /** Na barra: quantos painéis a aba tem. */
  panes?: number;
  /** Na barra: o broadcast da aba está ligado. */
  broadcast?: boolean;
}

interface Props {
  tabs: Tab[];
  activeKey: string | null;
  shells: ShellProfile[];
  hosts: Host[];
  newTabHint: string;
  quickConnectHint: string;
  newHostHint: string;
  containersHint: string;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  onNew: (shellId?: string) => void;
  onConnectHost: (host: Host) => void;
  onEditHost: (host: Host) => void;
  onQuickConnect: () => void;
  onNewHost: () => void;
  onContainers: () => void;
}

const STATUS_LABEL: Record<ConnectionState, string> = {
  conectando: "Conectando…",
  conectado: "Conectado",
  reconectando: "Reconectando…",
};

export function TabBar({
  tabs,
  activeKey,
  shells,
  hosts,
  newTabHint,
  quickConnectHint,
  newHostHint,
  containersHint,
  onSelect,
  onClose,
  onNew,
  onConnectHost,
  onEditHost,
  onQuickConnect,
  onNewHost,
  onContainers,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menuOpen]);

  return (
    <nav className="tabbar" role="tablist">
      {tabs.map((tab, i) => (
        <div
          key={tab.key}
          role="tab"
          aria-selected={tab.key === activeKey}
          className={`tab${tab.key === activeKey ? " tab--active" : ""}${tab.exited ? " tab--exited" : ""}`}
          title={tab.title}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onClose(tab.key);
            }
          }}
          onClick={() => onSelect(tab.key)}
        >
          <span className="tab__icon">
            <ShellIcon icon={tab.icon} />
            {tab.ssh && (
              <span
                className={`tab__status tab__status--${tab.exited ? "caiu" : (tab.status ?? "conectando")}`}
                title={tab.exited ? "Desconectado" : STATUS_LABEL[tab.status ?? "conectando"]}
              />
            )}
          </span>
          <span className="tab__title">{tab.title}</span>
          {(tab.panes ?? 1) > 1 && (
            <span className={`tab__panes${tab.broadcast ? " tab__panes--broadcast" : ""}`} title={tab.broadcast ? "Broadcast ligado" : `${tab.panes} painéis`}>
              {tab.panes}
            </span>
          )}
          {i < 9 && <span className="tab__hint">{i + 1}</span>}
          <button
            className="tab__close"
            aria-label={`Fechar ${tab.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onClose(tab.key);
            }}
          >
            ×
          </button>
        </div>
      ))}
      <div className="tabbar__new" ref={menuRef}>
        <button className="tabbar__plus" aria-label="Nova aba" title={newTabHint ? `Nova aba (${newTabHint})` : "Nova aba"} onClick={() => onNew()}>
          +
        </button>
        <button
          className="tabbar__chevron"
          aria-label="Escolher o shell ou a conexão"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          ▾
        </button>
        {menuOpen && (
          <div className="tabbar__menu" role="menu">
            <div className="tabbar__menu-section">Shells locais</div>
            {shells.map((s) => (
              <button
                key={s.id}
                role="menuitem"
                className="tabbar__menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onNew(s.id);
                }}
              >
                <ShellIcon icon={s.icon} />
                {s.name}
              </button>
            ))}
            <div className="tabbar__menu-sep" />
            <div className="tabbar__menu-section">Conexões SSH</div>
            {hosts.map((h) => (
              <div key={h.id} className="tabbar__menu-row">
                <button
                  role="menuitem"
                  className="tabbar__menu-item"
                  title={`${h.user ? `${h.user}@` : ""}${h.address}${h.port && h.port !== 22 ? `:${h.port}` : ""}`}
                  onClick={() => {
                    setMenuOpen(false);
                    onConnectHost(h);
                  }}
                >
                  <ShellIcon icon={h.icon || h.os || "ssh"} />
                  {h.name}
                  {h.group && <span className="tabbar__menu-meta">{h.group}</span>}
                </button>
                <button
                  className="tabbar__menu-edit"
                  aria-label={`Editar ${h.name}`}
                  title="Editar"
                  onClick={() => {
                    setMenuOpen(false);
                    onEditHost(h);
                  }}
                >
                  ✎
                </button>
              </div>
            ))}
            <button
              role="menuitem"
              className="tabbar__menu-item"
              onClick={() => {
                setMenuOpen(false);
                onQuickConnect();
              }}
            >
              Conexão rápida…
              {quickConnectHint && <span className="tabbar__menu-kbd">{quickConnectHint}</span>}
            </button>
            <button
              role="menuitem"
              className="tabbar__menu-item"
              onClick={() => {
                setMenuOpen(false);
                onNewHost();
              }}
            >
              Nova conexão…
              {newHostHint && <span className="tabbar__menu-kbd">{newHostHint}</span>}
            </button>
            <div className="tabbar__menu-sep" />
            <button
              role="menuitem"
              className="tabbar__menu-item"
              onClick={() => {
                setMenuOpen(false);
                onContainers();
              }}
            >
              <ShellIcon icon="docker" />
              Containers…
              {containersHint && <span className="tabbar__menu-kbd">{containersHint}</span>}
            </button>
          </div>
        )}
      </div>
      <div className="tabbar__drag" data-tauri-drag-region />
    </nav>
  );
}
