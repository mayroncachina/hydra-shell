// SPDX-License-Identifier: GPL-3.0-or-later
// O que cada atalho (e item da paleta) faz.
import { core, system } from "../core";
import { sessionsOf } from "../lib/panes";
import { useApp } from "../store/app";
import { applyOptions, ensureTerminal } from "../terminal/engine";

const activeTab = () => {
  const s = useApp.getState();
  return s.tabs.find((t) => t.id === s.activeTab);
};
const focused = () => {
  const tab = activeTab();
  return tab && useApp.getState().view === "terminal" ? tab.focus : undefined;
};

/** Fecha direto se a aba está parada; com algo ativo, pede confirmação na própria aba. */
export async function requestClose(id: string) {
  const app = useApp.getState();
  const tab = app.tabs.find((t) => t.id === id);
  if (!tab) return;
  if (app.config?.terminal.confirmar_fechar_aba !== false) {
    const busy = await Promise.all(
      sessionsOf(tab.root).map(async (s) =>
        app.sessions[s]?.status === "ready" && (app.sessions[s].running || (await core.isBusy(s).catch(() => false))),
      ),
    );
    if (busy.some(Boolean)) {
      useApp.setState({ closing: id, activeTab: id, view: "terminal" });
      return;
    }
  }
  app.closeTab(id);
}

function cycle(step: number) {
  const { tabs, activeTab } = useApp.getState();
  if (!tabs.length) return;
  const index = tabs.findIndex((t) => t.id === activeTab);
  useApp.setState({ activeTab: tabs[(index + step + tabs.length) % tabs.length].id, view: "terminal" });
}

function zoom(delta: number | null) {
  void useApp.getState()
    .saveConfig((c) => {
      c.aparencia.tamanho_fonte = delta === null ? 13 : Math.min(32, Math.max(8, c.aparencia.tamanho_fonte + delta));
    })
    .then(() => applyOptions());
}

/** Devolve `false` quando a ação não se aplica agora (a tecla segue para quem tem o foco). */
export function runAction(action: string, combo = ""): boolean {
  const app = useApp.getState();
  const tab = activeTab();
  const pane = focused();
  const term = pane ? ensureTerminal(pane).term : undefined;
  const direction = combo.split("+").pop();
  const defaultProfile = app.config?.terminal.perfil_padrao || app.profiles[0]?.id || "";
  switch (action) {
    case "aba.nova": app.openTab({ kind: "local", profile: defaultProfile }); return true;
    case "aba.fechar": if (!tab || app.view !== "terminal") return false; void requestClose(tab.id); return true;
    case "aba.proxima": cycle(1); return true;
    case "aba.anterior": cycle(-1); return true;
    case "aba.ir_para": {
      const target = app.tabs[Number(direction) - 1];
      if (target) useApp.setState({ activeTab: target.id, view: "terminal" });
      return true;
    }
    case "aba.reabrir_fechada": app.reopen(); return true;
    case "aba.renomear": if (!tab || app.view !== "terminal") return false; app.show({ type: "customize", tab: tab.id }); return true;
    case "painel.dividir_lado": app.splitPane("row"); return true;
    case "painel.dividir_baixo": app.splitPane("column"); return true;
    case "painel.foco": {
      if (!tab) return false;
      const list = sessionsOf(tab.root);
      const step = direction === "Esquerda" || direction === "Cima" ? -1 : 1;
      app.focusPane(list[(list.indexOf(tab.focus) + step + list.length) % list.length]);
      return true;
    }
    case "painel.redimensionar": {
      const dir = direction === "Esquerda" || direction === "Direita" ? "row" : "column";
      app.resizePane(dir, direction === "Esquerda" || direction === "Cima" ? -0.05 : 0.05);
      return true;
    }
    case "painel.maximizar": if (!tab) return false; app.updateTab(tab.id, { maximized: !tab.maximized }); return true;
    case "painel.fechar": if (!pane) return false; app.closePane(pane); return true;
    case "terminal.copiar": if (!term?.hasSelection()) return false; void system.copy(term.getSelection()); return true;
    case "terminal.colar": if (!term) return false; void system.paste().then((t) => t && term.paste(t)); return true;
    case "terminal.buscar": if (!pane) return false; ensureTerminal(pane).element.dispatchEvent(new Event("hydra-search")); return true;
    case "terminal.limpar": if (!term) return false; term.clear(); return true;
    case "terminal.fonte_maior": zoom(1); return true;
    case "terminal.fonte_menor": zoom(-1); return true;
    case "terminal.fonte_padrao": zoom(null); return true;
    case "terminal.rolar_cima": if (!term) return false; term.scrollPages(-1); return true;
    case "terminal.rolar_baixo": if (!term) return false; term.scrollPages(1); return true;
    case "ssh.nova_conexao": app.show({ type: "host" }); return true;
    case "ssh.conexao_rapida": app.show({ type: "quick" }); return true;
    case "ssh.sftp": app.setView("sftp"); return true;
    case "ssh.reconectar": if (!pane) return false; app.reconnect(pane); return true;
    case "docker.painel": case "docker.logs": case "docker.shell": app.setView("containers"); return true;
    case "req.painel": app.setView("requests"); return true;
    case "busca.abrir": app.setView("search"); return true;
    case "app.atalhos": app.show({ type: "shortcuts" }); return true;
    case "app.paleta": app.show({ type: "palette" }); return true;
    case "app.configuracoes": app.setView("settings"); return true;
    case "app.barra_lateral": useApp.setState({ sidebar: !app.sidebar }); return true;
    case "app.tela_cheia": void system.toggleFullscreen(); return true;
    case "app.sobre": app.show({ type: "about" }); return true;
    default: return false;
  }
}
