# SPDX-License-Identifier: GPL-3.0-or-later
# Ativa o ambiente do Hydra Shell só no terminal atual (Linux/macOS).
# Uso (na raiz do projeto):  source scripts/ambiente.sh
_hs_raiz="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
_hs_tools="$_hs_raiz/.tools"
if [ ! -x "$_hs_tools/node/bin/node" ]; then
  echo "Ferramentas não encontradas em $_hs_tools. Rode ./scripts/instalar-ambiente.sh antes." >&2
  return 1 2>/dev/null || exit 1
fi
export RUSTUP_HOME="$_hs_tools/rustup" CARGO_HOME="$_hs_tools/cargo"
export npm_config_cache="$_hs_tools/npm-cache" npm_config_prefix="$_hs_tools/npm-global"
export PATH="$_hs_tools/node/bin:$_hs_tools/npm-global/bin:$CARGO_HOME/bin:$_hs_raiz/node_modules/.bin:$PATH"
echo "Hydra Shell: ambiente ativo neste terminal"
echo "  node  $(node --version)"
echo "  rustc $(rustc --version | sed 's/^rustc //')"
unset _hs_raiz _hs_tools
