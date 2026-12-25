#!/usr/bin/env node
// Hook PostInvocation của Antigravity: chat dài thì hiện dưới câu trả lời một câu nhắc người dùng gõ /compact.
//
// Vì sao: lượt nào cũng gửi lại cả chat. Đo trên 79 chat thật tới 24/12/2026, 15 chat vượt 150.000 token chiếm 74% chi phí; gọn chat ở mốc đó
// thì tổng chi phí giảm khoảng 24%. Ứng dụng chỉ tự gọn ở khoảng 250.000 token và không cho đổi mốc, AI thì không tự gọn được. Ghi câu nhắc vào
// kết quả code_run đã thử thật bốn lượt: AI không chuyển cho người dùng. user_markdown chỉ người dùng thấy, mô hình không nhận nên không tốn token.
//
// Bật: ~/.gemini/config/hooks.json (mở lại ứng dụng). Hook lỗi thì Antigravity bỏ qua, không chặn việc đang làm.
//   { "nhd-long-chat": { "PostInvocation": [{ "type": "command", "command": "node <kho>/scripts/antigravity-long-chat.mjs", "timeout": 5 }] } }
import { closeSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { pathToFileURL } from "node:url";

const LIMIT = 150_000;
/** Người dùng chưa gọn thì chat dài thêm chừng này mới nhắc lại. */
const STEP = 50_000;
/** Đủ chứa hai câu trả lời gần nhất; dòng dài nhất gặp thật là 24 KB. */
const TAIL_BYTES = 1024 * 1024;

const mark = tokens => Math.floor((tokens - LIMIT) / STEP);

/** Câu nhắc cho người dùng, hoặc null. log là phần cuối nhật ký chat, một dòng JSON mỗi bước. */
export function longChatNotice(log) {
  const answers = [];
  for (const line of log.split("\n").reverse()) {
    if (!line.includes('"PLANNER_RESPONSE"')) continue;
    let step;
    try { step = JSON.parse(line); } catch { continue; }
    if (step.type !== "PLANNER_RESPONSE") continue;
    // Còn gọi tool là chưa trả lời xong.
    if (step.tool_calls?.length) { if (!answers.length) return null; continue; }
    if (answers.push((step.input_tokens || 0) + (step.cache_read_tokens || 0)) === 2) break;
  }
  const [now = 0, before = 0] = answers;
  if (now < LIMIT || mark(now) <= mark(before)) return null;
  return `**Chat này đã dài ${Math.round(now / 1_000)}.000 token.** Lượt nào AI cũng đọc lại cả chat nên hạn mức hết nhanh. Gõ \`/compact\` để rút gọn rồi làm tiếp, hoặc mở chat mới cho việc khác.`;
}

function tail(path) {
  const file = openSync(path, "r");
  try {
    const { size } = fstatSync(file), buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
    return buffer.toString("utf8", 0, readSync(file, buffer, 0, buffer.length, size - buffer.length));
  } finally { closeSync(file); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { transcriptPath } = JSON.parse(readFileSync(0, "utf8"));
  const notice = longChatNotice(tail(transcriptPath));
  process.stdout.write(JSON.stringify(notice ? { injectSteps: [{ systemMessage: { systemMessage: "", metadata: { user_markdown: notice } } }] } : {}));
}
