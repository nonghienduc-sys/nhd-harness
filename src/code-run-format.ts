// 0.41.0: kết quả code_run viết cho AI đọc: chữ thuần thay cho JSON bọc hai lớp.
// Đo trên 161 lượt thật: 29% số chữ trả về chỉ là khung và dấu thoát. Script trên máy và client lạ không đi qua
// đây, vẫn nhận structuredContent như cũ.
//
// Quy ước (nói cho AI trong mô tả code_run): chữ không có dấu ngoặc kép là nguyên văn; có ngoặc kép là chuỗi JSON;
// dòng bắt đầu bằng "[" là ghi chú của harness.
import type { CodeRunCall, CodeRunResult } from "./code-run.js";
import { isSheet, sheetText } from "./code-run-sheet.js";
import { isControl, tidy } from "./code-run-tidy.js";

type Row = Record<string, unknown>;
const isObject = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const isNested = (v: unknown): v is object => !!v && typeof v === "object";
const count = (n: number) => n.toLocaleString("en-US");
const json = (v: unknown) => JSON.stringify(v) ?? "null";

/** Cuối dòng kiểu Windows tốn thêm một dấu mỗi dòng mà không nói gì. */
const unixLines = (s: string) => s.replace(/\r\n/g, "\n");
/** Chữ màn hình lệnh: bỏ màu, thanh tiến độ ghi đè bằng \r, khoảng trắng PowerShell đệm cuối dòng, dòng trống dồn. */
export const consoleText = (s: string) => unixLines(s)
  .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[^\n]*\r(?!\n|$)/g, "").replace(/\r/g, "")
  .replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\s+$/g, "");

/**
 * Một dòng JSON do JSON.stringify hay json.dumps in ra. JSON nhiều dòng thì để nguyên vì có thể là nội dung tệp đang
 * cần sửa đúng từng ký tự. Số từ 16 chữ số trở lên (ID Facebook) sẽ sai nếu đọc thành số, nên cũng để nguyên.
 */
function oneLineJson(s: string): unknown {
  const t = s.trim();
  if (t.length < 80 || !/^[[{]/.test(t) || t.includes("\n") || /[:[,]\s*-?\d{16,}/.test(t)) return undefined;
  try { const v = JSON.parse(t); return isNested(v) ? v : undefined; } catch { return undefined; }
}

const EXEC_KNOWN = new Set(["stdout", "stderr", "json", "code", "exit_code", "exitCode", "ok", "error_code", "error_message", "run_id", "runId", "pid",
  "startedAt", "completedAt", "elapsedMs", "workerElapsedMs", "turbo", "signal", "timedOut", "cancelled", "truncated", "toolCalls"]);
const isExec = (v: Row) => typeof v.stdout === "string" && "stderr" in v && ("code" in v || "exit_code" in v || "exitCode" in v);
/** Dọn Word ẩn sau mỗi lệnh: chỉ đáng nói khi có đóng hay có lỗi. */
const nothingCleaned = (v: unknown) => isObject(v) && ![v.killed, v.errors].some(list => Array.isArray(list) && list.length);
const isBrain = (v: Row) => typeof v.luat_nen === "string" && "quy_trinh" in v && Array.isArray(v.ung_vien);
/** Việc ghi sổ của Harness sau mỗi lệnh ghi tệp: AI không dùng tới khi nó suôn sẻ. */
const isBookkeeping = (k: string, v: unknown) => k === "memoryUpdate" && (v === null || (isObject(v) && v.stored === true));
const isJob = (v: Row) => typeof v.job_id === "string" && typeof v.trang_thai === "string" && ("done" in v || "ket_qua" in v || "so_lenh" in v);

const JOB_KNOWN = new Set(["job_id", "task", "trang_thai", "bat_dau", "ket_thuc", "giay", "so_lenh", "lenh_loi", "loi", "dang_lam", "im_lang_giay", "logs", "ket_qua",
  "ok", "done", "status", "error_code", "error_message", "elapsed_ms", "da_huy"]);

/** Chia chỗ: phần nhỏ được giữ trọn, phần lớn chia đều chỗ còn lại. */
export function shareRoom(sizes: number[], room: number): number[] {
  const out = sizes.map(() => 0);
  let left = Math.max(0, room);
  sizes.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b]).forEach((i, n) => {
    out[i] = Math.min(sizes[i], Math.floor(left / (sizes.length - n)));
    left -= out[i];
  });
  return out;
}

type Table = { all: string[]; columns: string[]; rows: unknown[][] };
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** Chuỗi có xuống dòng, có dấu ngăn cột hay mở đầu bằng ngoặc kép thì viết dạng JSON để không nhầm. */
function cell(v: unknown, most = Infinity): string {
  if (v === null || v === undefined) return "";
  const text = typeof v === "string" ? unixLines(v) : isNested(v) ? json(v) : String(v);
  const kept = text.length > most ? text.slice(0, most).trimEnd() : text;
  return (typeof v === "string" && /[\n|]|^"|^\s|\s$/.test(kept) ? json(kept) : kept) + (kept === text ? "" : `…[+${count(text.length - kept.length)}]`);
}

/** Phần thư mục chung của mọi giá trị, tới dấu \ hoặc / cuối cùng. */
function commonFolder(values: string[]): string {
  let end = values[0].length;
  for (const v of values) { let i = 0; while (i < end && i < v.length && v[i] === values[0][i]) i++; end = i; if (end < 10) return ""; }
  const at = Math.max(values[0].lastIndexOf("\\", end - 1), values[0].lastIndexOf("/", end - 1)) + 1;
  return at >= 10 ? values[0].slice(0, at) : "";
}

/** {profile:{name,account}} ở mọi dòng thành hai cột profile.name và profile.account. */
function flatten(items: Row[]): Row[] {
  const wide = Object.keys(items[0]).filter(k => {
    const filled = items.map(it => it[k]).filter(v => v !== null && v !== undefined);
    return filled.length > 0 && filled.every(v => isObject(v) && Object.keys(v).length > 0 && Object.keys(v).length <= 6 && !Object.values(v).some(isNested))
      && new Set(filled.flatMap(v => Object.keys(v as Row))).size <= 6;
  });
  if (!wide.length) return items;
  return items.map(it => Object.fromEntries(Object.entries(it).flatMap(([k, v]) =>
    wide.includes(k) && isObject(v) ? Object.entries(v).map(([s, x]) => [`${k}.${s}`, x]) : [[k, v]])));
}

function tableOf(source: unknown[]): Table | null {
  if (source.length < 2) return null;
  if (!source.every(isObject)) return null;
  // Điều khiển trên trang: ô nào trống thì bỏ trống trong bảng, vẫn ngắn hơn lặp tên trường ở từng dòng.
  const sparse = source.every(isControl), items = flatten((source as Row[]).map(tidy));
  const keys = [...new Set(items.flatMap(it => Object.keys(it)))];
  if (!keys.length || keys.length > 40) return null;
  const filled = items.reduce((n, it) => n + Object.keys(it).length, 0);
  // Bảng thưa hay bảng hai dòng không ngắn hơn JSON bao nhiêu, mà AI dễ gióng nhầm cột.
  const full = sparse ? 1 : filled / (items.length * keys.length);
  if (!(items.length >= 3 && full >= 0.9) && !(items.length >= 5 && full >= 0.7)) return null;
  const nested = items.reduce((n, it) => n + keys.reduce((m, k) => m + (isNested(it[k]) ? json(it[k]).length : 0), 0), 0);
  if (nested > items.length * 300) return null;

  const all: string[] = [], columns: string[] = [], picked: unknown[][] = [];
  const names = items.map(it => it.name);
  for (const k of keys) {
    let values = items.map(it => it[k]);
    if (items.length > 2) {
      const first = cell(values[0]);
      if (values.every(v => cell(v) === first) && first.length <= 200) { all.push(`${k}=${first || (values[0] === "" ? '""' : "null")}`); continue; }
    }
    if (values.every(v => typeof v === "string")) {
      const texts = values as string[];
      if (texts.every(t => ISO.test(t))) values = texts.map(t => t.replace(/\.\d{3}Z$/, "Z"));
      else {
        const folder = items.length > 2 ? commonFolder(texts) : "";
        if (folder && k !== "name" && texts.every((t, i) => t === folder + names[i])) { all.push(`${k}=${folder}<name>`); continue; }
        if (folder) { all.push(`${k}=${folder}<${k}>`); values = texts.map(t => t.slice(folder.length)); }
      }
    }
    columns.push(k);
    picked.push(values);
  }
  return { all, columns, rows: items.map((_, i) => picked.map(c => c[i])) };
}

/** Dựng chữ cho một giá trị trong số ký tự cho phép; cut = có phần bị lược. */
class View {
  cut = false;
  private full = new WeakMap<object, string>();

  /** Đầu và cuối đều giữ: lỗi thường nằm ở cuối, và AI hiếm khi đọc tiếp phần bị cắt. */
  clip(s: string, room: number): string {
    if (s.length <= room) return s;
    this.cut = true;
    if (room < 200) return `${s.slice(0, Math.max(20, room - 14))}…[+${count(s.length - Math.max(20, room - 14))}]`;
    let head = Math.floor(room * 0.66), tail = s.length - Math.floor(room * 0.3);
    const up = s.lastIndexOf("\n", head), down = s.indexOf("\n", tail);
    if (up > head * 0.6) head = up;
    if (down > 0 && down - tail < (s.length - tail) * 0.4) tail = down + 1;
    const skipped = s.slice(head, tail), lines = skipped.split("\n").length - 1;
    return `${s.slice(0, head)}\n…[cut ${count(skipped.length)} chars${lines > 1 ? `, ${count(lines)} lines` : ""}]…\n${s.slice(tail)}`;
  }

  node(v: unknown, room = Infinity, top = false): string {
    if (typeof v === "string") return this.text(v, room, top);
    if (!isNested(v)) return String(v ?? null);
    if (room === Infinity) {
      const known = this.full.get(v);
      if (known !== undefined) return known;
      const made = this.nested(v, room, top);
      this.full.set(v, made);
      return made;
    }
    const whole = this.node(v, Infinity, top);
    return whole.length <= room ? whole : this.nested(v, room, top);
  }

  private nested(v: object, room: number, top: boolean): string {
    if (Array.isArray(v)) return this.list(v, room);
    if (isExec(v as Row)) return this.exec(v as Row, room);
    if (isJob(v as Row)) return this.job(v as Row, room);
    if (isBrain(v as Row)) return this.clip(this.brain(v as Row), room);
    const short = top ? "" : json(tidy(v as Row));
    if (short && short.length <= 160 && !/\\/.test(short)) return short;
    return this.object(v as Row, room);
  }

  private text(s: string, room: number, top: boolean): string {
    const data = oneLineJson(s);
    if (data !== undefined) return this.node(data, room, true);
    const t = unixLines(s);
    if (top) return this.clip(t.replace(/\n+$/, ""), room);
    if (!t.includes("\n")) return this.clip(t === "" || /^["\s]|\s$/.test(t) || /^(-?\d+(\.\d+)?|true|false|null)$/.test(t) ? json(t) : t, room);
    const fence = t.includes('"""') ? "'''" : '"""';
    return `${fence}\n${this.clip(t.replace(/\n$/, ""), room - 8)}\n${fence}`;
  }

  private entry(key: string, body: string): string {
    if (!body.includes("\n") || /^("""|''')/.test(body) || /^\[\d/.test(body)) return `${key}: ${body}`;
    return `${key}:\n${body.replace(/^(?=.)/gm, "  ")}`;
  }

  private object(v: Row, room: number): string {
    const entries = Object.entries(tidy(v)).filter(([k, x]) => x !== undefined && !isBookkeeping(k, x));
    if (!entries.length) return "{}";
    // {id1: {...}, id2: {...}}: cùng một bảng, tên khóa là cột đầu.
    if (entries.length > 3 && entries.every(([, x]) => isObject(x))) {
      const table = tableOf(entries.map(([k, x]) => ({ "(key)": k, ...(x as Row) })));
      if (table?.columns[0] === "(key)") return this.table(table, room);
    }
    if (room === Infinity) return entries.map(([k, x]) => this.entry(k, this.node(x))).join("\n");
    const sizes = entries.map(([k, x]) => k.length + 3 + this.node(x).length);
    // Bảng tra nhiều khóa ngắn: in các dòng đầu và cuối như danh sách.
    if (entries.length > 40 && sizes.reduce((a, b) => a + b, 0) / entries.length < 200)
      return this.rows("", entries.map(([k, x]) => this.entry(k, this.node(x))), "\n", room);
    const shown = entries.slice(0, Math.max(6, Math.floor(room / 60))), more = entries.length - shown.length;
    if (more) this.cut = true;
    const rooms = shareRoom(sizes.slice(0, shown.length), room - (more ? 24 : 0));
    return shown.map(([k, x], i) => this.entry(k, this.node(x, Math.max(24, rooms[i] - k.length - 3)))).join("\n") + (more ? `\n…[+${count(more)} keys]` : "");
  }

  private list(items: unknown[], room: number): string {
    if (!items.length) return "[]";
    if (isSheet(items)) {
      const sheet = sheetText(items, room, cell);
      if (sheet.cut) this.cut = true;
      return sheet.text;
    }
    const commands = items.some(v => isObject(v) && isExec(v));
    const table = commands ? null : tableOf(items);
    if (table) return this.table(table, room);
    if (!items.some(isNested)) {
      const cells = items.map(v => typeof v === "string" ? cell(v) : String(v ?? null));
      const long = cells.reduce((n, c) => n + c.length, 0) > cells.length * 24;
      return this.rows(`[${count(items.length)}]${long ? "\n" : " "}`, cells, long ? "\n" : "|", room);
    }
    const inline = items.map(v => json(isObject(v) ? tidy(v) : v));
    if (!commands && inline.every(t => t.length <= 300 && !/\\/.test(t))) return this.rows(`[${count(items.length)}]\n`, inline, "\n", room);
    const shown = room === Infinity ? items : items.slice(0, Math.max(3, Math.floor(room / 160)));
    const rooms = room === Infinity ? shown.map(() => Infinity) : shareRoom(shown.map(v => this.node(v, Infinity, true).length), room - shown.length * 8).map(r => Math.max(60, r));
    if (shown.length < items.length) this.cut = true;
    return shown.map((v, i) => `[${i + 1}/${items.length}]\n${this.node(v, rooms[i], true)}`).join("\n")
      + (shown.length < items.length ? `\n…[+${count(items.length - shown.length)} items]` : "");
  }

  private table(t: Table, room: number): string {
    const head = `[${count(t.rows.length)} rows]${t.all.length ? ` every row: ${t.all.join(", ")}` : ""}\n${t.columns.length ? t.columns.join("|") + "\n" : ""}`;
    // Thà cắt ngắn ô dài còn hơn bỏ dòng: AI cần thấy đủ danh sách trước.
    let rows: string[] = [], whole = 0;
    for (const most of [Infinity, 2_000, 1_000, 600, 400, 250, 150, 100]) {
      rows = t.rows.map(r => r.map(v => cell(v, most)).join("|"));
      const size = rows.reduce((n, r) => n + r.length + 1, 0);
      if (most === Infinity) whole = size;
      else if (size !== whole) this.cut = true;
      if (head.length + size <= room) break;
    }
    return this.rows(head, rows, "\n", room);
  }

  /** Đủ chỗ thì in hết; không thì in các dòng đầu và hai dòng cuối. */
  private rows(head: string, rows: string[], join: string, room: number): string {
    const size = rows.reduce((n, r) => n + r.length + 1, head.length);
    if (size <= room) return head + rows.join(join);
    this.cut = true;
    const last = rows.length > 6 ? rows.slice(-2) : [];
    let left = room - head.length - 40 - last.reduce((n, r) => n + Math.min(r.length, 400) + 1, 0), n = 0;
    while (n < rows.length - last.length && left - rows[n].length - 1 >= 0) left -= rows[n++].length + 1;
    if (!n) return head + this.clip(rows.join(join), Math.max(200, room - head.length));
    const skipped = rows.length - last.length - n;
    return head + rows.slice(0, n).join(join) + (skipped > 0 ? `${join}…[+${count(skipped)} rows]…` : "")
      + last.map(r => join + this.clip(r, 400)).join("");
  }

  private exec(v: Row, room: number): string {
    const exit = v.code ?? v.exit_code ?? v.exitCode;
    const ended = [v.timedOut === true ? "timed out" : v.cancelled === true ? "cancelled" : `exit ${exit ?? "?"}`,
      ...(typeof v.error_code === "string" && !["SCRIPT_FAILED", "SCRIPT_TIMEOUT"].includes(v.error_code) ? [v.error_code] : []),
      ...(v.truncated === true ? ["output cut by the tool"] : [])].join(", ");
    const out = String(v.stdout), data = oneLineJson(out);
    const outText = data === undefined ? consoleText(out) : "", errText = consoleText(String(v.stderr ?? ""));
    const extra = Object.fromEntries(Object.entries(v).filter(([k, x]) => !EXEC_KNOWN.has(k) && x !== undefined && x !== null && x !== "" && !(k === "word_cleanup" && nothingCleaned(x))));
    const extraText = Object.keys(extra).length ? this.object(extra, Math.min(room, 1_500)) : "";
    const outSize = data === undefined ? outText.length : this.node(data, Infinity, true).length;
    const [outRoom, errRoom] = room === Infinity ? [Infinity, Infinity] : shareRoom([outSize, errText.length], room - extraText.length - ended.length - 16);
    // Mã Python đã gọi tool rồi mới hỏng: chạy lại mà không xem là làm hai lần.
    const calls = Array.isArray(v.toolCalls) ? (v.toolCalls as Row[]).map(c => ({ name: String(c.name), status: c.ok ? "ok" : c.unfinished ? "unfinished" : "err" }) as CodeRunCall) : [];
    const made = [exit === 0 ? "" : finished(calls), failures(calls.filter(c => c.status === "unfinished"))].filter(Boolean).join("\n");
    return [
      data === undefined ? this.clip(outText, outRoom) : this.node(data, outRoom, true),
      errText ? `[stderr]\n${this.clip(errText, errRoom)}` : "", extraText, made, `[${ended}]`,
    ].filter(Boolean).join("\n");
  }

  /** brain_start: bản JSON lặp danh sách ứng viên hai lần, kèm điểm số và nhiều trường rỗng. */
  private brain(v: Row): string {
    const { may_nay, cho_ngoi, luat_nen, ung_vien, quy_trinh, memory, tri_nho, buoc_tiep_theo: _next, can_hoi_lai: _ask, quy_trinh_khac, ...rest } = v;
    const best = isObject(quy_trinh) ? quy_trinh : null, flat = (x: unknown) => String(x ?? "").replace(/\s+/g, " ").trim();
    const steps = Array.isArray(best?.buoc) ? best.buoc.map((b: Row, i) => `${b?.so ?? i + 1}. ${flat(b?.viec)}${Array.isArray(b?.cong) && b.cong.length ? ` [cổng: ${b.cong.join(", ")}]` : ""}`) : [];
    const others = (ung_vien as Row[]).filter(x => x?.id !== best?.id).map(x => `- ${x.id}: ${flat(x.ten)}${x.khi_nao ? `. ${flat(x.khi_nao)}` : ""}`);
    // Nội dung dài bị brain_start cắt ở 180 ký tự, giữa câu: chỉ giữ dòng mô tả và cách đọc trọn.
    const cutAt = 180, remembered = Array.isArray(memory) ? memory as Row[] : [], whole = (m: Row) => String(m.noi_dung ?? "").length < cutAt;
    const notes = remembered.map(m => `- ${m.id}: ${flat(m.mo_ta)}${m.noi_dung && whole(m) ? ` | ${flat(m.noi_dung)}` : ""}`);
    if (remembered.some(m => !whole(m))) notes.push("Đọc trọn: tools.tri_thuc({op:'get',loai_muc:'memory',id})");
    const recalled = Array.isArray(tri_nho) ? (tri_nho as Row[]).map(m => `- ${[m.id, m.date, m.source, m.title, m.text].map(flat).filter(Boolean).join(" | ")}`) : [];
    const more = Object.fromEntries(Object.entries(rest).filter(([, x]) => x !== null && x !== undefined && x !== "" && !(isNested(x) && !Object.keys(x).length)));
    return [
      may_nay ? `MÁY: ${flat(may_nay)}` : "",
      cho_ngoi ? `CHỖ NGỒI: ${flat(cho_ngoi)}` : "",
      unixLines(String(luat_nen)).trim(),
      best ? [`QUY TRÌNH GẦN NHẤT: ${flat(best.ten)} (${best.id}). Đúng việc thì làm theo từng bước, giữ cổng và xác nhận bắt buộc; không đúng việc thì bỏ qua.`,
        ...steps, ...(best.ghi_chu ? [`Ghi chú: ${flat(best.ghi_chu)}`] : []), ...(others.length ? [`Gần giống: ${(ung_vien as Row[]).filter(x => x?.id !== best.id).map(x => x.id).join(", ")}`] : [])].join("\n")
        : ["QUY TRÌNH: chưa chắc. Việc nào khớp thì đọc bằng tools.tri_thuc({op:'get',loai_muc:'quy_trinh',id}), không có thì làm theo luật trên.", ...others,
          ...(Array.isArray(quy_trinh_khac) && quy_trinh_khac.length ? [`Còn có: ${quy_trinh_khac.join(", ")}`] : [])].join("\n"),
      notes.length ? `GHI NHỚ:\n${notes.join("\n")}` : "",
      recalled.length ? `TỪ NHẬT KÝ CŨ (tìm thêm: tools.context_recall({query}), đọc trọn: ({id})):\n${recalled.join("\n")}` : "",
      Object.keys(more).length ? this.object(more, Infinity) : "",
    ].filter(Boolean).join("\n\n");
  }

  private job(v: Row, room: number): string {
    if (v.trang_thai === "dang_chay") return runningJob(v);
    const inner = v.ket_qua as Row | null | undefined;
    // Việc hỏng cần số lệnh để biết đã làm tới đâu; danh sách việc (không kèm kết quả) cần tên việc để biết việc nào là việc nào.
    const about = [`${v.trang_thai}${typeof v.giay === "number" ? ` after ${v.giay} s` : ""}`,
      ...(v.trang_thai !== "xong" && typeof v.so_lenh === "number" ? [`${v.so_lenh} calls${v.lenh_loi ? `, ${v.lenh_loi} failed` : ""}`] : []), ...(!isObject(inner) && v.task ? [json(v.task)] : [])];
    // Script trả {...job, truong_rieng}: phần của script phải còn.
    const own = Object.fromEntries(Object.entries(v).filter(([k, x]) => !JOB_KNOWN.has(k) && x !== undefined));
    const state = `[job ${v.job_id}: ${about.join(", ")}]${Object.keys(own).length ? `\n${this.object(own, Math.min(room, 4_000))}` : ""}`;
    if (!isObject(inner)) return `${state}${v.loi ? `\n${String(v.loi)}` : ""}${Array.isArray(v.logs) && v.logs.length ? `\n[log]\n${v.logs.join("\n")}` : ""}`;
    const body = renderRun(inner as unknown as CodeRunResult, { maxChars: Math.max(200, room - state.length - 1), failedCalls: inner.lenh_khong_dat as CodeRunCall[] | undefined, doneCalls: inner.lenh_da_xong as Record<string, number> | undefined });
    if (body.cut) this.cut = true;
    return `${body.text}\n${state}`;
  }
}

/** Script còn chạy nền: nói đang ở đâu và lệnh chờ, không gì khác. */
export function runningJob(v: Row): string {
  const doing = Array.isArray(v.dang_lam) && v.dang_lam.length ? `, now: ${v.dang_lam.join(", ")}` : "";
  const logs = Array.isArray(v.logs) && v.logs.length ? `\n[log]\n${v.logs.slice(-5).join("\n")}` : "";
  return `STILL RUNNING, do not run it again: ${v.job_id}, ${v.giay ?? "?"} s, ${v.so_lenh ?? 0} calls${v.lenh_loi ? ` (${v.lenh_loi} failed)` : ""}${doing}.${logs}`;
}

export type Rendered = { text: string; cut: boolean };

export function renderValue(value: unknown, maxChars = Infinity): Rendered {
  const view = new View();
  const text = view.node(value ?? null, maxChars, true);
  // Phần khung (tên trường, dấu lược) có thể vượt chút ít; quá 10% thì cắt lại lần cuối.
  if (text.length > maxChars * 1.1) return { text: view.clip(text, maxChars), cut: true };
  return { text, cut: view.cut };
}

/** "fs_read: không thấy tệp (×3)". Lỗi mà script đã bắt vẫn phải nói, vì AI không thấy cách nào khác.
 *  Quên await (t.click('Lưu'); return 'đã lưu') thì lệnh chưa kịp chạy: không nói ra là AI tưởng đã bấm Lưu. */
function failures(calls: CodeRunCall[] | undefined, returned = false): string {
  const groups = new Map<string, number>();
  for (const c of calls ?? []) if (c.status === "err" || c.status === "unfinished" || (returned && c.status === "not_started")) {
    const key = `${c.name}: ${c.status === "not_started" ? "never ran, the script returned first; put await before every call" : c.status === "unfinished" ? "not finished, check whether it took effect" : (c.error ?? "error").split("\n")[0].slice(0, 200)}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const list = [...groups].map(([k, n]) => n > 1 ? `${k} (×${n})` : k);
  return list.length ? `[failed calls] ${list.slice(0, 4).join("; ")}${list.length > 4 ? `; +${list.length - 4} more` : ""}` : "";
}

/** Lệnh đã chạy xong trước khi hỏng: chạy lại mà không xem là gửi hai lần. */
function finished(calls: CodeRunCall[] | undefined, counted: Record<string, number> = {}): string {
  const groups = new Map<string, number>(Object.entries(counted));
  for (const c of calls ?? []) if (c.status === "ok") groups.set(c.note ?? c.name, (groups.get(c.note ?? c.name) ?? 0) + 1);
  return groups.size ? `[already done before this error] ${[...groups].slice(0, 12).map(([k, n]) => n > 1 ? `${k} ×${n}` : k).join(", ")}` : "";
}

/** "code_run.js:5:20" trong dấu vết lỗi thành dòng 4 của script AI gửi (bootstrap thêm một dòng đầu). */
function errorText(error: string, code?: string): string {
  const [message] = error.split(/\n\s+at /);
  const at = /code_run\.js:(\d+)/.exec(error);
  const line = at ? Number(at[1]) - 1 : 0;
  // Lỗi cú pháp: V8 in cả dòng hỏng và hàng mũi tên (có khi để trống) trước thông báo. Giữ thông báo, cột, và đoạn quanh mũi tên.
  const syntax = /^code_run\.js:\d+\n[^\n]*\n([ \t]*)\^*\s*\n/.exec(message), column = syntax ? syntax[1].length : 0;
  const lines = code?.split("\n") ?? [], from = column > 120 ? column - 80 : 0, whole = line > 0 ? lines[line - 1] : undefined;
  const source = whole === undefined ? "" : `${from ? "…" : ""}${whole.slice(from, from + 160).trim()}${whole.length > from + 160 ? "…" : ""}`;
  // Script đã lưu hỏng thì phải sửa đúng dòng của nó, dòng gọi scripts.ten() không nói được gì.
  const own = /\bat (?:[^\n]*?[\s(])?([\w-]+)\.js:(\d+):\d+/.exec(error), saved = own && own[1] !== "code_run" ? `\nin ${own[1]}.js line ${own[2]}` : "";
  // Thiếu ngoặc đóng thì V8 chỉ vào phần bọc nằm sau dòng cuối của script.
  const place = syntax && lines.length && line > lines.length ? "\nat the end: the script is incomplete (unclosed bracket, quote or backtick?)"
    : source ? `\nat line ${line}${syntax ? `, column ${column + 1}` : ""}: ${source}` : "";
  return message.slice(syntax?.[0].length ?? 0).replace(/^Error: /, "").trim() + saved + place;
}

export type RenderRunOptions = { maxChars: number; code?: string; failedCalls?: CodeRunCall[]; /** Việc nền chỉ giữ tên và số lần của lệnh đã xong. */ doneCalls?: Record<string, number>; dropped?: number };

/** Trả lời cho AI: giá trị trả về, rồi log, rồi các ghi chú trong ngoặc vuông. */
export function renderRun(run: CodeRunResult, options: RenderRunOptions): Rendered {
  const calls = options.failedCalls ?? run.calls;
  const logs = (run.logs ?? []).map(l => unixLines(String(l)).replace(/\s+$/, ""));
  const notes = [
    failures(run.ok ? calls : (calls ?? []).filter(c => !c.error || !String(run.error).includes(c.error.slice(0, 80))), run.ok),
    run.partial?.length ? `[incomplete] ${run.partial.slice(0, 3).join("; ")}${run.partial.length > 3 ? `; +${run.partial.length - 3} more` : ""}` : "",
    run.leftoverTabs?.length ? `[tabs left open] ${run.leftoverTabs.join(", ")}` : "",
    run.openTabs?.length ? `[tab still open] ${run.openTabs.map(id => `useTab(${id})`).join(", ")} goes on in it; t.close() when done` : "",
    options.dropped ? `[${options.dropped} earlier images dropped]` : "",
  ];
  const logText = logs.length ? logs.join("\n") : "";
  const fixed = notes.join("\n").length;
  if (!run.ok) {
    const error = errorText(String(run.error ?? "Mã lỗi"), options.code);
    const view = new View();
    const shapes = run.shapes?.length ? `[what they returned] ${run.shapes.join("; ")}` : "";
    return { text: [`ERROR: ${view.clip(error, 4_000)}`, shapes, finished(calls, options.doneCalls), ...notes, logText ? `[log]\n${view.clip(logText, 2_000)}` : ""].filter(Boolean).join("\n"), cut: false };
  }
  const empty = run.value === null || run.value === undefined;
  const size = empty ? 0 : renderValue(run.value).text.length;
  const [valueRoom, logRoom] = shareRoom([size, logText.length], options.maxChars - fixed);
  const value = empty ? { text: logText ? "" : "(nothing returned; use return)", cut: false } : renderValue(run.value, Math.max(200, valueRoom));
  const view = new View();
  const text = [value.text || (empty ? "" : '""'), logText ? `[log]\n${view.clip(logText, Math.max(200, logRoom))}` : "", ...notes].filter(Boolean).join("\n");
  return { text, cut: value.cut || view.cut };
}
