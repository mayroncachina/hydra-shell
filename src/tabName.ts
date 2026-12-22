// SPDX-License-Identifier: GPL-3.0-or-later
// Nome personalizado da aba: o texto com variáveis ({usuario}, {host}, {pasta},
// {programa}, {so}) vira o título, e o título que o programa manda fica guardado à parte.
import type { Tab } from "./components/TabBar";
import { iconName } from "./components/ShellIcon";

export const NAME_VARIABLES = ["{usuario}", "{host}", "{pasta}", "{programa}", "{so}"];

let localUser = "";
/** Usuário deste computador, para o {usuario} das abas locais. */
export function setLocalUser(user: string) {
  localUser = user;
}

/** Pasta no título que o shell manda ("deploy@api: ~/apps", "C:\Users\ana"). */
function folderFrom(title: string): string {
  const after = /^[^\s:]+@[^\s:]+:\s*(.+)$/.exec(title);
  if (after) return after[1].trim();
  if (/^([A-Za-z]:\\|~|\/)/.test(title)) return title.trim();
  return "";
}

/** Programa no título ("vim arquivo.txt" → "vim"); vazio se o título é só onde o shell está. */
function programFrom(title: string): string {
  if (!title || folderFrom(title)) return "";
  return title.trim().split(/\s+/)[0];
}

export function nameVariables(tab: Tab): Record<string, string> {
  const auto = tab.autoTitle ?? tab.title;
  return {
    usuario: tab.ssh?.user || localUser,
    host: tab.ssh?.host || (tab.docker ? "container" : "local"),
    pasta: folderFrom(auto),
    programa: programFrom(auto),
    so: iconName(tab.osIcon ?? tab.icon),
  };
}

export function expandName(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(usuario|host|pasta|programa|so)\}/g, (_, v: string) => vars[v] ?? "").trim();
}

/**
 * O título que a aba mostra. Sem nome próprio, é o que o programa mandou. Com nome,
 * é o nome; se o programa puder mudar o título, vale o que ele mandar depois.
 */
export function withName(tab: Tab): Tab {
  if (!tab.name) return tab;
  const auto = tab.autoTitle ?? tab.title;
  const programWins = tab.allowTitle && auto !== tab.nameBase;
  const title = programWins ? auto : expandName(tab.name, nameVariables(tab)) || auto;
  return { ...tab, autoTitle: auto, title };
}
