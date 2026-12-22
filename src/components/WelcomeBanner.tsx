// SPDX-License-Identifier: GPL-3.0-or-later
// Boas-vindas na primeira aba: o logo "janela de terminal" e os atalhos principais.
// Some na primeira tecla, no ✕ ou ao trocar de aba; desliga em Configurações › Terminal.
import { useEffect } from "react";
import banner from "../assets/marca/hydra-shell-term.svg";
import "./WelcomeBanner.css";

interface Props {
  version: string;
  hints: { label: string; keys: string }[];
  onClose: () => void;
  /** Não mostrar mais (grava `boas_vindas = false`). */
  onNever: () => void;
}

export function WelcomeBanner({ version, hints, onClose, onNever }: Props) {
  useEffect(() => {
    // Qualquer tecla (inclusive a que vai para o terminal) fecha; o terminal recebe a tecla normalmente.
    const close = (e: KeyboardEvent) => {
      if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) onClose();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [onClose]);

  return (
    <aside className="welcome" aria-label="Boas-vindas">
      <img className="welcome__logo" src={banner} alt="Hydra Shell" draggable={false} />
      <div className="welcome__text">
        <strong>
          Bem-vindo ao Hydra <span>Shell</span>
        </strong>
        {version && <small>versão {version}</small>}
        <ul>
          {hints
            .filter((h) => h.keys)
            .map((h) => (
              <li key={h.label}>
                <kbd>{h.keys}</kbd> {h.label}
              </li>
            ))}
        </ul>
        <button className="welcome__never" onClick={onNever}>
          Não mostrar de novo
        </button>
      </div>
      <button className="welcome__close" aria-label="Fechar as boas-vindas" onClick={onClose}>
        ✕
      </button>
    </aside>
  );
}
