# Telas do Hydra Shell

Capturas das 53 telas do [mockup](https://claude.ai/artifact/JCfAwuSDsarJBaUoUKZuiW) (versão de 09/12/2026, depois das duas rodadas de ajustes), na ordem do canvas. Cada tela aponta para a parte do [plano](PLANEJAMENTO.md) que ela ilustra e para o arquivo-fonte em [`mockup/`](mockup/).

As capturas são de uma janela de 1440 × 900 (a da Marca pega a página inteira). Os arquivos `.dc.html` só abrem dentro do Claude Design; as imagens que eles usam (`/_blob/…`) estão em [`marca/`](marca/) e [`mockup/icones/`](mockup/icones/), conforme [`mockup/imagens.json`](mockup/imagens.json).

## Índice

- [1 · Janela principal](#1--janela-principal): [Janela principal](#mainc), [Painéis divididos + broadcast](#paineisbroadcast)
- [2 · Primeira execução e avisos](#2--primeira-execução-e-avisos): [Primeira execução · boas-vindas animada](#boasvindas), [Confirmar fechar aba](#fecharaba), [Atualização disponível](#atualizacoes), [Erros de conexão](#errosconexao), [Estados vazios](#estadosvazios)
- [3 · Conexões e sessões](#3--conexões-e-sessões): [Nova conexão SSH](#novaconexao), [Conexão rápida](#conexaorapida), [Personalizar sessão — nome, ícone e cor](#personalizarsessao), [Túneis](#tuneis), [Arquivos · SFTP](#sftp), [Gravações de sessão](#gravacoes)
- [4 · Produtividade](#4--produtividade): [Paleta de comandos](#paletacomandos), [Snippets](#snippets), [Histórico de comandos](#historico)
- [5 · Requisições HTTP e busca inteligente](#5--requisições-http-e-busca-inteligente): [Requisições HTTP](#requisicoes), [Requisições › confirmação em produção](#requisicoesproducao), [Importar coleção](#importarcolecao), [Busca inteligente](#buscainteligente), [Requisições › escolher ambiente](#ambienteseletor), [Ambientes e variáveis](#ambientes), [Requisições › criar e editar](#requisicaoeditar), [Requisições › resposta: headers, cookies, tempo](#respostadetalhes), [Requisições › histórico e comparar](#historicorequisicoes), [Requisições › salvar valor em variável](#extrairvariavel), [Requisições › gerar código](#gerarcodigo), [Requisições › enviando](#requisicaoenviando), [Erros das requisições](#errosrequisicoes), [Vazios e espera · Requisições e busca](#vaziosrequisicoes), [Paleta de comandos › requisições e busca](#paletarequisicoes)
- [6 · Docker e Kubernetes](#6--docker-e-kubernetes): [Containers › Logs](#containers), [Containers › Shell](#containersshell), [Containers › Estatísticas](#containersstats), [Containers › Inspecionar](#containersinspect), [Containers › Arquivos](#containersfiles), [Docker › Imagens, volumes e redes](#dockerrecursos), [Docker Compose](#dockercompose), [Kubernetes](#kubernetes)
- [7 · Configurações](#7--configurações): [Configurações › Aparência e temas](#configaparencia), [Configurações › Terminal](#configterminal), [Configurações › Perfis locais](#configperfis), [Configurações › Conexões SSH](#configssh), [Configurações › Atalhos de teclado](#configatalhos), [Configurações › Plugins](#configplugins), [Configurações › Sincronização](#configsync), [Configurações › Dados e busca](#configdados), [Configurações › Requisições HTTP](#confighttp)
- [8 · Ajuda](#8--ajuda): [Atalhos rápidos](#atalhosrapidos), [Sobre o Hydra Shell](#sobre)
- [9 · Marca](#9--marca): [Marca Hydra Shell](#marca)
- [10 · Alternativas não escolhidas da janela principal](#10--alternativas-não-escolhidas-da-janela-principal): [Alternativa A · abas no topo + barra lateral de hosts](#main), [Alternativa B · sessões na lateral + blocos de comando](#mainb)

## 1 · Janela principal

### MainC

**Janela principal (escolhida: C)** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · [Barra lateral](PLANEJAMENTO.md#barra-lateral-pedido-do-usuário) · Fonte: [`MainC.dc.html`](mockup/MainC.dc.html)

[![Janela principal (escolhida: C)](telas/MainC.webp)](telas/MainC.webp)

### PaineisBroadcast

**Painéis divididos + broadcast** · No plano: [Fase 3 — Produtividade](PLANEJAMENTO.md#fase-3--produtividade) · Fonte: [`PaineisBroadcast.dc.html`](mockup/PaineisBroadcast.dc.html)

[![Painéis divididos + broadcast](telas/PaineisBroadcast.webp)](telas/PaineisBroadcast.webp)

## 2 · Primeira execução e avisos

### BoasVindas

**Primeira execução · boas-vindas animada** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · Fonte: [`BoasVindas.dc.html`](mockup/BoasVindas.dc.html)

[![Primeira execução · boas-vindas animada](telas/BoasVindas.webp)](telas/BoasVindas.webp)

### FecharAba

**Confirmar fechar aba (Ctrl+W)** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · [Atalhos de teclado](PLANEJAMENTO.md#atalhos-de-teclado-pedido-do-usuário) · Fonte: [`FecharAba.dc.html`](mockup/FecharAba.dc.html)

[![Confirmar fechar aba (Ctrl+W)](telas/FecharAba.webp)](telas/FecharAba.webp)

### Atualizacoes

**Atualização disponível** · No plano: [Fase 5 — Extras](PLANEJAMENTO.md#fase-5--extras) · Fonte: [`Atualizacoes.dc.html`](mockup/Atualizacoes.dc.html)

[![Atualização disponível](telas/Atualizacoes.webp)](telas/Atualizacoes.webp)

### ErrosConexao

**Erros de conexão** · No plano: [Fase 2 — SSH](PLANEJAMENTO.md#fase-2--ssh) · [7. Segurança](PLANEJAMENTO.md#7-segurança) · Fonte: [`ErrosConexao.dc.html`](mockup/ErrosConexao.dc.html)

[![Erros de conexão](telas/ErrosConexao.webp)](telas/ErrosConexao.webp)

### EstadosVazios

**Estados vazios** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · Fonte: [`EstadosVazios.dc.html`](mockup/EstadosVazios.dc.html)

[![Estados vazios](telas/EstadosVazios.webp)](telas/EstadosVazios.webp)

## 3 · Conexões e sessões

### NovaConexao

**Nova conexão SSH** · No plano: [Fase 2 — SSH](PLANEJAMENTO.md#fase-2--ssh) · [Fase 2b — Ícones automáticos por sistema](PLANEJAMENTO.md#fase-2b--ícones-automáticos-por-sistema--pedido-do-usuário) · Fonte: [`NovaConexao.dc.html`](mockup/NovaConexao.dc.html)

[![Nova conexão SSH](telas/NovaConexao.webp)](telas/NovaConexao.webp)

### ConexaoRapida

**Conexão rápida (Ctrl+Shift+O)** · No plano: [Fase 2 — SSH](PLANEJAMENTO.md#fase-2--ssh) · Fonte: [`ConexaoRapida.dc.html`](mockup/ConexaoRapida.dc.html)

[![Conexão rápida (Ctrl+Shift+O)](telas/ConexaoRapida.webp)](telas/ConexaoRapida.webp)

### PersonalizarSessao

**Personalizar sessão — nome, ícone e cor** · No plano: [Personalizar sessão](PLANEJAMENTO.md#personalizar-sessão-pedido-do-usuário) · [Fase 2b — Ícones automáticos por sistema](PLANEJAMENTO.md#fase-2b--ícones-automáticos-por-sistema--pedido-do-usuário) · Fonte: [`PersonalizarSessao.dc.html`](mockup/PersonalizarSessao.dc.html)

[![Personalizar sessão — nome, ícone e cor](telas/PersonalizarSessao.webp)](telas/PersonalizarSessao.webp)

### Tuneis

**Túneis** · No plano: [Fase 5 — Extras](PLANEJAMENTO.md#fase-5--extras) · Fonte: [`Tuneis.dc.html`](mockup/Tuneis.dc.html)

[![Túneis](telas/Tuneis.webp)](telas/Tuneis.webp)

### SFTP

**Arquivos · SFTP** · No plano: [Fase 5 — Extras](PLANEJAMENTO.md#fase-5--extras) · Fonte: [`SFTP.dc.html`](mockup/SFTP.dc.html)

[![Arquivos · SFTP](telas/SFTP.webp)](telas/SFTP.webp)

### Gravacoes

**Gravações de sessão** · No plano: [Fase 5 — Extras](PLANEJAMENTO.md#fase-5--extras) · Fonte: [`Gravacoes.dc.html`](mockup/Gravacoes.dc.html)

[![Gravações de sessão](telas/Gravacoes.webp)](telas/Gravacoes.webp)

## 4 · Produtividade

### PaletaComandos

**Paleta de comandos (Ctrl+Shift+P)** · No plano: [Fase 3 — Produtividade](PLANEJAMENTO.md#fase-3--produtividade) · Fonte: [`PaletaComandos.dc.html`](mockup/PaletaComandos.dc.html)

[![Paleta de comandos (Ctrl+Shift+P)](telas/PaletaComandos.webp)](telas/PaletaComandos.webp)

### Snippets

**Snippets** · No plano: [Fase 3 — Produtividade](PLANEJAMENTO.md#fase-3--produtividade) · Fonte: [`Snippets.dc.html`](mockup/Snippets.dc.html)

[![Snippets](telas/Snippets.webp)](telas/Snippets.webp)

### Historico

**Histórico de comandos** · No plano: [Fase 3 — Produtividade](PLANEJAMENTO.md#fase-3--produtividade) · Fonte: [`Historico.dc.html`](mockup/Historico.dc.html)

[![Histórico de comandos](telas/Historico.webp)](telas/Historico.webp)

## 5 · Requisições HTTP e busca inteligente

### Requisicoes

**Requisições HTTP** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`Requisicoes.dc.html`](mockup/Requisicoes.dc.html)

[![Requisições HTTP](telas/Requisicoes.webp)](telas/Requisicoes.webp)

### RequisicoesProducao

**Requisições › confirmação em produção** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`RequisicoesProducao.dc.html`](mockup/RequisicoesProducao.dc.html)

[![Requisições › confirmação em produção](telas/RequisicoesProducao.webp)](telas/RequisicoesProducao.webp)

### ImportarColecao

**Importar coleção (Postman, Insomnia, .http, curl)** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`ImportarColecao.dc.html`](mockup/ImportarColecao.dc.html)

[![Importar coleção (Postman, Insomnia, .http, curl)](telas/ImportarColecao.webp)](telas/ImportarColecao.webp)

### BuscaInteligente

**Busca inteligente (multi-vetor)** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`BuscaInteligente.dc.html`](mockup/BuscaInteligente.dc.html)

[![Busca inteligente (multi-vetor)](telas/BuscaInteligente.webp)](telas/BuscaInteligente.webp)

### AmbienteSeletor

**Requisições › escolher ambiente** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`AmbienteSeletor.dc.html`](mockup/AmbienteSeletor.dc.html)

[![Requisições › escolher ambiente](telas/AmbienteSeletor.webp)](telas/AmbienteSeletor.webp)

### Ambientes

**Ambientes e variáveis** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`Ambientes.dc.html`](mockup/Ambientes.dc.html)

[![Ambientes e variáveis](telas/Ambientes.webp)](telas/Ambientes.webp)

### RequisicaoEditar

**Requisições › criar e editar** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`RequisicaoEditar.dc.html`](mockup/RequisicaoEditar.dc.html)

[![Requisições › criar e editar](telas/RequisicaoEditar.webp)](telas/RequisicaoEditar.webp)

### RespostaDetalhes

**Requisições › resposta: headers, cookies, tempo** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`RespostaDetalhes.dc.html`](mockup/RespostaDetalhes.dc.html)

[![Requisições › resposta: headers, cookies, tempo](telas/RespostaDetalhes.webp)](telas/RespostaDetalhes.webp)

### HistoricoRequisicoes

**Requisições › histórico e comparar** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`HistoricoRequisicoes.dc.html`](mockup/HistoricoRequisicoes.dc.html)

[![Requisições › histórico e comparar](telas/HistoricoRequisicoes.webp)](telas/HistoricoRequisicoes.webp)

### ExtrairVariavel

**Requisições › salvar valor em variável** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`ExtrairVariavel.dc.html`](mockup/ExtrairVariavel.dc.html)

[![Requisições › salvar valor em variável](telas/ExtrairVariavel.webp)](telas/ExtrairVariavel.webp)

### GerarCodigo

**Requisições › gerar código** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`GerarCodigo.dc.html`](mockup/GerarCodigo.dc.html)

[![Requisições › gerar código](telas/GerarCodigo.webp)](telas/GerarCodigo.webp)

### RequisicaoEnviando

**Requisições › enviando (Cancelar)** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`RequisicaoEnviando.dc.html`](mockup/RequisicaoEnviando.dc.html)

[![Requisições › enviando (Cancelar)](telas/RequisicaoEnviando.webp)](telas/RequisicaoEnviando.webp)

### ErrosRequisicoes

**Erros das requisições** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`ErrosRequisicoes.dc.html`](mockup/ErrosRequisicoes.dc.html)

[![Erros das requisições](telas/ErrosRequisicoes.webp)](telas/ErrosRequisicoes.webp)

### VaziosRequisicoes

**Vazios e espera · Requisições e busca** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`VaziosRequisicoes.dc.html`](mockup/VaziosRequisicoes.dc.html)

[![Vazios e espera · Requisições e busca](telas/VaziosRequisicoes.webp)](telas/VaziosRequisicoes.webp)

### PaletaRequisicoes

**Paleta de comandos › requisições e busca** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · Fonte: [`PaletaRequisicoes.dc.html`](mockup/PaletaRequisicoes.dc.html)

[![Paleta de comandos › requisições e busca](telas/PaletaRequisicoes.webp)](telas/PaletaRequisicoes.webp)

## 6 · Docker e Kubernetes

### Containers

**Containers › Logs** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`Containers.dc.html`](mockup/Containers.dc.html)

[![Containers › Logs](telas/Containers.webp)](telas/Containers.webp)

### ContainersShell

**Containers › Shell** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`ContainersShell.dc.html`](mockup/ContainersShell.dc.html)

[![Containers › Shell](telas/ContainersShell.webp)](telas/ContainersShell.webp)

### ContainersStats

**Containers › Estatísticas** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`ContainersStats.dc.html`](mockup/ContainersStats.dc.html)

[![Containers › Estatísticas](telas/ContainersStats.webp)](telas/ContainersStats.webp)

### ContainersInspect

**Containers › Inspecionar** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`ContainersInspect.dc.html`](mockup/ContainersInspect.dc.html)

[![Containers › Inspecionar](telas/ContainersInspect.webp)](telas/ContainersInspect.webp)

### ContainersFiles

**Containers › Arquivos** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`ContainersFiles.dc.html`](mockup/ContainersFiles.dc.html)

[![Containers › Arquivos](telas/ContainersFiles.webp)](telas/ContainersFiles.webp)

### DockerRecursos

**Docker › Imagens, volumes e redes** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`DockerRecursos.dc.html`](mockup/DockerRecursos.dc.html)

[![Docker › Imagens, volumes e redes](telas/DockerRecursos.webp)](telas/DockerRecursos.webp)

### DockerCompose

**Docker Compose** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`DockerCompose.dc.html`](mockup/DockerCompose.dc.html)

[![Docker Compose](telas/DockerCompose.webp)](telas/DockerCompose.webp)

### Kubernetes

**Kubernetes** · No plano: [Fase 2c — Docker](PLANEJAMENTO.md#fase-2c--docker--pedido-do-usuário) · Fonte: [`Kubernetes.dc.html`](mockup/Kubernetes.dc.html)

[![Kubernetes](telas/Kubernetes.webp)](telas/Kubernetes.webp)

## 7 · Configurações

### ConfigAparencia

**Configurações › Aparência e temas** · No plano: [Fase 3 — Produtividade](PLANEJAMENTO.md#fase-3--produtividade) · [6. Configuração](PLANEJAMENTO.md#6-configuração-rascunho) · Fonte: [`ConfigAparencia.dc.html`](mockup/ConfigAparencia.dc.html)

[![Configurações › Aparência e temas](telas/ConfigAparencia.webp)](telas/ConfigAparencia.webp)

### ConfigTerminal

**Configurações › Terminal** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · [6. Configuração](PLANEJAMENTO.md#6-configuração-rascunho) · Fonte: [`ConfigTerminal.dc.html`](mockup/ConfigTerminal.dc.html)

[![Configurações › Terminal](telas/ConfigTerminal.webp)](telas/ConfigTerminal.webp)

### ConfigPerfis

**Configurações › Perfis locais** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · [6. Configuração](PLANEJAMENTO.md#6-configuração-rascunho) · Fonte: [`ConfigPerfis.dc.html`](mockup/ConfigPerfis.dc.html)

[![Configurações › Perfis locais](telas/ConfigPerfis.webp)](telas/ConfigPerfis.webp)

### ConfigSSH

**Configurações › Conexões SSH** · No plano: [Fase 2 — SSH](PLANEJAMENTO.md#fase-2--ssh) · [6. Configuração](PLANEJAMENTO.md#6-configuração-rascunho) · Fonte: [`ConfigSSH.dc.html`](mockup/ConfigSSH.dc.html)

[![Configurações › Conexões SSH](telas/ConfigSSH.webp)](telas/ConfigSSH.webp)

### ConfigAtalhos

**Configurações › Atalhos de teclado** · No plano: [Atalhos de teclado](PLANEJAMENTO.md#atalhos-de-teclado-pedido-do-usuário) · Fonte: [`ConfigAtalhos.dc.html`](mockup/ConfigAtalhos.dc.html)

[![Configurações › Atalhos de teclado](telas/ConfigAtalhos.webp)](telas/ConfigAtalhos.webp)

### ConfigPlugins

**Configurações › Plugins** · No plano: [Fase 4 — Plugins](PLANEJAMENTO.md#fase-4--plugins) · Fonte: [`ConfigPlugins.dc.html`](mockup/ConfigPlugins.dc.html)

[![Configurações › Plugins](telas/ConfigPlugins.webp)](telas/ConfigPlugins.webp)

### ConfigSync

**Configurações › Sincronização** · No plano: [Fase 5 — Extras](PLANEJAMENTO.md#fase-5--extras) · Fonte: [`ConfigSync.dc.html`](mockup/ConfigSync.dc.html)

[![Configurações › Sincronização](telas/ConfigSync.webp)](telas/ConfigSync.webp)

### ConfigDados

**Configurações › Dados e busca** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · [6. Configuração](PLANEJAMENTO.md#6-configuração-rascunho) · Fonte: [`ConfigDados.dc.html`](mockup/ConfigDados.dc.html)

[![Configurações › Dados e busca](telas/ConfigDados.webp)](telas/ConfigDados.webp)

### ConfigHttp

**Configurações › Requisições HTTP** · No plano: [Fase 3b — Requisições HTTP e busca inteligente](PLANEJAMENTO.md#fase-3b--requisições-http-e-busca-inteligente--pedido-do-usuário--entra-na-primeira-versão-decidido-em-08122026) · [6. Configuração](PLANEJAMENTO.md#6-configuração-rascunho) · Fonte: [`ConfigHttp.dc.html`](mockup/ConfigHttp.dc.html)

[![Configurações › Requisições HTTP](telas/ConfigHttp.webp)](telas/ConfigHttp.webp)

## 8 · Ajuda

### AtalhosRapidos

**Atalhos rápidos (Ctrl+K)** · No plano: [Atalhos de teclado](PLANEJAMENTO.md#atalhos-de-teclado-pedido-do-usuário) · Fonte: [`AtalhosRapidos.dc.html`](mockup/AtalhosRapidos.dc.html)

[![Atalhos rápidos (Ctrl+K)](telas/AtalhosRapidos.webp)](telas/AtalhosRapidos.webp)

### Sobre

**Sobre o Hydra Shell** · No plano: [Tela "Sobre"](PLANEJAMENTO.md#tela-sobre) · Fonte: [`Sobre.dc.html`](mockup/Sobre.dc.html)

[![Sobre o Hydra Shell](telas/Sobre.webp)](telas/Sobre.webp)

## 9 · Marca

### Marca

**Marca Hydra Shell** · No plano: [2. Marca](PLANEJAMENTO.md#2-marca) · Fonte: [`Marca.dc.html`](mockup/Marca.dc.html)

[![Marca Hydra Shell](telas/Marca.webp)](telas/Marca.webp)

## 10 · Alternativas não escolhidas da janela principal

### Main

**Alternativa A · abas no topo + barra lateral de hosts** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · Fonte: [`Main.dc.html`](mockup/Main.dc.html)

[![Alternativa A · abas no topo + barra lateral de hosts](telas/Main.webp)](telas/Main.webp)

### MainB

**Alternativa B · sessões na lateral + blocos de comando** · No plano: [Fase 1 — MVP](PLANEJAMENTO.md#fase-1--mvp) · Fonte: [`MainB.dc.html`](mockup/MainB.dc.html)

[![Alternativa B · sessões na lateral + blocos de comando](telas/MainB.webp)](telas/MainB.webp)
