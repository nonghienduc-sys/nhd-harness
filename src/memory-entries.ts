import { createHash } from "node:crypto";
import { foldText } from "./brain-rank.js";
import type { Job } from "./memory-jobs.js";
import { outcomeOf } from "./memory-seen.js";
import { hideSecrets } from "./memory-text.js";

/**
 * Đọc nhật ký, trang luật, ghi nhớ và quy trình thành từng mục, mỗi mục gồm nhiều ý nguyên văn. Không tóm tắt, không nhờ AI
 * viết lại: chữ gốc là thứ duy nhất trả lời đúng được những câu chưa ai nghĩ tới lúc ghi.
 */
export type MemoryUnit = { text: string; time: number; /** Nói việc ấy ra sao: đi kèm mục của nó dù không trùng chữ nào với câu hỏi. */ told?: true };
export type MemoryEntry = {
  id: string; /** Băm cả mục: mục không đổi thì dùng lại, khỏi tách chữ lần nữa. */ key: string;
  file: string; source: string; line: number; title: string;
  /** Từ khóa do người soạn đặt và loại trang ("quy trình"): chỉ để tìm, không trả ra. */
  keys: string;
  /** Lúc ghi, tính bằng mili giây; `clock` là giờ phút nếu tiêu đề có ghi. */
  time: number; clock: string;
  /** `log`: việc đã xảy ra, chỉ thêm. `page`: trang được sửa tại chỗ (luật, thông tin, tình hình). `note`: ghi nhớ hay quy trình. `job`: dấu vết của việc không có mục nhật ký. */
  kind: "log" | "page" | "note" | "job";
  units: MemoryUnit[];
  /** Một dòng trong sổ, không phải một mục viết dưới tiêu đề riêng. */
  row?: true;
};

const DAY = 86_400_000;
const clean = (text: string) => hideSecrets(text.normalize("NFC").replace(/<!--.*?-->/g, " ").replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_a, label, link) => label === link ? link : `${label} (${link})`)
  .replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim());

type Stamp = { time: number; clock: string; rest: string };
/** Ngày giờ trong tiêu đề: "2026-12-27 16:40", "29/12/2026 21h12", "14/12 12:47", "26/12/2026 sáng". Không có ngày thì undefined. */
function stampOf(heading: string, year: number, now: number): Stamp | undefined {
  const m = /(?<!\d)(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?)(?!\d)/.exec(heading);
  if (!m || m.index > 60) return undefined;
  const day = Number(m[3] ?? m[4]), month = Number(m[2] ?? m[5]);
  if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12)) return undefined;
  const tail = heading.slice(m.index + m[0].length), clock = /^[\s,~|]*(\d{1,2})\s*(?::|h|g)\s*(\d{2})?(?!\d)/i.exec(tail);
  const hour = clock ? Number(clock[1]) : 12, minute = clock ? Number(clock[2] ?? 0) : 0;
  let time = new Date(Number(m[1] ?? m[6] ?? year), month - 1, day, hour, minute).getTime();
  if (!m[1] && !m[6] && time > now + 2 * DAY) time = new Date(year - 1, month - 1, day, hour, minute).getTime();
  const rest = `${heading.slice(0, m.index)} ${clock ? tail.slice(clock[0].length) : tail}`;
  return { time, clock: clock && hour < 24 ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` : "", rest };
}
/** Ngày muộn nhất được nhắc tới mà không ở tương lai: trang luật thường ghi "(chốt 22/12)". */
function lastDay(text: string, year: number, now: number): number | undefined {
  let best: number | undefined;
  for (const m of text.matchAll(/(?<![\d/.-])(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}(?:\/\d{4})?)(?![\d/])/g)) {
    const at = stampOf(m[0], year, now)?.time;
    if (at !== undefined && at <= now + DAY && (best === undefined || at > best)) best = at;
  }
  return best;
}
const MODEL = "(?:Claude|Antigravity|ChatGPT|Codex|Gemini|GPT|Opus|Sonnet|Haiku|Fable|Astra|Grok)(?:[\\s-]*(?:Code|Cowork|CLI|Desktop|Opus|Sonnet|Haiku|Fable|Astra|Pro|high|max|medium|low|\\d+(?:\\.\\d+)*)(?![\\p{L}\\d]))*";
/** Đứng đầu tiêu đề mà không nói đó là việc gì: giờ, buổi, tên AI đã ghi. */
const BEFORE_TITLE = new RegExp(`^(?:[\\s#,;:|·–—~+&.-]+|(?:đến|den|lúc|luc)?\\s*~?\\d{1,2}\\s*(?:[:hg]\\s*\\d{2}|h)(?![\\d\\p{L}])|(?:đến|den) [\\d/-]+|\\((?:UTC|giờ|gio|[\\d/ ]+(?:giờ|gio))[^)]*\\)|(?:giờ|gio) (?:VN|máy|may)|\\(?(?:sáng|trưa|chiều|tối|đêm|sang|trua|chieu|toi|dem)\\)?(?=\\s*(?:[,:|–—(-]|$))|${MODEL}(?![\\p{L}\\d])|\\(${MODEL}(?:\\s*,\\s*${MODEL})*\\))`, "iu");
const THREAD = new RegExp(`^\\(?\\s*(?:${MODEL}\\s*,\\s*)*(?:(?:luồng|thread|luong|lịch)\\s*[,:]?\\s*["“']?|["“])([^"”)]{3,}?)["”']?\\s*(?:\\)|["”](?=[\\s,:–—-]|$)|$)`, "iu"), BY = new RegExp(`\\s*\\(${MODEL}\\)$`, "iu");
/** Tên việc trong tiêu đề: `16:40, Claude (luồng "Vay vốn") – sửa mẫu 01` còn `Vay vốn: sửa mẫu 01`. */
function titleOf(rest: string): string {
  let text = clean(rest);
  const strip = () => { for (let m = BEFORE_TITLE.exec(text); m?.[0]; m = BEFORE_TITLE.exec(text)) text = text.slice(m[0].length); };
  strip();
  const thread = THREAD.exec(text) ?? /^\(([^()]{3,})\)/.exec(text);
  if (thread) { const name = thread[1].trim(); text = text.slice(thread[0].length); strip(); text = text ? `${name}: ${text}` : name; }
  return text.replace(BY, "").replace(/\(\s*\)/g, " ").replace(/^[\s,;:|·–—-]+|[\s,;:|·–—-]+$/g, "").replace(/\s+/g, " ").trim();
}

const SENTENCE = /(?<=[.!?])\s+(?=[\p{Lu}\d("“'•-])|(?<=;)\s+/u;
/** Ý dài tách theo câu, ghép lại thành đoạn vừa phải để trả đúng chỗ cần chứ không trả cả khối. */
function pieces(text: string, max: number): string[] {
  if (text.length <= max * 1.35) return [text];
  const parts: string[] = [];
  for (const part of text.split(SENTENCE)) {
    const last = parts[parts.length - 1];
    // "TP. Hà Nội", "1. Việc": dấu chấm này không hết câu.
    if (last !== undefined && /(?:^|\s)(?:\p{Lu}{1,2}|\d{1,2})\.$/u.test(last)) parts[parts.length - 1] = `${last} ${part}`; else parts.push(part);
  }
  const out: string[] = [];
  for (let part of parts) {
    while (part.length > max * 1.6) { const cut = Math.max(part.lastIndexOf(", ", max), part.lastIndexOf(" ", max)); out.push(part.slice(0, cut + 1).trim()); part = part.slice(cut + 1); }
    const last = out[out.length - 1];
    if (last !== undefined && last.length + part.length < max) out[out.length - 1] = `${last} ${part}`; else out.push(part);
  }
  return out;
}
function unitsOf(lines: string[], max: number): string[] {
  const raw: string[] = []; let cur = "", lead = "";
  const push = () => { if (cur.trim()) raw.push(cur.trim()); cur = ""; };
  for (const line of lines) {
    if (!line.trim() || /^\s*(?:[-*_]{3,}|```.*)\s*$/.test(line)) { push(); continue; }
    if (/^\s*\|/.test(line)) { push(); if (!/^[\s|:-]+$/.test(line)) raw.push(line.replace(/^\s*\||\|\s*$/g, "").split("|").map(x => x.trim()).filter(Boolean).join(" | ")); continue; }
    const sub = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (sub) { push(); cur = `${sub[1].trim()}:`; continue; }
    const bullet = /^(\s*)(?:[-*+•]|\d{1,3}[.)])\s+(.*)$/.exec(line.replace(/\t/g, "  "));
    if (!bullet) { cur = cur ? `${cur} ${line.trim()}` : line.trim(); continue; }
    if (bullet[1].length < 2) { push(); cur = bullet[2]; lead = bullet[2].length < 90 && /:\W*$/.test(bullet[2]) ? bullet[2] : ""; }
    else if (cur.length > max * 0.86) { push(); cur = lead ? `${lead} ${bullet[2]}` : bullet[2]; }
    else cur = cur ? `${cur} ${/[.;:!?]\W*$/.test(cur) ? "" : "· "}${bullet[2]}` : bullet[2];
  }
  push();
  const out: string[] = [];
  let label = "";
  for (const text of raw.map(clean)) {
    if (!text) continue;
    // "Đã làm:" đứng một mình thì đi cùng ý ngay sau nó.
    if (text.length < 32 && /:$/.test(text)) { label = label ? `${label} ${text}` : text; continue; }
    out.push(...pieces(label ? `${label} ${text}` : text, max)); label = "";
  }
  if (label) out.push(label);
  return out;
}

/** Sổ ghi mỗi việc một dòng, như sổ lỗi chung: "- 31/12/2026 12:55 | t.upload | trang có nhiều ô tệp | Tạm: gọi đúng ô | #L77a902". */
const ROW = /^ {0,3}(?:[-*+•]\s+)?((?:\d{1,2}\/\d{1,2}(?:\/\d{4})?|\d{4}-\d{1,2}-\d{1,2})[\s,]+\d{1,2}\s*[:hg]\s*\d{2})\s*\|\s*(\S.*)$/i;
const ONLY_MODEL = new RegExp(`^${MODEL}$`, "iu"), FIXED = /^ĐÃ SỬA((?:[\s,]*#L[0-9a-f]{6})+)$/, CODE = /#(L[0-9a-f]{6})\s*$/;
/**
 * Mỗi dòng như thế là một mục riêng, mang ngày giờ và tên của chính nó. Để chung thì cả sổ thành một mục khổng lồ mang tên và ngày của tiêu đề đứng trên:
 * ngày 01/01/2027 một mục như vậy nhận vơ tên của ba việc chưa ai ghi nhật ký, và lỗi nào trong sổ cũng hiện dưới cái tên không dính gì tới nó.
 * Dòng "ĐÃ SỬA #L…" đi theo lỗi nó nói tới, để hỏi lỗi ấy là biết luôn đã sửa hay chưa.
 */
function splitRows(d: Draft, year: number, now: number, byCode: Map<string, Draft>): Draft[] {
  const rows: Draft[] = [], rest: string[] = [];
  let open: Draft | undefined, fence = false;
  d.body.forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    const m = fence ? null : ROW.exec(line), stamp = m ? stampOf(m[1], year, now) : undefined;
    if (!m || !stamp?.clock) { if (open && /^\s{2,}\S/.test(line)) open.body.push(line); else { open = undefined; rest.push(line); } return; }
    const cells = m[2].split(/\s*\|\s*/).filter(Boolean), fixed = FIXED.exec(cells[0]), known = fixed ? [...fixed[1].matchAll(/#(L[0-9a-f]{6})/g)].flatMap(x => byCode.get(x[1]) ?? []) : [];
    if (known.length) { for (const row of known) (row.after ??= []).push({ text: `ĐÃ SỬA ${m[1].trim()}: ${cells.slice(1).join(" | ")}`, time: stamp.time }); open = undefined; return; }
    if (cells.length > 1 && ONLY_MODEL.test(cells[0])) cells.shift();
    const title = cells.length > 1 && cells[0].length <= 110 ? cells.shift()! : "", code = CODE.exec(m[2])?.[1];
    open = { heading: `${m[1].trim()} | ${title}`, line: d.line + i + (d.heading ? 1 : 0), body: [`- ${cells.join(" | ")}`], stamp: { ...stamp, rest: title }, row: true };
    rows.push(open); if (code) byCode.set(code, open);
  });
  if (!rows.length) return [d];
  return [...(rest.some(line => line.trim()) || !d.heading ? [{ ...d, body: rest }] : []), ...rows];
}

/** Phần chỉ dẫn cách ghi nhật ký: lặp ở mọi tệp, không phải điều đã xảy ra. */
const BOILERPLATE = /^(?:mau mot muc|mau nhat ky|huong dan ghi nhat ky|cach ghi nhat ky|quy tac ghi)/;
const hash = (text: string, length: number) => createHash("sha1").update(text).digest("base64url").replace(/[-_]/g, "").toLowerCase().slice(0, length);

type Draft = { heading: string; line: number; body: string[]; stamp?: Stamp; /** Một dòng trong sổ, không phải một tiêu đề. */ row?: true; /** Điều xảy ra sau đó với chính mục này. */ after?: MemoryUnit[] };
export type ReadOptions = { /** Lúc sửa tệp lần cuối. */ mtime: number; now?: number; /** Các mục đã đọc lần trước, tra theo `key`. */ reuse?: Map<string, MemoryEntry>; unitChars?: number };
export function readEntries(file: string, source: string, input: string, opts: ReadOptions): MemoryEntry[] {
  const now = opts.now ?? Date.now(), mtime = opts.mtime, max = opts.unitChars ?? 320;
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), year = new Date(Math.min(mtime, now)).getFullYear();
  const make = (d: Draft, kind: MemoryEntry["kind"], time: number, title: string, keys = ""): MemoryEntry | undefined => {
    const body = d.body.join("\n"), after = d.after ?? [], key = hash(`${kind}\n${time}\n${d.heading}\n${keys}\n${body}${after.map(u => `\n${u.text}`).join("")}`, 24), had = opts.reuse?.get(key);
    if (had) { had.line = d.line; return had; }
    const units: MemoryUnit[] = unitsOf(d.body, max).map(value => {
      const own = d.row ? undefined : kind === "log" ? /^\W*(?:sáng |chiều |tối |ngày )?\d{1,2}\/\d{1,2}/i.test(value) ? stampOf(value.slice(0, 40), year, now)?.time : undefined : lastDay(value, year, now);
      return { text: value, time: own ?? time };
    });
    for (const { text: said, time: at } of after) units.push({ text: clean(said), time: at, told: true });
    if (!units.length && !title) return undefined;
    if (!units.length) units.push({ text: title, time });
    return { id: hash(`${source}\n${d.heading}\n${body.slice(0, 300)}`, 6), key, file, source, line: d.line, title: title.slice(0, 160), keys, time, clock: d.stamp?.clock ?? "", kind, units, ...(d.row ? { row: true as const } : {}) };
  };
  if (/^---\n/.test(text)) {
    const close = text.indexOf("\n---", 4), head = close > 0 ? text.slice(4, close) : "", field = (name: string) => new RegExp(`^${name}:\\s*(.+)$`, "m").exec(head)?.[1]?.trim() ?? "";
    const title = clean(field("ten") || field("title") || field("name") || field("id")), about = field("mo_ta") || field("khi_nao") || field("description");
    const steps = [...head.matchAll(/^\s+(?:-\s+)?viec:\s*(.+)$/gm)].map(m => `- ${m[1]}`);
    const entry = make({ heading: title, line: 1, body: [...(about ? [about, ""] : []), ...steps, "", ...text.slice(close > 0 ? close + 4 : 0).split("\n")] }, "note", lastDay(field("cap_nhat") || field("ngay"), year, now) ?? mtime, title,
      [source, ...["tu_khoa", "tags", "keywords"].map(field)].join(". ").replace(/[[\]"']/g, ""));
    return entry ? [entry] : [];
  }
  const drafts: Draft[] = []; let cur: Draft = { heading: "", line: 1, body: [] }, level = 0, fence = false;
  drafts.push(cur);
  text.split("\n").forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    const head = fence ? null : /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (!head) { cur.body.push(line); return; }
    const stamp = /^[^\p{L}\d]{0,4}\d/u.test(head[2]) ? stampOf(head[2], year, now) : undefined;
    // Tiêu đề con không ngày nằm trong một mục có ngày là một phần của mục ấy.
    if (!stamp && cur.stamp && head[1].length > level) { cur.body.push(line); return; }
    cur = { heading: head[2], line: i + 1, body: [], stamp }; level = head[1].length; drafts.push(cur);
  });
  const byCode = new Map<string, Draft>(), parts = drafts.flatMap(draft => splitRows(draft, year, now, byCode));
  // Sổ chỉ gồm những dòng có ngày giờ, không có tiêu đề nào ngoài tên sổ, cũng là nhật ký.
  const dated = drafts.filter(d => d.stamp).length, isLog = dated >= 3 && dated * 2 >= drafts.length - 1 || dated >= 12 || drafts.length <= 2 && parts.filter(d => d.row).length >= 12;
  const first = drafts.find(d => d.stamp)?.stamp?.time;
  let asOf: number | undefined;
  const out: MemoryEntry[] = [];
  for (const d of parts) {
    if (BOILERPLATE.test(foldText(d.heading).replace(/[^a-z0-9]+/g, " ").trim())) continue;
    const title = d.row ? clean(d.stamp!.rest) : d.stamp ? titleOf(d.stamp.rest) : clean(d.heading);
    // Phần tóm tắt đầu nhật ký thường cũ hơn các mục bên dưới: lấy ngày "cập nhật" ghi trong nó hay trong phần ngay trên.
    if (d.row) { /* Dòng trong sổ có ngày của nó, không nói gì về phần đứng dưới. */ }
    else if (d.stamp) asOf = undefined;
    else { const said = [d.heading, ...d.body.slice(0, 4)].find(line => /cập nhật|cap nhat|updated/i.test(line)); if (said) asOf = lastDay(said, year, now) ?? asOf; }
    const entry = make(d, isLog ? "log" : "page", d.stamp?.time ?? (isLog ? asOf ?? first ?? mtime : mtime), title);
    if (entry) out.push(entry);
  }
  return out;
}

/** Tên nguồn nói luôn cho AI biết đây chỉ là dấu vết: việc đã làm nhưng không ai ghi lại kết luận. */
export const JOB_SOURCE = "chua_ghi_nhat_ky";
export function jobEntry(job: Job, reuse?: ReadonlyMap<string, MemoryEntry>, skip: (path: string) => boolean = () => false): MemoryEntry {
  const two = (n: number) => String(n).padStart(2, "0"), at = (t: number) => { const d = new Date(t); return { day: `${two(d.getDate())}/${two(d.getMonth() + 1)}`, clock: `${two(d.getHours())}:${two(d.getMinutes())}` }; };
  const start = at(job.first), when = (t: number) => { const { day, clock } = at(t); return day === start.day ? clock : `${day} ${clock}`; };
  // Việc làm trước 0.44.0 thì không ai theo dõi: không nói gì về kết quả, chứ không nói là không thấy gì.
  const { told, more } = job.seen ? outcomeOf(job.seen, when, skip) : { told: [], more: "" }, said = JSON.stringify(job.seen ?? "").replace(/\\\\/g, "\\").toLowerCase();
  const files = job.files.flatMap(([path]) => skip(path) || said.includes(path.toLowerCase()) ? [] : [path]).slice(0, 4), done = `${job.runs} lượt, tới ${when(job.last)}`;
  const units: MemoryUnit[] = [job.asked.length ? `Lời nhờ: ${job.asked.join(" / ")} (${done})` : `Chỉ còn dấu vết: ${done}.`, ...told, ...(more ? [more] : []), ...(files.length ? [`Tệp nhắc tới: ${files.join("; ")}`] : [])]
    .map((text, i) => ({ text: clean(text), time: job.first, ...(i > 0 && i <= told.length ? { told: true as const } : {}) }));
  const key = hash(`job\n${job.first}\n${job.task}\n${units.map(u => u.text).join("\n")}`, 24), title = clean(job.task).slice(0, 160);
  return reuse?.get(key) ?? { id: hash(`job\n${job.first}\n${job.task}`, 6), key, file: "", source: JOB_SOURCE, line: 0, title, keys: "", time: job.first, clock: start.clock, kind: "job", units };
}
