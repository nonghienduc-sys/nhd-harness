// 0.48.0: mở một tệp hay một trang cho người dùng nhìn, ở đúng máy họ đang ngồi.
//
// Ngồi máy này thì mở ngay. Ngồi máy kia thì trang đi bằng địa chỉ, tệp đi bằng một bản chép chỉ đọc: qua thư mục chung nếu hai máy đang nối dây
// hay cùng mạng (không tốn mạng ngoài), không thì gửi thẳng. Mở xong, cửa sổ được đặt lên trên các cửa sổ khác mà không lấy bàn phím của họ.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { connect } from "node:net";
import { basename, dirname, extname, join } from "node:path";
import { foldText } from "./brain-rank.js";
import { DocToolError } from "./doc-python.js";
import type { PeerSettings } from "./peer-link.js";
import { safeProcessEnvironment } from "./terminal.js";
import type { Seat, UserSeat } from "./user-seat.js";

/** Formats that hold no macro. */
export const OPENABLE = [".docx", ".doc", ".rtf", ".odt", ".xlsx", ".xls", ".csv", ".ods", ".pptx", ".ppt", ".pdf", ".txt", ".md", ".html", ".htm", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic",
  ".mp4", ".mov", ".mkv", ".webm", ".avi", ".mp3", ".wav", ".m4a"];
export const APPS: Record<string, string> = {
  word: "winword.exe", excel: "excel.exe", powerpoint: "powerpnt.exe",
  foxit: "C:\\Program Files (x86)\\Foxit Software\\Foxit PDF Editor\\FoxitPDFEditor.exe",
};
const BROWSER_EXE: Record<string, string> = { chrome: "chrome.exe", coccoc: "browser.exe", edge: "msedge.exe", brave: "brave.exe", vivaldi: "vivaldi.exe" };

export type LinkedBrowser = { exe: string; profile?: string; /** Tên hồ sơ như coc_coc_browsers in ra. */ label?: string };
type Listed = { browserId?: string; browser: string; label?: string; preferred?: boolean; default?: boolean; profile?: { dir: string; name?: string | null; alias?: string | null } | null };
/**
 * Hồ sơ trình duyệt mà Harness đang nối: mở ở đó thì họ đăng nhập xong AI làm tiếp được.
 * asked: tên hồ sơ, loại trình duyệt hay browserId. Gọi tên mà không thấy thì báo, đừng mở nhầm sang hồ sơ khác.
 */
export function linkedBrowser(bridge?: { listBrowsers(): Listed[] }, asked?: string): LinkedBrowser | null {
  const all = bridge?.listBrowsers().filter(item => item.profile?.dir && BROWSER_EXE[item.browser]) ?? [], plain = (x?: string | null) => foldText(x ?? "").trim(), want = plain(asked);
  const named = all.filter(item => [item.browserId, item.label, item.profile!.alias, item.profile!.name].some(name => plain(name) === want)), fit = !want ? all : named.length ? named : all.filter(item => item.browser === want);
  const one = fit.find(item => item.preferred) ?? fit.find(item => item.default) ?? fit[0];
  if (one) return { exe: BROWSER_EXE[one.browser], profile: one.profile!.dir, ...(one.label ? { label: one.label } : {}) };
  if (!want) return null;
  if (BROWSER_EXE[want]) return { exe: BROWSER_EXE[want] };
  throw new DocToolError("BROWSER_NOT_FOUND", `Không thấy trình duyệt "${asked}". Đang nối: ${all.map(item => `"${item.label}"`).join(", ") || "chưa có cái nào"}.`);
}

/** Địa chỉ web đã viết lại cho chuẩn, hoặc null khi đây là đường dẫn tệp. */
export function webAddress(path: unknown): string | null {
  if (typeof path !== "string" || !/^https?:\/\//i.test(path.trim())) return null;
  let url: URL;
  try { url = new URL(path.trim()); } catch { throw new DocToolError("BAD_URL", `Địa chỉ web sai: ${path}`); }
  if (url.href.length > 4_000) throw new DocToolError("BAD_URL", "Địa chỉ web quá dài.");
  return url.href.replace(/["'`]/g, encodeURIComponent).replace(/'/g, "%27");
}
const onlyHere = (url: string) => /^(?:localhost|127\.[\d.]+|\[::1\]|0\.0\.0\.0)$/i.test(new URL(url).hostname);

const WINDOWS_CS = `using System;using System.Collections.Generic;using System.Text;using System.Runtime.InteropServices;
public static class NhdShow{
delegate bool Each(IntPtr h,IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(Each f,IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int c);
[DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h,StringBuilder s,int n);
[DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr h,StringBuilder s,int n);
[DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr a,int x,int y,int w,int t,uint f);
public static string Title(IntPtr h){var s=new StringBuilder(500);GetWindowTextW(h,s,500);return s.ToString();}
static string Kind(IntPtr h){var s=new StringBuilder(200);GetClassNameW(h,s,200);return s.ToString();}
public static Dictionary<IntPtr,string> Tops(){var d=new Dictionary<IntPtr,string>();EnumWindows(delegate(IntPtr h,IntPtr l){if(IsWindowVisible(h)){var t=Title(h);if(t!="")d[h]=t;}return true;},IntPtr.Zero);return d;}
public static IntPtr Find(Dictionary<IntPtr,string> old,string name,bool any){foreach(var w in Tops()){string was;bool born=!old.TryGetValue(w.Key,out was)||was!=w.Value;if(!born&&!any)continue;
if(name!=""?w.Value.IndexOf(name,StringComparison.OrdinalIgnoreCase)>=0:born&&(Kind(w.Key)=="Chrome_WidgetWin_1"||Kind(w.Key)=="MozillaWindowClass")&&(any||was==null))return w.Key;}return IntPtr.Zero;}
public static void Raise(IntPtr h){if(IsIconic(h))ShowWindow(h,4);SetWindowPos(h,(IntPtr)(-1),0,0,0,0,0x53);SetWindowPos(h,(IntPtr)(-2),0,0,0,0,0x53);}
}`;
/**
 * Cửa sổ do một tiến trình nền mở ra thì Windows hay để nằm sau cửa sổ đang dùng, chỉ nháy ở thanh tác vụ: tìm nó rồi đặt lên trên, không kích hoạt.
 * Không tìm được thì vẫn đã mở. Mọi giá trị đi qua biến môi trường nên dấu nháy trong tên tệp hay địa chỉ không thành lệnh.
 */
const OPEN_PS = `[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
$f=$env:NHD_OPEN_FILE; $u=$env:NHD_OPEN_URL; $cs=$false; $old=$null
try{Add-Type -TypeDefinition $env:NHD_OPEN_CS; $old=[NhdShow]::Tops(); $cs=$true}catch{}
if($u){
  $ok=$false
  if($env:NHD_OPEN_EXE){try{$a=@('--new-window',('"'+$u+'"')); if($env:NHD_OPEN_PROFILE){$a=@('--profile-directory="'+$env:NHD_OPEN_PROFILE+'"')+$a}; Start-Process -FilePath $env:NHD_OPEN_EXE -ArgumentList $a -ErrorAction Stop; $ok=$true}catch{}}
  if(-not $ok){Start-Process -FilePath $u -ErrorAction Stop}
}elseif($env:NHD_OPEN_APP){Start-Process -FilePath $env:NHD_OPEN_APP -ArgumentList ('"'+$f+'"')}else{Invoke-Item -LiteralPath $f}
$n=''; if($f){$n=[IO.Path]::GetFileNameWithoutExtension($f)}
for($i=0;$i -lt 30;$i++){
  Start-Sleep -Milliseconds 400
  if($cs){$h=[NhdShow]::Find($old,$n,($i -ge 5)); if($h -ne [IntPtr]::Zero){[NhdShow]::Raise($h); Start-Sleep -Milliseconds 800; [NhdShow]::Raise($h); for($k=0;$u -and $k -lt 10 -and [NhdShow]::Title($h) -match '^(Untitled|about:blank|New Tab|Thẻ mới|Không có tiêu đề)';$k++){Start-Sleep -Milliseconds 300}; [NhdShow]::Title($h); break}}
  elseif($n){$w=Get-Process|Where-Object{$_.MainWindowTitle -and $_.MainWindowTitle.Contains($n)}|Select-Object -First 1; if($w){$w.MainWindowTitle;break}}
  elseif($i -ge 5){break}
}`;

export type Opening = { file?: string; app?: string; url?: string; browser?: LinkedBrowser | null };
/** Mở ra màn hình máy này. Trả tiêu đề cửa sổ, rỗng khi sau 12 giây chưa thấy. */
function openOnScreen({ file, app, url, browser }: Opening): Promise<string> {
  return new Promise((done, fail) => execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", OPEN_PS], {
    windowsHide: true, timeout: 28_000, env: { ...safeProcessEnvironment(), NHD_OPEN_CS: WINDOWS_CS, NHD_OPEN_FILE: file ?? "", NHD_OPEN_APP: app ? APPS[app] ?? "" : /\.md$/i.test(file ?? "") ? "notepad.exe" : "", NHD_OPEN_URL: url ?? "", NHD_OPEN_EXE: browser?.exe ?? "", NHD_OPEN_PROFILE: browser?.profile ?? "" },
  }, (error, stdout, stderr) => error ? fail(new DocToolError("OPEN_FAILED", String(stderr || error.message).trim().slice(0, 300))) : done(stdout.trim().split(/\r?\n/).pop() ?? "")));
}

/** Máy giữ thư mục chung có đang mở không: hỏi trước, vì đụng vào một thư mục mạng đã mất thì Windows đứng chờ cả phút. */
function reachable(path: string, ms = 800): Promise<boolean> {
  const host = /^\\\\([^\\]+)\\/.exec(path)?.[1];
  if (!host) return Promise.resolve(true);
  return new Promise(done => {
    const socket = connect({ host, port: 445 }), end = (ok: boolean) => { socket.destroy(); done(ok); };
    socket.setTimeout(ms, () => end(false)).once("connect", () => end(true)).once("error", () => end(false));
  });
}

/** Chép (hay chuyển) một tệp bằng robocopy, tiến trình riêng: dây rút giữa chừng thì Harness không đứng theo. Mã thoát lẻ dưới 8 là đã chép được. */
async function carry(from: string, toDir: string, move = false): Promise<boolean> {
  if (process.platform !== "win32" || !(await reachable(from)) || !(await reachable(toDir))) return false;
  return new Promise(done => execFile("robocopy.exe", [dirname(from), toDir, basename(from), ...(move ? ["/MOV"] : []), "/R:0", "/W:0", "/NP", "/NJH", "/NJS", "/NFL", "/NDL"],
    { windowsHide: true, timeout: 40_000, env: safeProcessEnvironment() }, error => done(typeof error?.code === "number" && error.code < 8 && error.code % 2 === 1)));
}

/** Gọi mở rồi mà chưa thấy cửa sổ: nói thật để AI không báo "đang hiện trên màn hình". */
export const notSeen = (page: boolean) => `Đã gọi mở nhưng sau 12 giây chưa thấy cửa sổ ${page ? "trình duyệt mới" : "mang tên tệp"}.`;

const COPIES = "tu_may_khac", KEEP_MS = 7 * 24 * 60 * 60_000;
/** Không có thư mục chung thì tệp đi qua mạng ngoài, có khi là mạng điện thoại. */
export const MAX_SENT = 25 * 1024 * 1024;
const SLOT = /^[0-9a-f]{12}$/;
const NAME = /^(?! )[^\\/:*?"<>|\u0000-\u001f]{1,200}$/;

export type ScreenOrder = { url?: string; browser?: string; name?: string; app?: string; /** Ngăn trong thư mục chung đang giữ tệp. */ slot?: string; task?: string };
type Reply = { ok: boolean; window?: string; browser?: string; error?: string; /** Không lấy được tệp từ thư mục chung: gửi thẳng. */ noDrop?: boolean };

export class UserScreen {
  constructor(private readonly options: {
    seat?: UserSeat; peer?: () => PeerSettings | undefined; tempDir: () => string; browser?: (asked?: string) => LinkedBrowser | null;
    open?: (what: Opening) => Promise<string>; carry?: typeof carry;
  }) {}

  /** Mở cho người dùng xem ở nơi họ ngồi. file là đường dẫn đã qua cổng; copy thì mở bản chép ấy khi mở ở máy này. */
  async show(what: { url?: string; browser?: string; file?: string; app?: string; task?: string }, here: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
    const { there, seat } = await this.options.seat?.screen() ?? { there: false };
    if (there) return this.send(what, seat!);
    const opened = await here(), unseen = this.options.seat?.unseen(seat);
    return unseen ? { ...opened, warnings: [...(opened.warnings as string[] | undefined ?? []), unseen] } : opened;
  }

  /** Mở ngay ở máy này. */
  here(what: Opening): Promise<string> { return (this.options.open ?? openOnScreen)(what); }
  async page(url: string, asked?: string): Promise<{ window: string; browser?: string }> {
    const browser = this.options.browser?.(asked) ?? null, window = await this.here({ url, browser });
    return { window, ...(browser?.label ? { browser: browser.label } : {}) };
  }

  /** Hai máy đặt tên hồ sơ giống nhau, còn browserId thì mỗi máy một kiểu: gửi tên đi. */
  private nameOf(asked?: string): string | undefined {
    try { return asked && (this.options.browser?.(asked)?.label ?? asked); } catch { return asked; }
  }

  private async send({ url, browser, file, app, task }: { url?: string; browser?: string; file?: string; app?: string; task?: string }, seat: Seat): Promise<Record<string, unknown>> {
    const { connector, other, link } = this.options.seat!;
    if (url && onlyHere(url)) throw new DocToolError("ONLY_HERE", `Trang này chỉ mở được ở máy đang chạy nó, mà người dùng đang ngồi ở ${other}. Chụp lại rồi gửi vào chat, hoặc báo họ sang máy này.`);
    const ask = (order: ScreenOrder, body?: Buffer) => link.ask<Reply>(`/peer/show?m=${Buffer.from(JSON.stringify({ ...order, ...(app ? { app } : {}), ...(task ? { task: task.slice(0, 120) } : {}) })).toString("base64url")}`, { body: body ?? Buffer.alloc(0), timeoutMs: 60_000 });
    let reply: Reply | undefined;
    try {
      if (url) reply = await ask({ url, ...(browser ? { browser: this.nameOf(browser) } : {}) });
      else {
        const name = basename(file!), drop = this.options.peer?.()?.drop, slot = randomBytes(6).toString("hex");
        if (drop && await (this.options.carry ?? carry)(file!, join(drop, slot))) {
          reply = await ask({ name, slot });
          void rm(join(drop, slot), { recursive: true, force: true }).catch(() => {});
        }
        if (!reply || reply.noDrop) {
          const size = statSync(file!).size;
          if (size > MAX_SENT) throw new DocToolError("TOO_BIG", `Tệp ${Math.round(size / 1024 / 1024)} MB quá lớn để gửi qua mạng, và không dùng được thư mục chung giữa hai máy. Chưa mở.`);
          reply = await ask({ name }, readFileSync(file!));
        }
      }
    } catch (error) {
      if (error instanceof DocToolError) throw error;
      throw new DocToolError("OPEN_THERE_FAILED", `Chưa mở được: người dùng đang ngồi ở ${other} nhưng chưa gọi được sang đó (${error instanceof Error ? error.message : error}). Thử qua connector "${connector}", hoặc gửi nội dung vào chat.`);
    }
    if (!reply.ok) throw new DocToolError("OPEN_THERE_FAILED", `Chưa mở được ở ${other}, nơi người dùng đang ngồi: ${reply.error ?? "không rõ lý do"}. Thử qua connector "${connector}".`);
    return { ...(url ? { url, ...(reply.browser ? { browser: reply.browser } : {}) } : { path: file, read_only_copy: true }), opened_on: seat.other ?? other, window: reply.window || null,
      ghi_chu: `${reply.window ? "Đã hiện" : "Đã gọi mở"} ở ${other}, nơi người dùng đang ngồi${url ? `. Làm tiếp trên trang này thì qua connector "${connector}".`
        : ": một bản chép chỉ đọc, bản chính vẫn ở máy này. Họ muốn tự sửa thì hỏi giữ bản chính ở máy nào."}`,
      ...(reply.window ? {} : { warnings: [notSeen(Boolean(url))] }) };
  }

  /** Máy kia nhờ mở một thứ, vì người dùng đang ngồi ở đây. */
  async receive(order: ScreenOrder, body: Buffer): Promise<Reply> {
    try {
      const url = webAddress(order.url);
      if (url) return { ok: true, ...await this.page(url, typeof order.browser === "string" ? order.browser : undefined) };
      const name = String(order.name ?? "");
      if (!NAME.test(name) || !OPENABLE.includes(extname(name).toLowerCase())) return { ok: false, error: "loại tệp này không mở theo cách đó được" };
      const root = join(this.options.tempDir(), COPIES), dir = join(root, randomBytes(4).toString("hex")), file = join(dir, name);
      this.sweep(root);
      if (order.slot !== undefined) {
        const drop = this.options.peer?.()?.drop;
        if (!drop || !SLOT.test(order.slot) || !(await (this.options.carry ?? carry)(join(drop, order.slot, name), dir, true)) || !existsSync(file)) return { ok: false, noDrop: true, error: "không lấy được tệp từ thư mục chung" };
      } else { mkdirSync(dir, { recursive: true }); writeFileSync(file, body); }
      // Chỉ đọc: họ bấm Lưu thì Word hỏi lưu ra tệp khác, chứ không lặng lẽ sinh ra hai bản khác nhau ở hai máy.
      chmodSync(file, 0o444);
      return { ok: true, window: await this.here({ file, app: order.app }) };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  }

  /** Bản chép để xem cũ hơn một tuần thì xóa; bản chính nằm ở máy kia. */
  private sweep(root: string): void {
    try {
      for (const name of readdirSync(root)) {
        const dir = join(root, name);
        if (Date.now() - statSync(dir).mtimeMs <= KEEP_MS) continue;
        for (const file of readdirSync(dir)) chmodSync(join(dir, file), 0o666);
        void rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    } catch { /* chưa có thư mục, hay tệp đang mở */ }
  }
}
