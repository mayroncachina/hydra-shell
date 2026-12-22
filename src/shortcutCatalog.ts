// SPDX-License-Identifier: GPL-3.0-or-later
// Nome e grupo de cada ação do atalhos.toml, para mostrar nas telas (lista rápida e Configurações).
import { isMac } from "./shortcuts";

export interface ActionInfo {
  id: string;
  label: string;
  group: string;
  /** Só vale com o foco numa tela (não vai para o shell). */
  context?: string;
}

const G = {
  abas: "Abas",
  paineis: "Painéis",
  terminal: "Terminal",
  ssh: "SSH",
  docker: "Docker",
  req: "Requisições e busca",
  app: "Aplicativo",
};

export const GROUPS = Object.values(G);

export const ACTIONS: ActionInfo[] = [
  { id: "aba.nova", label: "Nova aba", group: G.abas },
  { id: "aba.fechar", label: "Fechar aba", group: G.abas },
  { id: "aba.proxima", label: "Próxima aba", group: G.abas },
  { id: "aba.anterior", label: "Aba anterior", group: G.abas },
  { id: "aba.ir_para", label: "Ir para a aba 1–9", group: G.abas },
  { id: "aba.reabrir_fechada", label: "Reabrir aba fechada", group: G.abas },
  { id: "aba.renomear", label: "Renomear / personalizar", group: G.abas },
  { id: "painel.dividir_lado", label: "Dividir lado a lado", group: G.paineis },
  { id: "painel.dividir_baixo", label: "Dividir em cima / embaixo", group: G.paineis },
  { id: "painel.foco", label: "Mover o foco", group: G.paineis },
  { id: "painel.redimensionar", label: "Redimensionar", group: G.paineis },
  { id: "painel.maximizar", label: "Maximizar painel", group: G.paineis },
  { id: "painel.fechar", label: "Fechar painel", group: G.paineis },
  { id: "painel.broadcast", label: "Digitar em todos os painéis", group: G.paineis },
  { id: "terminal.copiar", label: "Copiar", group: G.terminal },
  { id: "terminal.colar", label: "Colar", group: G.terminal },
  { id: "terminal.buscar", label: "Buscar na tela", group: G.terminal },
  { id: "terminal.limpar", label: "Limpar a tela", group: G.terminal },
  { id: "terminal.fonte_maior", label: "Aumentar fonte", group: G.terminal },
  { id: "terminal.fonte_menor", label: "Diminuir fonte", group: G.terminal },
  { id: "terminal.fonte_padrao", label: "Fonte padrão", group: G.terminal },
  { id: "terminal.rolar_cima", label: "Rolar para cima", group: G.terminal },
  { id: "terminal.rolar_baixo", label: "Rolar para baixo", group: G.terminal },
  { id: "terminal.sugestao", label: "Aceitar sugestão do histórico", group: G.terminal },
  { id: "ssh.nova_conexao", label: "Nova conexão", group: G.ssh },
  { id: "ssh.conexao_rapida", label: "Conexão rápida (buscar host)", group: G.ssh },
  { id: "ssh.sftp", label: "Abrir SFTP ao lado", group: G.ssh },
  { id: "ssh.reconectar", label: "Reconectar", group: G.ssh },
  { id: "docker.painel", label: "Abrir containers", group: G.docker },
  { id: "docker.shell", label: "Shell no container", group: G.docker },
  { id: "docker.logs", label: "Logs do container", group: G.docker },
  { id: "req.painel", label: "Abrir Requisições", group: G.req },
  { id: "req.ambiente", label: "Trocar ambiente (depois 1, 2, 3)", group: G.req },
  { id: "busca.abrir", label: "Busca inteligente", group: G.req },
  { id: "req.enviar", label: "Enviar requisição", group: G.req, context: "em Requisições" },
  { id: "req.cancelar", label: "Cancelar envio", group: G.req, context: "em Requisições" },
  { id: "req.salvar", label: "Salvar requisição", group: G.req, context: "em Requisições" },
  { id: "req.nova", label: "Nova requisição", group: G.req, context: "em Requisições" },
  { id: "req.renomear", label: "Renomear requisição", group: G.req, context: "em Requisições" },
  { id: "req.duplicar", label: "Duplicar requisição", group: G.req, context: "em Requisições" },
  { id: "app.atalhos", label: "Lista de atalhos", group: G.app },
  { id: "app.paleta", label: "Paleta de comandos", group: G.app },
  { id: "app.historico", label: "Histórico de comandos", group: G.app },
  { id: "app.snippets", label: "Snippets", group: G.app },
  { id: "app.configuracoes", label: "Configurações", group: G.app },
  { id: "app.barra_lateral", label: "Mostrar / esconder a lateral", group: G.app },
  { id: "app.tela_cheia", label: "Tela cheia", group: G.app },
  { id: "app.sobre", label: "Sobre o Hydra Shell", group: G.app },
];

/** "Mod+T" como aparece neste sistema (ou no Mac, com `mac`). */
export function display(combo: string, mac = isMac): string {
  return combo.replace(/^Mod\+/, mac ? "⌘" : "Ctrl+Shift+").replace(/^Cmd\+/, "⌘");
}

/**
 * Ctrl + letra (sem Shift nem Alt) é do shell: Ctrl+W apaga palavra, Ctrl+K apaga até o fim…
 * Fora das telas de contexto, esse atalho tira a tecla do shell.
 */
export function shellConflict(combo: string): boolean {
  return /^Ctrl\+[A-Za-z]$/.test(combo.trim());
}
