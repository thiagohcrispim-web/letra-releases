# Compila o letra-mcp.exe (servidor MCP) e prepara para o instalador (externalBin do Tauri).
$ErrorActionPreference = "Stop"
$root = Join-Path $PSScriptRoot ".."
$manifest = Join-Path $root "src-tauri/Cargo.toml"
$target = (& rustc -vV | Select-String '^host: ').ToString().Substring(6).Trim()
$binDir = Join-Path $root "src-tauri/binaries"
$dest = Join-Path $binDir "letra-mcp-$target.exe"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
# O build do Tauri exige que o externalBin já exista: um arquivo vazio basta até a cópia real.
if (-not (Test-Path $dest)) { New-Item -ItemType File -Path $dest | Out-Null }
cargo build --release --bin letra-mcp --manifest-path $manifest
if ($LASTEXITCODE -ne 0) { throw "Falha ao compilar o letra-mcp." }
$exe = Join-Path $root "src-tauri/target/release/letra-mcp.exe"
Copy-Item -LiteralPath $exe -Destination $dest -Force
Write-Host "letra-mcp preparado para externalBin."
