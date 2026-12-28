// SPDX-License-Identifier: GPL-3.0-or-later
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  containerAction,
  containerStats,
  listContainers,
  openPort,
  publishedPorts,
  type Container,
  type ContainerAction,
  type ContainerStats,
  type DockerContext,
  type Host,
  type ResourceKind,
} from "../core";
import { RemoteServerPicker, type NewServer } from "./RemoteServerPicker";
import { ShellIcon } from "./ShellIcon";
import { ContainerDetail } from "./ContainerDetail";
import { DockerResources } from "./DockerResources";
import "./Containers.css";

/** Um lugar com Docker: este computador ou uma aba SSH conectada. */
export interface DockerPlace {
  key: string;
  label: string;
  icon: string;
  context: DockerContext;
  /** Endereço para abrir as portas publicadas no navegador. */
  host: string;
  /** false quando a detecção não achou docker no servidor. */
  hasDocker?: boolean;
}

interface Props {
  places: DockerPlace[];
  initialKey: string;
  shortcut: string;
  onOpen: (place: DockerPlace, container: Container, mode: "shell" | "logs") => void;
  onComposeLogs: (place: DockerPlace, project: string) => void;
  /** Conexões salvas ainda fechadas, para ver o Docker delas pelo SSH. */
  hosts: Host[];
  onConnectHost: (host: Host) => void;
  onSaveServer: (server: NewServer) => Promise<Host>;
  onClose: () => void;
}

const REFRESH_MS = 5000;
const STATS_MS = 10000;

const STATE_LABEL: Record<string, string> = {
  running: "rodando",
  exited: "parado",
  restarting: "reiniciando",
  paused: "pausado",
  created: "criado",
  dead: "morto",
  removing: "removendo",
};

/** Tela de containers: lista por projeto compose, shell, logs e ações. */
type Section = "containers" | ResourceKind;

const SECTIONS: [Section, string][] = [
  ["containers", "Containers"],
  ["compose", "Compose"],
  ["images", "Imagens"],
  ["volumes", "Volumes"],
  ["networks", "Redes"],
];

export function ContainersPanel({
  places,
  initialKey,
  shortcut,
  onOpen,
  onComposeLogs,
  hosts,
  onConnectHost,
  onSaveServer,
  onClose,
}: Props) {
  const [picking, setPicking] = useState(false);
  const [placeKey, setPlaceKey] = useState(initialKey);
  const place = places.find((p) => p.key === placeKey) ?? places[0];
  const [containers, setContainers] = useState<Container[] | null>(null);
  const [stats, setStats] = useState<Map<string, ContainerStats>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, ContainerAction>>({});
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const contextKey = JSON.stringify(place?.context);
  // O mesmo objeto enquanto o lugar for o mesmo (as listas recarregam quando ele muda).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const context = useMemo(() => place?.context, [contextKey]);
  const [section, setSection] = useState<Section>("containers");
  const [detail, setDetail] = useState<Container | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => setDetail(null), [contextKey]);

  useEffect(() => searchRef.current?.focus(), []);

  const refresh = useCallback(async () => {
    if (!place) return;
    try {
      const list = await listContainers(place.context);
      setContainers(list);
      setError(null);
    } catch (err) {
      setError(String(err));
      setContainers(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey]);

  // Lista ao abrir, ao trocar de lugar e a cada 5 s.
  useEffect(() => {
    setContainers(null);
    setStats(new Map());
    setError(null);
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  // CPU e memória, mais devagar (o docker stats leva um ou dois segundos).
  const anyRunning = containers?.some((c) => c.state === "running") ?? false;
  useEffect(() => {
    if (!place || !anyRunning) return;
    let alive = true;
    const load = () =>
      containerStats(place.context)
        .then((list) => alive && setStats(new Map(list.map((s) => [s.id, s]))))
        .catch(() => {});
    load();
    const timer = window.setInterval(load, STATS_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey, anyRunning]);

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const list = (containers ?? []).filter(
      (c) =>
        !needle ||
        [c.name, c.image, c.project, c.service, c.ports].some((text) => text.toLowerCase().includes(needle)),
    );
    // Rodando primeiro, depois por nome.
    return list.sort(
      (a, b) => Number(b.state === "running") - Number(a.state === "running") || a.name.localeCompare(b.name),
    );
  }, [containers, filter]);

  const groups = useMemo(() => {
    const byProject = new Map<string, Container[]>();
    for (const c of visible) {
      const list = byProject.get(c.project) ?? [];
      list.push(c);
      byProject.set(c.project, list);
    }
    // Projetos com algo rodando primeiro; "Sem projeto" no fim.
    const running = (list: Container[]) => Number(list.some((c) => c.state === "running"));
    return [...byProject.entries()].sort(
      ([a, la], [b, lb]) =>
        Number(a === "") - Number(b === "") || running(lb) - running(la) || a.localeCompare(b),
    );
  }, [visible]);

  const ordered = useMemo(() => groups.flatMap(([, list]) => list), [groups]);
  const current = ordered.find((c) => c.id === selected) ?? ordered[0];

  const act = async (container: Container, action: ContainerAction) => {
    if (!place) return;
    setConfirmRemove(null);
    setBusy((b) => ({ ...b, [container.id]: action }));
    try {
      await containerAction(place.context, container.id, action);
      await refresh();
    } catch (err) {
      setNotice(`${container.name}: ${String(err)}`);
    } finally {
      setBusy(({ [container.id]: _, ...rest }) => rest);
    }
  };

  const copyId = (container: Container) => {
    void navigator.clipboard.writeText(container.id).then(() => setNotice(`ID de ${container.name} copiado.`));
  };

  // Esc pela janela: o foco pode ter saído da tela (botão que ficou desabilitado).
  const escape = useRef(() => {});
  escape.current = () => {
    if (confirmRemove) setConfirmRemove(null);
    else if (detail) setDetail(null);
    else onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      escape.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!ordered.length || !place || detail || section !== "containers") return;
    const index = Math.max(0, ordered.findIndex((c) => c.id === current?.id));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setSelected(ordered[(index + step + ordered.length) % ordered.length].id);
    } else if (e.key === "Enter" && current) {
      e.preventDefault();
      if (current.state === "running") onOpen(place, current, e.altKey ? "logs" : "shell");
      else onOpen(place, current, "logs");
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <section
        className="dialog containers"
        role="region"
        aria-labelledby="containers-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <header className="containers__head">
          <h2 id="containers-title">
            <ShellIcon icon="docker" /> Containers
          </h2>
          <div className="containers__places" role="tablist" aria-label="Onde">
            {places.map((p) => (
              <button
                key={p.key}
                role="tab"
                aria-selected={p.key === place?.key}
                className={`containers__place${p.key === place?.key ? " is-selected" : ""}`}
                title={p.hasDocker === false ? "Não achei o docker neste servidor" : undefined}
                onClick={() => setPlaceKey(p.key)}
              >
                <ShellIcon icon={p.icon} />
                {p.label}
                {p.hasDocker === false && <small>sem docker</small>}
              </button>
            ))}
            <span className="containers__add">
              <button
                className="containers__place"
                title="Ver o Docker de outro servidor pelo SSH"
                aria-expanded={picking}
                onClick={() => setPicking((v) => !v)}
              >
                + Servidor remoto
              </button>
              {picking && (
                <RemoteServerPicker
                  hosts={hosts}
                  onPick={(host) => {
                    setPicking(false);
                    onConnectHost(host);
                  }}
                  onSaveServer={onSaveServer}
                  onClose={() => setPicking(false)}
                />
              )}
            </span>
          </div>
          <kbd className="containers__shortcut">{shortcut}</kbd>
        </header>

        <div className="containers__bar">
          <input
            ref={searchRef}
            className="containers__search"
            placeholder="Filtrar por nome, imagem, projeto ou porta"
            value={filter}
            spellCheck={false}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button
            className="dialog__button dialog__button--quiet"
            onClick={() => {
              void refresh();
              setTick((t) => t + 1);
            }}
          >
            Atualizar
          </button>
        </div>

        {!detail && (
          <nav className="containers__sections" role="tablist" aria-label="O que ver">
            {SECTIONS.map(([key, title]) => (
              <button
                key={key}
                role="tab"
                aria-selected={section === key}
                className={`containers__section${section === key ? " is-selected" : ""}`}
                onClick={() => setSection(key)}
              >
                {title}
              </button>
            ))}
          </nav>
        )}

        <div className="containers__list">
          {detail && context ? (
            <ContainerDetail
              key={detail.id + tick}
              context={context}
              container={detail}
              onBack={() => setDetail(null)}
              onNotice={setNotice}
            />
          ) : section !== "containers" && context ? (
            <DockerResources
              key={section + tick}
              context={context}
              kind={section}
              filter={filter}
              onNotice={setNotice}
              onComposeLogs={(project) => place && onComposeLogs(place, project)}
            />
          ) : (
            <>
          {error && (
            <div className="containers__empty containers__empty--error">
              <p>{error}</p>
              <button className="dialog__button dialog__button--quiet" onClick={() => void refresh()}>
                Tentar de novo
              </button>
            </div>
          )}
          {!error && containers === null && <div className="containers__empty">Lendo os containers…</div>}
          {!error && containers?.length === 0 && (
            <div className="containers__empty">Nenhum container neste Docker.</div>
          )}
          {!error && containers && containers.length > 0 && visible.length === 0 && (
            <div className="containers__empty">Nada com “{filter}”.</div>
          )}
          {groups.map(([project, list]) => (
            <div key={project || "-"} className="containers__group">
              <div className="containers__group-title">
                {project ? (
                  <>
                    <span className="containers__compose">compose</span> {project}
                  </>
                ) : (
                  "Sem projeto"
                )}
                <span className="containers__count">
                  {list.filter((c) => c.state === "running").length}/{list.length} rodando
                </span>
              </div>
              {list.map((c) => {
                const running = c.state === "running";
                // Reiniciando em laço: dá para parar.
                const stoppable = running || c.state === "restarting";
                const s = stats.get(c.id);
                const doing = busy[c.id];
                return (
                  <div
                    key={c.id}
                    className={`container-row${c.id === current?.id ? " is-selected" : ""}`}
                    onMouseDown={() => setSelected(c.id)}
                    onDoubleClick={() => place && onOpen(place, c, running ? "shell" : "logs")}
                  >
                    <span
                      className={`container-row__dot container-row__dot--${c.state}`}
                      title={STATE_LABEL[c.state] ?? c.state}
                    />
                    <div className="container-row__main">
                      <div className="container-row__name">
                        {c.service && c.project ? c.service : c.name}
                        {c.service && c.project && <small>{c.name}</small>}
                      </div>
                      <div className="container-row__meta">
                        <span className="mono">{c.image}</span>
                        <span>{c.status}</span>
                      </div>
                    </div>
                    <div className="container-row__ports">
                      {publishedPorts(c.ports).map((port) => (
                        <button
                          key={port}
                          className="chip chip--link"
                          title={`Abrir http://${place?.host}:${port} no navegador`}
                          onClick={() => place && void openPort(place.host, port)}
                        >
                          :{port}
                        </button>
                      ))}
                    </div>
                    <div className="container-row__stats mono">
                      {running && s ? (
                        <>
                          <span title="CPU">{s.cpu}</span>
                          <span title={s.memory}>{s.memoryPercent} mem</span>
                        </>
                      ) : null}
                    </div>
                    <div className="container-row__actions">
                      {doing ? (
                        <span className="container-row__busy">{BUSY_LABEL[doing]}</span>
                      ) : confirmRemove === c.id ? (
                        <>
                          <button className="row-btn row-btn--danger" onClick={() => void act(c, "remove")}>
                            Remover {running ? "(e parar)" : ""}
                          </button>
                          <button className="row-btn" onClick={() => setConfirmRemove(null)}>
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            className="row-btn"
                            disabled={!running}
                            title="Shell no container (Enter)"
                            onClick={() => place && onOpen(place, c, "shell")}
                          >
                            Shell
                          </button>
                          <button
                            className="row-btn"
                            title="Logs ao vivo (Alt+Enter)"
                            onClick={() => place && onOpen(place, c, "logs")}
                          >
                            Logs
                          </button>
                          {stoppable ? (
                            <button className="row-btn" onClick={() => void act(c, "stop")}>
                              Parar
                            </button>
                          ) : (
                            <button className="row-btn" onClick={() => void act(c, "start")}>
                              Iniciar
                            </button>
                          )}
                          <button className="row-btn" disabled={!running} onClick={() => void act(c, "restart")}>
                            Reiniciar
                          </button>
                          <button className="row-btn" title="Inspecionar e arquivos" onClick={() => setDetail(c)}>
                            Detalhes
                          </button>
                          <button className="row-btn" title="Copiar o ID" onClick={() => copyId(c)}>
                            ID
                          </button>
                          <button
                            className="row-btn row-btn--quiet-danger"
                            title="Remover o container"
                            onClick={() => setConfirmRemove(c.id)}
                          >
                            ✕
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
            </>
          )}
        </div>

        <footer className="containers__foot">
          {notice ? (
            <span className="containers__notice" role="status">
              {notice}
            </span>
          ) : detail || section !== "containers" ? (
            <span className="quick__keys">
              <kbd>Esc</kbd> {detail ? "voltar" : "fechar"}
            </span>
          ) : (
            <span className="quick__keys">
              <kbd>↑↓</kbd> escolher <kbd>Enter</kbd> shell <kbd>Alt+Enter</kbd> logs <kbd>Esc</kbd> fechar
            </span>
          )}
        </footer>
      </section>
    </div>
  );
}

const BUSY_LABEL: Record<ContainerAction, string> = {
  start: "Iniciando…",
  stop: "Parando…",
  restart: "Reiniciando…",
  remove: "Removendo…",
};
