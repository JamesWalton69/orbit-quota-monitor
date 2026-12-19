# install-orbit-app.ps1 - installs the native Orbit Quota Monitor as a standalone app.
#
# Copies the built executable, dashboard bundle and tray icons into
# %LOCALAPPDATA%\Programs\OrbitQuotaMonitor, seeds the saved quota state on
# first install, and creates Start Menu + Desktop shortcuts. The project folder
# is no longer needed after this runs.
#
# Run build-orbit-native.ps1 first (and `npm run build:site` after UI changes).

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\OrbitQuotaMonitor'
$exe = Join-Path $root 'orbit-monitor.exe'
$site = Join-Path $root 'webview-ui\site'

if (-not (Test-Path $exe)) {
    throw "Missing $exe. Build it first with build-orbit-native.ps1 (or npm run build:native)."
}
if (-not (Test-Path (Join-Path $site 'index.html'))) {
    throw "Missing $site\index.html. Build it first with: npm --prefix webview-ui run build:site"
}

# Stop any running copy (from this folder or a previous install) before replacing files.
Get-Process orbit-monitor -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 500

New-Item -ItemType Directory -Force -Path $installDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $installDir 'webview-ui') | Out-Null

Copy-Item $exe (Join-Path $installDir 'orbit-monitor.exe') -Force

$destSite = Join-Path $installDir 'webview-ui\site'
if (Test-Path $destSite) {
    Remove-Item $destSite -Recurse -Force
}
Copy-Item $site $destSite -Recurse -Force

foreach ($icon in @('orbit-on.ico', 'orbit-off.ico', 'orbit.ico')) {
    $src = Join-Path $root $icon
    if (Test-Path $src) {
        Copy-Item $src (Join-Path $installDir $icon) -Force
    }
}

# Keep the installed state on upgrades; seed it from the dev folder on first install.
$srcState = Join-Path $root '.orbit-state.json'
$dstState = Join-Path $installDir '.orbit-state.json'
if ((Test-Path $srcState) -and -not (Test-Path $dstState)) {
    Copy-Item $srcState $dstState -Force
}

$target = Join-Path $installDir 'orbit-monitor.exe'
$iconPath = Join-Path $installDir 'orbit.ico'
if (-not (Test-Path $iconPath)) {
    $iconPath = $target
}

$shell = New-Object -ComObject WScript.Shell
$shortcuts = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Orbit Quota Monitor App.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Orbit Quota Monitor App.lnk')
)
foreach ($lnk in $shortcuts) {
    $sc = $shell.CreateShortcut($lnk)
    $sc.TargetPath = $target
    $sc.WorkingDirectory = $installDir
    $sc.IconLocation = "$iconPath,0"
    $sc.Description = 'Orbit Quota Monitor - background tray quota dashboard'
    $sc.Save()
}

Start-Process -FilePath $target -WorkingDirectory $installDir
Write-Host "Installed to $installDir"
Write-Host 'Started orbit-monitor.exe - dashboard: http://127.0.0.1:3456'
