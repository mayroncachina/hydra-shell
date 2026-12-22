// SPDX-License-Identifier: GPL-3.0-or-later
// Barra de status embaixo: conexões, aba ativa e atalhos.
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import type { Tab } from "./TabBar";
import "./Frame.css";

interface Props {
  tabs: Tab[];
  tunnels: number;
  recording: number;
  active: Tab | null;
  paletteHint?: string;
  onPalette: () => void;
  shortcutsHint: string;
  onShortcuts: () => void;
  onAbout: () => void;
}

export function StatusBar({
  tabs,
  tunnels,
  recording,
  active,
  paletteHint,
  onPalette,
  shortcutsHint,
  onShortcuts,
  onAbout,
}: Props) {
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => {});
  }, []);
  const ssh = tabs.filter((t) => t.ssh);
  const connected = ssh.filter((t) => t.status === "conectado").length;
  const pending = ssh.filter((t) => t.status === "conectando" || t.status === "reconectando").length;
  const docker = tabs.filter((t) => t.docker).length;
  const serial = tabs.filter((t) => t.serial).length;
  const local = tabs.length - ssh.length - docker - serial;
  return (
    <footer className="statusbar">
      {connected > 0 && (
        <span className="statusbar__ok">
          ● {connected} SSH {connected === 1 ? "conectado" : "conectados"}
        </span>
      )}
      {recording > 0 && (
        <span className="statusbar__rec">{recording === 1 ? "gravando 1 aba" : `gravando ${recording} abas`}</span>
      )}
      {serial > 0 && <span>{serial === 1 ? "1 porta serial" : `${serial} portas seriais`}</span>}
      {tunnels > 0 && <span>{tunnels === 1 ? "1 túnel ativo" : `${tunnels} túneis ativos`}</span>}
      {pending > 0 && <span className="statusbar__warn">◌ {pending} conectando</span>}
      {local > 0 && <span>{local === 1 ? "1 terminal local" : `${local} terminais locais`}</span>}
      {docker > 0 && <span>{docker === 1 ? "1 aba de container" : `${docker} abas de container`}</span>}
      {active && <span className="statusbar__active">{active.title}</span>}
      <span>UTF-8</span>
      <span className="statusbar__spacer" />
      <button className="statusbar__link" onClick={onPalette}>
        Comandos {paletteHint && <kbd>{paletteHint}</kbd>}
      </button>
      <button className="statusbar__link" onClick={onShortcuts}>
        Atalhos {shortcutsHint && <kbd>{shortcutsHint}</kbd>}
      </button>
      <button className="statusbar__link" onClick={onAbout}>
        Hydra Shell {version}
      </button>
    </footer>
  );
}
