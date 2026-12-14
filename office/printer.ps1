# One request from NHD_PRINT_REQUEST (JSON), one JSON reply on stdout. Keep this file ASCII: PowerShell 5.1 reads it without a BOM.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$req = $env:NHD_PRINT_REQUEST | ConvertFrom-Json

function Send-Reply($value) { [Console]::Out.Write(($value | ConvertTo-Json -Depth 6 -Compress)); exit 0 }
function Get-State([string]$name) {
  $all = @(Get-CimInstance Win32_Printer)
  $p = $all | Where-Object { $_.Name -eq $name } | Select-Object -First 1
  if (-not $p) { Send-Reply @{ ok = $false; error_code = 'PRINTER_NOT_FOUND'; printers = @($all | ForEach-Object { $_.Name }) } }
  $why = @()
  if ($p.WorkOffline) { $why += 'work_offline' }
  if ($p.PrinterStatus -eq 7) { $why += 'status_offline' }
  if ($p.DetectedErrorState -eq 9) { $why += 'error_offline' }
  if ([int64]$p.PrinterState -band 0x80) { $why += 'state_offline' }
  # A switched-off USB printer can still look ready; its USB device is gone.
  if ($p.PortName -match '^USB\d+$') {
    $port = $p.PortName
    $dev = Get-CimInstance Win32_PnPEntity -Filter "DeviceID LIKE 'USBPRINT%'" | Where-Object { $_.DeviceID -like "*$port" -and $_.Present -ne $false }
    if (-not $dev) { $why += 'usb_missing' }
  }
  $jobs = @(Get-PrintJob -PrinterName $name -ErrorAction SilentlyContinue | ForEach-Object {
    @{ id = [int]$_.Id; document = [string]$_.DocumentName; status = [string]$_.JobStatus; failed = [bool]([string]$_.JobStatus -match 'Error|Blocked|PaperOut|Offline|UserIntervention') } })
  return @{ printer = $name; port = [string]$p.PortName; online = ($why.Count -eq 0); offline_reasons = @($why); paused = [bool]([int64]$p.PrinterState -band 1); jobs = $jobs }
}

try {
  $state = Get-State $req.printer
  if ($req.op -eq 'status') { Send-Reply (@{ ok = $true } + $state) }

  if ($req.op -eq 'clear') {
    $removed = @(); $left = @()
    foreach ($want in @($req.jobs)) {
      $job = Get-PrintJob -PrinterName $req.printer -ErrorAction SilentlyContinue | Where-Object { $_.Id -eq $want.id -and ([string]$_.DocumentName).Contains([string]$want.stem) }
      if (-not $job) { continue }
      try { $job | Remove-PrintJob; $removed += [int]$want.id } catch { $left += [int]$want.id }
    }
    $after = Get-State $req.printer
    Send-Reply (@{ ok = $true; removed = @($removed); not_removed = @($left) } + $after)
  }

  if ($req.op -eq 'print') {
    if (-not $state.online) { Send-Reply (@{ ok = $false; error_code = 'PRINTER_OFFLINE' } + $state) }
    if ($state.paused) { Send-Reply (@{ ok = $false; error_code = 'PRINTER_PAUSED' } + $state) }
    if ($state.jobs.Count -gt 0) { Send-Reply (@{ ok = $false; error_code = 'PRINTER_BUSY' } + $state) }
    if (-not (Test-Path -LiteralPath $req.app)) { Send-Reply @{ ok = $false; error_code = 'PRINT_APP_MISSING' } }
    $stem = [IO.Path]::GetFileNameWithoutExtension($req.file)
    Start-Process -FilePath $req.app -ArgumentList ('/t "{0}" "{1}"' -f $req.file, $req.printer) -WindowStyle Hidden
    $end = (Get-Date).AddSeconds([int]$req.wait_s)
    while ((Get-Date) -lt $end) {
      Start-Sleep -Milliseconds 250
      $job = Get-PrintJob -PrinterName $req.printer -ErrorAction SilentlyContinue | Where-Object { ([string]$_.DocumentName).Contains($stem) } | Select-Object -First 1
      if ($job) { Send-Reply @{ ok = $true; job_id = [int]$job.Id; document = [string]$job.DocumentName } }
    }
    Send-Reply @{ ok = $false; error_code = 'PRINT_NOT_QUEUED' }
  }
  Send-Reply @{ ok = $false; error_code = 'INVALID_REQUEST' }
} catch { Send-Reply @{ ok = $false; error_code = 'PRINTER_FAILED'; detail = [string]$_.Exception.Message } }
