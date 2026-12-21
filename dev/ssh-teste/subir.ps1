# SPDX-License-Identifier: GPL-3.0-or-later
# Gera a chave de teste (se faltar), constrói a imagem e sobe o servidor SSH de teste.
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$chaves = Join-Path $raiz '.tools\ssh-teste'
New-Item -ItemType Directory -Force $chaves | Out-Null
$chave = Join-Path $chaves 'chave-teste'
if (-not (Test-Path $chave)) {
    ssh-keygen -q -t ed25519 -N '""' -C 'hydra-shell-teste' -f $chave
}
$ctx = Join-Path $env:TEMP 'hydra-ssh-teste'
Remove-Item -Recurse -Force $ctx -ErrorAction SilentlyContinue
New-Item -ItemType Directory $ctx | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'Dockerfile') $ctx
Copy-Item "$chave.pub" (Join-Path $ctx 'chave-teste.pub')
docker build -q -t hydra-ssh-teste $ctx
docker rm -f hydra-ssh-teste 2>$null | Out-Null
docker run -d --name hydra-ssh-teste -p 127.0.0.1:2222:22 -p 127.0.0.1:2223:2223 hydra-ssh-teste | Out-Null
Write-Host 'Servidor de teste em 127.0.0.1:2222, e 127.0.0.1:2223 só com keyboard-interactive (usuário hydra)'
