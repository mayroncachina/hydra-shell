# Dúvidas e decisões tomadas durante a implementação

Registro das dúvidas que surgiram e do que foi decidido sem consultar, para revisão.

| # | Dúvida | Decisão | Como mudar |
|---|---|---|---|
| 1 | "Implementar tudo conforme os MD": quais MD? | Os documentos do repositório (`PLANEJAMENTO`, `COMECAR`, `ATALHOS`) e o seu padrão `claudeMD-Gen-std.md` (processo, validação, sem coautoria) | — |
| 2 | Os commits antigos têm `Co-Authored-By`; seu padrão diz para não usar | Commits sem coautoria | Pedir para reescrever as mensagens da `DEV` antes do push |
| 3 | Não havia `user.name`/`user.email` no git | Autor `breni`, passado só em cada commit. Os primeiros commits da `DEV` usam o e-mail da sua conta; os demais usam `breni@localhost`, porque a permissão de privacidade bloqueou o e-mail nos comandos | Configurar `git config user.email` e rodar `git rebase --exec "git commit --amend --no-edit --reset-author" 9d63528` |
| 4 | Fazer push da `DEV`? | Não. Só commits locais | `git push -u origin DEV` |
| 5 | Sem `sudo`, não dá para instalar as bibliotecas do Tauri | Rust instalado no seu usuário (comando do `COMECAR.md`); o app é compilado numa imagem Docker (`docker/dev.Dockerfile`) | Rodar os comandos de `COMECAR.md` §1 |
| 6 | O fallback de canvas do plano não existe no xterm 6 | Fallback para o renderizador DOM | Fixar xterm 5.x se o canvas for necessário |
| 7 | Eventos ou canais do Tauri para a saída do terminal? | Canais (`Channel`), indicados para alto volume | — |
| 8 | `russh-keys` está parado | Usado o módulo `russh::keys` | — |
| 9 | Docker remoto sem expor porta: como? | HTTP direto sobre o canal `direct-streamlocal` do SSH, sem porta local | — |
| 10 | Shell dentro de container | `docker exec -it` (local ou no servidor), em vez de anexar pela API | — |
| 11 | Qualidade da busca por significado com o `multilingual-e5-small` do plano | Mantido. Medido com o modelo real: acerta paráfrases em português, mas o exemplo do README ("timeout no pagamento" → "gateway não respondeu") ficou em 3º de 5, e "disco cheio" não achou "no space left on device". A busca por palavra continua sendo o padrão | Avaliar um modelo maior ou busca híbrida (palavra + significado) e ajustar o texto do README |
| 12 | Modelo no instalador? | Não. Baixado só ao ligar o recurso; ocupa cerca de 460 MB em disco, e não os 118 MB previstos | Usar uma versão quantizada |
| 13 | Mostrar segredos na tela ou no código gerado? | Não. Sem botão "Mostrar"; no código gerado os segredos ficam como `{{nome}}` | Criar um comando que devolva o segredo sob confirmação |
| 14 | Senha digitada no diálogo de conexão | Passa pela interface uma vez, a caminho do cofre; não é gravada em arquivo | Pedir a senha por janela nativa |
| 15 | Botão "Explicar erro" do README | Fora: a escolha da IA está em aberto no plano | Decidir o provedor (ou modelo local) |
| 16 | Atualização automática | Não incluída: precisa de chaves de assinatura e de onde publicar | Definir onde hospedar as versões |
| 17 | Rascunho de requisição ao fechar o app | Não guardado, porque o rascunho pode ter segredo ainda não movido para o cofre | Guardar só depois de extrair os segredos |
| 18 | Integração com o shell | Só em shells locais bash, zsh e PowerShell; em SSH e cmd não há marcas ✓✕ nem histórico | Injetar o script também na sessão SSH (altera o shell do servidor) |
| 19 | Socket do Docker remoto | Fixo em `/var/run/docker.sock` | Tornar configurável por host (Podman sem root usa outro) |
| 20 | Base da imagem de build | Debian 13 (`node:22-trixie`): o modelo local exige glibc 2.38+ | Compilar sem `local-model` em sistemas antigos |
| 21 | Reconexão automática | 3 tentativas (2, 5 e 15 s) quando a ligação SSH cai sem código de saída | Ajustar em `src/terminal/engine.ts` |
| 22 | Importar do Termius, conexão serial, mapa do Compose | Não feitos | Priorizar numa próxima etapa |
| 23 | Teste "Tauri × Electron" da semana 1 | Não dá para julgar desempenho numa tela virtual; segue Tauri, com a interface isolada em `src/core/` | Medir num Windows e num Linux reais |
| 24 | "Salvar layout" automático ou manual? | Manual, pela paleta, para não reabrir conexões sozinho | Restaurar ao abrir, se preferir |
