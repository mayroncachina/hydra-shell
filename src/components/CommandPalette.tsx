// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "react";
import { ShellIcon } from "./ShellIcon";
import "./Connections.css";
import "./CommandPalette.css";

export interface PaletteItem {
  id: string;
  /** Título do grupo na lista ("Painéis", "Docker"…). */
  group: string;
  label: string;
  /** À direita: atalho ou detalhe. */
  hint?: string;
  /** O hint é um atalho (aparece como tecla). */
  hintIsKey?: boolean;
  icon?: string;
  run: () => void;
}

interface Props {
  /** Ações, mostradas com ">" no começo. */
  commands: PaletteItem[];
  /** Sem ">": abas abertas, conexões salvas e perfis. */
  places: PaletteItem[];
  initial: string;
  shortcut: string;
  onClose: () => void;
}

const LIMIT = 60;

/** Paleta de comandos: ">" busca ações; sem ">", abas e conexões. */
export function CommandPalette({ commands, places, initial, shortcut, onClose }: Props) {
  const [text, setText] = useState(initial);
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const isCommand = text.startsWith(">");
  const query = (isCommand ? text.slice(1) : text).trim().toLowerCase();
  const words = useMemo(() => query.split(/\s+/).filter(Boolean), [query]);

  const matches = useMemo(() => {
    const source = isCommand ? commands : places;
    const list = words.length
      ? source.filter((item) => {
          const haystack = `${item.group} ${item.label} ${item.hint ?? ""}`.toLowerCase();
          return words.every((w) => haystack.includes(w));
        })
      : source;
    return list.slice(0, LIMIT);
  }, [isCommand, commands, places, words]);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setSelected(0), [text]);
  useEffect(() => {
    listRef.current?.querySelector(".palette__item.is-selected")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(matches[selected]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const count = matches.length;
      if (count) setSelected((s) => (s + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
    }
  };

  let lastGroup = "";
  return (
    <div className="dialog-backdrop dialog-backdrop--top" onMouseDown={onClose}>
      <div
        className="quick palette"
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="palette__input">
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={isCommand ? "Digite uma ação" : "Buscar abas, conexões e perfis (> para ações)"}
            spellCheck={false}
            aria-label="Buscar"
          />
          <span className="palette__count">
            {matches.length} {matches.length === 1 ? "resultado" : "resultados"}
          </span>
        </div>
        <div className="palette__list" ref={listRef} role="listbox">
          {matches.length === 0 && <p className="palette__empty">Nada encontrado.</p>}
          {matches.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={item.id}>
                {header && <div className="palette__group">{header}</div>}
                <div
                  role="option"
                  aria-selected={i === selected}
                  className={`palette__item${i === selected ? " is-selected" : ""}`}
                  onMouseMove={() => setSelected(i)}
                  onClick={() => run(item)}
                >
                  <span className="palette__icon">{item.icon && <ShellIcon icon={item.icon} />}</span>
                  <span className="palette__label">{highlight(item.label, words[0])}</span>
                  {item.hint && (item.hintIsKey ? <kbd>{item.hint}</kbd> : <span className="palette__hint">{item.hint}</span>)}
                </div>
              </div>
            );
          })}
        </div>
        <div className="quick__foot">
          <span className="quick__keys">
            <kbd>↑↓</kbd> navegar <kbd>Enter</kbd> executar{" "}
            {isCommand ? (
              <>
                sem <kbd>&gt;</kbd> busca abas e conexões
              </>
            ) : (
              <>
                <kbd>&gt;</kbd> ações
              </>
            )}
          </span>
          <span className="quick__keys">
            {shortcut && <kbd>{shortcut}</kbd>} <kbd>Esc</kbd> fechar
          </span>
        </div>
      </div>
    </div>
  );
}

function highlight(label: string, word: string | undefined) {
  if (!word) return label;
  const at = label.toLowerCase().indexOf(word);
  if (at < 0) return label;
  return (
    <>
      {label.slice(0, at)}
      <mark>{label.slice(at, at + word.length)}</mark>
      {label.slice(at + word.length)}
    </>
  );
}
