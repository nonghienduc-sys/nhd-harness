import { codeRunMonitor, codeRunSession } from "../code-run-monitor.js";
import { isOpenAccess, credentialGuardActive } from "../access-mode.js";
import { codeOnlyActive } from "../code-only.js";
import { join } from "node:path";
import { z } from "zod";
import { repairToolArgs } from "../code-run-args.js";
import { paramNames, useParamNames, type ParamNames } from "../param-names.js";
import { CODE_RUN_LIMITS, answerWithinMs, brokenPath, codeRunToolAllowed, runCodeScript, toolOutputValue, type CodeRunEvent, type CodeRunOptions, type CodeRunResult } from "../code-run.js";
import { replyLimit, rulesInDescription } from "../client-profile.js";
import { machineLead, machineWhere } from "../machine.js";
import { RULES_IN_DESCRIPTION, SERVER_INSTRUCTIONS_FOR } from "../server-instructions.js";
import { cutNote, fitReply, resultSaver } from "../client-reply.js";
import { renderRun, runningJob } from "../code-run-format.js";
import { hintFor } from "../code-run-hints.js";
import { logFiles, remembersLogs } from "../long-memory.js";
import { noteJob, onlyReads } from "../memory-jobs.js";
import { recentFilesInstance } from "../recent-files.js";
import { Witness, watched, witness } from "../run-witness.js";
import { commandTip, habitTip, noteRun } from "../code-run-habits.js";
import { finishedScripts, recentRuns, rememberDone, rememberRun } from "../code-run-recent.js";
import { reuseRun } from "../code-run-reuse.js";
import type { PythonToolCall } from "../python-run.js";
import { suggestToolNames } from "../tool-catalog.js";
import { baoKhiXong, type BaoCall } from "../bao-khi-xong.js";
import { CODE_JOB_LIMITS, cancelCodeJob, codeJobResult, codeJobImages, codeJobStatus, keepJobAnswer, listCodeJobs, runInsideJob, runOrDetach, startCodeJob, waitCodeJob, type CodeJobOutput } from "../code-job.js";
import { describeTools } from "../code-run-helpers.js";
import { listSavedScripts, readSavedScript, savedScriptNames, saveScript } from "../code-run-scripts.js";
import { failure, readOnly, result, type ToolRegistryContext } from "./shared.js";
import { runWithTabOwner, tabOwnerLabel } from "../tab-ownership.js";

export type CodeRunWiring = {
  clientName?: () => string | undefined;
  /** 0.41.0: AI đã biết tên nhận chữ thuần; script trên máy và client lạ vẫn nhận JSON như cũ. */
  readsText?: () => boolean;
  /** 0.41.0: phải trả lời lượt gọi trong bao nhiêu mili giây, tùy nền tảng AI và đường truyền. */
  answerMs?: () => number;
  /** 0.41.1: client này nhận kết quả việc dài qua MCP tasks. Script quá giờ thì báo mã việc nền ở đây thay vì bảo AI đi hỏi. */
  onTask?: (jobId: string) => void;
  listTools: () => Promise<any[]>;
  innerCall: (name: string, args: Record<string, unknown>, extra: any) => Promise<any>;
  audit?: (detail: Record<string, unknown>) => void;
};

/** Under the 60 s that most MCP clients allow one call. */
const MAX_WAIT_S = 45;

/** Screenshots cost many tokens, so a script returns them only on request. */
/** One pdf_pages_view batch. The byte cap keeps the reply under what the bridge carries. */
const MAX_IMAGES = 8, MAX_IMAGE_CHARS = 5_500_000;

/** 0.41.0: tham số và hình dạng kết quả của các tool hay dùng nằm ngay đây, để script đầu tiên đúng luôn mà không tốn một lượt tool_describe. */
// Đo 25/12/2026: 8 trên 10 việc trong ứng dụng Windows, script đầu chỉ gọi brain_start rồi hỏi cách dùng openApp, tức mất trắng một lượt AI.
const START = (seat: boolean) => `First script of a request: tools.brain_start({yeu_cau}) with the user's words (rules, ${seat ? "which computer they sit at" : "procedure"}, notes) plus the first look at the file, page or app; return both.\n`;
/** Đo 18 đến 29/12/2026: 311 lượt đọc nhật ký để tìm một điều cũ, 2,4 triệu ký tự. */
const RECALL = "Past work, prices, decisions: context_recall({query}) {results:[{date,text}]}\n";
const EVERYDAY = `Only what it returns reaches you: filter, count, check inside. Paths as D:/a/b.
lang js (default) is async: const r = await tools.NAME({...}); a failed call throws. py: r = tools.NAME(arg=1), fields as r.text; print it. ps: PowerShell 5.1. No Python or PowerShell in a JS string: it eats backslashes.
fs_list({path,name?:'*.pdf',recursive?}) {entries:[{name,path,type,size,modifiedAt}]}
fs_read({path}) {text}; fs_grep({path,pattern,regex?}) {passages:[{from,to,text}]}
fs_edit({path,edits:[{old,new}]}); fs_apply_write({path,content}); fs_append({path,text})
fs_recent({query?,ext?}) {hits:[{path,name,savedAt}]}
terminal_execute({command,cwd?}) {code,stdout,stderr}
office_read({path}) docx {text,tables}, xlsx {sheets:[{name,rows}]}, rows[0][1] is A1, empty rows null
pdf_document({action:'read',path}) {pages:[{page,text}],scannedPages?}
web_search({query}) {results:[{title,url,snippet}]}; web_read({url}) {title,text}
User's Chrome: withTab(url, t => t.read()) = page text; const t = await openTab(url); t.form() = fields, buttons; t.fill({'Label':value}) checks itself; t.upload(path in Downloads|Videos: copy there first); t.click('Button',{waitText}); t.close()
Windows apps, behind the user's windows: const w = await openApp('name or file',{args}) or useApp('title'); w.form(); w.click('File > Save'); w.table(); w.show() if they want to see it
Others: await help('name'); wait(ms), retry(read,args), last() = a lost answer.`;
/** Claude Code cắt mô tả ở 2.048 ký tự, Antigravity nhận trọn. Đo 25/12/2026: 3 trên 5 việc nó hỏi help('openApp') trước rồi mới mở ứng dụng. Đưa sẵn cách dùng tốn khoảng 120 token, đỡ được cả một lượt AI. */
const APPS_IN_FULL = `
w: form() = the window as text, drawn text too; fill({'Label':value}) takes text, dates, list items, true/false, reads all back, throws on a problem; click('Text',{confirm:'words of the question'}) presses once, answers that question, returns {changes, dialog?}; keys('CTRL+S'); shot() only to judge looks. Excel already open: table('Sheet') = all of it, fill({B2:3,D5:'=SUM(D2:D4)'}); Word: read(), edit([{old,new}]). So no help() first: script 1 = brain_start and openApp, return w.form(); script 2 = every step, return the proof.`;
/** Claude Code cắt mô tả ở 2.048 ký tự; test giữ cả câu dưới mức đó khi danh sách này đầy. Máy khách nhận trọn mô tả thì được thấy đủ tên. */
const SAVED_CHARS = 168, SAVED_CHARS_IN_FULL = 900;
// Đo 26/12/2026 với Antigravity: thấy tên script rồi mà lượt đầu vẫn mở ứng dụng, thế là 6 trên 8 lượt nó làm tiếp bằng tay.
const USE_IN_FULL = " One of them fits the job: script 1 = brain_start and scripts.list('its name'), script 2 calls it with the new values.";
const KEEP_IN_FULL = " A job that comes back with other values: once a script did it, keep that script without retyping it: scripts.save('ten_viec', {ghi_chu:'does what, returns what', tham_so:{khach:'Công ty A', lap_dat:true}}); tham_so = the values written in it that change next time.";
const LONG_RESULT = "Long values: fs_read resultFile.";
const DETACH = "Past 50 s the script keeps running and you get job_id: code_job_wait({job_id}).";
const detachNote = (ms: number = CODE_RUN_LIMITS.answerWithinMs) => `After ${Math.round(ms / 1_000)} s a script goes on and you get a job_id.`;
const TASK_NOTE = "A long script goes on and its result comes to you: do not poll or rerun it.";

const DESCRIPTION = [
  "Run async JS that chains READ-ONLY local tools; only the returned value comes back.",
  "Call `await tools.fs_read({path})` or `callTool(name,args)`; tool errors throw.",
  "Calls return uncompacted structuredContent: fs_list {entries:[{name,path,type,size}]}, fs_read {text}, fs_search {hits:[{path,excerpt}]}, fs_stat {type,size,hash}.",
  `Writes, previews, terminal, browser are refused. No require/network. ${CODE_RUN_LIMITS.maxConcurrency} parallel calls.`,
  "Also help('tool').", DETACH, LONG_RESULT,
].join(" ");

type RunInput = { code: string; lang?: "js" | "py" | "ps"; task?: string; timeout_ms?: number; max_calls?: number; max_result_chars?: number; images?: boolean; task_run_id?: string };
type RunMode = Pick<CodeRunOptions, "background" | "signal" | "detachable" | "answerMs"> & { onEvent?: (event: CodeRunEvent) => void; key?: string;
  /** Câu trả lời chữ thuần, dựng trước khi ghi sổ để sổ có đúng số chữ AI nhận. */
  reply?: (run: CodeRunResult, imagesDropped: number) => Promise<string> | undefined };

/** 0.41.0: Python và PowerShell gửi thẳng, khỏi bọc trong chuỗi JS. Vẫn chạy qua python_run và terminal_execute nên mọi cổng giữ nguyên. */
function toScript({ code, lang, timeout_ms, max_calls }: RunInput): string {
  if (!lang || lang === "js") return code;
  // Dừng trước trần của code_run hai giây, để chữ đã in ra còn về tới AI.
  const ms = Math.max(1_000, Math.min(timeout_ms ?? Infinity, CODE_RUN_LIMITS.timeoutMs.max) - 2_000);
  const most = CODE_RUN_LIMITS.maxCalls, calls = Number.isFinite(max_calls) ? { max_calls: Math.min(most.max, Math.max(most.min, Math.floor(max_calls!))) } : {};
  return lang === "py" ? `return await tools.python_run(${JSON.stringify({ code, timeout_ms: ms, ...calls })})`
    : `return await tools.terminal_execute(${JSON.stringify({ command: code, timeout_seconds: Math.ceil(ms / 1_000) })})`;
}

/** Closest names too, so a wrong name costs no extra round trip. */
function toolDenied(name: string, annotations: Record<string, unknown> | undefined, open: boolean, names: () => string[]): string | null {
  const why = codeRunToolAllowed(name, annotations, open);
  return why && !annotations && name.trim() ? `${why} Gần giống: ${suggestToolNames(name, names()).join(", ")}.` : why;
}

const registeredTools = (ctx: ToolRegistryContext): Record<string, any> => (ctx.server as any)._registeredTools ?? {};
const enabledTool = (ctx: ToolRegistryContext, name: string) => Object.hasOwn(registeredTools(ctx), name) && registeredTools(ctx)[name]?.enabled !== false;

const namesByTools = new Map<string, ParamNames>();
/** Mỗi lượt gọi MCP là một máy chủ mới nhưng bộ công cụ vẫn thế, nên nhớ theo danh sách công cụ. */
function namesOf(ctx: ToolRegistryContext): ParamNames {
  const tools = registeredTools(ctx), key = Object.keys(tools).join();
  let names = namesByTools.get(key);
  if (!names) namesByTools.set(key, names = paramNames(tools));
  return names;
}

/** 0.41.0: tools.fs_read(path=...) trong mã Python: cùng cổng với lệnh gọi từ script JS. */
export function pythonToolCaller(ctx: ToolRegistryContext, wiring: CodeRunWiring, extra: any, images: any[]): PythonToolCall {
  const saw = witness();
  return async (name, asked, signal) => {
    const { args, notes } = repairToolArgs(name, asked, registeredTools(ctx)[name]?.inputSchema);
    const denied = brokenPath(args) ?? toolDenied(name, enabledTool(ctx, name) ? {} : undefined, isOpenAccess(ctx.runtime.config), () => Object.keys(registeredTools(ctx)));
    if (denied) return { ok: false, error: denied };
    const output = await watched(saw, () => wiring.innerCall(name, args, { ...(extra ?? {}), signal }));
    saw?.called(name, args, output);
    for (const block of output?.content ?? []) if (block?.type === "image" && block.data) images.push(block);
    const out = toolOutputValue(output);
    return { ...out, ...(out.ok ? { value: useParamNames(out.value, namesOf(ctx)).value } : {}), notes };
  };
}

/** One script run with the same gates, tab owner, monitor and audit for code_run and code_job. */
function createRunner(ctx: ToolRegistryContext, wiring: CodeRunWiring) {
  const config = ctx.runtime.config;
  const open = isOpenAccess(config);
  const scriptsDir = config.codeScriptsDir || join(config.dataDir ?? "", "code-scripts");
  const saveFull = resultSaver(config, ctx.runtime.files);
  const execute = async (input: RunInput, extra: any, mode: RunMode = {}) => {
    let annotationsByName: Map<string, Record<string, unknown> | undefined> | null = null;
    const annotationsOf = async (name: string) => {
      // Facade members can remain callable while hidden from tools/list.
      if (open && isOpenAccess(config)) return enabledTool(ctx, name) ? {} : undefined;
      if (!annotationsByName) {
        const tools = await wiring.listTools();
        annotationsByName = new Map(tools.map((t: any) => [String(t.name), t.annotations && typeof t.annotations === "object" ? t.annotations : undefined]));
      }
      return annotationsByName.get(name);
    };
    let objective: string | undefined;
    if (!input.task && input.task_run_id?.trim()) {
      // A read-only lookup avoids advancing task lifecycle just to label a run.
      try {
        const row = ctx.runtime.store.db.prepare("SELECT objective FROM agent_runs WHERE id=?")
          .get(input.task_run_id.trim()) as { objective?: string } | undefined;
        objective = row?.objective;
      } catch { /* No task store in a minimal runtime. */ }
    }
    const monitor = codeRunMonitor.begin(input.task_run_id, { task: input.task, objective, client: wiring.clientName?.(),
      session: codeRunSession(extra?._meta, extra?.requestInfo?.headers) });
    ctx.runtime.userSeat?.warm();
    const images: any[] = [], scriptsUsed = new Set<string>(), saw = new Witness(input.code), began = Date.now();
    let imageCount = 0, asked: string | undefined;
    const run = await runCodeScript({
      code: toScript(input), shown: input.code, whole: wiring.readsText?.(), timeoutMs: input.timeout_ms, maxCalls: input.max_calls, maxResultChars: input.max_result_chars,
      background: mode.background, signal: mode.signal, detachable: mode.detachable, answerMs: mode.answerMs,
    }, {
      onEvent: mode.onEvent ? event => { monitor(event); mode.onEvent!(event); } : monitor,
      checkTool: async (name) => toolDenied(name, await annotationsOf(name), open && isOpenAccess(config), () => Object.keys(registeredTools(ctx))),
      lastRuns: () => recentRuns(mode.key),
      toolSchema: (name) => registeredTools(ctx)[name]?.inputSchema,
      paramNames: () => namesOf(ctx),
      callTool: async (name, args) => {
        if (name === "brain_start" && typeof args.yeu_cau === "string") asked ??= args.yeu_cau;
        const withRun = input.task_run_id && args.task_run_id === undefined ? { ...args, task_run_id: input.task_run_id } : args;
        const output = await watched(saw, () => runWithTabOwner(tabOwnerLabel(input.task_run_id, input.task), () => mode.background ? runInsideJob(() => wiring.innerCall(name, withRun, extra)) : wiring.innerCall(name, withRun, extra)));
        saw.called(name, args, output);
        if (input.images === true && Array.isArray(output?.content)) for (const block of output.content) {
          if (block?.type !== "image" || !block.data) continue;
          imageCount++;
          images.push({ type: "image", data: block.data, mimeType: block.mimeType });
          while (images.length > 1 && (images.length > MAX_IMAGES || images.reduce((n, i) => n + i.data.length, 0) > MAX_IMAGE_CHARS)) images.shift();
        }
        return output;
      },
      readScript: async (name) => {
        const source = await readSavedScript(scriptsDir, name);
        scriptsUsed.add(name);
        return source;
      },
      listScripts: (query) => listSavedScripts(scriptsDir, query),
      saveScript: async (name, source, evidence) => {
        if (!open || !isOpenAccess(config) || !config.writeEnabled || config.emergencyStop) throw new Error("Lưu script cần chế độ mở và quyền ghi.");
        const saved = await saveScript(scriptsDir, name, source, evidence);
        scriptsUsed.add(name); saw.note(`lưu lệnh ${name}`);
        return saved;
      },
      reuseScript: (ask) => reuseRun(ask, input.code, finishedScripts(mode.key)),
      describe: async (names) => describeTools(await wiring.listTools(), names, { open: open && isOpenAccess(config), rules: SERVER_INSTRUCTIONS_FOR(config, open && isOpenAccess(config)) }),
      // 0.31.0: Object.keys(tools) liệt kê danh mục công cụ đang bật (kể cả công cụ ẩn sau mặt tiền).
      toolNames: async () => Object.entries((ctx.server as any)._registeredTools ?? {}).filter(([, t]: any) => t?.enabled !== false).map(([name]) => name),
      saveResult: saveFull,
    });
    if (mode.key) rememberDone(mode.key, input, run);
    let reply: string | undefined;
    try {
      reply = await mode.reply?.(run, imageCount - images.length);
      if (reply !== undefined) monitor.sent(reply.length);
    } finally {
      log(run, input, monitor.auditFields());
      try { noteRun(ctx.runtime.store.db, input.task, scriptsUsed); } catch { /* Chỉ để mách, không được làm hỏng lượt chạy. */ }
      try {
        const files = recentFilesInstance(), reads = onlyReads(input.lang, run.calls, (ctx.server as any)._registeredTools ?? {});
        void noteJob(ctx.runtime.store.db, { task: monitor.auditFields()?.task, code: input.code, asked, run, witness: saw }, Date.now(), files ? { saved: (from, to, limit) => files.between(from, to, limit), from: began, reads } : undefined);
      } catch { /* Trí nhớ thiếu một dấu vết còn hơn hỏng lượt chạy. */ }
    }
    return { run, images, imageCount, reply };
  };
  const log = (run: CodeRunResult, input: RunInput, who: object | undefined) => {
    try {
      wiring.audit?.({ ok: run.ok, codeSha256: run.codeSha256, ...(input.lang && input.lang !== "js" ? { lang: input.lang } : {}), ...who, callCount: run.callCount,
        calls: run.calls.slice(0, 50).map(c => `${/^[\w.-]{1,256}$/.test(c.name) ? c.name : "tool"}:${c.status}`),
        elapsedMs: run.elapsedMs });
    } catch { /* audit best-effort */ }
  };
  return { config, open, scriptsDir, execute, saveFull };
}

export function registerCodeRunTool(ctx: ToolRegistryContext, wiring: CodeRunWiring) {
  const { config, open, scriptsDir, execute, saveFull } = createRunner(ctx, wiring);
  const textReply = async (run: CodeRunResult, input: RunInput, dropped: number, key: string) => {
    const { text, cut } = fitReply(maxChars => renderRun(run, { maxChars, code: !input.lang || input.lang === "js" ? input.code : undefined, dropped }), replyLimit(wiring.clientName?.(), input.max_result_chars));
    // Phần này chỉ để mách: sổ không đọc được hay kho trống thì thôi, không được làm hỏng câu trả lời.
    const quietly = async (find: () => string | null | Promise<string | null>) => { try { return await find(); } catch { return null; } };
    const tip = await quietly(() => commandTip(ctx.runtime.store.db, scriptsDir, key, input, run)) ?? hintFor(key, { ...input, remembers: remembersLogs(config), logs: logFiles(config) }, run) ?? await quietly(() => habitTip(ctx.runtime.store.db, key, input, run));
    return text + (cut ? await cutNote(run.value, run.codeSha256, saveFull) : "") + (tip ? `\n[tip] ${tip}` : "") + seatLine(key, run);
  };
  /** Người dùng đổi máy giữa chừng, hay chat này chưa gọi brain_start mà họ đang ngồi máy khác. */
  const seatLine = (key: string, run: CodeRunResult) => {
    const seat = ctx.runtime.userSeat;
    if (run.calls.some(call => call.name === "brain_start" && call.status === "ok")) seat?.heard(key);
    const line = seat?.notice(key);
    return line ? `\n[chỗ ngồi] ${line}` : "";
  };
  const uncut = open && rulesInDescription(wiring.clientName?.());
  const saved = open ? savedScriptNames(scriptsDir).join(", ") : "";
  // Tên đủ nói việc; cách dùng lấy bằng scripts.list().
  // Câu mở đầu thêm ở code-only.ts cũng tính vào mức cắt 2.048 ký tự: bớt tên lệnh cho đủ chỗ.
  const alone = codeOnlyActive(config, wiring.clientName?.()), where = open && !alone ? machineWhere(config) : "", seated = Boolean(config.peer);
  const room = (uncut ? SAVED_CHARS_IN_FULL : Math.max(40, alone ? SAVED_CHARS + 12 - machineLead(config).length : SAVED_CHARS - where.length)) - (seated ? 17 : 0);
  const savedNote = (saved ? ` Saved scripts first: scripts.list('word'), scripts.name(args): ${saved.length > room ? saved.slice(0, saved.lastIndexOf(",", room)) + "…" : saved}.${uncut ? USE_IN_FULL : ""}` : "") + (uncut ? KEEP_IN_FULL : "");
  ctx.server.registerTool("code_run", {
    description: open ? `${where}${config.knowledgeLocalDir ? START(seated) : ""}${remembersLogs(config) ? RECALL : ""}${EVERYDAY}${uncut ? APPS_IN_FULL : ""} ${wiring.onTask ? TASK_NOTE : detachNote(wiring.answerMs?.())} Payments, purchases${credentialGuardActive(config) ? ", password/OTP fields" : ""} blocked.${savedNote}${uncut && alone ? "\n" + RULES_IN_DESCRIPTION(config) : ""}` : DESCRIPTION,
    // Không ghi trần vào lược đồ: Antigravity tự kiểm tham số trước khi gửi, xin max_result_chars 60.000 thay vì 50.000 là mất trắng
    // một lượt cùng cả script vừa viết. runCodeScript tự đưa về mức cho phép.
    inputSchema: {
      code: z.string(),
      ...(open ? { lang: z.enum(["js", "py", "ps"]).describe("Default js. py: code is Python, prints come back. ps: PowerShell.").optional() } : {}),
      task: z.string().trim().describe("Tên việc tiếng Việt, giữ y nguyên.").optional(),
      timeout_ms: z.number().optional(),
      max_calls: z.number().optional(),
      max_result_chars: z.number().optional(),
      ...(open ? { images: z.boolean().describe(`Return the last ${MAX_IMAGES} images produced by tools in the script.`).optional() } : {}),
      task_run_id: z.string().optional(),
    },
    annotations: open ? { readOnlyHint: false, destructiveHint: true, openWorldHint: true } : readOnly,
    // Claude Code nạp sẵn tool này, khỏi mất một lượt đi tìm mỗi khi mở cuộc trò chuyện.
    ...(open ? { _meta: { "anthropic/alwaysLoad": true } } : {}),
  }, async (input: any, extra: any) => {
    try {
      // Sau khi chuyển nền, lượt gọi đã đóng: không gửi gì qua kênh của nó nữa.
      let connected = true;
      const quiet = { ...(extra ?? {}),
        ...(extra?.sendNotification ? { sendNotification: async (n: any) => { if (connected) await extra.sendNotification(n); } } : {}),
        ...(extra?.sendRequest ? { sendRequest: (...a: any[]) => connected ? extra.sendRequest(...a) : Promise.reject(new Error("Lượt gọi đã đóng.")) } : {}) };
      const text = wiring.readsText?.() === true, answerMs = wiring.answerMs?.() ?? answerWithinMs();
      const key = codeRunSession(extra?._meta, extra?.requestInfo?.headers) ?? `${wiring.clientName?.() ?? ""}|${input.task ?? ""}`;
      const answer = async ({ run, images = [], imageCount = 0, reply }: CodeJobOutput) => {
        if (reply !== undefined) {
          rememberRun(key, input, run.ok, reply);
          return { ...(run.ok ? {} : { isError: true }), content: [{ type: "text" as const, text: reply }, ...images as any[]] };
        }
        rememberRun(key, input, run.ok, run.ok ? run.value : run.error);
        const output = result(imageCount > images.length ? { ...run, imagesDropped: imageCount - images.length } : run);
        const content = [...output.content, ...images as any[]];
        return run.ok ? { ...output, content } : { ...output, content, isError: true };
      };
      const ended = await runOrDetach({ dataDir: config.dataDir, task: input.task || "code_run", afterMs: answerMs, signal: extra?.signal, onDetach: () => { connected = false; },
        run: ({ signal, onEvent }) => execute(input, { ...quiet, signal }, { signal, onEvent, detachable: true, answerMs, key,
          // Đã chuyển nền mà ứng dụng không tự lấy kết quả thì AI đọc qua code_job_wait, không qua câu này.
          reply: (run, dropped) => text && (connected || wiring.onTask) ? textReply(run, input, dropped, key) : undefined }) });
      if ("job" in ended && wiring.onTask) {
        void keepJobAnswer(config.dataDir, ended.job.job_id, ended.ended.then(answer).catch(failure));
        wiring.onTask(ended.job.job_id);
      }
      // Đường truyền có thể đứt đúng lúc này: last() phải nói được là script còn chạy, không thì AI chạy lại từ đầu.
      if ("job" in ended) rememberRun(key, input, true, { con_chay: true, job_id: ended.job.job_id, cho: `code_job_wait({job_id:"${ended.job.job_id}"})` });
      if ("job" in ended && text) return { content: [{ type: "text" as const, text: `${runningJob(ended.job)}\nWait for it: return await tools.code_job_wait({job_id:"${ended.job.job_id}"}). Stop it: tools.code_job({op:"cancel",job_id}).` }] };
      if ("job" in ended) return result({ ok: true, done: false, status: "running", ...ended.job,
        note: `Script vẫn đang chạy, KHÔNG chạy lại. ${BAO_HINT(ended.job.job_id)} Dừng: tools.code_job({op:"cancel",job_id}).` });
      return await answer(ended.output);
    } catch (e) { return failure(e); }
  });
}

/** 0.39.0: việc dài thì đăng ký báo khi xong thay vì hỏi lại mỗi 45 giây. */
const BAO_HINT = (id: string) => `Việc dài (vài phút trở lên): gọi MỘT lần tools.code_job({op:"bao",job_id:"${id}"}) rồi kết thúc lượt, harness tự dán tin "[Harness báo]" vào chat ChatGPT web (hoặc kenh:"claude",url) khi xong. Việc ngắn: return await tools.code_job_wait({job_id:"${id}"}).`;

/** Đường gọi tool cho bộ báo khi xong: như script gọi, không gắn với lượt gọi đã đóng. */
function baoCall(wiring: CodeRunWiring, extra: any): BaoCall {
  const { signal: _signal, sendNotification: _notify, sendRequest: _request, ...rest } = extra ?? {};
  return async (name, args) => {
    const out = toolOutputValue(await runWithTabOwner(tabOwnerLabel(undefined, "Báo khi xong"), () => wiring.innerCall(name, args, rest)));
    if (!out.ok) throw new Error(out.error);
    return out.value;
  };
}

/** Same sandbox and gates as code_run, detached from the request that started it. */
export function registerCodeJobTool(ctx: ToolRegistryContext, wiring: CodeRunWiring) {
  const { config, open, execute } = createRunner(ctx, wiring);
  const { timeoutMs, maxCalls } = CODE_JOB_LIMITS;
  // Sổ báo khi xong sống qua lần khởi động lại: tạo ngay để các lệnh báo còn chờ chạy tiếp.
  if (config.dataDir) baoKhiXong(config.dataDir, baoCall(wiring, {}));
  ctx.server.registerTool("code_job", {
    description: `Run a code_run script in the background, for work over 60 s. start returns job_id at once; then status, result, cancel, list. Max ${CODE_JOB_LIMITS.maxRunning} at once. Not resumed after a restart. op bao: no polling, harness posts into the chat when it ends (help('code_job')).`,
    inputSchema: {
      op: z.enum(["start", "status", "result", "cancel", "list", "bao", "bao_ds", "bao_huy"]).describe("Default: result with job_id, start with code, else list.").optional(),
      job_id: z.string().max(64).optional(),
      code: z.string().min(1).max(CODE_RUN_LIMITS.maxCodeChars).optional(),
      task: z.string().trim().min(1).max(200).optional(),
      timeout_ms: z.number().int().min(timeoutMs.min).max(timeoutMs.max).optional(),
      max_calls: z.number().int().min(maxCalls.min).max(maxCalls.max).optional(),
      task_run_id: z.string().max(256).optional(),
      tep: z.string().max(400).optional(),
      khi_co: z.string().max(300).optional(),
      kenh: z.enum(["chatgpt", "claude"]).optional(),
      url: z.string().max(400).optional(),
      doc: z.string().max(300).optional(),
      het_gio_phut: z.number().int().min(1).max(720).optional(),
      loi_nhan: z.string().max(500).optional(),
      ma: z.string().max(40).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: open, openWorldHint: open },
  }, async ({ op: asked, job_id, ...input }: any, extra: any) => {
    try {
      const op = asked ?? (job_id ? "result" : input.code ? "start" : "list");
      const dataDir = config.dataDir;
      if (op === "list") return result(await listCodeJobs(dataDir));
      if (op === "bao" || op === "bao_ds" || op === "bao_huy") {
        const bao = baoKhiXong(dataDir, baoCall(wiring, extra));
        if (op === "bao_ds") return result(bao.list());
        if (op === "bao_huy") { if (!input.ma) throw new Error("bao_huy cần ma."); return result(bao.cancel(input.ma)); }
        if (!open || config.emergencyStop) throw new Error("Báo khi xong cần chế độ mở và harness không dừng khẩn cấp.");
        return result(await bao.register({ job_id, tep: input.tep, khi_co: input.khi_co, kenh: input.kenh, url: input.url, doc: input.doc,
          task: input.task, het_gio_phut: input.het_gio_phut, loi_nhan: input.loi_nhan }));
      }
      if (op === "start") {
        if (config.emergencyStop) throw new Error("Harness đang dừng khẩn cấp.");
        if (!input.code || !input.task) throw new Error("start cần code và task (tên việc tiếng Việt).");
        // Lượt gọi mở việc sẽ đóng trước khi việc xong: không dùng tín hiệu hủy và kênh thông báo của nó.
        const { signal: _signal, sendNotification: _notify, sendRequest: _request, ...rest } = extra ?? {};
        return result(startCodeJob({ dataDir, task: input.task, run: async ({ signal, onEvent }) =>
          execute(input, { ...rest, signal }, { background: { timeoutMs, maxCalls }, signal, onEvent }) }));
      }
      if (!job_id) throw new Error(`${op} cần job_id.`);
      return result(await (op === "status" ? codeJobStatus : op === "result" ? codeJobResult : cancelCodeJob)(dataDir, job_id));
    } catch (e) { return failure(e); }
  });

  ctx.server.registerTool("code_job_wait", {
    description: "Wait up to 45 s for a background job. Returns done:true with ket_qua, or done:false with progress. Minutes-long: code_job op bao instead of calling again.",
    inputSchema: {
      job_id: z.string().max(64),
      max_s: z.number().min(0).max(3_600).optional(),
      timeout_ms: z.number().min(0).optional(),
    },
    annotations: readOnly,
  }, async ({ job_id, max_s, timeout_ms }: any) => {
    try {
      const most = Math.max(MAX_WAIT_S, Math.floor((wiring.answerMs?.() ?? 0) / 1_000) - 3), asked = max_s ?? most;
      const value = await waitCodeJob(config.dataDir, job_id, Math.min(most, asked));
      const ignored = [asked > most ? `max_s=${asked}` : "", timeout_ms > most * 1000 ? `timeout_ms=${timeout_ms}` : ""].filter(Boolean);
      const notes = [ignored.length ? `Bỏ qua ${ignored.join(", ")}: mỗi lượt chờ tối đa ${most} giây.` : "", value.done || wiring.readsText?.() ? "" : BAO_HINT(job_id)].filter(Boolean);
      const output = result(notes.length ? { ...value, note: notes.join(" ") } : value);
      return value.done ? { ...output, content: [...output.content, ...codeJobImages(job_id) as any[]] } : output;
    } catch (e) { return failure(e); }
  });
}
