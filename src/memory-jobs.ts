// 0.43.0: dấu vết của những việc không để lại mục nhật ký nào.
//
// Đếm 14 đến 29/12/2026: 295 việc từ 8 lượt code_run trở lên thì 71 việc (24%) không có mục nào trong mọi nhật ký chung. Trí nhớ chỉ biết
// điều đã ghi, nên hỏi tới những việc ấy là trắng. Sổ lượt chạy vẫn giữ lời nhờ, giờ làm và đường dẫn các tệp: đủ để biết đã làm hôm nào,
// anh dặn gì và tệp nằm đâu. Ở đây gom mỗi việc thành một dòng, không nhờ AI viết gì thêm.
import type { DatabaseSync } from "node:sqlite";
import { setImmediate as breathe } from "node:timers/promises";
import { foldText } from "./brain-rank.js";

export type Job = {
  task: string; first: number; last: number; runs: number;
  /** Lời người dùng nhờ, nguyên văn như AI đưa vào brain_start. */
  asked: string[];
  /** Tệp nhắc tới trong script và số lượt nhắc, nhiều nhất trước. */
  files: [string, number][];
  /** Chính việc này đã nối một mục vào nhật ký chung. */
  logged: boolean;
};
export type JobRun = { task?: string | null; code: string; /** Lời nhờ lấy từ lệnh brain_start đã chạy thật; không có thì tìm trong mã. */ asked?: string };

/** Nghỉ lâu hơn chừng này rồi mới làm lại thì tính là một việc khác. */
const GAP_MS = 12 * 3_600_000;
const MAX_ASKED = 3, MAX_FILES = 12, ASKED_CHARS = 420, SLICE = 2_500;
const keyOf = (task: string) => foldText(task).replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120);

const ASKED = /\byeu_cau\s*[:=]\s*(?:String\.raw\s*)?(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g;
const FILE = /(?<![\p{L}\d])[A-Za-z]:(?:\\\\|[\\/])[^"'`\r\n|<>*?;:]{1,220}?\.(?:docx?|xls[xm]?|pptx?|pdf|mp4|html?|zip|rar|csv|md|dwg|dxf|skp|png|jpe?g|webp)(?![\p{L}\d])/giu;
/** Chỗ để tạm, bản sao, thư mục của máy, đường dẫn còn chừa chỗ điền: không phải thứ người dùng cần tìm lại. */
const PASSING = /[\\](?:[^\\]*tmp[^\\]*|_?temp[^\\]*|appdata|scratchpad|node_modules|backups?|\.[^\\]+)[\\]|[${}%]|(?:nhat_?ky|so_loi)[^\\]*$/i;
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
  return [...new Set([...decoded(code).matchAll(FILE)].map(m => m[0].replace(/\\\\|\//g, "\\")))].filter(path => !PASSING.test(path));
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
  return job;
}

type Row = { id: number; task: string; first: number; last: number; runs: number; asked: string; files: string; logged: number };
const jobOf = (r: Row): Job => ({ task: r.task, first: r.first, last: r.last, runs: r.runs, asked: JSON.parse(r.asked), files: JSON.parse(r.files), logged: r.logged === 1 });

const opened = new WeakSet<DatabaseSync>();
function open(db: DatabaseSync): void {
  if (opened.has(db)) return;
  db.exec(`CREATE TABLE IF NOT EXISTS memory_jobs(id INTEGER PRIMARY KEY, key TEXT NOT NULL, task TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL,
    runs INTEGER NOT NULL, asked TEXT NOT NULL, files TEXT NOT NULL, logged INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_memory_jobs_key ON memory_jobs(key, last)`);
  opened.add(db);
}
/** Dòng có `key` rỗng là dấu đã lấy xong các lượt chạy từ trước khi có bảng này. */
const filled = (db: DatabaseSync) => { open(db); return !!db.prepare("SELECT 1 FROM memory_jobs WHERE key = '' LIMIT 1").get(); };
const insert = (db: DatabaseSync, key: string, j: Job) => db.prepare("INSERT INTO memory_jobs(key,task,first,last,runs,asked,files,logged) VALUES(?,?,?,?,?,?,?,?)")
  .run(key, j.task, j.first, j.last, j.runs, JSON.stringify(j.asked), JSON.stringify(j.files), j.logged ? 1 : 0);

/** Một lượt code_run vừa xong. Chưa lấy xong sổ cũ thì thôi: phần ấy đọc thẳng từ sổ, kể cả lượt này. */
export function noteJob(db: DatabaseSync, run: JobRun, now = Date.now()): void {
  const key = keyOf(run.task ?? "");
  if (key.length < 6 || !filled(db)) return;
  const had = db.prepare("SELECT * FROM memory_jobs WHERE key = ? AND last > ? ORDER BY last DESC LIMIT 1").get(key, now - GAP_MS) as Row | undefined;
  if (!had) { insert(db, key, add(fresh(run.task!.trim(), now), run, now)); return; }
  const j = add(jobOf(had), run, now);
  db.prepare("UPDATE memory_jobs SET last = ?, runs = ?, asked = ?, files = ?, logged = ? WHERE id = ?").run(j.last, j.runs, JSON.stringify(j.asked), JSON.stringify(j.files), j.logged ? 1 : 0, had.id);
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

export type JobTrail = { stamp(): string; jobs(): Promise<Job[]> };
export function jobTrail(db: DatabaseSync): JobTrail {
  let filling: Promise<void> | undefined;
  return {
    stamp() { open(db); const s = db.prepare("SELECT COUNT(*) n, MAX(last) last, SUM(runs) runs FROM memory_jobs").get() as Record<string, number>; return `${s.n}|${s.last}|${s.runs}`; },
    async jobs() {
      if (!filled(db)) await (filling ??= fill(db).finally(() => { filling = undefined; }));
      return (db.prepare("SELECT * FROM memory_jobs WHERE key <> '' AND runs >= 3 ORDER BY first").all() as Row[]).map(jobOf);
    },
  };
}
