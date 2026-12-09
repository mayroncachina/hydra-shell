# Hydra Shell: ideias para o futuro

Ideias levantadas em 08/12/2026 (seções 6 e 7 acrescentadas no mesmo dia) que **ainda não estão no plano nem no mockup**. Ficam guardadas aqui para implementar depois do que já está planejado em [PLANEJAMENTO.md](PLANEJAMENTO.md).

As marcadas com ⭐ são as que mais combinam com o Hydra Shell.

**Como usar este arquivo:** quando uma ideia for aprovada, mova-a para a fase certa no PLANEJAMENTO.md, desenhe a tela no mockup e marque aqui com ✅ e a data.

---

## Prioridade sugerida

| Ordem | Ideia | Fase sugerida | Por quê |
|---|---|---|---|
| 1 | Modo Quake e "Abrir Hydra Shell aqui" | junto da Fase 1 | São pequenas e fazem as pessoas usarem o app todo dia |
| 2 | Proteção em produção | junto da Fase 2 (SSH) | Combina com as abas vermelhas e evita desastres |
| 3 | Workspaces salvos | junto da Fase 2 | Aproveita abas, painéis e túneis já planejados |
| 4 | Autocompletar visual | Fase 3 | É o que mais diferencia de um terminal comum |
| 5 | Runbooks | Fase 4 | Puxa o uso em equipe |
| ✅ | ~~Busca inteligente com banco embutido~~ → **movida para o PLANEJAMENTO, Fase 3b (primeira versão), 08/12/2026** | — | Aproveita histórico, logs e snippets que o app já guarda |
| ✅ | ~~Cliente HTTP simples~~ → **movido para o PLANEJAMENTO, Fase 3b (primeira versão), 08/12/2026** | — | Pequeno, e usa SSH, túneis e cofre que o app já tem |

---

## 1. Segurança no dia a dia

- [ ] ⭐ **Proteção em produção:** em abas vermelhas (grupo Produção), comandos perigosos pedem confirmação extra, mostrando o nome do servidor.
  - Exemplos: `rm -rf`, `DROP TABLE`, `TRUNCATE`, `shutdown`, `reboot`, `docker system prune`, `kubectl delete`.
  - Lista de padrões configurável em arquivo.
  - Objetivo: evitar o "achei que estava no staging".
- [ ] ⭐ **Modo apresentação:** esconde IPs, senhas, tokens e e-mails na tela durante reuniões ou gravações. Liga e desliga por atalho.
- [ ] **Desbloqueio por biometria:** Windows Hello ou Touch ID para abrir o cofre de senhas.
- [ ] **Enviar minha chave para o servidor:** um clique que faz o mesmo que o `ssh-copy-id`.

## 2. Terminal mais esperto

- [ ] ⭐ **Autocompletar visual:** enquanto a pessoa digita, sugere comandos, opções, hosts, containers e branches do git, com uma explicação curta de cada opção.
- [ ] **IA opcional** (depende da decisão "IA" em aberto no PLANEJAMENTO):
  - descrever o que quer fazer e receber o comando sugerido, que **só roda depois de confirmar**;
  - explicar um comando antes de rodar;
  - resumir um log grande;
  - dar vida ao botão "Explicar erro", que já está no mockup.
- [ ] **Links inteligentes:**
  - `src/app.ts:42` abre no editor na linha certa;
  - um IP oferece conectar por SSH;
  - um hash do git mostra o commit.
- [ ] **Visualizar na hora:** JSON e CSV formatados como tabela, e imagens dentro do terminal (protocolos sixel/kitty).
- [ ] **Alerta no log:** avisa quando aparecer "ERROR" ou outra palavra escolhida num `tail -f`, mesmo com a aba em segundo plano.

## 3. Servidores

- [ ] ⭐ **Workspaces salvos:** um nome, como "Plantão", que abre num clique vários servidores, os logs, os túneis e o painel do Docker, já divididos na tela.
- [ ] **Saúde do servidor na barra de status:** CPU, memória e disco do host conectado, lidos por um canal separado (igual à detecção do sistema), sem aparecer no terminal.
- [ ] **Outros protocolos:**
  - Telnet;
  - **porta serial**, para Raspberry Pi, roteadores e placas;
  - Mosh, que mantém a sessão viva no 4G ou no Wi-Fi ruim.
- [ ] **Nuvens:** listar máquinas da AWS, Azure, GCP e DigitalOcean e conectar direto, sem cadastrar uma por uma (inclui AWS SSM, sem abrir a porta 22).
- [ ] **Editar arquivo remoto:** abrir um arquivo do servidor no VS Code local e salvar de volta automaticamente.

## 4. Trabalho em equipe

- [ ] ⭐ **Runbooks:** documentos com passo a passo e blocos de comando que rodam com um clique, como "Como fazer deploy" ou "Como reiniciar o banco".
  - Guardados em Markdown dentro do projeto (`.hydra/runbooks/`), para irem junto no git.
  - Úteis para plantão e para quem está chegando no time.
- [ ] **Compartilhar sessão ao vivo:** mandar um link para alguém só assistir ou também digitar, para resolver um problema a dois.
- [ ] **Hosts da equipe:** uma lista de servidores compartilhada, em que cada pessoa usa a própria chave.

## 5. Integração com o sistema

- [ ] ⭐ **Modo Quake:** o terminal desce do topo da tela com um atalho global (F12) e some quando a pessoa aperta de novo.
- [ ] ⭐ **"Abrir Hydra Shell aqui"** no clique direito do Explorer (Windows), do Finder (macOS) e do Nautilus (Linux).
- [ ] **Terminal padrão do Windows:** opção para o Windows abrir o Hydra Shell no lugar do console antigo.
- [ ] **Ícone na bandeja,** com conexões rápidas e túneis ativos.
- [ ] **Pasta de projeto:** um arquivo `.hydra/` na pasta abre as abas, as variáveis e os comandos do projeto.
- [ ] **Tarefas do projeto:** detectar scripts do `package.json`, do `Makefile` e do `Cargo.toml` e oferecer rodar com um clique.

## 6. Dados e busca inteligente (banco embutido) · ✅ aprovado em 08/12/2026

> Entrou na **primeira versão**: ver PLANEJAMENTO.md, Fase 3b, e as telas do grupo 5 e Configurações › Dados e busca no mockup. O texto abaixo fica como histórico da decisão.

- [ ] ⭐ **Banco embutido, sem instalação:** um arquivo na pasta de dados do app, que abre junto com o Hydra Shell.
- [ ] ⭐ **Busca inteligente** (por significado, não só por palavra) em histórico, logs, gravações, snippets e runbooks.
  - Exemplos: "como eu reiniciei o nginx mês passado?", "erro de timeout no pagamento".
- [ ] **Biblioteca própria `hydra-store`:** armazenamento + vetores + indexação automática de JSON, num crate Rust separado. Assim serve ao Hydra Shell e a qualquer módulo ou app irmão no futuro.

### Opções de banco embutido
| Banco | Tipo | Vetores | Observação |
|---|---|---|---|
| **SQLite + sqlite-vec** | SQL, também guarda JSON | Sim (busca exata) | **Escolha para começar.** Minúsculo, um arquivo só, muito estável. Bom até algumas centenas de milhares de vetores |
| **LanceDB** | Colunar, feito para IA | Sim, com índice rápido e **multi-vetor nativo** | Rust, embutido, também tem versão para Node (caso Electron). Usar se o multi-vetor virar o centro |
| **SurrealDB (embutido)** | **NoSQL** (documentos JSON + grafos) | Sim (HNSW) | JSON como está + vetores no mesmo lugar. Mais pesado |
| redb / sled | Chave-valor (Rust) | Não | Leves, mas a parte vetorial seria nossa |

### Modelo de vetores (embeddings)
- Local e offline com `fastembed` (Rust, ONNX), com modelos pequenos de 30 a 130 MB.
- **Baixar o modelo só quando a pessoa ligar o recurso**, para não pesar o instalador. Opção de usar uma API em vez do modelo local.

### Multi-vetor automático por estrutura JSON
1. Recebe um JSON (resposta de API, log estruturado, `docker inspect`…).
2. Percorre a estrutura e gera **um vetor por caminho de texto**: `usuario.nome`, `pedido.itens[].descricao`, `erro.mensagem`. Cada vetor leva o caminho como metadado.
3. Números, datas e booleanos não viram vetor: ficam como **filtros** normais.
4. Busca em dois modos: **documento inteiro** (o trecho mais parecido decide a nota) ou **só num caminho** ("procurar só em `erro.mensagem`").
5. Mais preciso que um vetor único para o JSON inteiro, porque cada vetor sabe de onde veio a informação.

## 7. Cliente HTTP simples (Requisições) · ✅ aprovado em 08/12/2026

> Entrou na **primeira versão**: ver PLANEJAMENTO.md, Fase 3b, e as telas do grupo 5 no mockup. O texto abaixo fica como histórico da decisão.

Um painel "Requisições" para **importar coleções prontas e rodar**, sem tentar ser um Postman completo.

- [ ] ⭐ **Importar:**
  - coleção do **Postman** (formato v2.1, `.json`), com pastas, variáveis e ambientes;
  - exportação do **Insomnia** (`.json`);
  - arquivos **`.http`** do VS Code (REST Client), que são texto puro e vão bem no git;
  - **colar um comando `curl`**, que vira uma requisição.
- [ ] **Rodar:** método, URL, cabeçalhos, corpo e autenticação (Bearer, Basic, API key). A resposta aparece com JSON formatado, status, tempo e tamanho.
- [ ] **Ambientes:** trocar entre `dev`, `staging` e `produção` (`{{base_url}}`, `{{token}}`). **Tokens e senhas vão para o cofre**, nunca para o arquivo.
- [ ] **Vantagens só do Hydra Shell:**
  - mandar a requisição **pela conexão SSH ou por um túnel**, para chamar APIs internas que só o servidor enxerga;
  - **"Copiar como curl"** e **"Rodar no terminal"** para levar a requisição para a aba;
  - ambiente vermelho de **produção** pede confirmação para métodos que alteram dados (POST, PUT, PATCH, DELETE), igual à proteção em produção (seção 1).
- [ ] **Histórico de respostas** salvo no banco embutido (seção 6). Os JSON de resposta são indexados por multi-vetor, então dá para buscar "aquela resposta com erro de saldo insuficiente".
- [ ] **Fora do escopo** (para continuar simples): testes automatizados com scripts, mock server, documentação de API, trabalho em equipe na nuvem.

**Fase sugerida:** depois da Fase 4. Primeiro **importar + rodar + ambientes**, depois a ida pelo SSH/túnel e por último o histórico indexado.
