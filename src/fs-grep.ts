// Tìm chữ trong một tệp lớn và chỉ trả đoạn khớp kèm số dòng, thay cho fs_read cả tệp rồi lọc.
import { readFile, stat } from "node:fs/promises";
import { createContext, Script } from "node:vm";
import { redactWithFlag } from "./security.js";

export const GREP_LIMITS = { maxFileBytes: 64 * 1024 * 1024, maxLineChars: 600, maxTotalChars: 100_000, regexMs: 3_000 } as const;
export type GrepInput = { pattern: string; regex?: boolean; case_sensitive?: boolean; context_lines?: number; max_hits?: number };
export type GrepResult = { path: string; lineCount: number; hitCount: number; returned: number; truncated: boolean;
  passages: Array<{ from: number; to: number; hits: number[]; text: string }>; redacted?: true };

function decode(raw: Buffer) {
  if (raw[0] === 0xff && raw[1] === 0xfe) return raw.subarray(2).toString("utf16le");
  if (raw.subarray(0, 4096).includes(0)) throw new Error("Tệp nhị phân, fs_grep chỉ tìm trong tệp chữ.");
  return raw.toString("utf8").replace(/^﻿/, "");
}

/** A bad regex can backtrack for minutes and freeze the harness; a vm timeout stops it. */
const MATCHER = new Script(`(() => { const re = new RegExp(p, f), out = []; let n = 0;
  for (const line of t.split("\\n")) { n++; const m = re.exec(line); if (m) out.push([n, m.index]); } return JSON.stringify(out); })()`);

function matches(text: string, input: GrepInput): Array<[number, number]> {
  const source = input.regex ? input.pattern : input.pattern.normalize("NFC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const flags = input.case_sensitive ? "u" : "iu";
  try { new RegExp(source, flags); } catch (error) {
    throw new Error("Biểu thức tìm sai: " + (error instanceof Error ? error.message : String(error)));
  }
  const box = createContext(Object.assign(Object.create(null), { p: source, f: flags, t: text }));
  try { return JSON.parse(MATCHER.runInContext(box, { timeout: GREP_LIMITS.regexMs })); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new Error(`Biểu thức chạy quá ${GREP_LIMITS.regexMs / 1000} giây. Viết hẹp hơn, tránh lặp lồng như (a+)+.`);
    throw error;
  }
}

/** Long lines keep the part around the match. */
function window(line: string, at = 0) {
  const max = GREP_LIMITS.maxLineChars;
  if (line.length <= max) return line;
  const start = Math.max(0, Math.min(at - max / 3 | 0, line.length - max));
  return (start ? "…" : "") + line.slice(start, start + max) + (start + max < line.length ? "…" : "");
}

/** `file` must already be resolved against the configured roots. */
export async function grepFile(file: string, input: GrepInput): Promise<GrepResult> {
  if (!input.pattern) throw new Error("pattern rỗng");
  const info = await stat(file);
  if (!info.isFile()) throw new Error("Path is not a file.");
  if (info.size > GREP_LIMITS.maxFileBytes) throw new Error(`Tệp lớn quá ${GREP_LIMITS.maxFileBytes / 1024 / 1024} MB.`);
  const text = decode(await readFile(file)).normalize("NFC").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const found = matches(text, input);
  const context = Math.max(0, Math.trunc(input.context_lines ?? 0));
  const kept = found.slice(0, Math.max(1, Math.trunc(input.max_hits ?? 50)));
  const position = new Map(kept);
  const passages: GrepResult["passages"] = [];
  let used = 0, returned = 0, redacted = false;
  // Các dòng khớp gần nhau gộp thành một đoạn, không lặp lại dòng ngữ cảnh.
  const groups: Array<{ from: number; to: number; hits: number[] }> = [];
  for (const [line] of kept) {
    const from = Math.max(1, line - context), to = Math.min(lines.length, line + context);
    const last = groups.at(-1);
    if (last && from <= last.to + 1) { last.to = to; last.hits.push(line); } else groups.push({ from, to, hits: [line] });
  }
  for (const group of groups) {
    // Che bí mật trên dòng đầy đủ trước khi cắt, để không lọt nửa sau của một khóa.
    const masked = redactWithFlag(lines.slice(group.from - 1, group.to).join("\n"));
    redacted ||= masked.redacted;
    const body = masked.text.split("\n").map((line, i) => {
      const n = group.from + i;
      return `${n}: ${window(line, position.get(n))}`;
    }).join("\n");
    if (used && used + body.length > GREP_LIMITS.maxTotalChars) break;
    used += body.length;
    returned += group.hits.length;
    passages.push({ ...group, text: body.slice(0, GREP_LIMITS.maxTotalChars) });
  }
  return { path: file, lineCount: lines.length, hitCount: found.length, returned, truncated: returned < found.length, passages, ...(redacted ? { redacted: true as const } : {}) };
}
