# Started ahead of time by src/warm-powershell.ts. Runs exactly one command, then exits.
# Input: one line "id base64(folder) base64(command)". The id is printed just before the command starts,
# so when Harness never sees it the command has not run and can safely go to a new process.
$utf8 = New-Object System.Text.UTF8Encoding($false); [Console]::InputEncoding = $utf8; [Console]::OutputEncoding = $utf8; $OutputEncoding = $utf8
Import-Module Microsoft.PowerShell.Management, Microsoft.PowerShell.Utility -ErrorAction Ignore
Get-Date | Out-String | Out-Null
$__nhd = [Console]::In.ReadLine()
if (-not $__nhd) { exit 0 }
try {
  $__nhd = $__nhd.Split(' ')
  Set-Location -LiteralPath $utf8.GetString([Convert]::FromBase64String($__nhd[1])) -ErrorAction Stop
  [Environment]::CurrentDirectory = $PWD.ProviderPath
  $__nhd_run = [ScriptBlock]::Create($utf8.GetString([Convert]::FromBase64String($__nhd[2])) + "`n;`$global:__nhd_ok = `$?")
} catch { exit 90 }
$Error.Clear()
[Console]::Out.Write($__nhd[0]); [Console]::Out.Flush()
. $__nhd_run
# No "exit" here: it would drop a table that PowerShell still holds back to measure its columns.
if ($global:__nhd_ok -eq $false) { $Host.SetShouldExit(1) }
