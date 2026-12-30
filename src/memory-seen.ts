// 0.44.0: việc không ai ghi nhật ký thì kết quả ra sao.
//
// memory-jobs.ts giữ lời nhờ, giờ làm và tệp nhắc tới, nên hỏi "xong chưa, ra gì" thì chịu: đo 42 câu như thế trên việc thật chỉ đúng 36%.
// Kết quả thật ra vẫn đi qua Harness mà không ai giữ. Ở đây giữ ba thứ và không trộn vào nhau, vì độ chắc của chúng khác nhau:
//   - điều Harness thấy: lệnh đã báo thành công (run-witness.ts), và tệp ổ đĩa ghi nhận là vừa lưu trong lúc việc chạy;
//   - điều vài lượt cuối trả về, bỏ những chữ AI viết sẵn trong script (ok:true, "Đã xong");
//   - lời AI tự báo, chưa ai kiểm.
// Không bao giờ tự suy ra là việc đã xong. Lượt nào đọc tin nhắn, hộp thư, bình luận thì không giữ chữ nào của nó.
import { foldText } from "./brain-rank.js";
import type { CodeRunResult } from "./code-run.js";
import { consoleText, renderValue } from "./code-run-format.js";
import { hideSecrets } from "./memory-text.js";
import { fileName, isPassing, isScratch, winPath, type Witness } from "./run-witness.js";

/** [đường dẫn, lúc lưu, 1 nếu script và kết quả chỉ nhắc tới thư mục chứa nó]. */
type Kept = [string, number, 1?][];
export type Seen = {
  /** Việc công cụ đã làm xong: [chữ, lúc, mấy lần]. */
  did: [string, number, number][];
  /** Tệp được lưu trong lúc một lượt chạy, mà script hay kết quả của lượt ấy có nhắc tới. */
  saved: Kept;
  /** Vài lượt cuối trả về gì: [lúc, chữ, 1 nếu lượt ấy hỏng]. */
  out: [number, string, 1?][];
  /** Lời AI tự báo: [lúc, chữ]. */
  said: [number, string][];
  /** Tài liệu lưu ở chỗ để tạm: chỉ kể khi việc không để lại gì khác. */
  temp?: Kept;
  /** Tài liệu được cất bản cũ sang một chỗ riêng: việc ấy sắp sửa hay thay chính chúng. */
  old?: Kept;
  /** Tệp mang tên giống tên việc, lưu trong lúc làm hay ngay sau đó: có lẽ là kết quả. */
  like?: [string, number][];
  /** Có lượt đọc tin nhắn riêng nên không giữ chữ. */
  quiet?: 1;
};
export const nothingSeen = (): Seen => ({ did: [], saved: [], out: [], said: [] });
/** Việc đã có mục nhật ký thì nhật ký kể thay. Chỉ giữ tên những tệp nó làm ra, để tệp ấy không bị đoán là của việc khác. */
export const claimed = (s: Seen): Seen => ({ ...nothingSeen(), did: s.did.filter(([effect]) => /[A-Za-z]:\\/.test(effect)), saved: s.saved, ...(s.old ? { old: s.old } : {}) });
/** Việc có để lại thứ gì không, hay chỉ đọc và tra cứu. */
export const leftSomething = (s: Seen | undefined): boolean => !!s && (s.did.length > 0 || s.saved.length > 0 || s.said.length > 0 || !!s.old?.length || !!s.like?.length);

const MAX_DID = 14, MAX_SAVED = 24, MAX_TEMP = 3, MAX_OLD = 12, MAX_OUT = 3, MAX_SAID = 2, OUT_CHARS = 460, SAID_CHARS = 500, LINE_CHARS = 150;
const clip = (value: string, most: number) => value.length <= most ? value : `${value.slice(0, Math.max(value.lastIndexOf(" ", most), most * 0.7)).trim()} …`;

// ---- Điều một lượt chạy trả về ----

/** Tin nhắn, hộp thư, bình luận, khách hàng: chữ trong đó là chuyện riêng của người khác. */
const PRIVATE = /zalo|messenger|telegram|whatsapp|viber|skype|\binbox\b|hop_?\s?thu\b|tin_?\s?nhan|outlook|gmail|mail\.google|\/messages\b|binh_?\s?luan|nhom_facebook|thong_bao_fb|tim_khach|khach_?\s?hang/;
export const readsPrivate = (code: string) => PRIVATE.test(foldText(code));

const mask = (value: string) => hideSecrets(value).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
  // Điện thoại viết liền hay cách quãng, và dãy 9 đến 14 chữ số (căn cước, tài khoản). Số tiền chẵn nghìn và ID bài đăng (15 số trở lên) thì giữ.
  .replace(/(?<![\d.,/\\_-])(?:(?:\+?84[ .-]?|0)\d{2}[ .-]?\d{3}[ .-]?\d{4}|(?:\+?84[ .-]?|0)\d{2,3}[ .-]?\d{3}[ .-]?\d{3}|0\d{2}[ .-]?\d{4}[ .-]?\d{4}|0\d(?:[ .-]\d{2}){4})(?!\d|[.,/\\_-]\d)/g, "[số riêng]")
  .replace(/(?<![\d.,/\\_-])(?!\d*000(?!\d))\d{9,14}(?![\d/\\_-])/g, "[số riêng]");
const NOISE = /^(?:\[(?:exit|image|tip)\b.*|(?:elapsed_?ms|ms|giay|exit_?code|code_?sha256|risk|call_?count|selector_id|tab_?id|browser(?:_id)?|size|sha256|hash)\s*:.*|…?\[?cut [\d,]+ .*|(?:ok|done|success)\s*:\s*true|true|false|ok|done|xong|null|undefined|none|[\p{P}\p{S}\d\s]+)$/iu;
/** Dòng chỉ có mã băm, số thứ tự, ngày giờ: không ai đọc ra điều gì. */
const DAYS = /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december|am|pm)$/i;
const PROGRAM = /^"?[a-z]:\\(?:users\\[^\\]+\\appdata|program files[^\\]*|programdata|windows)\\[^|]*$/i;
/** Dòng mã nguồn và "sha256: 0a1b2c…" là thứ việc ấy đọc qua, không phải kết quả của nó. */
const SOURCE = /(?:^|[\s:(])(?:const|let|var)\s+[\w$[{][^=]*=|\)\s*=>|=>\s*\{|\bfunction\b.*[({]|\bawait\s+\w|^\s*(?:import|export|def|class)\s+\S.*[{(:;'"]|[\w)\]"']\s*[!=]==\s*[\w("'`-]|&&|\|\||(?<![\w-])\w+\s*=\s*[A-Za-z_][\w.]*\(|^["']?[\w .-]{0,40}["']?\s*[:=]\s*["']?(?:sha\d+[:-])?[0-9a-fA-F]{24,}["']?,?$/;
const speaks = (line: string) => !PROGRAM.test(line) && !SOURCE.test(line) && (line.match(/[\p{L}\p{N}]+/gu) ?? []).some(word => /\p{L}{2}/u.test(word) && !/^(?=.*\d)[0-9a-f]{6,}$/i.test(word) && !DAYS.test(word));
/** Dòng JSON in liền: bỏ ngoặc và dấu nháy cho đỡ tốn chữ. */
const bare = (line: string) => /[{[]\s*"/.test(line) && /"\s*:/.test(line) ? line.replace(/\\\\/g, "\\").replace(/[{}[\]"]/g, "").replace(/,(?=\S)/g, ", ") : line;
/** Chữ có dấu bị in thành mã: "Hợp" in ra là "H\\u1ee3p", "nguyên" là "nguy\\xean". */
const unescaped = (line: string) => line.replace(/[a-z]:\\(?!\\)/i.test(line) ? /\\u([0-9a-f]{4})/gi : /\\u([0-9a-f]{4})|\\x([c-f][0-9a-f])/gi, (_, u, x) => String.fromCharCode(parseInt(u ?? x, 16)));
const quoted = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Chữ AI viết sẵn trong script không phải điều máy thấy: `return "ok"`, `{da_dang: true}`, `print("Đã xong hết")`. Đường dẫn thì giữ, nó nói thứ ấy
 * nằm đâu. `ok ? "đã hẹn" : "chưa thấy"` cũng giữ: chữ thì viết sẵn, nhưng chọn chữ nào là do máy thấy.
 */
function givenBefore(line: string, code: string): boolean {
  const pair = /^([\p{L}\p{N}_.$-]{1,60}): (.+)$/su.exec(line), said = (pair ? pair[2] : line).trim().replace(/^"([\s\S]*)"$/, "$1");
  if (said.length > 160 || /[\\/]/.test(said) || !code.includes(said)) return false;
  return pair ? new RegExp(`(?<![\\p{L}\\p{N}_])["']?${quoted(pair[1])}["']?\\s*[:=]\\s*["'\`]?${quoted(said)}(?![\\p{L}\\p{N}_.])`, "u").test(code)
    : new RegExp(`(?<![\\p{L}\\p{N}_-])(?:return|print|echo|log|Write-(?:Output|Host))(?![\\p{L}\\p{N}_-])\\s*\\(?\\s*["'\`]?${quoted(said)}["'\`]?\\s*\\)?\\s*(?:[;}#]|$)`, "mu").test(code);
}

const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return undefined; } };

/** Vài dòng nói lên một lượt vừa ra sao. Rỗng khi lượt ấy không trả về điều gì đáng giữ. Kết quả dài mấy cũng chỉ xem phần đầu và phần cuối. */
export function gist(run: Pick<CodeRunResult, "ok" | "value" | "error" | "logs">, code: string, most = OUT_CHARS): string {
  if (!run.ok) return mask(clip((run.error ?? "").slice(0, 2_000).split("\n")[0].replace(/^(?:Error: )+/, "").trim(), 220));
  const v = run.value as Record<string, unknown> | null | undefined, screen = !!v && typeof v === "object" && typeof v.stdout === "string", printed = screen || typeof v === "string";
  const raw = screen ? `${v.stdout}\n${v.code ? v.stderr ?? "" : ""}` : typeof v === "string" ? v : v === undefined ? "" : renderValue(v, 6_000).text;
  const data = printed && raw.length < 200_000 && /^\s*[[{]/.test(raw) ? parsed(raw) : undefined, script = code.normalize("NFC");
  const ends = raw.length > 24_000 ? `${raw.slice(0, 4_000)}\n${raw.slice(-20_000)}` : raw;
  const shown = data !== undefined ? renderValue(data, 6_000).text : printed ? consoleText(ends.replace(/[^\n]{600,}/g, line => line.slice(0, 600))) : raw;
  const lines = [shown, ...(run.logs ?? []).slice(-20).map(line => String(line).slice(-4_000))].join("\n").split("\n").map(line => bare(unescaped(line)).normalize("NFC").replace(/\s+/g, " ").trim()).filter(line => line && !NOISE.test(line) && speaks(line));
  const kept = new Set<string>();
  let used = 0;
  const take = (from: string[], room: number, count = Infinity) => {
    const out: string[] = [];
    for (const line of from.slice(0, 80)) {
      if (out.length >= count || used > room * 0.8) break;
      const words = mask(clip(line, LINE_CHARS));
      if (kept.has(words) || givenBefore(line, script)) continue;
      if (used + words.length > room) { if (printed) break; continue; }
      used += words.length + 3; kept.add(words); out.push(words);
    }
    return out;
  };
  // Lệnh in ra màn hình thì câu chốt nằm ở cuối; đối tượng trả về thì trường đầu nói trước.
  if (!printed || data !== undefined) return take(lines, most).join(" | ").replace(/: \| /g, ": ");
  const first = lines.length > 6 ? take(lines.slice(0, 4), most * 0.3, 2) : [], last = take(lines.slice(first.length ? 2 : 0).reverse(), most).reverse();
  return [...first, ...(first.length && last.length && first.length + last.length < lines.length ? ["…"] : []), ...last].join(" | ");
}

/** Dòng chú thích `// KQ: ...` hay `# KQ: ...` trong script: câu AI tự báo, không tốn thêm lượt nào. "// Kết quả: danh sách tên" thì chỉ là chú thích mã. */
const REPORT = /^[ \t]*(?:\/\/|#)[ \t]*kq[ \t]*:[ \t]*(\S.*)$/gimu;
export const reportsIn = (code: string): string[] => [...code.normalize("NFC").matchAll(REPORT)].map(m => m[1].trim());

export type SeenRun = { code: string; run?: Pick<CodeRunResult, "ok" | "value" | "error" | "logs"> & { calls?: { name: string }[] }; witness?: Witness };
const wordSet = (value: string) => new Set(foldText(value).split(/[^a-z0-9]+/).filter(Boolean));
const near = (a: string, b: string) => { const x = wordSet(a), y = wordSet(b); let same = 0; for (const w of x) if (y.has(w)) same++; return same / (x.size + y.size - same || 1); };
const sameFile = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** "xóa D:\\A\\x.pdf" rồi xuất lại đúng tệp ấy thì tệp vẫn còn đó: đừng kể là đã xóa. Ngược lại, tệp đã xóa hay chuyển đi thì thôi kể là đã lưu ở chỗ cũ. */
function settleFile(seen: Seen, effect: string): void {
  const [, verb, rest] = /^(xóa|ghi thêm|ghi|xuất|sửa|tải về|chuyển) (.+)$/su.exec(effect) ?? [];
  if (!verb) return;
  const moved = verb === "chuyển" ? /^(.+) tới ([A-Za-z]:\\.+)$/su.exec(rest) : null, path = moved ? moved[2] : rest;
  if (verb !== "xóa") seen.did = seen.did.filter(([known]) => !sameFile(known, `xóa ${path}`));
  if (verb === "xóa" || moved) seen.saved = seen.saved.filter(([p]) => moved ? !sameFile(fileName(p), moved[1]) || sameFile(p, path) : !sameFile(p, path));
}
/** Cộng một lượt vừa xong vào điều đã thấy của cả việc. */
export function addSeen(seen: Seen, { code, run, witness }: SeenRun, at: number): Seen {
  for (const [effect, n] of witness?.did ?? []) {
    settleFile(seen, effect);
    const words = clip(mask(effect), 260), had = seen.did.findIndex(([known]) => known === words), times = had < 0 ? 0 : seen.did.splice(had, 1)[0][2];
    seen.did.push([words, at, times + n]);
  }
  seen.did = seen.did.slice(-MAX_DID);
  for (const words of [...(witness?.said ?? []), ...reportsIn(code)]) seen.said.push([at, mask(clip(words.replace(/\s+/g, " ").trim(), SAID_CHARS))]);
  seen.said = seen.said.slice(-MAX_SAID);
  if (!run) return seen;
  // Lượt chỉ chờ việc nền: kết quả ấy chính việc nền đã ghi.
  if (run.calls?.length && run.calls.every(c => c.name === "code_job_wait" || c.name === "code_job")) return seen;
  // Lỗi đã qua thì thôi, dù lượt sau không trả về chữ nào.
  seen.out = seen.out.filter(([, , bad]) => !bad);
  // Đã đọc tin nhắn một lần thì lượt sau thường nhìn tiếp cùng cửa sổ ấy qua mã số của nó, hay hỏi lại câu trả lời vừa rồi.
  if (readsPrivate(code) || seen.quiet && (/(?<![\w.])last\s*\(/.test(code) || run.calls?.some(c => /^(?:desktop_|coc_coc_|browser_|isolated_)/.test(c.name)))) { seen.quiet = 1; return seen; }
  const words = gist(run, code), last = seen.out[seen.out.length - 1];
  if (!words) return seen;
  // Hỏi thăm một thứ nhiều lần ("còn 3 bài chờ in", "còn 0") thì chỉ lần cuối là kết quả.
  if (run.ok && last && near(last[1], words) >= 0.6) seen.out.pop();
  seen.out.push(run.ok ? [at, words] : [at, words, 1]);
  seen.out = seen.out.slice(-MAX_OUT);
  return seen;
}

// ---- Tệp ổ đĩa ghi nhận ----

export type SavedFile = { path: string; t: number; /** Lượt ấy chỉ nhắc tới thư mục chứa nó. */ loose?: 1 };
const KEEP = /\.(?:docx?|xls[xmb]?|pptx?|pdf|csv|mp4|mov|mkv|webm|mp3|wav|zip|rar|7z|exe|msi|apk|html?|md|txt|dwg|dxf|skp|stl|step|png|jpe?g|webp|gif|svg|psd|ai|epub|srt|py|m?[jt]s|ps1|json)$/i;
/** Tài liệu và phim trước, rồi ảnh, rồi mã nguồn và tệp phụ. */
const rank = (path: string) => /\.(?:docx?|xls[xmb]?|pptx?|pdf|csv|mp4|mov|zip|rar|7z|exe|msi|apk|dwg|dxf|skp|epub)$/i.test(path) ? 0 : /\.(?:html?|md|png|jpe?g|webp|svg|psd|mp3)$/i.test(path) ? 1 : 2;
/** Kho của máy đặt tên tệp bằng mã băm ("0a1b2c3d4e5f6071.pdf"): không ai đi tìm lại theo tên ấy. */
const HASHED = /\\(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{12,}(?:\.[^\\]*)?$/i;
/** "C:\Users\X" và "C:\Users\X\Videos" mở đầu cho cả nghìn đường dẫn chẳng dính gì tới nhau: tệp nằm sâu trong đó thì phải được nhắc rõ hơn. */
const WIDE = /^[a-z]:\\users\\[^\\]+(\\[^\\]+)?$/;
const LINK_CHARS = 60_000;
const linkable = (value: unknown): string => typeof value === "string" ? value.slice(-LINK_CHARS)
  : value && typeof value === "object" && typeof (value as { stdout?: unknown }).stdout === "string" ? (value as { stdout: string }).stdout.slice(-LINK_CHARS)
  : value === undefined ? "" : renderValue(Array.isArray(value) && value.length > 400 ? [...value.slice(0, 200), ...value.slice(-200)] : value, LINK_CHARS).text;
/** Chữ của script và kết quả, viết về một dạng để tìm đường dẫn trong đó. */
export const linkText = (code: string, value: unknown) => `${code}\n${linkable(value)}`
  .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).normalize("NFC").replace(/[\\/]+/g, "\\").toLowerCase();
/** Chữ này đứng trọn trong script, không phải khúc đầu của một tên dài hơn. */
function mentions(link: string, name: string): boolean {
  for (let at = link.indexOf(name); at >= 0; at = link.indexOf(name, at + 1)) if (!/[\p{L}\p{N}_]/u.test(link[at + name.length] ?? "") && !/[\p{L}\p{N}_]/u.test(link[at - 1] ?? "")) return true;
  return false;
}
/**
 * Trong những tệp vừa lưu, tệp nào là của lượt này: script hay kết quả của nó nhắc tới tên tệp, hay tới thư mục chứa nó. Tệp để tạm và bản cất đi thì
 * chỉ lấy tài liệu. `byName`: tệp lưu lúc không lượt nào chạy thì phải gọi đúng tên mới tính, và mã nguồn thì thôi: đó là script AI chép vào để chạy.
 */
export function savedBy(files: SavedFile[], link: string, byName = false): SavedFile[] {
  const known = new Map<string, boolean>(), named = (dir: string) => { let yes = known.get(dir); if (yes === undefined) known.set(dir, yes = mentions(link, dir)); return yes; };
  return files.flatMap(({ path, t }): SavedFile[] => {
    const p = winPath(path).normalize("NFC").toLowerCase(), parts = p.split("\\"), own = parts.length - 1;
    if (!KEEP.test(p) || HASHED.test(p) || rank(p) > (isPassing(p) ? 0 : byName ? 1 : 2)) return [];
    if (mentions(link, parts[own])) return [{ path, t }];
    for (let n = byName ? 0 : own; n >= 3; n--) {
      const dir = parts.slice(0, n).join("\\"), wide = WIDE.exec(dir);
      if (!(wide && (n < own || !wide[1])) && named(dir)) return [{ path, t, loose: 1 }];
    }
    return [];
  });
}
export function addSaved(seen: Seen, files: SavedFile[]): Seen {
  const join = (had: Kept | undefined, more: SavedFile[], most: number): Kept => {
    const all = new Map((had ?? []).map(x => [x[0], x]));
    for (const { path, t, loose } of more) { const old = all.get(path), at = Math.max(t, old?.[1] ?? 0); all.set(path, loose && (!old || old[2]) ? [path, at, 1] : [path, at]); }
    return [...all.values()].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).slice(0, most);
  };
  const kept: SavedFile[] = [], temp: SavedFile[] = [], old: SavedFile[] = [];
  for (const file of files) (!isPassing(file.path) ? kept : isScratch(file.path) ? temp : old).push(file);
  // Chỉ mục chỉ còn những tệp đang có trên đĩa: tệp vừa xóa mà lại thấy ở đây là đã được làm lại.
  for (const { path } of kept) seen.did = seen.did.filter(([effect]) => !sameFile(effect, `xóa ${path}`));
  seen.saved = join(seen.saved, kept, MAX_SAVED);
  if (temp.length) seen.temp = join(seen.temp, temp, MAX_TEMP);
  if (old.length) seen.old = join(seen.old, old, MAX_OLD);
  return seen;
}
const LOOKS = /^(?:xem|đọc|kiểm|tìm|tra|trả|mở|in|soi|nghe|đo|đếm|hỏi)(?!\p{L})/iu, LOOKS_PLAIN = /^(?:xem|doc|kiem|tim|tra|mo|in|soi|nghe|do|dem|hoi)(?![a-z])/;
/** Bao lâu sau khi việc xong thì một tệp mang tên giống nó vẫn có thể là của nó. Việc chỉ xem, tìm, in thì tệp lưu lâu sau là của việc khác. */
export const handedMs = (task: string): number => { const name = task.normalize("NFC").trim(); return LOOKS.test(name) || foldText(name) === name.toLowerCase() && LOOKS_PLAIN.test(name.toLowerCase()) ? 600_000 : 3_600_000; };
const nameWords = (value: string) => [...wordSet(value)].filter(w => w.length > 1 || /\d/.test(w));
/** Tệp mang gần đủ chữ trong tên việc. */
const namesake = (task: string) => {
  const want = nameWords(task);
  return (path: string) => { const have = new Set(nameWords(fileName(path).replace(/\.[^.]+$/, ""))), same = want.filter(w => have.has(w)).length; return same >= 3 && same / want.length >= 0.5; };
};
/** Trang quy trình nói về cách làm việc ấy (có trang do máy tự viết theo tên việc), không phải thứ việc ấy làm ra. */
const GUIDE = /\\quy_trinh[^\\]*\\/i;
/** Tệp mang tên việc thì thường là bản AI giao trong khung chat rồi người dùng tải về, chỗ mà Harness không thấy. */
export function namedLike(task: string, files: SavedFile[]): SavedFile[] {
  const same = namesake(task);
  return files.filter(({ path }) => KEEP.test(path) && !HASHED.test(path) && !GUIDE.test(path) && !isPassing(path) && rank(path) < 2 && same(path)).sort((a, b) => b.t - a.t).slice(0, 3);
}
/** Hai việc chạy cùng lúc trong một thư mục: tệp mà việc kia gọi đúng tên, việc này chỉ nhắc tới thư mục, thì là của việc kia, trừ khi nó mang tên việc này. */
export function notTheirs(task: string, seen: Seen, others: Seen[]): Seen {
  const same = namesake(task), close = (a: number, b: number) => Math.abs(a - b) < 600_000;
  const mine = (list: Kept) => list.filter(([path, t, loose]) => !loose || same(path) || !others.some(o => [...o.saved, ...(o.old ?? [])].some(([p, at, weak]) => p === path && !weak && close(at, t)) || o.did.some(([effect, at]) => effect.includes(path) && close(at, t))));
  return { ...seen, saved: mine(seen.saved), ...(seen.old ? { old: mine(seen.old) } : {}) };
}

// ---- Kể lại ----

/** Nhiều tệp cùng thư mục thì thư mục chỉ viết một lần; các thư mục cùng nằm trong một chỗ thì chỗ ấy cũng vậy. */
export function byFolder(paths: string[]): string {
  const folders = new Map<string, string[]>();
  for (const path of paths) { const dir = path.slice(0, path.lastIndexOf("\\") + 1); folders.set(dir, [...(folders.get(dir) ?? []), fileName(path)]); }
  const dirs = [...folders.keys()], parts = dirs.map(dir => dir.split("\\").slice(0, -1));
  let same = 0;
  while (dirs.length > 1 && parts.every(p => p.length > same && p[same] === parts[0][same])) same++;
  const root = same >= 3 ? `${parts[0].slice(0, same).join("\\")}\\` : "";
  return (root ? `trong ${root}: ` : "") + [...folders].map(([dir, names]) => `${dir.slice(root.length)}${names.length === 1 ? names[0] : `${dir.length > root.length ? " " : ""}(${names.join(", ")})`}`).join("; ");
}
const ON_FILE = /^([\p{L} ]{2,12}) ([A-Za-z]:\\(?:[^\\]+\\)*)([^\\]+)$/u;
/** "ghi D:\A\x.docx", "ghi D:\A\y.docx": cùng làm một điều ở cùng một chỗ thì gộp. */
function didText(did: Seen["did"], clock: (t: number) => string): string[] {
  const groups = new Map<string, { names: string[]; at: number; n: number }>();
  for (const [effect, at, n] of did) {
    const on = ON_FILE.exec(effect), key = on ? `${on[1]} ${on[2]}` : effect, had = groups.get(key);
    groups.delete(key);
    groups.set(key, { names: [...(had?.names ?? []), ...(on ? [on[3]] : [])], at, n: n + (had?.n ?? 0) });
  }
  return [...groups].map(([key, { names, at, n }]) => names.length > 1 ? `${key} (${names.join(", ")}) tới ${clock(at)}` : `${key}${names[0] ?? ""}${n > 1 ? ` (${n} lần, tới ${clock(at)})` : ` ${clock(at)}`}`);
}

/** Bấy nhiêu tệp là đủ biết việc ấy làm ra gì; phần còn lại vẫn tìm được và đọc trọn mục thì thấy. */
const SHOWN = 8;
/**
 * Những câu trả lời cho "việc ấy ra sao", câu chắc nhất đứng trước. `clock` viết giờ, kèm ngày khi khác ngày bắt đầu; `skip` là tệp việc nào
 * cũng đụng tới. `more`: những tệp chưa kể hết.
 */
export function outcomeOf(seen: Seen, clock: (t: number) => string, skip: (path: string) => boolean = () => false): { told: string[]; more: string } {
  const told: string[] = [], known = seen.did.map(([effect]) => effect.toLowerCase()).join("\n"), saved = seen.saved.filter(([path]) => !known.includes(path.toLowerCase()) && !skip(path));
  if (seen.did.length) told.push(`Đã thấy: ${didText(seen.did, clock).join("; ")}.`);
  if (saved.length) told.push(`Đã thấy tệp lưu trong lúc làm, tới ${clock(Math.max(...saved.map(([, t]) => t)))}: ${byFolder(saved.slice(0, SHOWN).map(([path]) => path))}${saved.length > SHOWN ? `; và ${saved.length - SHOWN} tệp nữa` : ""}.`);
  const like = (seen.like ?? []).filter(([path]) => !known.includes(path.toLowerCase()) && !saved.some(([p]) => p.toLowerCase() === path.toLowerCase()) && !skip(path));
  const old = [...new Set((seen.old ?? []).map(([path]) => fileName(path)))];
  if (old.length) told.push(`Đã thấy cất bản cũ của: ${old.join(", ")}.`);
  if (like.length) told.push(`Có lẽ là kết quả, vì tên giống việc này: ${like.map(([path, t]) => `${path} (lưu ${clock(t)})`).join("; ")}.`);
  // Việc chỉ để lại vài script thì tài liệu nằm ở chỗ để tạm mới là thứ nó làm ra.
  const made = like.length > 0 || old.length > 0 || saved.some(([path]) => rank(path) < 2) || seen.did.some(([effect]) => { const on = ON_FILE.exec(effect); return !on || rank(on[3]) < 2; });
  if (!made && seen.temp) told.push(`Đã thấy tệp để tạm, có thể nay đã xóa: ${seen.temp.map(([path, t]) => `${path} (lưu ${clock(t)})`).join("; ")}.`);
  for (const [at, words] of seen.said.slice(-1)) told.push(`AI báo lúc ${clock(at)}, chưa ai kiểm: ${words}`);
  for (const [n, [at, words, bad]] of [...seen.out].reverse().entries()) told.push(`${bad ? "Lượt có lỗi sau cùng" : n ? "Lượt" : "Lượt cuối"} ${clock(at)}${bad ? "" : " trả về"}: ${words}`);
  if (!told.length) told.push(seen.quiet ? "Có đọc tin nhắn riêng nên không giữ nội dung; không thấy gửi, ghi hay lưu gì trên máy này." : "Chỉ thấy đọc và tra cứu, không thấy ghi hay lưu gì trên máy này; kết quả, nếu có, nằm trong khung chat của việc ấy.");
  return { told, more: saved.length > SHOWN ? `Tệp khác lưu trong lúc làm: ${byFolder(saved.slice(SHOWN).map(([path]) => path))}` : "" };
}
