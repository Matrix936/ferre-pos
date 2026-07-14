param()

$ErrorActionPreference = "Stop"

$appDataRoot = Join-Path $env:APPDATA "Ferre-POS"
$workspaceRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

$targets = @(
  "ferreteria.db",
  "ferreteria.db-wal",
  "ferreteria.db-shm",
  "ferreteria.db.plaintext.bak",
  "ferreteria.db.enc"
) | ForEach-Object { Join-Path $appDataRoot $_ }

if ($workspaceRoot) {
  $targets += @(
    (Join-Path $workspaceRoot "src-tauri\\ferreteria.db"),
    (Join-Path $workspaceRoot "src-tauri\\ferreteria.db-wal"),
    (Join-Path $workspaceRoot "src-tauri\\ferreteria.db-shm"),
    (Join-Path $workspaceRoot "src-tauri\\ferreteria.db.enc"),
    (Join-Path $workspaceRoot "src-tauri\\ferreteria.db.plaintext.bak"),
    (Join-Path $workspaceRoot "src-tauri\\ferreteria.db.legacy")
  )
}

Write-Host "Reiniciando base local de pruebas en: $appDataRoot"

foreach ($target in $targets) {
  if (Test-Path $target) {
    Remove-Item -LiteralPath $target -Force
    Write-Host "Eliminado: $target"
  }
}

Write-Host "Listo. La siguiente vez que abras Ferre-POS se recreará una base limpia."
