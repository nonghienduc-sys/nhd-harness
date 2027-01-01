import { z } from "zod";
import { isOpenAccess } from "../access-mode.js";
import { CODE_RUN_LIMITS } from "../code-run.js";
import { grepFile } from "../fs-grep.js";
import { PYTHON_LIMITS, runPython } from "../python-run.js";
import { pythonShows } from "../show-command.js";
import { addFilm, checkDeadlines, dropFilm, startRunner, viewQueue } from "../video-queue-control.js";
import { pythonToolCaller, type CodeRunWiring } from "./code-run-tools.js";
import { destructive, failure, readOnly, result, reversibleMutation, type ToolRegistryContext } from "./shared.js";

/** 0.25.5: steps that used to need a temp file plus a PowerShell round trip. */
export function registerCodeModeTools(ctx: ToolRegistryContext, wiring?: CodeRunWiring) {
  const { server, runtime } = ctx;
  const { config, files } = runtime;
  /** Same switches as terminal_execute: these tools start programs. */
  const assertPrograms = () => {
    if (config.emergencyStop || !config.terminalEnabled) throw new Error("Terminal is disabled.");
    if (!isOpenAccess(config)) throw new Error("Chỉ chạy được ở chế độ mở; dùng terminal_preview.");
  };

  server.registerTool("python_run", {
    description: "Run a Python code string, no temp file. args is a global; print JSON to get json back. The code can call NHD tools: tools.fs_read(path=...). Returns {code,stdout,stderr,json?}. Payments blocked.",
    inputSchema: {
      code: z.string().min(1).max(PYTHON_LIMITS.maxCodeChars),
      args: z.any().optional(),
      cwd: z.string().optional(),
      timeout_ms: z.number().int().min(PYTHON_LIMITS.timeoutMs.min).max(PYTHON_LIMITS.timeoutMs.max).optional(),
      max_calls: z.number().int().min(1).max(CODE_RUN_LIMITS.maxCalls.max).optional(),
    },
    annotations: destructive,
  }, async ({ code, args, cwd, timeout_ms, max_calls }: any, extra: any) => {
    try {
      assertPrograms();
      await runtime.userSeat?.assertHere(pythonShows(code), code);
      const images: any[] = [];
      const output = result(await runPython({ code, args, timeoutMs: timeout_ms, cwd: files.resolvePath(cwd ?? config.roots.at(-1)!), signal: extra?.signal, maxCalls: max_calls,
        callTool: wiring && pythonToolCaller(ctx, wiring, extra, images) }));
      return images.length ? { ...output, content: [...output.content, ...images] } : output;
    } catch (e) { return failure(e); }
  });

  server.registerTool("fs_grep", {
    description: "Find text or a regex in one large text file; returns only matching passages with line numbers. Secrets are redacted.",
    inputSchema: {
      path: z.string(), pattern: z.string().min(1).max(1_000), regex: z.boolean().optional(), case_sensitive: z.boolean().optional(),
      context_lines: z.number().int().min(0).max(50).optional(), max_hits: z.number().int().min(1).max(500).optional(),
    },
    annotations: readOnly,
  }, async ({ path, ...input }: any) => {
    try { return result(await grepFile(files.resolvePath(path), input)); } catch (e) { return failure(e); }
  });

  server.registerTool("video_queue", {
    description: "Film export queue: xem, them, bo, chay (starts the runner, never waits for a film), han_dang (films that miss their post time).",
    inputSchema: {
      op: z.enum(["xem", "them", "bo", "chay", "han_dang"]),
      ten: z.string().max(200).optional(), loai: z.enum(["xuong", "khac"]).optional(), ten_tep: z.string().max(200).optional(), lam_lai: z.boolean().optional(),
      gio_dang: z.array(z.object({ ten: z.string().max(200), luc: z.string().max(40) })).max(50).optional(),
    },
    annotations: reversibleMutation,
  }, async ({ op, ten, loai, ten_tep, lam_lai, gio_dang }: any) => {
    try {
      const dir = config.videoQueueDir ?? "";
      if (op === "xem") return result(await viewQueue(dir));
      if (op === "han_dang") {
        if (!gio_dang?.length) throw new Error("han_dang cần gio_dang: [{ten, luc}].");
        return result(checkDeadlines(await viewQueue(dir), gio_dang));
      }
      assertPrograms();
      if (op === "chay") return result(await startRunner(dir));
      if (!ten) throw new Error(`${op} cần ten (tên thư mục phim).`);
      return result(op === "them" ? await addFilm(dir, { ten, loai, ten_tep, lam_lai }) : await dropFilm(dir, ten));
    } catch (e) { return failure(e); }
  });
}
