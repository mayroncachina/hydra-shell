#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Roda dentro do container (ver smoke.sh): usa o app como uma pessoa e fotografa.
set -euo pipefail
export HYDRA_SHELL_HOME=/tmp/hydra-home WEBKIT_DISABLE_COMPOSITING_MODE=1 SHELL=/bin/bash
/work/target/debug/hydra-shell >/out/app.log 2>&1 &
app=$!
trap 'kill $app 2>/dev/null || true' EXIT
shot() { sleep "${2:-1.5}"; import -window root "/out/$1.png"; }
key() { xdotool key --delay 80 "$@"; sleep 0.5; }
typed() { xdotool type --delay 25 "$1"; sleep 0.3; }
go() { key ctrl+shift+p; typed "$1"; key Return; }
sleep 6
shot 01-boas-vindas
key Escape
typed 'echo hydra-ok'; key Return; typed 'false'; key Return
shot 02-terminal 2
key ctrl+k; shot 03-atalhos
key Escape
key alt+shift+equal; sleep 2; typed 'ls /'; key Return
shot 04-dividido
go 'Ir para Containers'; shot 05-containers 3
go 'Ir para Requisi'; shot 06-requisicoes
go 'Ir para Configura'; shot 07-configuracoes
go 'Ir para Hist'; shot 08-historico
go 'Nova conex'; shot 09-nova-conexao
kill -0 $app && echo "app continua de pé"
