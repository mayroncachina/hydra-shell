// SPDX-License-Identifier: GPL-3.0-or-later

// Evita a janela de console extra no Windows na versão de release. Não remover.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    hydra_shell_lib::run()
}
