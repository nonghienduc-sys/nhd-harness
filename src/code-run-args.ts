// Sửa tham số sai tên của lệnh gọi trong script, trước khi zod thấy chúng.
//
// z.object() bỏ khóa lạ mà không báo. Đếm trên 11.944 script thật (đến 24/12/2026): 1.298 script (11%) có ít nhất
// một khóa bị bỏ kiểu đó, như terminal_execute({timeout_ms}) (tên đúng: timeout_seconds) hay coc_coc_inspect({max_controls}).
// Khi khóa bị bỏ là khóa bắt buộc thì lượt gọi hỏng: 82 trên 411 lượt code_run hỏng từ 13/12.
//
// Chỉ đổi khi chắc nghĩa: cùng tên khác cách viết (tabId, tab_id) hoặc cặp đồng nghĩa trong bảng dưới, và chỉ khi tên
// đúng chưa được truyền. Khóa còn lạ giữ nguyên cho cổng thanh toán và zod xử lý như trước, chỉ thêm một dòng log.
import { z } from "zod";

export type ArgRepair = {
  args: Record<string, unknown>;
  /** "content→text": cho sổ giám sát, không trả về cho AI vì lượt gọi đã chạy đúng ý. */
  renamed: string[];
  /** Những gì làm kết quả khác điều script xin: trả về trong logs. */
  notes: string[];
};

type Props = Record<string, any>;
type Schema = { properties?: Props; required?: string[]; additionalProperties?: unknown };

/**
 * Kết quả gọi nó bằng tên này, tham số lại mang tên khác, mà không gộp tên được: dòng của coc_coc_browsers có cả browserId (mã) lẫn browser
 * (chrome hay coccoc). Bài thử v04211-khop-ten soát hai bảng này với tên thật.
 */
export const RETURNED_AS: Record<string, string> = { browser_id: "browser" };
/**
 * Danh sách trả {id} còn lệnh nhận tên đầy đủ: terminal_session trả id, terminal_session_execute nhận session_id.
 * Chỉ các tham số ở đây nhận `id`, và chỉ khi công cụ không có tham số id của riêng nó.
 */
export const OWN_ID: ReadonlySet<string> = new Set(["session_id", "run_id", "job_id", "plan_id", "decision_id", "handoff_id", "lock_id", "reservation_id", "image_id", "source_id",
  "window_id", "candidate_id", "entry_id", "review_id", "quy_trinh_id", "snapshot_id", "document_id", "edit_session_id", "artifact_id", "video_id", "lease_id"]);

/** Mỗi nhóm là một nghĩa. Chỉ dùng khi công cụ có đúng một tên trong nhóm. */
const SYNONYMS = [
  ["text", "content", "value"],
  ["path", "input", "file", "file_path", "filename"],
  ["out", "output", "out_path", "output_path"],
  ["op", "action"],
  ["limit", "max_results", "max_hits", "max_matches", "max_controls", "top_k"],
];

/** Nghĩa chỉ rõ trong từng công cụ. */
const ALIASES: Record<string, Record<string, string>> = {
  fs_apply_move: { from: "path", source: "path", to: "destination", dest: "destination" },
  fs_preview_move: { from: "path", source: "path", to: "destination", dest: "destination" },
  fs_fetch_url: { path: "dest" },
  fs_grep: { query: "pattern", context: "context_lines" },
  tool_describe: { name: "names", tool: "names", tools: "names" },
  office_live_read: { app: "application" },
  luat_trich: { van_ban: "so_hieu" },
  luat_tim: { truy_van: "query" },
  dia_danh: { query: "ten" },
  task_plan: { key: "phase_key" },
};

const VALUE_ALIASES: Record<string, Record<string, Record<string, unknown>>> = {
  coc_coc_inspect: { op: { controls: "inspect" } },
  coc_coc_tab: { action: { new: "open", create: "open" } },
};

/** Khóa thừa nhưng không làm sai kết quả, nên không cần báo. */
const HARMLESS: Record<string, RegExp> = {
  coc_coc_click: /^(tab_?id|browser(_?id)?)$/i,
  coc_coc_fill: /^(tab_?id|browser(_?id)?)$/i,
  coc_coc_edit_text: /^(tab_?id|browser(_?id)?)$/i,
  coc_coc_upload_file: /^browser(_?id)?$/i,
  coc_coc_save_image: /^browser(_?id)?$/i,
  pdf_pages_view: /^images$/,
  pdf_document: /^images$/,
  fs_apply_write: /^(overwrite|encoding)$/,
  fs_read: /^encoding$/,
};

/** Cách làm đúng cho khóa lạ hay gặp. */
const HINTS: Record<string, Record<string, string>> = {
  coc_coc_click: { x_ratio: "đã bấm giữa phần tử; bấm lệch: coc_coc_action({action:'click',real:true,x_ratio})" },
  fs_search: {
    path: "đã tìm trong chỉ mục cả máy; tìm trong một thư mục: fs_list({path,name:'*từ*',recursive:true})",
    root: "đã tìm trong chỉ mục cả máy; tìm trong một thư mục: fs_list({path,name:'*từ*',recursive:true})",
  },
  fs_read: { offset: "đã đọc từ đầu tệp; đọc tiếp bằng start_line, end_line" },
  fs_grep: { glob: "fs_grep tìm trong đúng một tệp" },
  terminal_execute: { shell: "luôn chạy PowerShell 5.1" },
};

/**
 * Trần thời gian ngắn hơn mức này thì giữ mặc định của công cụ. Trước đây timeout_ms của terminal_execute luôn bị bỏ,
 * và 36 trên 640 script chạy tốt có lệnh lâu hơn mức xin: rút ngắn đúng số sẽ biến chúng thành lượt hỏng.
 */
const TIMEOUT_FLOOR_S: Record<string, number> = { terminal_execute: 120, terminal_preview: 120, terminal_session_execute: 120, terminal_session_preview: 120 };

/** Số chỉ giới hạn việc đọc hay chờ. Số khác nằm ngoài khoảng thì để zod báo lỗi. */
const LIMIT_LIKE = /^(max|min|limit|timeout|wait|top_k|hours|dpi|context)(_|$)|_(ms|s|seconds|chars|width|height)$/;

const plain = (name: string) => name.replace(/[_-]/g, "").toLowerCase();

/**
 * "selectorId→selector_id" chỉ khác cách viết: coc_coc_inspect trả {selectorId}, AI chép y tên đó vào coc_coc_click.
 * Đổi kiểu này luôn đúng ý, nên không ghi vào nhật ký; nhật ký chỉ giữ các lần đổi sang tên khác hẳn (content→text).
 * Anh Đức thấy dòng này lặp lại nhiều lần trong cửa sổ nhật ký (28/12/2026).
 */
export const isRespelling = (rename: string) => {
  const [from, to] = rename.split("→");
  return to !== undefined && plain(from) === plain(to);
};

const schemas = new WeakMap<object, Schema | null>();
/** JSON Schema của một công cụ đã đăng ký; null khi không đọc được. */
export function toolArgSchema(input: unknown): Schema | null {
  if (!input || typeof input !== "object") return null;
  const known = schemas.get(input);
  if (known !== undefined) return known;
  let found: Schema | null = null;
  try {
    const json = (input as any).properties ? input : z.toJSONSchema(input as any, { io: "input", unrepresentable: "any" });
    if ((json as Schema).properties) found = json as Schema;
  } catch { /* Lược đồ lạ: để zod tự kiểm như cũ. */ }
  schemas.set(input, found);
  return found;
}

/** timeout_ms, timeoutMs, timeout_s, timeout_seconds, timeout: số giây, hoặc null khi khóa không phải trần thời gian. */
function timeoutSeconds(name: string, value: unknown): number | null {
  const unit = /^timeout(ms|s|secs?|seconds)?$/.exec(plain(name));
  const n = Number(value);
  if (!unit || !Number.isFinite(n) || n <= 0) return null;
  return unit[1] === "ms" || (!unit[1] && n >= 1_000) ? n / 1_000 : n;
}

/** "1,5,6" hoặc "1-3,7" → [1,5,6], [1,2,3,7]. */
function numberList(text: string): number[] | null {
  const out: number[] = [];
  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]), to = Number(m[2] ?? m[1]);
    if (to < from || to - from > 2_000) return null;
    for (let i = from; i <= to; i++) out.push(i);
  }
  return out.length ? out : null;
}

const isNumber = (p: any) => p?.type === "integer" || p?.type === "number";

/** Đổi kiểu khi chỉ có một cách hiểu; không chắc thì trả nguyên giá trị để zod báo lỗi. */
function coerce(value: unknown, p: any): unknown {
  if (!p || value === null || value === undefined) return value;
  const list = p.type === "array" ? p : (p.anyOf ?? p.oneOf)?.find((o: any) => o?.type === "array");
  if (list && !Array.isArray(value)) {
    const single = (p.anyOf ?? p.oneOf)?.some((o: any) => o?.type !== "array" && (o.const === value || o.enum?.includes(value) || (o.const === undefined && !o.enum && o.type === typeof value)));
    if (single) return value;
    if (isNumber(list.items)) return typeof value === "number" ? [value] : typeof value === "string" ? numberList(value) ?? value : value;
    if (list.items?.type === "string" && typeof value === "string") return [value];
    if (list.items?.type === "object" && typeof value === "object") return [value];
    return value;
  }
  if (isNumber(p) && typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value);
  if (p.type === "boolean" && (value === "true" || value === "false")) return value === "true";
  if (p.type === "string" && !p.enum && (typeof value === "number" || typeof value === "boolean")) return String(value);
  return value;
}

const alternatives = (s: any): any[] => !s || typeof s !== "object" ? [] : [s, ...[...(s.anyOf ?? []), ...(s.oneOf ?? []), ...(s.allOf ?? [])].flatMap(alternatives)];

/** Khóa ở tầng trong ({condition:{selectorId}}, {steps:[{timeoutMs}]}): chỉ đổi cách viết, và chỉ khi có đúng một tên khớp. Không đổi gì thì trả chính `value`. */
function respellInside(value: unknown, schema: any, depth = 0): unknown {
  if (!value || typeof value !== "object" || depth > 8) return value;
  const kinds = alternatives(schema);
  if (Array.isArray(value)) {
    const items = kinds.flatMap(k => k.items && typeof k.items === "object" ? [k.items] : []);
    if (!items.length) return value;
    const list = value.map(v => respellInside(v, { anyOf: items }, depth + 1));
    return list.some((v, i) => v !== value[i]) ? list : value;
  }
  const props: Record<string, any[]> = {};
  for (const k of kinds) for (const [name, p] of Object.entries(k.properties ?? {})) (Object.hasOwn(props, name) ? props[name] : props[name] = []).push(p);
  const names = Object.keys(props);
  if (!names.length) return value;
  // Bảng tự do (tên cột, tên ô trong mẫu) thì khóa nào cũng là của người gọi.
  const free = kinds.some(k => k.additionalProperties);
  let changed = false;
  const out = Object.entries(value).map(([key, v]) => {
    const same = Object.hasOwn(props, key) || free ? [] : names.filter(n => plain(n) === plain(key));
    const name = same.length === 1 && !Object.hasOwn(value, same[0]) ? same[0] : key;
    const inner = Object.hasOwn(props, name) ? respellInside(v, { anyOf: props[name] }, depth + 1) : v;
    if (name !== key || inner !== v) changed = true;
    return [name, inner];
  });
  return changed ? Object.fromEntries(out) : value;
}

/**
 * Lệnh gọi thẳng, không qua code_run: chỉ đổi cách viết. AI chép {selectorId} từ một kết quả thì lệnh nào cũng nhận, ứng dụng nào cũng vậy.
 * Trả chính `args` khi không có gì để đổi.
 */
export function respellToolArgs(args: unknown, schema: unknown): unknown {
  const known = args && typeof args === "object" && !Array.isArray(args) ? toolArgSchema(schema) : null;
  return known ? respellInside(args, known) : args;
}

/** `schema` là inputSchema của công cụ đã đăng ký (zod hoặc JSON Schema). Không sửa `args` gốc. */
export function repairToolArgs(tool: string, args: Record<string, unknown>, schema: unknown): ArgRepair {
  const known = toolArgSchema(schema);
  const props = known?.properties;
  const renamed: string[] = [], notes: string[] = [];
  if (!known || !props || !Object.keys(args).length) return { args, renamed, notes };
  const has = (name: string) => Object.hasOwn(props, name);
  const out: Record<string, unknown> = {};
  const strange: string[] = [];
  // "__proto__" gán vào out sẽ thành nguyên mẫu, mang theo khóa mà cổng thanh toán không thấy.
  for (const [name, value] of Object.entries(args)) if (has(name)) out[name] = value; else if (name !== "__proto__") strange.push(name);
  const free = (name: string | undefined): name is string => name !== undefined && has(name) && !Object.hasOwn(out, name);
  const only = (names: string[]) => { const hit = names.filter(has); return hit.length === 1 ? hit[0] : undefined; };
  const unknown: string[] = [];

  for (const name of strange) {
    const value = args[name];
    const sameName = only(Object.keys(props).filter(p => plain(p) === plain(name)));
    const alias = Object.entries(ALIASES[tool] ?? {}).find(([from]) => plain(from) === plain(name))?.[1];
    const group = SYNONYMS.find(names => names.some(n => plain(n) === plain(name)));
    const returned = Object.entries(RETURNED_AS).find(([from]) => plain(from) === plain(name))?.[1];
    const entity = name === "id" ? only(Object.keys(props).filter(p => OWN_ID.has(p))) : undefined;
    const target = [sameName, alias, returned, group && only(group), entity].find(free);
    if (target) { out[target] = value; renamed.push(`${name}→${target}`); continue; }
    const seconds = timeoutSeconds(name, value);
    const timeName = seconds === null ? undefined : only(["timeout_ms", "timeout_s", "timeout_seconds"]) ?? only(["max_s", "max_seconds", "wait_s"]);
    if (seconds !== null && free(timeName)) {
      // Ngắn hơn mặc định thì bỏ khóa như trước.
      if (seconds > (TIMEOUT_FLOOR_S[tool] ?? 0)) { out[timeName] = Math.ceil(timeName === "timeout_ms" ? seconds * 1_000 : seconds); renamed.push(`${name}→${timeName}`); }
      else out[name] = value;
      continue;
    }
    if (tool === "fs_recent" && name === "days" && free("hours") && Number(value) > 0) { out.hours = Number(value) * 24; renamed.push("days→hours"); continue; }
    out[name] = value;
    if (!HARMLESS[tool]?.test(name) && !(tool === "terminal_execute" && name === "shell" && /powershell|pwsh/i.test(String(value)))) unknown.push(name);
  }

  for (const [name, raw] of Object.entries(out)) {
    const p = props[name];
    let value = VALUE_ALIASES[tool]?.[name]?.[String(raw)] ?? respellInside(coerce(raw, p), p);
    if (isNumber(p) && typeof value === "number" && LIMIT_LIKE.test(name)) {
      const lo = p.minimum ?? -Infinity, hi = p.maximum ?? Infinity, held = Math.min(hi, Math.max(lo, value));
      if (held !== value) { notes.push(`${tool}: ${name}=${value} ngoài khoảng ${lo}..${hi}, đã dùng ${held}.`); value = held; }
    }
    out[name] = value;
  }

  if (unknown.length && !known.additionalProperties) {
    const hint = unknown.map(n => HINTS[tool]?.[n]).find(Boolean);
    const names = Object.keys(props).filter(n => n !== "task_run_id");
    notes.push(`${tool} không có tham số ${unknown.join(", ")}, đã bỏ qua: ${hint ?? "có " + names.slice(0, 12).join(", ") + (names.length > 12 ? "…" : "")}.`);
  }
  return { args: out, renamed, notes };
}
