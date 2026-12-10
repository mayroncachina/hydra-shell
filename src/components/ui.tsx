// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState, type ReactNode } from "react";
import { errorText } from "../lib/text";
import { useApp } from "../store/app";
import { Icon } from "../theme/icons";

/** Clicar num botão de barra não tira o foco do terminal (senão o que se digita "aperta" o botão). */
export const keepFocus = (e: { target: EventTarget; preventDefault: () => void }) => {
  if ((e.target as Element).closest("button")) e.preventDefault();
};

export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("[autofocus], input, select, textarea, .modal-footer button");
    (first ?? ref.current)?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.stopPropagation(); onClose(); }
          if (e.key !== "Tab") return;
          // o foco não sai do diálogo
          const items = [...ref.current!.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href]")].filter((x) => !x.hasAttribute("disabled"));
          const edge = e.shiftKey ? items[0] : items[items.length - 1];
          if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? items[items.length - 1] : items[0])?.focus(); }
        }}>
        <header><h2>{title}</h2><button className="icon-button" aria-label="Fechar" onClick={onClose}><Icon name="close" /></button></header>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="subtabs" role="tablist">
      {options.map(([key, label]) => (
        <button key={key} role="tab" aria-selected={value === key} onClick={() => onChange(key)}>{label}</button>
      ))}
    </div>
  );
}

export function Empty({ title, children, icon = "terminal" }: { title: string; children?: ReactNode; icon?: string }) {
  return (
    <div className="empty">
      <Icon name={icon} size={32} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function Screen({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="screen">
      <header className="screen-head">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
        <div className="grow" />
        {actions}
      </header>
      <div className="screen-body">{children}</div>
    </section>
  );
}

/** Carrega dados do núcleo, com estado de erro e de espera. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    load()
      .then((d) => alive && (setData(d), setError("")))
      .catch((e) => alive && (setData(null), setError(errorText(e))))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [...deps, version]);
  return { data, error, loading, reload: () => setVersion((v) => v + 1) };
}

export function Status({ error, loading }: { error: string; loading?: boolean }) {
  if (error) return <p className="error" role="alert">{error}</p>;
  if (loading) return <p className="muted" role="status">Carregando…</p>;
  return null;
}

/** Roda uma ação e mostra o erro, se houver. */
export function run(action: () => Promise<unknown>, success?: string) {
  action()
    .then(() => success && useApp.getState().notify(success))
    .catch((e) => useApp.getState().notify(errorText(e)));
}

export const confirmThen = (title: string, message: string, action: string, onConfirm: () => void, danger = true) =>
  useApp.getState().show({ type: "confirm", title, message, action, onConfirm, danger });

export const ask = (title: string, label: string, onSubmit: (value: string) => void, initial = "") =>
  useApp.getState().show({ type: "prompt", title, label, onSubmit, initial });
