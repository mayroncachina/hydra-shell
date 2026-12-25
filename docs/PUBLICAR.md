# Publicar uma versão

O caminho decidido em 22/12/2026: **instaladores no GitHub e winget** primeiro. Homebrew,
Flathub e AUR ficam para depois.

## O que já está pronto

- **Instaladores do Windows:** `scripts\gerar-instaladores.ps1` gera o NSIS (`-setup.exe`,
  instala só para o usuário, sem pedir administrador) e o MSI. Tudo vai para
  `release\v<versão>\`, que o git ignora. O script não publica nada.
- **Atualização automática:** a tela Sobre verifica e, na versão instalada, oferece
  "Instalar e reiniciar". O atualizador lê o `latest.json` da última versão do GitHub e só
  aceita um instalador assinado com a chave do projeto. A chave pública fica em
  `src-tauri/tauri.conf.json`.
- **winget:** os modelos ficam em `packaging/winget/`. O script preenche versão, endereço e
  SHA-256 em `release\v<versão>\winget\`.

## A chave do atualizador

- A chave privada fica em `%USERPROFILE%\.tauri\hydra-shell.key`, cifrada. A senha dela fica
  no Cofre de Credenciais do Windows, com o nome `HydraShell-assinatura-updater`.
- **Faça uma cópia das duas** (num cofre de senhas, por exemplo). Se perder a chave,
  quem já instalou não recebe mais atualizações automáticas: vai ter que baixar o
  instalador novo à mão.
- Quando a publicação passar para o GitHub Actions, as duas viram segredos do repositório
  (`TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).

Essa chave não é a assinatura de código do Windows: ela só protege a atualização
automática.

## Pelo GitHub Actions (o caminho normal)

- `.github/workflows/verificar.yml`: a cada push na `main` e em todo pull request, roda
  formatação, clippy sem avisos, testes e TypeScript no Windows e no Linux.
- `.github/workflows/release.yml`: a cada push na `main` que traga um commit `feat`, `fix`,
  `perf`, `sec` ou de quebra de compatibilidade, o git-cliff calcula a próxima versão pelos
  tipos de commit (ver `cliff.toml` e os combinados em `docs/COMECAR.md`), atualiza o
  `CHANGELOG.md` e a versão nos arquivos, faz o commit `chore(release): vX.Y.Z` com a tag,
  gera no Windows o `-setup.exe` e os `.msi`, e no Linux o `.deb`, o `.rpm` e o
  `.AppImage`, com as assinaturas e o `latest.json`, e cria a versão no GitHub como **rascunho**, com as notas do changelog. Pela aba Actions dá para rodar à
  mão e forçar `patch`, `minor` ou `major`. A primeira versão sai como 0.1.0.

Antes da primeira vez, cadastre em Settings › Secrets and variables › Actions:
`TAURI_SIGNING_PRIVATE_KEY` (o conteúdo do arquivo da chave) e
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (a senha). Sem eles o build da versão falha.

Para lançar:

1. Faça commits com os tipos certos e envie para a `main`. Não mexa na versão à mão.
2. Na página de versões, confira o rascunho e publique. O atualizador só enxerga a versão
   publicada e marcada como Latest.
3. Mande o manifesto para o winget (passo 4 abaixo).

## Passo a passo de uma versão gerada no computador

1. Suba a versão em `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` e `package.json`.
2. Rode `.\scripts\gerar-instaladores.ps1 -Notas "o que mudou"`.
3. No GitHub, crie a versão `v<versão>` (não como rascunho nem pré-lançamento: o
   atualizador só enxerga a marcada como Latest) e anexe:
   - `Hydra.Shell_<versão>_x64-setup.exe`
   - `Hydra.Shell_<versão>_x64-setup.exe.sig`
   - `Hydra.Shell_<versão>_x64_pt-BR.msi`
   - `latest.json`
4. Para o winget: com a versão publicada, faça um fork de
   [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) e copie os três
   arquivos de `release\v<versão>\winget\` para `manifests/h/HydraShell/HydraShell/<versão>/`.
   Antes de abrir o pull request, confira com `winget validate` e `winget install --manifest`.
   Nas versões seguintes, o `wingetcreate update` faz isso sozinho.

## O que falta e quanto custa: assinatura de código do Windows

Sem assinatura, o Windows mostra o aviso do SmartScreen ("O Windows protegeu o computador")
ao abrir o instalador, e o winget aceita o pacote mesmo assim. As opções:

| Opção | Custo | Observação |
|---|---|---|
| **SignPath Foundation** | grátis | Para projetos de código aberto com licença OSI (GPL serve) e repositório público. O certificado sai em nome da SignPath Foundation, a assinatura roda no GitHub Actions e o projeto precisa citar o SignPath. |
| **Azure Artifact Signing** (antigo Trusted Signing) | US$ 9,99 por mês | Hoje só para empresas dos EUA, Canadá, União Europeia e Reino Unido, e pessoas físicas dos EUA e Canadá. Do Brasil, não dá. |
| **Certificado OV comprado** (Sectigo, SSL.com e outros) | uns US$ 200 a 400 por ano | Vem num token físico ou num serviço na nuvem. O SmartScreen continua avisando até o app juntar reputação. |

Recomendação: pedir o SignPath Foundation quando o repositório estiver público. Até lá,
publicar sem assinatura e avisar na página da versão que o aviso do SmartScreen é esperado.

## Depois

- macOS no workflow de versão.
- Testar o Linux em uso real: hoje ele só compila e passa nos testes no CI (Ubuntu 24.04;
  pede glibc 2.39 por causa do ONNX Runtime da busca semântica), por isso sai
  marcado como experimental nas notas da versão.
- Homebrew (cask), Flathub e AUR.
