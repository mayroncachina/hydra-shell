// SPDX-License-Identifier: GPL-3.0-or-later
import type { ReactNode } from "react";

const files = import.meta.glob("../assets/os/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const OS: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.split("/").pop()!.replace(".svg", ""), url]),
);
const ALIAS: Record<string, string> = { macos: "apple", arch: "archlinux", alpine: "alpinelinux", powershell: "windows", cmd: "windows" };
export const OS_NAMES = Object.keys(OS);

const path = (d: string) => <path d={d} />;
const SHAPES: Record<string, ReactNode> = {
  server: path("M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01"),
  database: path("M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0"),
  cloud: path("M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 20 11a3.5 3.5 0 0 1-1 7z"),
  router: path("M3 14h18v6H3zM7 17h.01M11 17h.01M12 10v4M8 7a6 6 0 0 1 8 0"),
  terminal: path("M4 17l6-5-6-5M12 19h8"),
  folder: path("M3 6h6l2 2h10v11H3z"),
  tunnel: path("M7 7h12l-3-3M17 17H5l3 3"),
  globe: <><circle cx="12" cy="12" r="9" />{path("M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18")}</>,
  search: <><circle cx="11" cy="11" r="7" />{path("M21 21l-4.5-4.5")}</>,
  spark: path("M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 16v5M16.5 18.5h5"),
  code: path("M8 7l-5 5 5 5M16 7l5 5-5 5"),
  history: path("M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 8v5l3 2"),
  record: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" fill="currentColor" /></>,
  gear: <><circle cx="12" cy="12" r="3" />{path("M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2")}</>,
  plus: path("M12 5v14M5 12h14"),
  close: path("M5 5l14 14M19 5L5 19"),
  minimize: path("M4 12h16"),
  maximize: path("M5 5h14v14H5z"),
  pencil: path("M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"),
  chevron: path("M9 6l6 6-6 6"),
  play: <path d="M6 4l14 8-14 8z" fill="currentColor" />,
  check: path("M4 12l5 5L20 6"),
  hosts: path("M4 4h16v6H4zM4 14h16v6H4z"),
};

export function Icon({ name, size = 16, title }: { name: string; size?: number; title?: string }) {
  const url = OS[ALIAS[name] ?? name];
  if (url) return <img src={url} width={size} height={size} alt={title ?? name} title={title} />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? "img" : undefined}>
      {title && <title>{title}</title>}
      {SHAPES[name] ?? SHAPES.server}
    </svg>
  );
}
