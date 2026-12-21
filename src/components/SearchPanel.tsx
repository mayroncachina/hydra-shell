// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "react";
import { clearSearchIndex, search, type SearchHit } from "../core";
import "./Containers.css";
import "./SearchPanel.css";

interface Props {
  shortcut: string;
  /** Escreve o comando no painel com foco; `run` aperta Enter também. */
  onUseCommand: (command: string, run: boolean) => void;
  onOpenRequests: () => void;
  onClose: () => void;
}

type When = "tudo" | "7" | "30";

const SOURCES: Record<string, { label: string; cls: string }> = {
  historico: { label: "Histórico", cls: "src-hist" },
  http: { label: "Respostas HTTP", cls: "src-http" },
};

const DAY = 24 * 60 * 60 * 1000;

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

function formatTime(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `hoje ${time}`;
  const yesterday = new Date(today.getTime() - DAY);
  if (d.toDateString() === yesterday.toDateString()) return `ontem ${time}`;
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${time}`;
}

/** Busca no histórico de comandos e nas respostas HTTP. */
export function SearchPanel({ shortcut, onUseCommand, onOpenRequests, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [when, setWhen] = useState<When>("tudo");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => inputRef.current?.focus(), []);

  const run = (q: string) => {
    const id = ++seq.current;
    setBusy(true);
    search(q, { since: when === "tudo" ? undefined : Date.now() - Number(when) * DAY }, 200)
      .then((r) => {
        if (id !== seq.current) return;
        setHits(r.hits);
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
  }, [query, when]);

  const shown = useMemo(() => (source ? hits.filter((h) => h.doc.source === source) : hits), [hits, source]);
  const perSource = useMemo(() => {
    const m: Record<string, number> = {};
    for (const h of hits) m[h.doc.source] = (m[h.doc.source] ?? 0) + 1;
    return m;
  }, [hits]);
  useEffect(() => setSelected(0), [query, source, when]);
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
    else if (hit.doc.source === "http") onOpenRequests();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (confirmClear) setConfirmClear(false);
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

  const words = query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div className="dialog search" role="dialog" aria-modal="true" aria-label="Busca inteligente" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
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
            <button role="radio" aria-checked="false" disabled title="Precisa do modelo local (~118 MB). Vem numa próxima etapa.">
              Por significado
            </button>
            <button role="radio" aria-checked="true" className="is-on">
              Por palavra
            </button>
          </div>
          {shortcut && <kbd>{shortcut}</kbd>}
        </div>
        <div className="search__filters">
          <button className={`hchip${source === null ? " is-on" : ""}`} onClick={() => setSource(null)}>
            Tudo {query ? hits.length : ""}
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
          <span className="search__spacer" />
          <span className="search__status">
            {notice ?? `${total.toLocaleString("pt-BR")} itens indexados, só neste computador`}
          </span>
        </div>
        <div className="search__body">
          <div className="search__list" ref={listRef} role="listbox">
            {error && <p className="req__error">{error}</p>}
            {!query.trim() && (
              <div className="search__empty">
                <p>Digite o que procura: um comando, um erro, um campo de uma resposta.</p>
                <p className="search__hint">Busca no histórico de comandos de todas as abas e nas respostas das Requisições. Senhas e tokens nunca entram no índice.</p>
              </div>
            )}
            {query.trim() && !busy && shown.length === 0 && !error && (
              <div className="search__empty">
                <p>Nada encontrado para “{query.trim()}”.</p>
                <p className="search__hint">A busca é por palavra (e começo de palavra). Tente outra palavra ou tire um filtro.</p>
              </div>
            )}
            {query.trim() && shown.length > 0 && (
              <p className="search__count">
                {shown.length} resultado{shown.length === 1 ? "" : "s"} por palavra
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
            {current ? <Detail hit={current} words={words} onCopy={copy} onPrimary={(run) => primary(current, run)} /> : <div className="search__empty" />}
          </div>
        </div>
        <div className="containers__foot search__foot">
          <span className="search__hint">↑↓ escolher · Enter escreve no terminal · Alt+Enter roda · Esc fecha</span>
          <span className="search__spacer" />
          {confirmClear ? (
            <>
              <span className="req__warn">Apagar as respostas HTTP do índice?</span>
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
          ) : (
            <button className="row-btn" disabled={!counts.http} onClick={() => setConfirmClear(true)}>
              Apagar respostas indexadas…
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Detail({ hit, words, onCopy, onPrimary }: { hit: SearchHit; words: string[]; onCopy: (t: string) => void; onPrimary: (run: boolean) => void }) {
  const s = SOURCES[hit.doc.source] ?? { label: hit.doc.source, cls: "" };
  const leafKeys = hit.paths.map(([p]) => p.split(".").pop()?.replace("[]", "") ?? "").filter(Boolean);
  const lines = (hit.doc.body ?? "").split("\n");
  const fold = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const isMatch = (line: string) => {
    const l = fold(line);
    const key = /^\s*"([^"]+)":/.exec(line)?.[1];
    return (key !== undefined && leafKeys.includes(key) && words.some((w) => l.includes(w))) || (key === undefined && words.some((w) => l.includes(w)));
  };
  const meta = hit.doc.meta ?? {};
  const where = hit.paths.map(([p]) => (p ? `em ${p}` : hit.doc.source === "historico" ? "no comando" : "no título")).join(", ");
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
      {hit.doc.source === "historico" ? (
        <pre className="search-detail__body">{hit.doc.title}</pre>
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
        <b>Por que apareceu:</b> {words.length > 1 ? "as palavras" : "a palavra"} {words.map((w) => `“${w}”`).join(", ")} {words.length > 1 ? "aparecem" : "aparece"} {where}.
        {hit.doc.source === "http" && meta.status !== undefined && <> Status {String(meta.status)}.</>}
      </p>
      {hit.paths.length > 1 && (
        <div className="search-detail__paths">
          <div className="search-detail__paths-title">CAMINHOS QUE BATERAM</div>
          {hit.paths.map(([p, score]) => (
            <div key={p} className="search-detail__path">
              <code>{p || "título"}</code>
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
        ) : (
          <>
            <button className="req__send" onClick={() => onPrimary(false)}>
              Abrir Requisições
            </button>
            <button className="row-btn" onClick={() => onCopy(hit.doc.body ?? "")}>
              Copiar corpo
            </button>
          </>
        )}
      </div>
    </div>
  );
}
