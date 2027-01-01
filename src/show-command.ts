// 0.48.0: lệnh nào làm hiện ra màn hình một thứ cho người dùng nhìn hay bấm.
//
// Đo trên 11.330 script trong hai tuần: Start-Process một trình duyệt kèm địa chỉ web thì lần nào cũng là mở cho người dùng xem; kèm --no-startup-window,
// about:blank hay -WindowStyle Hidden|Minimized thì là đánh thức trình duyệt để làm ngầm, không được chặn. Gặp lệnh không chắc thì coi như không hiện gì.
import { win32 } from "node:path";
import { foldText } from "./brain-rank.js";

export type Shown = { kind: "page" | "file" | "folder" | "admin" | "window"; what: string };

type Token = { text: string; /** Có phần nằm trong dấu nháy. */ quoted?: boolean };
type Command = Token[];

/** Dấu $ trong nháy đơn chỉ là chữ: giấu đi cho tới khi thay xong các biến. */
const PLAIN_DOLLAR = "\u0001";

/** Tách một đoạn PowerShell thành các lệnh, kể cả lệnh nằm trong ngoặc. Chữ trong chuỗi nhiều dòng (@' … '@) là dữ liệu, không phải lệnh. */
function commandsIn(script: string): Command[] {
  const done: Command[] = [], open: Command[] = [[]];
  let token: Token | null = null, comma = false, i = 0;
  const add = (text: string, quoted = false) => { token = { text: (token?.text ?? "") + text, quoted: quoted || Boolean(token?.quoted) }; comma = false; };
  const end = () => { if (token) for (const command of open) command.push(token); token = null; };
  const close = () => { end(); const last = open.pop()!; if (last.length) done.push(last); };
  const after = (mark: string, from: number, size: number) => { const at = script.indexOf(mark, from); return at < 0 ? script.length : at + size; };
  while (i < script.length) {
    const c = script[i], next = script[i + 1];
    if (c === "`" && next !== undefined) {
      if (next === "\n" || next === "\r") { end(); i += next === "\r" && script[i + 2] === "\n" ? 3 : 2; } else { add(next); i += 2; }
    } else if (c === "@" && /^@['"][ \t]*\r?\n/.test(script.slice(i, i + 40))) { add("", true); i = after(`\n${next}@`, i, 3); }
    else if (c === "'" || c === '"') {
      let text = ""; i++;
      while (i < script.length && !(script[i] === c && script[i + 1] !== c)) {
        if (script[i] === c || c === '"' && script[i] === "`" && i + 1 < script.length) i++;
        text += c === "'" && script[i] === "$" ? PLAIN_DOLLAR : script[i]; i++;
      }
      add(text, true); i++;
    } else if (c === "$" && next === "{") { const to = after("}", i, 1); add("$" + script.slice(i + 2, to - 1)); i = to; }
    else if (c === "<" && next === "#") i = after("#>", i, 2);
    else if (c === "#" && !token) i = after("\n", i, 0);
    else if (c === "\n" && comma) i++;
    else if (c === "\n" || c === ";" || c === "|" || c === "&" && next === "&") { close(); open.push([]); i += c === "|" && next === "|" || c === "&" ? 2 : 1; }
    else if (c === "(" || c === "{") { end(); open.push([]); comma = false; i++; }
    else if (c === ")" || c === "}") { close(); if (!open.length) open.push([]); i++; }
    else if (/[\s,]/.test(c)) { end(); if (c === ",") comma = true; i++; }
    else { add(c); i++; }
  }
  while (open.length) close();
  return done;
}

const BROWSER = /^(?:chrome|msedge|firefox|brave|vivaldi|opera|iexplore|coccoc|browser|chromium)$/;
const VIEWER = /^(?:winword|excel|powerpnt|acrord32|acrobat|foxit.*|sumatrapdf|notepad|notepad\+\+|wordpad|write|mspaint|vlc|wmplayer|mpc-hc.*|potplayer.*)$/;
const DOCUMENT = /\.(?:docx?|docm|dotx?|rtf|odt|xlsx?|xlsm|xlsb|csv|ods|pptx?|ppsx?|pdf|txt|md|log|html?|mht|svg|png|jpe?g|webp|gif|bmp|tiff?|heic|mp4|mov|mkv|avi|webm|mp3|wav|m4a|aac|flac|epub|zip|rar|7z)$/i;
const WEB = /^https?:\/\//i;
const LINK = /^(?:ms-[a-z-]+|microsoft[\w.-]*|shell|zalo|mailto|tel|file|whatsapp|tg|msteams):/i;
/** Đường dẫn không có đuôi tệp. */
const FOLDER = /^(?:[a-z]:[\\/]|\\\\)(?!.*\.[a-z0-9]{1,5}$)/i;
const NAMED_PAGE = /^\$\w*(?:url|uri|link|trang|web)\w*$/i;
/** Nhờ explorer chạy một chương trình (để nó không mang quyền của tiến trình gọi) là chạy chương trình, không phải mở cho xem. */
const PROGRAM = /\.(?:exe|com|lnk|bat|cmd|vbs|ps1|msi|appref-ms)$|^\$\w*(?:exe|app|prog|launch)\w*$/i;
/** Cờ của trình duyệt chạy ngầm hay do máy điều khiển. */
const BEHIND = /--headless|--no-startup-window|--remote-debugging|--print-to-pdf|--screenshot|--dump-dom|^about:blank$/i;
/** Tham số của Start-Process có giá trị đi sau. */
const TAKES = /^-(?:work\w*|wd|redirect\w*|rs[eio]|cred\w*|env\w*|errorac\w*|ea|outvar\w*|ov|pv)$/i;

const shortly = (text: string) => text.length > 120 ? text.slice(0, 120) + "…" : text;
const bare = (text: string) => text.trim().replace(/^["']+|["']+$/g, "");
const program = (path: string) => win32.basename(bare(path)).replace(/\.(?:exe|lnk)$/i, "").toLowerCase();
/** '--profile-directory="A" https://…' là một chuỗi, trình duyệt nhận hai tham số. --app=https://… cũng là một trang. */
const values = (args: string[]) => args.flatMap(arg => arg.match(/"[^"]*"|\S+/g) ?? []).map(arg => bare(bare(arg).replace(/^--(?:app|url)=/i, "")));

function opened(target: string): Shown {
  if (WEB.test(target) || NAMED_PAGE.test(target)) return { kind: "page", what: `mở trang ${shortly(target)}` };
  if (FOLDER.test(target)) return { kind: "folder", what: `mở thư mục ${shortly(target)}` };
  return LINK.test(target) && !/^file:/i.test(target) ? { kind: "window", what: `mở ${shortly(target)}` } : { kind: "file", what: `mở tệp ${shortly(target)}`.trim() };
}
const item = (target: string) => PROGRAM.test(target) ? null : opened(target);

/** Chạy một chương trình với các tham số ấy thì người dùng thấy gì. */
function launched(file: string, args: string[]): Shown | null {
  const name = program(file), rest = values(args);
  if (rest.some(arg => BEHIND.test(arg))) return null;
  if (WEB.test(file) || NAMED_PAGE.test(file)) return opened(file);
  const page = rest.find(arg => WEB.test(arg) || NAMED_PAGE.test(arg));
  // Start-Process (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe') 'https://…'
  if (BROWSER.test(name) || page && rest.some(arg => BROWSER.test(program(arg)) && /\.exe$/i.test(arg))) {
    const local = args.map(bare).find(arg => /^file:|^[a-z]:[\\/]/i.test(arg) && DOCUMENT.test(arg));
    return page || local ? opened(page ?? local!) : null;
  }
  if (/^py(?:thon[\d.]*|w)?$/.test(name) && rest.includes("webbrowser")) return opened(page ?? "");
  if (name === "explorer") {
    const all = args.map(bare).filter(arg => arg && !/^\/(?:e|root|n)$/i.test(arg)), target = all.filter(arg => !/^\/select$/i.test(arg)).join(" ").replace(/^\/select\s*,?\s*/i, "");
    return !target ? null : all.some(arg => /^\/select/i.test(arg)) ? { kind: "folder", what: `mở thư mục chứa ${shortly(target)}` } : item(target);
  }
  if (VIEWER.test(name)) { const path = args.map(bare).find(arg => DOCUMENT.test(arg)); return path ? opened(path) : null; }
  return DOCUMENT.test(file) || LINK.test(file) || FOLDER.test(file) ? opened(file) : null;
}

/** Start-Process, kể cả khi viết tắt tham số. */
function started(args: string[]): Shown | null {
  let file = "", admin = false;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (/^-(?:file\w*|path|fp)$/i.test(arg)) file = args[++i] ?? "";
    else if (/^-w(?:i\w*)$/i.test(arg)) { if (/^(?:hidden|minimized)$/i.test(args[++i] ?? "")) return null; }
    else if (/^-(?:nonew\w*|nnw)$/i.test(arg)) return null;
    else if (/^-verb$/i.test(arg)) { const verb = args[++i] ?? ""; if (/^runas$/i.test(verb)) admin = true; else if (/^print/i.test(verb)) return null; }
    else if (/^-(?:a|arg\w*|wait|passthru|loaduserprofile|lup|usenew\w*)$/i.test(arg) || arg === "@") continue;
    else if (TAKES.test(arg)) i++;
    else if (!file && !rest.length && !arg.startsWith("-")) file = arg;
    else rest.push(arg);
  }
  if (admin) return { kind: "admin", what: `hỏi quyền quản trị để chạy ${shortly(file)}` };
  return file ? launched(file, rest) : null;
}

function shownBy(command: Command, depth: number): Shown | null {
  let words = command, called = false;
  // $p = Start-Process …; & 'C:\…\chrome.exe' …; return Start-Process …
  for (let more = true; more;) {
    const first = words[0]?.text ?? "";
    more = true;
    if (/^\$[\w:]+$/.test(first) && /^[+]?=$/.test(words[1]?.text ?? "")) words = words.slice(2);
    else if (/^\$[\w:]+=./.test(first) && !words[0].quoted) words = [{ text: first.slice(first.indexOf("=") + 1) }, ...words.slice(1)];
    else if (/^(?:&|\.|return|else|try|do|=|\[void\]|if|elseif|foreach|while|@)$/i.test(first) && !words[0].quoted) { called = first === "&" || first === "."; words = words.slice(1); }
    else more = false;
  }
  // Một chuỗi đứng đầu chỉ là giá trị, trừ khi có dấu & gọi nó.
  if (!words.length || words[0].quoted && !called) return null;
  const first = words[0].text, args = words.slice(1).map(({ text }) => text), name = program(first);
  if (/^(?:start-process|saps|start)$/.test(name)) return started(args);
  if (/^(?:invoke-item|ii)$/.test(name)) { const target = args.find(arg => !/^-\w+$/.test(arg)); return target ? item(target) : null; }
  if (/process\]::start$/.test(name)) return launched(args[0] ?? "", args.slice(1));
  if (/messagebox\]::show$/.test(name)) return { kind: "window", what: "hiện hộp thông báo" };
  if (name === "rundll32") return args.some(arg => /url\.dll/i.test(arg)) ? opened(args.find(arg => WEB.test(arg) || DOCUMENT.test(arg)) ?? "") : null;
  if (name === "cmd") {
    const rest = args.flatMap(arg => /^start\s/i.test(arg) ? arg.match(/"[^"]*"|\S+/g) ?? [] : [arg]), at = rest.findIndex(arg => /^start$/i.test(arg));
    if (at < 0 || rest.some(arg => /^\/(?:min|b)$/i.test(arg))) return null;
    const [file = "", ...more] = rest.slice(at + 1).map(bare).filter(arg => arg && !/^\/\w+$/.test(arg));
    return launched(file, more);
  }
  if (/^(?:powershell|pwsh)$/.test(name) && depth < 2) { const at = args.findIndex(arg => /^-c(?:ommand)?$/i.test(arg)); return at >= 0 ? showsOnScreen(args.slice(at + 1).join(" "), depth + 1) : null; }
  if (BROWSER.test(name) || name === "explorer" || VIEWER.test(name) || /^py(?:thon[\d.]*|w)?$/.test(name)) return launched(first, args);
  return called && DOCUMENT.test(first) && /[\\/]/.test(first) ? opened(first) : null;
}

/** SetWindowPos tới HWND_TOPMOST: cách đặt một cửa sổ lên trên mà không lấy bàn phím. */
const RAISES = /::SetWindowPos\(\s*\$\w+\s*,\s*\[IntPtr\]\s*\(?\s*-1\b/i;

/** Điều đầu tiên lệnh PowerShell này làm hiện ra cho người dùng, hoặc null. */
export function showsOnScreen(script: string, depth = 0): Shown | null {
  if (RAISES.test(script)) return { kind: "window", what: "đưa cửa sổ ra trước" };
  if (!/\bstart\b|\bsaps\b|::start|invoke-item|\bii\b|explorer|rundll32|messagebox|chrome|msedge|firefox|browser|coccoc|brave|winword|excel|powerpnt|acro|foxit|sumatra|notepad|paint|vlc|webbrowser|&/i.test(script)) return null;
  const vars = new Map<string, string>();
  const filled = ({ text, quoted }: Token): Token => ({ quoted, text: text.replace(/\$(\w+)/g, (all, name: string) => vars.get(name.toLowerCase()) ?? all).replaceAll(PLAIN_DOLLAR, "$") });
  for (const command of commandsIn(script)) {
    const set = /^\$(\w+)(=[\s\S]+)?$/.exec(command[0]?.text ?? "");
    // $url = 'https://…' rồi Start-Process $url.
    if (set && (command.length === 3 && command[1].text === "=" && command[2].quoted || command.length === 1 && set[2] && command[0].quoted)) {
      vars.set(set[1].toLowerCase(), command.length === 3 ? filled(command[2]).text : filled({ text: set[2].slice(1) }).text);
      continue;
    }
    const shown = shownBy(command.map((token, i) => i || !set ? filled(token) : token), depth);
    if (shown) return shown;
  }
  return null;
}

/** Cùng câu hỏi cho mã Python. */
export function pythonShows(code: string): Shown | null {
  const text = code.replace(/(^|\s)#[^\n]*/g, "$1"), start = /\bos\.startfile\s*\(([^\n]*)/.exec(text);
  if (start && !/["'](?:print|edit)["']/i.test(start[1])) return { kind: "file", what: "mở tệp bằng os.startfile" };
  if (/\bwebbrowser\s*\.\s*(?:open|open_new|open_new_tab|get)\s*\(/.test(text)) return { kind: "page", what: "mở trang bằng webbrowser" };
  const explorer = /\b(?:run|Popen|call|check_call|check_output|system)\s*\(\s*\[?\s*[rf]?["'](?:[^"'\n]*[\\/])?explorer(?:\.exe)?\b([^\n]*)/i.exec(text);
  if (explorer && !/\.(?:exe|lnk|bat|cmd|vbs|msi)\b/i.test(explorer[1])) return { kind: "folder", what: "mở thư mục bằng explorer" };
  const page = /\b(?:Start-Process|cmd[^\n]{0,20}\bstart)\b[^\n]{0,200}?(https?:\/\/[^\s"'`)]+)/i.exec(text);
  return page && !/hidden|minimized|--headless|--no-startup-window/i.test(page[0]) ? opened(page[1]) : null;
}

/** Dòng ghi chú AI viết khi người dùng bảo hiện ngay ở máy này, hoặc thứ ấy chỉ có ở máy này. */
export const keepsHere = (script: string) => /\bhien o may nay\s*:\s*\S/.test(foldText(script));
