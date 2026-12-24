// 0.41.0: một chỗ dựng câu trả lời chữ thuần cho AI: vừa mức của từng nền tảng, phần bị cắt lưu trọn ra tệp.
import { type ReplyLimit } from "./client-profile.js";
import { consoleText, renderValue, type Rendered } from "./code-run-format.js";
import { saveLongResult } from "./code-run-helpers.js";
import { longResultDir } from "./word-job.js";

export type SaveResult = (value: unknown, tag: string) => Promise<string | null>;

export function resultSaver(config: { tempDir?: string; dataDir: string }, files: { resolvePath: (path: string) => string }): SaveResult {
  return async (value, tag) => {
    const file = await saveLongResult(longResultDir(config), value, tag);
    // Chỉ báo đường dẫn khi fs_read đọc được nó với cấu hình roots hiện tại.
    try { return files.resolvePath(file); } catch { return null; }
  };
}

/** Dựng chữ, rồi thu lại nếu vượt số byte mà nền tảng còn đưa thẳng cho AI. */
export function fitReply(render: (maxChars: number) => Rendered, limit: ReplyLimit): Rendered {
  const first = render(limit.maxChars), bytes = Buffer.byteLength(first.text);
  if (bytes <= limit.maxBytes) return first;
  const smaller = render(Math.floor(first.text.length * (limit.maxBytes / bytes) * 0.97));
  return { text: smaller.text, cut: true };
}

/** Chữ của lệnh terminal thì lưu nguyên văn, để tìm theo dòng được; phần còn lại lưu JSON xuống dòng. */
function fullValue(value: any): unknown {
  if (!value || typeof value !== "object" || typeof value.stdout !== "string" || !("stderr" in value)) return value;
  return consoleText(value.stdout) + (value.stderr ? `\n[stderr]\n${consoleText(String(value.stderr))}` : "");
}

export async function cutNote(value: unknown, tag: string, save: SaveResult): Promise<string> {
  const full = fullValue(value), file = await save(full, tag).catch(() => null);
  if (!file) return "\n[cut; return less, or save it to a file]";
  const text = typeof full === "string" ? full : JSON.stringify(full, null, 1);
  return `\n[cut; all ${text.length.toLocaleString("en-US")} chars, ${(text.split("\n").length).toLocaleString("en-US")} lines in ${file}: inside a script fs_grep({path,pattern}) or fs_read({path,start_line,end_line})]`;
}

type Block = { type: string; text?: string };
type Output = { structuredContent?: unknown; content?: Block[]; isError?: boolean };

/** Kết quả một tool gọi thẳng: chữ thay cho JSON, giữ ảnh và phần ngữ cảnh đứng trước. */
export async function textOutput(output: unknown, tag: string, limit: ReplyLimit, save: SaveResult): Promise<unknown> {
  const out = output as Output;
  if (!out || typeof out !== "object" || !out.structuredContent || typeof out.structuredContent !== "object") return output;
  const { structuredContent, ...rest } = out;
  const { _nhdContext: _header, ...value } = structuredContent as Record<string, unknown>;
  const { text, cut } = fitReply(room => renderValue(value, room), limit);
  const at = (out.content ?? []).findIndex(b => b?.type === "text" && !String(b.text ?? "").startsWith("NHD context"));
  const content = [...(out.content ?? [])];
  const block = { type: "text", text: text + (cut ? await cutNote(value, tag, save) : "") };
  if (at >= 0) content[at] = block; else content.push(block);
  return { ...rest, content };
}
