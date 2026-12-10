// SPDX-License-Identifier: GPL-3.0-or-later
//! Núcleo do Hydra Shell. Tudo aqui é testável sem interface gráfica.

pub mod config;
pub mod docker;
pub mod hosts;
pub mod http;
pub mod keymap;
pub mod osinfo;
pub mod paths;
pub mod plugins;
pub mod profiles;
pub mod pty;
pub mod recording;
pub mod shell_integration;
pub mod snippets;
pub mod ssh;
pub mod sync;
pub mod vault;
