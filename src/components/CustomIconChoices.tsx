// SPDX-License-Identifier: GPL-3.0-or-later
// "Seus ícones": os SVG/PNG enviados, para escolher, e o botão de enviar outro.
import { useState } from "react";
import { importIcon, pickFile, removeIcon, useCustomIcons } from "../core";
import { ShellIcon } from "./ShellIcon";

interface Props {
  selected: string;
  onPick: (id: string) => void;
  /** Classe de cada botão (muda entre a conexão e a aba). */
  itemClass: string;
  /** Mostra o nome ao lado do ícone (como na tela de personalizar a aba). */
  withLabel?: boolean;
}

export function CustomIconChoices({ selected, onPick, itemClass, withLabel }: Props) {
  const icons = useCustomIcons();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const upload = async () => {
    setError("");
    const path = await pickFile("Escolher um ícone", [{ name: "Ícone (SVG ou PNG)", extensions: ["svg", "png"] }]);
    if (!path) return;
    setBusy(true);
    try {
      const icon = await importIcon(path);
      onPick(icon.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {icons.map((icon) => {
        const on = selected === icon.id;
        return (
          <button
            key={icon.id}
            type="button"
            role="radio"
            aria-checked={on}
            className={`${itemClass}${on ? " is-selected" : ""}`}
            title={`${icon.name} (clique com o botão direito para apagar)`}
            onClick={() => onPick(icon.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setConfirming(icon.id);
            }}
          >
            <ShellIcon icon={icon.id} />
            {withLabel && <span>Próprio</span>}
          </button>
        );
      })}
      <button type="button" className={`${itemClass} custom-icon__add`} disabled={busy} onClick={() => void upload()}>
        {busy ? "Enviando…" : "Enviar SVG/PNG…"}
      </button>
      {confirming && (
        <p className="custom-icon__confirm" role="alert">
          Apagar este ícone? Conexões e abas com ele voltam ao genérico.
          <button
            type="button"
            className="row-btn row-btn--danger"
            onClick={() => {
              void removeIcon(confirming).catch((err) => setError(String(err)));
              if (selected === confirming) onPick("");
              setConfirming(null);
            }}
          >
            Apagar
          </button>
          <button type="button" className="row-btn" onClick={() => setConfirming(null)}>
            Cancelar
          </button>
        </p>
      )}
      {error && (
        <p className="custom-icon__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
