// SPDX-License-Identifier: GPL-3.0-or-later
import windows from "../assets/os/windows.svg";
import ubuntu from "../assets/os/ubuntu.svg";
import apple from "../assets/os/apple.svg";

const icons: Record<string, string> = { windows, ubuntu, apple };

export function ShellIcon({ icon }: { icon: string }) {
  const src = icons[icon];
  if (src) return <img className="shell-icon" src={src} alt="" />;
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
