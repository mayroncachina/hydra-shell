// SPDX-License-Identifier: GPL-3.0-or-later
// Ícones de sistema: arquivos próprios (Windows, Ubuntu, Apple) e o resto do
// Simple Icons (CC0). Os logos são marcas dos donos: só identificam o sistema.
import {
  siAlmalinux,
  siBun,
  siDeno,
  siGit,
  siGnuemacs,
  siGo,
  siKubernetes,
  siLua,
  siMongodb,
  siMysql,
  siNeovim,
  siNginx,
  siNodedotjs,
  siPhp,
  siPostgresql,
  siPython,
  siRedis,
  siRuby,
  siRust,
  siSqlite,
  siTmux,
  siVim,
  siAlpinelinux,
  siDocker,
  siArchlinux,
  siCentos,
  siDebian,
  siFedora,
  siFreebsd,
  siGentoo,
  siKalilinux,
  siLinux,
  siLinuxmint,
  siManjaro,
  siNixos,
  siOpenbsd,
  siOpensuse,
  siRaspberrypi,
  siRedhat,
  siRockylinux,
  type SimpleIcon,
} from "simple-icons";
import { CUSTOM_PREFIX, useCustomIcons } from "../core";
import windows from "../assets/os/windows.svg";
import ubuntu from "../assets/os/ubuntu.svg";
import apple from "../assets/os/apple.svg";

const files: Record<string, string> = { windows, ubuntu, apple, macos: apple };

/** Chave = `ID` do /etc/os-release. Cores escuras demais clareadas para o fundo preto. */
const simple: Record<string, [SimpleIcon, string?]> = {
  debian: [siDebian, "#E0245E"],
  alpine: [siAlpinelinux, "#3FA9D9"],
  raspbian: [siRaspberrypi, "#E0456A"],
  fedora: [siFedora],
  arch: [siArchlinux],
  centos: [siCentos, "#9C8FE0"],
  rhel: [siRedhat],
  rocky: [siRockylinux],
  almalinux: [siAlmalinux, "#E0E0E0"],
  opensuse: [siOpensuse],
  "opensuse-leap": [siOpensuse],
  "opensuse-tumbleweed": [siOpensuse],
  linuxmint: [siLinuxmint],
  manjaro: [siManjaro],
  kali: [siKalilinux, "#8FB0C9"],
  nixos: [siNixos],
  gentoo: [siGentoo, "#9F95C9"],
  freebsd: [siFreebsd, "#E04A44"],
  openbsd: [siOpenbsd],
  linux: [siLinux],
  docker: [siDocker],
  // Programas em primeiro plano (ver src/tabs/program.ts).
  vim: [siVim, "#3FBF5F"],
  neovim: [siNeovim],
  emacs: [siGnuemacs, "#A58BE0"],
  git: [siGit],
  kubernetes: [siKubernetes],
  python: [siPython, "#5A9FD4"],
  node: [siNodedotjs],
  deno: [siDeno, "#E0E0E0"],
  bun: [siBun, "#FBF0DF"],
  postgres: [siPostgresql, "#6A8FE8"],
  mysql: [siMysql, "#5A93C2"],
  redis: [siRedis],
  mongodb: [siMongodb],
  sqlite: [siSqlite, "#4FA3D1"],
  tmux: [siTmux],
  rust: [siRust, "#DEA584"],
  go: [siGo],
  php: [siPhp, "#8F93D1"],
  ruby: [siRuby],
  lua: [siLua, "#7A7FE0"],
  nginx: [siNginx],
};

/** Ícones genéricos (traço, 16×16) para escolher à mão na aba ou na conexão. */
const GENERIC: Record<string, string> = {
  desktop: "M2 3h12v8H2z M6 14h4 M8 11v3",
  servidor: "M2 2.5h12v4.5H2z M2 9h12v4.5H2z M4.5 4.75h.5 M4.5 11.25h.5",
  banco:
    "M3 4c0-1.1 2.2-2 5-2s5 .9 5 2v8c0 1.1-2.2 2-5 2s-5-.9-5-2z M3 4c0 1.1 2.2 2 5 2s5-.9 5-2 M3 8c0 1.1 2.2 2 5 2s5-.9 5-2",
  nuvem: "M4.5 12.5h7a3 3 0 0 0 .4-6 4 4 0 0 0-7.7 1A2.5 2.5 0 0 0 4.5 12.5z",
  container: "M8 1.8 14 5v6L8 14.2 2 11V5z M2 5l6 3.2L14 5 M8 8.2v6",
  roteador: "M2 9.5h12v4H2z M4.5 11.5h.5 M7 11.5h.5 M5 7a4.2 4.2 0 0 1 6 0 M3.2 5a6.8 6.8 0 0 1 9.6 0",
  terminal: "M2 2.5h12v11H2z M4.5 6l2 2-2 2 M8 10.5h3.5",
  seguro: "M4 7.5h8v6H4z M5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5 M8 10v1.5",
  rapido: "M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z",
  monitor: "M1.5 8.5h3l2-5 3 9 2-4h3",
};

/** Nomes na tela (os ids ficam em hosts.toml e sessoes.json). */
export const GENERIC_ICONS: [string, string][] = [
  ["desktop", "Desktop"],
  ["servidor", "Servidor"],
  ["banco", "Banco"],
  ["nuvem", "Nuvem"],
  ["container", "Container"],
  ["roteador", "Roteador"],
  ["terminal", "Terminal"],
  ["seguro", "Seguro"],
  ["rapido", "Rápido"],
];

export const SYSTEM_ICONS: [string, string][] = [
  ["windows", "Windows"],
  ["macos", "macOS"],
  ["ubuntu", "Ubuntu"],
  ["debian", "Debian"],
  ["fedora", "Fedora"],
  ["arch", "Arch"],
  ["alpine", "Alpine"],
  ["raspbian", "Raspberry"],
  ["freebsd", "FreeBSD"],
  ["centos", "CentOS"],
  ["rhel", "Red Hat"],
  ["rocky", "Rocky"],
  ["almalinux", "AlmaLinux"],
  ["opensuse", "openSUSE"],
  ["linuxmint", "Mint"],
  ["kali", "Kali"],
  ["linux", "Linux"],
];

/** Nome do sistema para mostrar ("ubuntu" → "Ubuntu"). */
export function iconName(icon: string): string {
  if (icon.startsWith(CUSTOM_PREFIX)) return "Ícone próprio";
  if (icon === "monitor") return "monitor de processos";
  if (simple[icon] && !SYSTEM_ICONS.some(([id]) => id === icon)) return simple[icon][0].title;
  return [...SYSTEM_ICONS, ...GENERIC_ICONS].find(([id]) => id === icon)?.[1] ?? icon;
}

/** Ícone enviado pela pessoa (SVG/PNG). Sem o arquivo (apagado ou de outro computador), o genérico. */
function CustomShellIcon({ id }: { id: string }) {
  const found = useCustomIcons().find((i) => i.id === id);
  if (!found) return <ShellIcon icon="terminal" />;
  return <img className="shell-icon shell-icon--custom" src={found.dataUrl} alt="" draggable={false} />;
}

export function ShellIcon({ icon }: { icon: string }) {
  if (icon.startsWith(CUSTOM_PREFIX)) return <CustomShellIcon id={icon} />;
  const generic = GENERIC[icon];
  if (generic) {
    return (
      <svg className="shell-icon shell-icon--generic" viewBox="0 0 16 16" aria-hidden>
        <path d={generic} />
      </svg>
    );
  }
  const src = files[icon];
  if (src) return <img className="shell-icon" src={src} alt="" />;
  const known = simple[icon];
  if (known) {
    const [logo, color] = known;
    return (
      <svg className="shell-icon" viewBox="0 0 24 24" aria-hidden>
        <title>{logo.title}</title>
        <path d={logo.path} fill={color ?? `#${logo.hex}`} />
      </svg>
    );
  }
  if (icon === "serial") {
    // Porta serial: conector DB9.
    return (
      <svg className="shell-icon shell-icon--serial" viewBox="0 0 16 16" aria-hidden>
        <path d="M1.5 4.5h13l-1.6 7h-9.8z" />
        <circle cx="4.6" cy="6.8" r="0.7" />
        <circle cx="6.8" cy="6.8" r="0.7" />
        <circle cx="9.2" cy="6.8" r="0.7" />
        <circle cx="11.4" cy="6.8" r="0.7" />
        <circle cx="5.8" cy="9.2" r="0.7" />
        <circle cx="8" cy="9.2" r="0.7" />
        <circle cx="10.2" cy="9.2" r="0.7" />
      </svg>
    );
  }
  if (icon === "ssh") {
    // Servidor remoto com sistema ainda não detectado.
    return (
      <svg className="shell-icon shell-icon--server" viewBox="0 0 16 16" aria-hidden>
        <rect x="2" y="2.5" width="12" height="4.5" rx="1" />
        <rect x="2" y="9" width="12" height="4.5" rx="1" />
        <circle cx="4.75" cy="4.75" r="0.9" />
        <circle cx="4.75" cy="11.25" r="0.9" />
      </svg>
    );
  }
  return (
    <span className="shell-icon shell-icon--prompt" aria-hidden>
      &gt;_
    </span>
  );
}
