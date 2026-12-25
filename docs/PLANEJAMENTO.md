# Hydra Shell — Planejamento

> Terminal multiplataforma, mais poderoso que o cmd do Windows: abas, painéis divididos, gerenciador de conexões SSH e extensível por plugins.
> Documento vivo: tudo o que for decidido antes de começar a desenvolver fica aqui.

**Status:** pronto para começar o código (ver [COMECAR.md](COMECAR.md)) · **Última atualização:** 2026-12-09
**Mockup:** https://claude.ai/artifact/JCfAwuSDsarJBaUoUKZuiW (privado; 53 telas em 10 grupos, janela principal = variante C) · capturas de todas as telas em [TELAS.md](TELAS.md), fontes em [`mockup/`](mockup/)
**Outros documentos:** [COMECAR.md](COMECAR.md) (preparar a máquina e primeira entrega) · [IDEIAS.md](IDEIAS.md) (ideias para o futuro) · [ATALHOS.md](ATALHOS.md) (atalhos de teclado) · [`config/atalhos.toml`](../config/atalhos.toml) (modelo do arquivo)

### Telas do mockup (53)

**Layout da janela principal (decidido): variante C.** Abas no topo agrupadas por cor (Produção, Local, Pessoal) com estado (▶ rodando, ✓ ok, ponto amarelo reconectando) · busca central Ctrl+K · trilho de ícones à esquerda (Conexões, Docker, Kubernetes, Túneis, SFTP, Requisições, Busca inteligente, Snippets, Histórico, Gravações, Configurações) · painel de hosts com grupos recolhíveis e "Recentes" · terminal clássico com marcas na margem (✓ ✕ ▶) e ações no comando com erro (Repetir, Copiar saída, Explicar erro) · barra de status com resumo.
| Grupo | Telas | Ver |
|---|---|---|
| 1 · Janela principal | **Variante C (escolhida em 07/12/2026)** · Painéis divididos + broadcast. A e B ficam no grupo 10 só como referência | [imagens](TELAS.md#1--janela-principal) |
| 2 · Primeira execução e avisos | Boas-vindas animada (5 passos) · Confirmar fechar aba · Atualização disponível · Erros de conexão · Estados vazios | [imagens](TELAS.md#2--primeira-execução-e-avisos) |
| 3 · Conexões e sessões | Nova conexão SSH · Conexão rápida (Ctrl+Shift+O) · Personalizar sessão · Túneis · Arquivos (SFTP) · Gravações de sessão | [imagens](TELAS.md#3--conexões-e-sessões) |
| 4 · Produtividade | Paleta de comandos (Ctrl+Shift+P) · Snippets · Histórico de comandos | [imagens](TELAS.md#4--produtividade) |
| 5 · Requisições HTTP e busca inteligente | Requisições · Requisição em produção (confirmação) · Importar coleção · Escolher ambiente · Ambientes e variáveis · Criar e editar · Detalhes da resposta · Histórico e comparar · Salvar valor em variável · Gerar código · Enviando · Erros das requisições · Vazios e espera · Paleta (requisições) · Busca inteligente | [imagens](TELAS.md#5--requisições-http-e-busca-inteligente) |
| 6 · Docker e Kubernetes | Containers › Logs · Shell · Estatísticas · Inspecionar · Arquivos · Imagens/volumes/redes · Compose · Kubernetes | [imagens](TELAS.md#6--docker-e-kubernetes) |
| 7 · Configurações | Aparência e temas · Terminal · Perfis locais · Conexões SSH · Atalhos · Plugins · Sincronização · Requisições HTTP · Dados e busca | [imagens](TELAS.md#7--configurações) |
| 8 · Ajuda | Lista rápida de atalhos (Ctrl+K) · Sobre | [imagens](TELAS.md#8--ajuda) |
| 9 · Marca | Logos, ícones e paleta | [imagens](TELAS.md#9--marca) |
| 10 · Alternativas não escolhidas | Variantes A e B da janela principal | [imagens](TELAS.md#10--alternativas-não-escolhidas-da-janela-principal) |

---

## 1. Visão

Um único app para:
- abrir **shells locais** (PowerShell, cmd, WSL, bash/zsh) em **abas** e **painéis divididos**;
- **gerenciar e conectar em servidores SSH** (hosts, grupos, chaves, jump host, túneis) sem depender de PuTTY/Termius;
- transferir arquivos (**SFTP**) ao lado do terminal;
- ser **leve** (Tauri + Rust, não Electron) e **extensível** (temas e plugins).

**Plataformas:** Windows, Linux e macOS desde o início.

---

## 2. Marca

🖼️ Telas: [Marca Hydra Shell](TELAS.md#marca)

### Nome: **Hydra Shell** ✅ (decidido em 2026-12-07)
- A hidra tem várias cabeças, assim como o app tem várias sessões/abas abertas ao mesmo tempo.
- "Shell" deixa claro que é um terminal e diferencia da ferramenta THC-Hydra.
- Nomes técnicos sugeridos: executável `hydra-shell`, pasta de config `HydraShell` / `hydra-shell`, crate `hydra-shell`.
- ⚠️ **Risco de conflito de nome:** "Hydra" (THC-Hydra) é uma ferramenta conhecida de força bruta de senhas, inclusive para SSH. Isso pode atrapalhar buscas e passar uma imagem ruim num app de SSH.
  - Busca: "hydra ssh" leva à ferramenta de ataque.
  - Antivírus e políticas corporativas podem marcar um `hydra.exe` por engano.
  - Não é impedimento legal (não é marca de produto concorrente), é risco de confusão.
  - [x] Mitigado com o nome completo **Hydra Shell**. Sempre usar o nome completo (nunca só "Hydra") em site, executável e loja.
  - [ ] Verificar disponibilidade: domínio, nome no GitHub, crates.io, winget/Homebrew/Flathub.

### Logo
Arquivos em [`docs/marca/`](marca/):

| Arquivo | Uso |
|---|---|
| `hydra-logo.svg` | Original (2048×682, fundo preto) |
| `hydra-wordmark.svg` | Dragão + HYDRA, recortado, fundo transparente — barra de título, site, README |
| `hydra-emblem.svg` | Só o dragão, fundo transparente — diálogos, splash, ícone do app |
| `hydra-shell-wordmark.svg` | **Logo oficial**: dragão + HYDRA + SHELL embaixo (empilhado) |
| `hydra-shell-inline.svg` | Dragão + HYDRA SHELL em uma linha — barra de título, cabeçalhos |
| `hydra-shell-term.svg` | Logo dentro de uma **janela de terminal** (`> hydra-shell▮`) — site, README, boas-vindas, redes sociais |
| `hydra-shell-icon.svg` | **Ícone do app** (janela de terminal com o dragão e `>_`) — usar a partir de 64 px |
| `hydra-shell-icon-small.svg` | Ícone simplificado (`>_` + barra vermelha) — 16 a 48 px: barra de tarefas, favicon, bandeja |
| ~~`hydra-wordmark.svg`~~ | Versão antiga sem "SHELL" (não usar) |

SHELL é desenhado em JetBrains Mono ExtraBold (a fonte do terminal), convertido em contorno, no degradê vermelho do dragão.

- [x] Ícone simplificado para 16/32/48 px (`hydra-shell-icon-small.svg`).
- [x] Mostrar o logo "janela de terminal" como banner de boas-vindas na primeira aba (desligável). — feito em 22/12/2026: cartão no canto da aba com foco ao abrir, com os atalhos principais; some na primeira tecla, no ✕ ou ao trocar de aba; desliga em Configurações › Terminal (`boas_vindas`)
- [x] Gerar `.ico` (Windows), `.icns` (macOS) e PNGs (Linux) — `cargo tauri icon` faz isso a partir de um PNG 1024×1024. — feito: `src-tauri/icons` tem o .ico (6 tamanhos), o .icns e os PNGs, gerados do logo; abaixo de 48 px usa o ícone simplificado

### Paleta (extraída do logo)

| Token | Cor | Uso |
|---|---|---|
| `brand.red.light` | `#FF4132` | Links, hover do destaque (topo do degradê do logo) |
| `brand.red` | `#FF0808` | Cor de destaque: aba ativa, foco, seleção, linhas de realce |
| `brand.red.dark` | `#D90000` | Fundo de botões principais (texto branco passa contraste AA) |
| `brand.white` | `#FFFFFF` | Texto principal |
| `brand.blush` | `#FFD2C8` | Fim do degradê do texto do logo — acentos suaves |
| `bg.base` | `#000000` | Fundo do terminal / app |
| `bg.titlebar` | `#070303` | Barra de título e de status |
| `bg.sidebar` | `#0B0606` | Barra lateral |
| `bg.panel` | `#110909` | Diálogos e cartões |
| `bg.selected` | `#1C0E0E` | Item selecionado, chips |
| `border` | `#2E1616` | Bordas |
| `text.body` | `#FFE4DE` | Texto do terminal |
| `text.secondary` | `#E0B4AA` | Rótulos, abas inativas |
| `text.muted` | `#A8857D` | Dicas, metadados |
| `status.ok` | `#3FB950` | Conectado / sucesso (verde de propósito: vermelho = erro) |
| `status.warn` | `#E3B341` | Reconectando / aviso |

- Efeito de **brilho vermelho** (como no logo) só em pontos de destaque: aba ativa e botão principal.
- Cores ANSI do terminal ficam separadas da marca (tema padrão + temas customizáveis).
- Fontes: **Inter** (interface) e **JetBrains Mono** (terminal), ambas abertas.

---

## 3. Referências

### Produtos (ideias)
| App | O que aproveitar |
|---|---|
| Windows Terminal | Abas, painéis, perfis por shell, configuração em JSON |
| Tabby | Gerenciador SSH, SFTP, serial, layouts salvos |
| Warp | IA no terminal, blocos de comando, sincronização |
| Termius | Cofre de hosts/chaves, sync entre dispositivos |
| **Hyper** | Configuração em arquivo, plugins via npm, temas como plugin, estado central com ações (Redux) |

### Projetos open source na mesma stack (estudar código)
- **Termex** — Tauri v2 + Vue 3, xterm.js WebGL, multi-abas (MIT)
- **Luma** — Tauri + xterm.js + `russh`
- **Kerminal** — xterm.js WebGL, `russh`, gravação de sessões, sync
- **OxideTerm** — Tauri 2, terminal local + SSH em Rust puro
- **Termiaxial** — Tauri v2, SSH/SFTP, multi-abas, reconexão automática (MIT)
- **electerm** — mesma proposta em Electron (MIT), bom para comparar recursos

### Ideias do Hyper que vamos adotar (com ajustes)
1. Configuração em **arquivo de texto** versionável → para nós: **TOML/JSON com recarga ao salvar** (não JS executável).
2. **Temas são plugins** (cores ANSI, cursor, padding, CSS).
3. Plugins com **ganchos**: alterar config, decorar componentes (aba, terminal), interceptar ações, injetar variáveis de ambiente.
4. **Estado central com ações** → facilita salvar/restaurar sessões e layouts.
5. DevTools e recarregar plugins por atalho.

### Onde o Hyper falha (nossa oportunidade)
- Electron = pesado → **Tauri + Rust**.
- Sem gerenciador SSH, cofre ou SFTP → **nosso diferencial**.
- Plugins com acesso total ao Node → **permissões declaradas e isolamento**.
- Sem paleta de comandos e layouts salvos nativos.

---

## 4. Arquitetura

```
┌──────────────────────── Frontend (WebView) ─────────────────────────┐
│  React + TypeScript (Vite)                                          │
│  xterm.js (+ addon WebGL, fit, search, web-links, unicode11)        │
│  Store central (abas, painéis, sessões, hosts) dirigido por ações   │
│  UI: barra de abas, sidebar de hosts, painéis, paleta de comandos   │
└──────────────▲─────────────────────────────────────────┬────────────┘
               │ eventos (dados do terminal, status)      │ comandos Tauri (invoke)
┌──────────────┴─────────────────────────────────────────▼────────────┐
│  Núcleo Rust (Tauri 2)                                              │
│  ├─ pty:     portable-pty (ConPTY no Windows, PTY no Unix)          │
│  ├─ ssh:     russh (+ russh-keys) — sessões, canais, túneis         │
│  ├─ sftp:    russh-sftp                                             │
│  ├─ docker:  bollard — socket local / named pipe / socket remoto    │
│  │           encaminhado pelo SSH (direct-streamlocal)             │
│  ├─ vault:   keyring (chaveiro do SO) + arquivo cifrado (age/AES)   │
│  ├─ config:  serde + toml, watcher (notify) para recarga            │
│  └─ plugins: host de plugins com permissões                         │
└─────────────────────────────────────────────────────────────────────┘
```

### Stack proposta
| Camada | Escolha | Observação |
|---|---|---|
| Shell do app | **Tauri 2** | Instaladores para Win/Linux/macOS, auto-update |
| Linguagem núcleo | **Rust** | |
| Terminal (render) | **xterm.js** + WebGL | Padrão de mercado (VS Code, Hyper, Tabby) |
| PTY local | `portable-pty` | Do projeto WezTerm |
| SSH | `russh` | Rust puro, sem depender de OpenSSH instalado |
| SFTP | `russh-sftp` | |
| Docker | `bollard` | API do Docker/Podman. Local: `/var/run/docker.sock` ou `npipe:////./pipe/docker_engine`. Remoto: socket encaminhado pelo túnel SSH |
| Credenciais | `keyring` + arquivo cifrado | Nunca senha em texto puro |
| Config | TOML (`serde`, `toml`, `notify`) | |
| Banco embutido | **SQLite + sqlite-vec** (`rusqlite`) | Crate próprio `hydra-store`; arquivo único, sem instalação |
| Vetores (embeddings) | `fastembed` (ONNX, local) | Modelo baixado sob demanda |
| Cliente HTTP | `reqwest` | Conector próprio para enviar pelo canal SSH/túnel |
| Frontend | **React + TypeScript** (Vite) | Decidido em 07/12/2026 |
| Estado | **Zustand** (proposto) | Leve, sem boilerplate; trocar se precisar |

> ✅ **Decidido (2026-12-07): Tauri 2.** O núcleo é Rust; a interface roda no WebView do sistema.
>
> **Electron × Tauri (revisto em 08/12/2026): continua Tauri, com ponto de decisão na semana 1.**
> - Os dois rodam em Windows, Linux e macOS. A escolha é por leveza (~10 MB e ~80 MB de RAM, contra ~100 MB e ~250 MB do Electron) e pela segurança do Rust no núcleo.
> - Risco: no Linux, o WebKitGTK desenha o xterm.js com WebGL mais lento em algumas placas. Mitigação: volta automática para o renderizador canvas/DOM.
> - **Teste da semana 1** (Linux e Windows): digitação rápida, `htop`/`vim`, despejo de log grande (`cat` de ~50 MB, `yes | head -n 2000000`), redimensionar a janela, 10 abas abertas. Critério: sem travadas perceptíveis, rolagem fluida e uso de CPU razoável.
> - **Se falhar no Linux, migrar para Electron.** A interface em React é reaproveitada inteira. Só o núcleo muda: `portable-pty` → `node-pty`, `russh` → `ssh2`, `bollard` → `dockerode`, `keyring` → `keytar`/`safeStorage`. Por isso a interface deve falar com o núcleo só por uma camada própria (`src/core/`), sem chamar a API do Tauri direto nos componentes.
> **Decidido (07/12/2026):** interface em **TypeScript + React** (Vite), com xterm.js + addon WebGL no terminal. O núcleo (PTY, SSH, SFTP, Docker, cofre) continua em Rust, exposto por comandos e eventos do Tauri.

### Como as telas do mockup viram Tauri
| Elemento do mockup | Implementação no Tauri |
|---|---|
| Barra de título própria com abas | `decorations: false` + atributo `data-tauri-drag-region` na área arrastável |
| Botões minimizar/maximizar/fechar | API `getCurrentWindow().minimize()/toggleMaximize()/close()` |
| macOS | Usar `titleBarStyle: "Overlay"`: mantém os "semáforos" nativos à esquerda e as abas ao lado |
| Painéis de terminal | xterm.js + addon WebGL, um por painel |
| Barra lateral, diálogo "Nova conexão" | HTML/CSS normal (o diálogo pode ser modal na mesma janela) |
| Logo, fontes, brilho vermelho | SVG, fontes empacotadas no app, `box-shadow` em CSS |

**Pontos de atenção por sistema**
- Windows: WebView2 (Chromium), sem problemas; o PTY usa ConPTY (Windows 10 1809+).
- Linux: WebKitGTK tem WebGL mais lento em algumas placas; manter fallback do xterm.js para canvas.
- macOS: WKWebView; atalhos devem usar Cmd no lugar de Ctrl.

### Fluxo de dados de uma sessão
1. UI pede `open_session(profile_id)` → Rust cria PTY local ou canal SSH e devolve `session_id`.
2. Rust lê a saída e emite evento `session://{id}/data` → xterm.js escreve.
3. Tecla digitada → `invoke("write", {id, data})` → Rust escreve no PTY/canal.
4. Redimensionar painel → `invoke("resize", {id, cols, rows})`.
5. Sessão termina/cai → evento `session://{id}/exit` (com reconexão automática se configurado).

---

## 5. Funcionalidades por fase

### Fase 1 — MVP

🖼️ Telas: [Janela principal](TELAS.md#mainc) · [Primeira execução · boas-vindas animada](TELAS.md#boasvindas) · [Confirmar fechar aba](TELAS.md#fecharaba) · [Estados vazios](TELAS.md#estadosvazios) · [Configurações › Terminal](TELAS.md#configterminal) · [Configurações › Perfis locais](TELAS.md#configperfis) · [Alternativa A · abas no topo + barra lateral de hosts](TELAS.md#main) · [Alternativa B · sessões na lateral + blocos de comando](TELAS.md#mainb)
- [x] Janela sem decoração nativa, barra de título própria com abas
- [x] Abrir/fechar/reordenar abas; atalhos padrão (Mod+T, Mod+W, Ctrl+Tab, Ctrl+1..9 — `Mod` = Ctrl+Shift no Win/Linux, ⌘ no Mac; por escolha do usuário, **Ctrl+W** fecha a aba e **Ctrl+K** abre a busca/atalhos)
- [x] Perfis locais detectados automaticamente (PowerShell, cmd, WSL, bash, zsh)
- [x] Arquivo de configuração com recarga ao salvar
- [x] Copiar/colar, busca no scroll, links clicáveis, zoom de fonte (Ctrl+Shift+C/V, Ctrl+Shift+F, Ctrl+clique no link)

### Fase 2 — SSH

🖼️ Telas: [Erros de conexão](TELAS.md#errosconexao) · [Nova conexão SSH](TELAS.md#novaconexao) · [Conexão rápida](TELAS.md#conexaorapida) · [Configurações › Conexões SSH](TELAS.md#configssh)
- [x] Cadastro de hosts com grupos (`hosts.toml`), conexão rápida e nova conexão. Falta: tags
- [x] Autenticação: senha, keyboard-interactive, chave privada (com senha da chave) e agente SSH. Falta: certificado
- [x] Cofre de credenciais no chaveiro do SO (Gerenciador de Credenciais no Windows). Falta: arquivo cifrado
- [x] Ler os hosts do `~/.ssh/config` (aparecem direto na lista, só leitura)
- [x] Jump host (ProxyJump, também em cadeia e com `-J` na conexão rápida), keepalive de 30 s e reconexão automática (2 s, 4 s… até 30 s; Enter tenta na hora)
- [x] Verificação de fingerprint (known_hosts do OpenSSH): pergunta na primeira vez, recusa com aviso se a chave mudar
- [x] Botão "Testar conexão" — feito em 22/12/2026: na janela da conexão; conecta e autentica sem terminal e sem perguntar nada (servidor desconhecido ou senha fora do cofre viram aviso do que falta), mostra o sistema detectado e os detalhes

### Fase 2b — Ícones automáticos por sistema ⭐ (pedido do usuário)

🖼️ Telas: [Nova conexão SSH](TELAS.md#novaconexao) · [Personalizar sessão — nome, ícone e cor](TELAS.md#personalizarsessao)
Cada aba, host e perfil mostra o ícone do sistema operacional detectado.
Ver detalhes na seção 6b.

- [x] Local: ícone vem do perfil (PowerShell, cmd, WSL→distro, zsh/bash→macOS/Linux). Uma opção por distro do WSL no menu
- [x] WSL: ler `/etc/os-release` da distro (`wsl -d <distro> cat /etc/os-release`) — feito em 22/12/2026: só para as distros cujo nome não diz o sistema (não acorda as outras), em segundo plano, guardado em `wsl-sistemas.json`; o ícone troca sozinho quando descobre
- [x] SSH: detectar SO remoto ao conectar, por canal separado (não aparece no terminal)
- [x] Guardar o SO detectado no host (cache) para mostrar o ícone antes de conectar (só nas conexões do `hosts.toml`)
- [x] Bolinha de status sobreposta ao ícone (verde conectado, amarelo reconectando, vazio offline)
- [x] Usuário pode trocar o ícone manualmente (campo Ícone na conexão)
- [x] Extra: ícone do programa em primeiro plano (vim, htop, docker, git…) na aba — feito em 22/12/2026: pelo comando digitado ou rodado por snippet e pelo título (vim, nvim, htop, git, docker, kubectl, python, node, psql…); some quando o shell volta ao prompt vazio

### Atalhos de teclado (pedido do usuário)

🖼️ Telas: [Confirmar fechar aba](TELAS.md#fecharaba) · [Configurações › Atalhos de teclado](TELAS.md#configatalhos) · [Atalhos rápidos](TELAS.md#atalhosrapidos)
Guia completo e lista de padrões: [ATALHOS.md](ATALHOS.md). Modelo: `config/atalhos.toml`.
- [x] **Ctrl+K** abre a lista rápida de atalhos com busca (⚠️ conflita com "apagar até o fim da linha" do shell; apertar 2× repassa ao shell) — feito em 22/12/2026: lista como na tela AtalhosRapidos (busca, grupos, aviso de conflito, "Personalizar atalhos…"); também abre pelo "Atalhos" da barra de status
- [x] **Ctrl+W** fecha a aba (⚠️ conflita com "apagar palavra" do shell): fecha direto se a aba está parada; com SSH/processo/túnel ativo pede confirmação na própria aba, e Ctrl+W de novo envia ao shell — feito: fecha direto se a aba está parada; com SSH ou comando rodando pergunta como na tela FecharAba, e Ctrl+W de novo confirma (a tela trocou o "envia ao shell" por "confirma")
- [x] Tela **Configurações › Atalhos de teclado**: buscar, filtrar por categoria, ver como fica no Windows/Linux ou macOS, "Alterar" gravando a combinação, restaurar um ou todos — feito em 22/12/2026, testado no app (falta só apertar a combinação nova, que fica com o teste manual)
- [x] Arquivo `atalhos.toml` sincronizado com a tela (recarga ao salvar, grava só diferenças, preserva comentários) — feito: a tela mexe só na linha da ação; comentários, macros e o resto ficam
- [x] `Mod` = Ctrl+Shift (Win/Linux) / ⌘ (Mac), seção `[atalhos.macos]`, macros que digitam comandos — já funcionava desde a leitura do atalhos.toml; a tela mostra como fica no Mac
- [x] Avisos de conflito: entre atalhos e com o shell — feito: na lista rápida e na tela de Configurações

### Tela "Sobre"

🖼️ Telas: [Sobre o Hydra Shell](TELAS.md#sobre)
- [x] Logo (versão janela de terminal), versão e canal, sistema, base (Tauri/Rust/WebView), pasta de configuração, licença — feito em 22/12/2026: banner do logo em janela de terminal, versão e canal, sistema e arquitetura, Tauri e WebView, pasta de configuração (abre ao clicar), licença
- [x] Verificar atualizações (updater do Tauri) e "Copiar informações de diagnóstico" (para abrir chamados) — feito em 22/12/2026: na versão instalada o updater lê o latest.json da última versão do GitHub e oferece "Instalar e reiniciar" (só aceita versão assinada com a chave do projeto); rodando do código, pergunta ao GitHub e leva à página. Diagnóstico vai para a área de transferência sem nada pessoal
- [x] Links: notas da versão, site, código-fonte, relatar problema, atalhos — feito em 22/12/2026: notas da versão, código-fonte e relatar problema no GitHub, atalhos abre Configurações › Atalhos. Site ainda não existe
- [x] Créditos e licenças de terceiros (xterm.js, russh, portable-pty, Tauri, Simple Icons, fontes) — feito em 22/12/2026
- [x] Acesso: clique na versão na barra de status e em Configurações

### Personalizar sessão (pedido do usuário)

🖼️ Telas: [Personalizar sessão — nome, ícone e cor](TELAS.md#personalizarsessao)
Tela própria, aberta pelo lápis na aba, F2, duplo clique na aba ou "Alterar ícone e cor…" na conexão.
- [x] **Renomear sessão**: texto livre + variáveis `{usuario}`, `{host}`, `{pasta}`, `{programa}`, `{so}` — feito em 22/12/2026: lápis na aba, duplo clique, F2 ou a paleta abrem "Personalizar sessão"; {pasta} e {programa} saem do título que o shell manda
- [x] Opção de deixar o programa mudar o título (sequências OSC 0/2) — feito: com nome próprio, vale o que o programa mandar depois
- [x] **Trocar ícone**: automático (SO detectado) · ícones de sistemas · ícones genéricos (servidor, banco, nuvem, container, roteador…) · enviar SVG/PNG próprio — feito em 22/12/2026: automático, sistemas, genéricos e "Enviar SVG/PNG…" (até 256 KB, em `icones/`; SVG com script, eventos ou links externos é recusado; botão direito apaga). Os arquivos de ícone ainda não vão na sincronização: noutro computador aparece o genérico
- [x] **Cor da aba** (ex.: vermelho para produção) — feito: faixa no topo e um tom no fundo da aba
- [x] Escopo: só esta aba · sempre para este host · todo o grupo — feito (as duas últimas só para conexões salvas no hosts.toml)
- [x] Prévia ao vivo da aba e botão "Restaurar padrão"
- [x] Guardar em `hosts.toml`: `nome_aba`, `icone`, `cor` — feito; as abas também voltam com nome, ícone e cor ao reabrir o app

### Barra lateral (pedido do usuário)

🖼️ Telas: [Janela principal](TELAS.md#mainc)
> **Feito em 21/12/2026 (moldura da variante C):** trilho de ícones à esquerda (Túneis, Arquivos e Gravações aparecem apagados até existirem), lateral de Conexões, barra de status embaixo, e Requisições, Busca, Containers e Histórico como páginas no lugar do terminal (o terminal continua vivo por baixo). Configurações virou tela inteira com menu lateral; Aparência, Terminal, Perfis, Conexões SSH, Atalhos (só leitura), Plugins e Sobre funcionam, o resto mostra o que falta. O que muda na tela vai para o config.toml, só nas opções que o núcleo aceita.
- [x] Seções **Conexões** (por grupo) e **Perfis locais** recolhíveis, com contador de itens (Túneis ativos virá com os túneis)
- [x] Grupos de hosts (Produção, Staging…) também recolhíveis
- [x] Lista com rolagem própria; botão "Nova conexão" (no topo, como no mockup) e Recentes no rodapé
- [x] Lembrar o que estava aberto/fechado entre sessões (salvar no estado do app)
- [x] Ao buscar host, abrir automaticamente os grupos com resultado
- [x] Atalho/ação "Recolher tudo" / "Expandir tudo" — feito em 22/12/2026: botão no topo da lateral e duas ações na paleta

### Fase 2c — Docker ⭐ (pedido do usuário)

🖼️ Telas: [Containers › Logs](TELAS.md#containers) · [Containers › Shell](TELAS.md#containersshell) · [Containers › Estatísticas](TELAS.md#containersstats) · [Containers › Inspecionar](TELAS.md#containersinspect) · [Containers › Arquivos](TELAS.md#containersfiles) · [Docker › Imagens, volumes e redes](TELAS.md#dockerrecursos) · [Docker Compose](TELAS.md#dockercompose) · [Kubernetes](TELAS.md#kubernetes)
Tela própria "Containers" + seção recolhível **Containers** na barra lateral.

> **Feito em 21/12/2026:** usa o comando `docker` (ou `podman`) em vez da API pelo `bollard`. No servidor, ele roda num canal separado da conexão SSH já aberta na aba, sem encaminhar o socket. Os logs abrem numa aba com `docker logs -f`, e a busca é a do terminal. A seção na barra lateral fica para quando existir a barra lateral.
- [x] **Contextos:** Docker local (Docker Desktop / Engine) e **Docker remoto via SSH** (usa a conexão SSH já aberta, sem expor a porta do Docker)
- [x] Detectar Docker automaticamente ao conectar num host (`docker version` no canal separado, igual à detecção de SO)
- [x] Lista agrupada por **projeto compose**, com status (rodando / parado / reiniciando), imagem, portas, CPU e memória
- [x] **Abrir shell no container** (`docker exec -it … bash`, com fallback para `sh`) em nova aba, com ícone do Docker
- [x] **Logs** ao vivo (`docker logs -f` numa aba; a busca é a do terminal, que ainda não existe), também por projeto compose
- [x] Ações: iniciar, parar, reiniciar, remover, copiar ID, abrir porta publicada no navegador
- [x] Visões: Logs · Shell · Inspecionar (env com segredos ocultos, volumes, redes) · Arquivos (navegar, baixar para Downloads, enviar). Estatísticas por enquanto são CPU e memória na lista, sem gráfico
- [x] Imagens, volumes e redes: listar e remover (com confirmação)
- [x] Compose: projetos com estado e arquivos, logs, subir, reiniciar, parar e derrubar (com confirmação)
- [x] Compatível com **Podman** (mesma API); **Kubernetes** (`kubectl exec`/logs) numa fase futura
- [x] Atalho `Mod+D` abre a tela de containers

### Fase 3 — Produtividade

🖼️ Telas: [Painéis divididos + broadcast](TELAS.md#paineisbroadcast) · [Paleta de comandos](TELAS.md#paletacomandos) · [Snippets](TELAS.md#snippets) · [Histórico de comandos](TELAS.md#historico) · [Configurações › Aparência e temas](TELAS.md#configaparencia)
- [x] Painéis divididos (horizontal/vertical) e redimensionáveis (arrastando a divisória ou `Alt+Shift+Setas`), foco com `Alt+Setas`, maximizar e fechar painel
- [x] Broadcast: digitar em todos os painéis da aba (`Mod+Alt+B`), com painel fora do broadcast
- [x] Salvar e restaurar layouts/sessões (`sessoes.json`; sem senha nem conteúdo; containers não voltam)
- [x] Paleta de comandos (Ctrl+Shift+P): ">" para ações; sem ">", abas abertas, conexões e perfis. A busca da barra de título abre a paleta
- [x] Temas (cores ANSI + interface): Hydra, Grafite, Oceano e Claro; troca pela paleta e grava no config.toml
- [x] Sugestões de comando / histórico: tela de histórico (`Mod+Alt+H`) com busca, filtros, rodar de novo, copiar e favoritos; sugestão apagada depois do cursor, aceita com `Mod+Espaco`. Guardado cifrado (AES-256-GCM, chave no cofre), senhas e tokens viram ••••, comando com espaço na frente não entra. Sem integração com o shell, o comando é lido da linha do prompt; código de saída e duração ficam para depois
- [x] Snippets: comandos guardados com variáveis (`{container}`, `{linhas=200}`), grupos, busca, rodar ou só colar na aba atual, contagem de uso, `Mod+Alt+S`, na paleta e na sincronização (`snippets.toml`) — feito em 22/12/2026; falta: snippets do projeto em `.hydra/snippets.toml`, atalho por snippet, rodar em várias abas e a lista de últimas execuções

### Fase 3b — Requisições HTTP e busca inteligente ⭐ (pedido do usuário · **entra na primeira versão**, decidido em 08/12/2026)

🖼️ Telas: [Requisições HTTP](TELAS.md#requisicoes) · [Requisições › confirmação em produção](TELAS.md#requisicoesproducao) · [Importar coleção](TELAS.md#importarcolecao) · [Busca inteligente](TELAS.md#buscainteligente) · [Requisições › escolher ambiente](TELAS.md#ambienteseletor) · [Ambientes e variáveis](TELAS.md#ambientes) · [Requisições › criar e editar](TELAS.md#requisicaoeditar) · [Requisições › resposta: headers, cookies, tempo](TELAS.md#respostadetalhes) · [Requisições › histórico e comparar](TELAS.md#historicorequisicoes) · [Requisições › salvar valor em variável](TELAS.md#extrairvariavel) · [Requisições › gerar código](TELAS.md#gerarcodigo) · [Requisições › enviando](TELAS.md#requisicaoenviando) · [Erros das requisições](TELAS.md#errosrequisicoes) · [Vazios e espera · Requisições e busca](TELAS.md#vaziosrequisicoes) · [Paleta de comandos › requisições e busca](TELAS.md#paletarequisicoes) · [Configurações › Dados e busca](TELAS.md#configdados) · [Configurações › Requisições HTTP](TELAS.md#confighttp)

**Banco embutido (`hydra-store`)**
- [ ] Crate Rust próprio `hydra-store`: **SQLite + sqlite-vec** num arquivo só (`dados/hydra.db`), sem instalar nada; abre junto com o app — **feito em parte (21/12):** crate em `crates/hydra-store` com SQLite + FTS5 (busca por palavra); o índice fica em memória e as respostas são guardadas cifradas em `busca.dat` (chave no cofre), não num `hydra.db` aberto; vetores numa tabela do mesmo índice, guardados cifrados em `vetores.dat` (comparação direta, sem sqlite-vec por enquanto)
- [x] Indexação em segundo plano de: histórico de comandos, logs (linhas de aviso/erro), respostas HTTP, gravações, snippets — feito: histórico de comandos, respostas HTTP, snippets (nome, comando e descrição), gravações (título, host e os comandos marcados, nunca o que a tela mostrou) e as linhas de aviso e erro das abas de logs de container (sem cores, com senhas mascaradas, linha repetida não duplica; até 5000 linhas por 90 dias)
- [x] **Multi-vetor por estrutura JSON:** um vetor por caminho de texto (`erro.mensagem`, `itens[].descricao`); números, datas e booleanos viram filtros — feito: cada caminho de texto vira um trecho com vetor próprio; números, datas, sim/não e textos curtos viram campos filtráveis na própria busca (`status>=500`, `total>100`, `pago=true`, `criado>2026-12-01`; vale o caminho inteiro ou o fim dele), junto com o texto ou sozinhos
- [x] Caminhos que **nunca** são indexados: `*.senha`, `*.password`, `*.token`, `*.secret`, `headers.authorization` e tudo que vem do cofre
- [x] Modelo de vetores local com `fastembed` (multilingual-e5-small, ~118 MB), **baixado só ao ligar o recurso**; opção de API externa ou de desligar (só busca por palavra) — **feito (21/12):** fastembed + ONNX Runtime na CPU, versão int8 de 118 MB (135 MB com o tokenizador) em `modelos/multilingual-e5-small`, revisão fixa e SHA-256 conferido; sai da memória após 5 min parado
- [x] Retenção (padrão 90 dias), limite de tamanho, reindexar, exportar, apagar — feito: 90 dias e 500 respostas, apagar, reindexar (relê as origens e solta vetores sem uso) e exportar para JSON (já mascarado)
- [ ] Plano B: trocar para LanceDB se o volume de vetores ou o multi-vetor exigirem (ver IDEIAS.md, histórico da decisão)

**Busca inteligente**
- [x] Tela própria no trilho (ícone ✦), atalho `Mod+Alt+F` (Ctrl+Shift+Alt+F) — feito: tela, atalho e o ícone no trilho
- [x] Modos **Por significado** e **Por palavra**; filtros por origem (logs, respostas HTTP, histórico, gravações, snippets), host e data — feito: por palavra e por significado, filtros por origem, data e host (campo "Host" com sugestões: a máquina do comando ou da gravação, ou o endereço da requisição)
- [x] Resultado mostra o trecho, a nota, "por que apareceu" e, em JSON, os caminhos com a nota de cada vetor
- [x] Ações: abrir no lugar de origem (log, requisição, gravação no ponto exato), rodar de novo, buscar parecidos — feito: rodar de novo, escrever no terminal, copiar, abrir Requisições, abrir o snippet e abrir a gravação no segundo do comando achado e "buscar parecidos" (busca por significado com o texto do resultado) e abrir a requisição exata da resposta achada (respostas indexadas antes disso abrem só a tela)

**Cliente HTTP simples (Requisições)**
- [x] Importar coleção **Postman v2.1**, exportação do **Insomnia**, arquivos **`.http`** e **`curl`** colado
- [x] Segredos encontrados na importação vão para o cofre; no arquivo fica só a variável
- [x] Salvar coleções em `.hydra/requisicoes/` (como `.http`, vai no git) ou só no computador — feito em 22/12/2026: "Pastas de projeto" na lateral das Requisições; cada coleção escolhe onde fica (neste computador ou num projeto) e aparece com o nome do projeto
- [x] Rodar: método, URL, Body, Headers, Params, Auth (Bearer, Basic, API key); resposta com JSON formatado, status, tempo e tamanho
- [x] **Ambientes:** seletor no topo das Requisições (lista com cor e endereço; abre com `Mod+E` e depois as teclas 1, 2, 3, opção "Sem ambiente" e "Gerenciar ambientes…") — feito com lista e cor; falta o atalho `Mod+E` com 1, 2, 3
- [x] Tela **Ambientes e variáveis**: criar ambiente, cor, marcar como ativo; tabela com nome, valor e "de onde vem" (manual, importado, cofre, resposta de outra requisição) — falta "resposta de outra requisição" como origem
- [x] Variáveis **Globais** valem em todos os ambientes; o valor do ambiente vence quando o nome se repete
- [x] Segredos aparecem como •••• com botão Mostrar; ficam no cofre, e o arquivo `.hydra/requisicoes/ambientes/<nome>.json` vai pro git sem eles
- [x] Aviso de variável sem valor antes de enviar; prévia da URL resolvida
- [x] Proteção por ambiente: confirmar métodos que alteram dados, destacar em vermelho, só leitura (só GET) e rota padrão (direto, SSH ou túnel) — feito em 22/12: a rota (direto ou pelo SSH de uma aba) é guardada por ambiente; para um túnel já aberto, basta apontar para localhost:porta
- [x] Variáveis automáticas: `{{$uuid}}`, `{{$timestamp}}`, `{{$randomInt}}`, `{{$env.NOME}}`
- [x] **Criar e editar:** nova requisição e nova pasta, salvar (Ctrl+S) na pasta escolhida, marca de "não salva", rascunho guardado se o app fechar; menu ⋯ com Renomear (F2), Duplicar (Ctrl+D), Mover, Copiar como curl, Gerar código e Excluir — nova pasta (botão ▤+), mover pela pasta ou pelo seletor de coleção, rascunho cifrado que volta ao abrir
- [x] Corpo em JSON, formulário, multipart (arquivos) ou texto, com Content-Type automático
- [x] **Detalhes da resposta:** abas Corpo (formatado, bruto, prévia em tabela/imagem/HTML), Headers, Cookies e Tempo (DNS, TCP, TLS, envio, espera, download); filtrar por caminho; salvar em arquivo — feito em 22/12: o tempo mostra DNS, conexão (TCP e TLS juntos, como o reqwest faz), espera e download; a prévia HTML roda sem scripts
- [x] **Histórico de requisições:** guarda as últimas 500 por coleção, filtros (erros, produção), reenviar; marcar duas e **comparar respostas** lado a lado (ex.: staging × produção)
- [x] **Salvar valor da resposta em variável:** clicar num valor do JSON, escolher nome e onde guardar; opção "atualizar sempre que esta requisição rodar" (ex.: `token` do Entrar) e "é segredo" (vai pro cofre) — feito em 22/12: as regras ficam em requisicoes/capturas.json e se ligam à requisição por pasta e nome
- [x] **Gerar código:** curl, JavaScript (fetch), Python (requests), HTTPie e PowerShell; trocar variáveis pelos valores; segredos ficam de fora por padrão — feito em 21/12: os segredos ficam como {{nome}}, porque o valor nunca chega à tela
- [x] **Configurações › Requisições HTTP:** tempo limite, redirecionamentos, cookies por ambiente, User-Agent, tamanho máximo, verificação TLS com exceções por host, certificado de cliente (mTLS), proxy, tamanho do histórico — **feito em 22/12/2026**; o mTLS usa arquivos PEM (certificado e chave, juntos ou separados) por host, sem chave com senha nem .p12 por enquanto, e não segue redirecionamento para outro host; os cookies ficam na memória enquanto o app está aberto
- [x] **Enviando:** progresso (DNS, conexão, TLS, esperando), barra do tempo limite e Cancelar (Esc) — feito em 22/12: a conexão junta TCP e TLS (o reqwest faz os dois juntos); a fase "baixando" mostra quanto já chegou
- [x] **Erros com diagnóstico:** tempo esgotado, endereço não encontrado (com sugestão de correção), certificado não confiável, conexão recusada (oferece túnel ou SSH), resposta grande demais, variável sem valor (não envia), SSH caiu no envio — feito em 22/12/2026: tempo esgotado (com "Esperar até 2 min"), endereço não encontrado com "Você quis dizer" e "Corrigir e enviar", certificado com "Ver certificado" (para quem, emitido por, validade, nomes, SHA-256) e "Aceitar só para o host", conexão recusada com "Enviar pelo SSH de …" para cada aba SSH aberta, variável sem valor e cancelado; resposta grande avisa e salva desde a tela de resposta
- [x] **Estados vazios e de espera:** sem coleção (detecta `.http` no projeto), histórico vazio, ambiente sem variáveis, baixar modelo da busca, indexando, nada encontrado — feito em 22/12: o .http é procurado nas pastas do usuário (até 3 níveis), já que o terminal não informa a pasta atual; o download do modelo já existia
- [x] Ações das Requisições e da busca na paleta de comandos — feito em 22/12: nova, importar, histórico, ambientes, enviar e copiar como curl; cada requisição salva aparece na busca da paleta; busca por palavra ou por significado
- [x] **Enviar pelo SSH ou por um túnel** (canal `direct-tcpip` do russh) para chamar APIs internas — feito em 22/12: a rota fica ao lado do endereço (direto ou pelo SSH de uma aba conectada), guardada por ambiente; o núcleo abre um SOCKS local que vira canal direct-tcpip, então o nome é resolvido do outro lado e TLS e redirecionamentos continuam certos
- [x] Em produção, POST/PUT/PATCH/DELETE pedem confirmação digitando `producao`
- [x] "Copiar como curl", "Rodar no terminal", "Salvar como snippet" — feito em 22/12: o snippet guarda o curl com as variáveis do ambiente como {variáveis}, sem valores
- [x] Respostas indexadas no `hydra-store` para a busca inteligente
- [ ] Fora do escopo: scripts de teste (`pm.test` é ignorado com aviso), mock server, documentação, nuvem de equipe

### Fase 4 — Plugins

🖼️ Telas: [Configurações › Plugins](TELAS.md#configplugins)
- [x] API inspirada no Hyper (config, decorar UI, interceptar ações, env) — comandos na paleta, avisos, item na barra de título, interceptar colagem e ações da paleta, variáveis de ambiente nos shells locais, ouvir os comandos rodados
- [x] Manifesto com **permissões declaradas** (rede, arquivos, sessões) — `plugin.json` com `sessoes`, `notificacoes`, `rede` (só endereços listados), `arquivos` (pasta própria) e `ambiente`; o núcleo confere de novo cada pedido e o plugin desliga se pedir algo novo
- [x] Plugins isolados (iframe/worker), comunicação por mensagens — iframe sem origem com CSP sem rede; conferido no app que rede, armazenamento, janela e núcleo ficam bloqueados
- [x] Temas distribuídos como pacote — `temas` no `plugin.json`, aparecem na paleta; exemplo em `exemplos/plugins/tema-neon`

### Fase 5 — Extras

🖼️ Telas: [Atualização disponível](TELAS.md#atualizacoes) · [Túneis](TELAS.md#tuneis) · [Arquivos · SFTP](TELAS.md#sftp) · [Gravações de sessão](TELAS.md#gravacoes) · [Configurações › Sincronização](TELAS.md#configsync)
- [x] SFTP com arrastar e soltar — feito em 21/12/2026: tela Arquivos no trilho como no mockup (este computador × servidor da aba, setas, arrastar entre os lados, soltar arquivos do Windows no lado do servidor, nova pasta, renomear, apagar com confirmação, transferências com velocidade, tempo e cancelar). Testado no container de teste enviando e baixando uma pasta com checagem de md5. Ainda não tem: pausar, "Tentar com sudo", sincronizar pastas, abrir no editor
- [x] Túneis (local, remoto, dinâmico/SOCKS) com painel de status: tela Túneis com desenho, tráfego, conexões abertas, "porta em uso" com sugestão de outra porta, abrir sempre que conectar e aceitar da rede local; voltam a valer quando a conexão reconecta
- [x] Gravação de sessões (formato asciinema): tela Gravações com lista por dia, player com linha do tempo, velocidade, marcas nos comandos e pausas longas puladas, exportar .cast e copiar texto; regras em `[gravacao]` (grupos que gravam sozinhos ao conectar e dias que as gravações ficam). Só a saída é gravada, o que se digita não entra
- [x] Conexão serial
- [x] IA: explicar erro, sugerir comando — feito em 22/12/2026: "IA: explicar o último comando" e "IA: sugerir um comando" na paleta; Configurações › IA com Ollama (local) ou Claude (nuvem, chave no cofre), desligada por padrão; o comando sugerido vai para o terminal sem Enter. Ainda não tem: botão "Explicar erro" na marca do comando (o terminal não sabe o código de saída)
- [x] Sincronização entre dispositivos (criptografada ponta a ponta) — feito em 22/12/2026: Configurações › Sincronização; um arquivo cifrado (AES-256-GCM, chave pelo Argon2id a partir da frase de recuperação, que fica só no cofre) numa pasta sincronizada, num repositório git privado ou exportado à mão; conexões, configurações e atalhos (senhas e histórico não vão); conflito: o mais recente vence e o outro fica no histórico; sincroniza ao abrir e a cada 5 min. Ainda não tem: escolher a pasta por janela (hoje cola o caminho) e snippets (não existem ainda)

---

## 6. Configuração (rascunho)

🖼️ Telas: [Configurações › Aparência e temas](TELAS.md#configaparencia) · [Configurações › Terminal](TELAS.md#configterminal) · [Configurações › Perfis locais](TELAS.md#configperfis) · [Configurações › Conexões SSH](TELAS.md#configssh) · [Configurações › Dados e busca](TELAS.md#configdados) · [Configurações › Requisições HTTP](TELAS.md#confighttp)

Local do arquivo:
- Windows: `%APPDATA%\HydraShell\config.toml`
- Linux: `~/.config/hydra-shell/config.toml`
- macOS: `~/Library/Application Support/HydraShell/config.toml`

```toml
[aparencia]
tema = "hydra"            # hydra | grafite | oceano | claro (também pela paleta: "Tema: …")
fonte = "JetBrains Mono"
tamanho_fonte = 13
cursor = "bloco"          # bloco | barra | sublinhado
opacidade = 1.0

[terminal]
perfil_padrao = "powershell"
scrollback = 10000
copiar_ao_selecionar = false
restaurar_sessoes = true  # reabre as abas e painéis da última vez (sessoes.json); containers não voltam

[[perfis]]
id = "powershell"
nome = "PowerShell 7"
comando = "pwsh.exe"
args = ["-NoLogo"]

# atalhos ficam em arquivo próprio: atalhos.toml (ver docs/ATALHOS.md)

plugins = ["hydra-tema-dracula"]
```

Hosts SSH ficam **fora** deste arquivo, em `hosts.toml`, sem segredos. Senhas e passphrases só no cofre.

---

## 6b. Detecção de sistema e ícones

### Como detectar
| Onde | Como | Resultado |
|---|---|---|
| Local (o próprio app) | `std::env::consts::OS` / crate `os_info` | windows, linux (+ distro), macos |
| Perfil local | Tipo do perfil | PowerShell, cmd, WSL, bash, zsh, fish |
| WSL | `wsl -l -v` + `/etc/os-release` da distro | ubuntu, debian, alpine… |
| SSH (remoto) | Após autenticar, abrir **canal `exec` separado** com `uname -s -m; cat /etc/os-release 2>/dev/null` | Linux + `ID=ubuntu`, `VERSION_ID=24.04`; Darwin = macOS; FreeBSD… |
| SSH em Windows (OpenSSH Server) | `uname` falha → tentar `cmd /c ver` | Windows |
| Equipamento de rede (sem shell) | Banner do servidor SSH (`SSH-2.0-Cisco…`, `ROSSSH` = MikroTik) | Ícone genérico de roteador/switch |
| Programa ativo (extra) | Local: processo em primeiro plano do PTY (`sysinfo`); SSH: sequências OSC do shell (título da janela) | vim, htop, docker, git… |

- O canal `exec` é separado do terminal do usuário, então nada aparece na tela nem no histórico.
- Resultado fica salvo em `hosts.toml` (`os = "ubuntu"`, `os_version = "24.04"`), e o ícone aparece mesmo offline.
- Se a detecção falhar: ícone genérico de servidor.

### Origem dos ícones
- **Simple Icons** (simpleicons.org, licença CC0): ubuntu, debian, fedora, archlinux, alpinelinux, raspberrypi, apple, freebsd, redhat, centos, opensuse, linuxmint, docker…
  - ⚠️ Simple Icons **não inclui logos da Microsoft** (removidos a pedido dela). Fizemos um ícone próprio de Windows (4 quadrados azuis `#3AA0F3`), usado só para identificar o sistema, também em PowerShell e cmd.
  - Lista atual na tela "Personalizar sessão": **Windows, macOS**, Ubuntu, Debian, Fedora, Arch, Alpine, Raspberry Pi OS, FreeBSD.
  - Os logos continuam marcas dos donos: usar só para **identificar** o sistema, sem alterar formas.
- Ajuste de cor para tema escuro: alguns tons oficiais (Debian `#A81D33`, Alpine `#0D597F`, Raspberry `#A22846`) somem no fundo preto; usar variação mais clara (`#E0245E`, `#3FA9D9`, `#E0456A`).
- Alternativa: fonte **Nerd Fonts** (ícones de SO e programas dentro da própria fonte do terminal).

---

## 7. Segurança

🖼️ Telas: [Erros de conexão](TELAS.md#errosconexao)

- Segredos nunca em texto puro; usar chaveiro do SO (Windows Credential Manager, macOS Keychain, Secret Service no Linux).
- Verificar fingerprint do host e avisar em caso de mudança (proteção contra MITM).
- Plugins sem acesso direto ao sistema; só pelo que o manifesto declarar e o usuário aprovar.
- Tauri: lista restrita de comandos expostos (capabilities), CSP rígida no WebView.
- Logs não podem conter senhas, tokens ou conteúdo de sessão por padrão.

---

## 8. Estrutura de pastas proposta

```
novo-cmd/  (raiz do projeto)
├─ src-tauri/           # núcleo Rust
│  ├─ src/
│  │  ├─ main.rs
│  │  ├─ pty.rs         # shells locais
│  │  ├─ ssh/           # sessões, auth, túneis, known_hosts
│  │  ├─ sftp.rs
│  │  ├─ docker/        # contextos, listar, exec, logs, stats (bollard)
│  │  ├─ vault.rs       # credenciais
│  │  ├─ http/          # cliente HTTP, importadores (Postman, Insomnia, .http, curl)
│  │  ├─ config.rs      # leitura + watcher
│  │  └─ plugins/
│  ├─ icons/
│  └─ tauri.conf.json
├─ crates/
│  └─ hydra-store/     # SQLite + sqlite-vec + indexação multi-vetor de JSON
├─ src/                 # frontend
│  ├─ core/             # única camada que fala com o núcleo (Tauri hoje; troca fácil para Electron)
│  ├─ components/       # TabBar, Sidebar, HostList, Pane, CommandPalette…
│  ├─ terminal/         # integração xterm.js
│  ├─ store/
│  └─ theme/            # tokens da paleta acima
├─ config/
│  └─ atalhos.toml      # modelo dos atalhos padrão
├─ docs/
│  ├─ PLANEJAMENTO.md
│  ├─ COMECAR.md       # preparar máquina + primeira entrega
│  ├─ ATALHOS.md
│  └─ marca/
├─ package.json / vite.config.ts / index.html
├─ README.md
├─ LICENSE            # GPL-3.0
├─ .gitignore
└─ .editorconfig
```

---

## 9. Decisões em aberto

- [x] **Nome final:** Hydra Shell
- [x] **Framework do frontend:** TypeScript + React (decidido em 07/12/2026)
- [x] **Licença:** **GPL-3.0-or-later** (decidido em 07/12/2026). Precisa ser a versão 3, porque russh e partes do Tauri são Apache-2.0, que é compatível com a GPLv3 mas não com a GPLv2. Dependências MIT, Apache-2.0 e CC0 (Simple Icons) podem ser usadas. Cada arquivo de código leva o cabeçalho `SPDX-License-Identifier: GPL-3.0-or-later`. Plugins conversam com o app só pela API em sandbox; a licença deles será definida junto com a API de plugins.
- [x] **Formato de config:** TOML (decidido em 22/12/2026; já usado em `config.toml`, `atalhos.toml` e `snippets.toml`)
- [x] **Plugins:** JS/TS em sandbox primeiro (decidido em 21/12/2026); WASM pode entrar depois com a mesma API
- [x] **Sync:** sem servidor nosso — pasta, git ou arquivo exportado (decidido em 22/12/2026, pode mudar depois)
- [x] **IA:** opcional e desligada por padrão; local (Ollama) ou nuvem (Claude), a pessoa escolhe (decidido em 22/12/2026)
- [ ] **Distribuição:** winget e instaladores no GitHub primeiro (decidido em 22/12/2026); Homebrew, Flathub e AUR depois. Pronto: instaladores, atualizador, manifesto do winget e GitHub Actions (verificar no Windows e no Linux, e release automática com git-cliff pelos tipos de commit; o Linux sai como .deb, .rpm e AppImage, experimental). Falta: repositório público, primeira versão publicada, Linux testado em uso real; assinatura de código (SignPath) fica para depois

---

## 10. Próximos passos

Planejamento e mockup concluídos. As decisões que faltam na seção 9 não bloqueiam o MVP.

1. **Preparar a máquina:** Rust, Node 22 e bibliotecas do Tauri ([COMECAR.md §1](COMECAR.md#1-preparar-a-máquina)).
2. **Criar o esqueleto** Tauri 2 + React + TypeScript na raiz ([COMECAR.md §2](COMECAR.md#2-criar-o-esqueleto)).
3. **MVP, semana 1:** janela no visual C, abas com shell local (`portable-pty` + xterm.js), Ctrl+W, ícones de sistema e leitura do `config.toml`/`atalhos.toml` ([COMECAR.md §3](COMECAR.md#3-primeira-entrega-mvp-semana-1)). **Fim da semana: teste de desempenho do terminal e decisão final Tauri × Electron** (seção 4).
4. **Fase 2:** SSH com `russh` numa segunda aba, cofre de senhas e detecção do sistema remoto.
5. **Fase 2c:** Docker com `bollard`, local e via SSH.
6. **Fase 3b (primeira versão):** banco embutido `hydra-store`, busca inteligente e cliente HTTP simples.
