// SPDX-License-Identifier: GPL-3.0-or-later
// Túneis, como em docs/telas/Tuneis.webp: lista com estado e tráfego, desenho do túnel escolhido
// e o modal de novo túnel (que também cria a conexão, se preciso). Os túneis de conexões salvas ficam guardados neste computador
// e podem abrir sozinhos quando a conexão abre.
import { useCallback, useEffect, useRef, useState } from "react";
import { tunnelList, tunnelStart, tunnelStop, type Host, type TunnelInfo, type TunnelKind } from "../core";
import { formatSize } from "./FilesPage";
import { ShellIcon } from "./ShellIcon";
import "./Connections.css";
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
  /** Nome dado na criação, como "Banco de produção". */
  name?: string;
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
    async (d: Omit<TunnelDef, "key">, opts: { start?: boolean } = {}) => {
      const def = { ...d, key: newKey() };
      setDefs((list) => [...list, def]);
      if (opts.start !== false) await start(def);
      return def;
    },
    [start],
  );

  // Túneis à espera da conexão que acabou de ser pedida: iniciam quando ela abre.
  const [pending, setPending] = useState<Record<string, number>>({});
  const startWhenConnected = useCallback((d: TunnelDef) => {
    setPending((p) => ({ ...p, [d.key]: Date.now() }));
    setErrors((e) => {
      const { [d.key]: _, ...rest } = e;
      return rest;
    });
  }, []);
  const waiting = useCallback((d: TunnelDef) => d.key in pending, [pending]);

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
      if (!d.auto || !d.hostId || d.key in pending) continue;
      const place = placeFor(d);
      const mark = `${d.key}@${place?.sessionId}`;
      if (place && !infoFor(d) && !tried.current.has(mark)) {
        tried.current.add(mark);
        void start(d);
      }
    }
  }, [defs, placeFor, infoFor, start, pending]);

  useEffect(() => {
    for (const [key, since] of Object.entries(pending)) {
      const d = defs.find((x) => x.key === key);
      // Dois minutos sem conectar (senha errada, servidor fora): desiste e mostra "sem conexão".
      const late = Date.now() - since > 120_000;
      if (!d || placeFor(d) || late) {
        setPending(({ [key]: _, ...rest }) => rest);
        const place = d && placeFor(d);
        if (d && place) {
          // Marca como tentado, para o "abrir sempre que conectar" não iniciar de novo.
          tried.current.add(`${d.key}@${place.sessionId}`);
          void start(d);
        } else if (d) setErrors((e) => ({ ...e, [d.key]: `Conecte em ${d.via} para iniciar.` }));
      }
    }
    // running muda a cada 1,5 s: serve de relógio para o prazo de dois minutos.
  }, [pending, defs, placeFor, start, running]);

  const active = defs.filter((d) => infoFor(d)).length;
  return { defs, running, errors, infoFor, placeFor, start, stop, add, update, remove, active, waiting, startWhenConnected };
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
  /** Conexões salvas, para criar o túnel mesmo sem conexão aberta. */
  hosts: Host[];
  initialKey: string | null;
  localIcon: string;
  onConnectHost: (host: Host) => void;
  onSaveServer: (server: NewServer) => Promise<Host>;
  onOpenTerminal: (d: TunnelDef) => void;
  onClose: () => void;
}

export interface NewServer {
  user: string;
  address: string;
  port: number | null;
}

export function TunnelsPage({
  tunnels,
  places,
  hosts,
  initialKey,
  localIcon,
  onConnectHost,
  onSaveServer,
  onOpenTerminal,
  onClose,
}: Props) {
  const { defs, errors, infoFor, placeFor } = tunnels;
  const [selected, setSelected] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const shown = defs.find((d) => d.key === selected) ?? defs.find((d) => infoFor(d)) ?? defs[0] ?? null;

  return (
    <section
      className="tunnels"
      role="region"
      aria-label="Túneis"
      onKeyDown={(e) => e.key === "Escape" && !formOpen && onClose()}
    >
      <header className="tunnels__head">
        <div>
          <h1>Túneis</h1>
          <p>Redirecionamento de portas pelas conexões SSH. Ficam ativos enquanto a conexão estiver aberta.</p>
        </div>
        <div className="tunnels__head-actions">
          <button className="row-btn" onClick={() => setFormOpen(true)}>
            + Novo túnel
          </button>
          <button className="files__close" aria-label="Fechar os túneis" title="Fechar (Esc)" onClick={onClose}>
            ×
          </button>
        </div>
      </header>
      <div className="tunnels__main">
        {shown && <Diagram def={shown} info={infoFor(shown)} localIcon={localIcon} />}
        <div className="tunnels__card">
          {defs.length === 0 ? (
            <div className="tunnels__empty">
              <p>
                Nenhum túnel ainda. Um túnel leva uma porta deste computador até um serviço que só o servidor enxerga,
                por exemplo a porta 5432 até o banco de dados.
              </p>
              <button className="row-btn" onClick={() => setFormOpen(true)}>
                + Novo túnel
              </button>
            </div>
          ) : (
            <table className="tunnels__table">
              <thead>
                <tr>
                  <th>Nome</th>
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
                      className={`tunnels__row${shown?.key === d.key ? " is-selected" : ""}`}
                      title={`Abrir o terminal de ${d.via}`}
                      // Passar o mouse mostra o túnel no desenho; clicar abre o terminal do servidor.
                      onMouseEnter={() => setSelected(d.key)}
                      onClick={() => onOpenTerminal(d)}
                    >
                      <td>{d.name || <span className="tunnels__muted">—</span>}</td>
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
                        ) : tunnels.waiting(d) ? (
                          <span className="tunnels__state">conectando…</span>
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
                        ) : tunnels.waiting(d) ? null : (
                          <button
                            className="row-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              const host = !placeFor(d) && hosts.find((h) => h.id === d.hostId);
                              if (host) {
                                // Sem a conexão aberta: conecta e o túnel inicia quando ela abrir.
                                tunnels.startWhenConnected(d);
                                onConnectHost(host);
                              } else {
                                void tunnels.start(d);
                              }
                            }}
                          >
                            Iniciar
                          </button>
                        )}
                        <button
                          className="row-btn"
                          aria-label={`Remover o túnel ${d.name || origin(d)}`}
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
      {formOpen && (
        <NewTunnelDialog
          places={places}
          hosts={hosts}
          initialKey={initialKey}
          onClose={() => setFormOpen(false)}
          onCreate={async (d, host) => {
            setFormOpen(false);
            if (host) {
              const def = await tunnels.add(d, { start: false });
              tunnels.startWhenConnected(def);
              setSelected(def.key);
              onConnectHost(host);
            } else {
              setSelected((await tunnels.add(d)).key);
            }
          }}
          onSaveServer={onSaveServer}
        />
      )}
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
        {def.name ? `${def.name} · ` : ""}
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

/** Onde o túnel passa: uma aba conectada, uma conexão salva (conecta ao criar) ou um servidor novo. */
type Via = { kind: "aba"; place: TunnelPlace } | { kind: "salva"; host: Host } | { kind: "novo" };

function NewTunnelDialog({
  places,
  hosts,
  initialKey,
  onClose,
  onCreate,
  onSaveServer,
}: {
  places: TunnelPlace[];
  hosts: Host[];
  initialKey: string | null;
  onClose: () => void;
  /** host: a conexão a abrir antes de iniciar (salva, ou o servidor novo já salvo). */
  onCreate: (d: Omit<TunnelDef, "key">, host?: Host) => Promise<void>;
  onSaveServer: (server: NewServer) => Promise<Host>;
}) {
  const offline = hosts.filter((h) => !places.some((p) => p.hostId === h.id));
  const [viaValue, setViaValue] = useState(
    initialKey ? `aba:${initialKey}` : places[0] ? `aba:${places[0].key}` : offline[0] ? `salva:${offline[0].id}` : "novo",
  );
  const [name, setName] = useState("");
  const [kind, setKind] = useState<TunnelKind>("local");
  const [server, setServer] = useState({ user: "", address: "", port: "" });
  const [port, setPort] = useState("");
  const [dest, setDest] = useState("");
  const [auto, setAuto] = useState(false);
  const [lan, setLan] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstRef = useRef<HTMLInputElement>(null);
  useEffect(() => firstRef.current?.focus(), []);

  const via: Via = (() => {
    const [tag, id] = [viaValue.split(":")[0], viaValue.slice(viaValue.indexOf(":") + 1)];
    const place = tag === "aba" ? places.find((p) => p.key === id) : undefined;
    if (place) return { kind: "aba", place };
    const host = tag === "salva" ? hosts.find((h) => h.id === id) : undefined;
    if (host) return { kind: "salva", host };
    return { kind: "novo" };
  })();
  // "Abrir sempre que conectar" só vale para conexão salva (o servidor novo vira uma).
  const canAuto = via.kind !== "aba" || !!via.place.hostId;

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
    let host: Host | undefined;
    if (via.kind === "novo") {
      const address = server.address.trim();
      const sshPort = server.port ? Number(server.port) : null;
      if (!address) {
        setError("Informe o IP ou o endereço do servidor.");
        return;
      }
      if (sshPort !== null && (sshPort < 1 || sshPort > 65535)) {
        setError("Porta SSH inválida (1 a 65535).");
        return;
      }
      setBusy(true);
      try {
        host = await onSaveServer({ user: server.user.trim(), address, port: sshPort });
      } catch (err) {
        setBusy(false);
        setError(`Não deu para salvar a conexão: ${String(err)}`);
        return;
      }
    } else if (via.kind === "salva") {
      host = via.host;
    }
    setError(null);
    setBusy(true);
    const place = via.kind === "aba" ? via.place : undefined;
    await onCreate(
      {
        name: name.trim() || undefined,
        kind,
        hostId: place ? place.hostId : host?.id,
        tabKey: place && !place.hostId ? place.key : undefined,
        via: place ? place.label : (host?.name ?? ""),
        viaIcon: place ? place.icon : host?.icon || host?.os || "ssh",
        bindPort,
        destHost: target.host,
        destPort: target.port,
        lan,
        auto: auto && canAuto,
      },
      host,
    );
  };

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <form
        className="dialog host-dialog tunnel-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tunnel-dialog-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="dialog__header">
          <div>
            <h2 id="tunnel-dialog-title">Novo túnel</h2>
            <p>{KIND_HELP[kind]}</p>
          </div>
        </div>

        <div className="host-dialog__body">
          <label className="field">
            Nome (opcional)
            <input ref={firstRef} placeholder="Banco de produção" value={name} onChange={(e) => setName(e.target.value)} />
          </label>

          <div className="config__segmented tunnels__kinds" role="radiogroup" aria-label="Tipo">
            {(["local", "remoto", "socks"] as const).map((k) => (
              <button
                type="button"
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

          <div className="form-section">Servidor SSH</div>
          <label className="field">
            Pela conexão
            <select value={viaValue} onChange={(e) => setViaValue(e.target.value)}>
              {places.length > 0 && (
                <optgroup label="Conectadas agora">
                  {places.map((p) => (
                    <option key={p.key} value={`aba:${p.key}`}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {offline.length > 0 && (
                <optgroup label="Conexões salvas (conecta ao criar)">
                  {offline.map((h) => (
                    <option key={h.id} value={`salva:${h.id}`}>
                      {h.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="novo">Novo servidor…</option>
            </select>
          </label>
          {via.kind === "novo" && (
            <>
              <div className="form-row tunnel-dialog__server">
                <label className="field">
                  Usuário
                  <input
                    placeholder="root"
                    spellCheck={false}
                    value={server.user}
                    onChange={(e) => setServer({ ...server, user: e.target.value })}
                  />
                </label>
                <label className="field">
                  IP ou endereço
                  <input
                    placeholder="192.168.0.10"
                    spellCheck={false}
                    value={server.address}
                    onChange={(e) => setServer({ ...server, address: e.target.value })}
                  />
                </label>
                <label className="field">
                  Porta SSH
                  <input
                    inputMode="numeric"
                    placeholder="22"
                    value={server.port}
                    onChange={(e) => setServer({ ...server, port: e.target.value.replace(/\D/g, "") })}
                  />
                </label>
              </div>
              <p className="form-note">
                O servidor fica salvo nas suas conexões, para o túnel poder abrir de novo depois. A senha, se pedir, é
                perguntada no terminal ao conectar.
              </p>
            </>
          )}

          <div className="form-section">Túnel</div>
          <div className="form-row">
            <label className="field">
              {kind === "remoto" ? "Porta no servidor" : "Porta local"}
              <input
                inputMode="numeric"
                placeholder={kind === "socks" ? "1080" : kind === "remoto" ? "8080" : "5432"}
                value={port}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            {kind !== "socks" && (
              <label className="field">
                {kind === "remoto" ? "Destino aqui" : "Destino (como o servidor enxerga)"}
                <input
                  placeholder={kind === "remoto" ? "localhost:3000" : "localhost:5432"}
                  spellCheck={false}
                  value={dest}
                  onChange={(e) => setDest(e.target.value)}
                />
              </label>
            )}
          </div>

          <label className="check">
            <input
              type="checkbox"
              checked={auto && canAuto}
              disabled={!canAuto}
              onChange={(e) => setAuto(e.target.checked)}
            />
            Abrir sempre que conectar{!canAuto && " (só para conexões salvas)"}
          </label>
          <label className="check">
            <input type="checkbox" checked={lan} onChange={(e) => setLan(e.target.checked)} />
            Aceitar conexões da rede local{lan && ": outros computadores da rede vão poder usar este túnel"}
          </label>
          {error && <p className="form-error">{error}</p>}
        </div>

        <div className="dialog__footer">
          <span className="dialog__hint" />
          <button type="button" className="dialog__button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="dialog__button dialog__button--danger" disabled={busy}>
            {via.kind === "aba" ? "Criar e iniciar" : "Conectar e iniciar"}
          </button>
        </div>
      </form>
    </div>
  );
}
