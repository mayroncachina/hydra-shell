# Desempenho do terminal: ponto de decisão Tauri × Electron

Medições do roteiro do [COMECAR.md](COMECAR.md#️-ponto-de-decisão-tauri-ou-electron-fim-da-semana-1).

## Como medir

O app tem um modo de medição automática: abre uma aba, despeja texto, mede a digitação,
abre 10 abas, grava um JSON e fecha sozinho.

```powershell
. .\scripts\ambiente.ps1
npx tauri build --no-bundle
$env:HYDRA_BENCH_OUT = "$PWD\.tools\bench\windows-webgl.json"
$env:HYDRA_BENCH_RENDERER = "webgl"   # ou "dom" para comparar sem WebGL
$env:HYDRA_BENCH_SHELL = "wsl"        # padrão no Windows
.\src-tauri\target\release\hydra-shell.exe
```

Linha de base sem interface (só o pty), para separar o que é do terminal e o que é da tela:

```powershell
cd src-tauri
cargo test --release --lib -- --ignored raw_pty_baseline --nocapture
```

Os testes: `yes | head -n 2000000`, `seq 1 1000000` e `cat` de um log de 50 MB, todos no
bash do WSL; eco de 60 teclas; 10 abas abertas e trocas entre elas. CPU é a soma do app com
os processos filhos (WebView2, console e shells), em % da máquina toda. Memória idem,
**incluindo os shells das abas**.

## Windows (21/12/2026)

Ryzen 9 5900XT (16 núcleos), 32 GB, RTX 3060, monitor de 165 Hz, janela de 1280 × 800
(179 × 42 células). Build de release, WebView2 159.

| Teste | WebGL | DOM (sem WebGL) | Só o pty, sem tela |
|---|---|---|---|
| `yes \| head -n 2000000` | 11,7 s · 165 fps · pior quadro 12 ms | 10,4 s · 165 fps · 18 ms | 11,7 s |
| `seq 1 1000000` | 5,9 s · 165 fps · 6 ms | 5,2 s · 165 fps · 6 ms | 5,8 s |
| `cat` de log de 50 MB | 2,9 s (17,9 MB/s) · 163 fps · 12 ms | 2,6 s (19,9 MB/s) · 142 fps · 18 ms | — |
| Quadros acima de 50 ms | 0 | 0 | — |
| CPU durante o despejo | 4 a 8 % | 4 a 8 % | — |
| Eco de tecla (mediana / p95) | 17 / 21 ms | 18 / 19 ms | 1,5 ms |
| Memória com 1 aba | 452 MB | 441 MB | — |
| Memória com 10 abas | 1131 MB | 788 MB | — |
| Troca de aba (mediana / pior) | 5 / 8 ms | 12 / 12 ms | — |

### O que os números dizem

- **A tela não é o gargalo.** O despejo leva o mesmo tempo com e sem interface: quem limita é o
  ConPTY do Windows junto com o `wsl.exe`. A interface ficou em 165 fps o tempo todo, sem
  nenhum quadro travado, com 4 a 8 % de CPU.
- **Digitação:** 17 ms entre apertar a tecla e a letra estar desenhada, contando um quadro de
  tela (6 ms a 165 Hz). Imperceptível.
- **WebGL × DOM:** no Windows os dois são fluidos. O WebGL troca de aba mais rápido, mas
  gasta cerca de 35 MB a mais por aba (um contexto WebGL por terminal). Melhoria futura:
  WebGL só na aba visível.
- **Memória:** os ~450 MB com uma aba incluem o WebView2 (vários processos) e o WSL. É
  comparável a um app Electron, não muito menor; a vantagem do Tauri aqui é o executável
  (5,7 MB) e não a memória.

**Windows: passou.** Depois da troca para o canal em lotes (abaixo), o Windows continuou
igual: 165 fps, nenhum quadro acima de 50 ms, eco de tecla em 18 ms, 459 MB com uma aba e
772 MB com 10.

## Linux pelo WSL (21/12/2026)

Ubuntu 26.04 no WSL2, janela pelo WSLg, WebKitGTK 2.52.6, mesma máquina. **Sem GPU:** o
usuário do WSL não está nos grupos `render` e `video`, então o WebKitGTK desenhou tudo por
software (Mesa sem acesso a `/dev/dri`). É o pior caso possível, e o WSLg não é um desktop
Linux de verdade.

Linha de base do pty no Linux, sem tela: `yes | head -n 2000000` em 0,67 s (8,9 MB/s),
`seq 1 1000000` em 0,41 s, eco de tecla em 0,2 ms. Aqui o pty é rápido, então o que aparece
abaixo é custo da interface.

| Teste | v1: eventos, WebGL | v2: canal em lotes, WebGL | v2: canal em lotes, DOM |
|---|---|---|---|
| `yes \| head -n 2000000` | 8,7 s · 20 fps · pior quadro 3,5 s | 7,7 s · 22 fps · 2,4 s | 8,0 s · 21 fps · 2,6 s |
| `seq 1 1000000` | 6,1 s · 13 fps · 3,4 s | 3,5 s · 25 fps · 0,7 s | 3,5 s · 23 fps · 0,8 s |
| `cat` de log de 50 MB | 3,1 s · 17 fps · 0,9 s | 2,8 s · 24 fps · 0,6 s | 3,2 s · 21 fps · 0,6 s |
| Eco de tecla (mediana) | 48 ms | 48 ms | 48 ms |
| Memória com 1 / 10 abas | — (medida errada na v1) | 666 / 1000 MB | 604 / 856 MB |
| Troca de aba (mediana) | 27 ms | 30 ms | 43 ms |

### O que os números dizem

- **No Linux sem GPU, a tela é o gargalo:** o pty entrega 2 milhões de linhas em 0,7 s e a
  interface leva 8 s, a 20 fps, com travadas de mais de 2 s durante o despejo.
- **O canal em lotes ajudou:** trocar os eventos por um `Channel` com bytes brutos, juntando
  o que chega enquanto a tela está ocupada, quase dobrou o `seq` e cortou a pior travada
  de 3,4 s para 0,7 s. O Windows não mudou.
- **WebGL ou DOM dá quase no mesmo** aqui, porque sem GPU os dois são desenho por software.
- **Eco de 48 ms** com qualquer renderizador: perceptível para quem digita rápido.
- **Uso normal** (digitar, comandos curtos) fica aceitável; despejos grandes travam a janela.

### Com a GPU liberada (render e video)

Depois de pôr o usuário nos grupos `render` e `video`, o Mesa ainda não conseguiu usar o
`/dev/dri` do WSL. Forçando o driver da GPU pelo DirectX (`GALLIUM_DRIVER=d3d12`,
`WEBKIT_DISABLE_DMABUF_RENDERER=1`), a CPU do despejo caiu de 12 % para 3,5 %, sinal de que
a placa passou a desenhar, mas a tela continuou entre **15 e 17 fps** e o eco de tecla em
**48 ms**, os mesmos valores de antes:

| Teste | WebGL pela GPU (d3d12) |
|---|---|
| `yes \| head -n 2000000` | 10,4 s · 15 fps · pior quadro 2,5 s · CPU 3,5 % |
| `seq 1 1000000` | 4,7 s · 15 fps · 1,2 s |
| `cat` de log de 50 MB | 4,0 s · 17 fps · 0,8 s |
| Eco de tecla | 48 ms |

Com a CPU quase parada e a taxa de quadros presa perto de 20 fps em todos os testes, o
limite é **a forma como o WSLg leva a janela para o Windows**, não o WebKitGTK nem o Tauri.
O WSLg não serve para decidir.

### Ainda não dá para decidir

Este teste não separa o que é do WebKitGTK do que é da falta de GPU no WSL. Próximos passos,
do mais barato para o mais caro:

1. ~~Liberar a GPU no WSL e medir de novo~~: feito, o WSLg limita a ~20 fps (acima).
2. Medir num Linux de verdade (máquina ou VM com aceleração), que é o caso do usuário final.
3. Se continuar ruim: um protótipo mínimo em Electron (mesmo xterm.js) medido no mesmo
   ambiente, para comparar lado a lado antes de trocar o núcleo.

Melhorias possíveis no Tauri antes de desistir dele: WebGL só na aba visível; limitar a taxa
de quadros do despejo (descartar o que já saiu da tela, como os terminais nativos fazem).
