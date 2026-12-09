<#
.SYNOPSIS
    Prints a small CMYK test page to keep inkjet nozzles from drying out.

.DESCRIPTION
    Draws thin bars and fine lines in Cyan, Magenta, Yellow and Black so every
    print-head channel fires, while using as little ink as possible.
    Uses only built-in .NET (System.Drawing), so it needs no extra software.

.EXAMPLE
    .\Print-KeepAlivePage.ps1
    .\Print-KeepAlivePage.ps1 -PrinterName "EPSON8F7209 (XP-4200 Series)" -WifiProfile "Cadelai"
#>
param(
    # Exact printer name or wildcard pattern matched against installed printers
    [string]$PrinterName = 'EPSON8F7209 (XP-4200 Series)',
    # Saved Windows Wi-Fi profile to connect before printing (leave empty to skip)
    [string]$WifiProfile = 'Cadelai',
    # Disconnect Wi-Fi after printing if this script had to connect it
    [switch]$DisconnectWifiAfter
)

$ErrorActionPreference = 'Stop'
$logFile = Join-Path $PSScriptRoot 'keepalive.log'
$documentName = 'Ink keep-alive page'

function Write-Log([string]$Message) {
    $line = "{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $Message
    Add-Content -Path $logFile -Value $line
    Write-Host $line
}

function Test-WifiConnected([string]$ProfileName) {
    $output = (netsh wlan show interfaces 2>&1) -join "`n"
    $isConnected = $output -match '(?m)^\s*State\s*:\s*connected\s*$'
    $matchesProfile = ($output -match "(?m)^\s*(Profile|SSID)\s*:\s*$([regex]::Escape($ProfileName))\s*$")
    return ($isConnected -and $matchesProfile)
}

function Connect-WifiProfile([string]$ProfileName, [int]$TimeoutSeconds = 15) {
    if ([string]::IsNullOrWhiteSpace($ProfileName)) {
        return $false
    }
    if (Test-WifiConnected $ProfileName) {
        return $false
    }

    Write-Log "Wi-Fi not connected to '$ProfileName' — connecting..."
    $connectOut = (netsh wlan connect name="$ProfileName" 2>&1) -join ' '
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to connect Wi-Fi profile '$ProfileName': $connectOut"
    }

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-WifiConnected $ProfileName) {
            # Brief pause for DHCP/IPv4 assignment before spooling to the network printer
            Start-Sleep -Seconds 2
            Write-Log "Connected to Wi-Fi '$ProfileName'"
            return $true
        }
        Start-Sleep -Seconds 1
    }

    throw "Timed out waiting ${TimeoutSeconds}s for Wi-Fi profile '$ProfileName' to connect."
}

$doc = $null
$connectedWifi = $false
try {
    $connectedWifi = Connect-WifiProfile -ProfileName $WifiProfile

    Add-Type -AssemblyName System.Drawing

    $printer = Get-Printer |
        Where-Object Name -like $PrinterName |
        Sort-Object { $_.PrinterStatus -ne 'Normal' } |
        Select-Object -First 1

    if (-not $printer) {
        $available = (Get-Printer).Name -join ', '
        throw "No printer matching '$PrinterName'. Available: $available"
    }

    # Avoid piling up duplicate keep-alive jobs if the printer is off or out of paper
    $pending = Get-PrintJob -PrinterName $printer.Name -ErrorAction SilentlyContinue |
        Where-Object DocumentName -eq $documentName
    if ($pending) {
        Write-Log "Skipped: a '$documentName' job is already queued on '$($printer.Name)' (status: $($printer.PrinterStatus))."
        exit 0
    }

    $doc = New-Object System.Drawing.Printing.PrintDocument
    $doc.PrinterSettings.PrinterName = $printer.Name
    $doc.DocumentName = $documentName
    $doc.DefaultPageSettings.Color = $true
    # Suppress the "Printing page 1..." status dialog when running in the background
    $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController

    $doc.add_PrintPage({
        param($sender, $e)
        $g = $e.Graphics
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
        $m = $e.MarginBounds      # units: 1/100 inch

        $titleFont = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold)
        $smallFont = New-Object System.Drawing.Font('Segoe UI', 9)
        try {
            $g.DrawString('Ink keep-alive page', $titleFont, [System.Drawing.Brushes]::Black, $m.Left, $m.Top)
            $g.DrawString(("Printed {0:dddd d MMM yyyy HH:mm}" -f (Get-Date)), $smallFont, [System.Drawing.Brushes]::Black, $m.Left, $m.Top + 26)

            $colors = [ordered]@{
                Cyan    = [System.Drawing.Color]::FromArgb(0, 255, 255)
                Magenta = [System.Drawing.Color]::FromArgb(255, 0, 255)
                Yellow  = [System.Drawing.Color]::FromArgb(255, 255, 0)
                Black   = [System.Drawing.Color]::Black
            }

            $y = $m.Top + 60
            $barHeight = 16   # 0.16 inch solid bar - fires every nozzle with minimal ink
            $labelWidth = 80
            $barWidth = [Math]::Min(320, $m.Width - $labelWidth)

            foreach ($name in $colors.Keys) {
                $c = $colors[$name]
                $brush = New-Object System.Drawing.SolidBrush $c
                $pen = New-Object System.Drawing.Pen $c, 1
                try {
                    $g.DrawString($name, $smallFont, [System.Drawing.Brushes]::Black, $m.Left, $y + 1)

                    # Solid bar
                    $g.FillRectangle($brush, $m.Left + $labelWidth, $y, $barWidth, $barHeight)

                    # Fine diagonal lines below - similar to a nozzle check pattern
                    $lineTop = $y + $barHeight + 5
                    $lineEnd = $m.Left + $labelWidth + $barWidth - 15
                    for ($x = $m.Left + $labelWidth; $x -lt $lineEnd; $x += 8) {
                        $g.DrawLine($pen, $x, $lineTop, $x + 15, $lineTop + 16)
                    }
                }
                finally {
                    $brush.Dispose()
                    $pen.Dispose()
                }
                $y += $barHeight + 36
            }
        }
        finally {
            $titleFont.Dispose()
            $smallFont.Dispose()
        }
        $e.HasMorePages = $false
    })

    $doc.Print()
    Write-Log "Sent keep-alive page to '$($printer.Name)' (status: $($printer.PrinterStatus))"
}
catch {
    Write-Log "ERROR: $($_.Exception.Message)"
    exit 1
}
finally {
    if ($doc) { $doc.Dispose() }
    if ($connectedWifi -and $DisconnectWifiAfter) {
        netsh wlan disconnect | Out-Null
        Write-Log "Disconnected Wi-Fi '$WifiProfile'"
    }
}
