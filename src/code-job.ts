// Script code_run chạy nền: đường truyền cắt một lượt gọi ở khoảng 85 giây, việc dài thì tách khỏi lượt gọi.
// Sổ việc nằm ở cấp module vì mỗi kết nối MCP có một McpServer riêng.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CodeRunEvent, CodeRunResult } from "./code-run.js";
import { redact } from "./security.js";

export const CODE_JOB_LIMITS = {
  timeoutMs: { def: 1_800_000, min: 1_000, max: 7_200_000 },
  maxCalls: { def: 500, min: 1, max: 2_000 },
  maxRunning: 2, logs: 10, listed: 30,
} as const;

export type CodeJobStatus = "dang_chay" | "xong" | "loi" | "qua_gio" | "da_huy" | "bi_ngat";
type Saved = { job_id: string; task: string; trang_thai: CodeJobStatus; bat_dau: string; ket_thuc?: string; boot: string;
  so_lenh: number; lenh_loi: number; logs: string[]; loi?: string; ket_qua?: Record<string, unknown> };
type Live = Saved & { started: number; lastAt: number; step: Map<number, { tool: string; at: number }>; names: string[]; abort: AbortController; images?: unknown[] };

/** images stay in memory only: they are too large for the job file. */
export type CodeJobOutput = { run: CodeRunResult; images?: unknown[]; imageCount?: number; reply?: string };
export type CodeJobStart = { dataDir: string; task: string;
  run: (hooks: { signal: AbortSignal; onEvent: (event: CodeRunEvent) => void }) => Promise<CodeJobOutput> };

const BOOT = randomUUID();
const ID = /^job_\d{8}_\d{6}_[a-f0-9]{6}$/;
const live = new Map<string, Live>();
const inside = new AsyncLocalStorage<true>();

/** Every tool call a job makes runs in here, so a job cannot start another job. */
export const runInsideJob = <T>(fn: () => T): T => inside.run(true, fn);

const folder = (dataDir: string) => join(dataDir, "code-jobs");
const fileOf = (dataDir: string, id: string) => join(folder(dataDir), `${id}.json`);
const running = () => [...live.values()].filter(j => j.trang_thai === "dang_chay");

function save(dataDir: string, job: Live) {
  const { started: _s, lastAt: _l, step: _t, names: _n, abort: _a, images: _i, ...saved } = job;
  mkdirSync(folder(dataDir), { recursive: true });
  const file = fileOf(dataDir, job.job_id), temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(saved, null, 1), "utf8");
  renameSync(temp, file);
}

function localStamp(now: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

function record(job: Live, event: CodeRunEvent) {
  job.lastAt = Date.now();
  if (event.type === "log") { job.logs.push(redact(event.text).slice(0, 500)); if (job.logs.length > CODE_JOB_LIMITS.logs) job.logs.shift(); }
  else if (event.type === "call") { job.so_lenh++; job.names[event.index] = event.name; }
  else if (event.type === "call_start") job.step.set(event.index, { tool: job.names[event.index] ?? "?", at: Date.now() });
  else if (event.type === "call_end") { job.step.delete(event.index); if (!event.ok) job.lenh_loi++; }
}

export function startCodeJob({ dataDir, task, run }: CodeJobStart) {
  if (inside.getStore()) throw new Error("Việc nền không được mở thêm việc nền.");
  const busy = running();
  if (busy.length >= CODE_JOB_LIMITS.maxRunning)
    throw new Error(`Đang có ${busy.length} việc nền (${busy.map(j => `${j.job_id}: ${j.task}`).join("; ")}). Chờ xong hoặc cancel một việc.`);
  const job = newJob(task);
  // Ghi được sổ rồi mới chạy: không có sổ thì sau khi khởi động lại không biết việc bị ngắt.
  save(dataDir, job);
  live.set(job.job_id, job);
  void follow(job, run).then(() => settle(dataDir, job));
  return { job_id: job.job_id, trang_thai: job.trang_thai, task };
}

function newJob(task: string): Live {
  const now = new Date();
  return { job_id: `job_${localStamp(now)}_${randomBytes(3).toString("hex")}`, task, trang_thai: "dang_chay", bat_dau: now.toISOString(),
    boot: BOOT, so_lenh: 0, lenh_loi: 0, logs: [], started: now.getTime(), lastAt: now.getTime(), step: new Map(), names: [], abort: new AbortController() };
}

/** Runs the script and leaves its outcome in the job. Returns the raw output, or the error it threw. */
async function follow(job: Live, run: CodeJobStart["run"]): Promise<{ output?: CodeJobOutput; error?: unknown }> {
    let timeout = false;
    let outcome: { output?: CodeJobOutput; error?: unknown };
    try {
      const output = await run({ signal: job.abort.signal, onEvent: event => { if (event.type === "finish") timeout = event.timeout === true; record(job, event); } });
      const out = output.run;
      const bad = out.calls.filter(c => c.status !== "ok").slice(0, 20);
      const { calls: _calls, logs, ...rest } = out;
      // Việc hỏng giữa chừng: phải biết lệnh nào đã xong để không làm lại lần hai.
      const done: Record<string, number> = {};
      if (!out.ok) for (const c of out.calls) if (c.status === "ok") done[c.name] = (done[c.name] ?? 0) + 1;
      job.ket_qua = { ...rest, logs, ...(bad.length ? { lenh_khong_dat: bad } : {}), ...(Object.keys(done).length ? { lenh_da_xong: done } : {}) };
      if (out.error) job.loi = out.error;
      if (output.images?.length) job.images = output.images;
      job.trang_thai = out.ok ? "xong" : job.abort.signal.aborted ? "da_huy" : timeout ? "qua_gio" : "loi";
      outcome = { output };
    } catch (error) {
      outcome = { error };
      job.trang_thai = "loi";
      job.loi = error instanceof Error ? error.message : String(error);
    }
    job.ket_thuc = new Date().toISOString();
    job.step.clear();
    // Dừng cả lệnh còn dở, ví dụ python_run đang chạy khi việc quá giờ.
    job.abort.abort();
    return outcome;
}

function settle(dataDir: string, job: Live) {
    try { save(dataDir, job); } catch { /* vẫn còn trong bộ nhớ */ }
    const done = [...live.values()].filter(j => j.trang_thai !== "dang_chay");
    for (const old of done.slice(0, Math.max(0, done.length - CODE_JOB_LIMITS.listed))) live.delete(old.job_id);
    for (const old of done.slice(0, -5)) delete old.images;
}

/**
 * Runs the script and answers within afterMs. A script still going by then keeps running as a
 * background job, so nothing it already did is lost or done twice.
 * It is not held to maxRunning: refusing would mean killing work that is half done.
 */
export async function runOrDetach({ dataDir, task, run, afterMs, signal, onDetach }: CodeJobStart & { afterMs: number; signal?: AbortSignal; onDetach?: () => void }):
  Promise<{ output: CodeJobOutput } | { job: ReturnType<typeof view>; ended: Promise<CodeJobOutput> }> {
  const job = newJob(task);
  const cancel = () => job.abort.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  const work = follow(job, run);
  let timer: NodeJS.Timeout | undefined;
  const first = await Promise.race([work, new Promise<null>(done => { timer = setTimeout(() => done(null), afterMs); })]);
  clearTimeout(timer);
  signal?.removeEventListener("abort", cancel);
  if (first) {
    if (first.output) return { output: first.output };
    throw first.error;
  }
  onDetach?.();
  live.set(job.job_id, job);
  try { save(dataDir, job); } catch { /* vẫn theo dõi được trong bộ nhớ */ }
  const ended = work.then(({ output, error }) => { settle(dataDir, job); if (output) return output; throw error; });
  ended.catch(() => undefined);
  return { job: view(job), ended };
}

/** Câu trả lời trọn vẹn của việc nền, đúng như AI đã nhận nếu script xong sớm. null là việc xong rồi nhưng câu trả lời còn đang viết. */
const answers = new Map<string, object | null>();
const answerFile = (dataDir: string, id: string) => join(folder(dataDir), `${id}.answer.json`);

export async function keepJobAnswer(dataDir: string, id: string, answer: Promise<object>) {
  answers.set(id, null);
  const value = await answer;
  answers.set(id, value);
  try {
    const file = answerFile(dataDir, id), temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify(value), "utf8");
    renameSync(temp, file);
    // Đã nằm trên đĩa: bộ nhớ chỉ giữ vài câu mới nhất.
    for (const old of [...answers.keys()].slice(0, -5)) if (answers.get(old)) answers.delete(old);
  } catch { /* vẫn còn trong bộ nhớ */ }
}

export type JobTask = { createdAt: string; lastUpdatedAt: string; statusMessage?: string } &
  ({ status: "working" | "cancelled" } | { status: "completed"; result: object } | { status: "failed"; error: { code: number; message: string } });

/** Việc nền nhìn như một MCP task. Báo lỗi khi không có việc này. */
export async function jobTask(dataDir: string, id: string): Promise<JobTask> {
  const job = await find(dataDir, id);
  const times = { createdAt: job.bat_dau, lastUpdatedAt: job.ket_thuc ?? new Date("lastAt" in job ? job.lastAt : job.bat_dau).toISOString() };
  if (job.trang_thai === "bi_ngat") return { ...times, status: "failed", error: { code: -32603, message: job.loi! } };
  if (job.trang_thai === "da_huy") return { ...times, status: "cancelled" };
  const answer = answers.has(id) ? answers.get(id) : await readFile(answerFile(dataDir, id), "utf8").then(text => JSON.parse(text) as object, () => undefined);
  if (job.trang_thai === "dang_chay" || answer === null) return { ...times, status: "working", statusMessage: `${job.so_lenh} lệnh` };
  return { ...times, status: "completed", result: answer ?? { content: [{ type: "text", text: JSON.stringify(job.ket_qua ?? { loi: job.loi }) }], ...(job.trang_thai === "xong" ? {} : { isError: true }) } };
}

const seconds = (ms: number) => Math.round(ms / 100) / 10;

function view(job: Saved | Live) {
  const now = Date.now();
  const end = job.ket_thuc ? Date.parse(job.ket_thuc) : job.trang_thai === "dang_chay" ? now : NaN;
  const base = { job_id: job.job_id, task: job.task, trang_thai: job.trang_thai, bat_dau: job.bat_dau, ...(job.ket_thuc ? { ket_thuc: job.ket_thuc } : {}),
    ...(Number.isFinite(end) ? { giay: seconds(end - Date.parse(job.bat_dau)) } : {}),
    so_lenh: job.so_lenh, lenh_loi: job.lenh_loi, ...(job.loi ? { loi: job.loi } : {}) };
  if (!("step" in job) || job.trang_thai !== "dang_chay") return base;
  return { ...base, dang_lam: [...job.step.values()].map(s => `${s.tool} (${seconds(now - s.at)} s)`), im_lang_giay: seconds(now - job.lastAt) };
}

async function find(dataDir: string, id: string): Promise<Saved | Live> {
  const found = live.get(id);
  if (found) return found;
  if (!ID.test(id)) throw new Error("job_id sai dạng. Xem op list.");
  let saved: Saved;
  try { saved = JSON.parse(await readFile(fileOf(dataDir, id), "utf8")); } catch { throw new Error(`Không có việc nền ${id}. Xem op list.`); }
  // Tiến trình cũ đã tắt giữa chừng: việc không tự chạy tiếp.
  if (saved.trang_thai === "dang_chay" && saved.boot !== BOOT) return { ...saved, trang_thai: "bi_ngat", loi: "Harness khởi động lại giữa chừng. Đọc lại hiện trạng trước khi chạy lại." };
  return saved;
}

export async function codeJobStatus(dataDir: string, id: string) {
  const job = await find(dataDir, id);
  return { ...view(job), logs: job.logs };
}

export async function codeJobResult(dataDir: string, id: string) {
  const job = await find(dataDir, id);
  return { ...view(job), ...(job.trang_thai === "dang_chay" ? { logs: job.logs } : { ket_qua: job.ket_qua ?? null }) };
}

export const codeJobImages = (id: string) => live.get(id)?.images ?? [];

const FAILED: Partial<Record<CodeJobStatus, string>> = { loi: "JOB_FAILED", qua_gio: "JOB_TIMEOUT", da_huy: "JOB_CANCELLED", bi_ngat: "JOB_INTERRUPTED" };

/** One short wait: the result when the job ends in time, otherwise its progress. */
export async function waitCodeJob(dataDir: string, id: string, maxSeconds: number) {
  const started = Date.now();
  let job = await find(dataDir, id);
  while (job.trang_thai === "dang_chay" && Date.now() - started < maxSeconds * 1000) {
    await new Promise(done => setTimeout(done, Math.min(200, Math.max(1, maxSeconds * 1000 - (Date.now() - started)))));
    job = await find(dataDir, id);
  }
  const code = FAILED[job.trang_thai];
  const done = job.trang_thai !== "dang_chay";
  return { ok: !code, done, ...(code ? { error_code: code, error_message: job.loi ?? code } : {}), ...view(job),
    ...(done ? { ket_qua: job.ket_qua ?? null } : { logs: job.logs }), elapsed_ms: Date.now() - started };
}

export async function cancelCodeJob(dataDir: string, id: string) {
  const job = await find(dataDir, id);
  if (!("abort" in job) || job.trang_thai !== "dang_chay") return { ...view(job), da_huy: false };
  job.abort.abort();
  // Chờ script dừng và đóng tab nó mở, tối đa 10 giây.
  for (let i = 0; i < 100 && (job.trang_thai as CodeJobStatus) === "dang_chay"; i++) await new Promise(done => setTimeout(done, 100));
  return { ...view(job), da_huy: (job.trang_thai as CodeJobStatus) === "da_huy" };
}

export async function listCodeJobs(dataDir: string) {
  const names = (await readdir(folder(dataDir)).catch(() => [] as string[])).filter(n => n.endsWith(".json")).map(n => n.slice(0, -5)).filter(n => ID.test(n));
  const ids = [...new Set([...names, ...live.keys()])].sort().reverse().slice(0, CODE_JOB_LIMITS.listed);
  const jobs = await Promise.all(ids.map(id => find(dataDir, id).then(view, () => null)));
  return { dang_chay: running().length, jobs: jobs.filter(Boolean) };
}
