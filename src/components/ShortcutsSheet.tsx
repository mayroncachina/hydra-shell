// SPDX-License-Identifier: GPL-3.0-or-later
// Lista rápida de atalhos (Ctrl+K), como em docs/telas/AtalhosRapidos.webp.
// O mesmo atalho de novo fecha a lista e manda a tecla para o shell (Ctrl+K apaga até o fim da linha).
import { useEffect, useMemo, useRef, useState } from "react";
import { compile, findAction, isMac } from "../shortcuts";
import { ACTIONS, GROUPS, display, shellConflict } from "../shortcutCatalog";
import "./ShortcutsSheet.css";

interface Props {
  shortcuts: Record<string, string[]>;
  onClose: () => void;
  /** Apertou o atalho da lista de novo: fecha e manda a tecla para o shell. */
  onPassThrough: () => void;
  onCustomize: () => void;
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export function ShortcutsSheet({ shortcuts, onClose, onPassThrough, onCustomize }: Props) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const own = useMemo(() => compile({ lista: shortcuts["app.atalhos"] ?? [] }), [shortcuts]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (findAction(own, e)) {
        e.preventDefault();
        e.stopPropagation();
        onPassThrough();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [own, onClose, onPassThrough]);

  const q = norm(query.trim());
  const rows = ACTIONS.map((a) => ({ ...a, keys: (shortcuts[a.id] ?? []).filter(Boolean) }))
    .filter((a) => a.keys.length > 0)
    .filter((a) => !q || norm(`${a.label} ${a.group} ${a.id} ${a.keys.map((k) => display(k)).join(" ")}`).includes(q));
  const conflicts = ACTIONS.filter((a) => !a.context && (shortcuts[a.id] ?? []).some(shellConflict)).map((a) =>
    (shortcuts[a.id] ?? []).find(shellConflict)!,
  );

  return (
    <div className="dialog-backdrop sheet-backdrop" onMouseDown={onClose}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Atalhos de teclado"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <label className="sheet__search">
          <span aria-hidden>⌕</span>
          <input
            ref={inputRef}
            value={query}
            spellCheck={false}
            aria-label="Buscar atalhos"
            placeholder="Buscar atalho ou ação… (ex.: dividir, ssh, fonte)"
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>Esc</kbd>
        </label>
        <div className="sheet__body">
          {rows.length === 0 && <p className="sheet__empty">Nenhum atalho com “{query}”.</p>}
          {GROUPS.map((group) => {
            const items = rows.filter((r) => r.group === group);
            if (items.length === 0) return null;
            return (
              <section key={group} className="sheet__group">
                <h3>{group}</h3>
                {items.map((a) => (
                  <div key={a.id} className="sheet__row">
                    <span>{a.label}</span>
                    <span className="sheet__keys">
                      {a.context && <small>{a.context}</small>}
                      {!a.context && a.keys.some(shellConflict) && (
                        <small className="sheet__conflict" title="Essa tecla também é do shell">
                          conflito
                        </small>
                      )}
                      {a.keys.map((k) => (
                        <kbd key={k}>{display(k)}</kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
        <footer className="sheet__footer">
          {!isMac && <span>macOS: Ctrl+Shift = ⌘</span>}
          {conflicts.length > 0 && (
            <span className="sheet__warn">
              {conflicts.join(" e ")} também {conflicts.length > 1 ? "são" : "é"} do shell: aperte 2× para enviar ao
              shell
            </span>
          )}
          <button className="link-btn sheet__customize" onClick={onCustomize}>
            Personalizar atalhos…
          </button>
        </footer>
      </div>
    </div>
  );
}
