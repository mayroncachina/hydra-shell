#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Cria um container descartável, testa o módulo Docker nele e o remove.
set -euo pipefail
cd "$(dirname "$0")/.."
name="hydra-docker-test-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker run -d --init --name "$name" --label dev.hydrashell.test=1 -e API_TOKEN=nao-mostrar alpine:latest \
  sh -c 'echo hydra-log; exec sleep 300' >/dev/null
HYDRA_TEST_CONTAINER="$name" cargo test -p hydra-core --test docker_integration -- --ignored "$@"
