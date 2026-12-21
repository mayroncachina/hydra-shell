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

**Windows: passou.** Falta o Linux, que é onde está o risco (WebKitGTK).

## Linux

Pendente.
