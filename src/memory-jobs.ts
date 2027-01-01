// 0.43.0: dấu vết của những việc không để lại mục nhật ký nào.
//
// Đếm 14 đến 29/12/2026: 295 việc từ 8 lượt code_run trở lên thì 71 việc (24%) không có mục nào trong mọi nhật ký chung. Trí nhớ chỉ biết
// điều đã ghi, nên hỏi tới những việc ấy là trắng. Sổ lượt chạy vẫn giữ lời nhờ, giờ làm và đường dẫn các tệp: đủ để biết đã làm hôm nào,
// anh dặn gì và tệp nằm đâu. Ở đây gom mỗi việc thành một dòng, không nhờ AI viết gì thêm. Kết quả của việc: memory-seen.ts.
import type { DatabaseSync } from "node:sqlite";
import { setImmediate as breathe } from "node:timers/promises";
import { foldText } from "./brain-rank.js";
import { addSaved, addSeen, claimed, handedMs, leftSomething, linkText, namedLike, nothingSeen, notTheirs, savedBy, type SavedFile, type Seen, type SeenRun } from "./memory-seen.js";
import { isPassing } from "./run-witness.js";

export type Job = {
  task: string; first: number; last: number; runs: number;
  /** Lời người dùng nhờ, nguyên văn như AI đưa vào brain_start. */
  asked: string[];
  /** Tệp nhắc tới trong script và số lượt nhắc, nhiều nhất trước. */
  files: [string, number][];
  /** Chính việc này đã nối một mục vào nhật ký chung. */
  logged: boolean;
  /** Điều Harness thấy trong lúc việc chạy. Việc làm trước 0.44.0 thì không có. */
  seen?: Seen;
};
export type JobRun = SeenRun & { task?: string | null; /** Lời nhờ lấy từ lệnh brain_start đã chạy thật; không có thì tìm trong mã. */ asked?: string };
/** Những tệp ổ đĩa ghi nhận là vừa lưu trong một khoảng giờ. */
export type SavedFiles = (from: number, to: number, limit?: number) => SavedFile[];

/** Nghỉ lâu hơn chừng này rồi mới làm lại thì tính là một việc khác. */
const GAP_MS = 12 * 3_600_000;
/** Chỉ mục tệp ghi nhận chậm hơn ổ đĩa một nhịp. Tệp AI giao trong khung chat thì người dùng tải về sau khi việc đã xong. */
const FLUSH_MS = 4_000, HANDED_MS = 3_600_000, IDLE_MS = 30 * 60_000;
/** Giữa hai lượt, AI có thể chép tệp từ chỗ khác vào máy rồi lượt sau mới gọi tên nó. Tệp trong Downloads thì là của người dùng đưa vào. */
const BETWEEN_MS = 30 * 60_000, HANDED_IN = /\\downloads\\/i;
/** Ba lượt mẫu mà harness-guard chạy sau mỗi lần khởi động. */
const OWN = "thu sau khoi dong";
/** Việc dưới năm lượt là xem thử hay hỏi vặt, trừ khi nó có để lại thứ gì. */
const MIN_RUNS = 5, MAX_JOBS = 3_000;
const MAX_ASKED = 3, MAX_FILES = 12, ASKED_CHARS = 420, SLICE = 2_500;
const keyOf = (task: string) => foldText(task).replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120);

const ASKED = /\byeu_cau\s*[:=]\s*(?:String\.raw\s*)?(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g;
const FILE = /(?<![\p{L}\d])[A-Za-z]:(?:\\\\|[\\/])[^"'`\r\n|<>*?;:]{1,220}?\.(?:docx?|xls[xm]?|pptx?|pdf|mp4|html?|zip|rar|csv|md|dwg|dxf|skp|png|jpe?g|webp)(?![\p{L}\d])/giu;
const APPENDS = /fs_append|Add-Content|-Append\b|open\([^)]*["']a[b+]?["']/, LOG_NAME = /(?<!ghi_)nhat_?ky/i;
/** Script này có nối thêm vào nhật ký chung không. */
export const writesLog = (code: string) => APPENDS.test(code) && LOG_NAME.test(code);
export const isLogFile = (path: string) => LOG_NAME.test(path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1));

/** Có AI gửi script viết chữ có dấu bằng mã: "K\u1ebf ho\u1ea1ch". */
const decoded = (code: string) => code.replace(/\\\\|\\u([0-9a-f]{4})/gi, (all, hex) => hex ? String.fromCharCode(parseInt(hex, 16)) : all).normalize("NFC");
export function asksIn(code: string): string[] {
  return [...decoded(code).matchAll(ASKED)].map(m => m[2].replace(/\\([\s\S])/g, (_, c) => "nrt".includes(c) ? " " : c).replace(/\s+/g, " ").trim()).filter(text => text.length > 3);
}
export function filesIn(code: string): string[] {
  return [...new Set([...decoded(code).matchAll(FILE)].map(m => m[0].replace(/\\\\|\//g, "\\")))].filter(path => !/[${}%]/.test(path) && !isPassing(path));
}

const fresh = (task: string, at: number): Job => ({ task, first: at, last: at, runs: 0, asked: [], files: [], logged: false });
function add(job: Job, run: JobRun, at: number): Job {
  job.last = Math.max(job.last, at); job.runs++;
  for (const text of run.asked ? [run.asked.replace(/\s+/g, " ").trim()] : asksIn(run.code)) {
    const short = text.length > ASKED_CHARS ? `${text.slice(0, ASKED_CHARS)}…` : text;
    if (short && job.asked.length < MAX_ASKED && !job.asked.includes(short)) job.asked.push(short);
  }
  for (const path of filesIn(run.code)) {
    const had = job.files.find(([p]) => p.toLowerCase() === path.toLowerCase());
    if (had) had[1]++; else job.files.push([path, 1]);
  }
  // Tệp vừa đụng tới đứng trước tệp cũ cùng số lượt nhắc.
  job.files = job.files.map((f, i) => ({ f, i })).sort((a, b) => b.f[1] - a.f[1] || b.i - a.i).slice(0, MAX_FILES).map(x => x.f);
  job.logged ||= writesLog(run.code);
  if (job.seen) addSeen(job.seen, run, at);
  return job;
}

type Row = { id: number; task: string; first: number; last: number; runs: number; asked: string; files: string; logged: number; seen: string; settled: number };
const jobOf = (r: Row): Job => ({ task: r.task, first: r.first, last: r.last, runs: r.runs, asked: JSON.parse(r.asked), files: JSON.parse(r.files), logged: r.logged === 1, ...(r.seen ? { seen: JSON.parse(r.seen) } : {}) });

/** Mỗi lần ghi thêm một nấc, để biết khi nào phải đọc lại. */
const opened = new WeakMap<DatabaseSync, { edits: number }>();
function open(db: DatabaseSync): { edits: number } {
  let state = opened.get(db);
  if (state) return state;
  db.exec(`CREATE TABLE IF NOT EXISTS memory_jobs(id INTEGER PRIMARY KEY, key TEXT NOT NULL, task TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL,
    runs INTEGER NOT NULL, asked TEXT NOT NULL, files TEXT NOT NULL, logged INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_memory_jobs_key ON memory_jobs(key, last)`);
  // 0.44.0. settled = 1: đã qua lúc tìm tệp giao sau khi xong. made = 1: việc có để lại gì, dù chỉ một hai lượt.
  const has = new Set((db.prepare("PRAGMA table_info(memory_jobs)").all() as { name: string }[]).map(c => c.name));
  if (!has.has("seen")) db.exec("ALTER TABLE memory_jobs ADD COLUMN seen TEXT NOT NULL DEFAULT ''; ALTER TABLE memory_jobs ADD COLUMN settled INTEGER NOT NULL DEFAULT 1; ALTER TABLE memory_jobs ADD COLUMN made INTEGER NOT NULL DEFAULT 0");
  opened.set(db, state = { edits: 0 });
  return state;
}
/** Dòng có `key` rỗng là dấu đã lấy xong các lượt chạy từ trước khi có bảng này. */
const filled = (db: DatabaseSync) => { open(db); return !!db.prepare("SELECT 1 FROM memory_jobs WHERE key = '' LIMIT 1").get(); };
const insert = (db: DatabaseSync, key: string, j: Job) => Number(db.prepare("INSERT INTO memory_jobs(key,task,first,last,runs,asked,files,logged,seen,settled,made) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
  .run(key, j.task, j.first, j.last, j.runs, JSON.stringify(j.asked), JSON.stringify(j.files), j.logged ? 1 : 0, "", 1, 0).lastInsertRowid);
const keepSeen = (db: DatabaseSync, id: number, seen: Seen | undefined, { settled = false, logged = false } = {}) => {
  const kept = logged && seen ? claimed(seen) : seen;
  db.prepare("UPDATE memory_jobs SET seen = ?, settled = ?, made = ? WHERE id = ?").run(kept ? JSON.stringify(kept) : "", settled || logged || !kept ? 1 : 0, !logged && leftSomething(kept) ? 1 : 0, id);
  open(db).edits++;
};

/** Script JS chỉ chạm tới ổ đĩa qua lệnh nó gọi: lệnh nào cũng chỉ đọc thì lượt ấy không tự lưu tệp nào. Python và PowerShell thì ghi thẳng được. */
export const onlyReads = (lang: string | undefined, calls: { name: string }[], tools: Record<string, { annotations?: { readOnlyHint?: boolean } } | undefined>): boolean =>
  (!lang || lang === "js") && calls.every(call => tools[call.name]?.annotations?.readOnlyHint === true);
/**
 * Một lượt code_run vừa xong. Chưa lấy xong sổ cũ thì thôi: phần ấy đọc thẳng từ sổ, kể cả lượt này.
 * `from` là lúc lượt ấy bắt đầu: tệp nào lưu từ lúc ấy mà script hay kết quả nhắc tới thì ghi vào sau vài giây, khi chỉ mục tệp đã kịp thấy.
 */
export function noteJob(db: DatabaseSync, run: JobRun, now = Date.now(), files?: { saved: SavedFiles; from: number; /** Lượt này chỉ gọi công cụ đọc. */ reads?: boolean; waitMs?: number }): Promise<void> | undefined {
  const key = keyOf(run.task ?? "");
  if (key.length < 6 || key === OWN || !filled(db)) return;
  const had = db.prepare("SELECT * FROM memory_jobs WHERE key = ? AND last > ? ORDER BY last DESC LIMIT 1").get(key, now - GAP_MS) as Row | undefined;
  // Việc đang dở lúc lên 0.44.0 thì từ đây trở đi mới thấy, vẫn giữ được kết quả các lượt cuối.
  const j = add({ seen: nothingSeen(), ...(had ? jobOf(had) : fresh(run.task!.trim(), now)) }, run, now), id = had ? had.id : insert(db, key, j);
  if (had) db.prepare("UPDATE memory_jobs SET last = ?, runs = ?, asked = ?, files = ?, logged = ? WHERE id = ?").run(j.last, j.runs, JSON.stringify(j.asked), JSON.stringify(j.files), j.logged ? 1 : 0, id);
  keepSeen(db, id, j.seen, { logged: j.logged });
  if (!files) return;
  const link = linkText(run.code, run.run?.value), named = linkText(run.code, undefined), began = files.from - 1_000, since = had ? Math.min(began, Math.max(had.last, began - BETWEEN_MS)) : began;
  const find = () => {
    // Lượt chỉ đọc không tự lưu được tệp nào: tệp hiện ra đúng lúc ấy phải được gọi tên trong mã mới tính, không thì là của việc chạy cùng lúc.
    const own = files.reads ? Infinity : began, all = files.saved(since, now + FLUSH_MS / 2, 800), during = all.filter(f => f.t >= own), before = all.filter(f => f.t < own && !HANDED_IN.test(f.path));
    addFiles(db, id, [...savedBy(during, link), ...savedBy(before, named, true)]);
  };
  return new Promise(done => { setTimeout(() => { try { find(); } catch { /* Thiếu một tệp còn hơn hỏng lượt chạy. */ } done(); }, files.waitMs ?? FLUSH_MS).unref(); });
}
function addFiles(db: DatabaseSync, id: number, files: SavedFile[]): void {
  if (!files.length) return;
  const row = db.prepare("SELECT * FROM memory_jobs WHERE id = ?").get(id) as Row | undefined;
  if (row?.seen) keepSeen(db, id, addSaved(JSON.parse(row.seen), files), { settled: row.settled === 1, logged: row.logged === 1 });
}
/** Việc nghỉ được nửa giờ: tìm tệp mang tên nó, lưu trong lúc làm hay ngay sau đó, mà không phải của việc khác. Quá một giờ thì thôi tìm. */
function settle(db: DatabaseSync, saved: SavedFiles | undefined, now: number): void {
  const holders = db.prepare("SELECT seen FROM memory_jobs WHERE id <> ? AND instr(seen, ?) > 0");
  const taken = (id: number, path: string) => (holders.all(id, JSON.stringify(path).slice(1, -1)) as { seen: string }[]).some(row => { const seen = JSON.parse(row.seen) as Seen; return seen.saved.some(([p, , loose]) => p === path && !loose) || seen.did.some(([effect]) => effect.includes(path)); });
  const beside = db.prepare("SELECT seen FROM memory_jobs WHERE id <> ? AND first < ? AND last > ? AND seen <> ''");
  for (const row of db.prepare("SELECT * FROM memory_jobs WHERE settled = 0 AND last < ? ORDER BY last DESC LIMIT 60").all(now - IDLE_MS) as Row[]) {
    const like = saved ? namedLike(row.task, saved(row.first, row.last + handedMs(row.task))).filter(({ path }) => !taken(row.id, path)).map(({ path, t }): [string, number] => [path, t]) : [];
    const had = row.seen || JSON.stringify(nothingSeen()), mine = notTheirs(row.task, JSON.parse(had), (beside.all(row.id, row.last + IDLE_MS, row.first - IDLE_MS) as { seen: string }[]).map(other => JSON.parse(other.seen))), seen = like.length ? { ...mine, like } : mine;
    if (row.last < now - HANDED_MS) keepSeen(db, row.id, row.runs >= MIN_RUNS || leftSomething(seen) ? seen : undefined, { settled: true });
    else if (JSON.stringify(seen) !== had) keepSeen(db, row.id, seen);
  }
}

/** Lần đầu: lấy từ sổ lượt chạy đã có, từng khúc nhỏ để máy không phải đứng chờ. Khúc cuối và lúc ghi nằm liền nhau nên không sót lượt nào. */
async function fill(db: DatabaseSync): Promise<void> {
  const jobs: { key: string; job: Job }[] = [], current = new Map<string, Job>();
  const rows = db.prepare("SELECT at, detail FROM audit WHERE id > ? AND id <= ? AND action = 'code_run' ORDER BY id");
  const top = () => (db.prepare("SELECT MAX(id) id FROM audit").get() as { id: number | null }).id ?? 0;
  for (let from = 0; ; from += SLICE) {
    for (const { at, detail } of rows.all(from, from + SLICE) as { at: string; detail: string }[]) {
      let run: { task?: unknown; code?: unknown }; try { run = JSON.parse(detail); } catch { continue; }
      if (typeof run.task !== "string" || typeof run.code !== "string") continue;
      const key = keyOf(run.task), time = Date.parse(at);
      if (key.length < 6 || !Number.isFinite(time)) continue;
      let job = current.get(key);
      if (!job || time - job.last > GAP_MS) { job = fresh(run.task.trim(), time); current.set(key, job); jobs.push({ key, job }); }
      add(job, { code: run.code }, time);
    }
    if (from + SLICE >= top()) break;
    await breathe();
  }
  db.exec("BEGIN");
  try { for (const { key, job } of jobs) insert(db, key, job); insert(db, "", fresh("", 0)); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
}

export type JobTrail = { stamp(): string; /** Những việc đáng nhớ, cũ trước mới sau. */ jobs(): Promise<Job[]>; /** Lúc nào phải tìm lại tệp giao sau khi xong. */ due(): number };
export function jobTrail(db: DatabaseSync, saved?: () => SavedFiles | undefined): JobTrail {
  let filling: Promise<void> | undefined;
  return {
    stamp() { const { edits } = open(db), s = db.prepare("SELECT COUNT(*) n, MAX(last) last, SUM(runs) runs FROM memory_jobs").get() as Record<string, number>; return `${s.n}|${s.last}|${s.runs}|${edits}`; },
    due() { open(db); const { last } = db.prepare("SELECT MIN(last) last FROM memory_jobs WHERE settled = 0").get() as { last: number | null }; return last === null ? Infinity : last + HANDED_MS + 1; },
    async jobs() {
      if (!filled(db)) await (filling ??= fill(db).finally(() => { filling = undefined; }));
      try { settle(db, saved?.(), Date.now()); } catch { /* Chỉ mục tệp hỏng thì vẫn còn điều đã thấy. */ }
      return (db.prepare("SELECT * FROM memory_jobs WHERE key NOT IN ('', ?) AND (runs >= ? OR made = 1) ORDER BY last DESC LIMIT ?").all(OWN, MIN_RUNS, MAX_JOBS) as Row[]).map(jobOf).sort((a, b) => a.first - b.first);
    },
  };
}
