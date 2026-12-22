// SPDX-License-Identifier: GPL-3.0-or-later
// Configurações › Sobre o Hydra Shell, como em docs/telas/Sobre.webp.
import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { aboutInfo, checkUpdates, diagnostics, openConfigFolder, type AboutInfo, type UpdateCheck } from "../core";
import { installUpdate } from "../core/about";
import banner from "../assets/marca/hydra-shell-term.svg";
import "./AboutSection.css";

const CREDITS: [string, string][] = [
  ["Tauri", "MIT / Apache-2.0"],
  ["xterm.js", "MIT"],
  ["russh", "Apache-2.0"],
  ["portable-pty", "MIT"],
  ["React", "MIT"],
  ["serialport", "MPL-2.0"],
  ["SDK da Anthropic", "Apache-2.0"],
  ["Simple Icons (ícones de sistemas)", "CC0"],
  ["JetBrains Mono e Inter", "OFL"],
];

export function AboutSection({ onShortcuts }: { onShortcuts: () => void }) {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [update, setUpdate] = useState<UpdateCheck | { error: string } | "verificando" | null>(null);
  const [copied, setCopied] = useState(false);
  /** Instalando: quanto já baixou (0 a 1), ou null quando não se sabe o tamanho. */
  const [installing, setInstalling] = useState<number | null | false>(false);
  const install = () => {
    setInstalling(null);
    installUpdate((p) => setInstalling(p.total ? p.received / p.total : null)).catch((e) => {
      setInstalling(false);
      setUpdate({ error: String(e) });
    });
  };

  useEffect(() => {
    void aboutInfo().then(setInfo);
  }, []);

  const repo = info ? `https://github.com/${info.repository}` : "";
  const check = () => {
    setUpdate("verificando");
    checkUpdates()
      .then(setUpdate)
      .catch((e) => setUpdate({ error: String(e) }));
  };
  const copy = () => {
    if (!info) return;
    void writeText(diagnostics(info)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="about">
      <div className="about__banner">
        <img src={banner} alt="Hydra Shell" />
      </div>

      <section className="config__card about__facts">
        <Fact label="Versão" value={info ? `${info.version} · canal ${info.channel}` : "…"} />
        <Fact label="Sistema" value={info ? `${info.os} · ${info.arch}` : "…"} />
        <Fact label="Base" value={info ? `Tauri ${info.tauri} · Rust` : "…"} />
        <Fact label="Motor de interface" value={info ? `WebView ${info.webview}` : "…"} />
        <div className="about__fact">
          <small>Configuração</small>
          <button className="about__link-mono" onClick={() => void openConfigFolder()} title="Abrir a pasta">
            {info?.configDir ?? "…"}
          </button>
        </div>
        <Fact label="Licença" value="GPL-3.0-or-later" />
      </section>

      <div className="about__actions">
        <button className="dialog__button dialog__button--danger" disabled={update === "verificando"} onClick={check}>
          {update === "verificando" ? "Verificando…" : "Verificar atualizações"}
        </button>
        <span className="about__status" role="status">
          {update && update !== "verificando" && "error" in update && (
            <span className="about__status--fail">● {update.error}</span>
          )}
          {update && update !== "verificando" && "message" in update && (
            <span className={update.newer ? "about__status--new" : "about__status--ok"}>
              ● {update.message}{" "}
              {update.newer && update.installable && installing === false && (
                <button className="link-btn" onClick={install}>
                  Instalar e reiniciar
                </button>
              )}
              {installing !== false &&
                (installing === null ? "Baixando…" : `Baixando… ${Math.round(installing * 100)}%`)}
              {update.newer && !update.installable && (
                <button className="link-btn" onClick={() => void openUrl(update.url)}>
                  Baixar
                </button>
              )}
            </span>
          )}
        </span>
        <button className="dialog__button" disabled={!info} onClick={copy}>
          {copied ? "Copiado" : "Copiar informações de diagnóstico"}
        </button>
      </div>

      <nav className="about__links">
        <button className="link-btn" disabled={!info} onClick={() => void openUrl(`${repo}/releases`)}>
          Notas da versão
        </button>
        <button className="link-btn" disabled={!info} onClick={() => void openUrl(repo)}>
          Código-fonte
        </button>
        <button className="link-btn" disabled={!info} onClick={() => void openUrl(`${repo}/issues/new`)}>
          Relatar um problema
        </button>
        <button className="link-btn" onClick={onShortcuts}>
          Atalhos de teclado
        </button>
      </nav>

      <section className="about__credits">
        <h3>Feito com</h3>
        <ul>
          {CREDITS.map(([name, license]) => (
            <li key={name}>
              {name} <small>{license}</small>
            </li>
          ))}
        </ul>
        <p className="config__hint">
          Logos de sistemas operacionais pertencem aos seus donos e aparecem só para identificar o sistema.
        </p>
      </section>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="about__fact">
      <small>{label}</small>
      <span>{value}</span>
    </div>
  );
}
