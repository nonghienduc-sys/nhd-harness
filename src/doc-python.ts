// Cầu nối tới office/doc_tools.py: một yêu cầu JSON qua stdin, một câu trả lời JSON qua stdout.
// Kết quả có thể chứa ảnh base64 vài MB, nên không đi qua giới hạn đầu ra và bộ che bí mật của python_run.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { resolveUserPython } from "./python-run.js";
import { safeProcessEnvironment } from "./terminal.js";

/** Every doc tool fails with a code the script can branch on. */
export class DocToolError extends Error {
  constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

const MAX_REPLY_BYTES = 64 * 1024 * 1024;

export async function runDocTool(action: string, input: Record<string, unknown>, options: { python?: string; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<any> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  return await new Promise((done, fail) => {
    const child = spawn(resolveUserPython(options.python), ["-X", "utf8", "-I", resolve(process.cwd(), "office", "doc_tools.py")], {
      env: safeProcessEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [], err: Buffer[] = [];
    let size = 0, settled = false;
    const finish = (error: Error | null, value?: any) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", cancel);
      if (error) { child.kill(); fail(error); } else done(value);
    };
    const cancel = () => finish(new DocToolError("CANCELLED", "Đã dừng theo yêu cầu."));
    const timer = setTimeout(() => finish(new DocToolError("DOC_TOOL_TIMEOUT", `${action} chạy quá ${Math.round(timeoutMs / 1000)} giây.`)), timeoutMs);
    if (options.signal?.aborted) return cancel();
    options.signal?.addEventListener("abort", cancel, { once: true });
    child.stdout.on("data", (chunk: Buffer) => { size += chunk.length; if (size > MAX_REPLY_BYTES) finish(new DocToolError("DOC_TOOL_FAILED", "Kết quả quá lớn.")); else out.push(chunk); });
    child.stderr.on("data", (chunk: Buffer) => { if (err.length < 20) err.push(chunk); });
    child.on("error", error => finish(new DocToolError("PYTHON_UNAVAILABLE", "Không mở được Python: " + error.message)));
    child.on("close", () => {
      let reply: any;
      try { reply = JSON.parse(Buffer.concat(out).toString("utf8")); }
      catch { return finish(new DocToolError("DOC_TOOL_FAILED", `${action} không trả kết quả. ${Buffer.concat(err).toString("utf8").trim().slice(-400)}`)); }
      const { ok, error_code, error_message, elapsed_ms: _ms, ...rest } = reply;
      finish(ok ? null : new DocToolError(error_code, error_message, rest), rest);
    });
    child.stdin.on("error", () => { /* Python thoát trước khi đọc hết */ });
    child.stdin.end(JSON.stringify({ ...input, action }));
  });
}
