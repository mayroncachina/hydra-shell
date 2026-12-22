# SPDX-License-Identifier: GPL-3.0-or-later
#
# Gera os instaladores do Windows (NSIS e MSI), assinados para o atualizador, e prepara
# a pasta da versão: arquivos com o nome que o GitHub vai mostrar, o latest.json do
# atualizador e o manifesto do winget com o SHA-256 do instalador.
#
# Não publica nada. O que sai fica em release/v<versão>/.
#
# A chave do atualizador fica fora do projeto, em %USERPROFILE%\.tauri\hydra-shell.key
# (cifrada), e a senha dela no Cofre de Credenciais do Windows
# ("HydraShell-assinatura-updater"). Sem as duas, o instalador sai sem a assinatura do
# atualizador e o script avisa.
#
# Uso:  .\scripts\gerar-instaladores.ps1 [-Notas "o que mudou"]

param(
    [string]$Notas = ""
)

$ErrorActionPreference = "Stop"
$raiz = Split-Path -Parent $PSScriptRoot
Set-Location $raiz
. (Join-Path $PSScriptRoot "ambiente.ps1") | Out-Null

$config = Get-Content (Join-Path $raiz "src-tauri\tauri.conf.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$versao = $config.version
$repositorio = "mayroncachina/hydra-shell"
$tag = "v$versao"

# ── Chave do atualizador ────────────────────────────────────────────────────
$chave = Join-Path $env:USERPROFILE ".tauri\hydra-shell.key"
$assinado = $false
if (Test-Path $chave) {
    try {
        [void][Windows.Security.Credentials.PasswordVault, Windows.Security.Credentials, ContentType = WindowsRuntime]
        $cofre = New-Object Windows.Security.Credentials.PasswordVault
        $credencial = $cofre.Retrieve("HydraShell-assinatura-updater", "hydra-shell.key")
        $credencial.RetrievePassword()
        $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $chave -Raw
        $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $credencial.Password
        $assinado = $true
    } catch {
        Write-Warning "Senha da chave do atualizador não encontrada no Cofre de Credenciais."
    }
} else {
    Write-Warning "Chave do atualizador não encontrada em $chave."
}

try {
    npm run tauri build -- --bundles nsis,msi
    if ($LASTEXITCODE -ne 0) { throw "O build falhou." }
} finally {
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
}

# ── Pasta da versão ─────────────────────────────────────────────────────────
$alvo = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $raiz "src-tauri\target" }
$bundle = Join-Path $alvo "release\bundle"
$saida = Join-Path $raiz "release\$tag"
New-Item -ItemType Directory -Force $saida | Out-Null

# O GitHub troca espaço por ponto no nome dos arquivos da versão.
function Copiar-Arquivo($arquivo) {
    $nome = $arquivo.Name -replace " ", "."
    Copy-Item $arquivo.FullName (Join-Path $saida $nome) -Force
    return $nome
}

$nsis = Get-ChildItem (Join-Path $bundle "nsis") -Filter "*_$versao*-setup.exe" | Select-Object -First 1
$msi = Get-ChildItem (Join-Path $bundle "msi") -Filter "*_$versao*_pt-BR.msi" | Select-Object -First 1
if (-not $nsis -or -not $msi) { throw "Instaladores não encontrados em $bundle." }
$nomeNsis = Copiar-Arquivo $nsis
$nomeMsi = Copiar-Arquivo $msi

if ($assinado) {
    $sig = Get-Item "$($nsis.FullName).sig"
    Copiar-Arquivo $sig | Out-Null
    $manifesto = [ordered]@{
        version   = $versao
        notes     = $Notas
        pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        platforms = [ordered]@{
            "windows-x86_64" = [ordered]@{
                signature = (Get-Content $sig.FullName -Raw).Trim()
                url       = "https://github.com/$repositorio/releases/download/$tag/$nomeNsis"
            }
        }
    }
    $json = $manifesto | ConvertTo-Json -Depth 5
    [IO.File]::WriteAllText((Join-Path $saida "latest.json"), $json, (New-Object Text.UTF8Encoding $false))
}

# ── Manifesto do winget ─────────────────────────────────────────────────────
$sha = (Get-FileHash (Join-Path $saida $nomeNsis) -Algorithm SHA256).Hash
$modelos = Join-Path $raiz "packaging\winget"
$destinoWinget = Join-Path $saida "winget"
New-Item -ItemType Directory -Force $destinoWinget | Out-Null
foreach ($modelo in Get-ChildItem $modelos -Filter "*.yaml") {
    $texto = [IO.File]::ReadAllText($modelo.FullName)
    $texto = $texto.Replace("{versao}", $versao).Replace("{sha256}", $sha).Replace(
        "{url}", "https://github.com/$repositorio/releases/download/$tag/$nomeNsis")
    [IO.File]::WriteAllText((Join-Path $destinoWinget $modelo.Name), $texto, (New-Object Text.UTF8Encoding $false))
}

Write-Host ""
Write-Host "Pronto: $saida"
Get-ChildItem $saida -Recurse -File | ForEach-Object { Write-Host "  $($_.FullName.Substring($saida.Length + 1))" }
if (-not $assinado) { Write-Warning "Sem latest.json: o atualizador não vai achar esta versão." }
