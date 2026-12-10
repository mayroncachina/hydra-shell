# Hydra Shell: instruções para o assistente

Leia antes de mexer: `docs/PLANEJAMENTO.md` (arquitetura e fases), `docs/COMECAR.md` (regras de código), `docs/DESENVOLVER.md` (comandos).

## Regras do código
- Todo arquivo de código começa com `// SPDX-License-Identifier: GPL-3.0-or-later`.
- Interface em português; nomes de funções e variáveis em inglês; comentários podem ser em português.
- Componentes React falam com o núcleo só por `src/core/`. Nunca importar `@tauri-apps/*` fora dela.
- Segredos ficam no Rust e no cofre do sistema. Nunca gravar senha ou token em arquivo, log ou índice de busca.
- Lógica fica em `crates/` (testável sem interface); `src-tauri/` só expõe comandos.
- `cargo fmt` e `cargo clippy` sem avisos; TypeScript em modo `strict`.
- Commits pequenos, mensagem curta em português, sem coautoria. Trabalhar na branch `DEV`.
