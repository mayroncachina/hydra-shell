// SPDX-License-Identifier: GPL-3.0-or-later
import { useState } from "react";
import {
  openPluginsFolder,
  PERMISSION_LABEL,
  setPluginEnabled,
  type PluginInfo,
} from "../core";
import "./Containers.css";
import "./PluginsPanel.css";

interface Props {
  plugins: PluginInfo[];
  onChanged: () => void;
  onClose: () => void;
}

/** Configurações › Plugins: lista, liga/desliga e aprova as permissões de cada um. */
export function PluginsPanel({ plugins, onChanged, onClose }: Props) {
  const [asking, setAsking] = useState<PluginInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggle = (p: PluginInfo, enabled: boolean) => {
    setAsking(null);
    setPluginEnabled(p.id, enabled)
      .then(onChanged)
      .catch((e) => setError(String(e)));
  };

  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div
        className="dialog plugins"
        role="dialog"
        aria-modal="true"
        aria-label="Plugins"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            if (asking) setAsking(null);
            else onClose();
          }
        }}
        tabIndex={-1}
        ref={(el) => el?.focus()}
      >
        <header className="plugins__head">
          <div>
            <h2>Plugins</h2>
            <p>
              Extensões que adicionam recursos e temas, cada uma com permissões
              que você aprova.
            </p>
          </div>
          <div className="plugins__actions">
            <button
              className="row-btn"
              onClick={() =>
                void openPluginsFolder().catch((e) => setError(String(e)))
              }
            >
              Abrir pasta de plugins
            </button>
            <button className="row-btn" onClick={onChanged}>
              Recarregar todos
            </button>
          </div>
        </header>
        {error && <p className="req__error">{error}</p>}
        <div className="plugins__list">
          <div className="plugins__count">INSTALADOS ({plugins.length})</div>
          {plugins.length === 0 && (
            <div className="plugins__empty">
              <p>Nenhum plugin ainda.</p>
              <p className="plugins__hint">
                Cada plugin é uma pasta com um <code>plugin.json</code> dentro
                da pasta de plugins. Veja os exemplos em{" "}
                <code>exemplos/plugins</code> no código do Hydra.
              </p>
            </div>
          )}
          {plugins.map((p) => (
            <div
              key={p.id}
              className={`plugin${p.error ? " plugin--broken" : ""}`}
            >
              <div className="plugin__icon" aria-hidden="true">
                {p.themes.length && !p.hasCode ? "◐" : "⬡"}
              </div>
              <div className="plugin__main">
                <div className="plugin__title">
                  <b>{p.id}</b>
                  {p.version && <span>v{p.version}</span>}
                </div>
                <div className="plugin__desc">
                  {p.error ?? (p.description || p.name)}
                </div>
                <div className="plugin__perms">
                  {p.permissions.length === 0 && (
                    <span className="plugin__perm">nenhuma permissão</span>
                  )}
                  {p.permissions.map((perm) => (
                    <span
                      key={perm}
                      className={`plugin__perm${p.approved.includes(perm) ? "" : " plugin__perm--ask"}`}
                      title={PERMISSION_LABEL[perm]}
                    >
                      {perm}
                    </span>
                  ))}
                  {p.network.length > 0 && (
                    <span
                      className="plugin__perm"
                      title="Endereços que ele pode chamar"
                    >
                      {p.network.join(", ")}
                    </span>
                  )}
                  {p.themes.length > 0 && (
                    <span className="plugin__perm">
                      {p.themes.length === 1
                        ? "1 tema"
                        : `${p.themes.length} temas`}
                    </span>
                  )}
                </div>
              </div>
              <button
                role="switch"
                aria-checked={p.enabled}
                aria-label={`${p.enabled ? "Desligar" : "Ligar"} ${p.name}`}
                className={`switch${p.enabled ? " is-on" : ""}`}
                disabled={!!p.error}
                onClick={() => {
                  if (p.enabled) toggle(p, false);
                  else if (p.permissions.length) setAsking(p);
                  else toggle(p, true);
                }}
              >
                <span />
              </button>
            </div>
          ))}
          <p className="plugins__hint">
            Plugins rodam isolados: sem rede, sem acesso aos seus arquivos e sem
            acesso ao Hydra. Só fazem o que cada permissão libera. Se o plugin
            passar a pedir uma permissão, um endereço ou uma variável nova, ele
            fica desligado até você aprovar de novo.
          </p>
        </div>
        {asking && (
          <div className="req__overlay" onMouseDown={() => setAsking(null)}>
            <div
              className="req__confirm"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <h3>Ligar {asking.name}?</h3>
              <p>Este plugin pede permissão para:</p>
              <ul className="plugins__asklist">
                {asking.permissions.map((perm) => (
                  <li key={perm}>
                    <b>{perm}</b>: {PERMISSION_LABEL[perm] ?? perm}
                    {perm === "rede" && (
                      <code className="plugins__scope">
                        {asking.network.join(", ")}
                      </code>
                    )}
                    {perm === "ambiente" && (
                      <code className="plugins__scope">
                        {Object.entries(asking.env)
                          .map(([k, v]) => `${k}=${v}`)
                          .join("  ")}
                      </code>
                    )}
                  </li>
                ))}
              </ul>
              <div className="req__confirm-actions">
                <button className="row-btn" onClick={() => setAsking(null)}>
                  Cancelar
                </button>
                <button
                  className="row-btn row-btn--danger"
                  autoFocus
                  onClick={() => toggle(asking, true)}
                >
                  Permitir e ligar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
