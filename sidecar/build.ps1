# Build reproduzível pelo interpretador selecionado, preservando stdout/stderr.
param(
    [string]$PythonPath = "python",
    [string]$OutputDir = "dist"
)
$ErrorActionPreference = "Stop"
& $PythonPath -c "import fontTools, brotli, PyInstaller, PIL, numpy, potrace; print('fontTools', fontTools.__version__, 'PyInstaller', PyInstaller.__version__)"
if ($LASTEXITCODE -ne 0) { throw "Instale fonttools, brotli, pillow, numpy, potracer e pyinstaller no Python selecionado." }
$outputPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot $OutputDir))
$sidecarRoot = [IO.Path]::GetFullPath($PSScriptRoot) + [IO.Path]::DirectorySeparatorChar
if (-not $outputPath.StartsWith($sidecarRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw "A saída deve ficar dentro da pasta sidecar."
}
# Não remover diretórios de saída: PyInstaller substitui apenas o artefato gerado.
New-Item -ItemType Directory -Path $outputPath -Force | Out-Null
& $PythonPath -m PyInstaller --onefile --console --name letra-tools `
    --distpath $outputPath --workpath (Join-Path $PSScriptRoot "build") `
    --specpath $PSScriptRoot --clean --noconfirm `
    --collect-submodules fontTools.ttLib.tables --hidden-import brotli --hidden-import potrace `
    (Join-Path $PSScriptRoot "letra_tools.py")
if ($LASTEXITCODE -ne 0) { throw "Falha no PyInstaller." }
$exePath = Join-Path $outputPath "letra-tools.exe"
& $exePath --version
if ($LASTEXITCODE -ne 0) { throw "Sidecar empacotado não iniciou." }
$target = (& rustc -vV | Select-String '^host: ').ToString().Substring(6).Trim()
if ($LASTEXITCODE -ne 0 -or -not $target) { throw "Não foi possível determinar o target Rust." }
$binDir = Join-Path $PSScriptRoot "../src-tauri/binaries"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
Copy-Item -LiteralPath $exePath -Destination (Join-Path $binDir "letra-tools-$target.exe") -Force
Write-Host "Sidecar validado e preparado para externalBin: $exePath"
Get-Item -LiteralPath $exePath | Select-Object FullName, Length
