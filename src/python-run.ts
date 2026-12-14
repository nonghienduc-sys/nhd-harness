// Chạy một đoạn Python ngay trong code mode, không cần ghi tệp .py tạm.
// Cùng các cổng với terminal_execute: terminalEnabled, dừng khẩn cấp, chặn thanh toán, che bí mật.
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { assertPaymentAction } from "./payment-policy.js";
import { resolveNhdPython } from "./python-runtime.js";
import { redactSecrets } from "./sbce-core.js";
import { redact } from "./security.js";
import { safeProcessEnvironment } from "./terminal.js";

export const PYTHON_LIMITS = { timeoutMs: { def: 60_000, min: 1_000, max: 7_200_000 }, maxCodeChars: 100_000, maxArgsChars: 1_000_000, maxOutputChars: 1_000_000 } as const;

/** First real python.exe on PATH. The Store alias and LibreOffice's copy cannot run general scripts. */
export function resolveUserPython(configured = "", path = process.env.PATH ?? ""): string {
  if (configured.trim() && existsSync(configured.trim())) return configured.trim();
  for (const raw of path.split(delimiter)) {
    const dir = raw.trim().replace(/^"|"$/g, "");
    if (!dir || /\\WindowsApps\\?$|LibreOffice/i.test(dir)) continue;
    const file = join(dir, process.platform === "win32" ? "python.exe" : "python3");
    if (existsSync(file)) return file;
  }
  return resolveNhdPython();
}

// Mã và tham số đi qua stdin, nên không vướng độ dài dòng lệnh, dấu ngoặc hay tiếng Việt.
// linecache giữ lại mã nguồn để traceback chỉ đúng dòng.
const LAUNCHER = [
  "import sys,json,io,linecache",
  "_p=json.loads(sys.stdin.buffer.read().decode('utf-8'))",
  "sys.stdin=io.StringIO('')",
  "_n=_p.get('file') or '<python_run>'",
  "sys.argv=[_p.get('file') or 'python_run']+_p.get('argv',[])",
  "linecache.cache[_n]=(len(_p['code']),None,_p['code'].splitlines(True),_n)",
  "_g={'__name__':'__main__','__builtins__':__builtins__,'args':_p['args'],'ARGS':_p['args']}",
  "if _p.get('file'): _g['__file__']=_n; sys.path.insert(0,_p['dir'])",
  "exec(compile(_p['code'],_n,'exec'),_g)",
].join("\n");

/** file: where code was read from. The script then sees __file__, sys.argv and its own folder as it would from a command line. */
export type PythonRunInput = { code: string; args?: unknown; file?: string; argv?: string[]; timeoutMs?: number; cwd: string; python?: string; signal?: AbortSignal };
export type PythonRunResult = { code: number | null; stdout: string; stderr: string; json?: unknown; timedOut?: true; cancelled?: true; truncated?: true; elapsedMs: number };

const clean = (text: string) => redact(redactSecrets(text));

/** Kills the whole tree: a script can start ffmpeg or another Python. */
function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === "win32") spawn("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
  else try { process.kill(pid, "SIGKILL"); } catch { /* đã thoát */ }
}

export async function runPython(input: PythonRunInput): Promise<PythonRunResult> {
  const { code, cwd, signal } = input;
  if (!code.trim()) throw new Error("code rỗng");
  if (code.length > PYTHON_LIMITS.maxCodeChars) throw new Error(`code dài quá ${PYTHON_LIMITS.maxCodeChars} ký tự.`);
  assertPaymentAction(code, "command");
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error("cwd phải là thư mục đang có.");
  const payload = JSON.stringify({ code: code.replace(/^﻿/, ""), args: input.args ?? null, ...(input.file ? { file: input.file, dir: dirname(input.file), argv: input.argv ?? [] } : {}) });
  if (payload.length > code.length * 6 + PYTHON_LIMITS.maxArgsChars) throw new Error(`args dài quá ${PYTHON_LIMITS.maxArgsChars} ký tự; ghi ra tệp rồi truyền đường dẫn.`);
  const l = PYTHON_LIMITS.timeoutMs;
  const timeoutMs = Math.min(l.max, Math.max(l.min, Math.floor(input.timeoutMs ?? l.def)));
  const started = Date.now();
  return await new Promise((done, fail) => {
    const child = spawn(resolveUserPython(input.python), ["-X", "utf8", "-I", "-c", LAUNCHER], {
      cwd, env: safeProcessEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    const out = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    const size = { stdout: 0, stderr: 0 };
    let truncated = false, timedOut = false, cancelled = false, settled = false;
    for (const name of ["stdout", "stderr"] as const) child[name].on("data", (chunk: Buffer) => {
      const room = PYTHON_LIMITS.maxOutputChars - size[name];
      if (chunk.length > room) truncated = true;
      if (room > 0) { out[name].push(chunk.subarray(0, room)); size[name] += Math.min(chunk.length, room); }
    });
    const finish = (exit: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      // Ghép cả khối rồi mới giải mã, để chữ tiếng Việt nằm vắt qua hai khối không bị hỏng.
      const stdout = clean(Buffer.concat(out.stdout).toString("utf8"));
      const stderr = clean(Buffer.concat(out.stderr).toString("utf8"));
      let json: unknown;
      const text = stdout.trim();
      if (text && !truncated && /^[[{"\d\-tfn]/.test(text)) try { json = JSON.parse(text); } catch { /* chữ thường */ }
      child.stdout.destroy(); child.stderr.destroy();
      done({ code: exit, stdout, stderr, ...(json !== undefined ? { json } : {}), ...(timedOut ? { timedOut: true } : {}),
        ...(cancelled ? { cancelled: true } : {}), ...(truncated ? { truncated: true } : {}), elapsedMs: Date.now() - started });
    };
    const stop = () => { killTree(child.pid); setTimeout(() => finish(null), 3_000).unref(); };
    const cancel = () => { cancelled = true; stop(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    if (signal?.aborted) cancel(); else signal?.addEventListener("abort", cancel, { once: true });
    child.on("error", error => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", cancel); fail(new Error("Không mở được Python: " + error.message)); });
    // Tiến trình cháu có thể giữ ống dẫn sau khi script đã xong, nên chỉ chờ "close" thêm nửa giây.
    child.on("exit", exit => { setTimeout(() => finish(exit), 500).unref(); });
    child.on("close", exit => finish(exit));
    child.stdin.on("error", () => { /* script thoát trước khi đọc hết */ });
    child.stdin.end(payload);
  });
}
