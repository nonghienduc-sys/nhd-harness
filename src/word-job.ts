// Việc Word chạy nền: mỗi việc một WINWORD riêng, có hạn giờ, chỉ diệt đúng PID của việc đó.
// word_job.ps1 điều khiển Word và ghi PID ra tệp trạng thái; hạn giờ do Node giữ vì COM có thể treo hẳn.
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DocToolError, runDocTool } from "./doc-python.js";
import { safeProcessEnvironment } from "./terminal.js";
import { wordJobPids } from "./word-cleanup.js";

export const WORD_JOB_LIMITS = { timeoutS: { def: 90, min: 5, max: 600 }, maxRunning: 2, maxWaitS: 45, maxKept: 100 } as const;
export const WORD_INPUTS = [".docx", ".doc", ".dotx", ".rtf", ".odt"];

type JobStatus = "queued" | "running" | "done" | "failed" | "killed";
type WordOwner = { pid: number; startedAt: string };
export type WordJobView = {
  ok: boolean; job_id: string; op: string; status: JobStatus; step: string; elapsed_ms: number;
  error_code?: string; error_message?: string; [key: string]: unknown;
};
type Job = {
  id: string; op: string; status: JobStatus; step: string; createdAt: number; endedAt?: number; deadline: number; timeoutMs: number;
  dir: string; word?: WordOwner; result?: Record<string, unknown>; error?: { code: string; message: string; extra: Record<string, unknown> };
  stop: AbortController; finished: Promise<void>;
};
export type WordStep = { do: string; [key: string]: unknown };
export type WordRun = { status: string; data: any };
export type JobControl = {
  /** ASCII-only working folder, removed when the job ends. */
  dir: string;
  step(name: string): void;
  word(steps: WordStep[], input?: string): Promise<any>;
  python(action: string, input: Record<string, unknown>): Promise<any>;
  /** Copies a user file into the job folder under an ASCII name, without its Zone.Identifier mark. */
  take(path: string, name?: string): string;
  /** Moves a result to the user's path; a taken name becomes name_v2. */
  give(from: string, to: string): string;
};

const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const script = () => resolve(process.cwd(), "office", "word_job.ps1");
const psArgs = (...args: string[]) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script(), ...args];

export function freePath(path: string): string {
  const ext = extname(path), stem = path.slice(0, path.length - ext.length);
  let out = path;
  for (let n = 2; existsSync(out); n++) out = `${stem}_v${n}${ext}`;
  return out;
}

/** Byte copy: copyFile would carry the "downloaded from the internet" stream along. */
export function copyBytes(from: string, to: string, flag: "w" | "wx" = "w") {
  const bytes = readFileSync(from);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes, { flag });
  if (statSync(to).size !== bytes.length) throw new DocToolError("WRITE_INCOMPLETE", `Ghi chưa đủ byte: ${to}`);
}

function alive(pid: number) { try { process.kill(pid, 0); return true; } catch (error: any) { return error?.code === "EPERM"; } }

/** The script checks process name and start time again before it kills, so a reused PID is safe. */
async function killWord(owner: WordOwner): Promise<boolean> {
  return await new Promise(done => execFile("powershell.exe", psArgs("-KillPid", String(owner.pid), "-KillStartedAt", owner.startedAt), { windowsHide: true, timeout: 20_000 },
    (_error, stdout) => done(String(stdout).includes("killed"))));
}

export class WordJobs {
  private jobs = new Map<string, Job>();
  private running = 0;
  private waiting: (() => void)[] = [];

  constructor(readonly options: { tempDir: string; dataDir: string; python?: string; soffice?: string }) {}

  private record(job: Job) { return join(this.options.dataDir, "word-jobs", job.id + ".json"); }

  /** A server that died mid-job leaves its Word behind; its record names the PID and start time to clean. */
  async recover(): Promise<number> {
    const dir = join(this.options.dataDir, "word-jobs");
    let cleaned = 0;
    for (const name of existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith(".json")) : []) {
      const file = join(dir, name);
      let saved: any;
      try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
      if (this.jobs.has(saved.id) || (saved.serverPid !== process.pid && alive(saved.serverPid))) continue;
      if (saved.pid && await killWord({ pid: saved.pid, startedAt: saved.startedAt })) cleaned++;
      rmSync(file, { force: true });
      if (/^job_w[0-9a-f]+$/.test(basename(String(saved.dir)))) rmSync(saved.dir, { recursive: true, force: true });
    }
    return cleaned;
  }

  start(op: string, timeoutS: number | undefined, body: (ctl: JobControl) => Promise<Record<string, unknown>>): WordJobView {
    const l = WORD_JOB_LIMITS.timeoutS;
    const id = "w" + randomBytes(5).toString("hex");
    const timeoutMs = Math.min(l.max, Math.max(l.min, timeoutS ?? l.def)) * 1000;
    const job: Job = { id, op, status: "queued", step: "Queued", createdAt: Date.now(), deadline: 0, timeoutMs, dir: join(this.options.tempDir, "job_" + id), stop: new AbortController(), finished: Promise.resolve() };
    this.jobs.set(id, job);
    for (const old of [...this.jobs.values()].filter(j => j.endedAt).slice(0, Math.max(0, this.jobs.size - WORD_JOB_LIMITS.maxKept))) this.jobs.delete(old.id);
    job.finished = this.run(job, body);
    return this.view(job);
  }

  private async run(job: Job, body: (ctl: JobControl) => Promise<Record<string, unknown>>) {
    if (this.running >= WORD_JOB_LIMITS.maxRunning) await new Promise<void>(go => this.waiting.push(go));
    else this.running++;
    let timer: NodeJS.Timeout | undefined;
    try {
      if (job.stop.signal.aborted) throw this.stopError(job);
      job.status = "running"; job.step = "Prepare"; job.deadline = Date.now() + job.timeoutMs;
      timer = setTimeout(() => job.stop.abort("timeout"), job.timeoutMs);
      mkdirSync(job.dir, { recursive: true });
      job.result = await body(this.control(job));
      job.status = "done"; job.step = "Done";
    } catch (error: any) {
      const known = error instanceof DocToolError && error.code !== "CANCELLED" ? error : job.stop.signal.aborted ? this.stopError(job) : null;
      job.error = known ? { code: known.code, message: known.message, extra: known.extra }
        : { code: error?.code === "EBUSY" || error?.code === "EPERM" ? "FILE_LOCKED" : error?.code === "ENOENT" ? "FILE_NOT_FOUND" : "WORD_JOB_FAILED", message: String(error?.message ?? error), extra: {} };
      job.status = job.error.code === "WORD_KILLED" ? "killed" : "failed";
    } finally {
      clearTimeout(timer);
      job.endedAt = Date.now();
      try { rmSync(job.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* dọn ở lần recover sau */ }
      rmSync(this.record(job), { force: true });
      const next = this.waiting.shift();
      if (next) next(); else this.running--;
    }
  }

  private stopError(job: Job) {
    return job.stop.signal.reason === "timeout"
      ? new DocToolError("WORD_TIMEOUT", `Quá ${job.timeoutMs / 1000} giây ở bước ${job.step}. Đã dừng Word của việc này.`, { step: job.step })
      : new DocToolError("WORD_KILLED", "Việc đã bị dừng theo yêu cầu.", { step: job.step });
  }

  private control(job: Job): JobControl {
    return {
      dir: job.dir,
      step: name => { job.step = name; },
      word: (steps, input) => this.runWord(job, steps, input),
      python: (action, input) => runDocTool(action, input, { python: this.options.python, signal: job.stop.signal, timeoutMs: job.timeoutMs }),
      take: (path, name = "in") => { const to = join(job.dir, name + extname(path).toLowerCase()); copyBytes(path, to); return to; },
      give: (from, to) => { const target = freePath(to); copyBytes(from, target, "wx"); return target; },
    };
  }

  private async runWord(job: Job, steps: WordStep[], input?: string): Promise<any> {
    const status = join(job.dir, "status.json"), spec = join(job.dir, "spec.json");
    rmSync(status, { force: true });
    writeFileSync(spec, JSON.stringify({ status, input: input ?? "", visible: false, steps }), "utf8");
    const child = spawn("powershell.exe", psArgs("-Spec", spec), { windowsHide: true, stdio: "ignore", env: safeProcessEnvironment() });
    let exited = false, state: any = null, spawnError = "";
    child.on("exit", () => { exited = true; });
    child.on("error", error => { exited = true; spawnError = error.message; });
    const read = () => {
      try { state = JSON.parse(readFileSync(status, "utf8")); } catch { return; }
      if (state.step) job.step = state.step;
      if (state.pid && state.startedAt && !job.word) {
        job.word = { pid: state.pid, startedAt: state.startedAt };
        wordJobPids.add(state.pid);
        mkdirSync(dirname(this.record(job)), { recursive: true });
        writeFileSync(this.record(job), JSON.stringify({ id: job.id, serverPid: process.pid, dir: job.dir, ...job.word }), "utf8");
      }
    };
    try {
      while (!exited && !state?.done && !job.stop.signal.aborted) { await sleep(150); read(); }
      read();
      if (!state?.done && job.stop.signal.aborted) {
        const stopped = this.stopError(job);
        // Word may still be starting: wait for its PID, or it would outlive the job.
        for (let i = 0; i < 100 && !job.word && !exited; i++) { await sleep(150); read(); }
        if (job.word) await killWord(job.word);
        for (let i = 0; i < 20 && !exited; i++) await sleep(150);
        throw stopped;
      }
      if (!state?.done) throw new DocToolError("WORD_FAILED", "Tiến trình điều khiển Word dừng giữa chừng. " + spawnError, { step: job.step });
      if (!state.ok) throw new DocToolError(state.code || "WORD_FAILED", state.message || "Word báo lỗi.", { step: state.step });
      return state.data ?? {};
    } finally {
      if (job.word) {
        for (let i = 0; i < 20 && alive(job.word.pid); i++) await sleep(150);
        if (alive(job.word.pid)) await killWord(job.word);
        wordJobPids.delete(job.word.pid);
        job.word = undefined;
      }
      if (!exited) child.kill();
    }
  }

  /** Only when this machine has no usable Word. Same deadline, own profile, own process tree. */
  async libreOfficePdf(ctl: JobControl, input: string): Promise<string> {
    const job = this.jobs.get(basename(ctl.dir).slice(4))!;
    const exe = this.options.soffice || "C:\\Program Files\\LibreOffice\\program\\soffice.exe";
    if (!existsSync(exe)) throw new DocToolError("WORD_UNAVAILABLE", "Máy không chạy được Word và cũng không có LibreOffice.");
    ctl.step("LibreOffice");
    await new Promise<void>((done, fail) => {
      const child = spawn(exe, ["-env:UserInstallation=" + pathToFileURL(join(ctl.dir, "lo")).href, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", ctl.dir, input], { windowsHide: true, stdio: "ignore" });
      const stop = () => { if (child.pid) spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {}); fail(this.stopError(job)); };
      job.stop.signal.addEventListener("abort", stop, { once: true });
      child.on("error", fail);
      child.on("exit", () => { job.stop.signal.removeEventListener("abort", stop); done(); });
    });
    const out = join(ctl.dir, basename(input, extname(input)) + ".pdf");
    if (!existsSync(out)) throw new DocToolError("WORD_UNAVAILABLE", "Word không chạy được, LibreOffice cũng không xuất được PDF.");
    return out;
  }

  private find(id: string): Job {
    const job = this.jobs.get(id);
    if (!job) throw new DocToolError("JOB_NOT_FOUND", `Không có việc ${id}. Việc mất khi harness khởi động lại.`);
    return job;
  }

  private view(job: Job): WordJobView {
    return {
      ...(job.result ?? {}), ok: job.status !== "failed" && job.status !== "killed", job_id: job.id, op: job.op, status: job.status, step: job.step,
      elapsed_ms: (job.endedAt ?? Date.now()) - job.createdAt,
      ...(job.error ? { ...job.error.extra, error_code: job.error.code, error_message: job.error.message } : {}),
    };
  }

  async status(id: string, waitS = 0): Promise<WordJobView> {
    const job = this.find(id);
    if (waitS > 0 && !job.endedAt) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([job.finished, new Promise<void>(done => { timer = setTimeout(done, Math.min(waitS, WORD_JOB_LIMITS.maxWaitS) * 1000); })]);
      clearTimeout(timer);
    }
    return this.view(job);
  }

  async kill(id: string): Promise<WordJobView & { was_running: boolean }> {
    const job = this.find(id), was_running = !job.endedAt;
    if (was_running) { job.stop.abort("killed"); await Promise.race([job.finished, sleep(40_000)]); }
    return { ...this.view(job), was_running };
  }
}

const shared = new Map<string, WordJobs>();
/** One job book per data folder: every MCP connection of this server sees the same jobs. */
/** Plain-ASCII temp root for Word, PDF and long script results. */
export function tempRoot(config: { tempDir?: string; dataDir: string }): string {
  return config.tempDir?.trim() || (existsSync("D:\\") ? "D:\\_nhd_tmp" : join(config.dataDir, "tmp"));
}

/** A runtime without the tempDir setting (bare fixtures) keeps its results in its own data folder. */
export const longResultDir = (config: { tempDir?: string; dataDir: string }): string =>
  config.tempDir === undefined ? join(config.dataDir, "code-run-results") : tempRoot(config);

export function wordJobsFor(config: { tempDir: string; dataDir: string; documentTemplateTools?: { python?: string } }): WordJobs {
  let jobs = shared.get(config.dataDir);
  if (!jobs) {
    const tempDir = tempRoot(config);
    jobs = new WordJobs({ tempDir, dataDir: config.dataDir });
    shared.set(config.dataDir, jobs);
    void jobs.recover().catch(() => {});
  }
  return jobs;
}
