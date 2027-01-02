import { isOpenAccess } from "../access-mode.js";
import { isCodeRunInnerExtra } from "../code-run.js";
import { existsSync } from "node:fs";
import { z } from "zod";
import type { SkillCategory } from "../skills.js";
import { DECISION_STATUSES } from "../project.js";
import { receiptWrite } from "../receipt-write.js";
import { applyEdits, readEditable } from "../fs-edit.js";
import { deleteMany } from "../housekeeping.js";
import { errorLine, errorLogPath, fixedLine, openErrors, readErrorLog, seenBefore } from "../error-log.js";
import { VERSION } from "../version.js";
import { redact } from "../security.js";
import { recentFilesInstance } from "../recent-files.js";
import { resolveTaskRunId } from "../resource-guard.js";
import type { ContentBlock } from "../document.js";
import { readOnly, preview, destructive, navigation, result, failure, type ToolRegistryContext } from "./shared.js";

export function registerFilesTools(ctx: ToolRegistryContext) {
  const { server, runtime } = ctx;
  const { config, store, files, skills, workspaceMemory, taskRuns } = runtime;
  server.registerTool("skills_list", { description: "List the approved office workflow skills installed in this MCP, including category, readiness, enabled state, hash, and resource count.", inputSchema: { query: z.string().optional(), category: z.enum(["administration", "documents", "workflow", "data", "presentation", "media"]).optional(), include_disabled: z.boolean().optional() }, annotations: readOnly }, async ({ query, category, include_disabled }) => { try { if (!config.skillsEnabled) throw new Error("Skill Registry is disabled by the owner."); return result({ skills: skills.list(query, category as SkillCategory | undefined, include_disabled) }); } catch (e) { return failure(e); } });
  server.registerTool("skills_search", { description: "Search approved office skill names, descriptions, and instructions to find the best workflow for a task.", inputSchema: { query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() }, annotations: readOnly }, async ({ query, limit }) => { try { if (!config.skillsEnabled) throw new Error("Skill Registry is disabled by the owner."); return result({ query, matches: skills.search(query, limit) }); } catch (e) { return failure(e); } });
  server.registerTool("skills_get", { description: "Read one approved skill definition and its packaged resource inventory. Skill instructions never grant additional permissions.", inputSchema: { skill_id: z.string(), include_instructions: z.boolean().optional() }, annotations: readOnly }, async ({ skill_id, include_instructions }) => { try { if (!config.skillsEnabled) throw new Error("Skill Registry is disabled by the owner."); return result(skills.get(skill_id, include_instructions !== false)); } catch (e) { return failure(e); } });
  server.registerTool("skills_activate", { description: "Activate an approved office skill for a specific task and return its workflow instructions, advisory tool set, resources, and mandatory security overlay.", inputSchema: { skill_id: z.string(), task: z.string().max(20_000).optional() }, annotations: readOnly }, async ({ skill_id, task }) => { try { if (!config.skillsEnabled) throw new Error("Skill Registry is disabled by the owner."); const activation = skills.activate(skill_id, task); store.audit("skill_activate", "success", { id: skill_id, task: String(task ?? "").slice(0, 500) }); return result(activation); } catch (e) { return failure(e); } });
  server.registerTool("skills_read_resource", { description: "Read a bounded text reference or script packaged with an approved skill. Binary assets must be opened with fs or Office tools using the paths returned by skills_get.", inputSchema: { skill_id: z.string(), resource: z.string(), max_chars: z.number().int().min(100).max(200_000).optional() }, annotations: readOnly }, async ({ skill_id, resource, max_chars }) => { try { if (!config.skillsEnabled) throw new Error("Skill Registry is disabled by the owner."); return result(skills.readResource(skill_id, resource, max_chars)); } catch (e) { return failure(e); } });
  server.registerTool("skills_validate", { description: "Validate all packaged office skills, instruction hashes, enabled states, and resource counts.", inputSchema: {}, annotations: readOnly }, async () => { try { return result(skills.validate()); } catch (e) { return failure(e); } });
  // v0.41.0: trong script, dữ liệu không đi qua AI nên mặc định là lấy hết; gọi thẳng thì vẫn giữ mức nhỏ.
  server.registerTool("fs_list", {
    description: "List files and directories under the configured local roots. Find by name in a whole drive or tree: name ('*GDPX*' or a plain word) with recursive:true; stops at max_s (default 40) and returns what it found, with timed_out.",
    inputSchema: { path: z.string().optional(), limit: z.number().int().min(1).max(20_000).optional(), name: z.string().min(1).max(200).optional(), recursive: z.boolean().optional(), type: z.enum(["file", "directory", "any"]).optional(), max_s: z.number().min(1).max(600).optional() },
    annotations: readOnly,
  }, async ({ path, limit, name, recursive, type, max_s }, extra) => {
    try {
      const inner = isCodeRunInnerExtra(extra), root = path ?? config.roots[0];
      if (recursive === true || name !== undefined)
        return result(await files.find(root, name ?? "*", { limit: limit ?? (inner ? 5_000 : undefined), type, maxMs: Math.round((max_s ?? 40) * 1000), recursive: recursive === true, moved: true }));
      const most = limit ?? (inner ? 5_000 : 500), found = files.list(root, most + 1);
      return result({ entries: found.slice(0, most), ...(found.length > most ? { truncated: true, note: `Đủ ${most} mục thì dừng, còn nữa: tăng limit.` } : {}) });
    } catch (e) { return failure(e); }
  });
  server.registerTool("fs_stat", { description: "Read metadata and SHA-256 for a local path.", inputSchema: { path: z.string() }, annotations: readOnly }, async ({ path }) => { try { return result(files.stat(path)); } catch (e) { return failure(e); } });
  server.registerTool("fs_read", {
    description: "Read a bounded UTF-8 line range from a local text or code file. Secrets are redacted.",
    inputSchema: { path: z.string(), start_line: z.number().int().min(1).optional(), end_line: z.number().int().min(1).optional(), max_chars: z.number().int().min(100).max(10_000_000).optional() },
    annotations: readOnly,
  }, async ({ path, start_line, end_line, max_chars }, extra) => {
    try {
      const inner = isCodeRunInnerExtra(extra);
      const read = files.readWithMeta(path, start_line, end_line ?? (inner ? Infinity : undefined), max_chars ?? (inner ? 10_000_000 : undefined));
      const asked = end_line !== undefined && !read.cutByChars;
      return result({
        path,
        ...(read.redacted ? { redacted: true, redactedCount: read.redactedCount, note: "Some values were replaced with [REDACTED]. This text is not the real source; never write it back. Writes that add [REDACTED] are rejected." } : { redacted: false }),
        ...(read.cut ? { total_lines: read.totalLines } : {}),
        ...(read.cut && !asked ? { truncated: true, ...(read.redacted ? {} : { note: read.cutByChars ? `Cut at ${read.text.length} characters: raise max_chars or read fewer lines.` : `Lines ${start_line ?? 1}-${read.lastLine} of ${read.totalLines}: pass start_line and end_line for more.` }) } : {}),
        text: read.text,
      });
    } catch (e) { return failure(e); }
  });
  server.registerTool("receipt_write", {
    description: "Seal file hashes and verify checks against real Harness terminal audit evidence; completed receipts with missing/failed checks are rejected. Run checks via terminal first; prefer preset and expect_exit over hand-written regex. When the configured Word page gate is active, every DOCX/DOCM in a completed receipt needs fresh real harness kiem and so DAT checks for the file or its parent directory.",
    inputSchema: { path: z.string().min(1), receipt: z.record(z.string(), z.unknown()), task_run_id: z.string().max(256).optional() },
    annotations: destructive
  }, async ({ path, receipt, task_run_id }) => {
    try {
      if (!config.writeEnabled || config.emergencyStop) throw new Error("Receipt writes are disabled.");
      const output = files.resolvePath(path);
      const items = receipt.files;
      if (!Array.isArray(items)) throw new Error("Receipt files must be an array.");
      for (const item of items) {
        if (!item || typeof item.path !== "string") throw new Error("Receipt file path required.");
        files.resolvePath(item.path);
      }
      const taskRunId = resolveTaskRunId(task_run_id);
      const task = taskRunId ? taskRuns?.get(taskRunId) : null;
      const defaultPageGate = "D:\\NHD Nghiem Thu\\bo_kiem\\kiem_trang.py";
      const pageGateScript = process.env.NHD_KIEM_TRANG ?? (existsSync(defaultPageGate) ? defaultPageGate : null);
      const ledgerPath = process.env.NHD_SO_THOI_GIAN?.trim();
      if (ledgerPath) files.resolvePath(ledgerPath);
      const since = taskRunId && task ? (task.startedAt ?? task.createdAt) :
        new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
      const auditRows = store.db.prepare(
        "SELECT at,action,detail FROM audit WHERE action IN ('terminal_execute','terminal_session_execute','task_run_step') AND at>=? ORDER BY id DESC LIMIT 5000"
      ).all(since) as Array<{ at: string; action: string; detail: string }>;
      return result(receiptWrite({
        path: output, receipt, taskRunId, auditRows,
        taskStartedAt: task?.startedAt ?? task?.createdAt ?? null,
        ledgerPath: ledgerPath ?? null, pageGateScript
      }));
    } catch (error) { return failure(error); }
  });

  server.registerTool("fs_search", { description: "Search the local SQLite file index. Run fs_index when results are empty or stale.", inputSchema: { query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() }, annotations: readOnly }, async ({ query, limit }) => result({ query, hits: files.search(query, limit) }));
  server.registerTool("fs_index", { description: "Index supported code, text, DOCX, XLSX, PPTX, and PDF files under D drive. Reads files but does not modify them.", inputSchema: { root: z.string().optional(), max_files: z.number().int().min(1).max(50000).optional() }, annotations: readOnly }, async ({ root, max_files }) => { try { return result(await files.index(root, max_files)); } catch (e) { return failure(e); } });

  server.registerTool("fs_index_watch", { description: "Manage the incremental local file-index watcher. status is read-only; start/stop change only in-memory watcher state; refresh re-indexes one supported local file or removes its stale index entry when deleted.", inputSchema: { action: z.enum(["status","start","stop","refresh"]), root: z.string().optional(), path: z.string().optional() }, annotations: navigation }, async ({ action, root, path }) => {
    try {
      if (action === "status") return result(files.watchStatus());
      if (action === "start") return result(files.startWatch(root ?? config.projectWorkspaceRoot));
      if (action === "stop") return result(files.stopWatch(root));
      if (!path) throw new Error("path is required for refresh.");
      return result(await files.refreshIndexPath(path));
    } catch (e) { return failure(e); }
  });

  // v0.29.0: tệp vừa lưu / tìm theo tên tức thì, từ chỉ mục nền (Desktop, Documents, Downloads, ổ D...).
  server.registerTool("fs_recent", { description: "Find files the user saved: newest first, or by name words (accents optional). Instant, from a background index; use before any drive scan.", inputSchema: { query: z.string().max(200).optional(), hours: z.number().min(0).max(87600).optional(), ext: z.string().max(100).optional(), type: z.enum(["file", "directory", "any"]).optional(), root: z.string().optional(), limit: z.number().int().min(1).max(200).optional(), op: z.enum(["tim", "trang_thai"]).optional() }, annotations: readOnly }, async ({ op, ...input }) => {
    try {
      const rf = recentFilesInstance();
      if (op === "trang_thai") return result(rf ? rf.status() : { running: false, note: "Chỉ mục tệp vừa lưu chưa chạy." });
      if (!rf) return result({ hits: [], note: "Chỉ mục tệp vừa lưu chưa chạy: dùng fs_list name+recursive trên thư mục hẹp." });
      const found = rf.find(input);
      return result({ ...found, hits: found.hits.filter((hit) => { try { files.resolvePath(hit.path); return true; } catch { return false; } }) });
    } catch (e) { return failure(e); }
  });

  server.registerTool("fs_preview_write", { description: "Preview a local file write. This never changes the file.", inputSchema: { path: z.string(), content: z.string().max(5_000_000), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { return result(files.preview("write", input, input.task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("fs_preview_move", { description: "Preview a local file move. This never changes the file.", inputSchema: { path: z.string(), destination: z.string(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { return result(files.preview("move", input, input.task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("fs_preview_delete", { description: "Preview deletion of one regular file. This never changes the file.", inputSchema: { path: z.string(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { return result(files.preview("delete", input, input.task_run_id)); } catch (e) { return failure(e); } });
  // v0.28.5: nối thêm nhật ký; xóa hàng loạt phải liệt kê trước rồi mới cho vào Thùng rác.
  server.registerTool("fs_append", { description: "Append text to a file. Shared logs are append-only.", inputSchema: { path: z.string(), text: z.string().min(1).max(1_000_000) }, annotations: destructive }, async ({ path, text }) => { try { return result(files.append(path, text)); } catch (e) { return failure(e); } });
  // v0.45.0: sổ lỗi chung của Harness. Ghi một lỗi thì biết luôn nó đã gặp mấy lần và cách tạm lần trước.
  server.registerTool("so_loi", {
    description: "The shared log of Harness faults. ghi: log one (cong_cu, loi; also boi_canh, cach_tam) and learn whether it was seen before and the workaround. xem: open faults, most repeated first; read before changing Harness. xong: mark ma as fixed.",
    inputSchema: { op: z.enum(["ghi", "xem", "xong"]).optional(), cong_cu: z.string().max(300).optional(), loi: z.string().max(4000).optional(), boi_canh: z.string().max(2000).optional(), cach_tam: z.string().max(2000).optional(),
      ai: z.string().max(80).optional(), query: z.string().max(200).optional(), ma: z.union([z.string(), z.array(z.string()).max(200)]).optional(), cach_sua: z.string().max(2000).optional() },
    annotations: destructive,
  }, async ({ op, cong_cu, loi, boi_canh, cach_tam, ai, query, ma, cach_sua }) => {
    try {
      const path = errorLogPath(config), errors = readErrorLog(path);
      if ((op ?? (loi ? "ghi" : "xem")) === "xem") { const open = openErrors(errors, query); return result({ so_loi_mo: open.length, loi_mo: open.slice(0, 40), tep: path }); }
      if (op === "xong") {
        const codes = [ma ?? []].flat().map(x => x.replace(/^#/, "").trim()).filter(Boolean), unknown = codes.filter(x => !errors.some(e => e.ma === x));
        if (!codes.length || !cach_sua?.trim()) throw new Error("xong cần ma (lấy từ op xem) và cach_sua: sửa gì, ở bản nào, đã thử ra sao.");
        if (unknown.length) throw new Error("Không có mã này trong phần sổ đang mở: " + unknown.join(", "));
        files.append(path, fixedLine(codes, cach_sua, VERSION) + "\n");
        return result({ da_ghi: true, ma: codes, con_mo: openErrors(readErrorLog(path)).length });
      }
      if (!cong_cu?.trim() || !loi?.trim()) throw new Error("ghi cần cong_cu (tool hay script nào) và loi (nguyên văn báo lỗi, đã làm gì).");
      const note = { cong_cu, loi, boi_canh, cach_tam, ai }, before = seenBefore(errors, note), entry = errorLine(note, VERSION);
      files.append(path, entry.line + "\n");
      return result({ da_ghi: true, ma: entry.ma, ...(before ? { da_gap: before } : {}), tep: path });
    } catch (e) { return failure(e); }
  });
  // v0.41.0: chỉ gửi chỗ cần sửa; ghi qua đúng đường fs_apply_write nên vẫn có bản sao lưu và mọi hàng rào.
  server.registerTool("fs_edit", {
    description: "Change parts of a UTF-8 text file in place. Each old text must match exactly once, or pass all:true. Keeps line endings. Returns the changed lines, so there is no need to read the file again.",
    inputSchema: {
      path: z.string(), dry_run: z.boolean().optional(), task_run_id: z.string().max(256).optional(),
      edits: z.array(z.object({ old: z.string().min(1).max(1_000_000), new: z.string().max(1_000_000), all: z.boolean().optional() })).min(1).max(100),
    },
    annotations: destructive,
  }, async ({ path, edits, dry_run, task_run_id }) => {
    try {
      if (!isOpenAccess(config)) throw new Error("fs_edit cần chế độ mở; dùng fs_preview_write rồi fs_apply_write.");
      const target = files.resolvePath(path), source = readEditable(target), { text, changes } = applyEdits(source, edits);
      if (!dry_run && text !== source) {
        const { actionId, confirmationToken } = files.preview("write", { path: target, content: text }, task_run_id);
        files.apply(actionId, confirmationToken, "write", task_run_id);
      }
      return result({ path: target, changed: !dry_run && text !== source, changes: changes.map(c => ({ ...c, now: redact(c.now) })) });
    } catch (e) { return failure(e); }
  });
  server.registerTool("fs_delete_many", { description: "Delete many paths to the Recycle Bin: op=xem lists and returns ma, then op=xoa with ma.", inputSchema: { op: z.enum(["xem", "xoa"]), ma: z.string().optional(), paths: z.array(z.string()).max(5000).optional(), root: z.string().optional(), name: z.string().optional(), recursive: z.boolean().optional(), type: z.enum(["file", "directory", "any"]).optional(), older_than_days: z.number().min(0).max(3650).optional(), limit: z.number().int().min(1).max(5000).optional() }, annotations: destructive }, async (input) => { try { if (config.emergencyStop || !config.writeEnabled) throw new Error("File writes are disabled."); return result(await deleteMany(files, input)); } catch (e) { return failure(e); } });
  for (const kind of ["write", "move", "delete"] as const) {
    const extra: Record<string, z.ZodOptional<z.ZodString>> = kind === "write" ? { content: z.string().max(5_000_000).optional() } : kind === "move" ? { destination: z.string().optional() } : {};
    server.registerTool(`fs_apply_${kind}`, { description: `Apply a previewed file ${kind} by its one-time confirmation token. Open access mode: pass path${kind === "write" ? " and content" : kind === "move" ? " and destination" : ""} directly.`, inputSchema: { action_id: z.string().optional(), confirmation_token: z.string().optional(), task_run_id: z.string().max(256).optional(), path: z.string().optional(), ...extra }, annotations: destructive }, async (input: { action_id?: string; confirmation_token?: string; task_run_id?: string; path?: string; content?: string; destination?: string }) => {
      try {
        const { task_run_id } = input;
        let { action_id, confirmation_token } = input;
        if (!action_id && input.path && isOpenAccess(config)) {
          if (kind === "write" && input.content === undefined) throw new Error("content is required.");
          if (kind === "move" && !input.destination) throw new Error("destination is required.");
          const direct = files.preview(kind, { path: input.path, content: input.content, destination: input.destination }, task_run_id);
          action_id = direct.actionId; confirmation_token = direct.confirmationToken;
        }
        if (!action_id || !confirmation_token) throw new Error("Preview first, then pass action_id and confirmation_token. Applying a path directly needs open access mode.");
        const applied = files.apply(action_id, confirmation_token, kind, task_run_id);
        let memoryUpdate: unknown = null;
        if (workspaceMemory && (kind === "write" || kind === "move")) {
          const location = String(applied.destination ?? applied.path ?? "");
          try { memoryUpdate = workspaceMemory.recordFileWrite(location, kind, task_run_id); } catch {}
        }
        return result({ ...applied, memoryUpdate });
      } catch (e) { return failure(e); }
    });
  }
}

export function registerProjectDocumentTools(ctx: ToolRegistryContext) {
  const { server, runtime } = ctx;
  const { projects, documents, workspaceMemory } = runtime;
  const projectType = z.enum(["document", "software", "research", "mixed"]);
  const decisionStatus = z.enum(DECISION_STATUSES);
  const contentBlock = z.object({ type: z.enum(["heading", "article", "clause", "subClause", "paragraph", "note"]), text: z.string().min(1).max(100_000), number: z.string().optional(), level: z.string().optional() });
  server.registerTool("project_open", { description: "Inspect a project or preview/apply creation of its adjacent .nhd state directory. Creation is confirmation-protected.", inputSchema: { action: z.enum(["status", "preview_init", "apply_init"]), root: z.string(), name: z.string().optional(), type: projectType.optional(), primary_files: z.array(z.string()).optional(), action_id: z.string().optional(), confirmation_token: z.string().optional(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { if (input.action === "status") return result(projects.status(input.root)); if (input.action === "preview_init") return result(projects.previewInit(input.root, input.name, input.type, input.primary_files, input.task_run_id)); if (!input.action_id || !input.confirmation_token) throw new Error("action_id and confirmation_token are required."); return result(projects.applyInit(input.action_id, input.confirmation_token, input.task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("project_status", { description: "Return bounded project status including documents, current edit session, decisions, unresolved items and latest QA.", inputSchema: { root: z.string() }, annotations: readOnly }, async ({ root }) => { try { return result(projects.status(root)); } catch (e) { return failure(e); } });
  server.registerTool("project_memory", { description: "Read or confirmation-protected update of bounded project memory, glossary or unresolved notes.", inputSchema: { action: z.enum(["read", "preview_update", "apply_update"]), root: z.string(), section: z.enum(["memory", "glossary", "unresolved"]).optional(), content: z.string().max(100_000).optional(), max_chars: z.number().int().min(100).max(100000).optional(), action_id: z.string().optional(), confirmation_token: z.string().optional(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { const section = input.section ?? "memory"; if (input.action === "read") return result(projects.readMemory(input.root, section, input.max_chars)); if (input.action === "preview_update") { if (input.content == null) throw new Error("content is required."); return result(projects.previewMemoryUpdate(input.root, section, input.content, input.task_run_id)); } if (!input.action_id || !input.confirmation_token) throw new Error("action_id and confirmation_token are required."); return result(projects.applyMemoryUpdate(input.action_id, input.confirmation_token, input.task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("project_decision", { description: "List, preview-add, explicitly preview-confirm, or apply durable project decisions. Proposed decisions never become confirmed automatically.", inputSchema: { action: z.enum(["list", "preview_add", "preview_confirm", "apply"]), root: z.string(), decision_id: z.string().optional(), title: z.string().max(2000).optional(), value: z.string().max(20000).optional(), status: decisionStatus.optional(), source: z.string().max(5000).optional(), action_id: z.string().optional(), confirmation_token: z.string().optional(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { if (input.action === "list") return result({ decisions: projects.listDecisions(input.root, input.status) }); if (input.action === "preview_add") { if (!input.title || input.value == null || !input.status) throw new Error("title, value and status are required."); return result(projects.previewDecision(input.root, { title: input.title, value: input.value, status: input.status, source: input.source, id: input.decision_id }, input.task_run_id)); } if (input.action === "preview_confirm") { if (!input.decision_id) throw new Error("decision_id is required."); return result(projects.previewConfirmDecision(input.root, input.decision_id, input.task_run_id)); } if (!input.action_id || !input.confirmation_token) throw new Error("action_id and confirmation_token are required."); return result(projects.applyDecision(input.action_id, input.confirmation_token, input.task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("project_sources", { description: "List or import project legal/reference source snapshots. HTTPS imports require preview/apply and external content remains untrusted evidence.", inputSchema: { action: z.enum(["list", "preview_import", "apply_import"]), root: z.string(), url: z.string().url().optional(), title: z.string().optional(), action_id: z.string().optional(), confirmation_token: z.string().optional(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { if (input.action === "list") return result({ sources: projects.listSources(input.root) }); if (input.action === "preview_import") { if (!input.url) throw new Error("url is required."); return result(projects.previewSource(input.root, input.url, input.title, input.task_run_id)); } if (!input.action_id || !input.confirmation_token) throw new Error("action_id and confirmation_token are required."); return result(await projects.applySource(input.action_id, input.confirmation_token, input.task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("document_index", { description: "Build/rebuild a structured DOCX map with stable logical anchors, formatting evidence and dependency edges.", inputSchema: { root: z.string(), path: z.string(), document_id: z.string().optional(), task_run_id: z.string().max(256).optional() }, annotations: readOnly }, async ({ root, path, document_id, task_run_id }) => { try { return result(await documents.index(root, path, document_id, task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("document_context", { description: "Build a token-bounded context pack for one logical document node without dumping the entire document.", inputSchema: { root: z.string(), document_id: z.string(), target_node: z.string(), task: z.string().max(20000), max_tokens: z.number().int().min(2000).max(100000).optional() }, annotations: readOnly }, async ({ root, document_id, target_node, task, max_tokens }) => { try { return result(projects.context(root, document_id, target_node, task, max_tokens)); } catch (e) { return failure(e); } });
  server.registerTool("document_related", { description: "Read one indexed logical node and its stable anchor. Use document_context for bounded related evidence.", inputSchema: { root: z.string(), document_id: z.string(), node_id: z.string() }, annotations: readOnly }, async ({ root, document_id, node_id }) => { try { return result(projects.getNode(root, document_id, node_id)); } catch (e) { return failure(e); } });
  server.registerTool("document_edit_session", { description: "Start, inspect, or add a completed drafting/review pass to a persistent logical-document edit session.", inputSchema: { action: z.enum(["start", "status", "add_pass"]), root: z.string(), document_id: z.string().optional(), target_node: z.string().optional(), objective: z.string().max(20000).optional(), edit_session_id: z.string().optional(), pass_name: z.string().max(200).optional(), notes: z.string().max(20000).optional(), affected_nodes: z.array(z.string()).max(100).optional(), status: z.enum(["planning", "drafting", "reviewing", "consistency-review", "validated", "completed"]).optional(), task_run_id: z.string().max(256).optional() }, annotations: readOnly }, async (input) => { try { if (input.action === "start") { if (!input.document_id || !input.target_node || !input.objective) throw new Error("document_id, target_node and objective are required."); return result(projects.startSession(input.root, input.document_id, input.target_node, input.objective, input.task_run_id)); } if (input.action === "status") { if (!input.edit_session_id) throw new Error("edit_session_id is required."); return result(projects.session(input.root, input.edit_session_id)); } if (!input.edit_session_id || !input.pass_name || input.notes == null) throw new Error("edit_session_id, pass_name and notes are required."); return result(projects.addPass(input.root, input.edit_session_id, input.pass_name, input.notes, input.status, input.affected_nodes, input.task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("document_edit_preview", { description: "Preview a semantic replacement of one indexed DOCX logical unit. It returns a one-time token; no document is modified. A target open in Word is rejected to prevent conflicts.", inputSchema: { root: z.string(), document_id: z.string(), node_id: z.string(), blocks: z.array(contentBlock).min(1).max(500), formatting_strategy: z.enum(["inherit_adjacent", "preserve_source"]).optional(), edit_session_id: z.string().optional(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async ({ root, document_id, node_id, blocks, formatting_strategy, edit_session_id, task_run_id }) => { try { return result(await documents.previewReplace(root, document_id, node_id, blocks as ContentBlock[], formatting_strategy, edit_session_id, task_run_id)); } catch (e) { return failure(e); } });
  server.registerTool("document_edit_apply", { description: "Apply a previously previewed semantic DOCX edit after its one-time confirmation. The baseline hash must still match.", inputSchema: { action_id: z.string(), confirmation_token: z.string(), task_run_id: z.string().max(256).optional() }, annotations: destructive }, async ({ action_id, confirmation_token, task_run_id }) => { try { const applied = await documents.applyReplace(action_id, confirmation_token, task_run_id); if (workspaceMemory && applied?.path) { try { workspaceMemory.recordWorkingState(undefined, { application: "word", path: String(applied.path), operation: "document_edit_apply", status: "applied", artifact: String(applied.documentId ?? ""), source: "document_edit_apply_auto_hook" }, task_run_id); } catch {} } return result(applied); } catch (e) { return failure(e); } });
  server.registerTool("document_qa", { description: "Run structured cross-reference and consistency QA for an indexed document and store bounded findings in project state.", inputSchema: { root: z.string(), document_id: z.string() }, annotations: readOnly }, async ({ root, document_id }) => { try { return result(documents.consistency(root, document_id)); } catch (e) { return failure(e); } });
  server.registerTool("project_snapshot", { description: "Preview/apply creation or restoration of a project-state SQLite snapshot. Restore validates the current state hash.", inputSchema: { action: z.enum(["preview_create", "preview_restore", "apply"]), root: z.string(), snapshot_id: z.string().optional(), action_id: z.string().optional(), confirmation_token: z.string().optional(), task_run_id: z.string().max(256).optional() }, annotations: preview }, async (input) => { try { if (input.action === "preview_create") return result(projects.previewSnapshot(input.root, "create", input.snapshot_id, input.task_run_id)); if (input.action === "preview_restore") return result(projects.previewSnapshot(input.root, "restore", input.snapshot_id, input.task_run_id)); if (!input.action_id || !input.confirmation_token) throw new Error("action_id and confirmation_token are required."); return result(projects.applySnapshot(input.action_id, input.confirmation_token, input.task_run_id)); } catch (e) { return failure(e); } });
}
