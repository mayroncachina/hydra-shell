// SPDX-License-Identifier: GPL-3.0-or-later
// Túneis, como em docs/telas/Tuneis.webp: lista com estado e tráfego, desenho do túnel escolhido
// e o formulário de novo túnel. Os túneis de conexões salvas ficam guardados neste computador
// e podem abrir sozinhos quando a conexão abre.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tunnelList, tunnelStart, tunnelStop, type TunnelInfo, type TunnelKind } from "../core";
import { formatSize } from "./FilesPage";
import { ShellIcon } from "./ShellIcon";
import "./TunnelsPage.css";

/** Uma aba SSH conectada, por onde o túnel passa. */
export interface TunnelPlace {
  key: string;
  label: string;
  icon: string;
  /** Conexão salva (o túnel fica guardado e pode abrir sozinho). */
  hostId?: string;
  sessionId: string;
}

export interface TunnelDef {
  key: string;
  kind: TunnelKind;
  /** Conexão salva, ou a aba (conexão rápida: some quando a aba fecha). */
  hostId?: string;
  tabKey?: string;
  via: string;
  viaIcon: string;
  bindPort: number;
  destHost: string;
  destPort: number;
  lan: boolean;
  auto: boolean;
}

const STORE = "hydra.tuneis";

function loadDefs(): TunnelDef[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) ?? "[]") as TunnelDef[];
    return Array.isArray(list) ? list.filter((d) => d.hostId) : [];
  } catch {
    return [];
  }
}

const newKey = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Estado dos túneis, que vive no App (a página pode fechar e os túneis seguem). */
export function useTunnels(places: TunnelPlace[]) {
  const [defs, setDefs] = useState<TunnelDef[]>(loadDefs);
  const [running, setRunning] = useState<TunnelInfo[]>([]);
  /** Túnel de cada definição, quando iniciado. */
  const [ids, setIds] = useState<Record<string, number>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify(defs.filter((d) => d.hostId)));
  }, [defs]);

  const refresh = useCallback(() => {
    tunnelList()
      .then(setRunning)
      .catch(() => {});
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [refresh]);

  // Definição de conexão rápida cuja aba fechou: some.
  const placeKeys = places.map((p) => p.key).join(",");
  useEffect(() => {
    setDefs((list) => list.filter((d) => d.hostId || (d.tabKey && placeKeys.split(",").includes(d.tabKey))));
  }, [placeKeys]);

  const placeFor = useCallback(
    (d: TunnelDef) => places.find((p) => (d.hostId ? p.hostId === d.hostId : p.key === d.tabKey)),
    [places],
  );

  const infoFor = useCallback(
    (d: TunnelDef) => (ids[d.key] ? running.find((t) => t.id === ids[d.key]) : undefined),
    [ids, running],
  );

  const start = useCallback(
    async (d: TunnelDef) => {
      const place = placeFor(d);
      if (!place) {
        setErrors((e) => ({ ...e, [d.key]: `Conecte em ${d.via} para iniciar.` }));
        return;
      }
      try {
        const info = await tunnelStart(place.sessionId, d.kind, d.bindPort, d.destHost, d.destPort, d.lan);
        setIds((m) => ({ ...m, [d.key]: info.id }));
        setErrors((e) => {
          const { [d.key]: _, ...rest } = e;
          return rest;
        });
        setRunning((list) => [...list, info]);
      } catch (err) {
        setErrors((e) => ({ ...e, [d.key]: String(err) }));
      }
    },
    [placeFor],
  );

  const stop = useCallback(
    async (d: TunnelDef) => {
      const id = ids[d.key];
      if (id) await tunnelStop(id).catch(() => {});
      setIds((m) => {
        const { [d.key]: _, ...rest } = m;
        return rest;
      });
      refresh();
    },
    [ids, refresh],
  );

  const add = useCallback(
    async (d: Omit<TunnelDef, "key">) => {
      const def = { ...d, key: newKey() };
      setDefs((list) => [...list, def]);
      await start(def);
      return def;
    },
    [start],
  );

  const update = useCallback((d: TunnelDef) => setDefs((list) => list.map((x) => (x.key === d.key ? d : x))), []);

  const remove = useCallback(
    async (d: TunnelDef) => {
      await stop(d);
      setDefs((list) => list.filter((x) => x.key !== d.key));
    },
    [stop],
  );

  // Abrir sempre que conectar: inicia quando a conexão salva aparece conectada.
  const tried = useRef(new Set<string>());
  useEffect(() => {
    for (const d of defs) {
      if (!d.auto || !d.hostId) continue;
      const place = placeFor(d);
      const mark = `${d.key}@${place?.sessionId}`;
      if (place && !infoFor(d) && !tried.current.has(mark)) {
        tried.current.add(mark);
        void start(d);
      }
    }
  }, [defs, placeFor, infoFor, start]);

  const active = defs.filter((d) => infoFor(d)).length;
  return { defs, running, errors, infoFor, placeFor, start, stop, add, update, remove, active };
}

export type Tunnels = ReturnType<typeof useTunnels>;

const KIND_LABEL: Record<TunnelKind, string> = { local: "Local", remoto: "Remoto", socks: "SOCKS" };
const KIND_HELP: Record<TunnelKind, string> = {
  local: "Local: uma porta do seu computador leva a um serviço que só o servidor enxerga.",
  remoto: "Remoto: uma porta do servidor leva a um serviço deste computador.",
  socks: "SOCKS: o navegador ou outro programa sai para a internet pelo servidor.",
};

function parseDest(text: string): { host: string; port: number } | null {
  const m = text.trim().match(/^(\[[^\]]+\]|[^:\s]+):(\d{1,5})$/);
  if (!m) return null;
  const port = Number(m[2]);
  return port > 0 && port < 65536 ? { host: m[1], port } : null;
}

interface Props {
  tunnels: Tunnels;
  places: TunnelPlace[];
  initialKey: string | null;
  localIcon: string;
  onConnect: () => void;
  onClose: () => void;
}

export function TunnelsPage({ tunnels, places, initialKey, localIcon, onConnect, onClose }: Props) {
  const { defs, errors, infoFor, placeFor } = tunnels;
  const [selected, setSelected] = useState<string | null>(null);
  const formRef = useRef<HTMLInputElement>(null);
  const shown = defs.find((d) => d.key === selected) ?? defs.find((d) => infoFor(d)) ?? defs[0] ?? null;

  return (
    <section className="tunnels" role="region" aria-label="Túneis" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header className="tunnels__head">
        <div>
          <h1>Túneis</h1>
          <p>Redirecionamento de portas pelas conexões SSH. Ficam ativos enquanto a conexão estiver aberta.</p>
        </div>
        <div className="tunnels__head-actions">
          <button className="row-btn" onClick={() => formRef.current?.focus()}>
            + Novo túnel
          </button>
          <button className="files__close" aria-label="Fechar os túneis" title="Fechar (Esc)" onClick={onClose}>
            ×
          </button>
        </div>
      </header>
      <div className="tunnels__body">
        <div className="tunnels__main">
          {shown && <Diagram def={shown} info={infoFor(shown)} localIcon={localIcon} />}
          <div className="tunnels__card">
            {defs.length === 0 ? (
              <p className="tunnels__empty">
                Nenhum túnel ainda. Crie um ao lado: por exemplo, a porta 5432 deste computador indo até o banco que só
                o servidor enxerga.
              </p>
            ) : (
              <table className="tunnels__table">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Origem</th>
                    <th>Destino</th>
                    <th>Via</th>
                    <th>Estado</th>
                    <th>Tráfego</th>
                    <th>Conexões</th>
                    <th aria-label="Ações" />
                  </tr>
                </thead>
                <tbody>
                  {defs.map((d) => {
                    const info = infoFor(d);
                    const err = errors[d.key];
                    const busy = err?.startsWith("porta em uso");
                    return (
                      <tr
                        key={d.key}
                        className={shown?.key === d.key ? "is-selected" : ""}
                        onClick={() => setSelected(d.key)}
                      >
                        <td>
                          <span className={`tunnels__kind tunnels__kind--${d.kind}`}>{KIND_LABEL[d.kind]}</span>
                        </td>
                        <td className="tunnels__mono">{origin(d)}</td>
                        <td className="tunnels__mono">{destination(d)}</td>
                        <td>
                          <span className="tunnels__via">
                            <ShellIcon icon={d.viaIcon} />
                            {d.via}
                          </span>
                        </td>
                        <td>
                          {info ? (
                            <span className="tunnels__state is-on">ativo</span>
                          ) : busy ? (
                            <span className="tunnels__busy">
                              <span className="tunnels__state is-err">porta em uso</span>
                              <button
                                className="row-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const next = { ...d, bindPort: d.bindPort + 1 };
                                  tunnels.update(next);
                                  void tunnels.start(next);
                                }}
                              >
                                Usar porta {d.bindPort + 1}
                              </button>
                            </span>
                          ) : err ? (
                            <span className="tunnels__state is-err" title={err}>
                              {placeFor(d) ? "erro" : "sem conexão"}
                            </span>
                          ) : (
                            <span className="tunnels__state">parado</span>
                          )}
                        </td>
                        <td className="tunnels__muted">
                          {info ? `↓ ${formatSize(info.down)} ↑ ${formatSize(info.up)}` : "—"}
                        </td>
                        <td className="tunnels__muted">{info ? info.open : "—"}</td>
                        <td className="tunnels__actions">
                          {info ? (
                            <button
                              className="row-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                void tunnels.stop(d);
                              }}
                            >
                              Parar
                            </button>
                          ) : (
                            <button
                              className="row-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                void tunnels.start(d);
                              }}
                            >
                              Iniciar
                            </button>
                          )}
                          <button
                            className="row-btn"
                            aria-label={`Remover o túnel ${origin(d)}`}
                            title="Remover"
                            onClick={(e) => {
                              e.stopPropagation();
                              void tunnels.remove(d);
                            }}
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {Object.entries(errors)
              .filter(([k, e]) => defs.some((d) => d.key === k) && !e.startsWith("porta em uso"))
              .map(([k, e]) => (
                <p key={k} className="files__error">
                  {e}
                </p>
              ))}
          </div>
        </div>
        <NewTunnel
          places={places}
          initialKey={initialKey}
          inputRef={formRef}
          onConnect={onConnect}
          onCreate={async (d) => setSelected((await tunnels.add(d)).key)}
        />
      </div>
    </section>
  );
}

function origin(d: TunnelDef) {
  return d.kind === "remoto" ? `${d.via}:${d.bindPort}` : `${d.lan ? "0.0.0.0" : "localhost"}:${d.bindPort}`;
}

function destination(d: TunnelDef) {
  return d.kind === "socks" ? "qualquer destino" : `${d.destHost}:${d.destPort}`;
}

function Diagram({ def, info, localIcon }: { def: TunnelDef; info?: TunnelInfo; localIcon: string }) {
  const mine = {
    title: "Seu computador",
    sub: def.kind === "remoto" ? destination(def) : origin(def),
    icon: localIcon,
  };
  const via = {
    title: def.via,
    sub: def.kind === "remoto" ? `escuta na ${def.bindPort}` : "conexão SSH",
    icon: def.viaIcon,
  };
  const far =
    def.kind === "socks"
      ? { title: "Internet", sub: "qualquer destino", icon: "" }
      : { title: def.destHost, sub: destination(def), icon: "" };
  const boxes = def.kind === "remoto" ? [via, mine] : [mine, via, far];
  const hint =
    def.kind === "local"
      ? `Conecte o programa em localhost:${def.bindPort} como se o serviço fosse local.`
      : def.kind === "socks"
        ? `Configure o navegador com o proxy SOCKS5 localhost:${def.bindPort}.`
        : `Quem estiver no servidor acessa localhost:${def.bindPort} e chega a ${destination(def)} aqui.`;
  return (
    <div className="tunnels__card tunnels__diagram">
      <div className="tunnels__caption">
        {origin(def)} → {destination(def)}
      </div>
      <div className={`tunnels__flow${info ? " is-on" : ""}`}>
        {boxes.map((b, i) => (
          <div key={i} className="tunnels__flow-step">
            {i > 0 && <span className="tunnels__line" aria-hidden="true" />}
            <div className={`tunnels__box${i === 0 ? " is-first" : ""}`}>
              {b.icon ? <ShellIcon icon={b.icon} /> : <span className="tunnels__dot" aria-hidden="true" />}
              <b>{b.title}</b>
              <small>{b.sub}</small>
            </div>
          </div>
        ))}
      </div>
      <p className="tunnels__hint">
        {hint}
        {info
          ? ` ${info.open === 1 ? "1 conexão aberta" : `${info.open} conexões abertas`} · ${formatSize(info.down + info.up)} trafegados.`
          : " Parado."}
      </p>
    </div>
  );
}

function NewTunnel({
  places,
  initialKey,
  inputRef,
  onConnect,
  onCreate,
}: {
  places: TunnelPlace[];
  initialKey: string | null;
  inputRef: React.Ref<HTMLInputElement>;
  onConnect: () => void;
  onCreate: (d: Omit<TunnelDef, "key">) => Promise<void>;
}) {
  const [kind, setKind] = useState<TunnelKind>("local");
  const [placeKey, setPlaceKey] = useState(initialKey ?? places[0]?.key ?? "");
  const [port, setPort] = useState("");
  const [dest, setDest] = useState("");
  const [auto, setAuto] = useState(false);
  const [lan, setLan] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const place = useMemo(() => places.find((p) => p.key === placeKey) ?? places[0], [places, placeKey]);

  if (places.length === 0) {
    return (
      <aside className="tunnels__card tunnels__form">
        <h2>Novo túnel</h2>
        <p className="tunnels__muted">Os túneis passam por uma conexão SSH aberta numa aba.</p>
        <button className="row-btn" onClick={onConnect}>
          Ver conexões
        </button>
      </aside>
    );
  }

  const submit = async () => {
    const bindPort = Number(port);
    if (!Number.isInteger(bindPort) || bindPort < 1 || bindPort > 65535) {
      setError("Porta inválida (1 a 65535).");
      return;
    }
    let target = { host: "", port: 0 };
    if (kind !== "socks") {
      const parsed = parseDest(dest);
      if (!parsed) {
        setError(
          kind === "local" ? "Destino como host:porta, por exemplo redis:6379." : "Destino como localhost:3000.",
        );
        return;
      }
      target = parsed;
    }
    setError(null);
    await onCreate({
      kind,
      hostId: place.hostId,
      tabKey: place.hostId ? undefined : place.key,
      via: place.label,
      viaIcon: place.icon,
      bindPort,
      destHost: target.host,
      destPort: target.port,
      lan,
      auto: auto && !!place.hostId,
    });
    setPort("");
    setDest("");
  };

  return (
    <aside className="tunnels__card tunnels__form" aria-label="Novo túnel">
      <h2>Novo túnel</h2>
      <div className="config__segmented tunnels__kinds" role="radiogroup" aria-label="Tipo">
        {(["local", "remoto", "socks"] as const).map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={kind === k}
            className={kind === k ? "is-on" : ""}
            onClick={() => setKind(k)}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <p className="tunnels__muted">{KIND_HELP[kind]}</p>
      <label className="tunnels__field">
        <span>Pela conexão</span>
        <select value={place.key} onChange={(e) => setPlaceKey(e.target.value)}>
          {places.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <div className="tunnels__pair">
        <label className="tunnels__field">
          <span>{kind === "remoto" ? "Porta no servidor" : "Porta local"}</span>
          <input
            ref={inputRef}
            inputMode="numeric"
            placeholder={kind === "socks" ? "1080" : kind === "remoto" ? "8080" : "5432"}
            value={port}
            onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && void submit()}
          />
        </label>
        {kind !== "socks" && (
          <label className="tunnels__field">
            <span>{kind === "remoto" ? "Destino aqui" : "Destino"}</span>
            <input
              placeholder={kind === "remoto" ? "localhost:3000" : "redis:6379"}
              spellCheck={false}
              value={dest}
              onChange={(e) => setDest(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void submit()}
            />
          </label>
        )}
      </div>
      <div className="tunnels__switch">
        <span>
          Abrir sempre que conectar
          {!place.hostId && <small>Só para conexões salvas</small>}
        </span>
        <button
          role="switch"
          aria-checked={auto && !!place.hostId}
          aria-label="Abrir sempre que conectar"
          disabled={!place.hostId}
          className={`switch${auto && place.hostId ? " is-on" : ""}`}
          onClick={() => setAuto(!auto)}
        >
          <span />
        </button>
      </div>
      <div className="tunnels__switch">
        <span>
          Aceitar conexões da rede local
          {lan && <small>Outros computadores da rede vão poder usar este túnel</small>}
        </span>
        <button
          role="switch"
          aria-checked={lan}
          aria-label="Aceitar conexões da rede local"
          className={`switch${lan ? " is-on" : ""}`}
          onClick={() => setLan(!lan)}
        >
          <span />
        </button>
      </div>
      {error && <p className="files__error">{error}</p>}
      <button className="tunnels__create" onClick={() => void submit()}>
        Criar e iniciar
      </button>
    </aside>
  );
}
