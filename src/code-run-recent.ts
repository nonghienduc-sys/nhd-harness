// 0.41.0: câu trả lời của một lượt code_run có thể rơi trên đường truyền (Bad Gateway) dù script đã chạy xong.
// Giữ ba lượt gần nhất của mỗi chat trong bộ nhớ để last() trả lại, thay vì AI chạy lại rồi làm hai lần.
// 0.42.4: giữ thêm nguyên mã những script vừa chạy đạt, để scripts.save(ten, {ghi_chu, tham_so}) khỏi bắt AI gõ lại.
type Recent = { at: number; luc: string; task?: string; ok: boolean; code_dau: string; ket_qua: unknown };
/** `value` là thứ script trả về, rút gọn: bằng chứng chạy thử chỉ cần vài trăm ký tự. */
type Done = { at: number; luc: string; code: string; value: unknown };
type Chat = { at: number; runs: Recent[]; done: Done[] };

const KEEP = 3, KEEP_DONE = 8, IDLE_MS = 60 * 60 * 1000, MAX_CHATS = 200, MAX_CHARS = 60_000, PROOF_CHARS = 2_000;
const byChat = new Map<string, Chat>();
/** Những lệnh hỏi thăm: script chỉ gọi chúng thì không phải một việc đáng lưu. */
const ASKING = new Set(["brain_start", "code_job", "code_job_wait", "tool_describe", "tool_search", "context_bootstrap", "context_recall"]);

function chatOf(key: string, now: number): Chat {
  const chat = byChat.get(key) ?? { at: now, runs: [], done: [] };
  chat.at = now;
  byChat.delete(key);
  byChat.set(key, chat);
  for (const [k, { at }] of byChat) if (byChat.size > MAX_CHATS || now - at > IDLE_MS) byChat.delete(k); else break;
  return chat;
}

export function rememberRun(key: string, input: { code: string; task?: string }, ok: boolean, value: unknown, now = Date.now()) {
  const small = typeof value === "string" ? value.slice(0, MAX_CHARS) : (JSON.stringify(value)?.length ?? 0) <= MAX_CHARS ? value : "(kết quả quá dài)";
  const chat = chatOf(key, now);
  chat.runs = [...chat.runs, { at: now, luc: new Date(now).toISOString(), ...(input.task ? { task: input.task } : {}), ok, code_dau: input.code.slice(0, 120), ket_qua: small }].slice(-KEEP);
}

export function rememberDone(key: string, input: { code: string; lang?: string }, run: { ok: boolean; value?: unknown; calls: Array<{ name: string }> }, now = Date.now()) {
  if (!run.ok || input.lang && input.lang !== "js" || run.calls.every(call => ASKING.has(call.name))) return;
  const { value } = run, text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  const { ok, dat, error } = value && typeof value === "object" ? value as Record<string, unknown> : {};
  // Kết quả dài thì giữ phần đầu, kèm những trường nói rằng việc không đạt.
  const proof = text.length <= PROOF_CHARS ? value : typeof value === "string" ? text.slice(0, PROOF_CHARS) : { ok, dat, error, dau: text.slice(0, PROOF_CHARS) };
  const chat = chatOf(key, now);
  chat.done = [...chat.done, { at: now, luc: new Date(now).toISOString(), code: input.code, value: proof }].slice(-KEEP_DONE);
}

/** Newest first. */
export function recentRuns(key: string | undefined, now = Date.now()) {
  return (byChat.get(key ?? "")?.runs ?? []).filter(r => now - r.at <= IDLE_MS).reverse().map(({ at: _at, ...rest }) => rest);
}

/** Những script JavaScript đã chạy đạt trong chat này, mới nhất trước. */
export function finishedScripts(key: string | undefined, now = Date.now()): Done[] {
  return (byChat.get(key ?? "")?.done ?? []).filter(r => now - r.at <= IDLE_MS).reverse();
}
