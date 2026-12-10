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
