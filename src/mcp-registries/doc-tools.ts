import { z } from "zod";
import { DocToolError } from "../doc-python.js";
import { DOC_WAIT_S, DocTools } from "../doc-tools.js";
import { destructive, readOnly, resultWithImages, reversibleMutation, type ToolRegistryContext } from "./shared.js";

/** Asking about a failed job, or running a script that exits non-zero, is a call that worked: the caller reads ok itself. */
const REPORTS_FAILURE = /^(?:office_word_|ps_script_run$|script_from_file$)/;

/** Every reply carries ok and elapsed_ms; a failure adds error_code and error_message. */
export function stepTools(server: ToolRegistryContext["server"]) {
  return (name: string, description: string, inputSchema: any, annotations: any, run: (input: any, extra: any) => Promise<any>) =>
    server.registerTool(name, { description, inputSchema, annotations }, async (input: any, extra: any) => {
      const started = Date.now();
      const reply = (value: any) => resultWithImages({ ok: true, elapsed_ms: Date.now() - started, ...value });
      try {
        const value = await run(input, extra);
        return value?.ok === false && !REPORTS_FAILURE.test(name) ? { ...reply(value), isError: true } : reply(value);
      } catch (error: any) {
        const known = error instanceof DocToolError;
        return { ...reply({ ok: false, error_code: known ? error.code : "INVALID_REQUEST", error_message: String(error?.message ?? error), ...(known ? error.extra : {}) }), isError: true };
      }
    });
}

/** High-level Word and PDF steps. */
export function registerDocTools(ctx: ToolRegistryContext) {
  const { server, runtime } = ctx;
  const docs = new DocTools(runtime.config, runtime.files, runtime), add = stepTools(server);
  const path = z.string(), timeout_s = z.number().int().min(5).max(600).optional();
  const edit = { path, out: z.string(), count_pages: z.boolean().optional() };

  add("office_word_job", "Word in its own hidden process with a deadline: export_pdf, or run_steps on a copy. Returns the file or a job_id.", {
    op: z.enum(["export_pdf", "run_steps", "run_macro_steps"]), input: path, output: z.string().optional(),
    steps: z.array(z.enum(["accept_revisions", "update_fields"])).max(2).optional(), timeout_s, wait_s: z.number().int().min(0).max(DOC_WAIT_S).optional(),
  }, reversibleMutation, input => docs.wordJob(input));
  add("office_word_job_status", "Status and result of a Word job; wait_s waits for it.", { job_id: z.string(), wait_s: z.number().int().min(0).max(DOC_WAIT_S).optional() }, readOnly, input => docs.jobStatus(input.job_id, input.wait_s));
  add("office_word_kill_mine", "Stop one Word job and only the Word it started.", { job_id: z.string() }, destructive, input => docs.killJob(input.job_id));
  add("office_open_for_user", "Open a document or an https:// page on the user's screen, at whichever computer they are sitting (there a file is a read-only copy); a downloaded file opens as an unblocked copy. browser: the profile for a page, by its label in coc_coc_browsers.", { path, app: z.enum(["word", "excel", "powerpoint", "foxit"]).optional(), browser: z.string().max(80).optional() }, reversibleMutation, input => docs.openForUser(input));
  add("office_fix_runts", "Find and fix paragraphs whose last line has only 1-2 words (chữ mồ côi) in a .docx, measured by Word; a fix is undone if pages grow or the signature moves. check_only:true lists them and writes nothing (no out).", {
    path, out: z.string().optional(), check_only: z.boolean().optional(), min_words: z.number().int().min(1).max(5).optional(), min_ratio: z.number().min(0).max(0.5).optional(), max_condense_pt: z.number().min(0).max(0.3).optional(),
    scope: z.enum(["body", "all"]).optional(), widow_orphan: z.boolean().optional(), render_pages: z.boolean().optional(), timeout_s,
  }, reversibleMutation, input => docs.fixRunts(input));

  const pages = z.union([z.array(z.number().int().min(1)).min(1).max(500), z.literal("all")]).optional();
  add("pdf_pages_view", "PDF pages as images, up to 8 per call; no OCR.", {
    path, pages, start_page: z.number().int().optional(), end_page: z.number().int().optional(), dpi: z.number().min(30).max(400).optional(), max_width: z.number().int().min(100).max(4000).optional(),
    format: z.enum(["png", "jpeg"]).optional(), crop: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number(), unit: z.enum(["mm", "ratio"]).optional() }).optional(),
  }, readOnly, (input, extra) => docs.viewPages("pdf_pages_view", input, extra?.signal));
  add("pdf_contact_sheet", "Many PDF pages on one image.", { path, pages, cols: z.number().int().min(1).max(12).optional(), dpi: z.number().min(20).max(150).optional() },
    readOnly, (input, extra) => docs.viewPages("pdf_contact_sheet", input, extra?.signal));

  add("docx_replace", "Replace text in a .docx and keep formatting, also when Word split it into runs.", {
    ...edit, pairs: z.array(z.object({ find: z.string().min(1), replace: z.string() })).min(1).max(200), match_case: z.boolean().optional(), whole_word: z.boolean().optional(),
  }, reversibleMutation, input => docs.edit("docx_replace", input));
  add("docx_doi_chieu", "Edit a .docx as a comparison copy (old struck red, new yellow, a comment with the reason) plus a clean copy and a summary table. Blocks deletions without a reason.", {
    path, out_doi_chieu: z.string().optional(), out_ban_sach: z.string().optional(), out_bang: z.string().optional(), tieu_de: z.string().max(200).optional(), count_pages: z.boolean().optional(),
    sua_list: z.array(z.object({ tim: z.string().optional(), lan: z.number().int().min(1).optional(), tu_doan: z.string().optional(), den_doan: z.string().optional(), thay: z.string().optional(), ly_do: z.string(), can_cu: z.string().optional(), chuyen_toi: z.string().optional() })).min(1).max(200),
  }, reversibleMutation, input => docs.doiChieu(input));
  add("docx_fill_signature", "Write names under titles in the signature block.", { ...edit, slots: z.array(z.object({ label: z.string().min(1), name: z.string().min(1) })).min(1).max(20) },
    reversibleMutation, input => docs.edit("docx_fill_signature", input));
  add("docx_keep_together", "Keep the signature block, or from_text..to_text, on one page.", { ...edit, block: z.literal("signature").optional(), from_text: z.string().optional(), to_text: z.string().optional() },
    reversibleMutation, input => docs.edit("docx_keep_together", input));
  add("docx_fit_pages", "Shrink a .docx to max_pages inside Decree 30 limits, lightest change first.", {
    path, out: z.string(), max_pages: z.number().int().min(1).max(500), steps: z.array(z.enum(["spacing", "margins", "font"])).min(1).optional(), min_font_pt: z.number().min(13).max(14).optional(), timeout_s,
  }, reversibleMutation, input => docs.fitPages(input));
  add("docx_mail_merge", "One .docx per row from a template with {{fields}}; optional combined PDF.", {
    template: path, out_dir: z.string(), rows: z.array(z.record(z.string(), z.any())).max(500).optional(), csv: z.string().optional(), name_pattern: z.string().max(200).optional(), combined_pdf: z.boolean().optional(), timeout_s,
  }, reversibleMutation, input => docs.mailMerge(input));
}
