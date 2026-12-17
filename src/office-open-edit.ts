import { execFile } from "node:child_process";
import { closeSync, openSync } from "node:fs";

/**
 * v0.38.0: sửa tệp Word/Excel ĐANG MỞ trên máy Đức mà không phải đóng.
 * Khi tệp bị Office khóa, office_apply_edit không ghi đè tệp trên ổ (EBUSY) mà tìm đúng
 * tài liệu đó trong Word/Excel đang chạy (bảng đối tượng đang chạy ROT, theo đường dẫn,
 * KHÔNG theo tài liệu đang đứng trước màn hình), sửa qua COM rồi lưu.
 * Chạy ngầm: không Activate, không chuột/bàn phím, không đụng clipboard.
 * Chữ Đức gõ dở chưa lưu: mặc định (save="auto") vẫn sửa trong cửa sổ nhưng KHÔNG lưu hộ;
 * save="always" thì lưu cả phần gõ dở, save="never" thì không lưu.
 */

export type OpenEditSave = "auto" | "always" | "never";
export type OpenEditOperation =
  | { type: "replace_text"; find: string; replace: string }
  | { type: "set_cell"; sheet: string; cell: string; value: string | number | boolean | null };

export type OpenEditResult = {
  ok: boolean;
  via: "office_dang_mo";
  app?: "word" | "excel";
  found?: boolean;
  replacements?: number;
  saved?: boolean;
  had_unsaved_changes?: boolean;
  read_only?: boolean;
  remaining?: number;
  cell_value?: unknown;
  error_code?: string;
  error_message?: string;
  note?: string;
};

/** Tệp đang bị chương trình khác giữ (Word/Excel mở) thì không mở được để ghi. */
export function isFileLockedForWrite(path: string): boolean {
  if (process.platform !== "win32") return false;
  let fd: number | undefined;
  try {
    fd = openSync(path, "r+");
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return code === "EBUSY" || code === "EPERM" || code === "EACCES";
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* bỏ qua */ }
  }
}

export const OPEN_EDIT_PS = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Done($o) { [Console]::Out.Write(($o | ConvertTo-Json -Compress -Depth 6)); exit 0 }
function Fail($code, $msg) { Done @{ ok = $false; via = 'office_dang_mo'; error_code = $code; error_message = $msg } }
$spec = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:NHD_OPEN_EDIT_SPEC)) | ConvertFrom-Json
$target = [IO.Path]::GetFullPath([string]$spec.path)
if (-not ('NhdRot' -as [type])) {
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
public static class NhdRot {
  [DllImport("ole32.dll")] static extern int GetRunningObjectTable(int r, out IRunningObjectTable p);
  [DllImport("ole32.dll")] static extern int CreateBindCtx(int r, out IBindCtx p);
  public static object Find(string path) {
    IRunningObjectTable rot; if (GetRunningObjectTable(0, out rot) != 0) return null;
    IEnumMoniker en; rot.EnumRunning(out en); IMoniker[] m = new IMoniker[1];
    while (en.Next(1, m, IntPtr.Zero) == 0) {
      string n = null; try { IBindCtx c; CreateBindCtx(0, out c); m[0].GetDisplayName(c, null, out n); } catch { continue; }
      if (n != null && string.Equals(n, path, StringComparison.OrdinalIgnoreCase)) { object o; if (rot.GetObject(m[0], out o) == 0) return o; }
    }
    return null;
  }
}
'@
}
# Office bận (Excel đang ở ô gõ dở, hộp thoại đang mở): thử lại ~6 giây rồi báo, không ép.
function Com([scriptblock]$b) {
  for ($i = 0; $i -lt 12; $i++) {
    try { return (& $b) } catch {
      $h = $_.Exception.HResult; $m = [string]$_.Exception.Message
      if ($h -eq -2147418111 -or $h -eq -2146777998 -or $m -match '0x80010001|0x800AC472|RPC_E_CALL_REJECTED|rejected') { Start-Sleep -Milliseconds 500 } else { throw }
    }
  }
  Fail 'OFFICE_BAN' 'Word/Excel đang bận (đang gõ dở trong một ô Excel hoặc có hộp thoại đang mở). Bấm Enter/Esc hoặc đóng hộp thoại rồi thử lại.'
}
$ext = [IO.Path]::GetExtension($target).ToLowerInvariant()
$isWord = @('.docx','.docm','.doc') -contains $ext
$isExcel = @('.xlsx','.xlsm','.xls') -contains $ext
if (-not ($isWord -or $isExcel)) { Fail 'KHONG_HO_TRO' "Chỉ sửa tệp Word/Excel đang mở; tệp $ext chưa hỗ trợ." }
$obj = $null
try { $obj = [NhdRot]::Find($target) } catch { }
if ($null -eq $obj) {
  $prog = if ($isWord) { 'Word.Application' } else { 'Excel.Application' }
  try {
    $app0 = [Runtime.InteropServices.Marshal]::GetActiveObject($prog)
    $list = if ($isWord) { $app0.Documents } else { $app0.Workbooks }
    foreach ($d in $list) { if ([string]::Equals([string]$d.FullName, $target, 'OrdinalIgnoreCase')) { $obj = $d; break } }
  } catch { }
}
if ($null -eq $obj) { Done @{ ok = $false; via = 'office_dang_mo'; found = $false; error_code = 'KHONG_THAY_TEP_DANG_MO'; error_message = 'Tệp đang bị khóa nhưng không thấy mở trong Word/Excel (có thể chương trình khác hoặc OneDrive đang giữ). Chưa sửa gì.' } }
$op = $spec.operation
$mode = [string]$spec.save
if ($isWord) {
  if ($op.type -ne 'replace_text') { Fail 'SAI_LOAI' 'Tệp Word chỉ hỗ trợ replace_text.' }
  $doc = $obj; $app = Com { $doc.Application }
  if (Com { $doc.ReadOnly }) { Done @{ ok = $false; via = 'office_dang_mo'; app = 'word'; found = $true; read_only = $true; error_code = 'CHI_DOC'; error_message = 'Tệp đang mở ở chế độ chỉ đọc trong Word; không sửa.' } }
  $find = [string]$op.find; $repl = [string]$op.replace
  if ($find.Length -gt 255) { Fail 'CHU_TIM_QUA_DAI' 'Chữ cần tìm dài quá 255 ký tự (giới hạn của Word). Tách thành đoạn ngắn hơn.' }
  $wasSaved = [bool](Com { $doc.Saved })
  $ur = $null; try { $ur = $app.UndoRecord; $ur.StartCustomRecord('NHD: thay chữ') } catch { $ur = $null }
  $count = 0
  try {
    foreach ($story in (Com { $doc.StoryRanges })) {
      $s = $story
      while ($null -ne $s) {
        $rng = $s.Duplicate; $f = $rng.Find
        $f.ClearFormatting(); $f.Text = $find; $f.Forward = $true; $f.Wrap = 0; $f.Format = $false
        $f.MatchCase = $true; $f.MatchWholeWord = $false; $f.MatchWildcards = $false; $f.MatchSoundsLike = $false; $f.MatchAllWordForms = $false
        while ($f.Execute()) {
          $rng.Text = $repl; $count++
          if ($count -ge 5000) { break }
          $rng.Collapse(0)
        }
        try { $s = $s.NextStoryRange } catch { $s = $null }
      }
    }
  } finally { if ($ur) { try { $ur.EndCustomRecord() } catch { } } }
  if ($count -eq 0) { Done @{ ok = $false; via = 'office_dang_mo'; app = 'word'; found = $true; replacements = 0; error_code = 'KHONG_THAY_CHU'; error_message = 'Không thấy chữ cần thay trong tài liệu đang mở. Chưa sửa gì.' } }
  $remaining = 0
  if (-not $repl.Contains($find)) { $t = [string](Com { $doc.Content.Text }); $remaining = ([regex]::Matches($t, [regex]::Escape($find))).Count }
  $saved = $false
  if ($mode -eq 'always' -or ($mode -ne 'never' -and $wasSaved)) {
    $old = $app.DisplayAlerts; try { $app.DisplayAlerts = 0; Com { $doc.Save() } | Out-Null; $saved = $true } finally { try { $app.DisplayAlerts = $old } catch { } }
  }
  Done @{ ok = $true; via = 'office_dang_mo'; app = 'word'; found = $true; replacements = $count; remaining = $remaining; saved = $saved; had_unsaved_changes = (-not $wasSaved) }
}
# Excel
if ($op.type -ne 'set_cell') { Fail 'SAI_LOAI' 'Tệp Excel chỉ hỗ trợ set_cell.' }
$wb = $obj; $app = Com { $wb.Application }
if (Com { $wb.ReadOnly }) { Done @{ ok = $false; via = 'office_dang_mo'; app = 'excel'; found = $true; read_only = $true; error_code = 'CHI_DOC'; error_message = 'Tệp đang mở ở chế độ chỉ đọc trong Excel; không sửa.' } }
$ws = $null; try { $ws = Com { $wb.Worksheets.Item([string]$op.sheet) } } catch { }
if ($null -eq $ws) { Fail 'KHONG_CO_SHEET' ("Không có sheet: " + [string]$op.sheet) }
$wasSaved = [bool](Com { $wb.Saved })
$cell = Com { $ws.Range([string]$op.cell) }
if ($null -eq $op.value) { Com { $cell.ClearContents() } | Out-Null } else { $v = $op.value; Com { $cell.Value2 = $v } | Out-Null }
$after = Com { $cell.Value2 }
$saved = $false
if ($mode -eq 'always' -or ($mode -ne 'never' -and $wasSaved)) {
  $old = $app.DisplayAlerts; try { $app.DisplayAlerts = $false; Com { $wb.Save() } | Out-Null; $saved = $true } finally { try { $app.DisplayAlerts = $old } catch { } }
}
Done @{ ok = $true; via = 'office_dang_mo'; app = 'excel'; found = $true; replacements = 1; cell_value = $after; saved = $saved; had_unsaved_changes = (-not $wasSaved) }
`;

export type OpenEditRunner = (script: string, specB64: string, timeoutMs: number) => Promise<string>;

const defaultRunner: OpenEditRunner = (script, specB64, timeoutMs) => new Promise((done, fail) => {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NHD_OPEN_EDIT_SPEC: specB64 },
  }, (error, stdout, stderr) => {
    const out = String(stdout ?? "").trim();
    if (out.startsWith("{")) return done(out);
    fail(new Error(`office_dang_mo: ${error?.message ?? "không có kết quả"} ${String(stderr ?? "").slice(0, 800)}`.trim()));
  });
});

export async function applyEditInOpenOffice(
  path: string,
  operation: OpenEditOperation,
  options: { save?: OpenEditSave; timeoutMs?: number; runner?: OpenEditRunner } = {},
): Promise<OpenEditResult> {
  const spec = { path, operation, save: options.save ?? "auto" };
  const specB64 = Buffer.from(JSON.stringify(spec), "utf8").toString("base64");
  const raw = await (options.runner ?? defaultRunner)(OPEN_EDIT_PS, specB64, options.timeoutMs ?? 90_000);
  const parsed = JSON.parse(raw) as OpenEditResult;
  return { ...parsed, via: "office_dang_mo" };
}

export function describeOpenEditResult(result: OpenEditResult): string {
  if (!result.ok) return result.error_message ?? "Không sửa được trong Office đang mở.";
  const where = result.app === "excel" ? "Excel" : "Word";
  if (result.saved) return `Đã sửa thẳng trong ${where} đang mở và đã lưu.`;
  if (result.had_unsaved_changes) return `Đã sửa thẳng trong ${where} đang mở nhưng CHƯA LƯU, vì tài liệu có phần Đức gõ dở chưa lưu (không lưu hộ). Đức bấm Ctrl+S khi xong, hoặc gọi lại với save="always".`;
  return `Đã sửa thẳng trong ${where} đang mở, chưa lưu (save="never").`;
}
