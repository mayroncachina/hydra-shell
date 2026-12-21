# SPDX-License-Identifier: GPL-3.0-or-later
#
# Ativa o ambiente de desenvolvimento do Hydra Shell só no terminal atual.
# Node e Rust ficam em .tools/ dentro do projeto; nada é instalado no sistema
# nem gravado no PATH do usuário.
#
# Uso (na raiz do projeto):
#   . .\scripts\ambiente.ps1
#
# Se o Windows bloquear scripts ("a execução de scripts foi desabilitada"),
# libere só para o terminal atual antes:
#   Set-ExecutionPolicy -Scope Process Bypass
#
# Para instalar as ferramentas do zero numa máquina nova:
#   .\scripts\instalar-ambiente.ps1

$raiz = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $raiz '.tools'

if (-not (Test-Path (Join-Path $tools 'node\node.exe'))) {
    Write-Warning "Ferramentas não encontradas em $tools. Rode .\scripts\instalar-ambiente.ps1 antes."
    return
}

$env:RUSTUP_HOME = Join-Path $tools 'rustup'
$env:CARGO_HOME = Join-Path $tools 'cargo'
$env:npm_config_cache = Join-Path $tools 'npm-cache'
$env:npm_config_prefix = Join-Path $tools 'npm-global'
# Binários do ONNX Runtime (busca por significado) baixados pelo build ficam aqui também.
$env:ORT_CACHE_DIR = Join-Path $tools 'ort'

$caminhos = @(
    (Join-Path $tools 'node'),
    (Join-Path $tools 'npm-global'),
    (Join-Path $tools 'cargo\bin'),
    (Join-Path $raiz 'node_modules\.bin')
)
$env:Path = (($caminhos + ($env:Path -split ';')) | Where-Object { $_ } | Select-Object -Unique) -join ';'

Write-Host "Hydra Shell: ambiente ativo neste terminal" -ForegroundColor Green
Write-Host ("  node  " + (& node --version))
Write-Host ("  rustc " + ((& rustc --version) -replace '^rustc ', ''))
