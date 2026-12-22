// SPDX-License-Identifier: GPL-3.0-or-later
// Trilho de ícones à esquerda: troca a área (terminal, containers, requisições…).
import type { ReactNode } from "react";
import { ShellIcon } from "./ShellIcon";
import "./Frame.css";

export type Area =
  "terminal" | "containers" | "tuneis" | "arquivos" | "requisicoes" | "busca" | "snippets" | "historico" | "gravacoes";

const svg = (children: ReactNode) => (
  <svg
    width="20"
    height="20"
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

export const RAIL_ICONS: Record<Area | "config", ReactNode> = {
  terminal: svg(<path d="M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01" />),
  containers: <ShellIcon icon="docker" />,
  tuneis: svg(<path d="M7 7h10l-3-3M17 17H7l3 3" />),
  arquivos: svg(<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />),
  requisicoes: svg(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>,
  ),
  busca: svg(
    <>
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
      <path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z" />
    </>,
  ),
  snippets: svg(<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" />),
  historico: svg(
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </>,
  ),
  gravacoes: svg(
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" fill="currentColor" />
    </>,
  ),
  config: svg(
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
    </>,
  ),
};

interface Item {
  area: Area;
  label: string;
  hint?: string;
  /** Ainda não existe: aparece apagado, com "em breve". */
  soon?: boolean;
  badge?: number;
}

interface Props {
  area: Area;
  sidebarOpen: boolean;
  hints: Partial<Record<Area | "config", string>>;
  onArea: (area: Area) => void;
  onConfig: () => void;
}

export function Rail({ area, sidebarOpen, hints, onArea, onConfig }: Props) {
  const items: Item[] = [
    { area: "terminal", label: sidebarOpen && area === "terminal" ? "Conexões (esconder a lateral)" : "Conexões" },
    { area: "containers", label: "Containers" },
    { area: "tuneis", label: "Túneis" },
    { area: "arquivos", label: "Arquivos (SFTP)" },
    { area: "requisicoes", label: "Requisições HTTP" },
    { area: "busca", label: "Busca inteligente" },
    { area: "snippets", label: "Snippets" },
    { area: "historico", label: "Histórico de comandos" },
    { area: "gravacoes", label: "Gravações de sessão" },
  ];
  return (
    <nav className="rail" aria-label="Áreas">
      {items.map((it) => {
        const current = it.area === area;
        const hint = hints[it.area];
        const title = `${it.label}${it.soon ? " (em breve)" : ""}${hint ? ` · ${hint}` : ""}`;
        return (
          <button
            key={it.area}
            className={`rail__item${current ? " is-current" : ""}`}
            aria-label={it.label}
            aria-current={current ? "page" : undefined}
            title={title}
            disabled={it.soon}
            onClick={() => onArea(it.area)}
          >
            {RAIL_ICONS[it.area]}
            {it.badge ? <span className="rail__badge">{it.badge}</span> : null}
          </button>
        );
      })}
      <div className="rail__spacer" />
      <button
        className="rail__item"
        aria-label="Configurações"
        title={`Configurações${hints.config ? ` · ${hints.config}` : ""}`}
        onClick={onConfig}
      >
        {RAIL_ICONS.config}
      </button>
    </nav>
  );
}
