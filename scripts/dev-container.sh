#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Roda um comando no ambiente de build Linux, numa cópia do projeto, sem tocar no
# node_modules nem em nada fora de volumes do Docker. Ex.: scripts/dev-container.sh 'npm run build'
set -euo pipefail
cd "$(dirname "$0")/.."
docker image inspect hydra-shell-dev >/dev/null 2>&1 || docker build -t hydra-shell-dev -f docker/dev.Dockerfile docker
mkdir -p "${HYDRA_OUT:=$PWD/target/container}"
docker run --rm --init \
  -v "$PWD":/src:ro -v hydra-shell-work:/work -v hydra-shell-cargo:/usr/local/cargo/registry \
  -v "$HYDRA_OUT":/out -w /work hydra-shell-dev bash -euo pipefail -c '
    find /work -mindepth 1 -maxdepth 1 ! -name node_modules ! -name target -exec rm -rf {} +
    tar -C /src --exclude=./node_modules --exclude=./target --exclude=./dist --exclude=./.git -cf - . | tar -C /work -xf -
    if [ ! -f node_modules/.stamp ] || ! cmp -s package-lock.json node_modules/.stamp; then
      npm ci --no-audit --no-fund >/dev/null && cp package-lock.json node_modules/.stamp
    fi
    '"${1:?informe o comando}"
