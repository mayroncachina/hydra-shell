// SPDX-License-Identifier: GPL-3.0-or-later
// Separa o prompt do comando numa linha do terminal ("PS C:\> dir", "root@srv:~# ls").
// Sem um prompt reconhecível, a linha não é tratada como comando (ex.: pedido de senha).

const PROMPTS = [
  /^PS [^\n]*?> /, // PowerShell
  /^[A-Za-z]:\\[^>]*>/, // cmd
  /^.{0,160}?[$#%❯➜λ»] /, // bash, zsh, sh, fish e temas
];

export function splitPrompt(line: string): { prompt: string; command: string } | null {
  for (const re of PROMPTS) {
    const m = re.exec(line);
    if (m) return { prompt: m[0], command: line.slice(m[0].length).trimStart() };
  }
  return null;
}
