import { codeRunMonitor, codeRunSession } from "../code-run-monitor.js";
import { isOpenAccess, credentialGuardActive } from "../access-mode.js";
import { join } from "node:path";
import { z } from "zod";
import { CODE_RUN_LIMITS, answerWithinMs, codeRunToolAllowed, runCodeScript, toolOutputValue, type CodeRunEvent, type CodeRunOptions } from "../code-run.js";
import { baoKhiXong, type BaoCall } from "../bao-khi-xong.js";
import { CODE_JOB_LIMITS, cancelCodeJob, codeJobResult, codeJobImages, codeJobStatus, listCodeJobs, runInsideJob, runOrDetach, startCodeJob, waitCodeJob } from "../code-job.js";
import { describeTools, saveLongResult } from "../code-run-helpers.js";
import { listSavedScripts, readSavedScript, savedScriptNames, saveScript } from "../code-run-scripts.js";
import { longResultDir } from "../word-job.js";
import { failure, readOnly, result, type ToolRegistryContext } from "./shared.js";
import { runWithTabOwner, tabOwnerLabel } from "../tab-ownership.js";

export type CodeRunWiring = {
  clientName?: () => string | undefined;
  listTools: () => Promise<any[]>;
  innerCall: (name: string, args: Record<string, unknown>, extra: any) => Promise<any>;
  audit?: (detail: Record<string, unknown>) => void;
};

/** Under the 60 s that MCP clients allow one call. */
const MAX_WAIT_S = 45;

/** Screenshots cost many tokens, so a script returns them only on request. */
/** One pdf_pages_view batch. The byte cap keeps the reply under what the bridge carries. */
const MAX_IMAGES = 8, MAX_IMAGE_CHARS = 5_500_000;

const HELPERS = "Helpers: await help('tool'), wait(ms), retry(read,args), withTab(url, async t=>…): t.read(), t.controls(query), t.waitText(text), t.scroll(dy,{selectorId}).";
const LONG_RESULT = "Long values: fs_read resultFile.";
const DETACH = "Past 50 s the script keeps running and you get job_id: code_job_wait({job_id}).";

const DESCRIPTION = [
  "Run async JS that chains READ-ONLY local tools; only the returned value comes back.",
  "Call `await tools.fs_read({path})` or `callTool(name,args)`; tool errors throw.",
  "Calls return uncompacted structuredContent: fs_list {entries:[{name,path,type,size}]}, fs_read {text}, fs_search {hits:[{path,excerpt}]}, fs_stat {type,size,hash}.",
  `Writes, previews, terminal, browser are refused. No require/network. ${CODE_RUN_LIMITS.maxConcurrency} parallel calls.`,
  "Also help('tool').", DETACH, LONG_RESULT,
].join(" ");

type RunInput = { code: string; task?: string; timeout_ms?: number; max_calls?: number; max_result_chars?: number; images?: boolean; task_run_id?: string };
type RunMode = Pick<CodeRunOptions, "background" | "signal" | "detachable"> & { onEvent?: (event: CodeRunEvent) => void };

/** One script run with the same gates, tab owner, monitor and audit for code_run and code_job. */
function createRunner(ctx: ToolRegistryContext, wiring: CodeRunWiring) {
  const config = ctx.runtime.config;
  const open = isOpenAccess(config);
  const scriptsDir = config.codeScriptsDir || join(config.dataDir ?? "", "code-scripts");
  const execute = async (input: RunInput, extra: any, mode: RunMode = {}) => {
    let annotationsByName: Map<string, Record<string, unknown> | undefined> | null = null;
    const annotationsOf = async (name: string) => {
      // Facade members can remain callable while hidden from tools/list.
      if (open && isOpenAccess(config)) {
        const registry = (ctx.server as any)._registeredTools;
        return registry && Object.hasOwn(registry, name) && registry[name]?.enabled ? {} : undefined;
      }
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
    const images: any[] = [];
    let imageCount = 0;
    const run = await runCodeScript({
      code: input.code, timeoutMs: input.timeout_ms, maxCalls: input.max_calls, maxResultChars: input.max_result_chars,
      background: mode.background, signal: mode.signal, detachable: mode.detachable,
    }, {
      onEvent: mode.onEvent ? event => { monitor(event); mode.onEvent!(event); } : monitor,
      checkTool: async (name) => codeRunToolAllowed(name, await annotationsOf(name), open && isOpenAccess(config)),
      callTool: async (name, args) => {
        const withRun = input.task_run_id && args.task_run_id === undefined ? { ...args, task_run_id: input.task_run_id } : args;
        const output = await runWithTabOwner(tabOwnerLabel(input.task_run_id, input.task), () => mode.background ? runInsideJob(() => wiring.innerCall(name, withRun, extra)) : wiring.innerCall(name, withRun, extra));
        if (input.images === true && Array.isArray(output?.content)) for (const block of output.content) {
          if (block?.type !== "image" || !block.data) continue;
          imageCount++;
          images.push({ type: "image", data: block.data, mimeType: block.mimeType });
          while (images.length > 1 && (images.length > MAX_IMAGES || images.reduce((n, i) => n + i.data.length, 0) > MAX_IMAGE_CHARS)) images.shift();
        }
        return output;
      },
      readScript: (name) => readSavedScript(scriptsDir, name),
      listScripts: (query) => listSavedScripts(scriptsDir, query),
      saveScript: async (name, source, evidence) => {
        if (!open || !isOpenAccess(config) || !config.writeEnabled || config.emergencyStop) throw new Error("Lưu script cần chế độ mở và quyền ghi.");
        return saveScript(scriptsDir, name, source, evidence);
      },
      describe: async (names) => describeTools(await wiring.listTools(), names),
      // 0.31.0: Object.keys(tools) liệt kê danh mục công cụ đang bật (kể cả công cụ ẩn sau mặt tiền).
      toolNames: async () => Object.entries((ctx.server as any)._registeredTools ?? {}).filter(([, t]: any) => t?.enabled !== false).map(([name]) => name),
      saveResult: async (value, sha) => {
        const file = await saveLongResult(longResultDir(config), value, sha);
        // Chỉ báo đường dẫn khi fs_read đọc được nó với cấu hình roots hiện tại.
        try { return ctx.runtime.files.resolvePath(file); } catch { return null; }
      },
    });
    try {
      wiring.audit?.({ ok: run.ok, codeSha256: run.codeSha256, ...monitor.auditFields(), callCount: run.callCount,
        calls: run.calls.slice(0, 50).map(c => `${/^[\w.-]{1,256}$/.test(c.name) ? c.name : "tool"}:${c.status}`),
        elapsedMs: run.elapsedMs });
    } catch { /* audit best-effort */ }
    return { run, images, imageCount };
  };
  return { config, open, scriptsDir, execute };
}

export function registerCodeRunTool(ctx: ToolRegistryContext, wiring: CodeRunWiring) {
  const { config, open, scriptsDir, execute } = createRunner(ctx, wiring);
  const saved = open ? savedScriptNames(scriptsDir).join(", ") : "";
  // Tên đủ nói việc; cách dùng lấy bằng scripts.list().
  const savedNote = saved ? ` Saved scripts, check first: scripts.list('keyword'), scripts.name(args): ${saved.length > 240 ? saved.slice(0, 240) + "…" : saved}.` : "";
  ctx.server.registerTool("code_run", {
    description: open ? `Prefer one script for 3+ pages or files. Use withTab or close only tabs you opened in finally. Async JS can call any tool except code_run, including browser, writes and terminal. Payments, transfers and purchases blocked${credentialGuardActive(config) ? ", password/OTP fields blocked" : ""}. Use await tools.fs_read({path}) or await callTool(name,args). Tool errors throw. Check calls before retrying. No direct require/network. ${HELPERS} ${DETACH} ${LONG_RESULT}${savedNote}` : DESCRIPTION,
    inputSchema: {
      code: z.string().min(1).max(CODE_RUN_LIMITS.maxCodeChars),
      task: z.string().trim().min(1).describe("Tên việc tiếng Việt, giữ y nguyên.").optional(),
      timeout_ms: z.number().int().min(CODE_RUN_LIMITS.timeoutMs.min).max(CODE_RUN_LIMITS.timeoutMs.max).optional(),
      max_calls: z.number().int().min(CODE_RUN_LIMITS.maxCalls.min).max(CODE_RUN_LIMITS.maxCalls.max).optional(),
      max_result_chars: z.number().int().min(CODE_RUN_LIMITS.maxResultChars.min).max(CODE_RUN_LIMITS.maxResultChars.max).optional(),
      ...(open ? { images: z.boolean().describe(`Return the last ${MAX_IMAGES} images produced by tools in the script.`).optional() } : {}),
      task_run_id: z.string().max(256).optional(),
    },
    annotations: open ? { readOnlyHint: false, destructiveHint: true, openWorldHint: true } : readOnly,
  }, async (input: any, extra: any) => {
    try {
      // Sau khi chuyển nền, lượt gọi đã đóng: không gửi gì qua kênh của nó nữa.
      let connected = true;
      const quiet = { ...(extra ?? {}),
        ...(extra?.sendNotification ? { sendNotification: async (n: any) => { if (connected) await extra.sendNotification(n); } } : {}),
        ...(extra?.sendRequest ? { sendRequest: (...a: any[]) => connected ? extra.sendRequest(...a) : Promise.reject(new Error("Lượt gọi đã đóng.")) } : {}) };
      const ended = await runOrDetach({ dataDir: config.dataDir, task: input.task ?? "code_run", afterMs: answerWithinMs(), signal: extra?.signal, onDetach: () => { connected = false; },
        run: ({ signal, onEvent }) => execute(input, { ...quiet, signal }, { signal, onEvent, detachable: true }) });
      if ("job" in ended) return result({ ok: true, done: false, status: "running", ...ended.job,
        note: `Script vẫn đang chạy, KHÔNG chạy lại. ${BAO_HINT(ended.job.job_id)} Dừng: tools.code_job({op:"cancel",job_id}).` });
      const { run, images = [], imageCount = 0 } = ended.output;
      const output = result(imageCount > images.length ? { ...run, imagesDropped: imageCount - images.length } : run);
      const content = [...output.content, ...images as any[]];
      return run.ok ? { ...output, content } : { ...output, content, isError: true };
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
      op: z.enum(["start", "status", "result", "cancel", "list", "bao", "bao_ds", "bao_huy"]),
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
  }, async ({ op, job_id, ...input }: any, extra: any) => {
    try {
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
      const asked = max_s ?? MAX_WAIT_S;
      const value = await waitCodeJob(config.dataDir, job_id, Math.min(MAX_WAIT_S, asked));
      const ignored = [asked > MAX_WAIT_S ? `max_s=${asked}` : "", timeout_ms > MAX_WAIT_S * 1000 ? `timeout_ms=${timeout_ms}` : ""].filter(Boolean);
      const notes = [ignored.length ? `Bỏ qua ${ignored.join(", ")}: mỗi lượt chờ tối đa ${MAX_WAIT_S} giây.` : "", value.done ? "" : BAO_HINT(job_id)].filter(Boolean);
      const output = result(notes.length ? { ...value, note: notes.join(" ") } : value);
      return value.done ? { ...output, content: [...output.content, ...codeJobImages(job_id) as any[]] } : output;
    } catch (e) { return failure(e); }
  });
}
