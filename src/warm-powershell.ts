import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { freemem } from "node:os";
import { resolve } from "node:path";

/** `spare`: how many PowerShell processes wait ready. 0 turns it off: every command then starts its own, as before 0.47.0. */
export type WarmShellSettings = { spare: number };
export function resolveWarmShell(value?: Partial<WarmShellSettings> | null): WarmShellSettings {
  const spare = Number(value?.spare ?? 1);
  return { spare: Number.isFinite(spare) ? Math.min(Math.max(Math.trunc(spare), 0), 3) : 1 };
}

/** Below this much free memory no spare process is kept: it would only push the user's programs to the page file. */
const MIN_FREE_BYTES = 600 * 1024 * 1024;

/** A trailing backtick would join the line that the worker adds after the command. */
export const fitsWarmShell = (command: string) => !/`\s*$/.test(command);

/**
 * 0.47.0: starting powershell.exe takes longer than most commands, so one is started ahead of time.
 * Each process still runs exactly one command and exits: no variables, folder or hang carries over
 * to the next command, and closing its input gives programs that read stdin an end-of-file.
 */
export class WarmPowerShellPool {
  private readonly waiting: ChildProcessWithoutNullStreams[] = [];
  private stopped = false;
  readonly metrics = { used: 0, missed: 0, returned: 0 };
  private readonly script: string;
  constructor(private readonly options: { settings: () => WarmShellSettings; env: () => NodeJS.ProcessEnv; cwd: string; root?: string; spawnProcess?: typeof spawn; freeMemory?: () => number }) {
    this.script = resolve(options.root ?? process.cwd(), "workers", "warm-powershell.ps1");
  }

  /** Brings the number of waiting processes to the setting. */
  fill(): void {
    const spare = this.stopped ? 0 : resolveWarmShell(this.options.settings()).spare;
    while (this.waiting.length > spare) this.waiting.pop()!.kill();
    if (!spare || !existsSync(this.script)) return;
    while (this.waiting.length < spare && (this.options.freeMemory ?? freemem)() >= MIN_FREE_BYTES) {
      const child = (this.options.spawnProcess ?? spawn)("powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", this.script],
        { cwd: this.options.cwd, windowsHide: true, env: this.options.env() }) as ChildProcessWithoutNullStreams;
      const drop = () => { const at = this.waiting.indexOf(child); if (at >= 0) this.waiting.splice(at, 1); };
      child.once("exit", drop);
      child.once("error", drop);
      child.stdin.on("error", drop);
      if (!child.pid) return;
      this.waiting.push(child);
    }
  }

  /**
   * Hands over a waiting process with the command already sent, or null when there is none. A process
   * that is still starting is handed over too: it is further along than a new one. `mark` appears in
   * its output right before the command runs; an exit without it means the command never ran.
   */
  run(command: string, cwd: string): { child: ChildProcessWithoutNullStreams; mark: string } | null {
    if (this.stopped || !resolveWarmShell(this.options.settings()).spare) return null;
    const child = this.waiting.shift();
    // After this turn, so the command goes out before the next process starts.
    setImmediate(() => { try { this.fill(); } catch { /* the next command starts its own process */ } });
    if (!child || child.exitCode !== null || child.signalCode !== null) { this.metrics.missed += 1; return null; }
    const mark = `nhd-${randomBytes(12).toString("hex")}`;
    const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
    child.stdin.end(`${mark} ${b64(cwd)} ${b64(command)}\n`);
    this.metrics.used += 1;
    return { child, mark };
  }

  status() { return { ...resolveWarmShell(this.options.settings()), waiting: this.waiting.length, ...this.metrics }; }
  stop(): void { this.stopped = true; this.fill(); }
}
