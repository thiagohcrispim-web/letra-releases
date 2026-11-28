<#
.SYNOPSIS
    Build do sidecar letra-tools.exe via PyInstaller

.DESCRIPTION
    Empacota o Python + fontTools como um executável standalone
    para ser distribuído junto com o app Tauri (externalBin).

.NOTES
    Requer: Python 3.11+, PyInstaller, fontTools, brotli
#>

param(
    [string]$PythonPath = "python",
    [string]$OutputDir = "dist"
)

Write-Host "=== Letra Sidecar Build ===" -ForegroundColor Cyan

# Verificar Python
$pythonVersion = & $PythonPath --version 2>&1
Write-Host "Python: $pythonVersion"

# Instalar dependências
Write-Host "`nInstalando dependências..." -ForegroundColor Yellow
& $PythonPath -m pip install --upgrade pip
& $PythonPath -m pip install fonttools brotli pyinstaller

# Verificar fontTools
try {
    & $PythonPath -c "from fontTools.ttLib import TTFont; print('fontTools OK')"
} catch {
    Write-Error "fontTools não instalado corretamente"
    exit 1
}

# Criar diretório de saída
$outputPath = Join-Path $PSScriptRoot $OutputDir
if (Test-Path $outputPath) {
    Remove-Item $outputPath -Recurse -Force
}
New-Item -ItemType Directory -Path $outputPath | Out-Null

# Build com PyInstaller
Write-Host "`nCompilando com PyInstaller..." -ForegroundColor Yellow
$scriptPath = Join-Path $PSScriptRoot "letra_tools.py"

$pyInstallerArgs = @(
    "--onefile",
    "--name", "letra-tools",
    "--distpath", $outputPath,
    "--workpath", (Join-Path $PSScriptRoot "build"),
    "--specpath", $PSScriptRoot,
    "--clean",
    "--noconfirm",
    "--strip",
    "--optimize", "2",
    "--hidden-import", "fontTools.ttLib",
    "--hidden-import", "fontTools.subset",
    "--hidden-import", "fontTools.varLib",
    "--hidden-import", "fontTools.pens.svgPathPen",
    "--hidden-import", "fontTools.pens.transformPen",
    "--hidden-import", "fontTools.misc.transform",
    "--hidden-import", "fontTools.ttLib.tables._c_m_a_p",
    "--hidden-import", "fontTools.ttLib.tables._n_a_m_e",
    "--hidden-import", "fontTools.unicode",
    "--hidden-import", "fontTools.cu2qu",
    "--hidden-import", "brotli",
    $scriptPath
)

& pyinstaller @pyInstallerArgs

if ($LASTEXITCODE -ne 0) {
    Write-Error "Falha no PyInstaller"
    exit 1
}

# Verificar executável
$exePath = Join-Path $outputPath "letra-tools.exe"
if (Test-Path $exePath) {
    $size = (Get-Item $exePath).Length / 1MB
    Write-Host "`n✓ Build concluído!" -ForegroundColor Green
    Write-Host "Executável: $exePath"
    Write-Host "Tamanho: $([math]::Round($size, 1)) MB"
    
    # Testar
    Write-Host "`nTestando..."
    & $exePath --version
    & $exePath convert --help
} else {
    Write-Error "Executável não encontrado em $exePath"
    exit 1
}

Write-Host "`n=== Próximos passos ===" -ForegroundColor Cyan
Write-Host "1. Copie $exePath para src-tauri/target/release/ (ou configure externalBin no tauri.conf.json)"
Write-Host "2. O Tauri vai empacotar junto no instalador"