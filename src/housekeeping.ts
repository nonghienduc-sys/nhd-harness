// v0.28.5: chống file thừa do AI tạo ra.
// - Harness tự dọn: thư mục tạm của chính nó trong %TEMP% (quá 24 giờ, xóa hẳn: chỉ là rác chạy thử),
//   bản sao lưu trước khi ghi đè quá 14 ngày (cho vào Thùng rác), thư mục tạm theo việc (scratchRoot\<việc>) để yên 3 ngày (Thùng rác),
//   kết quả dài và nhật ký chạy nền của code_run (resultDir) quá 3 ngày (Thùng rác), câu trả lời giữ cho MCP tasks quá 8 ngày (Thùng rác).
// - Xóa hàng loạt: fs_delete_many op=xem liệt kê trước, AI kiểm, rồi op=xoa với mã; tất cả vào Thùng rác.
// - Lệnh terminal xóa hàng loạt (ký tự đại diện, -Recurse, vòng lặp, ống |) bị chặn trừ trong thư mục tạm.
// - Tệp nhật ký (NHAT_KY*, SO_LOI*...) chỉ được nối thêm: fs_append, không đọc rồi ghi đè.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import { randomBytes } from "node:crypto";

/** Thư mục tạm theo việc: config scratchRoot, trống thì D:\\_nhd_tmp\\viec. */
export function scratchRootFor(config: { scratchRoot?: string; dataDir: string }): string {
  return config.scratchRoot?.trim() || (existsSync("D:\\") ? "D:\\_nhd_tmp\\viec" : join(config.dataDir, "scratch"));
}

const HARNESS_TEMP = /^(?:nhd-[a-z0-9-]+-|workstation-[a-z-]+-|code-mode-|code-only-|usage-|device-tools-|doc-tools-|access-mode-|terminal-[a-z-]+-|video-[a-z-]+-|beat-|web-search-|pending-index-|restore-runs-|sbce-[a-z-]+-|puppeteer_dev_chrome_profile-|zalo-winapp-test-)[A-Za-z0-9]{6}$/;
/** Tên thư mục tạm do harness hoặc bộ test của nó tạo bằng mkdtemp (đuôi 6 ký tự ngẫu nhiên). */
export function isHarnessTempName(name: string): boolean { return HARNESS_TEMP.test(name); }

/** Tệp Harness tự đặt tên trong thư mục tạm. Văn bản và bản in mà AI để cùng chỗ thì không khớp nên được giữ nguyên. */
const RESULT_NAME = /^(?:out_\d{17}_[0-9a-f]{8}\.(?:json|txt)|ps_[0-9a-f]{10}\.log)$/;
const TASK_ANSWER_NAME = /^job_\d{8}_\d{6}_[0-9a-f]{6}\.answer\.json$/, TASK_ANSWER_DAYS = 8;

const APPEND_ONLY_NAME = /(?:^|[\\/])(?:NHAT_KY|SO_LOI|SO_VIEC|[^\\/]*nhat[_ -]?ky|[^\\/]*so[_ -]loi)[^\\/]*\.(?:md|txt|log|jsonl)$/i;
/** Trang quy trình "ghi_nhat_ky_chung.md" chỉ cách ghi nhật ký, nó không phải nhật ký. */
const GUIDE_PAGE = /[\\/]quy_trinh[\\/][^\\/]+\.md$/i;
/** Tệp nhật ký dùng chung: chỉ được nối thêm. */
export function isAppendOnlyLog(path: string): boolean { return APPEND_ONLY_NAME.test(path) && !GUIDE_PAGE.test(path); }
const norm = (s: string) => s.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
/** Ghi đè tệp nhật ký chỉ được khi nội dung mới giữ nguyên toàn bộ nội dung cũ ở đầu (tức là nối thêm). */
export function appendOnlyViolation(path: string, oldText: string | null, newText: string): string | null {
  if (!isAppendOnlyLog(path) || oldText === null) return null;
  if (norm(newText).startsWith(norm(oldText))) return null;
  return "NHAT_KY_CHI_NOI_THEM: " + basename(path) + " là tệp nhật ký dùng chung, chỉ được nối thêm vào cuối. Dùng fs_append({path, text}). Không đọc rồi ghi đè: tệp dài bị cắt sẽ mất mục cũ.";
}

const DELETE_VERB = /(?:^|[\s;|&({])(?:Remove-Item|ri|rm|del|erase|rd|rmdir)(?=\s|$)|\[(?:System\.)?IO\.(?:Directory|File)\]::Delete\(|shutil\.rmtree|os\.remove|os\.unlink|fs\.rmSync|fs\.rm\(/i;
const GLOB = /\*/;
const RECURSE = /\s-r(?:ecurse)?\b|\s-rf\b|\s\/s\b|,\s*\$true\s*\)/i;
const VARIABLE_TARGET = /(?:Remove-Item|ri|rm|del|erase|rd|rmdir)\s+(?:-\w+\s+)*\$/i;
const LOOP = /\|\s*(?:Remove-Item|ri|rm|del)\b|ForEach-Object|\bforeach\s*\(|%\s*\{|\$_|\$PSItem|\bfor\s+\w+\s+in\b/i;
const TEMP_PLACE = /\\AppData\\Local\\Temp(?:\\|$)|\\_nhd_tmp(?:\\|$)/i;
const LOG_OVERWRITE = /(?:Set-Content|\bsc\b|Out-File(?![^;|]*-Append)|(?:^|[^>])>(?!>))[^;|\n]*(?:NHAT_KY|SO_LOI|nhat_ky|so_loi)/i;
/** Lệnh terminal phạm luật tệp: xóa hàng loạt ngoài thư mục tạm, hoặc ghi đè tệp nhật ký. */
export function terminalFileRuleViolation(command: string, scratchRoots: string[] = []): string | null {
  const roots = scratchRoots.filter(Boolean).map(r => r.toLowerCase().replace(/\\+$/, "") + "\\");
  const safe = (p: string) => TEMP_PLACE.test(p + "\\") || roots.some(r => (p + "\\").toLowerCase().startsWith(r));
  if (LOG_OVERWRITE.test(command)) return "NHAT_KY_CHI_NOI_THEM: lệnh này ghi đè tệp nhật ký dùng chung. Dùng fs_append({path, text}) hoặc Add-Content.";
  if (!DELETE_VERB.test(command) || /-WhatIf\b/i.test(command)) return null;
  const chunks = command.split(/[;\n]/).filter(c => DELETE_VERB.test(c));
  // Một thư mục ghi rõ tên với -Recurse thì được; ký tự đại diện, vòng lặp, ống, hay biến kèm -Recurse thì phải liệt kê trước.
  const bulk = LOOP.test(command) || chunks.some(c => GLOB.test(c) || (RECURSE.test(c) && VARIABLE_TARGET.test(c)));
  if (!bulk) return null;
  const paths = command.match(/[A-Za-z]:\\[^\s'"`;|,)]*/g) ?? [];
  const usesTempVar = /\$env:(?:TEMP|TMP)\b/i.test(command);
  if ((paths.length || usesTempVar) && paths.every(safe)) return null;
  return "XOA_HANG_LOAT_PHAI_LIET_KE: lệnh xóa nhiều tệp một lúc (ký tự đại diện, -Recurse hoặc vòng lặp) bị chặn ngoài thư mục tạm. Dùng fs_delete_many({op:'xem', root, name, recursive, older_than_days}) để xem danh sách sẽ xóa, kiểm từng mục, rồi fs_delete_many({op:'xoa', ma}); tệp vào Thùng rác. Chạy thử với -WhatIf thì được.";
}

type RecycleResult = { ok: string[]; failed: { path: string; error: string }[] };
/** Trả về lý do của những mục không chuyển được. */
type RecycleShell = (paths: string[]) => Promise<Map<string, string>>;
const RECYCLE_MINUTES = 15;

/**
 * Cho tệp, thư mục vào Thùng rác Windows (lấy lại được).
 * 0.42.4: mục nào đi, mục nào còn thì xem lại trên đĩa. Bản trước tin vào tờ kết quả viết ở cuối: ngày 26/12/2026 khoảng 1.500 mục quá 15 phút
 * nên bị cắt giữa chừng, thế là báo hỏng tất cả dù đã chuyển được một phần.
 */
export async function moveToRecycleBin(paths: string[], inShell: RecycleShell = recycleInShell): Promise<RecycleResult> {
  const there = () => Promise.all(paths.map(path => lstat(path).then(() => true, () => false)));
  const before = await there(), asked = paths.filter((_path, n) => before[n]);
  const why = asked.length ? await inShell(asked) : new Map<string, string>(), after = asked.length ? await there() : before;
  return {
    ok: paths.filter((_path, n) => before[n] && !after[n]),
    failed: paths.flatMap((path, n) => !before[n] ? [{ path, error: "không còn" }] : after[n] ? [{ path, error: why.get(path) ?? `chưa chuyển được trong ${RECYCLE_MINUTES} phút, gọi lại cho phần còn lại` }] : []),
  };
}

/**
 * Cả nhóm trong một lệnh của Windows, không hộp thoại nào hiện lên máy người dùng. Đo ngày 26/12/2026: tệp 0,01 giây mỗi mục thay vì 0,1;
 * thư mục 0,47 thay vì 0,69.
 * Windows xóa hẳn, không hỏi, khi ổ không có Thùng rác hoặc mục lớn hơn Thùng rác. Những mục ấy bị từ chối và nói rõ lý do.
 */
const RECYCLE_PS = String.raw`param([string]$List, [string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.IO; using System.Runtime.InteropServices; using System.Text;
public static class RecycleBin
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Operation { public IntPtr window; public uint what; public string from; public string to; public ushort flags; public bool aborted; public IntPtr names; public string title; }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperationW(ref Operation o);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool GetVolumeNameForVolumeMountPointW(string root, StringBuilder name, int size);
    /** 0x2454: vào Thùng rác, không hỏi, không hiện tiến độ hay lỗi, không kéo theo thư mục đi kèm của một trang web. */
    static int Move(IEnumerable<string> paths)
    {
        var o = new Operation { what = 3, from = string.Join("\0", paths) + "\0\0", flags = 0x2454 };
        int code = SHFileOperationW(ref o); return code != 0 ? code : o.aborted ? 1223 : 0;
    }
    static bool There(string path) { return File.Exists(path) || Directory.Exists(path); }
    static readonly Dictionary<string, long> room = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
    /** Thùng rác của ổ này nhận được mục lớn tới đâu. Số âm: ổ không có Thùng rác. */
    static long Room(string root)
    {
        long bytes; if (room.TryGetValue(root, out bytes)) return bytes; bytes = -1;
        try
        {
            var name = new StringBuilder(80);
            if (new DriveInfo(root).DriveType == DriveType.Fixed)
            {
                bytes = long.MaxValue;
                if (GetVolumeNameForVolumeMountPointW(root, name, 80)) using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\" + name.ToString().Substring(10).TrimEnd('\\')))
                    if (key != null) { if (Convert.ToInt32(key.GetValue("NukeOnDelete", 0)) != 0) bytes = -1; else if (key.GetValue("MaxCapacity") != null) bytes = (uint)Convert.ToInt32(key.GetValue("MaxCapacity")) * 1048576L; }
            }
        }
        catch (ArgumentException) { }
        return room[root] = bytes;
    }
    static bool Larger(string path, long limit)
    {
        long sum = 0; if (File.Exists(path)) return new FileInfo(path).Length > limit;
        var dirs = new Stack<DirectoryInfo>(); dirs.Push(new DirectoryInfo(path));
        while (dirs.Count > 0) try
        {
            foreach (var x in dirs.Pop().EnumerateFileSystemInfos()) { var file = x as FileInfo; if (file != null) sum += file.Length; else if ((x.Attributes & FileAttributes.ReparsePoint) == 0) dirs.Push((DirectoryInfo)x); if (sum > limit) return true; }
        }
        catch (UnauthorizedAccessException) { } catch (IOException) { }
        return false;
    }
    static string Refusal(string path)
    {
        long limit = Room(Path.GetPathRoot(path));
        return limit < 0 ? "ổ này không có Thùng rác, xóa ở đây là mất hẳn nên chưa xóa" : limit < long.MaxValue && Larger(path, limit) ? "lớn hơn Thùng rác, xóa là mất hẳn nên chưa xóa" : null;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint mode, uint flags, IntPtr template);
    /** Xin quyền xóa rồi trả lại ngay. Windows từ chối vì có chương trình khác đang mở thì chính mục này giữ chân cả nhóm. */
    static bool Busy(string path) { using (var h = CreateFileW(path, 0x10000, 7, IntPtr.Zero, 3, 0x2200000, IntPtr.Zero)) return h.IsInvalid && Marshal.GetLastWin32Error() == 32; }
    static string FirstBusy(string path)
    {
        if (Busy(path)) return path; if (!Directory.Exists(path)) return null;
        var clock = System.Diagnostics.Stopwatch.StartNew(); var dirs = new Stack<string>(); dirs.Push(path);
        while (dirs.Count > 0 && clock.ElapsedMilliseconds < 3000) try
        {
            foreach (var x in new DirectoryInfo(dirs.Pop()).EnumerateFileSystemInfos()) { if (Busy(x.FullName)) return x.FullName; if ((x.Attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == FileAttributes.Directory) dirs.Push(x.FullName); }
        }
        catch (UnauthorizedAccessException) { } catch (IOException) { }
        return null;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Program { public int id; public System.Runtime.InteropServices.ComTypes.FILETIME since; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string service; public int type; public uint status, session; public int restarts; }
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint session, int flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint session, uint files, string[] paths, uint apps, IntPtr app, uint services, IntPtr service);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] Program[] programs, ref uint reasons);
    [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint session);
    /** Những chương trình đang mở một tệp, theo Windows. Thư mục thì Windows không cho hỏi. */
    static string Users(string file)
    {
        uint session, needed, count = 32, reasons = 0; var programs = new Program[32]; var names = new List<string>();
        if (Directory.Exists(file) || RmStartSession(out session, 0, new StringBuilder(64)) != 0) return "";
        try { if (RmRegisterResources(session, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero) == 0 && RmGetList(session, out needed, ref count, programs, ref reasons) == 0) for (int n = 0; n < count; n++) if (!names.Contains(programs[n].name)) names.Add(programs[n].name); }
        finally { RmEndSession(session); }
        return string.Join(", ", names);
    }
    static int asked;
    static string Reason(string path, int code)
    {
        string busy = asked++ < 20 ? FirstBusy(path) : null, users = busy == null ? "" : Users(busy);
        if (busy != null) return "đang có chương trình mở" + (users == "" ? "" : " (" + users + ")") + (busy == path ? "" : ", mục đang mở là " + busy.Substring(path.Length).TrimStart('\\')) + ". Nhờ người dùng đóng chương trình ấy, đừng tự tắt";
        return code == 32 || code == 33 ? "đang có chương trình mở" : code == 5 || code == 0x78 ? "không có quyền xóa" : code == 0x7C ? "bên trong có tệp đang mở, hoặc đường dẫn quá dài" : code == 2 || code == 3 || code == 206 ? "đường dẫn quá dài hoặc không hợp lệ" : "Windows không chuyển được, mã " + code;
    }
    /** Từng cặp đường dẫn, lý do của những mục còn ở lại. */
    public static string[] Run(string[] paths)
    {
        var left = new List<string>(); var going = new List<string>();
        foreach (string path in paths) { string no = Refusal(path); if (no == null) going.Add(path); else { left.Add(path); left.Add(no); } }
        for (int n = 0; n < going.Count; n += 200)
            // Windows đi lần lượt và dừng ở mục hỏng đầu tiên: ghi lý do của mục ấy rồi đi tiếp với những mục sau nó.
            for (var some = going.GetRange(n, Math.Min(200, going.Count - n)); some.Count > 0; some.RemoveAt(0))
            {
                int code = Move(some); some = some.FindAll(There); if (some.Count == 0) break; left.Add(some[0]); left.Add(Reason(some[0], code));
            }
        return left.ToArray();
    }
}
'@
$paths = [string[]](ConvertFrom-Json ([IO.File]::ReadAllText($List)))
[IO.File]::WriteAllText($Out, (ConvertTo-Json -Compress -InputObject ([RecycleBin]::Run($paths))))
`;
// v0.28.6: chạy PowerShell không chặn: bản 0.28.5 dùng spawnSync làm harness đứng 68 s khi cho 1.878 tệp vào Thùng rác.
async function recycleInShell(paths: string[]): Promise<Map<string, string>> {
  if (process.platform !== "win32") throw new Error("Thùng rác chỉ có trên Windows.");
  const work = join(tmpdir(), "nhd-recycle-" + randomBytes(3).toString("hex")), at = (name: string) => join(work, name);
  mkdirSync(work, { recursive: true });
  try {
    writeFileSync(at("list.json"), JSON.stringify(paths), "utf8");
    writeFileSync(at("r.ps1"), "\uFEFF" + RECYCLE_PS, "utf8");
    try { await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", at("r.ps1"), at("list.json"), at("out.json")], { windowsHide: true, timeout: RECYCLE_MINUTES * 60_000 }); }
    catch (e) { if (!(e as { killed?: boolean }).killed) return new Map(paths.map(path => [path, String((e as { stderr?: string }).stderr || e).trim().slice(0, 200)])); }
    const flat: string[] = existsSync(at("out.json")) ? JSON.parse(readFileSync(at("out.json"), "utf8")) : [];
    return new Map(flat.flatMap((path, n) => n % 2 ? [] : [[path, flat[n + 1]] as const]));
  } finally { rmSync(work, { recursive: true, force: true }); }
}

// 0.42.1: đọc và xóa đều qua luồng phụ của Node. Ngày 25/12/2026 lúc 17:24, xóa 1.456 thư mục tạm bằng rmSync làm cả Harness đứng 7 giây.
const list = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);
/** Những mục trong thư mục đúng loại, đúng tên và cũ hơn mốc. Một mục mất giữa chừng thì bỏ qua; lối nối thư mục (junction) không phải là thư mục. */
async function older(dir: string, cut: number, kind: "file" | "directory" | "any", name = /./): Promise<{ path: string; size: number }[]> {
  const found: { path: string; size: number }[] = [];
  if (dir) for (const n of await list(dir)) {
    if (!name.test(n)) continue;
    const path = join(dir, n), st = await lstat(path).catch(() => null);
    if (st && st.mtimeMs < cut && (kind === "any" || (kind === "file" ? st.isFile() : st.isDirectory()))) found.push({ path, size: st.size });
  }
  return found;
}
async function treeStats(path: string, cap = 20_000): Promise<{ bytes: number; newest: number }> {
  let bytes = 0, newest = 0, seen = 0; const stack = [path];
  while (stack.length && seen < cap) {
    const some = stack.splice(-8); seen += some.length;
    await Promise.all(some.map(async (p) => {
      const st = await lstat(p).catch(() => null); if (!st) return;
      newest = Math.max(newest, st.mtimeMs); if (st.isDirectory()) { for (const n of await list(p)) stack.push(join(p, n)); } else bytes += st.size;
    }));
  }
  return { bytes, newest };
}
const mb = (b: number) => Math.round(b / 1048576 * 10) / 10;

export interface HousekeepingOptions {
  backupDir: string; dataDir: string; tempDir?: string; scratchRoot?: string; resultDir?: string;
  tempMaxAgeHours?: number; backupMaxAgeDays?: number; scratchIdleDays?: number;
  recycle?: (paths: string[]) => RecycleResult | Promise<RecycleResult>; now?: () => number;
}
export interface HousekeepingReport { at: string; temp_xoa: number; temp_mb: number; sao_luu_thung_rac: number; sao_luu_mb: number; viec_thung_rac: string[]; ket_qua_thung_rac: number; loi: string[]; ms: number }

/** Tự dọn tệp thừa của harness. Chạy 3 phút sau khi khởi động rồi mỗi 6 giờ. */
export class Housekeeping {
  private timers: NodeJS.Timeout[] = [];
  last: HousekeepingReport | null = null;
  constructor(private readonly o: HousekeepingOptions) {}

  private running = false;
  async run(): Promise<HousekeepingReport> {
    const started = Date.now(), now = (this.o.now ?? Date.now)();
    const recycle = this.o.recycle ?? moveToRecycleBin;
    const r: HousekeepingReport = { at: new Date(now).toISOString(), temp_xoa: 0, temp_mb: 0, sao_luu_thung_rac: 0, sao_luu_mb: 0, viec_thung_rac: [], ket_qua_thung_rac: 0, loi: [], ms: 0 };
    const tempDir = this.o.tempDir ?? tmpdir();
    const tempCut = now - (this.o.tempMaxAgeHours ?? 24) * 3_600_000;
    let tempBytes = 0;
    for (const name of await list(tempDir)) {
      if (Date.now() - started > 180_000) { r.loi.push("temp: hết giờ, lần sau dọn tiếp"); break; }
      if (!isHarnessTempName(name)) continue;
      const p = join(tempDir, name);
      try {
        if ((await lstat(p)).mtimeMs > tempCut) continue;
        const s = await treeStats(p, 5_000);
        if (s.newest > tempCut) continue;
        await rm(p, { recursive: true, force: true, maxRetries: 1 });
        r.temp_xoa++; tempBytes += s.bytes;
      } catch (e) { if (r.loi.length < 20) r.loi.push(name + ": " + (e instanceof Error ? e.message : String(e))); }
    }
    r.temp_mb = mb(tempBytes);
    const backupCut = now - (this.o.backupMaxAgeDays ?? 14) * 86_400_000;
    const backups = await older(this.o.backupDir, backupCut, "file"), oldBackups = backups.map(b => b.path), backupBytes = backups.reduce((sum, b) => sum + b.size, 0);
    if (oldBackups.length) {
      const res = await recycle(oldBackups.slice(0, 5_000));
      r.sao_luu_thung_rac = res.ok.length; r.sao_luu_mb = res.failed.length ? 0 : mb(backupBytes);
      for (const f of res.failed.slice(0, 5)) r.loi.push("sao lưu " + basename(f.path) + ": " + f.error);
    }
    const root = this.o.scratchRoot ?? scratchRootFor({ dataDir: this.o.dataDir });
    const scratchCut = now - (this.o.scratchIdleDays ?? 3) * 86_400_000;
    const idle: string[] = [];
    for (const { path } of await older(root, Infinity, "directory")) if ((await treeStats(path)).newest < scratchCut) idle.push(path);
    if (idle.length) {
      const res = await recycle(idle);
      r.viec_thung_rac = res.ok.map(p => basename(p));
      for (const f of res.failed.slice(0, 5)) r.loi.push("việc " + basename(f.path) + ": " + f.error);
    }
    const oldResults = [
      ...await older(this.o.resultDir ?? "", scratchCut, "any", RESULT_NAME),
      ...await older(join(this.o.dataDir, "code-jobs"), now - TASK_ANSWER_DAYS * 86_400_000, "any", TASK_ANSWER_NAME),
    ].map(r => r.path);
    if (oldResults.length) {
      const res = await recycle(oldResults.slice(0, 5_000));
      r.ket_qua_thung_rac = res.ok.length;
      for (const f of res.failed.slice(0, 5)) r.loi.push("kết quả " + basename(f.path) + ": " + f.error);
    }
    r.ms = Date.now() - started;
    this.last = r;
    try {
      const dir = join(this.o.dataDir, "housekeeping");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "last.json"), JSON.stringify(r, null, 2), "utf8");
      appendFileSync(join(dir, "don-dep.jsonl"), JSON.stringify(r) + "\n", "utf8");
    } catch { /* không ghi được sổ thì thôi */ }
    return r;
  }

  start(firstDelayMs = 180_000, everyMs = 6 * 3_600_000) {
    const tick = () => { if (this.running) return; this.running = true; this.run().catch(e => console.error("Housekeeping failed:", e)).finally(() => { this.running = false; }); };
    const first = setTimeout(tick, firstDelayMs); first.unref();
    const every = setInterval(tick, everyMs); every.unref();
    this.timers.push(first, every);
  }
  stop() { for (const t of this.timers) clearTimeout(t); this.timers = []; }
}

// --- Xóa hàng loạt có liệt kê trước ---
const PROTECTED = /^[A-Za-z]:\\?$|^[A-Za-z]:\\(?:Windows|Program Files|Program Files \(x86\)|Users\\[^\\]+\\?$)(?:\\|$)|\\ChatGPT-Workstation-MCP\\(?:releases|src|runtime|\.git|scripts|browser-extension)(?:\\|$)|\\ChatGPTWorkstationBridge\\(?:workstation\.sqlite|vault)/i;
type Plan = { paths: string[]; expires: number };
const plans = new Map<string, Plan>();
type FindLike = { resolvePath(p: string): string; find(root: string, name: string, o: { limit?: number; maxMs?: number; type?: "file" | "directory" | "any"; recursive?: boolean }): Promise<{ entries: { path: string }[]; timed_out?: boolean }> };
export interface DeleteManyInput { op: "xem" | "xoa"; ma?: string; paths?: string[]; root?: string; name?: string; recursive?: boolean; type?: "file" | "directory" | "any"; older_than_days?: number; limit?: number }

export async function deleteMany(files: FindLike, input: DeleteManyInput, recycle: (p: string[]) => RecycleResult | Promise<RecycleResult> = moveToRecycleBin) {
  for (const [k, v] of plans) if (v.expires < Date.now()) plans.delete(k);
  if (input.op === "xoa") {
    const plan = input.ma ? plans.get(input.ma) : undefined;
    if (!plan) throw new Error("Không có danh sách với mã này (hết hạn 15 phút hoặc đã dùng). Gọi lại op:'xem'.");
    plans.delete(input.ma!);
    const res = await recycle(plan.paths);
    return { da_cho_vao_thung_rac: res.ok.length, loi: res.failed.slice(0, 20), ghi_chu: "Tệp nằm trong Thùng rác, lấy lại được." };
  }
  let found: string[] = []; let timedOut = false;
  if (input.paths?.length) found = input.paths.map(p => files.resolvePath(p));
  else if (input.root && input.name) {
    const res = await files.find(input.root, input.name, { recursive: input.recursive ?? false, type: input.type ?? "any", limit: Math.min(input.limit ?? 2_000, 5_000), maxMs: 20_000 });
    found = res.entries.map(e => e.path); timedOut = !!res.timed_out;
  } else throw new Error("Cần paths, hoặc root + name (vd name:'*.tmp').");
  const cut = input.older_than_days ? Date.now() - input.older_than_days * 86_400_000 : null;
  const kept: { path: string; dir: boolean; bytes: number }[] = []; const skipped: string[] = [];
  for (const p of [...new Set(found)].sort((a, b) => a.length - b.length)) {
    if (kept.some(k => k.dir && p.toLowerCase().startsWith(k.path.toLowerCase() + sep))) continue;
    try {
      const st = await lstat(p);
      if (cut && st.mtimeMs > cut) continue;
      if (PROTECTED.test(p)) { skipped.push(p + " (thư mục được bảo vệ)"); continue; }
      if (isAppendOnlyLog(p)) { skipped.push(p + " (tệp nhật ký)"); continue; }
      kept.push({ path: p, dir: st.isDirectory(), bytes: st.isDirectory() ? (await treeStats(p, 5_000)).bytes : st.size });
    } catch { skipped.push(p + " (không còn)"); }
  }
  if (!kept.length) return { ma: null, so_luong: 0, bo_qua: skipped.slice(0, 20), ghi_chu: "Không có gì để xóa." };
  const ma = randomBytes(4).toString("hex");
  plans.set(ma, { paths: kept.map(k => k.path), expires: Date.now() + 15 * 60_000 });
  return {
    ma, so_luong: kept.length, thu_muc: kept.filter(k => k.dir).length, tong_mb: mb(kept.reduce((s, k) => s + k.bytes, 0)),
    danh_sach: kept.slice(0, 80).map(k => k.path + (k.dir ? "\\" : "")), con_lai: Math.max(0, kept.length - 80),
    bo_qua: skipped.slice(0, 20), tim_chua_het: timedOut || undefined,
    buoc_tiep: "Kiểm danh sách. Đúng hết thì gọi fs_delete_many({op:'xoa', ma:'" + ma + "'}) trong 15 phút. Tệp vào Thùng rác, lấy lại được.",
  };
}
