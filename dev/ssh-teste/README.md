# Servidor SSH de teste

Container local para testar o SSH do Hydra Shell sem tocar em servidores reais.
Escuta só em `127.0.0.1:2222`.

| | |
|---|---|
| Usuário | `hydra` |
| Senha | `hydra-teste` (só deste container) |
| Chave | `.tools/ssh-teste/chave-teste` (gerada na hora, fora do git) |

```powershell
.\dev\ssh-teste\subir.ps1      # gera a chave, constrói e sobe o container
docker rm -f hydra-ssh-teste   # derruba
```
