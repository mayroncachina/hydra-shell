// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "react";
import { appWindow } from "../core";
import logo from "../logo-inline.svg";
import type { PluginStatus } from "../plugins/host";
import "./TitleBar.css";

interface Props {
  /** Clique na busca: abre a paleta. */
  onSearch?: () => void;
  searchHint?: string;
  /** Itens que os plugins põem na barra. */
  pluginStatus?: PluginStatus[];
  onPluginStatus?: (item: PluginStatus) => void;
}

export function TitleBar({ onSearch, searchHint, pluginStatus = [], onPluginStatus }: Props) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const refresh = () => appWindow.isMaximized().then(setMaximized);
    refresh();
    appWindow.onResized(refresh).then((fn) => (unlisten = fn));
    return () => unlisten?.();
  }, []);

  return (
    <header className="titlebar">
      <img className="titlebar__logo" src={logo} alt="Hydra Shell" data-tauri-drag-region />
      <div className="titlebar__drag" data-tauri-drag-region />
      <button className="titlebar__search" aria-label="Buscar abas, conexões e ações" onClick={onSearch}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-4-4" />
        </svg>
        <span>Buscar abas, conexões, ações…</span>
        {searchHint && <kbd>{searchHint}</kbd>}
      </button>
      <div className="titlebar__drag" data-tauri-drag-region />
      {pluginStatus.length > 0 && (
        <div className="titlebar__plugins">
          {pluginStatus.map((s) => (
            <button
              key={s.plugin}
              className="titlebar__plugin"
              title={`${s.pluginName}${s.command ? " (clique para abrir)" : ""}`}
              disabled={!s.command}
              onClick={() => onPluginStatus?.(s)}
            >
              {s.text}
            </button>
          ))}
        </div>
      )}
      <div className="titlebar__buttons">
        <button className="titlebar__button" aria-label="Minimizar" onClick={() => appWindow.minimize()}>
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" /></svg>
        </button>
        <button
          className="titlebar__button"
          aria-label={maximized ? "Restaurar" : "Maximizar"}
          onClick={() => appWindow.toggleMaximize()}
        >
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor">
              <path d="M2.5 0.5h7v7M0.5 2.5h7v7h-7z" />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor">
              <path d="M0.5 0.5h9v9h-9z" />
            </svg>
          )}
        </button>
        <button
          className="titlebar__button titlebar__button--close"
          aria-label="Fechar"
          onClick={() => appWindow.close()}
        >
          <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" /></svg>
        </button>
      </div>
    </header>
  );
}
