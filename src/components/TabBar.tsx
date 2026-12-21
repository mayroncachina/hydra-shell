// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef, useState } from "react";
import type { ShellProfile } from "../core";
import { ShellIcon } from "./ShellIcon";
import "./TabBar.css";

export interface Tab {
  key: string;
  shellId: string;
  title: string;
  icon: string;
  exited: boolean;
}

interface Props {
  tabs: Tab[];
  activeKey: string | null;
  shells: ShellProfile[];
  newTabHint: string;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  onNew: (shellId?: string) => void;
}

export function TabBar({ tabs, activeKey, shells, newTabHint, onSelect, onClose, onNew }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menuOpen]);

  return (
    <nav className="tabbar" role="tablist">
      {tabs.map((tab, i) => (
        <div
          key={tab.key}
          role="tab"
          aria-selected={tab.key === activeKey}
          className={`tab${tab.key === activeKey ? " tab--active" : ""}${tab.exited ? " tab--exited" : ""}`}
          title={tab.title}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onClose(tab.key);
            }
          }}
          onClick={() => onSelect(tab.key)}
        >
          <ShellIcon icon={tab.icon} />
          <span className="tab__title">{tab.title}</span>
          {i < 9 && <span className="tab__hint">{i + 1}</span>}
          <button
            className="tab__close"
            aria-label={`Fechar ${tab.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onClose(tab.key);
            }}
          >
            ×
          </button>
        </div>
      ))}
      <div className="tabbar__new" ref={menuRef}>
        <button className="tabbar__plus" aria-label="Nova aba" title={newTabHint ? `Nova aba (${newTabHint})` : "Nova aba"} onClick={() => onNew()}>
          +
        </button>
        <button
          className="tabbar__chevron"
          aria-label="Escolher o shell"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
        >
          ▾
        </button>
        {menuOpen && (
          <div className="tabbar__menu" role="menu">
            {shells.map((s) => (
              <button
                key={s.id}
                role="menuitem"
                className="tabbar__menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onNew(s.id);
                }}
              >
                <ShellIcon icon={s.icon} />
                {s.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="tabbar__drag" data-tauri-drag-region />
    </nav>
  );
}
