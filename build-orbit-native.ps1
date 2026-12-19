# build-orbit-native.ps1 - builds the single native Orbit Quota Monitor executable.
#
# Replaces the old two-process stack (C# tray host orbit-monitor.exe + Node.js
# orbit-core.cjs) with one native Win32 executable written in C and compiled
# straight to machine code. No console window, no Node.js, no .NET runtime,
# no child processes.
#
# Output: orbit-monitor.exe (GUI subsystem) next to this script.
# Runtime files needed beside the exe at launch:
#   - webview-ui\site\*        (built dashboard bundle)
#   - orbit-on.ico / orbit-off.ico (tray icons; falls back to the system icon)
#   - .orbit-state.json        (created/updated automatically)
#
# Requirements: MSYS2 UCRT64 gcc (C:\msys64\ucrt64\bin\gcc.exe) or gcc on PATH.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$native = Join-Path $root 'native'
$gcc = 'C:\msys64\ucrt64\bin\gcc.exe'
if (-not (Test-Path $gcc)) {
    $cmd = Get-Command gcc.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { throw 'gcc.exe not found (install MSYS2 UCRT64 or add gcc to PATH).' }
    $gcc = $cmd.Source
}
# MSYS2 gcc needs its own bin directory on PATH for its helper DLLs (cc1, etc.).
$gccDir = Split-Path -Parent $gcc
$env:PATH = "$gccDir;$env:PATH"

# 1. Embed the dashboard live client (inline <style> + <script> injected into index.html).
$liveHtml = Join-Path $native 'orbit-live-client.html'
$liveInc = Join-Path $native 'orbit-live-client.inc'
if (-not (Test-Path $liveHtml)) { throw "Missing $liveHtml" }
$text = [IO.File]::ReadAllText($liveHtml, [Text.Encoding]::UTF8)
$text = $text.Replace('__UI_REFRESH_MS__', '30000')
$bytes = [Text.Encoding]::UTF8.GetBytes($text)
$sb = New-Object System.Text.StringBuilder
[void]$sb.AppendLine('/* Auto-generated from orbit-live-client.html by build-orbit-native.ps1. Do not edit. */')
[void]$sb.AppendLine('static const unsigned char ORBIT_LIVE_CLIENT[] = {')
for ($i = 0; $i -lt $bytes.Length; $i += 24) {
    $end = [Math]::Min($i + 23, $bytes.Length - 1)
    $line = ($bytes[$i..$end] | ForEach-Object { $_.ToString() }) -join ','
    [void]$sb.AppendLine("  $line,")
}
[void]$sb.AppendLine('  0')
[void]$sb.AppendLine('};')
[IO.File]::WriteAllText($liveInc, $sb.ToString(), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Embedded live client: $($bytes.Length) bytes -> native\orbit-live-client.inc"

# 2. Compile the native core + tray host.
$out = Join-Path $root 'orbit-monitor.exe'
$src = Join-Path $native 'orbit-native.c'
$gccArgs = @(
    '-std=gnu11', '-Os', '-Wall', '-Wextra', '-municode', '-mwindows',
    '-I', $native, $src, '-o', $out,
    '-lws2_32', '-lwinhttp', '-liphlpapi', '-lshell32', '-luser32', '-lgdi32', '-ladvapi32',
    '-static-libgcc', '-s'
)
& $gcc @gccArgs
if ($LASTEXITCODE -ne 0) { throw "gcc failed with exit code $LASTEXITCODE" }
$item = Get-Item $out
Write-Host "Built $($item.FullName) ($($item.Length) bytes)"
