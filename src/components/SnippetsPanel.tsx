// SPDX-License-Identifier: GPL-3.0-or-later
// Snippets: comandos guardados com variáveis, para rodar na aba atual.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Snippet } from "../core";
import { fillTemplate, missingVars, splitTemplate, templateVars } from "../snippets/template";
import { EmptyState } from "./EmptyState";
import "./Containers.css";
import "./SnippetsPanel.css";

interface Props {
  snippets: Snippet[];
  /** Ainda lendo o arquivo. */
  loading: boolean;
  /** Nome da aba que recebe o comando; vazio quando não há aba. */
  target: string;
  shortcut: string;
  /** Abre o editor já preenchido (vindo das Requisições, por exemplo). */
  draft?: Snippet | null;
  /** Mostra este snippet ao abrir (pela paleta). */
  focusId?: string | null;
  /** Escreve o comando na aba atual; `run` aperta Enter também. */
  onRun: (snippet: Snippet, command: string, run: boolean) => void;
  onSave: (snippet: Snippet) => Promise<Snippet>;
  onRemove: (snippet: Snippet) => void;
  onClose: () => void;
}

const ALL = "\u0000todos";
const NO_GROUP = "";

const groupOf = (s: Snippet) => s.group?.trim() ?? "";

const empty = (): Snippet => ({ id: "", name: "", command: "", group: "", description: "" });

export function SnippetsPanel({
  snippets,
  loading,
  target,
  shortcut,
  draft,
  focusId,
  onRun,
  onSave,
  onRemove,
  onClose,
}: Props) {
  const [group, setGroup] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(focusId ?? null);
  const [editing, setEditing] = useState<Snippet | null>(draft ?? null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [copied, setCopied] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const firstVarRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (draft) setEditing(draft);
  }, [draft]);
  useEffect(() => {
    if (focusId) {
      setSelectedId(focusId);
      setGroup(ALL);
      setQuery("");
    }
  }, [focusId]);

  const groups = useMemo(() => {
    const count = new Map<string, number>();
    for (const s of snippets) count.set(groupOf(s), (count.get(groupOf(s)) ?? 0) + 1);
    return [...count].sort(([a], [b]) => (a === NO_GROUP ? 1 : b === NO_GROUP ? -1 : a.localeCompare(b)));
  }, [snippets]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(
    () =>
      snippets
        .filter((s) => group === ALL || groupOf(s) === group)
        .filter((s) => {
          const hay = `${s.name} ${s.command} ${s.group ?? ""} ${s.description ?? ""}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        })
        .sort((a, b) => (b.uses ?? 0) - (a.uses ?? 0) || a.name.localeCompare(b.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snippets, group, query],
  );
  const selected = shown.find((s) => s.id === selectedId) ?? shown[0] ?? null;

  // Trocou de snippet: valores e confirmações começam de novo.
  useEffect(() => {
    setValues({});
    setConfirmRemove(false);
    setCopied(false);
  }, [selected?.id]);

  useEffect(() => {
    if (editing) nameRef.current?.focus();
    else if (selected && templateVars(selected.command).length) firstVarRef.current?.focus();
    else searchRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing === null, selected?.id]);

  const startEdit = (s: Snippet) => {
    setError("");
    setEditing({ ...s });
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    setError("");
    try {
      const saved = await onSave(editing);
      setEditing(null);
      setSelectedId(saved.id);
      if (group !== ALL && groupOf(saved) !== group) setGroup(ALL);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  const run = (s: Snippet, enter: boolean) => {
    if (!target || missingVars(s.command, values).length) return;
    onRun(s, fillTemplate(s.command, values), enter);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (editing) setEditing(null);
      else if (confirmRemove) setConfirmRemove(false);
      else onClose();
      return;
    }
    if (editing) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void save();
      }
      return;
    }
    const inList = e.target === searchRef.current;
    if (inList && (e.key === "ArrowDown" || e.key === "ArrowUp") && shown.length) {
      e.preventDefault();
      const i = Math.max(
        0,
        shown.findIndex((s) => s.id === selected?.id),
      );
      const next = (i + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
      setSelectedId(shown[next].id);
    } else if (e.key === "Enter" && selected && (inList || (e.target as HTMLElement).dataset.var)) {
      // Enter roda; Alt+Enter só cola.
      e.preventDefault();
      run(selected, !e.altKey);
    }
  };

  const vars = selected ? templateVars(selected.command) : [];
  const missing = selected ? missingVars(selected.command, values) : [];
  const preview = selected ? fillTemplate(selected.command, values) : "";

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div
        className="dialog containers snippets"
        role="region"
        aria-label="Snippets"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="containers__head snippets__head">
          <div>
            <h2>Snippets</h2>
            <p className="snippets__note">
              Comandos guardados com variáveis, como <code>{"{container}"}</code> ou <code>{"{linhas=200}"}</code>.
              Rodam na aba atual{shortcut ? ` (${shortcut} abre esta tela)` : ""}.
            </p>
          </div>
          <input
            ref={searchRef}
            className="containers__search snippets__search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar…"
            spellCheck={false}
            aria-label="Buscar snippet"
          />
          <button
            className="snippets__new"
            onClick={() => startEdit({ ...empty(), group: group === ALL ? "" : group })}
          >
            + Novo snippet
          </button>
        </div>

        <div className="snippets__body">
          <nav className="snippets__groups" aria-label="Grupos">
            <button className={`snippets__group${group === ALL ? " is-on" : ""}`} onClick={() => setGroup(ALL)}>
              Todos <span>{snippets.length}</span>
            </button>
            {groups.map(([name, n]) => (
              <button
                key={name || "sem-grupo"}
                className={`snippets__group${group === name ? " is-on" : ""}`}
                onClick={() => setGroup(name)}
              >
                {name || "Sem grupo"} <span>{n}</span>
              </button>
            ))}
          </nav>

          <div className="snippets__list" role="listbox" aria-label="Snippets">
            {loading && snippets.length === 0 && <EmptyState icon="spinner" title="Lendo os snippets…" compact />}
            {!loading && snippets.length > 0 && shown.length === 0 && (
              <p className="snippets__none">Nada com essa busca.</p>
            )}
            {shown.map((s) => (
              <button
                key={s.id}
                role="option"
                aria-selected={s.id === selected?.id}
                className={`snippet-row${s.id === selected?.id ? " is-selected" : ""}`}
                onClick={() => {
                  setSelectedId(s.id);
                  setEditing(null);
                }}
              >
                <span className="snippet-row__name">{s.name}</span>
                {(s.uses ?? 0) > 0 && <span className="snippet-row__uses">{s.uses}×</span>}
                <code className="snippet-row__command">{s.command.split("\n")[0]}</code>
              </button>
            ))}
          </div>

          <div className="snippets__detail">
            {editing ? (
              <Editor
                value={editing}
                groups={groups.map(([g]) => g).filter(Boolean)}
                nameRef={nameRef}
                error={error}
                saving={saving}
                onChange={setEditing}
                onSave={() => void save()}
                onCancel={() => setEditing(null)}
              />
            ) : !loading && snippets.length === 0 ? (
              <EmptyState
                icon="code"
                title="Nenhum snippet ainda"
                actions={
                  <button className="snippets__new" onClick={() => startEdit(empty())}>
                    + Novo snippet
                  </button>
                }
                note="Também dá para salvar uma requisição HTTP como snippet, pelo botão ao lado de “Copiar como curl”."
              >
                Guarde comandos que você repete, com variáveis no lugar do que muda:{" "}
                <code>{"docker logs --tail {linhas=200} -f {container}"}</code>.
              </EmptyState>
            ) : selected ? (
              <>
                <div className="snippets__title">
                  <h3>{selected.name}</h3>
                  {groupOf(selected) && <span className="snippets__tag">{groupOf(selected)}</span>}
                </div>
                {selected.description && <p className="snippets__desc">{selected.description}</p>}
                <pre className="snippets__command">
                  {splitTemplate(selected.command).map((p, i) =>
                    "variable" in p ? (
                      <mark key={i} className="snippets__var">
                        {`{${p.variable}${p.fallback ? `=${p.fallback}` : ""}}`}
                      </mark>
                    ) : (
                      <span key={i}>{p.text}</span>
                    ),
                  )}
                </pre>
                {vars.length > 0 && (
                  <div className="snippets__vars">
                    {vars.map((v, i) => (
                      <label key={v.name} className="snippets__field">
                        <span className="snippets__var-name">{`{${v.name}}`}</span>
                        <input
                          ref={i === 0 ? firstVarRef : undefined}
                          data-var={v.name}
                          value={values[v.name] ?? ""}
                          placeholder={v.fallback}
                          spellCheck={false}
                          onChange={(e) => setValues((old) => ({ ...old, [v.name]: e.target.value }))}
                        />
                        <small>{v.fallback ? `Padrão ${v.fallback}` : "Obrigatório"}</small>
                      </label>
                    ))}
                  </div>
                )}
                <div className="snippets__preview">
                  <span>Vai rodar:</span> <code>{preview}</code>
                </div>
                <div className="snippets__actions">
                  <button
                    className="snippets__run"
                    disabled={!target || missing.length > 0}
                    title={!target ? "Abra uma aba de terminal primeiro" : undefined}
                    onClick={() => run(selected, true)}
                  >
                    ▶ Rodar na aba atual <kbd>Enter</kbd>
                  </button>
                  <button
                    className="row-btn snippets__btn"
                    disabled={!target || missing.length > 0}
                    onClick={() => run(selected, false)}
                  >
                    Só colar, sem Enter
                  </button>
                  <button
                    className="row-btn snippets__btn"
                    onClick={() => {
                      void navigator.clipboard.writeText(preview).then(() => setCopied(true));
                    }}
                  >
                    {copied ? "Copiado" : "Copiar"}
                  </button>
                  <span className="snippets__spacer" />
                  <button className="row-btn snippets__btn" onClick={() => startEdit(selected)}>
                    Editar
                  </button>
                  {confirmRemove ? (
                    <>
                      <button className="row-btn row-btn--danger snippets__btn" onClick={() => onRemove(selected)}>
                        Apagar mesmo
                      </button>
                      <button className="row-btn snippets__btn" onClick={() => setConfirmRemove(false)}>
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <button
                      className="row-btn row-btn--quiet-danger snippets__btn"
                      onClick={() => setConfirmRemove(true)}
                    >
                      Apagar
                    </button>
                  )}
                </div>
                <p className="snippets__status">
                  {target ? (
                    <>
                      Vai para a aba <strong>{target}</strong>.
                    </>
                  ) : (
                    "Nenhuma aba de terminal aberta: dá para copiar, mas não rodar."
                  )}
                  {missing.length > 0 && ` Falta preencher ${missing.map((m) => `{${m}}`).join(", ")}.`}
                  {(selected.uses ?? 0) > 0 && ` Rodou ${selected.uses}× · última vez ${when(selected.lastUsed ?? 0)}.`}
                </p>
              </>
            ) : null}
            <p className="snippets__foot">
              Ficam em <code>snippets.toml</code> na pasta de configuração e podem ir na sincronização. Os valores que
              você preenche não ficam salvos.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

interface EditorProps {
  value: Snippet;
  groups: string[];
  nameRef: React.RefObject<HTMLInputElement | null>;
  error: string;
  saving: boolean;
  onChange: (s: Snippet) => void;
  onSave: () => void;
  onCancel: () => void;
}

function Editor({ value, groups, nameRef, error, saving, onChange, onSave, onCancel }: EditorProps) {
  const vars = templateVars(value.command);
  return (
    <form
      className="snippets__editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <h3>{value.id ? "Editar snippet" : "Novo snippet"}</h3>
      <label className="snippets__field">
        <span>Nome</span>
        <input
          ref={nameRef}
          value={value.name}
          placeholder="Logs de um container"
          onChange={(e) => onChange({ ...value, name: e.target.value })}
        />
      </label>
      <label className="snippets__field">
        <span>Grupo</span>
        <input
          value={value.group ?? ""}
          list="snippet-groups"
          placeholder="Docker, Git, Servidores…"
          onChange={(e) => onChange({ ...value, group: e.target.value })}
        />
        <datalist id="snippet-groups">
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </label>
      <label className="snippets__field">
        <span>Comando</span>
        <textarea
          value={value.command}
          rows={5}
          spellCheck={false}
          placeholder="docker logs --tail {linhas=200} -f {container}"
          onChange={(e) => onChange({ ...value, command: e.target.value })}
        />
        <small>
          {vars.length
            ? `Variáveis: ${vars.map((v) => (v.fallback ? `${v.name} (padrão ${v.fallback})` : v.name)).join(", ")}`
            : "Use {nome} para o que muda a cada vez, ou {nome=padrão}. ${VAR} e {{…}} ficam como estão."}
        </small>
      </label>
      <label className="snippets__field">
        <span>Descrição (opcional)</span>
        <input value={value.description ?? ""} onChange={(e) => onChange({ ...value, description: e.target.value })} />
      </label>
      {error && <p className="snippets__error">{error}</p>}
      <div className="snippets__actions">
        <button type="submit" className="snippets__run" disabled={saving}>
          {saving ? "Salvando…" : "Salvar"} <kbd>Ctrl+Enter</kbd>
        </button>
        <button type="button" className="row-btn snippets__btn" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function when(ms: number): string {
  if (!ms) return "nunca";
  const d = new Date(ms);
  const today = new Date();
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `hoje ${time}`;
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (d.toDateString() === yesterday.toDateString()) return `ontem ${time}`;
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${time}`;
}
