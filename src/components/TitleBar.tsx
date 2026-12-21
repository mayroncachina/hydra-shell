// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useState } from "react";
import { appWindow } from "../core";
import logo from "../logo-inline.svg";
import "./TitleBar.css";

interface Props {
  /** Clique na busca: abre a paleta. */
  onSearch?: () => void;
  searchHint?: string;
}

export function TitleBar({ onSearch, searchHint }: Props) {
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
        <span>Buscar abas, conexões, ações…</span>
        {searchHint && <kbd>{searchHint}</kbd>}
      </button>
      <div className="titlebar__drag" data-tauri-drag-region />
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
