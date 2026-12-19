# Builds orbit-monitor.exe (tiny Win32 tray host) and the tray icons
# (orbit-on.ico / orbit-off.ico / orbit.ico) using only what ships with
# Windows: .NET Framework 4.x csc.exe + System.Drawing (build time only).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Add-Type -AssemblyName System.Drawing

function New-OrbitIcon {
    param([string]$Path, [bool]$IsRunning, [bool]$ShowDot, [int]$Size = 32)

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    # Rounded square background
    $pad = [int]([math]::Max(1, $Size * 0.06))
    $rectSize = $Size - ($pad * 2)
    $radius = [int]($rectSize * 0.24)
    $gpath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $gpath.AddArc($pad, $pad, $radius * 2, $radius * 2, 180, 90)
    $gpath.AddArc($pad + $rectSize - $radius * 2, $pad, $radius * 2, $radius * 2, 270, 90)
    $gpath.AddArc($pad + $rectSize - $radius * 2, $pad + $rectSize - $radius * 2, $radius * 2, $radius * 2, 0, 90)
    $gpath.AddArc($pad, $pad + $rectSize - $radius * 2, $radius * 2, $radius * 2, 90, 90)
    $gpath.CloseFigure()

    $bgColor = if ($IsRunning) { [System.Drawing.Color]::FromArgb(255, 29, 130, 245) } else { [System.Drawing.Color]::FromArgb(255, 71, 85, 105) }
    $bgBrush = New-Object System.Drawing.SolidBrush($bgColor)
    $g.FillPath($bgBrush, $gpath)

    # White Orbit ring in center
    $ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, [float]([math]::Max(2, $Size * 0.10)))
    $ringInset = [int]($Size * 0.27)
    $g.DrawEllipse($ringPen, $ringInset, $ringInset, $Size - ($ringInset * 2), $Size - ($ringInset * 2))

    # Live status dot (Green = ON, Red = OFF)
    if ($ShowDot) {
        $dotSize = [int]([math]::Max(8, $Size * 0.34))
        $dotX = $Size - $dotSize - 1
        $dotY = $Size - $dotSize - 1
        $borderBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 24, 24, 27))
        $dotColor = if ($IsRunning) { [System.Drawing.Color]::FromArgb(255, 34, 197, 94) } else { [System.Drawing.Color]::FromArgb(255, 239, 68, 68) }
        $dotBrush = New-Object System.Drawing.SolidBrush($dotColor)
        $g.FillEllipse($borderBrush, $dotX - 1, $dotY - 1, $dotSize + 2, $dotSize + 2)
        $g.FillEllipse($dotBrush, $dotX, $dotY, $dotSize, $dotSize)
        $borderBrush.Dispose()
        $dotBrush.Dispose()
    }

    $ringPen.Dispose()
    $bgBrush.Dispose()
    $gpath.Dispose()
    $g.Dispose()

    $hIcon = $bmp.GetHicon()
    try {
        $icon = [System.Drawing.Icon]::FromHandle($hIcon)
        $fs = [System.IO.File]::Create($Path)
        try { $icon.Save($fs) } finally { $fs.Close() }
        $icon.Dispose()
    } finally {
        $bmp.Dispose()
    }
}

New-OrbitIcon -Path (Join-Path $root 'orbit-on.ico')  -IsRunning $true  -ShowDot $true
New-OrbitIcon -Path (Join-Path $root 'orbit-off.ico') -IsRunning $false -ShowDot $true
New-OrbitIcon -Path (Join-Path $root 'orbit.ico') -IsRunning $true  -ShowDot $true

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) { throw "csc.exe not found (.NET Framework 4.x is required)." }

& $csc /nologo /target:winexe /optimize+ "/out:$root\orbit-monitor.exe" /r:System.dll "$root\orbit-tray.cs"
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
Write-Host "Built $root\orbit-monitor.exe"
