# Hydra Shell — Atalhos de teclado

Como os atalhos funcionam, como configurar e a lista de padrões.
Arquivo modelo: [`config/atalhos.toml`](../config/atalhos.toml).

---

## 1. Três jeitos de ver e mudar atalhos

| Onde | Como abrir | Para quê |
|---|---|---|
| **Lista rápida** | `Ctrl+K` (ou clicar em "Atalhos Ctrl+K" na barra de status) | Consultar e buscar atalhos sem sair do terminal |
| **Configurações › Atalhos de teclado** | `Ctrl+,` → Atalhos | Mudar atalhos clicando em "Alterar" e apertando a nova combinação |
| **Arquivo `atalhos.toml`** | Botão "Abrir atalhos.toml" nas configurações | Editar à mão, versionar no Git, copiar para outra máquina |

A tela de configurações e o arquivo são a mesma coisa: mudar um atualiza o outro na hora.

---

## 2. Onde fica o arquivo

| Sistema | Caminho |
|---|---|
| Windows | `%APPDATA%\HydraShell\atalhos.toml` |
| Linux | `~/.config/hydra-shell/atalhos.toml` |
| macOS | `~/Library/Application Support/HydraShell/atalhos.toml` |

Você só precisa escrever **o que quer mudar**. Uma ação que não aparece no arquivo continua no padrão.

Exemplo mínimo:

```toml
versao = 1

[atalhos]
"app.atalhos"   = "Ctrl+K"     # abrir a lista de atalhos com Ctrl+K
"aba.fechar"    = "Ctrl+W"     # fechar aba com Ctrl+W (vai avisar conflito com o shell)
"app.tela_cheia" = ""          # desativar
```

---

## 3. Como escrever uma combinação

- Teclas separadas por `+`: `"Ctrl+Shift+T"`, `"Alt+Shift+="`, `"F11"`.
- **`Mod`** é a tecla principal de cada sistema:
  - Windows e Linux: `Mod` = **Ctrl+Shift**
  - macOS: `Mod` = **⌘ Cmd**
  - Assim o mesmo arquivo funciona nos três sistemas.
- Vários atalhos para a mesma ação: `["Mod+W", "Ctrl+F4"]`.
- Desativar: `""`.
- Nomes de teclas: `A`–`Z`, `0`–`9`, `F1`–`F12`, `Enter`, `Tab`, `Esc`, `Espaco`, `Backspace`, `Delete`, `Home`, `End`, `PageUp`, `PageDown`, `Cima`, `Baixo`, `Esquerda`, `Direita`, e os símbolos `= - , . / ; ' [ ] \ ``.
- Também são aceitos os nomes em inglês (`Space`, `Up`, `Left`…) e `Cmd`/`Super`/`Win`.

### Só no macOS

Uma seção `[atalhos.macos]` vale apenas no Mac e tem prioridade:

```toml
[atalhos.macos]
"app.tela_cheia" = "Ctrl+Cmd+F"
```

### Macros (atalho que digita um comando)

```toml
[[macro]]
teclas = "Ctrl+Alt+1"
nome   = "Status da API"
enviar = "sudo systemctl status api --no-pager\n"   # \n = Enter
so_em  = ["host:prod-api-01"]                        # opcional: perfil:… ou host:…
```

---

## 4. ⚠️ Conflitos com o shell

O terminal manda para o shell (bash, zsh, PowerShell) toda tecla que o app não usa. Muitos **Ctrl + letra** já têm função lá:

| Tecla | No shell |
|---|---|
| `Ctrl+C` | Interrompe o programa |
| `Ctrl+D` | Sai do shell (fim de entrada) |
| `Ctrl+K` | **Apaga do cursor até o fim da linha** |
| `Ctrl+R` | Busca no histórico de comandos |
| `Ctrl+W` | Apaga a palavra anterior |
| `Ctrl+T` | Troca dois caracteres de lugar |
| `Ctrl+L` | Limpa a tela |
| `Ctrl+A` / `Ctrl+E` | Início / fim da linha |
| `Ctrl+B` | Prefixo do tmux |

Por isso os padrões do Hydra Shell usam **`Mod`** (Ctrl+Shift no Windows/Linux), como o Windows Terminal e o GNOME Terminal.

Dois atalhos com conflito foram **pedidos e estão configurados**:

| Atalho | Ação no Hydra Shell | O que fazia no shell |
|---|---|---|
| `Ctrl+K` | Abrir a lista de atalhos | Apagar até o fim da linha |
| `Ctrl+W` | Fechar a aba | Apagar a palavra anterior |

Regras para não perder a função do shell:
1. A tela de configurações e a lista rápida mostram o aviso de conflito.
2. **Ctrl+K:** apertar duas vezes seguidas fecha a lista e envia o Ctrl+K ao shell.
3. **Ctrl+W:** fechar uma aba por engano é pior, então:
   - aba sem nada rodando (shell local parado no prompt) → fecha na hora;
   - aba com SSH conectado, comando rodando ou túnel ativo → aparece uma faixa na própria aba: **"Fechar esta aba? Enter fecha · Esc cancela · Ctrl+W de novo apaga a palavra no shell"**;
   - a confirmação pode ser desligada em Configurações › Terminal.
4. Para voltar ao padrão sem conflito: `"app.atalhos" = "Mod+K"` e `"aba.fechar" = "Mod+W"` (Ctrl+Shift+K / Ctrl+Shift+W), ou o botão ↺ na tela.

O app também avisa quando dois atalhos usam a mesma combinação.

---

## 5. Atalhos padrão

`Mod` = Ctrl+Shift (Windows/Linux) · ⌘ (macOS)

### Abas
| Ação | ID | Padrão |
|---|---|---|
| Nova aba | `aba.nova` | `Mod+T` |
| Fechar aba | `aba.fechar` | `Mod+W` (configurado: **`Ctrl+W`**) |
| Próxima aba | `aba.proxima` | `Ctrl+Tab` |
| Aba anterior | `aba.anterior` | `Ctrl+Shift+Tab` |
| Ir para a aba 1–9 | `aba.ir_para` | `Ctrl+1…9` |
| Reabrir aba fechada | `aba.reabrir_fechada` | `Mod+Alt+T` |
| Renomear / personalizar sessão | `aba.renomear` | `F2` |

### Painéis
| Ação | ID | Padrão |
|---|---|---|
| Dividir lado a lado | `painel.dividir_lado` | `Alt+Shift+=` |
| Dividir em cima / embaixo | `painel.dividir_baixo` | `Alt+Shift+-` |
| Mover o foco | `painel.foco` | `Alt+Setas` |
| Redimensionar | `painel.redimensionar` | `Alt+Shift+Setas` |
| Maximizar painel | `painel.maximizar` | `Mod+Enter` |
| Fechar painel | `painel.fechar` | `Mod+Alt+W` |
| Digitar em todos os painéis (broadcast) | `painel.broadcast` | `Mod+Alt+B` |

### Terminal
| Ação | ID | Padrão |
|---|---|---|
| Copiar | `terminal.copiar` | `Mod+C` |
| Colar | `terminal.colar` | `Mod+V` |
| Buscar na tela | `terminal.buscar` | `Mod+F` |
| Limpar a tela | `terminal.limpar` | `Mod+L` |
| Aumentar / diminuir fonte | `terminal.fonte_maior` / `terminal.fonte_menor` | `Ctrl+=` / `Ctrl+-` |
| Fonte padrão | `terminal.fonte_padrao` | `Ctrl+0` |
| Rolar uma página | `terminal.rolar_cima` / `terminal.rolar_baixo` | `Shift+PageUp` / `Shift+PageDown` |
| Aceitar a sugestão do histórico | `terminal.sugestao` | `Mod+Espaco` |

### SSH
| Ação | ID | Padrão |
|---|---|---|
| Nova conexão | `ssh.nova_conexao` | `Mod+N` |
| Conexão rápida (buscar host) | `ssh.conexao_rapida` | `Mod+O` |
| Abrir SFTP ao lado | `ssh.sftp` | `Mod+S` |
| Reconectar | `ssh.reconectar` | `Mod+R` |

### Docker
| Ação | ID | Padrão |
|---|---|---|
| Abrir tela de containers | `docker.painel` | `Mod+D` |
| Shell no container selecionado | `docker.shell` | `Mod+Alt+D` |
| Logs do container selecionado | `docker.logs` | `Mod+Alt+L` |

### Requisições e busca
| Ação | ID | Padrão |
|---|---|---|
| Abrir Requisições | `req.painel` | `Mod+H` |
| Trocar ambiente (abre o seletor; depois `1`, `2`, `3`) | `req.ambiente` | `Mod+E` |
| Busca inteligente | `busca.abrir` | `Mod+Alt+F` |

**Atalhos de contexto:** valem só com o foco na tela de Requisições. Ali não existe shell, então `Ctrl` + letra não causa conflito e o aviso não aparece.

| Ação | ID | Padrão |
|---|---|---|
| Enviar requisição | `req.enviar` | `Ctrl+Enter` |
| Cancelar envio | `req.cancelar` | `Esc` |
| Salvar requisição | `req.salvar` | `Ctrl+S` |
| Nova requisição | `req.nova` | `Ctrl+N` |
| Renomear requisição | `req.renomear` | `F2` (no terminal, `F2` continua sendo "Personalizar sessão") |

> Decidido em 08/12/2026: trocar de ambiente **não** usa `Ctrl+1…9` (já é das abas), e "Duplicar requisição" fica sem atalho, só no menu ⋯ (`Ctrl+D` é do shell e `Ctrl+Shift+D` é do Docker).

### Aplicativo
| Ação | ID | Padrão |
|---|---|---|
| Lista de atalhos | `app.atalhos` | `Mod+K` (configurado: **`Ctrl+K`**) |
| Paleta de comandos | `app.paleta` | `Mod+P` |
| Histórico de comandos | `app.historico` | `Mod+Alt+H` |
| Configurações | `app.configuracoes` | `Ctrl+,` (macOS: `Cmd+,`) |
| Mostrar / ocultar barra lateral | `app.barra_lateral` | `Mod+B` |
| Tela cheia | `app.tela_cheia` | `F11` (macOS: `Ctrl+Cmd+F`) |
| Sobre | `app.sobre` | — |

---

## 6. Regras para quem for implementar

- **Ordem de prioridade:** `[atalhos.macos]` (só no Mac) › `[atalhos]` do usuário › padrões embutidos.
- **Recarga:** observar o arquivo (crate `notify`) e aplicar sem reiniciar. Erro de sintaxe: manter os atalhos anteriores e mostrar aviso com a linha do erro.
- **Gravação na tela:** ao clicar em "Alterar", capturar `keydown` só naquele botão; `Esc` cancela, `Backspace` remove o atalho; ignorar teclas modificadoras sozinhas.
- **Conflitos:** avisar se (a) duas ações usam a mesma combinação, (b) é `Ctrl` + letra sem Shift/Alt no Windows/Linux (vai para o shell).
- **Repasse duplo:** atalho que conflita com o shell, apertado 2× em até 400 ms, envia a tecla para o shell.
- **Fechar aba com Ctrl+W:** confirmar só se houver sessão SSH, processo em primeiro plano ou túnel; senão fechar direto. Opção `terminal.confirmar_fechar = "ativa" | "sempre" | "nunca"` em `config.toml`.
- **Salvar da tela para o arquivo:** escrever só as diferenças em relação ao padrão e preservar comentários do usuário (crate `toml_edit`).
- Atalhos globais do sistema (fora da janela) ficam para depois: plugin `tauri-plugin-global-shortcut`.
