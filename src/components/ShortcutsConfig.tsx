// SPDX-License-Identifier: GPL-3.0-or-later
// Configurações › Atalhos de teclado (docs/telas/ConfigAtalhos.webp): buscar, filtrar,
// gravar uma combinação nova e voltar ao padrão. Grava só as diferenças no atalhos.toml.
import { useEffect, useMemo, useState } from "react";
import { openShortcutsFile, resetShortcuts, setShortcut } from "../core";
import type { Settings } from "../core";
import { isMac, parseCombo } from "../shortcuts";
import { ACTIONS, GROUPS, display, shellConflict } from "../shortcutCatalog";
import "./ShortcutsConfig.css";

const SHELL_USE: Record<string, string> = {
  W: "apaga a palavra anterior",
  K: "apaga até o fim da linha",
  U: "apaga até o começo da linha",
  A: "vai para o começo da linha",
  E: "vai para o fim da linha",
  R: "busca no histórico",
  L: "limpa a tela",
  D: "fecha o shell",
  C: "interrompe o comando",
  Z: "suspende o comando",
};

const KEY_NAMES: Record<string, string> = {
  ArrowUp: "Cima",
  ArrowDown: "Baixo",
  ArrowLeft: "Esquerda",
  ArrowRight: "Direita",
  Space: "Espaco",
  Equal: "=",
  Minus: "-",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Backquote: "`",
  Enter: "Enter",
  Tab: "Tab",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
};

/** A combinação apertada, no formato do atalhos.toml ("Mod+T", "Alt+Shift+="). Null = só modificador. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  let key: string | undefined;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(e.code)) key = e.code;
  else key = KEY_NAMES[e.code];
  if (!key) return null;
  const mods: string[] = [];
  const mod = isMac ? e.metaKey : e.ctrlKey && e.shiftKey;
  if (mod) mods.push("Mod");
  if (e.ctrlKey && (isMac || !mod)) mods.push("Ctrl");
  if (e.metaKey && !isMac) mods.push("Cmd");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey && (isMac || !mod)) mods.push("Shift");
  return [...mods, key].join("+");
}

const FILTERS = ["Todos", ...GROUPS] as const;
const SHORT: Record<string, string> = { "Requisições e busca": "Requisições" };

interface Props {
  settings: Settings | null;
  onError: (message: string) => void;
}

export function ShortcutsConfig({ settings, onError }: Props) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<string>("Todos");
  const [mac, setMac] = useState(isMac);
  const [recording, setRecording] = useState<string | null>(null);
  const shortcuts = settings?.shortcuts ?? {};
  const custom = new Set(settings?.custom ?? []);

  const save = (action: string, combo: string | null) =>
    setShortcut(action, combo).catch((e: unknown) => onError(String(e)));

  // Gravando: a próxima combinação vira o atalho. Esc cancela, Backspace tira o atalho.
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        setRecording(null);
        return;
      }
      if (e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        void save(recording, "");
        setRecording(null);
        return;
      }
      const combo = comboFromEvent(e);
      if (!combo) return;
      void save(recording, combo);
      setRecording(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]);

  // Duas ações com a mesma combinação (as de contexto só contam entre si).
  const duplicates = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const a of ACTIONS) {
      for (const k of shortcuts[a.id] ?? []) {
        const c = parseCombo(k);
        if (!c) continue;
        const id = `${a.context ? "ctx" : "app"}:${JSON.stringify(c)}`;
        seen.set(id, [...(seen.get(id) ?? []), a.id]);
      }
    }
    const out = new Map<string, string[]>();
    for (const ids of seen.values()) {
      if (ids.length < 2) continue;
      for (const id of ids)
        out.set(
          id,
          ids.filter((x) => x !== id),
        );
    }
    return out;
  }, [shortcuts]);

  const norm = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const query = norm(q.trim());
  const rows = ACTIONS.filter((a) => filter === "Todos" || a.group === filter).filter(
    (a) =>
      !query ||
      norm(`${a.label} ${a.id} ${(shortcuts[a.id] ?? []).map((k) => display(k, mac)).join(" ")}`).includes(query),
  );
  const nameOf = (id: string) => ACTIONS.find((a) => a.id === id)?.label ?? id;

  return (
    <>
      <div className="config__head shortcuts__head">
        <div>
          <h1>Atalhos de teclado</h1>
          <p>
            Salvos em <code>atalhos.toml</code>. Editar o arquivo atualiza esta tela na hora, e vice-versa.
          </p>
        </div>
        <div className="shortcuts__actions">
          <div className="shortcuts__os" role="radiogroup" aria-label="Sistema">
            <button role="radio" aria-checked={!mac} className={!mac ? "is-on" : ""} onClick={() => setMac(false)}>
              Windows / Linux
            </button>
            <button role="radio" aria-checked={mac} className={mac ? "is-on" : ""} onClick={() => setMac(true)}>
              macOS
            </button>
          </div>
          <button
            className="row-btn"
            onClick={() => void openShortcutsFile().catch((e: unknown) => onError(String(e)))}
          >
            Abrir atalhos.toml
          </button>
          <button
            className="row-btn"
            disabled={custom.size === 0}
            onClick={() => void resetShortcuts().catch((e: unknown) => onError(String(e)))}
          >
            Restaurar todos
          </button>
        </div>
      </div>

      <div className="shortcuts__filters">
        <input
          className="config__search"
          aria-label="Buscar atalhos"
          placeholder="Buscar ação ou tecla…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {FILTERS.map((f) => (
          <button key={f} className={`shortcuts__chip${filter === f ? " is-on" : ""}`} onClick={() => setFilter(f)}>
            {SHORT[f] ?? f}
          </button>
        ))}
      </div>

      <section className="shortcuts__table">
        <div className="shortcuts__row shortcuts__row--head">
          <span>Ação</span>
          <span>Atalho</span>
          <span>Origem</span>
          <span />
        </div>
        <div className="shortcuts__body">
          {rows.length === 0 && <p className="config__hint">Nenhum atalho com “{q}”.</p>}
          {rows.map((a) => {
            const keys = (shortcuts[a.id] ?? []).filter(Boolean);
            const isRec = recording === a.id;
            const shell = !a.context && keys.find(shellConflict);
            const dup = duplicates.get(a.id);
            const letter = shell ? shell.slice(-1).toUpperCase() : "";
            return (
              <div key={a.id} className={`shortcuts__row${isRec ? " is-recording" : ""}`}>
                <span>
                  {a.label}
                  {a.context && <small className="shortcuts__ctx"> · {a.context}</small>}
                  <code>{a.id}</code>
                </span>
                <span>
                  {isRec ? (
                    <em className="shortcuts__rec">Aperte a nova combinação…</em>
                  ) : keys.length === 0 ? (
                    <small className="shortcuts__none">sem atalho</small>
                  ) : (
                    <span className="shortcuts__keys">
                      {keys.map((k, i) => (
                        <span key={k} className="shortcuts__combo">
                          {i > 0 && <small>ou</small>}
                          {display(k, mac)
                            .replace(/^⌘(?=.)/, "⌘+")
                            .split(/\+(?=.)/)
                            .map((part, j) => (
                              <kbd key={j}>{part}</kbd>
                            ))}
                        </span>
                      ))}
                    </span>
                  )}
                  {shell && !isRec && (
                    <small className="shortcuts__warn">
                      O shell também usa {shell}
                      {SHELL_USE[letter] ? ` (${SHELL_USE[letter]})` : ""}. Aperte 2× para enviar ao shell.
                    </small>
                  )}
                  {dup && !isRec && (
                    <small className="shortcuts__warn">Mesma combinação de: {dup.map(nameOf).join(", ")}.</small>
                  )}
                </span>
                <span className="shortcuts__origin">{custom.has(a.id) ? "atalhos.toml" : "padrão"}</span>
                <span className="shortcuts__buttons">
                  {custom.has(a.id) && (
                    <button
                      className="shortcuts__reset"
                      title="Voltar ao padrão"
                      aria-label={`Voltar ${a.label} ao padrão`}
                      onClick={() => void save(a.id, null)}
                    >
                      ↺
                    </button>
                  )}
                  <button className="row-btn" onClick={() => setRecording(isRec ? null : a.id)}>
                    {isRec ? "Cancelar" : "Alterar"}
                  </button>
                </span>
              </div>
            );
          })}
        </div>
        <footer className="shortcuts__count">
          {rows.length} atalho{rows.length === 1 ? "" : "s"} · role a lista para ver todos
        </footer>
      </section>
      <p className="config__hint shortcuts__help">
        Clique em <b>Alterar</b> e pressione a nova combinação. Esc cancela, Backspace remove o atalho. Ctrl + letra sem
        Shift também é usado pelo shell; o Hydra Shell avisa quando isso acontece.
      </p>
    </>
  );
}
