import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Hộp "Save As" mà trình duyệt mở khi người dùng bật "hỏi chỗ lưu trước khi tải". Hộp ấy là cửa sổ của Windows, nằm ngoài trang web,
 * nên Tiện ích không với tới; còn cửa sổ trình duyệt thì Harness cố ý không cho điều khiển. Tệp này chỉ mở đúng một khe:
 * hộp lưu tệp (lớp #32770 có ô tên tệp 1001) do trình duyệt mở, ghi đường dẫn vào ô tên rồi gửi lệnh Lưu hoặc Hủy cho chính hộp ấy.
 * Không dùng chuột, bàn phím, không đưa cửa sổ nào lên trước.
 */
export type SaveDialog = { hwnd: number; name: string; title: string; page: string; app: string };
export type SaveDialogDriver = (request: { op: "list" } | { op: "save"; hwnd: number; text: string } | { op: "cancel"; hwnd: number }) => Promise<{ dialogs: SaveDialog[]; done?: boolean; problem?: string }>;

const SOURCE = String.raw`
using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class NhdSaveDialog {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Each f, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, StringBuilder l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, string l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static string Cls(IntPtr h) { var s = new StringBuilder(128); GetClassName(h, s, 128); return s.ToString(); }
  static string Text(IntPtr h) { var s = new StringBuilder(4096); IntPtr r; return h == IntPtr.Zero || SendMessageTimeout(h, 0x0D, (IntPtr)4096, s, 2, 2000, out r) == IntPtr.Zero ? "" : s.ToString(); }
  static string App(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); try { return Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch { return ""; } }
  static bool Browser(string a) { return a == "chrome" || a == "browser" || a == "msedge" || a == "chromium"; }
  // Hộp lưu tệp: ô tên 1001 nằm trong một ComboBox. Hộp mở tệp dùng ô 1148 nên không lọt vào đây.
  static IntPtr NameBox(IntPtr d) { IntPtr found = IntPtr.Zero; EnumChildWindows(d, (h, l) => { if (GetDlgCtrlID(h) == 1001 && Cls(h) == "Edit") { found = h; return false; } return true; }, IntPtr.Zero); return found; }
  static IntPtr Button(IntPtr d, int id) { IntPtr found = IntPtr.Zero; EnumChildWindows(d, (h, l) => { if (GetDlgCtrlID(h) == id && Cls(h) == "Button") { found = h; return false; } return true; }, IntPtr.Zero); return found; }
  static bool IsSave(IntPtr h) { return IsWindow(h) && IsWindowVisible(h) && Cls(h) == "#32770" && Browser(App(h)) && NameBox(h) != IntPtr.Zero && Button(h, 1) != IntPtr.Zero; }
  static string B(string s) { return Convert.ToBase64String(Encoding.UTF8.GetBytes(s)); }
  public static string List() {
    var o = new List<string>();
    EnumWindows((h, l) => { if (IsSave(h)) o.Add(h.ToInt64() + "|" + B(Text(NameBox(h))) + "|" + B(Text(h)) + "|" + B(Text(GetWindow(h, 4))) + "|" + B(App(h))); return true; }, IntPtr.Zero);
    return string.Join("\n", o);
  }
  static string Gone(IntPtr d) {
    for (int i = 0; i < 60; i++) { if (!IsWindow(d) || !IsWindowVisible(d)) return "OK"; Thread.Sleep(100); }
    // Hộp còn đó và bị khóa: nó đang hỏi thêm một câu (trùng tên, sai thư mục). Đọc câu ấy rồi đóng câu hỏi, không trả lời thay.
    string asked = "";
    if (!IsWindowEnabled(d)) EnumWindows((h, l) => { if (h != d && IsWindowVisible(h) && GetWindow(h, 4) == d) {
      asked = Text(h); EnumChildWindows(h, (c, k) => { var t = Text(c); if (t.Length > 12) asked += " " + t; return true; }, IntPtr.Zero); PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); return false; } return true; }, IntPtr.Zero);
    return "STILL|" + B(asked);
  }
  public static string Save(long hwnd, string file) {
    var d = (IntPtr)hwnd; if (!IsSave(d)) return "MISSING";
    var box = NameBox(d); IntPtr r;
    // Thay chữ như người gõ: đặt thẳng bằng WM_SETTEXT thì ô hiện chữ mới nhưng hộp vẫn lưu tên cũ vào thư mục cũ (thử 31/12/2026).
    SendMessage(box, 0xB1, IntPtr.Zero, (IntPtr)(-1)); SendMessageTimeout(box, 0xC2, (IntPtr)1, file, 2, 3000, out r);
    if (Text(box) != file) return "TEXT";
    var ok = Button(d, 1); if (!IsWindowEnabled(ok)) return "DISABLED";
    PostMessage(d, 0x111, (IntPtr)1, ok);
    return Gone(d);
  }
  public static string Cancel(long hwnd) { var d = (IntPtr)hwnd; if (!IsSave(d)) return "MISSING"; PostMessage(d, 0x111, (IntPtr)2, Button(d, 2)); return Gone(d); }
}`;

const unb64 = (text = "") => Buffer.from(text, "base64").toString("utf8");
export function saveDialogScript(request: Parameters<SaveDialogDriver>[0]): string {
  const call = request.op === "list" ? "[NhdSaveDialog]::List()"
    : request.op === "cancel" ? `[NhdSaveDialog]::Cancel(${Math.trunc(request.hwnd)})`
    : `[NhdSaveDialog]::Save(${Math.trunc(request.hwnd)}, [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(request.text, "utf8").toString("base64")}')))`;
  return `$ErrorActionPreference='Stop'\nAdd-Type -TypeDefinition @'\n${SOURCE}\n'@\n${call}`;
}
const windowsDriver: SaveDialogDriver = request => new Promise((resolve, reject) => {
  if (process.platform !== "win32") return reject(new Error("Hộp lưu tệp của trình duyệt chỉ có trên Windows."));
  const command = Buffer.from(saveDialogScript(request), "utf16le").toString("base64");
  execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-OutputFormat", "Text", "-EncodedCommand", command], { windowsHide: true, timeout: 40_000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) return reject(new Error("Không đọc được hộp lưu tệp: " + String(stderr || error.message).trim().slice(0, 300)));
    resolve(parseSaveDialog(request.op, String(stdout)));
  });
});
export function parseSaveDialog(op: "list" | "save" | "cancel", stdout: string): Awaited<ReturnType<SaveDialogDriver>> {
  const text = stdout.replace(/^\uFEFF/, "").trim();
  if (op === "list") return { dialogs: text.split(/\r?\n/).filter(line => /^\d+\|/.test(line)).map(line => { const [hwnd, name, title, page, app] = line.split("|"); return { hwnd: Number(hwnd), name: unb64(name), title: unb64(title), page: unb64(page), app: unb64(app) }; }) };
  const last = text.split(/\r?\n/).pop() ?? "", [state, asked] = last.split("|");
  if (state === "OK") return { dialogs: [], done: true };
  const why: Record<string, string> = { MISSING: "hộp lưu đã đóng trước khi ghi", TEXT: "ô tên tệp không nhận đường dẫn", DISABLED: "nút Lưu đang bị khóa", STILL: "hộp vẫn mở" + (unb64(asked) ? ", Windows báo: " + unb64(asked).replace(/\s+/g, " ").slice(0, 300) : "") };
  return { dialogs: [], done: false, problem: why[state] ?? "không rõ kết quả: " + last.slice(0, 200) };
}

const same = (a: string, b: string) => a.normalize("NFC").toLowerCase().includes(b.normalize("NFC").toLowerCase().trim());
export async function browserSaveAs(input: { op?: "list" | "save" | "cancel"; name?: string; path?: string; wait_ms?: number }, resolvePath: (file: string) => string, drive: SaveDialogDriver = windowsDriver, seenMs = 6000) {
  const op = input.op ?? (input.path ? "save" : "list");
  const view = (d: SaveDialog) => ({ name: d.name, page: d.page, app: d.app });
  const wanted = String(input.name ?? "").trim();
  if (op !== "list" && !wanted) throw new Error("Cần name: tên tệp đang ghi trong hộp lưu (xem bằng op:'list'), để không đụng vào hộp anh Đức tự mở.");
  let target = "";
  if (op === "save") {
    if (!input.path) throw new Error("Cần path: nơi lưu, có cả tên tệp.");
    target = path.resolve(resolvePath(input.path));
    if (!existsSync(path.dirname(target)) || !statSync(path.dirname(target)).isDirectory()) throw new Error("Chưa có thư mục " + path.dirname(target) + ". Tạo thư mục rồi gọi lại; hộp lưu vẫn đang mở.");
    if (existsSync(target)) throw new Error("Đã có tệp " + target + ", không ghi đè. Chọn tên khác; hộp lưu vẫn đang mở.");
  }
  // Trang cần vài giây mới mở hộp sau cú bấm tải.
  const until = Date.now() + Math.max(0, Math.min(input.wait_ms ?? (op === "list" ? 0 : 8000), 30_000));
  let found: SaveDialog[], fit: SaveDialog[];
  for (;;) {
    found = (await drive({ op: "list" })).dialogs;
    fit = wanted ? found.filter(d => same(d.name, wanted)) : found;
    if (fit.length || Date.now() >= until) break;
    await new Promise(next => setTimeout(next, 700));
  }
  if (op === "list") return { count: fit.length, dialogs: fit.map(view) };
  if (fit.length !== 1) throw new Error((fit.length ? `Có ${fit.length} hộp lưu cùng khớp "${wanted}"` : `Không thấy hộp lưu nào có tên "${wanted}"`) + ". Đang mở: " + (found.map(d => d.name).join("; ") || "không có hộp nào") + ". Chưa bấm gì.");
  const done = await drive(op === "save" ? { op, hwnd: fit[0].hwnd, text: target } : { op, hwnd: fit[0].hwnd });
  if (!done.done) throw new Error("Chưa " + (op === "save" ? "lưu" : "hủy") + " được: " + done.problem + ".");
  if (op === "cancel") return { ok: true, da_huy: fit[0].name };
  // Hộp đóng chưa có nghĩa là đã lưu đúng chỗ: phải thấy tệp, hoặc phần đang tải <tên>.crdownload cạnh nó.
  const size = (file: string) => { try { return statSync(file).size; } catch { return -1; } };
  const partial = () => existsSync(target + ".crdownload") || readdirSync(path.dirname(target)).some(name => name.endsWith(".crdownload") && Date.now() - statSync(path.join(path.dirname(target), name)).mtimeMs < 60_000);
  const seenUntil = Date.now() + seenMs;
  while (size(target) <= 0 && Date.now() < seenUntil) await new Promise(next => setTimeout(next, 250));
  if (size(target) > 0 && !existsSync(target + ".crdownload")) return { ok: true, path: target, state: "xong", size: size(target) };
  if (partial()) return { ok: true, path: target, state: "dang_tai", note: "Trình duyệt đang tải. Tệp xong khi " + path.basename(target) + " hiện ra và không còn tệp .crdownload cạnh nó." };
  throw new Error("Hộp lưu đã đóng nhưng chưa thấy " + target + " hay phần đang tải của nó. Tìm bằng fs_recent trước khi tải lại.");
}
