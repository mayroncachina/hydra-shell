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
  "temas": []
}
```

- `principal`: arquivo `.js` na própria pasta (opcional; um plugin só de temas não tem código).
- `temas`: temas com `id`, `nome`, `interface` (variáveis CSS sem `--`) e `terminal` (cores do xterm.js).

## Permissões

| Permissão | Libera |
|---|---|
| `notificacoes` | `hydra.notify(texto)` |
| `sessoes` | `hydra.terminal.write(texto)` e `hydra.on("comando", ({ comando, aba }) => …)` |

Sem permissão nenhuma o plugin ainda pode registrar comandos na paleta com `hydra.commands.register(id, rótulo, função)`.

## Isolamento

O código roda num iframe sem origem (`sandbox="allow-scripts"`) com uma política que bloqueia a rede. Ele não enxerga o Hydra, os seus arquivos, o armazenamento nem o núcleo: o único contato é o objeto `hydra`, e cada pedido é conferido contra as permissões aprovadas. O comando **Testar o isolamento** do `ola-hydra` mostra isso na prática.
