# SPDX-License-Identifier: GPL-3.0-or-later
#
# Instala Node e Rust dentro de .tools/ no projeto (Windows x64), sem mexer
# no sistema. Pré-requisitos que ficam no Windows e não dá para isolar:
#   - Ferramentas de Build do Visual Studio 2022 com "Desenvolvimento para desktop com C++"
#   - WebView2 (já vem no Windows 10 e 11)
#
# Uso (na raiz do projeto):
#   .\scripts\instalar-ambiente.ps1

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$versaoNode = 'v22.24.0'

$raiz = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $raiz '.tools'
$dl = Join-Path $tools 'dl'
New-Item -ItemType Directory -Force $dl | Out-Null

function Confirmar-Hash($arquivo, $esperado) {
    $obtido = (Get-FileHash $arquivo -Algorithm SHA256).Hash.ToLower()
    if ($obtido -ne $esperado.ToLower()) {
        throw "Hash não confere para $arquivo (esperado $esperado, obtido $obtido)"
    }
}

# Node (zip portátil)
$nodeDir = Join-Path $tools 'node'
if (-not (Test-Path (Join-Path $nodeDir 'node.exe'))) {
    $zip = "node-$versaoNode-win-x64.zip"
    Write-Host "Baixando Node $versaoNode..."
    Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$versaoNode/$zip" -OutFile (Join-Path $dl $zip)
    $somas = (Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/$versaoNode/SHASUMS256.txt").Content
    $esperado = (($somas -split "`n") | Where-Object { $_ -match " $zip$" }).Split(' ')[0]
    Confirmar-Hash (Join-Path $dl $zip) $esperado
    Expand-Archive (Join-Path $dl $zip) -DestinationPath $tools -Force
    Rename-Item (Join-Path $tools "node-$versaoNode-win-x64") $nodeDir
}

# Rust (rustup com RUSTUP_HOME e CARGO_HOME no projeto)
$env:RUSTUP_HOME = Join-Path $tools 'rustup'
$env:CARGO_HOME = Join-Path $tools 'cargo'
if (-not (Test-Path (Join-Path $env:CARGO_HOME 'bin\cargo.exe'))) {
    $base = 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc'
    $init = Join-Path $dl 'rustup-init.exe'
    Write-Host 'Baixando rustup...'
    Invoke-WebRequest -UseBasicParsing "$base/rustup-init.exe" -OutFile $init
    $esperado = (Invoke-WebRequest -UseBasicParsing "$base/rustup-init.exe.sha256").Content
    if ($esperado -is [byte[]]) { $esperado = [Text.Encoding]::ASCII.GetString($esperado) }
    Confirmar-Hash $init $esperado.Split(' ')[0].Trim()
    & $init -y --no-modify-path --profile minimal --default-toolchain stable -c rustfmt -c clippy
}

Write-Host ''
Write-Host 'Pronto. Para usar neste terminal:  . .\scripts\ambiente.ps1' -ForegroundColor Green
