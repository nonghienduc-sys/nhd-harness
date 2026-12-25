param([int]$IdleMs = 600000, [string]$Marks = '')
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
$source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'desktop-worker.cs'), $utf8)
Add-Type -IgnoreWarnings -TypeDefinition $source -ReferencedAssemblies System.Core, System.Drawing, System.Web.Extensions
$in = New-Object IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$out = New-Object IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
[NhdPc.Eyes]::Source = Join-Path $PSScriptRoot 'desktop-ocr.cs'
[NhdPc.Loan]::Marks = $Marks
[NhdPc.Worker]::Serve($in, $out, $IdleMs)
