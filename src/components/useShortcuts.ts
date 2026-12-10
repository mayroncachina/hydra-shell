// SPDX-License-Identifier: GPL-3.0-or-later
import { useEffect } from "react";
import { comboOf, controlByte, lookup } from "../lib/keys";
import { useApp } from "../store/app";
import { sendInput } from "../terminal/engine";
import { runAction } from "./actions";

export function useShortcuts() {
  const keymap = useApp((s) => s.keymap);
  useEffect(() => {
    if (!keymap) return;
    const map = lookup(keymap.bindings);
    const handler = (e: KeyboardEvent) => {
      const app = useApp.getState();
      const combo = comboOf(e);
      if (!combo) return;
      const consume = () => { e.preventDefault(); e.stopPropagation(); };
      const tab = app.tabs.find((t) => t.id === app.activeTab);

      if (app.closing) {
        consume();
        const closing = app.tabs.find((t) => t.id === app.closing);
        if (combo === "Enter") app.closeTab(app.closing);
        else {
          // o mesmo atalho de novo entrega a tecla ao shell
          const byte = controlByte(combo);
          if (byte && closing && map.get(combo)?.includes("aba.fechar")) sendInput(closing.focus, byte);
          useApp.setState({ closing: null });
        }
        return;
      }
      if (app.dialog) {
        const byte = controlByte(combo);
        if (app.dialog.type === "shortcuts" && map.get(combo)?.includes("app.atalhos")) {
          consume();
          app.show(null);
          if (byte && tab) sendInput(tab.focus, byte);
        }
        return;
      }
      const target = e.target as HTMLElement;
      const inTerminal = !!target.closest?.(".xterm");
      const typing = !inTerminal && !!target.closest?.("input, textarea, select");
      const macro = keymap.macros.find((m) => m.teclas === combo);
      if (macro && tab && app.view === "terminal") {
        const session = app.sessions[tab.focus];
        const scope = session.target.kind === "ssh" ? `host:${session.target.host}` : session.target.kind === "local" ? `perfil:${session.target.profile}` : "";
        if (!macro.so_em.length || macro.so_em.includes(scope)) {
          consume();
          sendInput(tab.focus, macro.enviar.replace(/\n/g, "\r"));
          return;
        }
      }
      // atalhos de Requisições só valem naquela tela (e são tratados por ela)
      const action = map.get(combo)?.find((a) => !a.startsWith("req.") || a === "req.painel");
      if (!action) return;
      if (typing && !/Ctrl|Cmd|F\d/.test(combo)) return;
      if (typing && action.startsWith("terminal.")) return;
      if (app.view === "requests" && map.get(combo)!.some((a) => a.startsWith("req.") && a !== "req.painel")) return;
      if (runAction(action, combo)) consume();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [keymap]);
}
