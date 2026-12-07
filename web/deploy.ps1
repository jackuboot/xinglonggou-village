# ============================================================
# One-click: build content -> deploy dist/ to CloudBase hosting root
# Usage: powershell -ExecutionPolicy Bypass -File deploy.ps1
# ============================================================
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$ENV_ID = "hushed-lark-d0g1cfkyfceac8151"
$HOST = "https://hushed-lark-d0g1cfkyfceac8151-1253692163.tcloudbaseapp.com"

node scripts\build.js
if ($LASTEXITCODE -ne 0) { Write-Host "[X] Build failed, deploy cancelled." -ForegroundColor Red; exit 1 }

tcb hosting deploy dist / -e $ENV_ID
if ($LASTEXITCODE -ne 0) { Write-Host "[X] Deploy failed." -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "[OK] Live: $HOST/" -ForegroundColor Green
