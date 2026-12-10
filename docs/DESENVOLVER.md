# Desenvolver

## Rodar no seu sistema
Instale Rust, Node 22 e as bibliotecas do Tauri (ver [`COMECAR.md`](COMECAR.md) §1).

```bash
npm install
npm run tauri dev      # abre o app com recarga
npm run tauri build    # instalador do sistema atual
```

No Linux, compilar com a busca por significado exige glibc 2.38 ou mais nova (Ubuntu 24.04,
Debian 13). Em sistemas mais antigos: `cargo build -p hydra-shell --no-default-features --features tauri/custom-protocol`.

Rodando no Windows e no WSL na mesma pasta: o `node_modules` é de um sistema só. Instale de novo
ao trocar, ou use o container abaixo.

## Compilar no Linux sem instalar nada (Docker)
`scripts/dev-container.sh` copia o projeto para um volume do Docker e roda o comando lá:

```bash
./scripts/dev-container.sh 'npm run build && cargo clippy --workspace --all-targets -- -D warnings'
```

## Testes

| Comando | O que cobre |
|---|---|
| `npm run typecheck && npm test` | Interface: tipos, atalhos, painéis, texto |
| `cargo test` | Núcleo e banco (sem rede) |
| `./scripts/test-ssh.sh` | SSH, SFTP, túneis, salto e HTTP por SSH, num servidor de teste em Docker |
| `./scripts/test-docker.sh` | Docker, só num container descartável criado pelo teste |
| `cargo test -p hydra-store --features local-model -- --include-ignored` | Busca por significado (baixa o modelo, ~460 MB) |
| `./scripts/smoke.sh` | Abre o app numa tela virtual dentro do container e salva capturas |

## Onde fica cada coisa

| Pasta | Conteúdo |
|---|---|
| `crates/hydra-core` | Terminal, SSH, Docker, HTTP, cofre, configuração (sem interface) |
| `crates/hydra-store` | Histórico e busca (SQLite + sqlite-vec) |
| `src-tauri` | Comandos que a interface chama |
| `src/core` | Única parte da interface que fala com o Tauri |
| `src/components`, `src/screens` | Telas em React |
| `src/terminal` | xterm.js e plugins |
| `src/lib` | Funções puras com testes |

Os dados do app ficam em `~/.config/hydra-shell` (Linux), `%APPDATA%\HydraShell` (Windows)
ou `~/Library/Application Support/HydraShell` (macOS). `HYDRA_SHELL_HOME` troca a pasta,
útil para testar sem mexer na sua configuração.
