// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from "react";
import { EmptyState } from "./EmptyState";
import { deleteEnvironment, GLOBALS, revealSecret, saveEnvironment, type Environment, type Variable } from "../core/requests";

const COLORS = ["#3fb950", "#e3b341", "#ff4132", "#58a6ff", "#bc8cff", "#a8857d"];

interface Row extends Variable {
  /** Valor digitado agora para um segredo (vai para o cofre ao salvar). */
  typed?: string;
  /** Segredo mostrado com "Mostrar". */
  shown?: string;
}

interface Draft {
  env: Environment;
  rows: Row[];
  previous: string | null;
}

interface Props {
  envs: Environment[];
  current: string | null;
  onChanged: () => void;
  onUse: (name: string | null) => void;
  onClose: () => void;
}

function draftOf(env: Environment | undefined, name: string): Draft {
  const base = env ?? { name, color: name === GLOBALS ? "" : COLORS[0], protected: false, readOnly: false, variables: [] };
  return { env: base, rows: base.variables.map((v) => ({ ...v })), previous: env ? env.name : null };
}

const cleanName = (s: string) => s.trim().replace(/[^\p{L}\p{N} _.-]/gu, "").replace(/^\.+/, "");

/** Tela "Ambientes e variáveis": criar ambientes, cor, produção, só leitura e variáveis. */
export function EnvironmentsDialog({ envs, current, onChanged, onUse, onClose }: Props) {
  const names = [GLOBALS, ...envs.map((e) => e.name).filter((n) => n !== GLOBALS)];
  const [draft, setDraft] = useState<Draft>(() => {
    const name = current ?? GLOBALS;
    return draftOf(
      envs.find((e) => e.name === name),
      name,
    );
  });
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isGlobals = (draft.previous ?? draft.env.name) === GLOBALS;

  const change = (next: Partial<Environment>) => {
    setDraft((d) => ({ ...d, env: { ...d.env, ...next } }));
    setDirty(true);
  };
  const setRow = (i: number, next: Partial<Row>) => {
    setDraft((d) => ({ ...d, rows: d.rows.map((r, j) => (j === i ? { ...r, ...next } : r)) }));
    setDirty(true);
  };
  const addRow = () => {
    setDraft((d) => ({ ...d, rows: [...d.rows, { name: "", value: "", secret: false, origin: "manual" }] }));
    setDirty(true);
  };
  /** Outro ambiente com variáveis, para começar copiando (os globais não contam). */
  const copyFrom = envs.find(
    (e) => e.name !== GLOBALS && e.name !== (draft.previous ?? draft.env.name) && e.variables.length > 0,
  );
  const open = (name: string) => {
    setDraft(
      draftOf(
        envs.find((e) => e.name === name),
        name,
      ),
    );
    setDirty(false);
    setError(null);
    setConfirmDelete(false);
  };

  const save = async () => {
    const name = isGlobals ? GLOBALS : cleanName(draft.env.name);
    if (!name) return setError("Dê um nome ao ambiente.");
    if (name !== draft.previous && envs.some((e) => e.name === name)) return setError(`Já existe um ambiente ${name}.`);
    const rows = draft.rows.filter((r) => r.name.trim());
    const dup = rows.find((r, i) => rows.findIndex((x) => x.name.trim() === r.name.trim()) !== i);
    if (dup) return setError(`A variável ${dup.name} aparece duas vezes.`);
    const secrets: { name: string; value: string }[] = [];
    const variables: Variable[] = rows.map((r) => {
      const varName = r.name.trim();
      if (r.secret) {
        const value = r.typed ?? (r.value != null && r.value !== "" ? r.value : undefined);
        if (value !== undefined) secrets.push({ name: varName, value });
        return { name: varName, value: null, secret: true, origin: r.origin || "manual" };
      }
      return { name: varName, value: r.shown ?? r.value ?? "", secret: false, origin: r.origin || "manual" };
    });
    try {
      await saveEnvironment({ ...draft.env, name, variables }, secrets, draft.previous ?? undefined);
      setDirty(false);
      setError(null);
      onChanged();
      setDraft((d) => ({
        env: { ...d.env, name, variables },
        rows: variables.map((v) => ({ ...v })),
        previous: name,
      }));
      if (draft.previous && draft.previous !== name && current === draft.previous) onUse(name);
    } catch (e) {
      setError(String(e));
    }
  };

  const remove = async () => {
    if (!draft.previous) return open(GLOBALS);
    try {
      await deleteEnvironment(draft.previous);
      if (current === draft.previous) onUse(null);
      onChanged();
      open(GLOBALS);
    } catch (e) {
      setError(String(e));
    }
  };

  const toggleSecret = async (i: number, secret: boolean) => {
    const r = draft.rows[i];
    if (!secret && r.secret && r.typed === undefined && r.shown === undefined && draft.previous) {
      // Deixar de ser segredo: busca o valor no cofre para não perder.
      try {
        const value = await revealSecret(draft.previous, r.name);
        setRow(i, { secret, value, shown: undefined });
        return;
      } catch {
        /* sem valor no cofre */
      }
    }
    setRow(i, secret ? { secret, typed: r.value ?? undefined, value: null } : { secret, value: r.typed ?? r.shown ?? "" });
  };

  return (
    <div className="req__overlay" onMouseDown={onClose}>
      <div
        className="req__confirm envs"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            void save();
          }
        }}
      >
        <h3>Ambientes e variáveis</h3>
        <div className="envs__body">
          <nav className="envs__list">
            {names.map((n) => {
              const e = envs.find((x) => x.name === n);
              return (
                <button key={n} className={`envs__item${draft.previous === n || (!draft.previous && n === draft.env.name) ? " is-on" : ""}`} onClick={() => open(n)}>
                  <span className="req__env-dot" style={{ background: e?.color || "transparent" }} />
                  {n === GLOBALS ? "Globais" : n}
                  {current === n && <small>em uso</small>}
                </button>
              );
            })}
            <button
              className="envs__item envs__new"
              onClick={() => {
                let name = "novo";
                for (let k = 2; envs.some((e) => e.name === name); k++) name = `novo ${k}`;
                setDraft(draftOf(undefined, name));
                setDirty(true);
              }}
            >
              + Novo ambiente
            </button>
          </nav>
          <div className="envs__edit">
            {isGlobals ? (
              <p className="req__hint">Variáveis globais valem em todos os ambientes. Quando o nome se repete, vale o valor do ambiente.</p>
            ) : (
              <div className="envs__props">
                <label className="req-auth__field">
                  <span>Nome</span>
                  <input value={draft.env.name} onChange={(e) => change({ name: e.target.value })} spellCheck={false} />
                </label>
                <div className="envs__colors" role="radiogroup" aria-label="Cor">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      role="radio"
                      aria-checked={draft.env.color === c}
                      className={`envs__color${draft.env.color === c ? " is-on" : ""}`}
                      style={{ background: c }}
                      onClick={() => change({ color: c })}
                      aria-label={`Cor ${c}`}
                    />
                  ))}
                </div>
                <label className="req-auth__check">
                  <input type="checkbox" checked={draft.env.protected} onChange={(e) => change({ protected: e.target.checked })} /> Produção: POST, PUT, PATCH e DELETE pedem
                  confirmação
                </label>
                <label className="req-auth__check">
                  <input type="checkbox" checked={draft.env.readOnly} onChange={(e) => change({ readOnly: e.target.checked })} /> Só leitura (só envia GET)
                </label>
              </div>
            )}
            <div className="envs__table">
              <div className="envs__row envs__row--head">
                <span>Nome</span>
                <span>Valor</span>
                <span>Segredo</span>
                <span>De onde vem</span>
                <span />
              </div>
              {draft.rows.map((r, i) => (
                <div key={i} className="envs__row">
                  <input value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} placeholder="base_url" spellCheck={false} aria-label="Nome da variável" />
                  {r.secret ? (
                    <span className="envs__secret">
                      <input
                        type={r.shown !== undefined ? "text" : "password"}
                        value={r.typed ?? r.shown ?? ""}
                        onChange={(e) => setRow(i, { typed: e.target.value, shown: undefined })}
                        placeholder={draft.previous && r.typed === undefined ? "•••• (no cofre)" : "valor"}
                        spellCheck={false}
                        aria-label="Valor do segredo"
                      />
                      {draft.previous && r.typed === undefined && (
                        <button
                          className="row-btn"
                          onClick={() => {
                            if (r.shown !== undefined) return setRow(i, { shown: undefined });
                            revealSecret(draft.previous!, r.name)
                              .then((value) => setDraft((d) => ({ ...d, rows: d.rows.map((x, j) => (j === i ? { ...x, shown: value } : x)) })))
                              .catch((e) => setError(String(e)));
                          }}
                        >
                          {r.shown !== undefined ? "Esconder" : "Mostrar"}
                        </button>
                      )}
                    </span>
                  ) : (
                    <input value={r.value ?? ""} onChange={(e) => setRow(i, { value: e.target.value })} placeholder="https://api.exemplo.dev" spellCheck={false} aria-label="Valor" />
                  )}
                  <input type="checkbox" checked={r.secret} onChange={(e) => void toggleSecret(i, e.target.checked)} aria-label="É segredo" />
                  <span className="envs__origin">{r.origin || "manual"}</span>
                  <button
                    className="row-btn row-btn--quiet-danger"
                    onClick={() => {
                      setDraft((d) => ({ ...d, rows: d.rows.filter((_, j) => j !== i) }));
                      setDirty(true);
                    }}
                    aria-label="Tirar variável"
                  >
                    ✕
                  </button>
                </div>
              ))}
              {draft.rows.length === 0 ? (
                <EmptyState
                  compact
                  icon="lock"
                  title="Nenhuma variável neste ambiente"
                  note={copyFrom ? "Segredos vêm só com o nome: o valor você digita de novo." : undefined}
                  actions={
                    <>
                      <button className="row-btn row-btn--danger" onClick={addRow}>
                        Adicionar variável
                      </button>
                      {copyFrom && (
                        <button
                          className="row-btn"
                          onClick={() => {
                            setDraft((d) => ({
                              ...d,
                              rows: copyFrom.variables.map((v) => ({
                                name: v.name,
                                value: v.secret ? "" : (v.value ?? ""),
                                secret: v.secret,
                                origin: "manual",
                              })),
                            }));
                            setDirty(true);
                          }}
                        >
                          Copiar de {copyFrom.name}
                        </button>
                      )}
                    </>
                  }
                >
                  Crie variáveis como {"{{base}}"} para trocar de dev para produção sem editar cada requisição.
                </EmptyState>
              ) : (
              <button
                className="row-btn kv__add"
                onClick={() => {
                  addRow();
                }}
              >
                + Variável
              </button>
              )}
            </div>
          </div>
        </div>
        {error && <p className="req__error">{error}</p>}
        <div className="req__confirm-actions">
          {!isGlobals &&
            draft.previous &&
            (confirmDelete ? (
              <>
                <span className="req__warn">Excluir {draft.previous} e os segredos dele?</span>
                <button className="row-btn row-btn--danger" onClick={() => void remove()}>
                  Excluir
                </button>
                <button className="row-btn" onClick={() => setConfirmDelete(false)}>
                  Não
                </button>
              </>
            ) : (
              <button className="row-btn row-btn--quiet-danger" onClick={() => setConfirmDelete(true)}>
                Excluir ambiente
              </button>
            ))}
          <span className="req__spacer" />
          {!isGlobals && draft.previous && (
            <button className="row-btn" onClick={() => onUse(draft.previous)}>
              Usar este
            </button>
          )}
          <button className="row-btn" onClick={onClose}>
            Fechar
          </button>
          <button className="row-btn row-btn--danger" disabled={!dirty} onClick={() => void save()}>
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
}
