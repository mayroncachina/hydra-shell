// SPDX-License-Identifier: GPL-3.0-or-later
import windows from "../assets/os/windows.svg";
import ubuntu from "../assets/os/ubuntu.svg";
import apple from "../assets/os/apple.svg";

const icons: Record<string, string> = { windows, ubuntu, apple };

export function ShellIcon({ icon }: { icon: string }) {
  const src = icons[icon];
  if (src) return <img className="shell-icon" src={src} alt="" />;
  return (
    <span className="shell-icon shell-icon--prompt" aria-hidden>
      &gt;_
    </span>
  );
}
