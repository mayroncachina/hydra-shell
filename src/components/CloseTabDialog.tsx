// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect, useRef } from "react";
import "./CloseTabDialog.css";

interface Props {
  title: string;
  running: string[];
  /** Atalho de fechar aba, para "aperte de novo para confirmar". */
  closeShortcut: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function CloseTabDialog({ title, running, closeShortcut, onConfirm, onCancel }: Props) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return (
    <div className="dialog-backdrop" onMouseDown={onCancel}>
      <div
        className="dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="close-tab-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="dialog__header">
          <span className="dialog__icon" aria-hidden>
            ⚠
          </span>
          <div>
            <h2 id="close-tab-title">Fechar a aba “{title}”?</h2>
            <p>
              {running.length
                ? "Esta aba tem coisas em andamento que serão interrompidas."
                : "O shell desta aba será encerrado."}
            </p>
          </div>
        </div>
        {running.length > 0 && (
          <ul className="dialog__items">
            {running.map((name) => (
              <li key={name}>
                <span className="dialog__play" aria-hidden>
                  ▶
                </span>
                {name.startsWith("ssh ") ? (
                  <div>
                    <div>
                      Conexão SSH aberta: <code>{name.slice(4)}</code>
                    </div>
                    <small>Será desconectada junto com a aba</small>
                  </div>
                ) : (
                  <div>
                    <div>
                      Comando rodando: <code>{name}</code>
                    </div>
                    <small>Será encerrado junto com a aba</small>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="dialog__footer">
          {closeShortcut && (
            <span className="dialog__hint">
              Aperte <kbd>{closeShortcut}</kbd> de novo para confirmar
            </span>
          )}
          <button className="dialog__button" onClick={onCancel}>
            Cancelar
          </button>
          <button className="dialog__button dialog__button--danger" ref={confirmRef} onClick={onConfirm}>
            Fechar mesmo assim
          </button>
        </div>
      </div>
    </div>
  );
}
