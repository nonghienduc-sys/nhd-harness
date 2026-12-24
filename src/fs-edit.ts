// 0.41.0: sửa vài chỗ trong một tệp chữ mà không phải gửi lại cả tệp. Giữ nguyên kiểu xuống dòng và BOM: đọc bằng fs_read
// rồi ghi lại bằng fs_apply_write làm mọi dòng CRLF thành LF.
import { readFileSync, statSync } from "node:fs";

export type TextEdit = { old: string; new: string; all?: boolean };
export type TextChange = { line: number; count: number; now: string };

const MAX_BYTES = 10 * 1024 * 1024, MAX_SHOWN = 300;

export function readEditable(path: string): string {
  if (!statSync(path).isFile()) throw new Error("Path is not a file.");
  const raw = readFileSync(path);
  if (raw.length > MAX_BYTES) throw new Error("Tệp quá 10 MB: sửa bằng Python.");
  if (raw.subarray(0, 4096).includes(0)) throw new Error("Tệp nhị phân hoặc UTF-16: fs_edit chỉ sửa tệp chữ UTF-8.");
  const text = raw.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(raw)) throw new Error("Tệp không phải UTF-8: ghi lại sẽ hỏng chữ. Sửa bằng Python với đúng encoding.");
  return text;
}

const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;
const squeeze = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

function positions(text: string, part: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length)) found.push(at);
  return found;
}

/** Dòng giống nhất, để lần sửa sau trúng ngay mà không cần đọc lại cả tệp. */
function nearest(text: string, part: string): string {
  const want = squeeze(part.split("\n").find(l => l.trim()) ?? "");
  if (!want) return "";
  const words = new Set(want.split(/[^\p{L}\p{N}_]+/u).filter(w => w.length > 1));
  let best = { score: 0, line: 0, text: "" };
  text.split("\n").forEach((raw, i) => {
    const line = squeeze(raw);
    if (!line) return;
    const has = line.split(/[^\p{L}\p{N}_]+/u);
    const score = line === want ? 2 : line.includes(want) || want.includes(line) && line.length > 8 ? 1.5 : words.size ? [...words].filter(w => has.includes(w)).length / words.size : 0;
    if (score > best.score) best = { score, line: i + 1, text: raw.replace(/\r$/, "") };
  });
  return best.score >= 0.5 ? ` Gần giống nhất, dòng ${best.line}: ${JSON.stringify(best.text.slice(0, MAX_SHOWN))}.` : "";
}

export function applyEdits(source: string, edits: TextEdit[]): { text: string; changes: TextChange[] } {
  let text = source;
  const touched: Array<{ at: number; length: number; count: number }> = [];
  edits.forEach((edit, i) => {
    const label = edits.length > 1 ? `Chỗ sửa ${i + 1}: ` : "";
    if (!edit.old) throw new Error(`${label}old rỗng.`);
    const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");
    // AI đọc tệp qua fs_read nên luôn thấy \n; chữ Việt có thể nằm trong tệp ở dạng tổ hợp.
    const form = [edit.old, crlf(edit.old), edit.old.normalize("NFC"), edit.old.normalize("NFD"), crlf(edit.old.normalize("NFD"))].find(s => text.includes(s));
    if (form === undefined) throw new Error(`${label}không thấy đoạn old trong tệp, chưa sửa gì.${nearest(text, edit.old)}`);
    // "\nb" cũng nằm lọt trong "\r\nb": lấy luôn dấu \r đứng trước, không thì nó ở lại thành \r\r\n.
    const found = positions(text, form).map(at => form[0] === "\n" && text[at - 1] === "\r" ? { at: at - 1, size: form.length + 1 } : { at, size: form.length });
    if (found.length > 1 && !edit.all) throw new Error(`${label}đoạn old có ở ${found.length} chỗ (dòng ${found.slice(0, 10).map(({ at }) => lineAt(text, at)).join(", ")}), chưa sửa gì. Thêm dòng bên cạnh vào old, hoặc all:true để sửa hết.`);
    const next = text.indexOf("\n", found[0].at + found[0].size), windows = next >= 0 ? text[next - 1] === "\r" : text.includes("\r\n");
    const fresh = windows ? crlf(edit.new) : edit.new.replace(/\r\n/g, "\n");
    let shift = 0;
    for (const { at, size } of found) {
      const moved = at + shift, grow = fresh.length - size;
      text = text.slice(0, moved) + fresh + text.slice(moved + size);
      for (const t of touched) if (t.at >= moved + size) t.at += grow;
      shift += grow;
    }
    touched.push({ at: found[0].at, length: fresh.length, count: found.length });
  });
  return { text, changes: touched.map(({ at, length, count }) => {
    const from = text.lastIndexOf("\n", at - 1) + 1, end = text.indexOf("\n", at + length);
    const now = text.slice(from, end < 0 ? text.length : end).replace(/\r/g, "");
    return { line: lineAt(text, at), count, now: now.length > MAX_SHOWN ? `${now.slice(0, MAX_SHOWN)}…` : now };
  }) };
}
