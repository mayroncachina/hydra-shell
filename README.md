<p align="center">
  <img src="docs/marca/hydra-shell-term.svg" alt="Hydra Shell" width="420">
</p>

<p align="center">
  <strong>Um terminal com abas, SSH e Docker no mesmo lugar.</strong><br>
  Para Windows, Linux e macOS.
</p>

---

## O que é

O **Hydra Shell** é um terminal para quem passa o dia na linha de comando e cansou de alternar entre janelas. A ideia nasceu do cmd do Windows: ele faz o básico, mas para o trabalho de hoje falta muita coisa. Quem administra servidores ou desenvolve software costuma ter abertos ao mesmo tempo um terminal, um cliente SSH (PuTTY, Termius), um programa de transferência de arquivos (WinSCP, FileZilla) e o painel do Docker.

O Hydra Shell junta tudo isso numa única janela:

- **Abas e painéis divididos** com o PowerShell, o cmd, o WSL, o bash e o zsh, lado a lado.
- **Servidores SSH salvos**, organizados em grupos, e conexão com um clique.
- **Arquivos do servidor** (SFTP) num painel ao lado do terminal, para arrastar e soltar.
- **Containers Docker**, locais ou em servidores remotos, com logs, shell, estatísticas e arquivos.

O nome vem da hidra da mitologia: várias cabeças, um só corpo. Aqui são várias sessões, servidores e containers dentro de um só app.

## Para quem é

- **Desenvolvedores** que alternam entre o terminal local, o WSL e os containers do projeto.
- **Quem cuida de servidores** e precisa entrar em várias máquinas, abrir túneis para bancos de dados e acompanhar logs.
- **Quem vem do Windows** e quer um terminal moderno sem abrir mão do PowerShell e do cmd.

## Principais recursos

### Terminal
- Abas agrupadas por cor (por exemplo, **Produção** em vermelho), para não rodar comando no lugar errado.
- Cada aba mostra o estado da sessão: ▶ comando rodando, ✓ terminou bem, ponto amarelo quando está reconectando.
- Marcas na margem de cada comando (✓ ✕ ▶). Quando um comando dá erro, aparecem botões para repetir, copiar a saída ou pedir uma explicação do erro.
- **Modo broadcast:** digitar a mesma coisa em vários servidores ao mesmo tempo.
- Busca, histórico de todos os comandos (locais e remotos), snippets com variáveis e gravação das sessões.

### SSH
- Hosts salvos em grupos, importados do `~/.ssh/config`, do PuTTY, do MobaXterm ou do Termius.
- Senhas e chaves guardadas no cofre do próprio sistema operacional (Windows, macOS ou Linux).
- Salto por bastion (ProxyJump), reconexão automática e aviso claro se a chave de um servidor mudar.
- **Túneis**, para acessar o banco de produção em `localhost:5432` como se ele estivesse no seu computador.

### Ícones automáticos
O Hydra Shell descobre sozinho o sistema de cada aba e de cada servidor e mostra o ícone certo: Windows, macOS, Ubuntu, Debian, Fedora, Arch, Alpine, Raspberry Pi, FreeBSD e outros. Dá para trocar o ícone e o nome de qualquer sessão.

### Docker e Kubernetes
- Containers locais ou em servidores remotos, pela própria conexão SSH, sem expor a porta do Docker.
- Para cada container: **Logs**, **Shell**, **Estatísticas**, **Inspecionar** (variáveis secretas ficam ocultas) e **Arquivos**.
- Imagens, volumes, redes e projetos **Docker Compose** com o mapa dos serviços. Funciona também com o Podman.
- Pods do Kubernetes, com logs e shell.

### Requisições HTTP
- Importe coleções do **Postman**, do **Insomnia**, arquivos `.http` ou um `curl` colado, e rode as requisições.
- Crie e edite requisições direto no app e salve na pasta do projeto (`.hydra/requisicoes/`, vai junto no git).
- Ambientes (dev, staging, produção) com variáveis; tokens ficam no cofre, nunca no arquivo.
- Pegue um valor da resposta (como o `token` do login) e guarde numa variável que se atualiza sozinha.
- Veja headers, cookies e o tempo de cada etapa; compare a mesma resposta em dois ambientes pelo histórico.
- Gere o código da requisição em curl, JavaScript, Python, HTTPie ou PowerShell.
- Envie a requisição **pela conexão SSH ou por um túnel** para chamar APIs internas do servidor.
- Em produção, métodos que alteram dados pedem confirmação.

### Busca inteligente
- Busca **por significado** em histórico, logs, gravações, snippets e respostas HTTP: "erro de timeout no pagamento" acha também "gateway não respondeu em 30s".
- Banco embutido (SQLite + sqlite-vec): nada para instalar, é só um arquivo na pasta do app.
- Respostas em JSON são indexadas campo a campo, então dá para buscar só em `erro.mensagem`.
- Funciona offline com um modelo local. Senhas e tokens nunca são indexados.

### Do seu jeito
- Temas (escuro, claro, alto contraste) e importação de temas de outros terminais.
- Atalhos configuráveis por uma tela ou pelo arquivo [`config/atalhos.toml`](config/atalhos.toml). `Ctrl+K` abre a busca e a lista de atalhos, e `Ctrl+W` fecha a aba.
- Plugins, que só fazem o que as permissões aprovadas por você liberam.
- Sincronização de conexões e configurações entre computadores, por git ou por uma pasta na nuvem.

## Como é feito

| Parte | Tecnologia | Por quê |
|---|---|---|
| Aplicativo | [Tauri 2](https://tauri.app) | Usa a WebView do próprio sistema: o app fica pequeno e leve, bem menos pesado que um app em Electron |
| Núcleo | Rust | Terminal (`portable-pty`), SSH e SFTP (`russh`), Docker (`bollard`), cofre de senhas (`keyring`) |
| Interface | TypeScript + React | Telas interativas, com muitas bibliotecas disponíveis |
| Terminal na tela | xterm.js (WebGL) | O mesmo componente do VS Code, rápido e bem testado |
| Configuração | Arquivos TOML | Fáceis de ler e editar à mão, recarregados ao salvar |
| Dados e busca | SQLite + sqlite-vec | Banco num arquivo só, embutido no app, com busca por significado |

O Rust cuida de tudo o que conversa com o sistema e com a rede. A interface só desenha e envia comandos. Assim, senhas e chaves nunca passam pela parte visual do app.

## Situação atual

🚧 **Planejamento concluído, código prestes a começar** (veja [`docs/COMECAR.md`](docs/COMECAR.md)). Até aqui foram definidos:

- O nome, o logo e a paleta de cores ([`docs/marca/`](docs/marca/)).
- A arquitetura, as fases de desenvolvimento e as decisões tomadas, no [plano do projeto](docs/PLANEJAMENTO.md).
- O mockup navegável com 53 telas, incluindo a janela principal escolhida (variante C). Capturas de todas em [`docs/TELAS.md`](docs/TELAS.md).
- O guia de atalhos ([`docs/ATALHOS.md`](docs/ATALHOS.md)) e o modelo do arquivo de atalhos.

**Ordem de desenvolvimento prevista:**
1. **MVP:** janela, abas, shells locais e configuração.
2. **SSH:** conexões, cofre de senhas, ícones automáticos e túneis.
3. **Docker:** containers locais e remotos.
4. **Requisições HTTP e busca inteligente,** que já entram na primeira versão.
5. **Recursos avançados:** SFTP, painéis com broadcast, snippets, histórico, plugins e sincronização.

## Organização da pasta

```
novo-cmd/
├── README.md            este texto
├── LICENSE              GPL-3.0
├── config/
│   └── atalhos.toml     modelo do arquivo de atalhos
└── docs/
    ├── PLANEJAMENTO.md  plano completo e decisões
    ├── COMECAR.md       preparar a máquina e primeira entrega
    ├── IDEIAS.md        ideias para implementar no futuro
    ├── ATALHOS.md       guia dos atalhos de teclado
    ├── TELAS.md         capturas das 53 telas, ligadas ao plano
    ├── telas/           as capturas (WebP, 1440 × 900)
    ├── mockup/          fontes do mockup (.dc.html) e ícones de sistema
    └── marca/           logos e ícones em SVG
```

## Licença

O Hydra Shell é software livre, distribuído sob a **GNU General Public License v3.0 ou posterior** (GPL-3.0-or-later). Você pode usar, estudar, modificar e redistribuir o programa. Quem distribuir uma versão modificada precisa manter a mesma licença e publicar o código-fonte.

Os ícones de sistemas vêm do [Simple Icons](https://simpleicons.org) (CC0), menos o do Windows, que foi desenhado para o projeto. As marcas citadas (Windows, macOS, Ubuntu, Docker etc.) pertencem aos seus donos.
