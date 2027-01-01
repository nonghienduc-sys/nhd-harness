import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, parse } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";
import { foldText } from "./brain-rank.js";
import { jobEntry, readEntries, type MemoryEntry } from "./memory-entries.js";
import { LIVING, MemoryIndex, plainName, samePlace, type Look, type MemoryAnswer, type MemoryHit } from "./memory-index.js";
import { isLogFile, type Job, type JobTrail } from "./memory-jobs.js";
import { clausesOf, isUnaccented, readQuery, tokenize } from "./memory-text.js";

/**
 * Trí nhớ dài hạn: nhật ký chung, trang luật, ghi nhớ và quy trình, đọc thẳng từ tệp đang có. Tệp là bản gốc duy nhất, ở đây chỉ
 * giữ bản đọc sẵn trong bộ nhớ và tự đọc lại phần vừa đổi. Không gọi mô hình. Việc không ai ghi nhật ký thì lấy dấu vết ở memory-jobs.ts.
 */
export type LongMemorySettings = {
  /** false: context_recall và brain_start chạy y như trước 0.43.0. */
  enabled: boolean;
  /** brain_start đưa kèm vài mục khớp chắc với yêu cầu. */
  brain: boolean;
  /** Tệp được đọc, đường dẫn đầy đủ, `*` thay cho một phần tên: `D:\NhatKy\*\NHAT_KY.md`. Kho tri thức luôn được đọc. */
  sources: string[];
  /** Số ký tự một lần nhớ lại trả về. */
  maxChars: number;
};
export const DEFAULT_LONG_MEMORY: LongMemorySettings = { enabled: true, brain: true, sources: [], maxChars: 1800 };
export function resolveLongMemory(input?: Partial<LongMemorySettings> | null): LongMemorySettings {
  const raw = input && typeof input === "object" ? input : {}, flag = (value: unknown, fallback: boolean) => typeof value === "boolean" ? value : fallback;
  const chars = Number(raw.maxChars);
  return {
    enabled: flag(raw.enabled, DEFAULT_LONG_MEMORY.enabled), brain: flag(raw.brain, DEFAULT_LONG_MEMORY.brain),
    sources: Array.isArray(raw.sources) ? [...new Set(raw.sources.map(x => String(x).trim()).filter(Boolean))].slice(0, 60) : [],
    maxChars: Number.isFinite(chars) && chars > 0 ? Math.min(20_000, Math.max(400, Math.round(chars))) : DEFAULT_LONG_MEMORY.maxChars,
  };
}

/** Có nhật ký chung để nhớ: lúc ấy mới chỉ AI tới context_recall thay cho đọc cả nhật ký. */
export const remembersLogs = (config: { longMemory?: Partial<LongMemorySettings> }) => { const { enabled, sources } = resolveLongMemory(config.longMemory); return enabled && sources.length > 0; };

/** Những nhật ký chung mà AI phải nối mục vào, viết đúng như trong cấu hình. */
export const logFiles = (config: { longMemory?: Partial<LongMemorySettings> }) => remembersLogs(config) ? resolveLongMemory(config.longMemory).sources.filter(isLogFile) : [];

const MAX_FILES = 600, MAX_BYTES = 4 * 1024 * 1024;
/** Việc vừa chạy trong nửa giờ qua thì coi là còn đang làm. */
const JOBS = "job:", HOUR = 3_600_000, BUSY_MS = HOUR / 2;
/** Mọi tệp khớp một mẫu. Tên bắt đầu bằng "_" hay "." là chỗ để tạm hay bản sao, chỉ đọc khi mẫu ghi rõ tên ấy. */
export async function expandSource(pattern: string): Promise<string[]> {
  if (!isAbsolute(pattern)) return [];
  const { root } = parse(pattern), parts = pattern.slice(root.length).split(/[\\/]+/).filter(Boolean);
  let paths = [root];
  for (const [i, part] of parts.entries()) {
    if (!part.includes("*")) { paths = paths.map(path => join(path, part)); continue; }
    const named = new RegExp(`^${part.split("*").map(x => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i"), last = i === parts.length - 1;
    const lists = await Promise.all(paths.map(async path => (await readdir(path, { withFileTypes: true }).catch(() => []))
      .filter(x => !/^[._]/.test(x.name) && named.test(x.name) && (last ? !x.isDirectory() : !x.isFile())).map(x => join(path, x.name))));
    paths = lists.flat().sort().slice(0, MAX_FILES);
  }
  return paths;
}
/** Tên để AI biết điều này lấy ở đâu ra. Tệp tên chung chung (NHAT_KY..., README, ghi nhớ) thì lấy tên thư mục. */
export function sourceName(file: string, text: string): string {
  const name = basename(file).replace(/\.[^.]+$/, ""), parent = basename(dirname(file));
  const common = /^(?:nhat_?ky|readme|memory|log|changelog|index|claude|agents|notes?)(?:_|$)/.test(foldText(name).replace(/[^a-z0-9]+/g, "_"));
  return (common || /^\uFEFF?---\r?\n/.test(text)) && parent ? parent : name;
}
/** PowerShell hay ghi tệp chữ theo UTF-16. */
const decode = (bytes: Buffer) => bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString("utf16le") : bytes.toString("utf8");

const two = (n: number) => String(n).padStart(2, "0");
function dateOf(e: MemoryEntry, now: number): string {
  const d = new Date(e.time), year = d.getFullYear() === new Date(now).getFullYear() ? "" : `/${d.getFullYear()}`;
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}${year}${e.clock ? ` ${e.clock}` : ""}`;
}
/** "2026-12-20", "20/12", "hôm qua", "tuần này". */
function sinceTime(text: string, now: number): number {
  const { days: [day], range } = readQuery(text, now);
  if (day) { const year = day.year ?? new Date(now).getFullYear(), at = new Date(year, day.month - 1, day.day).getTime(); return !day.year && at > now ? new Date(year - 1, day.month - 1, day.day).getTime() : at; }
  if (range) return range[0];
  throw new Error("since: ghi một ngày (2026-12-20 hay 20/12) hoặc 'hôm qua', 'tuần này'.");
}
const cut = (text: string, max: number) => text.length <= max ? text : `${text.slice(0, Math.max(text.lastIndexOf(" ", max), max * 0.7)).trim()} …`;
const routineName = (title: string) => plainName(title).replace(/\b(?:\d+h?\d*|luot|lan|sang|trua|chieu|toi|dem|ngay|dinh ky)\b/g, " ").replace(/\s+/g, " ").trim();
const OPEN = /(?<![\p{L}])(?:còn dở|việc dở|còn thiếu|chưa xong|còn lại|đang chờ|con do|viec do|chua xong|dang cho)(?![\p{L}])/iu;

export type RecallInput = { query?: string; id?: string; source?: string; since?: string; limit?: number; maxChars?: number };
export type RecallRow = { id: string; date: string; source: string; title: string; text: string };
export type RecallAnswer = { note?: string; results: RecallRow[] };

export class LongMemory {
  private readonly index = new MemoryIndex();
  private readonly seen = new Map<string, { mtime: number; size: number }>();
  private running: Promise<void> | null = null;
  private checked = 0;
  private skipped: string[] = [];
  private failure = "";
  private usual?: { all: MemoryEntry[]; names: Set<string> };
  private jobs: { stamp: string; due: number; count: number; retry?: number; error?: string } = { stamp: "", due: 0, count: 0 };
  private logs?: LogWords;

  constructor(private readonly settings: () => LongMemorySettings, private readonly knowledgeDir: () => string, private readonly trail?: JobTrail) {}

  get options(): LongMemorySettings { return this.settings(); }
  status() { const error = this.failure || this.jobs.error; return { ...this.index.stats(), files: this.seen.size, jobs: this.jobs.count, skipped: this.skipped, ...(error ? { error } : {}) }; }

  /** Đọc lại những tệp vừa đổi. Nhật ký chỉ thêm ở cuối nên thường chỉ phải tách chữ của đúng mục mới. Không gì đổi thì mất vài mili giây. */
  refresh(force = false): Promise<void> {
    if (this.running) return this.running;
    if (!force && Date.now() - this.checked < 200) return Promise.resolve();
    return this.running = this.load().then(() => { this.failure = ""; }, error => { this.failure = error instanceof Error ? error.message : String(error); })
      .finally(() => { this.running = null; this.checked = Date.now(); });
  }
  /** Ổ đĩa treo thì vẫn trả lời bằng phần đã đọc. */
  private ready(ms: number): Promise<unknown> {
    let timer: NodeJS.Timeout | undefined;
    return Promise.race([this.refresh(), new Promise(done => { timer = setTimeout(done, ms); })]).finally(() => clearTimeout(timer));
  }

  private async load() {
    const home = this.knowledgeDir(), patterns = [...(home ? [join(home, "memory", "*.md"), join(home, "quy_trinh", "*.md")] : []), ...this.settings().sources];
    const files = [...new Set((await Promise.all(patterns.map(expandSource))).flat())].slice(0, MAX_FILES);
    const infos = await Promise.all(files.map(file => stat(file).catch(() => null))), skipped: string[] = [], found = new Set<string>();
    for (const [i, file] of files.entries()) {
      const info = infos[i], had = this.seen.get(file);
      if (!info?.isFile()) continue;
      if (info.size > MAX_BYTES) { skipped.push(file); continue; }
      found.add(file);
      if (had && had.mtime === info.mtimeMs && had.size === info.size) continue;
      const bytes = await readFile(file).catch(() => null);
      if (!bytes) { if (!had) found.delete(file); continue; }
      const text = decode(bytes), known = this.index.file(file);
      const entries = readEntries(file, sourceName(file, text), text, { mtime: info.mtimeMs, reuse: known && new Map(known.map(e => [e.key, e])) });
      for (let at = 0; at < entries.length; at += 20) { this.index.learn(entries.slice(at, at + 20)); await breathe(); }
      this.index.setFile(file, entries); this.logs = undefined;
      this.seen.set(file, { mtime: info.mtimeMs, size: info.size });
    }
    for (const file of [...this.seen.keys()]) if (!found.has(file)) { this.index.dropFile(file); this.seen.delete(file); this.logs = undefined; }
    this.skipped = skipped;
    // Sổ lượt chạy có hỏng thì nhật ký vẫn dùng được, và mười phút sau mới thử lại vì lấy sổ cũ mất vài giây.
    try { await this.loadJobs(); } catch (error) { this.jobs = { ...this.jobs, retry: Date.now() + 600_000, error: error instanceof Error ? error.message : String(error) }; }
  }

  /** Thêm dấu vết của những việc mà nhật ký bỏ sót. Việc còn đang làm thì để yên: lời nhờ của nó khớp mọi câu hỏi về chính nó. */
  private async loadJobs() {
    if (!this.trail || Date.now() < (this.jobs.retry ?? 0)) return;
    const on = this.settings().sources.length > 0, now = Date.now(), stamp = on ? this.trail.stamp() : "off";
    if (this.logs && stamp === this.jobs.stamp && now < this.jobs.due) return;
    const all = on ? await this.trail.jobs() : [], logs = this.logs ??= new LogWords(this.index.all().filter(tellsOfWork));
    const known = new Map((this.index.file(JOBS) ?? []).map(e => [e.key, e])), entries: MemoryEntry[] = [];
    // Nhật ký, trang luật, quy trình: việc nào cũng mở ra đọc, không nói lên việc ấy làm gì.
    const plain = (path: string) => path.replace(/\//g, "\\").toLowerCase(), read = new Set([...this.seen.keys()].map(plain)), home = plain(this.knowledgeDir());
    const common = (path: string) => read.has(plain(path)) || !!home && plain(path).startsWith(home);
    let due = on ? this.trail.due() : Infinity;
    for (const job of all) {
      if (job.logged) continue;
      if (job.last > now - BUSY_MS) { due = Math.min(due, job.last + BUSY_MS); continue; }
      if (!logs.tell(job)) entries.push(jobEntry(job, known, common));
    }
    this.index.setFile(JOBS, entries);
    this.jobs = { stamp: on ? this.trail.stamp() : "off", due, count: entries.length };
  }

  /** Trả lời một câu hỏi, đọc trọn một mục, hoặc kể các mục mới nhất. */
  async recall(input: RecallInput): Promise<RecallAnswer> {
    await this.ready(20_000);
    const now = Date.now(), { maxChars } = this.settings(), limit = input.limit ?? 5;
    if (input.id) return this.read(input.id, input.maxChars ?? 8_000, now);
    const source = input.source?.trim() ? plainName(input.source) : "", since = input.since?.trim() ? sinceTime(input.since, now) : undefined;
    if (source && !this.index.all().some(e => plainName(e.source).includes(source)))
      return { note: `No source named "${input.source}". Sources: ${[...new Set(this.index.all().map(e => e.source))].join(", ")}`, results: [] };
    const lines = [...new Set((input.query ?? "").split(/\s*\n\s*/).filter(Boolean))].slice(0, 5);
    if (!lines.length) return this.recent(source, since, input.limit ?? 8, input.maxChars ?? maxChars, now);
    // Nhiều dòng: dòng nào cùng trỏ về một chỗ là nhiều cách hỏi một điều, còn lại là những câu hỏi riêng, mỗi câu có phần trả lời riêng.
    const entries = this.index.scope({ source, since }), asked: { line: string; looks: Look[] }[] = [];
    for (const line of lines) {
      const look = this.index.look(line, entries, now), same = look && asked.find(a => a.looks.some(other => samePlace(other, look)));
      if (same) same.looks.push(look); else asked.push({ line, looks: look ? [look] : [] });
      if (lines.length > 1) await breathe();
    }
    const room = Math.floor((input.maxChars ?? maxChars * Math.min(3, asked.length)) / asked.length);
    const answers = asked.map(({ line, looks }) => ({ line, ...this.index.answer(looks, { limit, maxChars: room, now }) }));
    const sure = answers.filter(a => a.sure), shown = sure.length ? sure : answers.slice().sort((a, b) => b.coverage - a.coverage).slice(0, 1);
    // Dòng chưa chắc vẫn được đưa một mục gần nhất, đứng sau cùng, và nói rõ là chưa chắc.
    const others = answers.filter(a => !shown.includes(a)), parts = lines.length === 1 && !sure.length ? this.byPart(lines[0], entries, now) : [];
    const none = !sure.length && shown[0].none, hits = together([...none && parts.length ? [] : shown.map(a => a.hits), ...others.map(a => a.none ? [] : a.hits.slice(0, 1)), ...parts.map(a => a.hits)]);
    const absent = answers.some(a => a.missing.length) ? ` Not found anywhere: ${[...new Set(answers.flatMap(a => a.missing))].slice(0, 8).join(", ")}.` : "";
    const retry = "Try other words, one phrasing per line, or pass root for one project's saved chats";
    const names = (list: { line: string }[]) => list.map(a => `"${a.line}"`).join(", "), empty = others.filter(a => a.none || !a.hits.length), weak = others.filter(a => !empty.includes(a));
    const left = [empty.length ? `Nothing about ${names(empty)}.` : "", weak.length ? `Not certain for ${names(weak)}: only the nearest entry, listed last.` : ""].filter(Boolean).join(" ");
    const note = sure.length ? left : parts.length ? `Not certain: no entry covers the whole question, only ${names(parts)}.${absent} ${retry}.` : hits.length && !none ? `Not certain, these may not answer it.${absent} ${retry}.`
      : `Nothing about this in ${this.index.stats().entries} remembered entries${hits.length ? ", the nearest is most likely something else" : ""}.${absent} ${retry}; otherwise say it is not recorded.`;
    return { ...(note ? { note } : {}), results: hits.map(hit => row(hit, now)) };
  }

  /** Một chuỗi từ khóa gom nhiều điều thì không mục nào có đủ cả. Hỏi riêng từng khúc; khúc nào khớp chắc thì lấy một mục đứng đầu. */
  private byPart(line: string, entries: MemoryEntry[], now: number): (MemoryAnswer & { line: string })[] {
    return clausesOf(line, now).flatMap(part => {
      const look = this.index.look(part, entries, now), answer = look && this.index.answer([look], { limit: 1, perEntry: 2, maxChars: 450, now });
      return answer && answer.coverage >= this.index.options.enough ? [{ line: part, ...answer }] : [];
    });
  }

  /**
   * Vài mục khớp chắc với yêu cầu vừa nhận, để AI khỏi phải tự đi đọc nhật ký. Chấm tay 87 mục trên 60 yêu cầu thật: câu quá ngắn
   * ("sửa đi"), bảng kê một lần rồi để đó, và lượt chạy định kỳ ("rà Fanpage 20h43: không có gì mới") là ba nguồn của hầu hết mục thừa.
   */
  async forTask(request: string, shown: ReadonlySet<string> = new Set(), maxChars = 700): Promise<RecallRow[]> {
    await this.ready(1_500);
    const now = Date.now(), query = readQuery(request, now), usual = this.routine();
    if (query.slots.filter(s => s.weight >= 0.5).length < 3) return [];
    const among = (e: MemoryEntry) => e.kind === "log" || e.kind === "job" ? !usual.has(routineName(e.title)) : e.kind === "page" ? LIVING.test(e.file) : basename(dirname(e.file)) !== "quy_trinh" && !shown.has(basename(e.file).replace(/\.[^.]+$/, ""));
    const { hits, sure } = this.index.search(query, { limit: 2, maxChars, perEntry: 2, now, among });
    return sure ? hits.filter(h => h.coverage >= 0.5).map(hit => row(hit, now)) : [];
  }
  /** Tên những việc chạy đi chạy lại: từ ba mục trở lên có cùng tên khi bỏ ngày giờ. */
  private routine(): Set<string> {
    const all = this.index.all();
    if (this.usual?.all !== all) {
      const count = new Map<string, number>();
      for (const e of all) if ((e.kind === "log" || e.kind === "job") && e.title) { const name = routineName(e.title); count.set(name, (count.get(name) ?? 0) + 1); }
      this.usual = { all, names: new Set([...count].flatMap(([name, n]) => name && n >= 3 ? [name] : [])) };
    }
    return this.usual.names;
  }

  private read(ids: string, room: number, now: number): RecallAnswer {
    const wanted = ids.split(/[\s,]+/).filter(Boolean).slice(0, 6), found = wanted.flatMap(id => this.index.get(id) ?? []);
    const absent = wanted.filter(id => !found.some(e => e.id === id));
    return { ...(absent.length ? { note: `No entry ${absent.join(", ")}.` } : {}), results: found.map(e => ({ id: e.id, date: dateOf(e, now), source: e.source, title: e.title,
      ...(e.file ? { path: e.file } : {}), text: cut(e.units.map(u => u.text).join("\n"), Math.floor(room / found.length)) })) };
  }

  private recent(source: string, since: number | undefined, limit: number, room: number, now: number): RecallAnswer {
    const list = this.index.all().filter(e => e.time <= now + 86_400_000 && (source ? plainName(e.source).includes(source) : tellsOfWork(e) || e.kind === "job") && (since === undefined || e.time >= since))
      .sort((a, b) => b.time - a.time || b.line - a.line).slice(0, limit), each = Math.max(120, Math.floor(room / Math.max(1, list.length)) - 60);
    return { ...(list.length ? {} : { note: "No entries." }), results: list.map(e => {
      const open = e.units.find(u => u.told) ?? e.units.find(u => OPEN.test(u.text)), first = e.units[0];
      return { id: e.id, date: dateOf(e, now), source: e.source, title: e.title, text: open && open !== first ? `${cut(first.text, each * 0.45)} // ${cut(open.text, each * 0.55)}` : cut(first.text, each) };
    }) };
  }
}

/** Mục kể về việc đã làm. Một dòng trong sổ lỗi chỉ chép tên việc làm chỗ gặp lỗi, không kể việc ấy ra sao. */
export const tellsOfWork = (e: MemoryEntry) => e.kind === "log" && !(e.row && /so_?loi|error/i.test(basename(e.file)));
/** Giờ trong tiêu đề không bao giờ sớm hơn lúc việc bắt đầu quá 5 phút (404 mục thật, 15/12/2026 đến 01/01/2027): mục ghi trước lúc ấy là của việc khác. */
const EARLY_MS = 10 * 60_000, LATE_MS = 8 * HOUR;
/** Mỗi chữ trong một mục nằm ở những ý nào (-1 là tiêu đề). Chữ có dấu thì so cả dấu: "chân đế" không phải "chân để". Tên tệp và đoạn viết không dấu thì so dạng không dấu, đánh dấu bằng "~". */
type Spoken = { words: Map<string, number[]>; folds: Map<string, number[]>; units: number };
const spoken = new WeakMap<MemoryEntry, Spoken>();
function spokenIn(e: MemoryEntry): Spoken {
  let known = spoken.get(e);
  if (!known) {
    known = { words: new Map(), folds: new Map(), units: e.units.length };
    const put = (map: Map<string, number[]>, word: string, at: number) => { const had = map.get(word); if (!had) map.set(word, [at]); else if (had[had.length - 1] !== at) had.push(at); };
    const parts = [e.title, ...e.units.map(u => u.text)].map(tokenize), plain = isUnaccented(parts.flat());
    parts.forEach((tokens, i) => tokens.forEach(t => { put(known!.words, plain || t.loose ? `~${t.fold}` : t.acc, i - 1); put(known!.folds, t.fold, i - 1); }));
    spoken.set(e, known);
  }
  return known;
}
/** Một mục dài kể nhiều việc thì gom từ cả mục cũng đủ chữ của một việc nó không hề nhắc tới: chữ trong tên việc phải nằm ở tiêu đề hay trong chừng này ý liền nhau. */
const SPAN = 2;
/** Chữ của mọi mục nhật ký, để biết một việc đã được ghi lại chưa. */
export class LogWords {
  private readonly rows: (Spoken & { time: number; clock: boolean })[];
  private readonly count = new Map<string, number>();
  constructor(logs: MemoryEntry[], private readonly span = SPAN) {
    this.rows = logs.map(e => ({ time: e.time, clock: !!e.clock, ...spokenIn(e) })).sort((a, b) => a.time - b.time);
    for (const { folds } of this.rows) for (const w of folds.keys()) this.count.set(w, (this.count.get(w) ?? 0) + 1);
  }
  /** Có mục ghi từ lúc ấy trở đi mang gần đủ chữ trong tên việc, chữ hiếm tính nặng hơn. Thà giữ thừa một dấu vết còn hơn mất một việc. */
  tell({ task, first, last }: Pick<Job, "task" | "first" | "last">): boolean {
    const plain = foldText(task) === task.toLowerCase(), all = new Map(tokenize(task.normalize("NFC")).filter(t => t.fold.length > 1 && !/^[\d@#]/.test(t.fold)).map(t => [plain ? t.fold : t.acc, t.fold]));
    const words = [...all].map(([word, fold]) => ({ word, fold, worth: Math.log(1 + this.rows.length / ((this.count.get(fold) ?? 0) + 0.5)) })), need = words.reduce((n, w) => n + w.worth, 0) * 0.85;
    if (!words.length) return false;
    const day = new Date(first).setHours(0, 0, 0, 0);
    let at = 0, end = this.rows.length;
    while (at < end) { const mid = at + end >> 1; if (this.rows[mid].time < day) at = mid + 1; else end = mid; }
    for (; at < this.rows.length && this.rows[at].time <= last + LATE_MS; at++) {
      const row = this.rows[at];
      // Tiêu đề không ghi giờ thì chỉ biết là cùng ngày.
      if (row.clock && row.time < first - EARLY_MS) continue;
      const found = words.map(w => ({ worth: w.worth, at: plain ? row.folds.get(w.fold) ?? [] : [...row.words.get(w.word) ?? [], ...row.words.get(`~${w.fold}`) ?? []] })).filter(w => w.at.length);
      if (found.reduce((n, w) => n + w.worth, 0) < need) continue;
      for (let from = 0; from < Math.max(1, row.units - this.span + 1); from++) if (found.reduce((n, w) => w.at.some(i => i < 0 || i >= from && i < from + this.span) ? n + w.worth : n, 0) >= need) return true;
    }
    return false;
  }
}

const row = ({ entry, units, alike }: MemoryHit, now: number): RecallRow => ({ id: entry.id, date: dateOf(entry, now), source: entry.source, title: entry.title,
  text: `${units.map(u => u.text).join(" // ")}${alike ? ` (+${alike} similar)` : ""}` });

/** Hai câu hỏi cùng ra một mục thì chỉ kể mục ấy một lần, gộp các ý. */
function together(lists: MemoryHit[][]): MemoryHit[] {
  const hits = new Map<string, MemoryHit>();
  for (const hit of lists.flat()) {
    const had = hits.get(hit.entry.id), units = had ? [...had.units, ...hit.units.filter(u => !had.units.some(x => x.at === u.at))].sort((a, b) => a.at - b.at) : hit.units;
    hits.set(hit.entry.id, { ...(had ?? hit), units });
  }
  return [...hits.values()];
}
