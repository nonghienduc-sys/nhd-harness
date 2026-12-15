# One Word job = one private WINWORD.EXE. ASCII only: every user path and text arrives through the UTF-8 spec file.
# The Node side owns the deadline and kills the PID recorded here; this script never touches another Word process.
param([string]$Spec, [int]$KillPid = 0, [string]$KillStartedAt = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

if ($KillPid -gt 0) {
  # PID reuse guard: name and start time must both match what the job recorded.
  $p = Get-Process -Id $KillPid -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'WINWORD' -and $p.StartTime.ToUniversalTime().ToString('o') -eq $KillStartedAt) {
    # A document window means the user's file landed in this Word: leave it alone.
    if ($p.MainWindowTitle -match ' - Word') { Write-Output 'in_use' } else { $p.Kill(); [void]$p.WaitForExit(5000); Write-Output 'killed' }
  } else { Write-Output 'gone' }
  exit 0
}

$utf8 = New-Object System.Text.UTF8Encoding $false
$job = [IO.File]::ReadAllText($Spec, $utf8) | ConvertFrom-Json
$state = [ordered]@{ step = 'Start'; pid = 0; startedAt = ''; done = $false; ok = $false; code = ''; message = ''; data = @{} }
function Save-State {
  $temp = $job.status + '.tmp'
  [IO.File]::WriteAllText($temp, ($state | ConvertTo-Json -Depth 8 -Compress), $utf8)
  Move-Item -LiteralPath $temp -Destination $job.status -Force
}
function Set-Step([string]$name) { $state.step = $name; Save-State }
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class NhdWin{[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);}'

# Information(): 3 page, 5 x, 6 y, 12 in table. Offsets count back from the paragraph mark, so fields earlier in it do no harm.
# Every COM call costs milliseconds, so a healthy last line is cleared with three questions; only a short one is counted word by word.
# Asking through the Selection is several times faster than through a new Range per position.
function Get-LastLine($d, $range, [string]$text, [double]$full, [double]$left, [int]$min, [double]$share) {
  $stop = $range.End - 1; $len = $text.Length; $sel = $d.ActiveWindow.Selection
  $breaks = [char[]](' ', "`t", [char]11, [char]160)
  $sel.SetRange($stop, $stop); $y = $sel.Information(6); $x1 = [double]$sel.Information(5)
  # Before the paragraph mark Word sometimes answers with the start of the line; the last character tells the truth.
  if ($len -gt 1) { $sel.SetRange($stop - 1, $stop - 1); if ($sel.Information(6) -eq $y) { $x = [double]$sel.Information(5); if ($x -gt $x1) { $x1 = $x + 4 } } }
  if ($left -ge 0 -and ($x1 - $left) / $full -ge $share) {
    $at = $text.TrimEnd().Length
    for ($n = 0; $n -lt $min -and $at -gt 0; $n++) { $at = $text.LastIndexOfAny($breaks, $at - 1); while ($n + 1 -lt $min -and $at -gt 0 -and $breaks -contains $text[$at - 1]) { $at-- } }
    $sel.SetRange($stop - $len + $at + 1, $stop - $len + $at + 1)
    if ($sel.Information(6) -eq $y) { return @{ single = $false; words = $min; ratio = ($x1 - $left) / $full } }
  }
  $words = 0; $x0 = $x1; $i = $len
  while ($i -gt 0) {
    $cut = $text.LastIndexOfAny($breaks, $i - 1)
    $sel.SetRange($stop - $len + $cut + 1, $stop - $len + $cut + 1)
    if ($sel.Information(6) -ne $y) { return @{ single = $false; words = $words; ratio = ($x1 - $x0) / $full } }
    if ($cut + 1 -lt $i) { $words++; $x0 = [double]$sel.Information(5) }
    if ($cut -lt 0 -or $words -ge 12) { break }
    $i = $cut
  }
  return @{ single = $true; words = $words; ratio = 1 }
}
function Repair-Runts($d, $s) {
  $u = New-Object System.Text.UTF8Encoding $false
  $sign = [regex]::new($u.GetString([Convert]::FromBase64String([string]$s.sign)), 'IgnoreCase')
  $min = [int]$s.min_words; $share = [double]$s.min_ratio; $max = [double]$s.max_condense_pt; $all = [bool]$s.all; $check = [bool]$s.check_only
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $pagesBefore = [int]$d.ComputeStatistics(2)
  if ($s.widow_orphan -and -not $check) { $d.Content.ParagraphFormat.WidowControl = -1 }
  $d.Repaginate()
  $paras = @($d.Paragraphs | ForEach-Object { $_ })
  $texts = @($paras | ForEach-Object { ([string]$_.Range.Text) -replace "[\r\a]+$", '' })
  $signAt = $paras.Count
  for ($i = $paras.Count - 1; $i -ge [Math]::Max(1, [int]($paras.Count * 0.4)); $i--) { if ($sign.IsMatch($texts[$i].Trim())) { $signAt = $i } elseif ($signAt -lt $paras.Count -and $signAt - $i -gt 25) { break } }
  $last = $paras.Count - 1
  while ($last -gt 0 -and -not $texts[$last].Trim()) { $last-- }
  $watch = @($last); if ($signAt -lt $paras.Count) { $watch += $signAt }
  $layout = { ([string][int]$d.ComputeStatistics(2)) + ':' + ((@($watch | ForEach-Object { [int]$paras[$_].Range.Information(3) })) -join ',') }
  $base = & $layout
  $basePages = [int]$d.ComputeStatistics(2)
  $fixed = @(); $review = @(); $checked = 0; $sec = 0
  $sections = @($d.Sections | ForEach-Object {
    $ps = $_.PageSetup; $many = $ps.TextColumns.Count -gt 1
    @{ end = $_.Range.End; left = $(if ($many -or $ps.MirrorMargins) { -1 } else { [double]$ps.LeftMargin + $ps.Gutter }); room = $(if ($many) { [double]$ps.TextColumns.Item(1).Width } else { [double]$ps.PageWidth - $ps.LeftMargin - $ps.RightMargin - $ps.Gutter }) }
  })
  for ($i = 0; $i -lt $paras.Count; $i++) {
    $text = $texts[$i]
    if ($text.Trim().Length -lt 30) { continue }
    $p = $paras[$i]; $range = $p.Range
    if (-not $all -and ($i -ge $signAt -or $p.Alignment -eq 1 -or $p.Alignment -eq 2 -or $p.OutlineLevel -ne 10 -or $range.Information(12))) { continue }
    if ($range.Information(12)) { $left = -1; $cell = $range.Cells.Item(1); $room = [double]$cell.Width - $cell.LeftPadding - $cell.RightPadding }
    else {
      while ($sec -lt $sections.Count - 1 -and $range.Start -ge $sections[$sec].end) { $sec++ }
      $room = $sections[$sec].room; $left = if ($sections[$sec].left -ge 0) { $sections[$sec].left + $p.LeftIndent } else { -1 }
    }
    $full = [Math]::Max(36, $room - $p.LeftIndent - $p.RightIndent)
    $checked++
    $line = Get-LastLine $d $range $text $full $left $min $share
    $bad = { param($l) (-not $l.single) -and ($l.words -lt $min -or $l.ratio -lt $share) }
    if (-not (& $bad $line)) { continue }
    $note = [ordered]@{ page = [int]$d.Range($range.End - 1, $range.End - 1).Information(3); text = $text.Trim().Substring(0, [Math]::Min(30, $text.Trim().Length)); last_line_words = $line.words; last_line_ratio = [Math]::Round($line.ratio, 2) }
    # check_only: list it, change nothing.
    if ($check) { $review += $note; continue }
    $how = ''; $why = ''
    $good = { (-not (& $bad (Get-LastLine $d $range ((([string]$range.Text) -replace "[\r\a]+$", '')) $full $left $min $share))) }
    $safe = { $now = & $layout; ($now -eq $base) -or (([int]($now -split ':')[0]) -lt $basePages) }
    # 1. Tie the last two words together.
    $tail = $text.TrimEnd(); $gap = $tail.LastIndexOf(' ')
    if ($gap -gt 0) {
      $at = $range.End - 1 - $text.Length + $gap
      $c = $d.Range($at, $at + 1)
      if ($c.Text -eq ' ') {
        $c.Text = [string][char]160
        if ((& $good) -and (& $safe)) { $how = 'nbsp' } else { $d.Range($at, $at + 1).Text = ' ' }
      }
    }
    # 2. Condense the paragraph a little, never past the cap.
    if (-not $how) {
      $was = [double]$range.Font.Spacing
      if ([Math]::Abs($was) -gt 100) { $why = 'mixed character spacing' }
      else {
        for ($step = 0.1; $step -le $max + 0.001; $step += 0.1) {
          $want = [Math]::Round($was - $step, 2)
          if ($want -lt -$max - 0.001) { break }
          $range.Font.Spacing = $want
          if ((& $good) -and (& $safe)) { $how = 'condense ' + $step.ToString('0.0', $inv) + ' pt'; break }
        }
        if (-not $how) { $range.Font.Spacing = $was }
      }
    }
    if ($how) { $note.how = $how; $fixed += $note; $base = & $layout } else { if ($why) { $note.why = $why }; $review += $note }
  }
  $state.data.runts = @{ checked = $checked; fixed = @($fixed); needs_review = @($review); pages_before = $pagesBefore; pages_after = [int]$d.ComputeStatistics(2) }
}

$word = $null; $blank = $null; $doc = $null; $docs = $null; $mine = $false
try {
  Set-Step 'StartWord'
  try { $word = New-Object -ComObject Word.Application } catch { $state.code = 'WORD_UNAVAILABLE'; throw }
  # A Word made by this call is hidden and empty. Anything else belongs to the user: let go of it.
  if ($word.Visible -or $word.Documents.Count -ne 0) { $state.code = 'WORD_NOT_ISOLATED'; throw 'Could not get a private Word process.' }
  $mine = $true
  $word.DisplayAlerts = 0
  # The window handle names the process exactly, also while other programs start Word in the same second.
  $blank = $word.Documents.Add()
  $procId = [uint32]0
  [void][NhdWin]::GetWindowThreadProcessId([IntPtr][int64]$blank.ActiveWindow.Hwnd, [ref]$procId)
  if ($procId -eq 0) { $state.code = 'WORD_NOT_ISOLATED'; throw 'Could not read the Word process id.' }
  $state.pid = [int]$procId
  $state.startedAt = (Get-Process -Id $state.pid).StartTime.ToUniversalTime().ToString('o')
  Save-State
  $blank.Close([ref]0); $blank = $null
  $word.Visible = [bool]$job.visible
  $word.AutomationSecurity = 3
  $word.Options.SaveNormalPrompt = $false
  $word.Options.UpdateLinksAtOpen = $false

  # Late binding by argument name: the PowerShell COM binder rejects this long positional call.
  # The dummy password turns a hidden password dialog (an endless hang) into an error.
  $names = [string[]]@('FileName', 'ConfirmConversions', 'ReadOnly', 'AddToRecentFiles', 'PasswordDocument', 'Visible', 'OpenAndRepair', 'NoEncodingDialog')
  $docs = $word.Documents
  function Open-Doc([string]$path) {
    Set-Step 'Open'
    # Visible is the document window, not Word itself: without it Information() answers -1 for horizontal positions.
    $values = [object[]]@($path, $false, $true, $false, 'nhd-none', $true, $false, $true)
    $opened = [System.__ComObject].InvokeMember('Open', [Reflection.BindingFlags]::InvokeMethod, $null, $docs, $values, $null, $null, $names)
    if (-not $opened) { throw 'Word returned no document.' }
    return $opened
  }
  function Export-Pdf($d, [string]$to) { $d.ExportAsFixedFormat($to, 17, $false, 0, 0, 1, 1, 0, $true, $true, 0, $true, $true, $false) }
  if ($job.input) { $doc = Open-Doc ([string]$job.input) }

  foreach ($s in @($job.steps)) {
    if (-not $s) { continue }
    Set-Step ([string]$s.do)
    switch ([string]$s.do) {
      'accept_revisions' { $doc.AcceptAllRevisions(); $doc.TrackRevisions = $false }
      'update_fields' {
        [void]$doc.Fields.Update()
        foreach ($t in @($doc.TablesOfContents)) { if ($t) { $t.Update() } }
      }
      'fix_runts' { Repair-Runts $doc $s }
      'save_docx' { $doc.SaveAs2([string]$s.to, 16, $false, '', $false) }
      'export_pdf' { Export-Pdf $doc ([string]$s.to) }
      # Many files, one Word: {from, to?} exports and counts; max_pages stops at the first file that fits.
      'each' {
        $pages = @()
        foreach ($f in @($s.files)) {
          $doc = Open-Doc ([string]$f.from)
          $n = [int]$doc.ComputeStatistics(2)
          if ($f.to) { Set-Step 'export_pdf'; Export-Pdf $doc ([string]$f.to) }
          $doc.Close([ref]0); $doc = $null
          $pages += $n
          $state.data.pages = $pages
          if ($s.max_pages -and $n -le [int]$s.max_pages) { break }
        }
      }
      default { $state.code = 'WORD_BAD_STEP'; throw ('Unknown step: ' + $s.do) }
    }
  }
  if ($doc) { $state.data.wordPages = [int]$doc.ComputeStatistics(2) }
  $state.data.wordVersion = [string]$word.Version
  $state.ok = $true
} catch {
  if (-not $state.code) { $state.code = if ($state.step -eq 'Open') { 'WORD_OPEN_FAILED' } else { 'WORD_FAILED' } }
  $deep = $_.Exception
  while ($deep.InnerException) { $deep = $deep.InnerException }
  $state.message = [string]$deep.Message
} finally {
  # Quit only a Word that this job created.
  if ($mine) {
    try { if ($doc) { $doc.Close([ref]0) } } catch { $state.data.closeError = [string]$_.Exception.Message }
    try { if ($blank) { $blank.Close([ref]0) } } catch { }
    # A document the user double-clicks can land in this hidden Word. Then hand the window over instead of closing it.
    try { if ($word.Documents.Count -gt 0) { $word.Visible = $true; $word.DisplayAlerts = -1; $state.data.handedOver = $true } else { $word.Quit([ref]0) } } catch { $state.data.quitError = [string]$_.Exception.Message }
  }
  foreach ($o in @($doc, $blank, $docs, $word)) { if ($o) { try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) } catch { } } }
  $doc = $null; $docs = $null; $word = $null; $o = $null
  # Options, Fields and TablesOfContents leave wrappers behind; Word stays alive until they are collected.
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  $state.done = $true
  Save-State
}
