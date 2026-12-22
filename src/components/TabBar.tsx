// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ConnectionState, DockerSession, Host, SerialOptions, ShellProfile, SshTarget } from "../core";
import { ShellIcon, iconName } from "./ShellIcon";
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
  /** Porta serial desta aba. */
  serial?: SerialOptions;
  /** SSH: o servidor tem docker (descoberto ao conectar). */
  hasDocker?: boolean;
  /** Fora do broadcast da aba. */
  muted?: boolean;
  /** Na barra: quantos painéis a aba tem. */
  panes?: number;
  /** Na barra: o broadcast da aba está ligado. */
  broadcast?: boolean;
  /** Nome escolhido à mão (com variáveis); vazio = o título que o programa manda. */
  name?: string;
  /** O título que o programa ou o shell mandou por último. */
  autoTitle?: string;
  /** Com nome próprio: o programa pode trocar o título mesmo assim. */
  allowTitle?: boolean;
  /** O autoTitle quando o nome foi escolhido (só o que mudar depois conta). */
  nameBase?: string;
  /** Cor da aba ("#rrggbb"). */
  color?: string;
  /** Sistema detectado (o ícone automático). */
  osIcon?: string;
  /** Programa em primeiro plano (vim, htop, docker…), pelo título; id de ícone. */
  program?: string;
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
  /** Abre "Personalizar sessão" (lápis, duplo clique). */
  onCustomize: (key: string) => void;
  /** Arrastou a aba `key` para a posição `index`. */
  onMove: (key: string, index: number) => void;
  onNew: (shellId?: string) => void;
  onConnectHost: (host: Host) => void;
  onEditHost: (host: Host) => void;
  onQuickConnect: () => void;
  onNewHost: () => void;
  onSerial: () => void;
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
  onCustomize,
  onMove,
  onNew,
  onConnectHost,
  onEditHost,
  onQuickConnect,
  onNewHost,
  onSerial,
  onContainers,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  // Arrastar para reordenar: começa depois de 5 px, para não atrapalhar o clique.
  const [drag, setDrag] = useState<{ key: string; to: number } | null>(null);
  const dragged = useRef(false);

  const startDrag = (e: React.MouseEvent, key: string) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    dragged.current = false;
    let to = -1;
    const onMoveMouse = (ev: MouseEvent) => {
      if (!dragged.current && Math.abs(ev.clientX - startX) < 5) return;
      dragged.current = true;
      const els = Array.from(navRef.current?.querySelectorAll<HTMLElement>(".tab") ?? []);
      to = els.findIndex((el) => {
        const r = el.getBoundingClientRect();
        return ev.clientX < r.left + r.width / 2;
      });
      if (to < 0) to = els.length;
      setDrag({ key, to });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMoveMouse);
      window.removeEventListener("mouseup", onUp);
      if (dragged.current && to >= 0) {
        const from = tabs.findIndex((t) => t.key === key);
        // `to` conta a própria aba; depois de tirá-la, quem estava à direita anda uma casa.
        const index = to > from ? to - 1 : to;
        if (index !== from) onMove(key, index);
      }
      setDrag(null);
    };
    window.addEventListener("mousemove", onMoveMouse);
    window.addEventListener("mouseup", onUp);
  };

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menuOpen]);

  return (
    <nav className={`tabbar${drag ? " tabbar--dragging" : ""}`} role="tablist" ref={navRef}>
      {tabs.map((tab, i) => (
        <div
          key={tab.key}
          role="tab"
          aria-selected={tab.key === activeKey}
          className={`tab${tab.key === activeKey ? " tab--active" : ""}${tab.exited ? " tab--exited" : ""}${drag?.key === tab.key ? " tab--dragging" : ""}${drag && drag.to === i && drag.key !== tab.key ? " tab--drop-before" : ""}${drag && drag.to === tabs.length && i === tabs.length - 1 && drag.key !== tab.key ? " tab--drop-after" : ""}`}
          title={tab.title}
          style={tab.color ? ({ "--tab-color": tab.color } as CSSProperties) : undefined}
          data-color={tab.color ? "" : undefined}
          onDoubleClick={(e) => {
            if (!(e.target as HTMLElement).closest("button")) onCustomize(tab.key);
          }}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onClose(tab.key);
            } else if (!(e.target as HTMLElement).closest("button")) startDrag(e, tab.key);
          }}
          onClick={() => {
            if (dragged.current) {
              dragged.current = false;
              return;
            }
            onSelect(tab.key);
          }}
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
          {tab.program && !tab.exited && (
            <span className="tab__program" title={`Rodando: ${iconName(tab.program)}`}>
              <ShellIcon icon={tab.program} />
            </span>
          )}
          {(tab.panes ?? 1) > 1 && (
            <span
              className={`tab__panes${tab.broadcast ? " tab__panes--broadcast" : ""}`}
              title={tab.broadcast ? "Broadcast ligado" : `${tab.panes} painéis`}
            >
              {tab.panes}
            </span>
          )}
          {i < 9 && <span className="tab__hint">{i + 1}</span>}
          <button
            className="tab__edit"
            aria-label={`Personalizar ${tab.title}`}
            title="Nome, ícone e cor"
            onClick={(e) => {
              e.stopPropagation();
              onCustomize(tab.key);
            }}
          >
            ✎
          </button>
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
        <button
          className="tabbar__plus"
          aria-label="Nova aba"
          title={newTabHint ? `Nova aba (${newTabHint})` : "Nova aba"}
          onClick={() => onNew()}
        >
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
            <button
              role="menuitem"
              className="tabbar__menu-item"
              onClick={() => {
                setMenuOpen(false);
                onSerial();
              }}
            >
              <ShellIcon icon="serial" />
              Porta serial…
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
