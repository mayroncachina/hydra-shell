// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "./EmptyState";
import { cancelSemantic, clearSearchIndex, disableSemantic, enableSemantic, exportSearch, reindexSearch, search, semanticStatus, type SearchHit, type SemanticStatus } from "../core";
import { pickSavePath } from "../core/dialog";
import "./Containers.css";
import "./SearchPanel.css";

interface Props {
  shortcut: string;
  /** Escreve o comando no painel com foco; `run` aperta Enter também. */
  onUseCommand: (command: string, run: boolean) => void;
  /** Abre as Requisições, na requisição da resposta achada quando ela é conhecida. */
  onOpenRequests: (target?: { collection: string; key: string }) => void;
  /** Abre o snippet na tela de Snippets. */
  onOpenSnippet: (id: string) => void;
  /** Abre a gravação no segundo `at` (o do comando achado). */
  onOpenRecording: (id: string, at: number) => void;
  /** Pedido da paleta: modo de busca ou ligar a busca por significado; `n` muda a cada pedido. */
  command?: { kind: "palavra" | "significado"; n: number } | null;
  onCommandDone?: () => void;
  onClose: () => void;
}

type When = "tudo" | "7" | "30";

const SOURCES: Record<string, { label: string; cls: string }> = {
  historico: { label: "Histórico", cls: "src-hist" },
  http: { label: "Respostas HTTP", cls: "src-http" },
  snippets: { label: "Snippets", cls: "src-snip" },
  gravacoes: { label: "Gravações", cls: "src-rec" },
  logs: { label: "Logs", cls: "src-log" },
};

const DAY = 24 * 60 * 60 * 1000;
const FIELD = /^\p{L}[\p{L}\p{N}_.\-[\]]*(!=|>=|<=|=|>|<)[^=<>]+$/u;

/** Trecho com as palavras achadas (entre \u0001 e \u0002) em destaque. */
function Marked({ text }: { text: string }) {
  const parts = text.split(/(\u0001[^\u0002]*\u0002)/);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("\u0001") ? <mark key={i}>{p.slice(1, -1)}</mark> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

/** Segundo do comando achado numa gravação (o trecho tem o segundo como caminho). */
function markTime(hit: SearchHit): number {
  return hit.paths.map(([p]) => (p === "" ? NaN : Number(p))).find((n) => Number.isFinite(n) && n >= 0) ?? 0;
}

/** 75.4 → "1:15". */
/** Host de um resultado: o endereço da requisição, ou a máquina do comando e da gravação. */
function hitHost(hit: SearchHit): string {
  if (hit.doc.source === "http") {
    // A URL guardada ainda tem as {{variáveis}}: o host pode ser "{{base}}".
    const url = String(hit.doc.meta?.url ?? "").trim();
    return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/)[0] ?? "";
  }
  if (hit.doc.source === "snippets") return "";
  // Logs: o lugar e o container ("Este computador api-1").
  if (hit.doc.source === "logs") return `${hit.doc.place} ${String(hit.doc.meta?.container ?? "")}`.trim();
  return hit.doc.place;
}

function clock(seconds: number): string {
  const s = Math.floor(seconds);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

function formatTime(ms: number): string {
  // Snippet que nunca rodou.
  if (!ms) return "nunca rodou";
  const d = new Date(ms);
  const today = new Date();
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `hoje ${time}`;
  const yesterday = new Date(today.getTime() - DAY);
  if (d.toDateString() === yesterday.toDateString()) return `ontem ${time}`;
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${time}`;
}

/** Busca no histórico de comandos e nas respostas HTTP. */
export function SearchPanel({ shortcut, onUseCommand, onOpenRequests, onOpenSnippet, onOpenRecording, command, onCommandDone, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [when, setWhen] = useState<When>("tudo");
  const [host, setHost] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [meaning, setMeaning] = useState(false);
  const [sem, setSem] = useState<SemanticStatus | null>(null);
  const [offer, setOffer] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => inputRef.current?.focus(), []);

  // Estado da busca por significado (download, indexação). Consulta leve, a cada segundo.
  useEffect(() => {
    let alive = true;
    const tick = () => void semanticStatus().then((s) => alive && setSem(s)).catch(() => {});
    tick();
    const t = window.setInterval(tick, 1000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  const ready = sem?.state === "pronto";
  const doneCommand = useRef(0);
  useEffect(() => {
    if (!command || !sem || doneCommand.current === command.n) return;
    doneCommand.current = command.n;
    onCommandDone?.();
    if (command.kind === "palavra") setMeaning(false);
    else if (sem.state === "pronto") setMeaning(true);
    else setOffer(true);
  }, [command, sem]);
  useEffect(() => {
    if (meaning && sem && !ready) setMeaning(false);
    if (ready && offer) {
      setOffer(false);
      setMeaning(true);
    }
  }, [sem, ready, meaning, offer]);

  /** Busca cujo resultado está na tela (evita "nada encontrado" antes de a busca rodar). */
  const [doneQuery, setDoneQuery] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const run = (q: string) => {
    const id = ++seq.current;
    setBusy(true);
    search(q, { since: when === "tudo" ? undefined : Date.now() - Number(when) * DAY }, 200, meaning)
      .then((r) => {
        if (id !== seq.current) return;
        setHits(r.hits);
        setDoneQuery(q);
        setCounts(Object.fromEntries(r.counts));
        setError(null);
      })
      .catch((e) => id === seq.current && setError(String(e)))
      .finally(() => id === seq.current && setBusy(false));
  };

  useEffect(() => {
    const t = window.setTimeout(() => run(query), 150);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, when, meaning, meaning ? sem?.vectors : 0]);

  const hostShown = useMemo(() => {
    const want = host.trim().toLowerCase();
    return want ? hits.filter((h) => hitHost(h).toLowerCase().includes(want)) : hits;
  }, [hits, host]);
  const shown = useMemo(() => (source ? hostShown.filter((h) => h.doc.source === source) : hostShown), [hostShown, source]);
  /** Hosts dos resultados, para sugerir no filtro. */
  const hosts = useMemo(() => [...new Set(hits.map(hitHost).filter(Boolean))].sort().slice(0, 50), [hits]);
  const perSource = useMemo(() => {
    const m: Record<string, number> = {};
    for (const h of hostShown) m[h.doc.source] = (m[h.doc.source] ?? 0) + 1;
    return m;
  }, [hostShown]);
  useEffect(() => setSelected(0), [query, source, when, meaning, host]);
  useEffect(() => {
    listRef.current?.querySelector(".search-hit.is-selected")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const current = shown[selected] ?? null;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 1500);
  };
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => flash("Copiado"));

  const primary = (hit: SearchHit, run: boolean) => {
    if (hit.doc.source === "historico") onUseCommand(hit.doc.title, run);
    else if (hit.doc.source === "http") {
      const { collection, key } = hit.doc.meta ?? {};
      onOpenRequests(
        typeof collection === "string" && typeof key === "string" && key ? { collection, key } : undefined,
      );
    }
    else if (hit.doc.source === "snippets") onOpenSnippet(String(hit.doc.meta?.id ?? ""));
    else if (hit.doc.source === "gravacoes") onOpenRecording(String(hit.doc.meta?.id ?? ""), markTime(hit));
    else if (hit.doc.source === "logs") copy(hit.doc.title);
  };

  /** Busca por significado com o texto deste resultado (oferece ligar, se ainda não está). */
  const similar = (hit: SearchHit) => {
    const text = (hit.doc.source === "http" ? hit.doc.summary : `${hit.doc.title} ${hit.doc.summary}`).trim();
    setQuery(text.slice(0, 200));
    if (ready) setMeaning(true);
    else setOffer(true);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (confirmClear || confirmOff) {
        setConfirmClear(false);
        setConfirmOff(false);
      } else if (offer) setOffer(false);
      else onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = shown.length;
      if (n) setSelected((s) => (s + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (e.key === "Enter" && current) {
      e.preventDefault();
      primary(current, e.altKey);
    }
  };

  // `status>=500`, `pago=true`: filtros por campo (o núcleo separa do mesmo jeito).
  const filters = query.split(/\s+/).filter((w) => FIELD.test(w));
  const words = query
    .split(/\s+/)
    .filter((w) => !FIELD.test(w))
    .join(" ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div className="dialog search" role="region" aria-label="Busca inteligente" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="search__box">
          <span className="search__spark" aria-hidden="true">
            ✦
          </span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar em comandos e respostas HTTP (ex.: timeout pagamento)"
            spellCheck={false}
            aria-label="Buscar"
          />
          <div className="search__modes" role="radiogroup" aria-label="Modo">
            <button
              role="radio"
              aria-checked={meaning}
              className={meaning ? "is-on" : undefined}
              title={ready ? "Acha textos com sentido parecido, mesmo sem as mesmas palavras" : "Precisa ligar o modelo local primeiro"}
              onClick={() => (ready ? setMeaning(true) : setOffer(true))}
            >
              Por significado
            </button>
            <button role="radio" aria-checked={!meaning} className={meaning ? undefined : "is-on"} onClick={() => setMeaning(false)}>
              Por palavra
            </button>
          </div>
          {shortcut && <kbd>{shortcut}</kbd>}
        </div>
        <div className="search__filters">
          <button className={`hchip${source === null ? " is-on" : ""}`} onClick={() => setSource(null)}>
            Tudo {query ? hostShown.length : ""}
          </button>
          {Object.entries(SOURCES).map(([id, s]) => (
            <button key={id} className={`hchip${source === id ? " is-on" : ""}`} onClick={() => setSource(source === id ? null : id)}>
              {s.label} {query ? (perSource[id] ?? 0) : (counts[id] ?? 0)}
            </button>
          ))}
          <span className="search__sep" />
          {(["tudo", "7", "30"] as When[]).map((w) => (
            <button key={w} className={`hchip${when === w ? " is-on" : ""}`} onClick={() => setWhen(w)}>
              {w === "tudo" ? "Sempre" : `${w} dias`}
            </button>
          ))}
          <span className="search__sep" />
          <input
            className={`search__host${host.trim() ? " is-on" : ""}`}
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && host) {
                e.stopPropagation();
                setHost("");
              }
            }}
            placeholder="Host"
            list="search-hosts"
            spellCheck={false}
            aria-label="Filtrar por host"
            title="Mostra só o que veio deste host: a máquina do comando ou da gravação, ou o endereço da requisição"
          />
          <datalist id="search-hosts">
            {hosts.map((h) => (
              <option key={h} value={h} />
            ))}
          </datalist>
          <span className="search__spacer" />
          <span className="search__status">
            {notice ??
              (meaning && sem && sem.pending > 0
                ? `Calculando o significado: ${sem.vectors.toLocaleString("pt-BR")} de ${(sem.vectors + sem.pending).toLocaleString("pt-BR")} trechos`
                : `${total.toLocaleString("pt-BR")} itens indexados, só neste computador`)}
          </span>
        </div>
        <div className="search__body">
          <div className="search__list" ref={listRef} role="listbox">
            {error && <p className="req__error">{error}</p>}
            {(offer || sem?.state === "baixando") && sem && <SemanticOffer sem={sem} onClose={() => setOffer(false)} />}
            {!query.trim() && !offer && sem?.state !== "baixando" && (
              <div className="search__empty">
                <p>Digite o que procura: um comando, um erro, um campo de uma resposta.</p>
                <p className="search__hint">Busca no histórico de comandos, nas respostas das Requisições, nos snippets, nas gravações e nos avisos e erros das abas de logs. Senhas e tokens nunca entram no índice.</p>
                <p className="search__hint">
                  Filtre por campo da resposta: <code>status&gt;=500</code>, <code>total&gt;100</code>, <code>pago=true</code>, <code>criado&gt;2026-12-01</code>.
                </p>
              </div>
            )}
            {!query.trim() && meaning && sem && sem.pending > 0 && (
              <EmptyState
                icon="spinner"
                title="Indexando…"
                note={
                  <span className="search__indexing">
                    <span className="search-offer__bar">
                      <span style={{ width: `${Math.round((sem.vectors / (sem.vectors + sem.pending)) * 100)}%` }} />
                    </span>
                    {sem.vectors.toLocaleString("pt-BR")} de {(sem.vectors + sem.pending).toLocaleString("pt-BR")} trechos
                  </span>
                }
              >
                A busca já funciona com o que foi indexado. O resto entra em segundo plano, sem travar o app.
              </EmptyState>
            )}
            {query.trim() && !busy && doneQuery === query && shown.length === 0 && !error && (
              <EmptyState
                icon="search"
                title={<>Nada encontrado para “{query.trim()}”</>}
                note={
                  (source || when !== "tudo" || host.trim()) && (
                    <>
                      Filtros ativos:{" "}
                      {[source && SOURCES[source]?.label, when !== "tudo" && `últimos ${when} dias`, host.trim() && `host ${host.trim()}`].filter(Boolean).join(" · ")}{" "}
                      <button
                        className="empty__link"
                        onClick={() => {
                          setSource(null);
                          setWhen("tudo");
                          setHost("");
                        }}
                      >
                        limpar
                      </button>
                    </>
                  )
                }
                actions={
                  <>
                    {when !== "tudo" && (
                      <button className="row-btn" onClick={() => setWhen("tudo")}>
                        Buscar em todas as datas
                      </button>
                    )}
                    {meaning ? (
                      <button className="row-btn" onClick={() => setMeaning(false)}>
                        Buscar por palavra
                      </button>
                    ) : (
                      ready && (
                        <button className="row-btn" onClick={() => setMeaning(true)}>
                          Buscar por significado
                        </button>
                      )
                    )}
                  </>
                }
              >
                {meaning
                  ? "Nem por significado apareceu algo parecido. Tente descrever de outro jeito."
                  : "A busca é por palavra (e começo de palavra). Tente outra palavra ou tire um filtro."}
              </EmptyState>
            )}
            {query.trim() && shown.length > 0 && (
              <p className="search__count">
                {shown.length} resultado{shown.length === 1 ? "" : "s"} {meaning ? "por significado" : "por palavra"}
              </p>
            )}
            {shown.map((h, i) => {
              const s = SOURCES[h.doc.source] ?? { label: h.doc.source, cls: "" };
              return (
                <div
                  key={h.doc.id}
                  role="option"
                  aria-selected={i === selected}
                  className={`search-hit${i === selected ? " is-selected" : ""}`}
                  onMouseDown={() => setSelected(i)}
                  onDoubleClick={() => primary(h, false)}
                >
                  <div className="search-hit__meta">
                    <span className={`search-hit__src ${s.cls}`}>{s.label.toUpperCase()}</span>
                    <span>
                      {h.doc.place} · {formatTime(h.doc.time)}
                    </span>
                    <span className="search-hit__score">
                      <span style={{ width: `${Math.round(h.score * 100)}%` }} />
                    </span>
                    <span className="search-hit__num">{h.score.toFixed(2).replace(".", ",")}</span>
                  </div>
                  <div className="search-hit__title">{h.doc.title}</div>
                  <code className="search-hit__snippet">
                    <Marked text={h.snippet} />
                  </code>
                  {h.path && <code className="search-hit__path">caminho: {h.path}</code>}
                </div>
              );
            })}
          </div>
          <div className="search__detail">
            {current ? <Detail hit={current} words={words} filters={filters} meaning={meaning} query={query.trim()} onCopy={copy} onPrimary={(run) => primary(current, run)} onOpenAt={(t) => onOpenRecording(String(current.doc.meta?.id ?? ""), t)} onSimilar={() => similar(current)} /> : <div className="search__empty" />}
          </div>
        </div>
        <div className="containers__foot search__foot">
          <span className="search__hint">↑↓ escolher · Enter escreve no terminal · Alt+Enter roda · Esc fecha</span>
          <span className="search__spacer" />
          {confirmClear ? (
            <>
              <span className="req__warn">Apagar do índice as respostas HTTP e as linhas de log?</span>
              <button
                className="row-btn row-btn--danger"
                onClick={() => {
                  setConfirmClear(false);
                  void clearSearchIndex()
                    .then(() => run(query))
                    .catch((e) => setError(String(e)));
                }}
              >
                Apagar
              </button>
              <button className="row-btn" onClick={() => setConfirmClear(false)}>
                Não
              </button>
            </>
          ) : confirmOff ? (
            <>
              <span className="req__warn">Desligar e apagar o modelo e os vetores?</span>
              <button
                className="row-btn row-btn--danger"
                onClick={() => {
                  setConfirmOff(false);
                  setMeaning(false);
                  void disableSemantic()
                    .then(() => flash("Busca por significado desligada"))
                    .catch((e) => setError(String(e)));
                }}
              >
                Desligar
              </button>
              <button className="row-btn" onClick={() => setConfirmOff(false)}>
                Não
              </button>
            </>
          ) : (
            <>
              {ready && (
                <button className="row-btn" onClick={() => setConfirmOff(true)}>
                  Desligar significado…
                </button>
              )}
              <button
                className="row-btn"
                disabled={reindexing}
                title="Relê histórico, snippets e gravações e recorta de novo as respostas guardadas"
                onClick={() => {
                  setReindexing(true);
                  void reindexSearch()
                    .then((c) => {
                      const n = c.reduce((a, [, k]) => a + k, 0);
                      flash(`Índice refeito: ${n} ${n === 1 ? "item" : "itens"}`);
                      run(query);
                    })
                    .catch((e) => setError(String(e)))
                    .finally(() => setReindexing(false));
                }}
              >
                {reindexing ? "Reindexando…" : "Reindexar"}
              </button>
              <button
                className="row-btn"
                disabled={total === 0}
                title="Salva o que está indexado num arquivo JSON (senhas e tokens nunca entram)"
                onClick={() =>
                  void pickSavePath("Exportar o índice da busca", "busca-hydra.json")
                    .then((path) => (path ? exportSearch(path).then((n) => flash(`${n} itens exportados`)) : undefined))
                    .catch((e) => setError(String(e)))
                }
              >
                Exportar…
              </button>
              <button className="row-btn" disabled={!counts.http && !counts.logs} onClick={() => setConfirmClear(true)}>
                Apagar respostas e logs…
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Detail({
  hit,
  words,
  filters,
  meaning,
  query,
  onCopy,
  onPrimary,
  onOpenAt,
  onSimilar,
}: {
  hit: SearchHit;
  words: string[];
  filters: string[];
  meaning: boolean;
  query: string;
  onCopy: (t: string) => void;
  onPrimary: (run: boolean) => void;
  /** Abre a gravação neste segundo. */
  onOpenAt: (seconds: number) => void;
  onSimilar: () => void;
}) {
  const s = SOURCES[hit.doc.source] ?? { label: hit.doc.source, cls: "" };
  const leafKeys = hit.paths.map(([p]) => p.split(".").pop()?.replace("[]", "") ?? "").filter(Boolean);
  const lines = (hit.doc.body ?? "").split("\n");
  const fold = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const isMatch = (line: string) => {
    const l = fold(line);
    const key = /^\s*"([^"]+)":/.exec(line)?.[1];
    if (meaning) return key !== undefined && leafKeys.includes(key);
    return (key !== undefined && leafKeys.includes(key) && words.some((w) => l.includes(w))) || (key === undefined && words.some((w) => l.includes(w)));
  };
  const meta = hit.doc.meta ?? {};
  const rec = hit.doc.source === "gravacoes";
  const where = hit.paths
    .map(([p]) =>
      rec && p ? `no comando em ${clock(Number(p))}` : p ? `em ${p}` : hit.doc.source === "historico" ? "no comando" : "no título",
    )
    .join(", ");
  const recMarks = rec ? ((meta.marks as [number, string][] | undefined) ?? []) : [];
  const hitTimes = new Set(hit.paths.map(([p]) => p).filter(Boolean));
  return (
    <div className="search-detail">
      <div className="search-hit__meta">
        <span className={`search-hit__src ${s.cls}`}>{s.label.toUpperCase()}</span>
        <span>
          {hit.doc.place} · {hit.doc.source === "http" ? `${String(meta.method ?? "")} ${String(meta.url ?? "")} · ` : ""}
          {formatTime(hit.doc.time)}
        </span>
      </div>
      <h3>{hit.doc.title}</h3>
      {rec ? (
        <ul className="search-detail__marks">
          {recMarks.slice(0, 200).map(([t, label], i) => (
            <li key={i} className={hitTimes.has(t.toFixed(1)) ? "is-hit" : undefined}>
              <button onClick={() => onOpenAt(t)}>
                <span>{clock(t)}</span>
                <code>{label}</code>
              </button>
            </li>
          ))}
        </ul>
      ) : hit.doc.source === "historico" || hit.doc.source === "snippets" ? (
        <pre className="search-detail__body">{hit.doc.source === "snippets" ? hit.doc.summary : hit.doc.title}</pre>
      ) : hit.doc.body ? (
        <pre className="search-detail__body">
          {lines.slice(0, 400).map((line, i) => (
            <div key={i} className={isMatch(line) ? "is-hit" : undefined}>
              {line || " "}
            </div>
          ))}
          {lines.length > 400 && <div className="search__hint">… mais {lines.length - 400} linhas</div>}
        </pre>
      ) : null}
      <p className="search-detail__why">
        <b>Por que apareceu:</b>{" "}
        {words.length === 0 && filters.length > 0 ? (
          <>{filters.length > 1 ? "os filtros" : "o filtro"} {filters.map((w) => `“${w}”`).join(", ")} {filters.length > 1 ? "batem" : "bate"}.</>
        ) : meaning ? (
          <>o sentido de “{query}” é parecido com o texto {where}.</>
        ) : (
          <>
            {words.length > 1 ? "as palavras" : "a palavra"} {words.map((w) => `“${w}”`).join(", ")} {words.length > 1 ? "aparecem" : "aparece"} {where}.
          </>
        )}
        {words.length > 0 && filters.length > 0 && <> Filtro: {filters.join(", ")}.</>}
        {hit.doc.source === "http" && meta.status !== undefined && <> Status {String(meta.status)}.</>}
      </p>
      {hit.paths.length > 1 && (
        <div className="search-detail__paths">
          <div className="search-detail__paths-title">CAMINHOS QUE BATERAM</div>
          {hit.paths.map(([p, score]) => (
            <div key={p} className="search-detail__path">
              <code>{p ? (rec ? `comando em ${clock(Number(p))}` : p) : "título"}</code>
              <span className="search-hit__score">
                <span style={{ width: `${Math.round(score * 100)}%` }} />
              </span>
              <span className="search-hit__num">{score.toFixed(2).replace(".", ",")}</span>
            </div>
          ))}
        </div>
      )}
      <div className="search-detail__actions">
        {hit.doc.source === "historico" ? (
          <>
            <button className="req__send" onClick={() => onPrimary(true)}>
              Rodar de novo
            </button>
            <button className="row-btn" onClick={() => onPrimary(false)}>
              Escrever no terminal
            </button>
            <button className="row-btn" onClick={() => onCopy(hit.doc.title)}>
              Copiar
            </button>
          </>
        ) : rec ? (
          <button className="req__send" onClick={() => onPrimary(false)}>
            Abrir no ponto exato
          </button>
        ) : hit.doc.source === "logs" ? (
          <button className="req__send" onClick={() => onCopy(hit.doc.title)}>
            Copiar linha
          </button>
        ) : hit.doc.source === "snippets" ? (
          <>
            <button className="req__send" onClick={() => onPrimary(false)}>
              Abrir em Snippets
            </button>
            <button className="row-btn" onClick={() => onCopy(hit.doc.summary)}>
              Copiar comando
            </button>
          </>
        ) : (
          <>
            <button className="req__send" onClick={() => onPrimary(false)}>
              {hit.doc.meta?.key ? "Abrir a requisição" : "Abrir Requisições"}
            </button>
            <button className="row-btn" onClick={() => onCopy(hit.doc.body ?? "")}>
              Copiar corpo
            </button>
          </>
        )}
        <button className="row-btn" title="Busca por significado com o texto deste resultado" onClick={onSimilar}>
          Buscar parecidos
        </button>
      </div>
    </div>
  );
}

function mb(bytes: number) {
  return `${Math.round(bytes / 1_000_000).toLocaleString("pt-BR")} MB`;
}

/** Convite para ligar a busca por significado, e o progresso do download. */
function SemanticOffer({ sem, onClose }: { sem: SemanticStatus; onClose: () => void }) {
  const d = sem.download;
  return (
    <div className="search-offer">
      <h3>Busca por significado</h3>
      <p>
        Acha “timeout no pagamento” mesmo quando o texto diz “gateway não respondeu”. Usa um modelo pequeno (multilingual-e5-small) que roda
        aqui mesmo, só na CPU. Nada sai deste computador.
      </p>
      <ul>
        <li>Download único de {mb(sem.size)}, do Hugging Face, conferido arquivo por arquivo.</li>
        <li>Fica em <code>{sem.folder}</code>. Desligar apaga a pasta.</li>
        <li>Usa uns 200 a 300 MB de memória só enquanto calcula, e sai da memória depois de 5 minutos parado.</li>
      </ul>
      {sem.error && <p className="req__error">{sem.error}</p>}
      {d ? (
        <div className="search-offer__progress">
          <div className="search-offer__bar">
            <span style={{ width: `${d.total ? Math.round((d.done / d.total) * 100) : 0}%` }} />
          </div>
          <span>
            Baixando {mb(d.done)} de {mb(d.total)}
          </span>
          <button className="row-btn" onClick={() => void cancelSemantic()}>
            Cancelar
          </button>
        </div>
      ) : (
        <div className="search-offer__actions">
          <button className="row-btn row-btn--primary" onClick={() => void enableSemantic()}>
            Baixar e ligar ({mb(sem.size)})
          </button>
          <button className="row-btn" onClick={onClose}>
            Agora não
          </button>
        </div>
      )}
    </div>
  );
}
