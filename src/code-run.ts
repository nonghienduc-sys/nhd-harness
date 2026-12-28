import { assertPaymentTool } from "./payment-policy.js";
// code_run chains harness calls in an isolated child and returns a value and call history.
// Guarded permits local reads only. Open permits registered tools except code_run.
//
// An toàn (nhiều lớp):
// 1. Mã chạy trong tiến trình con `node --permission` (cấm đọc/ghi tệp, cấm sinh tiến trình, cấm worker),
//    env rỗng — kể cả thoát được vm cũng không đọc tệp hay chạy lệnh trực tiếp được.
// 2. Bên trong tiến trình con, mã chạy trong vm context riêng, KHÔNG nhận đối tượng hay hàm nào của host:
//    host chỉ trao đổi chuỗi JSON qua hộp thư (outbox) do chính context tạo.
// 3. Mỗi lệnh tool bên trong đi qua đường gọi tool bình thường của harness (kiểm tham số zod, governor,
//    brain-only…). Các cổng riêng của tool vẫn áp dụng ở cả hai chế độ.
// 4. Trần thời gian, trần số lệnh, trần số lệnh song song, trần độ dài kết quả.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { isRespelling, repairToolArgs } from "./code-run-args.js";
import { HELPERS_BOOTSTRAP, installedChromeMajors, valueShape } from "./code-run-helpers.js";
import { SANDBOX_EXTRAS_BOOTSTRAP } from "./code-run-sandbox.js";
import { useParamNames, type ParamNames } from "./param-names.js";
import { resolveNodeRunner } from "./sbce-verify.js";

export type CodeRunOptions = {
  code: string;
  timeoutMs?: number;
  maxCalls?: number;
  maxResultChars?: number;
  /** Việc nền có trần cao hơn và giữ các dòng log cuối thay vì các dòng đầu. */
  background?: { timeoutMs: Limit; maxCalls: Limit };
  /** Lượt gọi trả lời sớm còn script chạy tiếp ở nền: không đặt timeout_ms thì được tới trần. */
  detachable?: boolean;
  /** 0.41.0: mốc trả lời của lượt gọi này, tùy nền tảng AI. */
  answerMs?: number;
  /** 0.41.0: trả nguyên giá trị; nơi gọi tự dựng chữ và tự cắt cho vừa. */
  whole?: boolean;
  /** 0.41.0: mã AI đã gửi, khi `code` chỉ là phần bọc (lang py, ps). Sổ theo dõi ghi bản này. */
  shown?: string;
  signal?: AbortSignal;
};
type Limit = { def: number; min: number; max: number };

export type CodeRunEvent =
  | { type: "start"; code: string; codeSha256: string; startedAt: number }
  | { type: "log"; text: string }
  | { type: "call"; index: number; name: string; args: Record<string, unknown> }
  | { type: "call_start"; index: number }
  | { type: "call_end"; resultChars: number; index: number; ok: boolean; ms: number; error?: string }
  | { type: "finish"; returnedChars: number; ok: boolean; elapsedMs: number; error?: string; value?: unknown; truncated?: boolean; timeout?: boolean };

export type CodeRunDeps = {
  onEvent?: (event: CodeRunEvent) => void;
  /** Trả null nếu được phép, hoặc lý do từ chối. */
  checkTool: (name: string) => Promise<string | null>;
  /** Gọi tool qua đường gọi bình thường của harness, trả output MCP. */
  callTool: (name: string, args: Record<string, unknown>) => Promise<any>;
  /** 0.41.0: inputSchema của một công cụ, để sửa tham số sai tên trước khi gọi. */
  toolSchema?: (name: string) => unknown;
  /** 0.42.11: tên tham số của mọi công cụ, để kết quả hiện đúng tên mà lệnh sau nhận. */
  paramNames?: () => ParamNames;
  /** Bảng tra gọn cho help() và cho lỗi sai tham số. */
  describe?: (names: string[]) => Promise<string[]>;
  /** Ghi kết quả dài ra tệp, trả đường dẫn fs_read đọc được, hoặc null. */
  saveResult?: (value: unknown, codeSha256: string) => Promise<string | null>;
  /** Kho script gọi theo tên: mã nguồn, và danh sách kèm chú thích. */
  readScript?: (name: string) => Promise<string>;
  listScripts?: (query: string) => Promise<unknown>;
  saveScript?: (name: string, source: string, evidence: unknown) => Promise<unknown>;
  /** 0.42.4: mã của script vừa chạy đạt, hay của chính script này, đã đổi giá trị thành tham số. */
  reuseScript?: (ask: Record<string, unknown>) => unknown;
  /** 0.31.0: tên tool gọi được, để Object.keys(tools) liệt kê. */
  toolNames?: () => Promise<string[]>;
  /** 0.41.0: last() trả kết quả các lượt vừa xong, khi câu trả lời bị rơi trên đường truyền. */
  lastRuns?: () => unknown;
};

export type CodeRunCall = { name: string; status: "not_started" | "unfinished" | "ok" | "err"; ok: boolean; ms: number; error?: string; /** Lệnh này đã làm gì, để câu báo lỗi kể lại rõ hơn cái tên. */ note?: string };

export type CodeRunResult = {
  ok: boolean;
  value?: unknown;
  error?: string;
  truncated?: boolean;
  /** Toàn bộ kết quả khi vượt max_result_chars; value chỉ còn đoạn đầu. */
  resultFile?: string;
  resultChars?: number;
  resultShape?: string;
  /** Tab do withTab mở mà chưa đóng được. */
  leftoverTabs?: number[];
  /** 0.41.0: tab do openTab mở, còn để ngỏ cho lượt sau dùng tiếp. */
  openTabs?: number[];
  /** 0.41.0: lệnh đọc trả về thiếu mà script chưa đọc tiếp. */
  partial?: string[];
  /** 0.41.0: script hỏng vì đọc nhầm trường: các tool vừa gọi thật ra trả về những trường nào. */
  shapes?: string[];
  logs: string[];
  calls: CodeRunCall[];
  callCount: number;
  elapsedMs: number;
  codeSha256: string;
};

export const CODE_RUN_LIMITS = {
  timeoutMs: { def: 60_000, min: 1_000, max: 600_000 },
  // 0.41.0: 50 làm hỏng 12 lượt quét nhiều tệp hay nhiều trang; vòng lặp vô tận vẫn bị trần này chặn.
  maxCalls: { def: 200, min: 1, max: 1_000 },
  // Script trong kho đọc trang dài: người gọi không đặt trần thì nới tới đây, dưới mốc 85 giây đường truyền cắt.
  savedScriptTimeoutMs: 82_000,
  maxResultChars: { def: 15_000, min: 200, max: 50_000 },
  maxCodeChars: 60_000,
  maxConcurrency: 4,
  maxValueChars: 12_000_000,
  maxLogLines: 200,
  maxLogChars: 2_000,
  /** Client MCP cắt một lượt gọi ở 60 giây và không nới được: trả lời trước mốc đó. */
  answerWithinMs: 50_000,
} as const;

const clamp = (v: number | undefined, l: Limit) =>
  Math.min(l.max, Math.max(l.min, Number.isFinite(v) ? Math.floor(v as number) : l.def));

/** Mã khởi tạo chạy BÊN TRONG vm context (realm riêng), không dùng đối tượng host. */
export const CONTEXT_BOOTSTRAP = String.raw`(() => {
  const pending = new Map(); let seq = 0; const outbox = [];
  const send = (m) => { outbox.push(JSON.stringify(m)); };
  // Lỗi của tool nảy sinh ngoài script nên không có số dòng: ghi lại dòng đã gọi.
  const ask = (m) => {
    const at = m.type === "call" ? /[^\s(]*:\d+:\d+\)?$/m.exec((new Error().stack || "").split("\n").filter((l) => /\.js:\d/.test(l) && !/evalmachine/.test(l))[0] || "") : null;
    return new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject, at: at && at[0] }); send({ ...m, id }); });
  };
  const call = (name, args, extra) => ask({ ...extra, type: "call", name: String(name), args: JSON.parse(JSON.stringify(args === undefined ? {} : args)) });
  const callTool = (name, args) => call(name, args);
  // Quên await trong giá trị trả về ({saved: scripts.list('anh')}) từng ra {} và tốn thêm một lượt AI để gọi lại.
  const pendingIn = (v, deep) => v instanceof Promise || (deep > 0 && v !== null && typeof v === "object" && Object.values(v).slice(0, 200).some((x) => pendingIn(x, deep - 1)));
  const settled = async (v, deep) => {
    if (v instanceof Promise) return settled(await v, deep);
    if (deep < 1 || !pendingIn(v, deep)) return v;
    if (Array.isArray(v)) return Promise.all(v.map((x) => settled(x, deep - 1)));
    return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await settled(x, deep - 1)])));
  };
  // Qua JSON thì Map, Set và Error thành {}: AI tưởng không có gì. BigInt thì làm hỏng cả câu trả lời.
  const plain = (_key, x) => x instanceof Map ? ([...x.keys()].every((k) => typeof k === "string" || typeof k === "number") ? Object.fromEntries(x) : [...x])
    : x instanceof Set ? [...x] : x instanceof Error ? String(x.message || x) : typeof x === "bigint" ? String(x) : x;
  // Hàm thì in chính nó: String(t.fill) là cách dùng của t.fill.
  const toJson = (x) => typeof x === "function" ? undefined : JSON.stringify(x, plain);
  const show = (x) => { if (typeof x === "string") return x; try { return toJson(x) ?? String(x); } catch { return String(x); } };
  const toolNames = __TOOL_NAMES__;
  const toolFn = (name) => Object.assign((args) => callTool(name, args), { toolName: name });
  globalThis.tools = new Proxy({}, { get: (_t, name) => typeof name === "string" ? toolFn(name) : undefined,
    ownKeys: () => toolNames.slice(), has: (_t, name) => toolNames.includes(name),
    getOwnPropertyDescriptor: (_t, name) => toolNames.includes(name) ? { value: toolFn(name), enumerable: true, configurable: true, writable: false } : undefined });
  globalThis.callTool = callTool;
  globalThis.console = { log: (...a) => send({ type: "log", text: a.map(show).join(" ") }) };
  globalThis.console.error = globalThis.console.log; globalThis.console.warn = globalThis.console.log;
  ${HELPERS_BOOTSTRAP}(ask, call);
  const alias = ${SANDBOX_EXTRAS_BOOTSTRAP}(ask, toolNames, toolFn);
  globalThis.__drain = () => { const s = "[" + outbox.join(",") + "]"; outbox.length = 0; return s; };
  globalThis.__deliver = () => {
    const m = JSON.parse(String(globalThis.__in)); globalThis.__in = undefined;
    const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
    if (m.ok) return p.resolve(alias(m.value, m.old));
    const e = new Error(String(m.error)); e.stack = "Error: " + m.error + (p.at ? "\n    at " + p.at : ""); p.reject(e);
  };
  const finish = (ok, v) => {
    if (!ok) return send({ type: "done", ok: false, error: String(v && v.stack || show(v)).slice(0, 4000) });
    let json; try { json = toJson(v) ?? (typeof v === "function" ? JSON.stringify(String(v)) : "null"); } catch (e) { return finish(false, "Kết quả không chuyển được sang JSON: " + String(e && e.message || e)); }
    outbox.push('{"type":"done","ok":true,"value":' + json + "}");
  };
  globalThis.__finish = (ok, v) => {
    let waiting = false; try { waiting = ok && pendingIn(v, 3); } catch { /* finish() nói lỗi này. */ }
    return waiting ? settled(v, 3).then((x) => finish(true, x), (e) => finish(false, e)) : finish(ok, v);
  };
})();`;

/** Mã tiến trình con (CommonJS, chạy bằng `node --permission -e`). Không đọc tệp nào. */
export const CODE_RUN_CHILD_SOURCE = String.raw`
(() => {
const vm = require("node:vm");
// Chỉ thoát khi thư cuối đã ghi xong vào đường ống: kết quả dài mà tiến trình cha đang bận thì 20 ms không đủ, và mất cả kết quả.
let finished = false;
const last = (m) => { finished = true; try { process.send(m, () => process.exit(0)); } catch { process.exit(0); } };
const fail = (msg) => { if (!finished) last({ type: "done", ok: false, error: msg }); };
if (!process.permission || process.permission.has("fs.read") || process.permission.has("child")) return fail("Hộp cát --permission không bật được trên runtime này; từ chối chạy mã.");
let ctx = null, timer = null;
// const a = tools.x(), b = tools.y(); await b; await a: a hỏng trước lúc được await thì Node tắt cả tiến trình, mất luôn kết quả và câu
// báo lỗi. Cho script đi tiếp để nó tự nhận lỗi; nhưng tới lệnh kế mà vẫn chưa ai nhận thì dừng, kẻo bấm Đăng sau một ô điền hỏng.
const orphans = new Map();
process.on("unhandledRejection", (e, p) => { orphans.set(p, String(e && e.stack || e).slice(0, 3000)); });
process.on("rejectionHandled", (p) => { orphans.delete(p); });
const stopFor = (why) => fail([...orphans.values()][0].replace(/(?=\n\s+at )|$/, () => "\nLệnh này hỏng khi script chưa await nó, " + why));
// Số thư chưa có trả lời. Trong context không có đồng hồ hay việc chạy ngầm nào khác, nên hết thư chờ là script không đi tiếp được nữa.
let open = 0;
const pump = () => {
  if (!ctx || finished) return;
  let s;
  try { s = vm.runInContext("__drain()", ctx, { timeout: 1000 }); } catch (e) { return fail("Lỗi hộp thư: " + String(e && e.message || e)); }
  if (typeof s !== "string") return fail("Hộp thư bị sửa");
  let list; try { list = JSON.parse(s); } catch { return fail("Hộp thư hỏng"); }
  if (!Array.isArray(list)) return fail("Hộp thư bị sửa");
  for (const m of list) {
    if (!m || typeof m !== "object") continue;
    // wait cũng tính: vòng while (!xong) await wait(100) chờ một việc đã hỏng thì không bao giờ thoát.
    if ((m.type === "call" || m.type === "wait") && orphans.size) return stopFor("nên script dừng trước " + (m.name || "wait") + ".");
    if (m.type === "done") {
      const told = m.ok ? [...orphans.values()][0] : String(m.error);
      for (const e of orphans.values()) {
        const what = e.split(/\n\s+at /)[0];
        if (!(told || "").startsWith(what)) process.send({ type: "log", text: "LỖI chưa ai nhận, thiếu await: " + what.replace(/^Error: /, "") });
      }
      if (!m.ok || !orphans.size) return last(m);
      // Script không biết có lệnh hỏng nên câu "đã xong" của nó chưa chắc đúng. Như 0.40, lượt này là hỏng; giá trị để ở log, khỏi phải làm lại.
      const value = String(JSON.stringify(m.value));
      process.send({ type: "log", text: "Script vẫn trả về: " + (value.length > 1900 ? value.slice(0, 1900) + "…[+" + (value.length - 1900) + "]" : value) });
      return stopFor("và script không biết nên chạy tiếp tới cuối.");
    }
    if (m.id !== undefined) open++;
    process.send(m);
  }
  // await new Promise(async (xong) => {...}) mà bên trong hỏng thì không ai gọi xong() nữa: báo lỗi đó ngay, đừng treo tới hết giờ.
  if (orphans.size && !open) stopFor("và script đang chờ một việc không bao giờ xong.");
};
process.on("message", (m) => {
  if (!m || typeof m !== "object") return;
  if (m.type === "start" && !ctx) {
    ctx = vm.createContext(Object.create(null), { name: "code_run", codeGeneration: { strings: true, wasm: false } });
    try {
      vm.runInContext(m.bootstrap, ctx, { timeout: 1000 });
      const wrapped = "(async () => {\n" + String(m.code) + "\n})().then((v) => __finish(true, v), (e) => __finish(false, e));";
      vm.runInContext(wrapped, ctx, { timeout: Math.max(1000, Number(m.syncTimeoutMs) || 5000), filename: "code_run.js" });
    } catch (e) { return fail(String(e && e.stack || e).slice(0, 4000)); }
    timer = setInterval(pump, 5); pump();
  } else if (m.type === "reply" && ctx && !finished) {
    open--;
    try { ctx.__in = String(m.payload); vm.runInContext("__deliver()", ctx, { timeout: 1000 }); }
    catch (e) { return fail("Lỗi trả kết quả tool: " + String(e && e.message || e)); }
    setImmediate(pump);
  }
});
process.on("disconnect", () => process.exit(0));
})();
`;

const CODE_RUN_INNER = Symbol.for("nhd.codeRunInner");
/** Đánh dấu `extra` của lượt gọi tool phát ra từ bên trong code_run (symbol sống qua spread của SDK). */
export function markCodeRunInnerExtra(extra: any): any { return { ...(extra && typeof extra === "object" ? extra : {}), [CODE_RUN_INNER]: true }; }
export function isCodeRunInnerExtra(extra: any): boolean { return Boolean(extra && typeof extra === "object" && extra[CODE_RUN_INNER] === true); }

/** Rút giá trị dùng được từ output MCP của một tool. */
export function toolOutputValue(output: any): { ok: boolean; value?: unknown; error?: string } {
  const texts = Array.isArray(output?.content) ? output.content.filter((b: any) => b?.type === "text" && typeof b.text === "string").map((b: any) => b.text) : [];
  if (output?.isError) return { ok: false, error: (texts.join("\n") || "Tool báo lỗi").slice(0, 4000) };
  if (output?.structuredContent && typeof output.structuredContent === "object") return { ok: true, value: output.structuredContent };
  const text = texts.join("\n");
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: true, value: text }; }
}

export async function runCodeScript(options: CodeRunOptions, deps: CodeRunDeps): Promise<CodeRunResult> {
  const code = String(options.code ?? "");
  const shown = options.shown ?? code;
  const started = Date.now();
  const codeSha256 = createHash("sha256").update(shown, "utf8").digest("hex");
  let timeoutMs = clamp(options.timeoutMs ?? (options.detachable ? CODE_RUN_LIMITS.timeoutMs.max : undefined), options.background?.timeoutMs ?? CODE_RUN_LIMITS.timeoutMs);
  let maxCalls = clamp(options.maxCalls, options.background?.maxCalls ?? CODE_RUN_LIMITS.maxCalls);
  const maxResultChars = clamp(options.maxResultChars, CODE_RUN_LIMITS.maxResultChars);
  const logs: string[] = [];
  const calls: CodeRunCall[] = [];
  let callCount = 0;
  /** Theo tool và đối tượng: đọc tiếp cho hết thì lượt sau xóa ghi chú của lượt trước. */
  const partial = new Map<string, string>();
  const lastValues = new Map<string, unknown>();
  const base = () => ({ logs, calls, callCount, elapsedMs: Date.now() - started, codeSha256, ...(options.whole && partial.size ? { partial: [...partial.values()] } : {}) });
  const emit = (event: CodeRunEvent) => {
    try { if (deps.onEvent) void Promise.resolve(deps.onEvent(event)).catch(() => {}); }
    catch { /* Giám sát không được làm gián đoạn thực thi. */ }
  };
  emit({ type: "start", code: shown, codeSha256, startedAt: started });
  const failed = (error: string) => {
    const result = { ok: false, error, ...base() };
    emit({ type: "finish", returnedChars: JSON.stringify(result).length, ok: false, error, elapsedMs: result.elapsedMs });
    return result;
  };
  if (!code.trim()) return failed("code rỗng");
  if (shown.length > CODE_RUN_LIMITS.maxCodeChars) return failed(`code dài quá ${CODE_RUN_LIMITS.maxCodeChars} ký tự`);

  let toolNames: string[] = [];
  try { toolNames = deps.toolNames ? (await deps.toolNames()).filter(n => typeof n === "string" && /^[\w.-]{1,128}$/.test(n)) : []; }
  catch { /* Không có danh mục thì Object.keys(tools) rỗng như cũ. */ }
  // Backend chạy dưới electron.exe: phải dùng node.exe thật (NHD_NODE_PATH / PATH), nếu không thì ELECTRON_RUN_AS_NODE.
  let child;
  try {
    const runner = resolveNodeRunner();
    child = spawn(runner.cmd, ["--permission", "-e", CODE_RUN_CHILD_SOURCE], {
      stdio: ["ignore", "ignore", "pipe", "ipc"], env: { ...runner.extraEnv }, windowsHide: true,
    });
  } catch (error) {
    failed(String(error));
    throw error;
  }
  let stderr = "";
  child.stderr?.on("data", (b) => { stderr = (stderr + String(b)).slice(-2000); });

  return await new Promise<CodeRunResult>((resolveRun) => {
    let settled = false;
    let active = 0;
    let delivered = false;
    const queue: Array<() => void> = [];
    const waits = new Set<NodeJS.Timeout>();
    /** 0.25.4: để báo đang kẹt ở đâu khi quá giờ. */
    const waitInfo = new Map<NodeJS.Timeout, { ms: number; at: number }>();
    const callStarts = new Map<number, number>();
    let lastCallEnd: { name: string; at: number } | null = null;
    const sec = (ms: number) => (ms / 1000).toFixed(1).replace(".", ",") + " s";
    const whereStuck = () => {
      const now = Date.now(), parts: string[] = [];
      for (const [index, at] of callStarts) parts.push(`tool ${calls[index]?.name ?? "?"} đang chạy ${sec(now - at)} chưa xong`);
      const queued = calls.filter(c => c.status === "not_started").length;
      if (queued) parts.push(`${queued} lệnh tool còn xếp hàng`);
      for (const w of waitInfo.values()) parts.push(`script đang chờ wait(${w.ms}) từ giây ${sec(w.at - started)}`);
      if (!parts.length) parts.push(lastCallEnd
        ? `không có tool hay wait nào đang chạy: mã tự tính/lặp sau khi tool ${lastCallEnd.name} xong ở giây ${sec(lastCallEnd.at - started)}`
        : "chưa gọi tool nào: mã tự tính/lặp từ đầu");
      return parts.join("; ");
    };
    /** Tab do withTab mở, còn phải đóng: tabId → browserId. */
    const ownTabs = new Map<number, string | undefined>();
    /** Tab do openTab mở: không tự đóng, để lượt sau làm tiếp. */
    const keptTabs = new Set<number>();
    const closeOwnTabs = () => Promise.all([...ownTabs].map(async ([tabId, browser]) => {
      try {
        const args = { action: "close", tab_id: tabId, ...(browser ? { browser } : {}) };
        if (await deps.checkTool("coc_coc_tab")) return;
        const out = toolOutputValue(await deps.callTool("coc_coc_tab", args));
        if (out.ok && (out.value as any)?.ok !== false) ownTabs.delete(tabId);
      } catch { /* còn lại trong leftoverTabs */ }
    }));
    const finish = async (r: Omit<CodeRunResult, keyof ReturnType<typeof base>>, value = r.value, timeout = false) => {
      if (settled) return; settled = true; clearTimeout(wall);
      options.signal?.removeEventListener("abort", cancel);
      queue.length = 0;
      for (const timer of waits) clearTimeout(timer);
      try { child.kill(); } catch { /* đã thoát */ }
      if (ownTabs.size) {
        // Script bị dừng giữa chừng nên finally trong script không chạy; đóng thay nó.
        let limit: NodeJS.Timeout | undefined;
        await Promise.race([closeOwnTabs(), new Promise(done => { limit = setTimeout(done, 8_000); })]);
        clearTimeout(limit);
        if (ownTabs.size) r = { ...r, leftoverTabs: [...ownTabs.keys()] };
      }
      if (keptTabs.size) r = { ...r, openTabs: [...keptTabs] };
      const result = { ...r, ...base() };
      emit({ type: "finish", returnedChars: JSON.stringify(result).length, ...r, value, timeout, elapsedMs: result.elapsedMs });
      resolveRun(result);
    };
    /** Dời hạn chót thêm `ms` tính từ bây giờ. Chỉ lượt chạy tự thành việc nền được mới dời, tới trần cứng 600 giây. */
    let extended = false;
    const reserve = (ms: number) => {
      const until = Math.min(CODE_RUN_LIMITS.timeoutMs.max, Date.now() - started + ms);
      if (!options.detachable || settled || until <= timeoutMs) return;
      if (!extended) logs.push(`Quá timeout_ms=${timeoutMs} lúc ${whereStuck()}: chạy tiếp để không mất việc đang làm.`);
      extended = true;
      timeoutMs = until;
      clearTimeout(wall);
      wall = setTimeout(expire, until - (Date.now() - started));
    };
    const expire = () => {
      // Công cụ còn chạy hay vừa trả xong thì chưa cắt: 33 trên 411 lượt hỏng là script bị giết đúng lúc đó.
      if (callStarts.size || waitInfo.size || (lastCallEnd && Date.now() - lastCallEnd.at < 5_000)) reserve(5_000);
      // Đồng hồ của Node có thể reo sớm hơn Date.now() một mili giây: phải đặt lại, không thì hạn chót mất luôn.
      const left = timeoutMs - (Date.now() - started);
      if (left > 0) { clearTimeout(wall); wall = setTimeout(expire, left); return; }
      const where = whereStuck();
      emit({ type: "log", text: "Kẹt ở: " + where });
      return finish({ ok: false, error: `Quá thời gian ${timeoutMs} ms, đã dừng tiến trình mã. Kẹt ở: ${where}.` + scanHint(where) }, undefined, true);
    };
    let wall = setTimeout(expire, timeoutMs);
    const cancel = () => void finish({ ok: false, error: `Đã hủy. Lúc hủy: ${whereStuck()}.` });
    const widenForSavedScript = () => {
      if (options.background) return;
      // 0.42.5: người gọi đặt từ mức thường trở lên là để cho rộng, không phải để siết. Ngày 26/12/2026 hai lượt hẹn bài gọi với 200 theo lời dặn cũ,
      // cần 202 và 242 lệnh, nên bị cắt ngay sau khi đã bấm Lên lịch.
      if (options.maxCalls === undefined || maxCalls >= CODE_RUN_LIMITS.maxCalls.def) maxCalls = CODE_RUN_LIMITS.maxCalls.max;
      if (options.detachable || options.timeoutMs !== undefined || timeoutMs === CODE_RUN_LIMITS.savedScriptTimeoutMs) return;
      timeoutMs = CODE_RUN_LIMITS.savedScriptTimeoutMs;
      clearTimeout(wall);
      wall = setTimeout(expire, timeoutMs - (Date.now() - started));
    };
    const stopped = () => {
      if (!settled && Date.now() - started >= timeoutMs) expire();
      return settled;
    };
    const reply = (id: unknown, body: Record<string, unknown>) => {
      if (settled || !child.connected) return;
      let payload = JSON.stringify({ id, ...body });
      if (payload.length > CODE_RUN_LIMITS.maxValueChars) payload = JSON.stringify({ id, ok: false, error: `Kết quả tool lớn quá ${CODE_RUN_LIMITS.maxValueChars} ký tự; hãy lọc/giới hạn tham số.` });
      // Script vừa xong mà không chờ lệnh này: tiến trình con có thể đã thoát, còn lá thư "done" vẫn nằm trong ống. Không có callback thì
      // Node báo lỗi EPIPE lên child và mất cả kết quả; "close" bên dưới mới là chỗ kết luận.
      child.send({ type: "reply", payload }, () => {});
      return payload.length;
    };
    const toldRenames = new Set<string>();
    /** Mỗi lời báo về tham số chỉ nói một lần trong một lượt chạy. */
    const told = new Set<string>();
    const tell = (note: string) => {
      if (told.has(note) || told.size >= 5) return;
      told.add(note);
      if (logs.length < CODE_RUN_LIMITS.maxLogLines) logs.push(note.slice(0, CODE_RUN_LIMITS.maxLogChars));
      emit({ type: "log", text: note });
    };
    const runCall = async (id: unknown, index: number, call: CodeRunCall, asked: Record<string, unknown>, tab: "own" | "keep" | undefined, paged: boolean) => {
      const { name } = call;
      const t0 = Date.now();
      const record = (resultChars: number | undefined, ok: boolean, error?: string) => {
        callStarts.delete(index);
        if (settled) return;
        lastCallEnd = { name, at: Date.now() };
        call.status = ok ? "ok" : "err";
        call.ok = ok;
        call.ms = Date.now() - t0;
        if (error) call.error = error.slice(0, 300);
        emit({ type: "call_end", resultChars: resultChars ?? 0, index, ok, ms: call.ms, error });
      };
      try {
        // Sửa trước cổng thanh toán, để cổng xét đúng tham số sẽ chạy.
        const { args, renamed, notes } = repairToolArgs(name, asked, deps.toolSchema?.(name));
        // Chỉ khác cách viết (selectorId→selector_id) thì im lặng; đổi sang tên khác hẳn thì báo một lần mỗi lượt chạy.
        const loud = renamed.filter(r => !isRespelling(r) && !toldRenames.has(`${name}:${r}`));
        loud.forEach(r => toldRenames.add(`${name}:${r}`));
        if (loud.length) emit({ type: "log", text: `Sửa tham số ${name}: ${loud.join(", ")}` });
        notes.forEach(tell);
        assertPaymentTool(name, args);
        const broken = brokenPath(args);
        if (broken) return record(reply(id, { ok: false, error: broken }), false, broken);
        const denied = await deps.checkTool(name);
        if (stopped()) return;
        if (denied) return record(reply(id, { ok: false, error: denied }), false, denied);
        call.status = "unfinished";
        callStarts.set(index, Date.now());
        emit({ type: "call_start", index });
        const out = toolOutputValue(await deps.callTool(name, withTimeLeft(name, args, timeoutMs - (Date.now() - started), options.detachable ? (options.answerMs ?? answerWithinMs()) - (Date.now() - started) : undefined)));
        if (tab && name === "coc_coc_tab" && args.action === "open" && out.ok) {
          const tabId = (out.value as any)?.tab_id;
          if (typeof tabId === "number") { if (tab === "keep") keptTabs.add(tabId); else ownTabs.set(tabId, typeof args.browser === "string" ? args.browser : undefined); }
          // Lệnh mở về sau khi script đã bị dừng.
          if (settled) return void await closeOwnTabs();
        }
        if (name === "desktop_act" && args.op === "open" && out.ok) call.note = `openApp "${String((out.value as any)?.title ?? "").slice(0, 60)}" (still open, go on with useApp)`;
        if (name === "coc_coc_tab" && args.action === "close" && out.ok && (out.value as any)?.ok !== false) keptTabs.delete(Number(args.tab_id));
        const shown = out.ok && deps.paramNames ? useParamNames(out.value, deps.paramNames()) : { value: out.value };
        if (out.ok && options.whole) { lastValues.delete(name); lastValues.set(name, shown.value); }
        const target = `${name} ${String(args.path ?? args.url ?? args.tab_id ?? args.query ?? "").slice(0, 200)}`.trim(), missing = out.ok && !paged ? partialNote(out.value, args) : null;
        if (missing) partial.set(target, `${target}: ${missing}`); else partial.delete(target);
        if (!out.ok && deps.describe && /invalid arguments|input validation/i.test(out.error ?? "")) {
          const usage = await deps.describe([name]).catch(() => []);
          if (usage.length) out.error = `${out.error}\nCách dùng: ${usage[0]}`;
        }
        record(reply(id, out.ok ? { ok: true, ...shown } : { ok: false, error: out.error }), out.ok, out.error);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        record(reply(id, { ok: false, error: msg }), false, msg);
      }
    };
    const schedule = (job: () => Promise<void>) => {
      const go = () => {
        if (stopped()) return;
        active++;
        job().finally(() => { active--; if (!stopped()) queue.shift()?.(); });
      };
      if (active < CODE_RUN_LIMITS.maxConcurrency) go(); else queue.push(go);
    };
    child.on("message", (m: any) => {
      if (stopped() || !m || typeof m !== "object") return;
      if (m.type === "log") {
        if (options.background && logs.length >= CODE_RUN_LIMITS.maxLogLines) logs.shift();
        if (logs.length < CODE_RUN_LIMITS.maxLogLines) {
          const text = String(m.text ?? ""), most = CODE_RUN_LIMITS.maxLogChars;
          logs.push(text.length > most ? `${text.slice(0, most)}…[+${text.length - most}]` : text);
          emit({ type: "log", text });
        } else if (!options.background) logs[CODE_RUN_LIMITS.maxLogLines - 1] = `…[log quá ${CODE_RUN_LIMITS.maxLogLines} dòng, phần sau bị bỏ]`;
      } else if (m.type === "call") {
        const name = typeof m.name === "string" ? m.name : "";
        const args = m.args && typeof m.args === "object" && !Array.isArray(m.args) ? m.args as Record<string, unknown> : {};
        callCount++;
        if (callCount === maxCalls + 1) emit({ type: "log", text: `Vượt trần ${maxCalls} lệnh tool.` });
        if (callCount > maxCalls) { reply(m.id, { ok: false, error: `Vượt trần ${maxCalls} lệnh tool.` }); return; }
        const call: CodeRunCall = { name, status: "not_started", ok: false, ms: 0 };
        const index = calls.push(call) - 1;
        emit({ type: "call", index, name, args });
        schedule(() => runCall(m.id, index, call, args, m.own === true ? "own" : m.keep === true ? "keep" : undefined, m.paged === true));
      } else if (m.type === "wait") {
        // Không chiếm chỗ lệnh song song và không tính vào max_calls; trần thời gian chung vẫn áp dụng.
        const ms = Math.max(0, Number(m.ms) || 0);
        if (ms > timeoutMs - (Date.now() - started) - 1_000) reserve(ms + 5_000);
        const left = timeoutMs - (Date.now() - started);
        // Chờ quá phần thời gian còn lại thì chắc chắn quá giờ: báo ngay thay vì treo đến hết giờ.
        if (ms > left - 1_000) {
          const error = `wait(${ms}) dài hơn thời gian còn lại của code_run (${Math.max(0, left)} ms, trần ${timeoutMs} ms; client MCP thường cắt ở 60 s). Không chờ. Hãy chờ ngắn hơn hoặc để lượt code_run sau đọc kết quả.`;
          emit({ type: "log", text: error });
          reply(m.id, { ok: false, error });
          return;
        }
        const timer = setTimeout(() => { waits.delete(timer); waitInfo.delete(timer); reply(m.id, { ok: true, value: null }); }, ms);
        waits.add(timer);
        waitInfo.set(timer, { ms, at: Date.now() });
      } else if (m.type === "help") {
        const names = Array.isArray(m.names) ? m.names.filter((n: unknown) => typeof n === "string") : [];
        (deps.describe ? deps.describe(names) : Promise.reject(new Error("help() không có ở lượt chạy này.")))
          .then(value => reply(m.id, { ok: true, value: value.join("\n") }), e => reply(m.id, { ok: false, error: String(e?.message ?? e) }));
      } else if (m.type === "script" || m.type === "scripts") {
        const work = m.type === "script" ? deps.readScript?.(String(m.name)) : deps.listScripts?.(String(m.query ?? ""));
        (work ?? Promise.reject(new Error("Kho script không có ở lượt chạy này.")))
          .then(value => { if (m.type === "script") widenForSavedScript(); reply(m.id, { ok: true, value }); }, e => reply(m.id, { ok: false, error: String(e?.message ?? e) }));
      } else if (m.type === "script_save") {
        (deps.saveScript?.(String(m.name), String(m.source ?? ""), m.evidence) ?? Promise.reject(new Error("Không lưu được script ở lượt chạy này.")))
          .then(value => reply(m.id, { ok: true, value }), e => reply(m.id, { ok: false, error: String(e?.message ?? e) }));
      } else if (m.type === "script_reuse") {
        try { reply(m.id, deps.reuseScript ? { ok: true, value: deps.reuseScript(m.ask && typeof m.ask === "object" ? m.ask : {}) } : { ok: false, error: "Không lưu được script ở lượt chạy này." }); }
        catch (e) { reply(m.id, { ok: false, error: e instanceof Error ? e.message : String(e) }); }
      } else if (m.type === "last") {
        reply(m.id, { ok: true, value: deps.lastRuns?.() ?? [] });
      } else if (m.type === "chrome") {
        installedChromeMajors().then(majors => reply(m.id, { ok: true, value: { fixed: process.env.NHD_CHROME_BROWSER_ID || null, majors } }),
          e => reply(m.id, { ok: false, error: String(e) }));
      } else if (m.type === "closed") {
        ownTabs.delete(m.tabId);
        reply(m.id, { ok: true, value: null });
      } else if (m.type === "done") {
        delivered = true;
        if (!m.ok) {
          const shapes = /^TypeError|not iterable|JSON\.parse|not valid JSON/.test(String(m.error)) ? [...lastValues].slice(-3).map(([name, value]) => `${name} ${valueShape(value)}`) : [];
          return finish({ ok: false, error: String(m.error ?? "Mã lỗi"), ...(shapes.length ? { shapes } : {}) });
        }
        const json = JSON.stringify(m.value ?? null);
        if (options.whole || json.length <= maxResultChars) return finish({ ok: true, value: m.value ?? null });
        const short = (extra: Partial<CodeRunResult>, chars: number) => finish({ ok: true,
          value: (typeof m.value === "string" ? m.value : json).slice(0, chars), truncated: true, ...extra }, m.value);
        if (!deps.saveResult) return void short({}, maxResultChars);
        // Trần thời gian vẫn chạy trong lúc ghi tệp; finish chỉ nhận lần gọi đầu.
        deps.saveResult(m.value, codeSha256).catch(() => null).then(file => file
          ? short({ resultFile: file, resultChars: json.length, resultShape: valueShape(m.value) }, maxResultChars)
          : short({}, maxResultChars));
      }
    });
    child.on("error", (e) => finish({ ok: false, error: "Không chạy được tiến trình mã: " + e.message }));
    // "close" chứ không phải "exit": "exit" có thể tới trước lá thư cuối còn nằm trong đường ống. Sau "done" thì kết quả dài có thể còn đang ghi ra tệp.
    child.on("close", (code) => void (delivered || finish({ ok: false, error: `Tiến trình mã thoát (${code}) trước khi trả kết quả. ${stderr}`.trim() })));
    options.signal?.addEventListener("abort", cancel, { once: true });
    if (options.signal?.aborted) return cancel();
    child.send({ type: "start", bootstrap: CONTEXT_BOOTSTRAP.replace("__TOOL_NAMES__", JSON.stringify(toolNames)), code, syncTimeoutMs: Math.min(timeoutMs, 30_000) });
  }).catch(error => {
    failed(String(error));
    throw error;
  });
}

/** 0.41.0: kết quả bị cắt hay dừng giữa chừng. Script thường đếm luôn trên phần đã có mà không biết là thiếu. */
export function partialNote(value: unknown, args: Record<string, unknown> = {}): string | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, any>;
  if (v.timed_out !== true && askedForLittle(args)) return null;
  const sheet = Array.isArray(v.sheets) ? v.sheets.find((s: any) => s?.truncated === true) : undefined;
  if (sheet) return `sheet ${sheet.name}: only ${sheet.rows?.length} of ${sheet.total_rows} rows`;
  if (v.truncated !== true && v.timed_out !== true) return null;
  if (typeof v.note === "string" && v.note) return v.note.slice(0, 200);
  return v.timed_out === true ? "stopped by its time limit" : "result was cut";
}

/** 0.41.1: xin 3 dòng khớp hay 500 ký tự thì AI biết là chưa hết. Xin thật nhiều mà vẫn bị cắt thì nó tưởng đã đủ, vẫn phải báo. */
function askedForLittle(args: Record<string, unknown>): boolean {
  return Object.entries(args).some(([key, most]) => typeof most === "number" && (key === "max_chars" ? most < 20_000 : /^(limit|max_(hits|results|rows|pages))$/.test(key) && most < 100));
}

const PATH_KEY = /(path|file|cwd|root|dir|folder|dest|destination|output)$|(^|_)(out|tep|input)$/i;
/** 0.41.0: 'D:\HTX\a.docx' trong chuỗi JS mất hết dấu \ và thành D:HTXa.docx: nói đúng lỗi thay vì "không thấy tệp". */
export function brokenPath(args: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== "string" || value.length > 1_000 || !PATH_KEY.test(key)) continue;
    if (/^[A-Za-z]:[^\\/]/.test(value) || /^[A-Za-z]:.*[\x00-\x1f]/s.test(value))
      return `${key} mất dấu \\ trong chuỗi: nhận được ${JSON.stringify(value.slice(0, 200))}. Viết bằng dấu / (D:/HTX/a.docx) hoặc hai dấu \\\\.`;
  }
  return null;
}

/** v0.28.2: quét cả ổ bằng lệnh terminal hay vượt giờ; chỉ cách làm xong đúng hạn. */
export function scanHint(where: string): string {
  return /terminal_execute|fs_list|fs_search|python_run/.test(String(where))
    ? " Nếu đang quét cả ổ hay thư mục lớn: dùng fs_list({path:'D:\\\\', name:'*từ khóa*', recursive:true}), tự dừng trước khi hết giờ và trả phần đã thấy; việc nhiều phút thì chạy trong job()."
    : "";
}

/** NHD_CODE_RUN_ANSWER_MS is for tests. */
export const answerWithinMs = () => Number(process.env.NHD_CODE_RUN_ANSWER_MS) || CODE_RUN_LIMITS.answerWithinMs;

/** OCR stops with the pages it has before the script's own time limit would drop them all. */
export function withTimeLeft(name: string, args: Record<string, unknown>, leftMs: number, answerLeftMs?: number): Record<string, unknown> {
  if (name === "code_job_wait" && answerLeftMs !== undefined) {
    // Chờ lâu hơn phần còn lại của lượt gọi thì lượt chờ lại tự thành một việc nền nữa.
    const left = Math.max(0, Math.floor((answerLeftMs - 2_000) / 1000));
    return { ...args, max_s: Math.min(typeof args.max_s === "number" ? args.max_s : Math.max(45, left), left) };
  }
  if (name === "fs_list" && (args.recursive === true || typeof args.name === "string")) {
    // Quét cả cây dừng trước khi lượt code_run hết giờ, để còn trả phần đã thấy.
    const left = Math.max(1, Math.floor((leftMs - 3_000) / 1000));
    return { ...args, max_s: Math.min(typeof args.max_s === "number" ? args.max_s : 40, left) };
  }
  if (name !== "pdf_document" || args.action !== "ocr") return args;
  const left = Math.min(1_800, Math.max(1, Math.floor((leftMs - 5_000) / 1000)));
  const asked = args.max_seconds;
  return { ...args, max_seconds: typeof asked === "number" ? Math.min(asked, left) : left };
}

/** Undefined means unknown. Registered tools without annotations use {}. */
export function codeRunToolAllowed(name: string, annotations: Record<string, unknown> | undefined, open = false): string | null {
  if (!name.trim()) return "Thiếu tên tool.";
  if (name === "code_run") return "code_run không được gọi lồng chính nó.";
  if (!annotations) return `Tool ${name} không tồn tại hoặc không khai báo annotations.`;
  if (open) return null;
  // preview/prepare/propose cấp token xác nhận (bước đầu của ghi) — không cho chạy tự động trong code_run.
  if (/(^|_)(preview|prepare|propose|apply|confirm|approve|authorize)(_|$)/.test(name))
    return `Tool ${name} thuộc chuỗi xem trước/xác nhận ghi; code_run không được gọi.`;
  if (annotations.readOnlyHint !== true || annotations.destructiveHint === true || annotations.openWorldHint === true)
    return `Tool ${name} không phải tool chỉ đọc cục bộ; code_run chỉ được gọi tool chỉ đọc.`;
  return null;
}
