// SPDX-License-Identifier: GPL-3.0-or-later
// Histórico das Requisições: tudo o que foi enviado, filtros, reenviar e comparar duas respostas.
import { useEffect, useMemo, useState } from "react";
import { EmptyState } from "./EmptyState";
import { clearHistory, listHistory, type HistoryEntry, type HttpResponse } from "../core/requests";
import { changedFields, diffLines, withoutVolatile } from "../http/diff";
import { formatSize } from "../http/response";
import { ResponseView, type ResponseResult, type ResTab } from "./ResponseView";
import "./RequestHistory.css";

interface Props {
  collections: string[];
  /** Muda a cada envio terminado: recarrega a lista. */
  sentCount: number;
  results: Record<string, ResponseResult>;
  onResend: (entry: HistoryEntry) => void;
  onOpen: (entry: HistoryEntry) => void;
  onCopy: (text: string) => void;
  onNotice: (text: string) => void;
  /** Volta para as requisições (estado vazio). */
  onBack?: () => void;
}

type Only = "todas" | "erros" | "producao";

const isError = (e: HistoryEntry) => e.error !== null || (e.status ?? 0) >= 400;

function dayLabel(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86_400_000);
  if (days === 0) return "HOJE";
  if (days === 1) return "ONTEM";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }).toUpperCase();
}

const clock = (at: number) => new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Caminho do endereço, sem esquema e servidor, para caber na lista. */
function shortUrl(url: string): string {
  return url.replace(/^\w+:\/\/[^/]+/, "") || url;
}

function asResponse(e: HistoryEntry): HttpResponse {
  return {
    status: e.status ?? 0,
    statusText: e.statusText,
    headers: e.headers,
    body: e.body,
    size: e.size,
    truncated: e.bodyCut,
    timeMs: e.timeMs,
    url: e.finalUrl,
    timing: { dnsMs: null, connectMs: null, waitMs: e.timeMs, downloadMs: 0 },
    version: "",
    image: null,
  };
}

export function RequestHistory(props: Props) {
  const [list, setList] = useState<HistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<Only>("todas");
  const [collection, setCollection] = useState("");
  const [marked, setMarked] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useState<ResTab>("corpo");
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    listHistory()
      .then((l) => {
        setList(l);
        setError(null);
      })
      .catch((e) => setError(String(e)));
  }, [props.sentCount]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter(
      (e) =>
        (!collection || e.collection === collection) &&
        (only !== "erros" || isError(e)) &&
        (only !== "producao" || e.production) &&
        (!q ||
          e.finalUrl.toLowerCase().includes(q) ||
          e.name.toLowerCase().includes(q) ||
          String(e.status ?? "").includes(q) ||
          (e.error ?? "").toLowerCase().includes(q) ||
          e.body.toLowerCase().includes(q)),
    );
  }, [list, query, only, collection]);

  const groups = useMemo(() => {
    const out: [string, HistoryEntry[]][] = [];
    for (const e of shown) {
      const label = dayLabel(e.at);
      const last = out[out.length - 1];
      if (last && last[0] === label) last[1].push(e);
      else out.push([label, [e]]);
    }
    return out;
  }, [shown]);

  const toggle = (id: string) =>
    setMarked((m) => (m.includes(id) ? m.filter((x) => x !== id) : m.length >= 2 ? [m[1], id] : [...m, id]));

  const a = list.find((e) => e.id === marked[0]);
  const b = list.find((e) => e.id === marked[1]);
  const current = list.find((e) => e.id === open);
  const sending = Object.entries(props.results).some(([k, r]) => k.startsWith("hist:") && r.sending);
  const collectionsInList = [...new Set(list.map((e) => e.collection))].filter(Boolean);

  return (
    <div className="rh">
      <section className="rh__list">
        <div className="rh__filters">
          <input
            className="containers__search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar por URL, status ou texto da resposta…"
            spellCheck={false}
            aria-label="Filtrar o histórico"
          />
          {(
            [
              ["todas", "Todas"],
              ["erros", "Só erros"],
              ["producao", "Só produção"],
            ] as [Only, string][]
          ).map(([k, label]) => (
            <button key={k} className={`hchip${only === k ? " is-on" : ""}`} onClick={() => setOnly(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="rh__sub">
          <span>
            Marque duas para comparar · {marked.length} de 2 marcadas
            {sending && " · reenviando…"}
          </span>
          <span className="req__spacer" />
          {collectionsInList.length > 1 && (
            <select value={collection} onChange={(e) => setCollection(e.target.value)} aria-label="Coleção">
              <option value="">Todas as coleções</option>
              {collectionsInList.map((c) => (
                <option key={c} value={c}>
                  {c}
                  {props.collections.includes(c) ? "" : " (apagada)"}
                </option>
              ))}
            </select>
          )}
          {list.length > 0 && (
            <button className="row-btn row-btn--quiet-danger" onClick={() => setConfirmClear(true)}>
              Limpar…
            </button>
          )}
        </div>
        {error && <p className="req__error">{error}</p>}
        <div className="rh__rows">
          {!list.length && !error && (
            <EmptyState
              icon="history"
              title="Nada enviado ainda"
              actions={
                props.onBack && (
                  <button className="row-btn" onClick={props.onBack}>
                    Ir para Requisições
                  </button>
                )
              }
            >
              Cada requisição que você enviar aparece aqui com status e tempo, para reenviar ou comparar duas respostas.
            </EmptyState>
          )}
          {list.length > 0 && !shown.length && <p className="req__hint rh__none">Nada com esse filtro.</p>}
          {groups.map(([label, entries]) => (
            <div key={label}>
              <h4 className="rh__day">{label}</h4>
              {entries.map((e) => {
                const letter = marked[0] === e.id ? "A" : marked[1] === e.id ? "B" : null;
                const status = e.error ? "erro" : String(e.status);
                const cls = e.error || (e.status ?? 0) >= 400 ? "s-err" : (e.status ?? 0) >= 300 ? "s-redir" : "s-ok";
                return (
                  <div
                    key={e.id}
                    className={`rh__row${letter ? " is-marked" : ""}${open === e.id ? " is-open" : ""}`}
                    onClick={() => setOpen(e.id)}
                  >
                    <button
                      className={`rh__mark${letter ? " is-on" : ""}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        toggle(e.id);
                      }}
                      aria-label={letter ? `Desmarcar (${letter})` : "Marcar para comparar"}
                      aria-pressed={!!letter}
                    >
                      {letter ?? ""}
                    </button>
                    <span className="rh__time">{clock(e.at)}</span>
                    <span className={`rh__method m-${e.method}`}>{e.method}</span>
                    <span className="rh__url" title={e.finalUrl}>
                      {shortUrl(e.finalUrl)}
                    </span>
                    <span className="rh__env">
                      {e.environment && <i className={e.production ? "is-prod" : ""} />}
                      {e.environment ?? "—"}
                    </span>
                    <span className={`rh__status ${cls}`} title={e.error ?? e.statusText}>
                      {status}
                    </span>
                    <span className="rh__ms">{e.error ? "" : formatMs(e.timeMs)}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </section>

      <section className="rh__detail">
        {a && b ? (
          <Compare a={a} b={b} onResend={props.onResend} />
        ) : current ? (
          <>
            <div className="rh__detail-head">
              <span className="rh__detail-title">
                {current.method} {shortUrl(current.finalUrl)}
                {current.environment && ` em ${current.environment}`}, {clock(current.at)}
              </span>
              <span className="req__spacer" />
              <button className="row-btn" onClick={() => props.onResend(current)}>
                Reenviar
              </button>
              <button className="row-btn" onClick={() => props.onOpen(current)}>
                Abrir requisição
              </button>
            </div>
            {current.bodyCut && (
              <p className="req__warn req-res__note">O histórico guarda só o começo do corpo (64 KB).</p>
            )}
            <ResponseView
              result={current.error ? { error: current.error } : { response: asResponse(current) }}
              tab={tab}
              noTiming
              onTab={setTab}
              onCopy={props.onCopy}
              onNotice={props.onNotice}
            />
          </>
        ) : (
          <div className="req__empty">
            <p>Escolha um envio para ver a resposta.</p>
            <p className="req__hint">Marque dois (A e B) para comparar, por exemplo staging × produção.</p>
          </div>
        )}
      </section>

      {confirmClear && (
        <div className="req__overlay" onMouseDown={() => setConfirmClear(false)}>
          <div className="req__confirm" onMouseDown={(e) => e.stopPropagation()}>
            <h3>Limpar o histórico?</h3>
            <p>
              {collection
                ? `Apaga os envios guardados de ${collection}.`
                : "Apaga todos os envios guardados, de todas as coleções."}{" "}
              As coleções não mudam.
            </p>
            <div className="req__confirm-actions">
              <button className="row-btn" onClick={() => setConfirmClear(false)}>
                Cancelar
              </button>
              <button
                className="row-btn row-btn--danger"
                onClick={() => {
                  setConfirmClear(false);
                  clearHistory(collection || null)
                    .then(() => {
                      setMarked([]);
                      setOpen(null);
                      return listHistory();
                    })
                    .then(setList)
                    .catch((e) => setError(String(e)));
                }}
              >
                Limpar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace(".", ",")} s` : `${ms} ms`;
}

function pretty(body: string): { text: string; json: unknown; ok: boolean } {
  try {
    const json = JSON.parse(body);
    return { text: JSON.stringify(json, null, 2), json, ok: true };
  } catch {
    return { text: body, json: undefined, ok: false };
  }
}

function Compare({ a, b, onResend }: { a: HistoryEntry; b: HistoryEntry; onResend: (e: HistoryEntry) => void }) {
  const [ignore, setIgnore] = useState(false);
  const pa = useMemo(() => pretty(a.body), [a]);
  const pb = useMemo(() => pretty(b.body), [b]);
  const both = pa.ok && pb.ok;
  const left = both && ignore ? JSON.stringify(withoutVolatile(pa.json), null, 2) : pa.text;
  const right = both && ignore ? JSON.stringify(withoutVolatile(pb.json), null, 2) : pb.text;
  const rows = useMemo(() => diffLines(left, right), [left, right]);
  const changed = rows.filter((r) => r.kind !== "same").length;
  const fields = both
    ? changedFields(ignore ? withoutVolatile(pa.json) : pa.json, ignore ? withoutVolatile(pb.json) : pb.json)
    : [];
  const sameRequest = a.method === b.method && shortUrl(a.finalUrl) === shortUrl(b.finalUrl);
  const where =
    sameRequest && a.environment !== b.environment
      ? `mesma requisição em ${a.environment ?? "sem ambiente"} e ${b.environment ?? "sem ambiente"}`
      : sameRequest
        ? "mesma requisição em momentos diferentes"
        : "requisições diferentes";
  const label = (e: HistoryEntry) =>
    `${e.method} ${shortUrl(e.finalUrl)}${e.environment ? ` em ${e.environment}` : ""}, ${clock(e.at)}`;

  const delta = (x: number, y: number, unit: string) => {
    const d = y - x;
    return d === 0 ? "igual" : `${d > 0 ? "+" : ""}${d} ${unit}`;
  };

  return (
    <div className="rh-cmp">
      <div className="rh-cmp__head">
        <span className="req-res__label">COMPARAR RESPOSTAS</span>
        <span className="rh-cmp__where">{where}</span>
        <span className="req__spacer" />
        <span className="rh-cmp__count">
          {changed === 0 ? "iguais" : `${changed} ${changed === 1 ? "linha diferente" : "linhas diferentes"}`}
        </span>
      </div>
      <div className="rh-cmp__labels">
        <span>
          <b>A</b> {label(a)}
        </span>
        <span>
          <b>B</b> {label(b)}
        </span>
      </div>
      <div className="rh-cmp__diff">
        {rows.map((r, i) => (
          <div key={i} className={`rh-cmp__line is-${r.kind}`}>
            <code className="rh-cmp__a">
              <span className="rh-cmp__sign">{r.kind === "removed" || r.kind === "changed" ? "-" : " "}</span>
              {r.a ?? ""}
            </code>
            <code className="rh-cmp__b">
              <span className="rh-cmp__sign">{r.kind === "added" || r.kind === "changed" ? "+" : " "}</span>
              {r.b ?? ""}
            </code>
          </div>
        ))}
      </div>
      <div className="rh-cmp__actions">
        <button className="row-btn" onClick={() => onResend(a)}>
          Reenviar A
        </button>
        <button className="row-btn" onClick={() => onResend(b)}>
          Reenviar B
        </button>
        {both && (
          <button
            className={`row-btn${ignore ? " is-on" : ""}`}
            onClick={() => setIgnore((v) => !v)}
            aria-pressed={ignore}
          >
            Ignorar campos que sempre mudam (data, id)
          </button>
        )}
      </div>
      <div className="rh-cmp__summary">
        <h4>RESUMO DAS DIFERENÇAS</h4>
        <table>
          <thead>
            <tr>
              <th />
              <th>A</th>
              <th>B</th>
              <th>Diferença</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Status</td>
              <td>{a.error ? "erro" : a.status}</td>
              <td>{b.error ? "erro" : b.status}</td>
              <td>{a.status === b.status && !a.error && !b.error ? "igual" : "diferente"}</td>
            </tr>
            <tr>
              <td>Tempo</td>
              <td>{a.timeMs} ms</td>
              <td>{b.timeMs} ms</td>
              <td>{delta(a.timeMs, b.timeMs, "ms")}</td>
            </tr>
            <tr>
              <td>Tamanho</td>
              <td>{formatSize(a.size)}</td>
              <td>{formatSize(b.size)}</td>
              <td>{delta(a.size, b.size, "B")}</td>
            </tr>
            <tr>
              <td>Ambiente</td>
              <td>{a.environment ?? "—"}</td>
              <td>{b.environment ?? "—"}</td>
              <td>{a.environment === b.environment ? "igual" : "diferente"}</td>
            </tr>
            {both && (
              <tr>
                <td>Campos</td>
                <td colSpan={2} className="rh-cmp__fields">
                  {fields.length ? fields.slice(0, 12).join(", ") + (fields.length > 12 ? "…" : "") : "nenhum"}
                </td>
                <td className={fields.length ? "is-warn" : ""}>
                  {fields.length === 0 ? "igual" : `${fields.length} ${fields.length === 1 ? "mudou" : "mudaram"}`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
