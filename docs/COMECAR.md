# Hydra Shell: como começar o desenvolvimento

Guia prático para o primeiro dia de código. O plano completo está em [PLANEJAMENTO.md](PLANEJAMENTO.md).

---

## 1. Preparar a máquina

Situação conferida em 07/12/2026 nesta máquina (Ubuntu 24.04):

| Item | Situação | Precisa |
|---|---|---|
| git, gcc, build-essential, pkg-config, OpenSSL, GTK 3 | ✅ instalados | nada |
| Node.js | ⚠️ v18 (fora de suporte) | **Node 22 LTS**, porque o Vite atual exige Node 20.19 ou mais novo |
| Rust (rustup, cargo) | ❌ não instalado | instalar |
| WebKitGTK 4.1, librsvg, libsoup 3 | ❌ faltam | instalar (o Tauri usa no Linux) |

### Comandos (Linux / Ubuntu)

```bash
# Bibliotecas do Tauri
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev librsvg2-dev libxdo-dev libssl-dev libayatana-appindicator3-dev

# Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"

# Node 22 LTS (pelo nvm, sem mexer no Node do sistema)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.nvm/nvm.sh
nvm install 22 && nvm use 22

# Conferir
rustc --version && cargo --version && node --version
```

### Windows e macOS (para testar depois)
- **Windows:** Microsoft C++ Build Tools ("Desenvolvimento para desktop com C++"), Rust pelo `rustup-init.exe` e Node 22. O WebView2 já vem no Windows 10 e 11.
- **macOS:** `xcode-select --install`, Rust pelo rustup e Node 22.

Referência oficial: https://v2.tauri.app/start/prerequisites/

---

## 2. Criar o esqueleto

Rodar **na raiz desta pasta** (`novo-cmd/`), aproveitando README, LICENSE, docs e config que já existem:

```bash
npm create tauri-app@latest . -- --template react-ts --manager npm --identifier dev.hydrashell.app
```

Se o assistente reclamar de pasta não vazia, criar numa pasta temporária e mover `src/`, `src-tauri/`, `package.json`, `vite.config.ts`, `tsconfig*.json` e `index.html` para cá.

Depois:
- `src-tauri/tauri.conf.json`: `productName` "Hydra Shell", janela 1280×800 com `decorations: false`, e `titleBarStyle: "Overlay"` no macOS.
- Ícones do app: `npx tauri icon docs/marca/hydra-shell-icon.svg`. Se o SVG der problema, exportar antes para um PNG de 1024 px.
- `package.json` e `Cargo.toml`: `"license": "GPL-3.0-or-later"`.

---

## 3. Primeira entrega (MVP, semana 1)

Meta: **uma janela com abas abrindo o shell local**, já no visual da janela C.

- [x] Esqueleto Tauri 2 + React + TypeScript rodando (`npm run tauri dev`)
- [x] Tokens de cor da marca em `src/theme/` (ver PLANEJAMENTO, seção 2)
- [x] Barra de título própria: logo, busca (só visual), botões da janela, área arrastável
- [x] `src-tauri/src/pty.rs` com `portable-pty`: comandos `open_session`, `write`, `resize`, `close` e eventos `session://{id}/data` e `session://{id}/exit`
- [x] Componente de terminal com xterm.js + addons `fit` e `webgl` (com volta para canvas se o WebGL falhar)
- [x] Abas: nova, fechar com **Ctrl+W** (confirmação se tiver processo rodando), trocar com Ctrl+Tab e Ctrl+1…9
- [x] Detectar shells locais (PowerShell, cmd, WSL, bash, zsh) e mostrar o ícone do sistema na aba
- [x] Ler `config.toml` e `atalhos.toml` (modelo em `config/`)
- [ ] Testar nos 3 sistemas, ou pelo menos Linux e Windows

### ⚖️ Ponto de decisão: Tauri ou Electron (fim da semana 1)

> **Decidido em 21/12/2026: segue no Tauri.** No Windows passou com folga; o WSLg limita a ~20 fps e não serve para julgar o Linux. O teste num Linux de verdade fica para quando houver uma máquina. Números em [DESEMPENHO.md](DESEMPENHO.md).

O Tauri foi mantido pela leveza. O risco conhecido é o desempenho do terminal no Linux (WebKitGTK + WebGL). Antes de seguir para a Fase 2:

- [ ] Rodar no **Linux** e no **Windows**:
  - digitar rápido e segurar uma tecla;
  - abrir `htop` (ou `btop`) e `vim`;
  - despejar muito texto: `yes | head -n 2000000` e `cat` de um log de ~50 MB;
  - redimensionar a janela com o terminal cheio;
  - abrir 10 abas e trocar entre elas.
- [ ] Repetir com o WebGL desligado (renderizador canvas) para comparar.
- [ ] Anotar CPU e memória (Monitor do Sistema / Gerenciador de Tarefas).

**Passou** (fluido, sem travadas): segue no Tauri.
**Falhou no Linux** mesmo com o canvas: migra para o **Electron**. A interface em React fica igual; só o núcleo é trocado (`node-pty`, `ssh2`, `dockerode`).

Para a troca ser barata, **os componentes nunca chamam o Tauri direto**: tudo passa por `src/core/` (por exemplo `core.openSession()`, `core.onData()`).

**Depois:** Fase 2 (SSH com `russh`), seguindo a ordem do PLANEJAMENTO.

---

## 4. Combinados do código

- Todo arquivo de código começa com `// SPDX-License-Identifier: GPL-3.0-or-later`.
- Interface em português, código (nomes de funções e variáveis) em inglês. Comentários podem ser em português.
- Componentes React falam com o núcleo só por `src/core/`, nunca importando `@tauri-apps/api` direto.
- Segredos nunca passam pelo frontend: senhas e chaves ficam só no Rust e no cofre do sistema.
- Rust: `cargo fmt` e `cargo clippy` sem avisos. TypeScript: modo `strict`.
- Commits pequenos, com mensagem curta em português no formato do Conventional Commits:
  `tipo(área opcional): descrição`. A versão e o CHANGELOG saem disso (ver `cliff.toml`):
  - `feat:` nova função, sobe a versão menor (0.1.0 → 0.2.0);
  - `fix:` correção e `perf:` desempenho, sobem a correção (0.1.0 → 0.1.1);
  - `feat!:` ou `BREAKING CHANGE:` no corpo, quebra de compatibilidade;
  - `docs:`, `refactor:`, `test:`, `build:`, `ci:`, `chore:` entram no CHANGELOG, mas não
    lançam versão sozinhos.
  - Exemplo: `feat(requisicoes): importar coleção do Insomnia`.

---

## 5. Onde está cada coisa

| O quê | Onde |
|---|---|
| Visão, arquitetura, fases e decisões | [PLANEJAMENTO.md](PLANEJAMENTO.md) |
| Atalhos de teclado e conflitos com o shell | [ATALHOS.md](ATALHOS.md) |
| Modelo do arquivo de atalhos | [../config/atalhos.toml](../config/atalhos.toml) |
| Logos e ícones | [marca/](marca/) |
| Mockup com as 53 telas (privado) | https://claude.ai/artifact/JCfAwuSDsarJBaUoUKZuiW · janela principal = **variante C** |
