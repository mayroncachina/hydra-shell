# Mudanças

Todas as mudanças do Hydra Shell, geradas pelo git-cliff a partir dos commits.

## 0.4.0 — 31/12/2026

### Novidades

- **sincronizacao:** Backup online no Google Drive, com senhas e chaves SSH opcionais

### Correções

- **sobre:** Tela Sobre sem rolagem, centralizada e sem a lista "Feito com"

## 0.3.0 — 29/12/2026

### Novidades

- **terminal:** Ícones do Nerd Fonts em qualquer fonte

## 0.2.1 — 28/12/2026

### Correções

- **atualizacao:** Não dizer que está em dia quando o GitHub não mostra as versões

## 0.2.0 — 28/12/2026

### Novidades

- **containers:** Docker de servidor remoto sem abrir o terminal antes

### Correções

- **barra-superior:** Busca larga e baixa, com lupa e atalho em etiqueta
- **barra-superior:** Logo do Hydra Shell maior

## 0.1.3 — 28/12/2026

### Correções

- **tuneis:** Novo túnel num modal, mesmo sem conexão aberta

## 0.1.2 — 26/12/2026

### Build e CI

- **linux:** Compilar sem avisos no Linux
- Build do Linux na release (.deb, .rpm e AppImage, experimental)

## 0.1.1 — 23/12/2026

### Correções

- **barra-superior:** Campo de busca mais alto

## 0.1.0 — 22/12/2026

### Build e CI

- Release automática com git-cliff pelos tipos de commit

### Outras mudanças

- Planejamento inicial do Hydra Shell
- Remove a comparação de antes e depois
- Adiciona as 53 telas do mockup à documentação
- Scripts para instalar e ativar o ambiente local (Node e Rust em .tools)
- Esqueleto Tauri 2 + React + TypeScript com barra de título própria
- Terminal com abas: pty no Rust, xterm.js e detecção dos shells locais
- Config.toml e atalhos.toml com recarga, e confirmação ao fechar aba
- Modo de medição de desempenho e primeiros números no Windows
- Scripts de ambiente isolado para Linux
- Shell vazio usa o perfil padrão
- Saída do terminal em bytes por canal, em lotes
- Resultados de desempenho no Linux pelo WSL
- Linux pelo WSL com GPU: o WSLg limita a taxa de quadros
- Registra a decisão de seguir no Tauri
- Servidor SSH de teste em container e scripts .ps1 com BOM
- Núcleo SSH com russh: chave, agente, senha e known_hosts no terminal
- Conexões salvas: hosts.toml e leitura do ~/.ssh/config
- Interface SSH: conexão rápida, nova conexão e conexões no menu de abas
- Marca o que a Fase 2 já entrega
- Keyboard-interactive, ProxyJump, reconexão e detecção do sistema do servidor
- Ícones de sistema nas abas SSH, salto nas conexões e SO guardado no hosts.toml
- Fase 2 e parte da 2b concluídas
- Distros do WSL, bolinha de estado do SSH e ícone escolhido à mão
- Tela de containers, shell e logs em abas, local e pela conexão SSH
- 2b concluída e primeira parte da 2c
- Parar também para quem está reiniciando em laço
- Projetos rodando primeiro e imagem longa cortada
- Docker no núcleo: inspecionar, arquivos (listar, baixar, enviar), imagens, volumes, redes e compose
- Inspecionar, Arquivos, Compose, imagens, volumes e redes na tela
- Esc volta dos detalhes, imagem removida pela tag; plano da 2c
- Fase 3: painéis divididos, broadcast, paleta de comandos, temas e restaurar sessões
- Histórico de comandos cifrado, sugestões ao digitar e AltGr como Ctrl+Alt nos atalhos
- Fase 3b: tela de Requisições HTTP com coleções .http, ambientes, segredos no cofre e importação de curl, Postman e Insomnia
- Atalhos valem mesmo com o foco fora do diálogo
- Fase 3b: busca inteligente por palavra (hydra-store com SQLite FTS5) no histórico e nas respostas HTTP, segredos mascarados
- Página de progresso do plano (docs/progresso.html) gerada pelo scripts/progresso.mjs; Fase 1 marcada
- Fase 3b: busca por significado com modelo local (multilingual-e5-small na CPU), baixado só ao ligar e conferido por SHA-256
- Fase 1 completa: copiar e colar com atalho, busca no terminal, links com Ctrl+clique e abas reordenadas arrastando
- Gerar código em curl, JavaScript, Python, HTTPie e PowerShell
- Nova pasta, mover entre coleções e rascunho cifrado que volta se o app fechar
- Manifesto com permissões, execução isolada, comandos na paleta, avisos e temas como pacote
- Rede só para endereços declarados, arquivos próprios, variáveis de ambiente, interceptar colagem e ações, item na barra de título
- Núcleo pela mesma conexão SSH da aba (listar, pastas, renomear, apagar, enviar e baixar com progresso)
- Volta as linhas largas (120) nos arquivos que eu tinha quebrado em 80
- Moldura da janela como nos mockups: trilho, lateral, barra de status e Configurações
- Tela de Arquivos (SFTP) como no mockup
- Local, remoto e SOCKS pelas conexões SSH
- Gravações de sessão no formato asciinema
- Conexão serial: abrir COM e /dev/tty numa aba do terminal
- IA opcional: explicar o último comando e sugerir um comando
- Sincronização entre computadores, cifrada de ponta a ponta
- Botão "Testar conexão" na janela da conexão SSH
- Ícone da distro pelo /etc/os-release quando o nome não diz
- Tela "Sobre" como em docs/telas: banner, sistema, diagnóstico e créditos
- Lista rápida de atalhos (Ctrl+K), como em docs/telas
- Configurações › Atalhos de teclado, como em docs/telas
- Personalizar sessão: nome, ícone e cor da aba, como em docs/telas
- Recolher e expandir todos os grupos
- Corpo multipart com arquivos
- Detalhes da resposta
- Histórico e comparar respostas
- Salvar valor da resposta em variável
- Configurações › Requisições HTTP
- Tela de "Enviando" com as fases
- Erros com diagnóstico
- Requisições e busca: estados vazios e de espera
- Ações das Requisições e da busca
- Enviar pela conexão SSH de uma aba
- Rota por ambiente feita
- Comandos guardados com variáveis
- Boas-vindas na primeira aba
- Ícones próprios: enviar SVG ou PNG
- Ícone do programa em primeiro plano
- Certificado de cliente (mTLS)
- Busca inteligente: snippets no índice
- Busca inteligente: gravações no índice
- Busca inteligente: buscar parecidos
- Busca inteligente: abrir a requisição da resposta achada
- Busca inteligente: reindexar e exportar
- Coleções na pasta do projeto (.hydra/requisicoes)
- Busca inteligente: filtro por host
- Busca inteligente: avisos e erros das abas de logs
- Busca inteligente: filtrar por campo da resposta
- "Ver certificado" e "Enviar pelo SSH" nas telas de erro
- Instaladores do Windows, atualização automática e winget
- Verificar a cada push e gerar a versão a cada tag


