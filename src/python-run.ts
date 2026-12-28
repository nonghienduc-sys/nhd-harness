// Chạy một đoạn Python ngay trong code mode, không cần ghi tệp .py tạm.
// Cùng các cổng với terminal_execute: terminalEnabled, dừng khẩn cấp, chặn thanh toán, che bí mật.
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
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
// 0.41.0: tools.fs_read(path=...) gọi tool của Harness ngay trong Python. Yêu cầu đi qua ống số 3, trả lời về qua stdin,
// mỗi dòng một JSON. Đọc bằng os.read và một khóa, không dùng luồng phụ, nên script thoát lúc nào cũng được.
// Đầu vào số 0 trỏ sang NUL để chương trình con (powershell, ffmpeg) không đứng chờ gõ phím.
const LAUNCHER = `
import sys,os,json,io,re,linecache,threading
_in=os.dup(0); _nul=os.open(os.devnull,os.O_RDONLY); os.dup2(_nul,0); os.close(_nul)
class ToolResult(dict):
    # Đọc bằng tên viết kiểu nào cũng ra (actionId, action_id), kể cả .get() và "in".
    def _twin(self,key):
        for k in (re.sub('_+([a-z0-9])',lambda m:m[1].upper(),str(key)),re.sub('[A-Z]',lambda m:'_'+m[0].lower(),str(key))):
            if dict.__contains__(self,k): return k
    def __contains__(self,key): return dict.__contains__(self,key) or self._twin(key) is not None
    def get(self,key,default=None): return self[key] if key in self else default
    def __missing__(self,key):
        k=self._twin(key)
        if k is not None: return self[k]
        raise KeyError(f"{key} (có: {', '.join(map(str,list(self)[:15]))})")
    def __getattr__(self,key):
        if key.startswith('__'): raise AttributeError(key)
        try: return self[key]
        except KeyError as e: raise AttributeError(e.args[0]) from None
class ToolError(Exception): pass
class _Bridge:
    def __init__(self): self.rest=b''; self.count=0; self.lock=threading.Lock(); self.told=set()
    def line(self):
        parts=[self.rest]
        while b'\\n' not in parts[-1]:
            chunk=os.read(_in,1<<20)
            if not chunk: return b''
            parts.append(chunk)
        text,_,self.rest=b''.join(parts).partition(b'\\n')
        return text
    def many(self,calls):
        with self.lock:
            ids=[]
            for name,args in calls:
                self.count+=1; ids.append(self.count)
                data=(json.dumps({'id':self.count,'name':name,'args':args},default=str,allow_nan=False)+'\\n').encode()
                while data: data=data[os.write(3,data):]
            got={}
            while len(got)<len(ids):
                text=self.line()
                if not text: raise ToolError('Harness ngừng trả lời giữa chừng; đọc lại hiện trạng trước khi chạy lại.')
                m=json.loads(text,object_hook=ToolResult); got[m['id']]=m
                for note in m.get('notes',[]):
                    if note not in self.told: self.told.add(note); print(note,file=sys.stderr)
        return [got[i].get('value') if got[i]['ok'] else ToolError(calls[n][0]+': '+str(got[i].get('error'))) for n,i in enumerate(ids)]
_bridge=_Bridge()
def call_tool(name,args=None,**kw):
    out=_bridge.many([(name,{**(args or {}),**kw})])[0]
    if isinstance(out,ToolError): raise out
    return out
def call_many(calls): return _bridge.many([(c[0],c[1] if len(c)>1 else {}) for c in calls])
class _Tools:
    def __getattr__(self,name):
        if name.startswith('__'): raise AttributeError(name)
        return lambda args=None,**kw: call_tool(name,args,**kw)
def _explain(error):
    # Chỉ giữ các dòng của script, bỏ dòng của phần khởi động và dấu ^^^^.
    import traceback
    first=t=traceback.TracebackException.from_exception(error); seen=[]
    while t and t not in seen:
        seen.append(t); t.stack=traceback.StackSummary.from_list([f for f in t.stack if f.filename!='<string>']); t=t.__cause__ or t.__context__
    sys.stdout.flush()
    sys.stderr.write('\\n'.join(l for l in ''.join(first.format()).splitlines() if l.strip(' ~^'))+'\\n')
_p=json.loads(_bridge.line())
sys.stdin=io.StringIO('')
_n=_p.get('file') or '<python_run>'
sys.argv=[_p.get('file') or 'python_run']+_p.get('argv',[])
linecache.cache[_n]=(len(_p['code']),None,_p['code'].splitlines(True),_n)
_g={'__name__':'__main__','__builtins__':__builtins__,'args':_p['args'],'ARGS':_p['args'],'tools':_Tools(),'call_tool':call_tool,'call_many':call_many,'ToolError':ToolError}
if _p.get('file'): _g['__file__']=_n; sys.path.insert(0,_p['dir'])
try: exec(compile(_p['code'],_n,'exec'),_g)
except SystemExit: raise
except BaseException as _e: _explain(_e); sys.exit(1)
`;

/** One harness tool call made by the script. Denied or failed calls answer ok:false and raise ToolError in Python. */
export type PythonToolCall = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<{ ok: boolean; value?: unknown; error?: string; notes?: string[] }>;
const MAX_PARALLEL_CALLS = 4;
/** Same default as a JS script: an endless loop must not click or write for the whole time limit. */
const MAX_CALLS = 200;
/** One request line. A file being written may be 5 million characters, more once escaped as JSON. */
const MAX_REQUEST_CHARS = 60_000_000;

/** unfinished: the script ended before the tool answered, so nobody knows whether it took effect. */
export type PythonCall = { name: string; ok: boolean; unfinished?: true };
/** file: where code was read from. The script then sees __file__, sys.argv and its own folder as it would from a command line. */
export type PythonRunInput = { code: string; args?: unknown; file?: string; argv?: string[]; timeoutMs?: number; cwd: string; python?: string; signal?: AbortSignal; callTool?: PythonToolCall; maxCalls?: number };
export type PythonRunResult = { code: number | null; stdout: string; stderr: string; json?: unknown; timedOut?: true; cancelled?: true; truncated?: true; elapsedMs: number; toolCalls?: PythonCall[] };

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
      cwd, env: safeProcessEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "pipe", "pipe"],
    });
    const toolCalls: PythonCall[] = [], ended = new AbortController();
    serveToolCalls(child.stdio[3] as Readable, child.stdin!, input.callTool, signal ? AbortSignal.any([signal, ended.signal]) : ended.signal, toolCalls, input.maxCalls ?? MAX_CALLS);
    const out = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    const size = { stdout: 0, stderr: 0 };
    let truncated = false, timedOut = false, cancelled = false, settled = false;
    for (const name of ["stdout", "stderr"] as const) child[name]!.on("data", (chunk: Buffer) => {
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
      // Lệnh gọi tool còn dở thì dừng theo script.
      ended.abort();
      for (const pipe of child.stdio) pipe?.destroy();
      done({ code: exit, stdout, stderr, ...(json !== undefined ? { json } : {}), ...(timedOut ? { timedOut: true } : {}),
        ...(cancelled ? { cancelled: true } : {}), ...(truncated ? { truncated: true } : {}), elapsedMs: Date.now() - started,
        ...(toolCalls.length ? { toolCalls } : {}) });
    };
    const stop = () => { killTree(child.pid); setTimeout(() => finish(null), 3_000).unref(); };
    const cancel = () => { cancelled = true; stop(); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    if (signal?.aborted) cancel(); else signal?.addEventListener("abort", cancel, { once: true });
    child.on("error", error => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener("abort", cancel); fail(new Error("Không mở được Python: " + error.message)); });
    // Tiến trình cháu có thể giữ ống dẫn sau khi script đã xong, nên chỉ chờ "close" thêm nửa giây.
    child.on("exit", exit => { setTimeout(() => finish(exit), 500).unref(); });
    child.on("close", exit => finish(exit));
    child.stdin!.on("error", () => { /* script thoát trước khi đọc hết */ });
    child.stdin!.write(payload + "\n");
  });
}

/** Reads one JSON request per line from the script and writes one JSON answer per line back. */
function serveToolCalls(requests: Readable, replies: Writable, callTool: PythonToolCall | undefined, signal: AbortSignal, made: PythonCall[], maxCalls: number) {
  const queue: { id: number; name: string; args: Record<string, unknown> }[] = [];
  const decoder = new StringDecoder("utf8");
  let rest = "", active = 0;
  const answer = (id: number, reply: Awaited<ReturnType<PythonToolCall>>) => {
    if (replies.writable) replies.write(JSON.stringify({ id, ok: reply.ok, ...(reply.ok ? { value: reply.value ?? null } : { error: reply.error ?? "Tool báo lỗi" }), ...(reply.notes?.length ? { notes: reply.notes } : {}) }) + "\n");
  };
  const next = () => {
    while (active < MAX_PARALLEL_CALLS && queue.length && !signal.aborted) {
      const { id, name, args } = queue.shift()!;
      if (made.length >= maxCalls) { answer(id, { ok: false, error: `Vượt trần ${maxCalls} lệnh tool.` }); continue; }
      const entry: PythonCall = { name, ok: false, unfinished: true };
      made.push(entry);
      active++;
      (callTool ? callTool(name, args, signal) : Promise.reject(new Error("tools chỉ dùng được trong code_run hoặc python_run.")))
        .catch(error => ({ ok: false, value: undefined, error: error instanceof Error ? error.message : String(error), notes: undefined }))
        .then(reply => {
          active--;
          // Script đã dừng thì lệnh này vẫn là "chưa rõ": câu trả lời không còn ai nhận.
          if (!signal.aborted) { entry.ok = reply.ok; delete entry.unfinished; }
          answer(id, reply);
          next();
        });
    }
  };
  requests.on("error", () => { /* script đã thoát */ });
  requests.on("data", (chunk: Buffer) => {
    const lines = (rest + decoder.write(chunk)).split("\n");
    rest = lines.pop()!;
    if (rest.length > MAX_REQUEST_CHARS) return void requests.destroy();
    for (const line of lines) {
      // Only the launcher writes here, but a script can write to fd 3 too: a bad line must not reach the server as an exception.
      try {
        const { id, name, args } = JSON.parse(line);
        if (typeof id === "number" && typeof name === "string") queue.push({ id, name, args: args && typeof args === "object" && !Array.isArray(args) ? args : {} });
      } catch { /* not a request */ }
    }
    next();
  });
}
