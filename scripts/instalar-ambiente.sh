#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Instala Node e Rust dentro de .tools/ no projeto (Linux x64), sem mexer no sistema.
# As bibliotecas do Tauri precisam ser instaladas no sistema, uma vez (Ubuntu/Debian):
#   sudo apt install -y build-essential pkg-config libwebkit2gtk-4.1-dev librsvg2-dev \
#     libxdo-dev libssl-dev libayatana-appindicator3-dev
#
# Uso (na raiz do projeto):  ./scripts/instalar-ambiente.sh
set -euo pipefail

VERSAO_NODE=v22.24.0
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="$RAIZ/.tools"
DL="$TOOLS/dl"
mkdir -p "$DL"

if [ ! -x "$TOOLS/node/bin/node" ]; then
  arq="node-$VERSAO_NODE-linux-x64.tar.xz"
  echo "Baixando Node $VERSAO_NODE..."
  curl -fsSL "https://nodejs.org/dist/$VERSAO_NODE/$arq" -o "$DL/$arq"
  esperado=$(curl -fsSL "https://nodejs.org/dist/$VERSAO_NODE/SHASUMS256.txt" | awk -v f="$arq" '$2==f {print $1}')
  echo "$esperado  $DL/$arq" | sha256sum -c -
  tar -xJf "$DL/$arq" -C "$TOOLS"
  mv "$TOOLS/node-$VERSAO_NODE-linux-x64" "$TOOLS/node"
fi

export RUSTUP_HOME="$TOOLS/rustup" CARGO_HOME="$TOOLS/cargo"
if [ ! -x "$CARGO_HOME/bin/cargo" ]; then
  base=https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu
  echo "Baixando rustup..."
  curl -fsSL "$base/rustup-init" -o "$DL/rustup-init"
  esperado=$(curl -fsSL "$base/rustup-init.sha256" | awk '{print $1}')
  echo "$esperado  $DL/rustup-init" | sha256sum -c -
  chmod +x "$DL/rustup-init"
  "$DL/rustup-init" -y --no-modify-path --profile minimal --default-toolchain stable -c rustfmt -c clippy
fi

echo
echo "Pronto. Para usar neste terminal:  source scripts/ambiente.sh"
