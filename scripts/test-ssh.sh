#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Sobe o sshd de teste, roda os testes de integração e remove o container.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
name="hydra-sshd-test-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
ssh-keygen -q -t ed25519 -N '' -f "$work/key"
docker build -q -t hydra-sshd-test docker/sshd-test >/dev/null
docker run -d --name "$name" -p 127.0.0.1::22 -e HYDRA_TEST_PUBKEY="$(cat "$work/key.pub")" hydra-sshd-test >/dev/null
port=$(docker port "$name" 22 | head -n1 | sed 's/.*://')
for _ in $(seq 50); do (exec 3<>/dev/tcp/127.0.0.1/"$port" && read -t1 -u3 banner && [[ $banner == SSH* ]]) 2>/dev/null && break; sleep 0.2; done
HYDRA_SSH_PORT="$port" HYDRA_SSH_KEY="$work/key" cargo test -p hydra-core --test ssh_integration -- --ignored "$@"
