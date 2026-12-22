// SPDX-License-Identifier: GPL-3.0-or-later
// Estado vazio ou de espera: ícone, título, o porquê e o próximo passo.
import type { ReactNode } from "react";
import "./EmptyState.css";

const svg = (children: ReactNode) => (
  <svg
    width="22"
    height="22"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

const ICONS = {
  globe: svg(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>,
  ),
  history: svg(
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </>,
  ),
  lock: svg(
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </>,
  ),
  code: svg(<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" />),
  download: svg(<path d="M12 4v12M6 11l6 6 6-6M5 20h14" />),
  search: svg(
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </>,
  ),
  spinner: <span className="empty__spin" aria-hidden="true" />,
};

export type EmptyIcon = keyof typeof ICONS;

interface Props {
  icon: EmptyIcon;
  title: ReactNode;
  children?: ReactNode;
  /** Linha pequena abaixo do texto (uma dica ou um achado). */
  note?: ReactNode;
  /** Botões do próximo passo. */
  actions?: ReactNode;
  /** Versão menor, para dentro de diálogos e colunas estreitas. */
  compact?: boolean;
}

export function EmptyState({ icon, title, children, note, actions, compact }: Props) {
  return (
    <div className={`empty${compact ? " empty--compact" : ""}`} role="status">
      <span className="empty__icon">{ICONS[icon]}</span>
      <h3 className="empty__title">{title}</h3>
      {children && <p className="empty__text">{children}</p>}
      {note && <p className="empty__note">{note}</p>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  );
}
