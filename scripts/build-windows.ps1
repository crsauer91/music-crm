# Builds the Music CRM Windows installers (.msi and setup .exe) on this PC. No GitHub Actions needed.
# Usage, from the repo folder in PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\build-windows.ps1
# Installs anything missing with winget (Rust, Node 22, Visual Studio C++ Build Tools).
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

function Say($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
              [Environment]::GetEnvironmentVariable("Path", "User") + ";" +
              (Join-Path $env:USERPROFILE ".cargo\bin")
}
function Need-Winget {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "winget is not available. Install the missing tool by hand (see README), then run this script again."
  }
}

Refresh-Path

Say "Checking Visual Studio C++ Build Tools"
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$hasMsvc = (Test-Path $vswhere) -and (& $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
if (-not $hasMsvc) {
  Need-Winget
  winget install --id Microsoft.VisualStudio.2022.BuildTools -e --accept-package-agreements --accept-source-agreements `
    --override "--quiet --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
}

Say "Checking Rust"
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  Need-Winget
  winget install --id Rustlang.Rustup -e --accept-package-agreements --accept-source-agreements
  Refresh-Path
}
rustup default stable | Out-Null

Say "Checking Node 22+"
$nodeOk = $false
if (Get-Command node -ErrorAction SilentlyContinue) {
  $nodeOk = [int](node -p "process.versions.node.split('.')[0]") -ge 22
}
if (-not $nodeOk) {
  Need-Winget
  winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
  Refresh-Path
}
Write-Host "Using Node $(node -v)"

Say "Installing JavaScript packages"
npm ci
if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }

Say "Building the installers (takes a few minutes the first time)"
npm run tauri build
if ($LASTEXITCODE -ne 0) { throw "Build failed" }

$bundle = "src-tauri\target\release\bundle"
Say "Done"
Get-ChildItem "$bundle\msi\*.msi", "$bundle\nsis\*.exe" | ForEach-Object { Write-Host $_.FullName }
Write-Host "Run either installer. On the SmartScreen warning click More info > Run anyway (the build is not code-signed)."
explorer.exe (Resolve-Path $bundle)
