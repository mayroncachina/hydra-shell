// SPDX-License-Identifier: GPL-3.0-or-later
// Converte teclas do navegador no mesmo formato que o núcleo normaliza.

const CODES: Record<string, string> = {
  Equal: "=", Minus: "-", Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'",
  BracketLeft: "[", BracketRight: "]", Backslash: "\\", Backquote: "`", Space: "Espaco",
  ArrowUp: "Cima", ArrowDown: "Baixo", ArrowLeft: "Esquerda", ArrowRight: "Direita",
  Escape: "Esc", NumpadEnter: "Enter",
};

export interface KeyLike {
  key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean;
}

export function comboOf(e: KeyLike): string {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(e.key)) return "";
  let key = CODES[e.code] ?? e.key;
  if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^[a-z]$/i.test(e.key)) key = e.key.toUpperCase();
  else if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.metaKey)) key = e.code.slice(3);
  const parts = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Cmd", key];
  return parts.filter(Boolean).join("+");
}

/** "Ctrl+1…9" e "Alt+Setas" valem por várias combinações. */
export function expand(combo: string): string[] {
  const range = combo.match(/^(.*\+)(\d)…(\d)$/);
  if (range) {
    const [, prefix, from, to] = range;
    return Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => `${prefix}${Number(from) + i}`);
  }
  if (combo.endsWith("+Setas")) {
    const prefix = combo.slice(0, -"Setas".length);
    return ["Cima", "Baixo", "Esquerda", "Direita"].map((d) => prefix + d);
  }
  return [combo];
}

export function lookup(bindings: Record<string, string[]>): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const [action, combos] of Object.entries(bindings)) {
    for (const combo of combos.flatMap(expand)) {
      map.set(combo, [...(map.get(combo) ?? []), action]);
    }
  }
  return map;
}

/** Byte de controle que o shell receberia (Ctrl+K = \x0b). */
export function controlByte(combo: string): string | null {
  const m = combo.match(/^Ctrl\+([A-Z])$/);
  return m ? String.fromCharCode(m[1].charCodeAt(0) - 64) : null;
}

export const ACTION_LABELS: Record<string, string> = {
  "aba.nova": "Nova aba", "aba.fechar": "Fechar aba", "aba.proxima": "Próxima aba", "aba.anterior": "Aba anterior",
  "aba.ir_para": "Ir para a aba 1–9", "aba.reabrir_fechada": "Reabrir aba fechada", "aba.renomear": "Personalizar sessão",
  "painel.dividir_lado": "Dividir lado a lado", "painel.dividir_baixo": "Dividir em cima/embaixo", "painel.foco": "Mover o foco",
  "painel.redimensionar": "Redimensionar painel", "painel.maximizar": "Maximizar painel", "painel.fechar": "Fechar painel",
  "terminal.copiar": "Copiar", "terminal.colar": "Colar", "terminal.buscar": "Buscar no terminal", "terminal.limpar": "Limpar tela",
  "terminal.fonte_maior": "Aumentar fonte", "terminal.fonte_menor": "Diminuir fonte", "terminal.fonte_padrao": "Fonte padrão",
  "terminal.rolar_cima": "Rolar para cima", "terminal.rolar_baixo": "Rolar para baixo",
  "ssh.nova_conexao": "Nova conexão SSH", "ssh.conexao_rapida": "Conexão rápida", "ssh.sftp": "Arquivos (SFTP)", "ssh.reconectar": "Reconectar",
  "docker.painel": "Containers", "docker.shell": "Shell no container", "docker.logs": "Logs do container",
  "req.painel": "Requisições", "req.ambiente": "Escolher ambiente", "busca.abrir": "Busca inteligente",
  "req.enviar": "Enviar requisição", "req.cancelar": "Cancelar envio", "req.salvar": "Salvar requisição", "req.nova": "Nova requisição",
  "req.renomear": "Renomear requisição", "req.duplicar": "Duplicar requisição",
  "app.atalhos": "Lista de atalhos", "app.paleta": "Paleta de comandos", "app.configuracoes": "Configurações",
  "app.barra_lateral": "Mostrar/ocultar barra lateral", "app.tela_cheia": "Tela cheia", "app.sobre": "Sobre",
};
