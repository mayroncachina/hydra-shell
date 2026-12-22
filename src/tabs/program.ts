// SPDX-License-Identifier: GPL-3.0-or-later
// Programa em primeiro plano, pelo título que o terminal recebe (o Windows põe o caminho do
// .exe que está rodando; vim, htop e companhia escrevem o próprio nome).

/** Nome do programa (como aparece no título) → id do ícone em ShellIcon. */
const PROGRAMS: Record<string, string> = {
  vim: "vim",
  vi: "vim",
  gvim: "vim",
  nvim: "neovim",
  emacs: "emacs",
  git: "git",
  lazygit: "git",
  tig: "git",
  docker: "docker",
  "docker-compose": "docker",
  lazydocker: "docker",
  podman: "docker",
  kubectl: "kubernetes",
  k9s: "kubernetes",
  helm: "kubernetes",
  python: "python",
  python3: "python",
  ipython: "python",
  py: "python",
  node: "node",
  npm: "node",
  npx: "node",
  pnpm: "node",
  yarn: "node",
  deno: "deno",
  bun: "bun",
  psql: "postgres",
  pgcli: "postgres",
  mysql: "mysql",
  mariadb: "mysql",
  "redis-cli": "redis",
  mongosh: "mongodb",
  mongo: "mongodb",
  sqlite3: "sqlite",
  htop: "monitor",
  btop: "monitor",
  top: "monitor",
  btm: "monitor",
  glances: "monitor",
  tmux: "tmux",
  cargo: "rust",
  go: "go",
  php: "php",
  ruby: "ruby",
  irb: "ruby",
  lua: "lua",
  nginx: "nginx",
};

/** Id do ícone do programa que o título indica, ou null (shell parado no prompt). */
export function programOf(title: string): string | null {
  const t = title.trim();
  if (!t) return null;
  // "arquivo.txt (~/src) - VIM", "arquivo - NVIM"
  const vimSuffix = /\s-\s(N?VIM)\d*$/i.exec(t);
  if (vimSuffix) return vimSuffix[1].toLowerCase() === "nvim" ? "neovim" : "vim";
  // "C:\WINDOWS\system32\cmd.exe - vim  arquivo.txt": vale o que vem depois do " - ".
  // "& \"C:\\...\\node.exe\" -e …" (PowerShell) e aspas em volta do caminho.
  const parts = t.replace(/^&\s*/, "").replace(/^"([^"]+)"/, "$1").split(" - ");
  const candidates = [parts[parts.length - 1], parts[0]];
  for (const part of candidates) {
    // Um caminho com espaços ("C:\Program Files\Vim\vim.exe") vai até o .exe.
    const exe = /^(.*?)\.(exe|cmd|bat|com)\b/i.exec(part.trim());
    const first = exe ? exe[1] : (part.trim().split(/\s+/)[0] ?? "");
    const base = first
      .split(/[\\/]/)
      .pop()!
      .replace(/\.(exe|cmd|bat|com)$/i, "")
      .replace(/^sudo$/, "")
      .toLowerCase();
    if (base && PROGRAMS[base]) return PROGRAMS[base];
    // "sudo htop"
    if (first.toLowerCase() === "sudo") {
      const next = part.trim().split(/\s+/)[1]?.toLowerCase() ?? "";
      if (PROGRAMS[next]) return PROGRAMS[next];
    }
  }
  return null;
}
