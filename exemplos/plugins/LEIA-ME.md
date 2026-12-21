# Plugins de exemplo

Copie uma destas pastas para a pasta de plugins do Hydra e ligue o plugin em **Plugins: gerenciar** (paleta, `Ctrl+Shift+P`).

- Windows: `%APPDATA%\HydraShell\plugins\`
- Linux: `~/.config/hydra-shell/plugins/`
- macOS: `~/Library/Application Support/HydraShell/plugins/`

## Formato

Cada plugin é uma pasta com o nome do `id` e um `plugin.json`:

```json
{
  "id": "meu-plugin",
  "nome": "Meu plugin",
  "versao": "1.0.0",
  "descricao": "O que ele faz",
  "permissoes": ["notificacoes"],
  "principal": "main.js",
  "temas": [],
  "rede": [],
  "ambiente": {}
}
```

- `principal`: arquivo `.js` na própria pasta (opcional; um plugin só de temas não tem código).
- `rede`: endereços que o plugin pode chamar, como `api.exemplo.com`, `*.exemplo.com` ou `localhost:8080` (exige a permissão `rede`).
- `ambiente`: variáveis que entram nos shells locais abertos depois (exige a permissão `ambiente`). `PATH`, `TERM` e outras que mudariam qual programa roda não são aceitas.
- `temas`: temas com `id`, `nome`, `interface` (variáveis CSS sem `--`) e `terminal` (cores do xterm.js).

## Permissões

| Permissão | Libera |
|---|---|
| `notificacoes` | `hydra.notify(texto)` |
| `sessoes` | `hydra.terminal.write(texto)`, `hydra.on("comando", ({ comando, aba }) => …)` e `hydra.intercept("colar", …)` |
| `rede` | `hydra.fetch(url, { method, headers, body })`, só para os endereços de `rede`; sem cookies, até 2 MB, redirecionamento só dentro da lista |
| `arquivos` | `hydra.arquivos.ler/gravar/listar/apagar(nome)`, numa pasta só do plugin (`plugins-dados/<id>`), até 1 MB por arquivo |
| `ambiente` | as variáveis de `ambiente` nos shells locais |

Sem permissão nenhuma o plugin ainda pode:

- registrar comandos na paleta com `hydra.commands.register(id, rótulo, função)`;
- pôr um item na barra de título com `hydra.status.set(texto, idDoComando)` (clicar roda o comando) e tirar com `hydra.status.clear()`;
- interceptar as ações da paleta com `hydra.intercept("acao", (id) => false)` para barrar.

## Interceptar

`hydra.intercept(tipo, função)`: a função recebe o valor e pode devolver `false` (barra), um texto novo (só em `colar`) ou nada (segue igual). Cada plugin tem 1,5 s para responder; se não responder, é ignorado.

| Tipo | Recebe | Permissão |
|---|---|---|
| `colar` | o texto colado no terminal | `sessoes` |
| `acao` | o id da ação escolhida na paleta | nenhuma |

Se um plugin passar a pedir uma permissão, um endereço ou uma variável que você ainda não aprovou, ele fica desligado até você ligar de novo.

## Isolamento

O código roda num iframe sem origem (`sandbox="allow-scripts"`) com uma política que bloqueia a rede. Ele não enxerga o Hydra, os seus arquivos, o armazenamento nem o núcleo: o único contato é o objeto `hydra`, e cada pedido é conferido contra as permissões aprovadas. O comando **Testar o isolamento** do `ola-hydra` mostra isso na prática.
