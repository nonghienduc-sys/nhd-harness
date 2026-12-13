import { codeRunMonitor, codeRunSession } from "../code-run-monitor.js";
import { isOpenAccess, credentialGuardActive } from "../access-mode.js";
import { join } from "node:path";
import { z } from "zod";
import { CODE_RUN_LIMITS, codeRunToolAllowed, runCodeScript } from "../code-run.js";
import { describeTools, saveLongResult } from "../code-run-helpers.js";
import { listSavedScripts, readSavedScript, savedScriptNames } from "../code-run-scripts.js";
import { failure, readOnly, result, type ToolRegistryContext } from "./shared.js";
import { runWithTabOwner, tabOwnerLabel } from "../tab-ownership.js";

export type CodeRunWiring = {
  clientName?: () => string | undefined;
  listTools: () => Promise<any[]>;
  innerCall: (name: string, args: Record<string, unknown>, extra: any) => Promise<any>;
  audit?: (detail: Record<string, unknown>) => void;
};

/** Screenshots cost many tokens, so a script returns them only on request. */
const MAX_IMAGES = 4;

const HELPERS = "Helpers: help('tool'), wait(ms), retry(read,args), withTab(url, async t=>…): t.read(), t.controls(query), t.waitText(text), t.scroll(dy,{selectorId}).";
const LONG_RESULT = "Long values: fs_read resultFile.";

const DESCRIPTION = [
  "Run async JS that chains READ-ONLY local tools; only the returned value comes back.",
  "Call `await tools.fs_read({path})` or `callTool(name,args)`; tool errors throw.",
  "Calls return uncompacted structuredContent: fs_list {entries:[{name,path,type,size}]}, fs_read {text}, fs_search {hits:[{path,excerpt}]}, fs_stat {type,size,hash}.",
  `Writes, previews, terminal, browser are refused. No require/network. ${CODE_RUN_LIMITS.maxConcurrency} parallel calls.`,
  "Also help('tool').", LONG_RESULT,
].join(" ");

export function registerCodeRunTool(ctx: ToolRegistryContext, wiring: CodeRunWiring) {
  const config = ctx.runtime.config;
  const open = isOpenAccess(config);
  const scriptsDir = config.codeScriptsDir || join(config.dataDir ?? "", "code-scripts");
  const saved = open ? savedScriptNames(scriptsDir).join(", ") : "";
  // Tên đủ nói việc; cách dùng lấy bằng scripts.list().
  const savedNote = saved ? ` Saved scripts, check first: scripts.list('keyword'), scripts.name(args): ${saved.length > 240 ? saved.slice(0, 240) + "…" : saved}.` : "";
  ctx.server.registerTool("code_run", {
    description: open ? `Prefer one script for 3+ pages or files. Use withTab or close only tabs you opened in finally. Async JS can call any tool except code_run, including browser, writes and terminal. Payments, transfers and purchases blocked${credentialGuardActive(config) ? ", password/OTP fields blocked" : ""}. Use await tools.fs_read({path}) or await callTool(name,args). Tool errors throw. Check calls before retrying. No direct require/network. ${HELPERS} ${LONG_RESULT}${savedNote}` : DESCRIPTION,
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
      }, {
        onEvent: monitor,
        checkTool: async (name) => codeRunToolAllowed(name, await annotationsOf(name), open && isOpenAccess(config)),
        callTool: async (name, args) => {
          const withRun = input.task_run_id && args.task_run_id === undefined ? { ...args, task_run_id: input.task_run_id } : args;
          const output = await runWithTabOwner(tabOwnerLabel(input.task_run_id, input.task), () => wiring.innerCall(name, withRun, extra));
          if (input.images === true && Array.isArray(output?.content)) for (const block of output.content) {
            if (block?.type !== "image" || !block.data) continue;
            imageCount++;
            images.push({ type: "image", data: block.data, mimeType: block.mimeType });
            if (images.length > MAX_IMAGES) images.shift();
          }
          return output;
        },
        readScript: (name) => readSavedScript(scriptsDir, name),
        listScripts: (query) => listSavedScripts(scriptsDir, query),
        describe: async (names) => describeTools(await wiring.listTools(), names),
        saveResult: async (value, sha) => {
          const file = await saveLongResult(join(config.dataDir, "code-run-results"), value, sha);
          // Chỉ báo đường dẫn khi fs_read đọc được nó với cấu hình roots hiện tại.
          try { return ctx.runtime.files.resolvePath(file); } catch { return null; }
        },
      });
      try {
        wiring.audit?.({ ok: run.ok, codeSha256: run.codeSha256, ...monitor.auditFields(), callCount: run.callCount,
          calls: run.calls.slice(0, 50).map(c => `${/^[\w.-]{1,256}$/.test(c.name) ? c.name : "tool"}:${c.status}`),
          elapsedMs: run.elapsedMs });
      } catch { /* audit best-effort */ }
      const output = result(imageCount > images.length ? { ...run, imagesDropped: imageCount - images.length } : run);
      const content = [...output.content, ...images];
      return run.ok ? { ...output, content } : { ...output, content, isError: true };
    } catch (e) { return failure(e); }
  });
}
