// 0.42.4: script vừa chạy đạt thành lệnh dùng lại, AI khỏi gõ lại mã.
//
// Đếm ngày 26/12/2026: 16 ngày có 923 tên việc, 43 việc chạy lại từ hai ngày trở lên và chiếm một phần ba số lượt, mà kho chỉ có khoảng 20
// script. Muốn lưu thì AI phải gõ lại cả mã trong một chuỗi, vài nghìn ký tự, vướng dấu nháy và dấu \, nên gần như không ai lưu.
// PreAct (arXiv 2606.17929) đo cùng hướng: chạy lại bản đã ghi nhanh hơn 8,5 đến 13 lần, với điều kiện chỉ giữ bản đã chạy đạt, và chỗ nào
// không khớp thì trả việc về cho AI. Ở đây chỗ không khớp là lỗi của w.fill, w.click, t.fill, t.click.
import { foldText } from "./brain-rank.js";
import { PARAMS_NOTE } from "./code-run-scripts.js";

/** `raw`: chữ trong String.raw`…`, dấu \ viết một lần. */
type Piece = { kind: "code" | "text" | "template" | "regex" | "comment"; s: string; raw?: true };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Dấu / mở một biểu thức chính quy khi đứng sau những chữ này; sau một giá trị thì nó là phép chia. */
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%~^<>\n]|(?<![\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield))\s*$/;

/** Cắt mã JavaScript thành mã, chuỗi, chữ trong chuỗi mẫu, biểu thức chính quy và chú thích. Nối lại thì đúng từng chữ mã cũ. */
export function pieces(code: string): Piece[] {
  const out: Piece[] = [];
  /** Mỗi `${` đang mở: còn bao nhiêu dấu { bên trong chưa đóng, và nó thuộc String.raw hay không. */
  const open: Array<{ braces: number; raw: boolean }> = [];
  // const r = String.raw; r`D:\Khách`
  const alias = [...code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*String\s*\.\s*raw(?!\s*`)\b/g)].map(m => escaped(m[1]));
  const rawTag = new RegExp(`(?<![\\w$.])(?:${["String\\s*\\.\\s*raw", ...alias].join("|")})\\s*$`);
  let from = 0, i = 0;
  const cut = (to: number, kind: Piece["kind"], raw = false) => {
    const end = Math.min(code.length, to);
    if (end > from) out.push({ kind, s: code.slice(from, end), ...(raw ? { raw } : {}) });
    from = i = end;
  };
  /** Vị trí ký tự đầu tiên từ `at` mà `stop` nhận, bỏ qua ký tự đứng sau dấu \. */
  const until = (at: number, stop: (at: number) => boolean) => {
    let j = at;
    while (j < code.length && !stop(j)) j += code[j] === "\\" ? 2 : 1;
    return j;
  };
  const template = (raw: boolean) => {
    const end = until(i + 1, j => code[j] === "`" || code[j] === "$" && code[j + 1] === "{");
    const more = code[end] === "$";
    if (more) open.push({ braces: 0, raw });
    cut(end + (more ? 2 : 1), "template", raw);
  };
  while (i < code.length) {
    const c = code[i], next = code[i + 1];
    if (c === "/" && (next === "/" || next === "*")) {
      cut(i, "code");
      const end = next === "/" ? code.indexOf("\n", i) : code.indexOf("*/", i + 2);
      cut(end < 0 ? code.length : next === "/" ? end : end + 2, "comment");
    } else if (c === "'" || c === '"') {
      cut(i, "code");
      cut(until(i + 1, j => code[j] === c || code[j] === "\n") + 1, "text");
    } else if (c === "`") {
      const raw = rawTag.test(code.slice(Math.max(0, i - 40), i));
      cut(i, "code");
      template(raw);
    } else if (c === "{" && open.length) {
      open.at(-1)!.braces++;
      i++;
    } else if (c === "}" && open.at(-1)?.braces === 0) {
      cut(i, "code");
      template(open.pop()!.raw);
    } else if (c === "}" && open.length) {
      open.at(-1)!.braces--;
      i++;
    } else if (c === "/" && BEFORE_REGEX.test(code.slice(Math.max(0, i - 40), i))) {
      cut(i, "code");
      let set = false;
      cut(until(i + 1, j => {
        if (code[j] === "[") set = true; else if (code[j] === "]") set = false;
        return code[j] === "\n" || code[j] === "/" && !set;
      }) + 1, "regex");
    } else i++;
  }
  cut(code.length, "code");
  return out;
}

/** Lệnh chỉ có nghĩa ở lượt đó. Bản lưu mà còn thì mỗi lần dùng lại là một lần lưu nữa, và một lần nạp luật của yêu cầu cũ. */
const ONCE = /(?<![\w$.])(?:scripts\s*\.\s*save|tools\s*\.\s*brain_start)\s*\(/y;
function withoutOnce(code: string): string {
  let out = "", depth = 0;
  for (const p of pieces(code)) {
    if (p.kind !== "code") { if (!depth) out += p.s; continue; }
    for (let i = 0; i < p.s.length;) {
      ONCE.lastIndex = i;
      const call = depth ? null : ONCE.exec(p.s);
      if (call) { out += "Promise.resolve({})"; depth = 1; i += call[0].length; continue; }
      const c = p.s[i++];
      if (!depth) out += c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
  }
  return out;
}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

/** Chữ mà phần giữa hai dấu nháy cho ra, và mỗi ký tự của chữ ấy bắt đầu ở đâu trong mã. */
function decode(body: string, raw = false): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  const add = (chars: string, from: number) => { text += chars; for (let n = 0; n < chars.length; n++) at.push(from); };
  for (let i = 0; i < body.length;) {
    const m = raw || body[i] !== "\\" ? null : /^\\(?:u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[^]))/.exec(body.slice(i, i + 12));
    if (!m) { add(body[i], i++); continue; }
    const code = m[1] ?? m[2] ?? m[3];
    add(code ? String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)) : /^[\r\n]/.test(m[4]) ? "" : ESCAPES[m[4]] ?? m[4], i);
    i += m[0].length;
  }
  at.push(body.length);
  return { text, at };
}

type Swap = {
  count: number;
  /** Câu có giá trị nằm bên trong. */
  inside: string[];
  /** Chỗ có đúng các ký tự ấy nhưng dính liền chữ khác nên để nguyên. */
  kept: string[];
  /** Giá trị còn nằm lại, viết theo kiểu không thay được. */
  left?: string;
};

/** Mỗi chỗ mang giá trị `value` thành `ref`. Chữ ấy nằm trong một câu dài hơn thì chỉ thay khi nó đứng trọn từ. */
function swap(list: Piece[], value: string | number, ref: string): Swap {
  const seen: Swap = { count: 0, inside: [], kept: [] };
  const note = (to: string[], text: string) => { if (to.length < 6) to.push(text.length > 60 ? `${text.slice(0, 60)}…` : text); };
  if (typeof value === "number") {
    const token = new RegExp(`(?<![\\w$.])${escaped(String(value))}(?![\\w$.])`, "g");
    for (const p of list) {
      if (p.kind === "code") p.s = p.s.replace(token, () => { seen.count++; return ref; });
      else if (p.kind !== "comment" && p.s.search(token) >= 0) note(seen.kept, p.s.replace(/^[`}"']|(?:[`"']|\$\{)$/g, ""));
    }
    return seen;
  }
  // Chữ một, hai ký tự có mặt khắp nơi: chỉ thay chuỗi đúng bằng nó.
  const partial = value.length > 2;
  const word = (text: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(text)}(?![\\p{L}\\p{N}])`, flags);
  // Cùng một thư mục hay được viết ba kiểu: D:/Khách, D:\Khách, và D:\\Khách trong mã Python nằm trong chuỗi.
  const slashes = (text: string) => text.replace(/\\+/g, "/"), again = word(slashes(value), "u");
  /** Những phần mã nằm giữa các chỗ có `value`; chỉ một phần nghĩa là không có chỗ nào. */
  const split = (body: string, raw = false) => {
    const { text, at } = decode(body, raw), parts: string[] = [];
    if (!partial) return [body];
    let from = 0, read = 0;
    const check = (to: number) => {
      const chunk = text.slice(read, to);
      if (again.test(slashes(chunk))) seen.left ??= body;
      else if (chunk.includes(value)) note(seen.kept, text);
    };
    for (const m of text.matchAll(word(value, "gu"))) {
      check(m.index);
      parts.push(body.slice(from, at[m.index]));
      from = at[read = m.index + value.length];
    }
    check(text.length);
    seen.count += parts.length;
    if (parts.length && text !== value) note(seen.inside, text);
    return [...parts, body.slice(from)];
  };
  list.forEach((p, k) => {
    if (p.kind === "regex" && partial && again.test(slashes(p.s.replace(/\\(.)/g, "$1")))) seen.left ??= p.s;
    if (p.kind === "template") {
      const [, open, body, close] = /^(.)([^]*?)(`|\$\{|)$/.exec(p.s)!, parts = split(body, p.raw), last = parts.pop()!;
      // Trong String.raw, dấu \ đứng ngay trước ${ làm mất phép thay: viết riêng dấu \ ấy.
      const before = parts.map(part => p.raw && /(?<!\\)(?:\\\\)*\\$/.test(part) ? `${part.slice(0, -1)}\${"\\\\"}` : part);
      p.s = open + [...before, last].join(`\${${ref}}`) + close;
    }
    if (p.kind !== "text") return;
    const quote = p.s[0], body = p.s.slice(1, -1), whole = decode(body).text === value;
    if (whole) seen.count++;
    const parts = whole ? ["", ""] : split(body);
    if (parts.length < 2) return;
    const sum = parts.flatMap((part, n) => [...(n ? [ref] : []), ...(part ? [quote + part + quote] : [])]);
    const before = list[k - 1]?.s ?? "", after = list[k + 1]?.s ?? "";
    // Tên trường của một đối tượng: { 'Công ty A': 1 } thành { [args.khach]: 1 }.
    const key = /[{,]\s*$/.test(before) && /^\s*:/.test(after);
    // Câu bắt đầu bằng tham số thì ghép với "" trước, kẻo tham số là số lại bị cộng.
    const text = sum.length > 1 && sum[0] === ref ? `${quote}${quote} + ${sum.join(" + ")}` : sum.join(" + ");
    p.kind = "code";
    p.s = (/[\w$]$/.test(before) ? " " : "") + (key ? `[${text}]` : sum.length > 1 ? `(${text})` : text) + (/^[\w$]/.test(after) ? " " : "");
  });
  return seen;
}

/** "co_lap_dat", "coLapDat" và nhãn "Có lắp đặt" là cùng những chữ ấy. */
const labelWords = (text: string) => foldText(text.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")).split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Số, true, false và chữ một hai ký tự có mặt khắp nơi trong mã, nên tìm theo nhãn đứng ngay trước: { 'Có lắp đặt': true }, const luong = 2.
 * Đo 26/12/2026: ba trên bốn việc Antigravity cần lưu có một ô tích, và nó gõ lại cả mã vì tham_so không nhận true, false.
 */
function swapLabelled(list: Piece[], value: string | number | boolean, name: string, ref: string): { count: number; labels: string[] } {
  const want = labelWords(name), text = String(value), number = typeof value === "number" || typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value);
  const token = typeof value === "boolean" || number ? `${escaped(text)}(?![\\w$.])` : "(?!)";
  const isText = (p?: Piece) => typeof value !== "boolean" && p?.kind === "text" && decode(p.s.slice(1, -1)).text === text;
  /** `size` 0: giá trị là cả mẩu chữ. */
  const spots: Array<{ k: number; at: number; size: number; label: string }> = [];
  list.forEach((p, k) => {
    if (p.kind !== "code") return;
    const named = list[k - 1]?.kind === "text" && /^\s*:\s*/.exec(p.s), label = named ? decode(list[k - 1].s.slice(1, -1)).text : "";
    if (named && new RegExp(`^${token}`).test(p.s.slice(named[0].length))) spots.push({ k, at: named[0].length, size: text.length, label });
    if (named && named[0].length === p.s.length && isText(list[k + 1])) spots.push({ k: k + 1, at: 0, size: 0, label });
    for (const m of p.s.matchAll(new RegExp(`(?<![\\w$.])([A-Za-z_$][\\w$]*)\\s*[:=]\\s*(?:(${token})|$)`, "g"))) {
      if (m[2]) spots.push({ k, at: m.index + m[0].length - text.length, size: text.length, label: m[1] });
      else if (isText(list[k + 1])) spots.push({ k: k + 1, at: 0, size: 0, label: m[1] });
    }
  });
  const exact = spots.filter(({ label }) => labelWords(label).join(" ") === want.join(" "));
  const near = spots.filter(({ label }) => { const has = labelWords(label); return has.length > 0 && (want.every(word => has.includes(word)) || has.every(word => want.includes(word))); });
  const chosen = exact.length ? exact : near, labels = [...new Set(spots.map(({ label }) => label))].slice(0, 6);
  // Hai nhãn khác nhau cùng giống tên ấy thì không đoán.
  if (new Set(chosen.map(({ label }) => labelWords(label).join(" "))).size !== 1) return { count: 0, labels };
  for (const { k, at, size } of [...chosen].sort((a, b) => b.k - a.k || b.at - a.at)) {
    const p = list[k];
    // Giữ đúng kiểu trong mã: '5' vẫn là chữ, 5 vẫn là số, dù lần sau người gọi đưa kiểu nào.
    if (size) p.s = p.s.slice(0, at) + (typeof value === "string" ? `Number(${ref})` : ref) + p.s.slice(at + size);
    else { p.kind = "code"; p.s = typeof value === "string" ? ref : `String(${ref})`; }
  }
  return { count: chosen.length, labels };
}

/** Ngày viết thẳng trong mã: thường là tham số bị sót, vì cùng một ngày hay được viết hai kiểu. */
const DATE = /(?<!\d)(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4})(?!\d)/g;

export type ReuseAsk = { ghi_chu?: unknown; tham_so?: unknown };
export type Reused = {
  source: string;
  /** Mỗi tham số thay ở bao nhiêu chỗ. */
  da_thay: Record<string, number>;
  /** Những câu có tham số nằm bên trong, để người gọi soát: "Kho hàng" có thể không phải kho cần đổi. */
  trong_cau?: string[];
  /** Câu có đúng các ký tự ấy nhưng dính liền chữ khác, vẫn để nguyên: "Công ty An" khi tham số là "Công ty A". */
  de_nguyen?: string[];
  /** Ngày còn ghi cứng trong mã. */
  con_ghi_cung?: string[];
};

/** Mã của lượt vừa chạy đạt thành script: các giá trị trong `tham_so` lấy từ args, phần khác giữ nguyên từng chữ. */
export function scriptFromRun(code: string, ask: ReuseAsk): Reused {
  const note = String(ask.ghi_chu ?? "").trim();
  if (note.length < 15) throw new Error("Thiếu ghi_chu: script làm gì, trả về gì. AI khác chỉ đọc câu này để biết có dùng hay không.");
  const asked = ask.tham_so && typeof ask.tham_so === "object" && !Array.isArray(ask.tham_so) ? Object.entries(ask.tham_so as Record<string, unknown>) : [];
  let list = pieces(withoutOnce(code).trim());
  // Script đã có biến tên args thì lấy tham số qua tên khác.
  const own = list.some(p => p.kind === "code" && /(?<![\w$.])args(?![\w$])/.test(p.s)), from = own ? "thamSo" : "args";
  const da_thay: Record<string, number> = {}, trong_cau: string[] = [], de_nguyen: string[] = [];
  // Giá trị dài thay trước, kẻo "Công ty A" ăn mất một phần của "Công ty A Bình".
  for (const [name, value] of [...asked].sort((a, b) => String(b[1]).length - String(a[1]).length)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,30}$/.test(name)) throw new Error(`Tên tham số "${name}" chỉ gồm chữ không dấu, số và dấu _.`);
    if (!(typeof value === "string" && value.trim()) && !(typeof value === "number" && value >= 0) && typeof value !== "boolean") throw new Error(`tham_so.${name} phải là chữ, số hoặc true/false có thật trong script vừa chạy.`);
    const ref = `${from}.${name}`, at = typeof value === "string" && value.length > 2 ? { count: 0, labels: [] } : swapLabelled(list, value, name, ref);
    const beside = at.labels.length ? ` Nó đang nằm cạnh: ${at.labels.map(label => JSON.stringify(label)).join(", ")}. Đặt tên tham số theo đúng nhãn ấy, ví dụ co_lap_dat cho "Có lắp đặt".` : "";
    if (typeof value === "boolean" && !at.count) throw new MissingValue(`Không rõ ${value} nào trong script là tham_so.${name}.${beside || " Đặt nó vào một const cùng tên, chạy lại rồi lưu."}`);
    let used = value as string | number, done: Swap = at.count ? { count: at.count, inside: [], kept: [] } : swap(list, used, ref);
    // Số trong mã có khi được viết thành chữ, '2350000', và ngược lại.
    if (!done.count && !done.left && /^\d+(?:\.\d+)?$/.test(String(value))) done = typeof value === "number" ? swap(list, used = String(value), `String(${ref})`) : swap(list, used = Number(value), `Number(${ref})`);
    const { count, inside, kept, left } = done;
    if (left) throw new Error(`${JSON.stringify(value)} (tham_so.${name}) còn nằm ở ${left.slice(0, 80)}, viết theo kiểu không đổi thành tham số được. Đưa giá trị vào một const rồi dùng const đó ở mọi chỗ, chạy lại rồi lưu.`);
    if (!count) throw new MissingValue(`Không thấy ${JSON.stringify(value)} (tham_so.${name}) trong script vừa chạy. Ghi đúng như trong mã.`);
    if (typeof used === "number" && count > 1 && !at.count) throw new Error(`Số ${value} (tham_so.${name}) nằm ở ${count} chỗ trong script, không rõ chỗ nào là tham số.${beside || " Đặt nó vào một const cùng tên, chạy lại rồi lưu."}`);
    da_thay[name] = count;
    trong_cau.push(...inside);
    de_nguyen.push(...kept);
    // Một câu vừa có tên khách vừa có ngày: phần chữ còn lại phải là chuỗi trở lại thì tham số sau mới thấy.
    list = pieces(list.map(p => p.s).join(""));
  }
  const names = asked.map(([name]) => name);
  const body = list.map(p => p.s).join("");
  const dates = [...new Set(list.filter(p => p.kind === "text" || p.kind === "template").flatMap(p => p.s.match(DATE) ?? []))].slice(0, 5);
  const head = [
    ...note.split(/\r?\n/).map(line => `// ${line.replace(/^\/\/ ?/, "").trim()}`),
    ...(names.length ? [
      `// ${PARAMS_NOTE}${JSON.stringify(Object.fromEntries(asked))}`,
      `for (const k of ${JSON.stringify(names)}) if (args[k] === undefined) throw new Error("Thiếu tham số " + k + ".");`,
      ...(own ? ["const thamSo = args;"] : []),
    ] : []),
    // Trong ngoặc thì `const args` của script không đụng tham số args.
    ...(own ? ["{", body, "}"] : [body]),
  ];
  // Câu có hai tham số được thấy hai lần, lần sau chỉ còn một phần: giữ câu đầy đủ.
  const shown = (all: string[]) => [...new Set(all)].filter(a => !all.some(b => b !== a && b.includes(a))).slice(0, 6);
  const some = (name: string, all: string[]) => all.length ? { [name]: all } : {};
  return { source: head.join("\n"), da_thay, ...some("trong_cau", shown(trong_cau)), ...some("de_nguyen", shown(de_nguyen)), ...some("con_ghi_cung", dates) };
}

/** Giá trị không có trong script này; có thể AI muốn nói tới lượt trước đó. */
class MissingValue extends Error {}

const nothing = (value: unknown) => value === undefined || value === null || value === "" || typeof value === "object" && !Object.keys(value).length;

/**
 * scripts.save(ten, {ghi_chu, tham_so}) lưu script nào: có thu_dat thì là chính script đang chạy, không thì là script chạy đạt gần nhất có đủ
 * các giá trị của tham_so. Giữa lượt làm và lượt lưu AI hay chạy thêm vài lượt kiểm, nên "lượt ngay trước" thường không phải lượt cần lưu.
 */
export function reuseRun(ask: ReuseAsk & { thu_dat?: unknown }, running: string, done: Array<{ luc: string; code: string; value: unknown }>) {
  const about = (code: string) => code.replace(/\s+/g, " ").trim().slice(0, 90);
  if (ask.thu_dat !== undefined) return { ...scriptFromRun(running, ask), thu_dat: ask.thu_dat, lay_tu: `script đang chạy: ${about(running)}` };
  let missing: MissingValue | undefined;
  for (const { luc, code, value } of done) {
    try {
      const made = scriptFromRun(code, ask), hour = new Date(luc);
      if (nothing(value)) throw new Error("Script đó không trả về gì nên không có bằng chứng là chạy đạt. Cho nó trả về số đếm hoặc phần cần kiểm, chạy lại rồi lưu.");
      return { ...made, thu_dat: value, lay_tu: `lượt ${String(hour.getHours()).padStart(2, "0")}:${String(hour.getMinutes()).padStart(2, "0")}, ${code.length} ký tự: ${about(code)}` };
    } catch (e) {
      if (!(e instanceof MissingValue)) throw e;
      missing ??= e;
    }
  }
  throw missing ?? new Error("Chưa có script JavaScript nào chạy đạt trong cuộc trò chuyện này. Muốn lưu chính script đang chạy thì thêm thu_dat: ketQua; muốn lưu mã khác thì scripts.save(ten, ma, {thu_dat}).");
}
