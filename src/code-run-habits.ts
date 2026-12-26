// 0.42.4: việc cùng tên đã chạy những ngày nào, và những ngày ấy gọi script có sẵn nào.
//
// Đếm ngày 26/12/2026: 35 việc lặp lại từ hai ngày trở lên chiếm 38% số lượt code_run, phần lớn viết lại mã từ đầu mỗi lần, vì AI chỉ thấy
// tên của các script có sẵn. Đem chữ của yêu cầu so với ghi chú của script thì chỉ nhầm nhiều, mà chỉ nhầm còn hại hơn không chỉ
// (SkillRSI, arXiv 2612.07398: kết quả tệ đi 13 đến 17 điểm). Nên ở đây chỉ kể script mà chính việc ấy đã dùng thật.
import type { DatabaseSync } from "node:sqlite";
import { foldText } from "./brain-rank.js";
import type { CodeRunResult } from "./code-run.js";
import { tipOnce } from "./code-run-hints.js";
import { describeScript, readSavedScript, savedScriptNames } from "./code-run-scripts.js";

const KEPT_DAYS = 120, AUDIT_ROWS = 250_000;
/** Việc đáng nhắc lưu: đã làm từ hai ngày trước hôm nay trở lên, và đủ nhiều lượt. */
const MIN_DAYS = 2, MIN_RUNS = 10;
/** Script đáng lưu: đủ dài để gõ lại là tốn, và có làm việc chứ không chỉ xem một thứ. */
const MIN_CHARS = 600, MIN_CALLS = 3;

/** Tên việc bỏ dấu và số: "Rà Fanpage 25/12" với "rà fanpage 26/12" là một việc. */
export const taskKey = (task = "") => foldText(task).replace(/[^a-z]+/g, " ").trim().slice(0, 80);
const dayOf = (at: number) => { const d = new Date(at), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const scriptCalls = (code: string) => [...new Set([...code.matchAll(/(?<![\w$.])scripts\s*\.\s*([a-z0-9][a-z0-9_]+)\s*\(/g)].map(m => m[1]))].filter(name => name !== "list" && name !== "save");

const ready = new WeakSet<DatabaseSync>();
function open(db: DatabaseSync, now: number): void {
  if (ready.has(db)) return;
  db.exec("CREATE TABLE IF NOT EXISTS code_run_habits(task TEXT NOT NULL, day TEXT NOT NULL, script TEXT NOT NULL, runs INTEGER NOT NULL, PRIMARY KEY(task,day,script)) WITHOUT ROWID");
  ready.add(db);
  db.prepare("DELETE FROM code_run_habits WHERE day < ?").run(dayOf(now - KEPT_DAYS * 86_400_000));
  if (!db.prepare("SELECT 1 FROM code_run_habits LIMIT 1").get()) try { fromAudit(db); } catch { /* Sổ cũ không đọc được thì đếm từ hôm nay. */ }
}

/** Lần đầu có bảng thì lấy luôn từ sổ ghi lượt chạy, khỏi chờ vài ngày mới biết việc nào lặp lại. */
function fromAudit(db: DatabaseSync): void {
  const rows = "FROM audit WHERE id > (SELECT MAX(id) FROM audit) - ? AND action = 'code_run' AND json_valid(detail)";
  const old = db.prepare(`SELECT json_extract(detail,'$.task') task, date(at,'localtime') day, COUNT(*) runs, NULL code ${rows} GROUP BY 1, 2
    UNION ALL SELECT json_extract(detail,'$.task'), date(at,'localtime'), 1, json_extract(detail,'$.code') ${rows} AND instr(detail,'scripts.') > 0`)
    .all(AUDIT_ROWS, AUDIT_ROWS) as Array<{ task: string | null; day: string; runs: number; code: string | null }>;
  db.exec("BEGIN");
  try {
    for (const { task, day, runs, code } of old) for (const script of code === null ? [""] : scriptCalls(code)) add(db, taskKey(task ?? ""), day, script, runs);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

function add(db: DatabaseSync, task: string, day: string, script: string, runs: number) {
  if (task.length < 6) return;
  db.prepare("INSERT INTO code_run_habits(task,day,script,runs) VALUES(?,?,?,?) ON CONFLICT(task,day,script) DO UPDATE SET runs = runs + excluded.runs").run(task, day, script, runs);
}

/** Một lượt vừa xong của việc này, kèm những script có sẵn nó đã gọi hay vừa lưu. */
export function noteRun(db: DatabaseSync, task: string | undefined, scripts: Iterable<string>, now = Date.now()): void {
  open(db, now);
  for (const script of ["", ...[...scripts].filter(name => !name.startsWith("_"))]) add(db, taskKey(task), dayOf(now), script, 1);
}

/** AI đặt tên việc mỗi lần một khác: "Tìm khách nhóm Facebook sáng", "... tối". Đếm trên sổ thật: chung từ hai phần ba số chữ thì cả 32 cặp đều là một việc. */
function sameJob(a: string, b: string): boolean {
  const x = new Set(a.split(" ")), y = new Set(b.split(" ")), both = [...x].filter(word => y.has(word)).length;
  return both >= 3 && both * 3 >= (x.size + y.size - both) * 2;
}

/** `days`, `runs`: trước hôm nay. `scripts`: gần đây nhất trước. Tên dài hơn tên kia vài chữ vẫn là một việc: "Tìm khách nhóm Facebook tối". */
export function habitOf(db: DatabaseSync, task: string | undefined, now = Date.now()): { days: number; runs: number; scripts: string[] } {
  open(db, now);
  const key = taskKey(task), today = dayOf(now), words = key.split(" "), long = words.length >= 3;
  const shorter = words.map((_word, n) => words.slice(0, n + 1).join(" ")).slice(2, -1);
  const same = `(task IN (?${",?".repeat(shorter.length)})${long ? " OR (task > ? AND task < ?)" : ""})`, names = [key, ...shorter, ...(long ? [`${key} `, `${key}!`] : [])];
  const past = db.prepare(`SELECT day, runs FROM code_run_habits WHERE ${same} AND script = '' AND day < ?`).all(...names, today) as Array<{ day: string; runs: number }>;
  // Script thì cả những việc đặt tên hơi khác: bảng này chỉ có vài trăm dòng mang tên script.
  const used = db.prepare(`SELECT task, script, ${same} same FROM code_run_habits WHERE script <> '' ORDER BY same DESC, day DESC, runs DESC`).all(...names) as Array<{ task: string; script: string; same: number }>;
  return { days: new Set(past.map(r => r.day)).size, runs: past.reduce((n, r) => n + r.runs, 0), scripts: [...new Set(used.filter(r => r.same || sameJob(key, r.task)).map(r => r.script))] };
}

/**
 * Lệnh có sẵn mà chính việc này từng dùng, nói ngay sau lượt chạy đầu và kèm luôn cách gọi. Đo 26/12/2026: lời mách cũ chỉ có tên và đứng sau
 * những lời mách khác, tới lượt thứ ba AI mới thấy, rồi mất thêm hai lượt đi đọc cách gọi.
 */
export async function commandTip(db: DatabaseSync, scriptsDir: string, key: string, input: { code: string; task?: string }, run: CodeRunResult, now = Date.now()): Promise<string | null> {
  if (!taskKey(input.task) || scriptCalls(input.code).length) return null;
  const kept = new Set(savedScriptNames(scriptsDir)), [name, ...others] = habitOf(db, input.task, now).scripts.filter(script => kept.has(script)).slice(0, 4);
  if (!name) return null;
  const { goi, notes } = describeScript(name, await readSavedScript(scriptsDir, name));
  // Script vừa gọi scripts.list() và đã thấy đủ rồi thì khỏi chép lại.
  const told = /\bscripts\s*\.\s*list\s*\(/.test(input.code) && JSON.stringify(run.value ?? "").includes(JSON.stringify(notes).slice(1, -1));
  const how = told ? `Call it: scripts.${name}(…).` : `Call it: ${goi ?? `scripts.${name}(…)`}. ${notes}`;
  return tipOnce(key, "habit", `This task has used a saved script before, ${name}: do not write that part again. ${how}${others.length ? ` Also used: ${others.join(", ")} (scripts.list('name') tells how).` : ""}`, now);
}

/** Việc lặp lại nhiều ngày mà chưa có lệnh nào: nhắc lưu, mỗi chat một lần. */
export function habitTip(db: DatabaseSync, key: string, input: { code: string; task?: string }, run: CodeRunResult, now = Date.now()): string | null {
  if (!run.ok || !taskKey(input.task) || input.code.length < MIN_CHARS || run.callCount < MIN_CALLS || /\bscripts\s*\.\s*save\s*\(/.test(input.code)) return null;
  const { days, runs } = habitOf(db, input.task, now);
  if (days < MIN_DAYS || runs < MIN_RUNS) return null;
  return tipOnce(key, "keep", `This task already ran on ${days} earlier days (${runs} scripts). Once you have checked what this script did, keep it without retyping it: await scripts.save('ten_viec', {ghi_chu:'What it does. What it returns.', tham_so:{khach:'Công ty A', lap_dat:true}}). tham_so holds the values of this run that change next time. Then the whole job is one call: scripts.ten_viec({khach:'…', lap_dat:false}).`, now);
}
