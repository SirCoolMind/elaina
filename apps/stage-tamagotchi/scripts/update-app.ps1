# Builds the desktop app again after a change of its source code, and opens it.
# The app starts this script and then closes. When a step fails, the build from before comes back.
param([Parameter(Mandatory)][int]$AppProcess)

$App = Split-Path -Parent $PSScriptRoot
$Repository = Split-Path -Parent (Split-Path -Parent $App)
$Out = Join-Path $App 'out'
$Previous = Join-Path $App 'out-previous.local'
$Host.UI.RawUI.WindowTitle = 'Updating Elaina'

function Start-Elaina {
    Start-Process -FilePath (Join-Path $App 'node_modules\electron\dist\electron.exe') -ArgumentList '.' -WorkingDirectory $App
}

Write-Host 'Elaina closes...'
Wait-Process -Id $AppProcess -Timeout 60 -ErrorAction SilentlyContinue
if (Get-Process -Id $AppProcess -ErrorAction SilentlyContinue) {
    Write-Host 'Elaina is still open, so nothing was built. Close it and run this script again.' -ForegroundColor Red
    exit 1
}
Start-Sleep -Seconds 2

if (Test-Path -LiteralPath $Previous) { Remove-Item -LiteralPath $Previous -Recurse -Force }
if (Test-Path -LiteralPath $Out) { Copy-Item -LiteralPath $Out -Destination $Previous -Recurse }

Write-Host 'Building the new version. This takes some minutes. Keep this window open.'
Set-Location $Repository
$env:NODE_OPTIONS = ''
& cmd.exe /d /c pnpm install --frozen-lockfile --prefer-offline
if ($LASTEXITCODE -eq 0) { & cmd.exe /d /c pnpm -F '@proj-airi/stage-tamagotchi' exec electron-vite build }

if ($LASTEXITCODE -eq 0) {
    Write-Host 'Done. Elaina opens now.' -ForegroundColor Green
    Start-Elaina
    Start-Sleep -Seconds 5
    exit 0
}

Write-Host 'The build failed. The version from before opens. The change is still in the source code.' -ForegroundColor Red
if (Test-Path -LiteralPath $Previous) {
    if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Recurse -Force }
    Move-Item -LiteralPath $Previous -Destination $Out
}
Start-Elaina
Read-Host 'Press Enter to close this window'
