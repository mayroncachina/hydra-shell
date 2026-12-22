// SPDX-License-Identifier: GPL-3.0-or-later
// Ícones de sistema: arquivos próprios (Windows, Ubuntu, Apple) e o resto do
// Simple Icons (CC0). Os logos são marcas dos donos: só identificam o sistema.
import {
  siAlmalinux,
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
};

export function ShellIcon({ icon }: { icon: string }) {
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
