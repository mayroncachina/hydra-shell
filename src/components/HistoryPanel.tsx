// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "react";
import type { HistoryEntry } from "../core";
import { ShellIcon } from "./ShellIcon";
import "./Containers.css";
import "./HistoryPanel.css";

type When = "7" | "30" | "sempre";

interface Props {
  entries: HistoryEntry[];
  shortcut: string;
  /** Escreve o comando no painel com foco; `run` aperta Enter também. */
  onUse: (command: string, run: boolean) => void;
  onFavorite: (entry: HistoryEntry) => void;
  onRemove: (entry: HistoryEntry) => void;
  onClear: (keepFavorites: boolean) => void;
  onClose: () => void;
}

const DAY = 24 * 60 * 60 * 1000;
const SHOWN = 300;

/** Histórico de comandos de todas as abas, com busca e filtros. */
export function HistoryPanel({ entries, shortcut, onUse, onFavorite, onRemove, onClear, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<string | null>(null);
  const [when, setWhen] = useState<When>("30");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [selected, setSelected] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const places = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of entries) if (!seen.has(e.place)) seen.set(e.place, e.icon);
    return [...seen];
  }, [entries]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = useMemo(() => {
    const since = when === "sempre" ? 0 : Date.now() - Number(when) * DAY;
    const list = entries.filter(
      (e) =>
        e.time >= since &&
        (!place || e.place === place) &&
        (!onlyFavorites || e.favorite) &&
        words.every((w) => e.command.toLowerCase().includes(w)),
    );
    return list.reverse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, place, when, onlyFavorites, query]);
  const shown = matches.slice(0, SHOWN);

  useEffect(() => setSelected(0), [query, place, when, onlyFavorites]);
  useEffect(() => {
    listRef.current?.querySelector(".history-row.is-selected")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const copy = (e: HistoryEntry) => {
    void navigator.clipboard.writeText(e.command).then(() => {
      setCopied(e.id);
      window.setTimeout(() => setCopied((c) => (c === e.id ? null : c)), 1200);
    });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const current = shown[selected];
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (confirmClear) setConfirmClear(false);
      else onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const count = shown.length;
      if (count) setSelected((s) => (s + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
    } else if (e.key === "Enter" && current) {
      e.preventDefault();
      // Enter só escreve; Alt+Enter roda.
      onUse(current.command, e.altKey);
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div
        className="dialog containers history"
        role="dialog"
        aria-modal="true"
        aria-label="Histórico de comandos"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="containers__head">
          <div>
            <h2>Histórico de comandos</h2>
            <p className="history__note">Tudo que foi rodado nas abas, locais e remotas. Fica só neste computador, cifrado; senhas e tokens viram ••••.</p>
          </div>
          {confirmClear ? (
            <span className="history__confirm">
              Apagar o histórico?
              <button className="row-btn row-btn--danger" onClick={() => { onClear(true); setConfirmClear(false); }}>
                Apagar (manter favoritos)
              </button>
              <button className="row-btn" onClick={() => { onClear(false); setConfirmClear(false); }}>
                Apagar tudo
              </button>
              <button className="row-btn" onClick={() => setConfirmClear(false)}>
                Cancelar
              </button>
            </span>
          ) : (
            <button className="row-btn" disabled={entries.length === 0} onClick={() => setConfirmClear(true)}>
              Limpar…
            </button>
          )}
        </div>
        <div className="containers__bar history__bar">
          <input
            className="containers__search"
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar comando"
            spellCheck={false}
            aria-label="Buscar comando"
          />
          <span className="history__count">
            {matches.length} de {entries.length} comandos
          </span>
          {shortcut && <kbd>{shortcut}</kbd>}
        </div>
        <div className="history__filters">
          <span>Onde</span>
          <button className={`hchip${place === null ? " is-on" : ""}`} onClick={() => setPlace(null)}>
            Todos
          </button>
          {places.slice(0, 8).map(([name, icon]) => (
            <button key={name} className={`hchip${place === name ? " is-on" : ""}`} onClick={() => setPlace(name)}>
              <ShellIcon icon={icon} /> {name}
            </button>
          ))}
          <span>Quando</span>
          {(["7", "30", "sempre"] as When[]).map((w) => (
            <button key={w} className={`hchip${when === w ? " is-on" : ""}`} onClick={() => setWhen(w)}>
              {w === "sempre" ? "Sempre" : `${w} dias`}
            </button>
          ))}
          <button className={`hchip${onlyFavorites ? " is-on" : ""}`} onClick={() => setOnlyFavorites((v) => !v)}>
            ★ Favoritos
          </button>
        </div>
        <div className="history__list" ref={listRef} role="listbox">
          {shown.length === 0 && (
            <p className="containers__empty">
              {entries.length === 0
                ? "Ainda não há comandos. Eles aparecem aqui conforme você usa os terminais."
                : "Nenhum comando com esse filtro."}
            </p>
          )}
          {shown.map((e, i) => (
            <div
              key={e.id}
              role="option"
              aria-selected={i === selected}
              className={`history-row${i === selected ? " is-selected" : ""}`}
              onMouseMove={() => setSelected(i)}
              onDoubleClick={() => onUse(e.command, false)}
            >
              <code className="history-row__command" title={e.command}>
                {highlight(e.command, words[0])}
              </code>
              <span className="history-row__place">
                <ShellIcon icon={e.icon} /> {e.place}
              </span>
              <span className="history-row__time">{formatTime(e.time)}</span>
              <span className="history-row__actions">
                <button className="row-btn" onClick={() => onUse(e.command, true)} title="Roda no painel com foco">
                  Rodar de novo
                </button>
                <button className="row-btn" onClick={() => copy(e)}>
                  {copied === e.id ? "Copiado" : "Copiar"}
                </button>
                <button
                  className={`row-btn history-row__star${e.favorite ? " is-on" : ""}`}
                  aria-label={e.favorite ? "Tirar dos favoritos" : "Favoritar"}
                  onClick={() => onFavorite(e)}
                >
                  {e.favorite ? "★" : "☆"}
                </button>
                <button className="row-btn row-btn--quiet-danger" aria-label="Apagar do histórico" onClick={() => onRemove(e)}>
                  ✕
                </button>
              </span>
            </div>
          ))}
        </div>
        <div className="quick__foot">
          <span className="quick__keys">
            <kbd>↑↓</kbd> escolher <kbd>Enter</kbd> escrever no terminal <kbd>Alt+Enter</kbd> rodar <kbd>Esc</kbd> fechar
          </span>
        </div>
      </div>
    </div>
  );
}

function highlight(text: string, word: string | undefined) {
  if (!word) return text;
  const at = text.toLowerCase().indexOf(word);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + word.length)}</mark>
      {text.slice(at + word.length)}
    </>
  );
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const yesterday = new Date(today.getTime() - DAY);
  if (d.toDateString() === today.toDateString()) return `hoje ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `ontem ${time}`;
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${time}`;
}
