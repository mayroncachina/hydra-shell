#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Compila o app no container, abre numa tela virtual e salva capturas em target/container/.
set -euo pipefail
cd "$(dirname "$0")/.."
exec ./scripts/dev-container.sh '
  npm run build >/dev/null
  cargo build -p hydra-shell --features tauri/custom-protocol 2>&1 | tail -3
  cp /src/scripts/smoke-ui.sh /tmp/ui.sh
  xvfb-run -a -s "-screen 0 1280x800x24" bash /tmp/ui.sh'
