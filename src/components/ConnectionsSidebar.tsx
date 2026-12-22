// SPDX-License-Identifier: GPL-3.0-or-later
// Lateral de Conexões: hosts por grupo (recolhíveis), filtro, perfis locais e recentes.
import { useEffect, useMemo, useState } from "react";
import type { Host, ShellProfile } from "../core";
import { ShellIcon } from "./ShellIcon";
import type { Tab } from "./TabBar";
import "./Frame.css";

const OPEN_KEY = "hydra.lateral.abertos";
const RECENT_KEY = "hydra.lateral.recentes";
const LOCAL_GROUP = "Perfis locais";
const NO_GROUP = "Sem grupo";

function readJson<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Guarda o host entre os recentes (o mais novo primeiro). */
export function rememberRecent(hostId: string) {
  const list = readJson<string[]>(RECENT_KEY, []).filter((id) => id !== hostId);
  localStorage.setItem(RECENT_KEY, JSON.stringify([hostId, ...list].slice(0, 6)));
}

interface Props {
  hosts: Host[];
  shells: ShellProfile[];
  tabs: Tab[];
  newHostHint?: string;
  onConnect: (host: Host) => void;
  onEdit: (host: Host) => void;
  onNewHost: () => void;
  onOpenShell: (shellId: string) => void;
  onSerial: () => void;
  /** Pedido de fora (paleta) para recolher ou expandir tudo; `n` muda a cada pedido. */
  fold?: { open: boolean; n: number };
  /** O pedido foi atendido (para não valer de novo quando a lateral reabrir). */
  onFoldDone?: () => void;
}

export function ConnectionsSidebar({
  hosts,
  shells,
  tabs,
  newHostHint,
  onConnect,
  onEdit,
  onNewHost,
  onOpenShell,
  onSerial,
  fold,
  onFoldDone,
}: Props) {
  const [filter, setFilter] = useState("");
  // Grupos abertos; um grupo que nunca foi mexido começa aberto.
  const [closed, setClosed] = useState<string[]>(() => readJson<string[]>(OPEN_KEY, []));
  const recentIds = readJson<string[]>(RECENT_KEY, []);

  const remember = (next: string[]) => {
    setClosed(next);
    localStorage.setItem(OPEN_KEY, JSON.stringify(next));
  };
  const toggle = (group: string) =>
    remember(closed.includes(group) ? closed.filter((g) => g !== group) : [...closed, group]);
  const allGroups = () => [...new Set(hosts.map((h) => h.group || NO_GROUP)), LOCAL_GROUP];
  const setAll = (open: boolean) => remember(open ? [] : allGroups());

  useEffect(() => {
    if (!fold) return;
    setAll(fold.open);
    onFoldDone?.();
    // Só quando chega um pedido novo.
  }, [fold?.n]);

  const state = (host: Host) => {
    const own = tabs.filter((t) => t.hostId === host.id && t.ssh);
    if (own.some((t) => t.status === "conectado")) return "conectado";
    if (own.some((t) => t.status === "conectando" || t.status === "reconectando")) return "conectando";
    return null;
  };

  const q = filter.trim().toLowerCase();
  const groups = useMemo(() => {
    const match = (h: Host) => !q || [h.name, h.address, h.user, h.group].some((v) => v.toLowerCase().includes(q));
    const map = new Map<string, Host[]>();
    for (const h of hosts.filter(match)) {
      const g = h.group || NO_GROUP;
      map.set(g, [...(map.get(g) ?? []), h]);
    }
    return [...map.entries()].sort(([a], [b]) => (a === NO_GROUP ? 1 : b === NO_GROUP ? -1 : a.localeCompare(b)));
  }, [hosts, q]);
  const localShells = shells.filter((s) => !q || s.name.toLowerCase().includes(q));
  const recent = recentIds.map((id) => hosts.find((h) => h.id === id)).filter((h): h is Host => !!h);

  const isOpen = (g: string) => !!q || !closed.includes(g);

  return (
    <aside className="sidebar" aria-label="Conexões">
      <div className="sidebar__head">
        <h2>Conexões</h2>
        {(() => {
          const anyOpen = allGroups().some((g) => !closed.includes(g));
          return (
            <button
              className="sidebar__fold"
              aria-label={anyOpen ? "Recolher tudo" : "Expandir tudo"}
              title={anyOpen ? "Recolher tudo" : "Expandir tudo"}
              onClick={() => setAll(!anyOpen)}
            >
              {anyOpen ? "⊟" : "⊞"}
            </button>
          );
        })()}
        <button
          className="sidebar__add"
          aria-label="Nova conexão"
          title={`Nova conexão${newHostHint ? ` · ${newHostHint}` : ""}`}
          onClick={onNewHost}
        >
          +
        </button>
      </div>
      <div className="sidebar__filter">
        <input
          aria-label="Filtrar hosts"
          placeholder="Filtrar…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setFilter("")}
        />
      </div>
      <div className="sidebar__list">
        {groups.length === 0 && hosts.length === 0 && (
          <p className="sidebar__empty">
            Nenhuma conexão salva ainda.{" "}
            <button className="link-btn" onClick={onNewHost}>
              Criar a primeira
            </button>
          </p>
        )}
        {groups.map(([group, list]) => (
          <div key={group}>
            <button className="sidebar__group" aria-expanded={isOpen(group)} onClick={() => toggle(group)}>
              <Chevron open={isOpen(group)} />
              <span className="sidebar__group-name">{group}</span>
              <span className="sidebar__count">{list.length}</span>
            </button>
            {isOpen(group) &&
              list.map((h) => {
                const st = state(h);
                return (
                  <button
                    key={h.id}
                    className={`sidebar__host${st ? " is-open" : ""}`}
                    title={`${h.user ? `${h.user}@` : ""}${h.address}${h.port ? `:${h.port}` : ""} · clique para conectar, botão direito para editar`}
                    onClick={() => onConnect(h)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (h.source === "hydra") onEdit(h);
                    }}
                  >
                    <span className="sidebar__icon">
                      <ShellIcon icon={h.icon || h.os || "ssh"} />
                      {st && <span className={`sidebar__dot sidebar__dot--${st}`} />}
                    </span>
                    <span className="sidebar__name">{h.name}</span>
                    <span className="sidebar__meta">
                      {h.jump ? `via ${h.jump}` : st === "conectado" ? "aberta" : ""}
                    </span>
                  </button>
                );
              })}
          </div>
        ))}
        {localShells.length > 0 && (
          <div>
            <button className="sidebar__group" aria-expanded={isOpen(LOCAL_GROUP)} onClick={() => toggle(LOCAL_GROUP)}>
              <Chevron open={isOpen(LOCAL_GROUP)} />
              <span className="sidebar__group-name">{LOCAL_GROUP}</span>
              <span className="sidebar__count">{localShells.length}</span>
            </button>
            {isOpen(LOCAL_GROUP) &&
              localShells.map((s) => (
                <button
                  key={s.id}
                  className="sidebar__host"
                  title={`Nova aba: ${s.name}`}
                  onClick={() => onOpenShell(s.id)}
                >
                  <span className="sidebar__icon">
                    <ShellIcon icon={s.icon} />
                  </span>
                  <span className="sidebar__name">{s.name}</span>
                </button>
              ))}
            {isOpen(LOCAL_GROUP) && !q && (
              <button className="sidebar__host" title="Abrir uma porta serial (COM, USB)" onClick={onSerial}>
                <span className="sidebar__icon">
                  <ShellIcon icon="serial" />
                </span>
                <span className="sidebar__name">Porta serial…</span>
              </button>
            )}
          </div>
        )}
      </div>
      {recent.length > 0 && (
        <div className="sidebar__recent">
          <span className="sidebar__label">Recentes</span>
          <div className="sidebar__chips">
            {recent.map((h) => (
              <button key={h.id} className="sidebar__chip" onClick={() => onConnect(h)}>
                <ShellIcon icon={h.icon || h.os || "ssh"} />
                {h.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      aria-hidden="true"
      style={{ transform: open ? "rotate(90deg)" : undefined, transition: "transform 0.12s" }}
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}
