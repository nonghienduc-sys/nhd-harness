// 0.41.0: câu trả lời của một lượt code_run có thể rơi trên đường truyền (Bad Gateway) dù script đã chạy xong.
// Giữ ba lượt gần nhất của mỗi chat trong bộ nhớ để last() trả lại, thay vì AI chạy lại rồi làm hai lần.
type Recent = { at: number; luc: string; task?: string; ok: boolean; code_dau: string; ket_qua: unknown };

const KEEP = 3, IDLE_MS = 60 * 60 * 1000, MAX_CHATS = 200, MAX_CHARS = 60_000;
const byChat = new Map<string, Recent[]>();

export function rememberRun(key: string, input: { code: string; task?: string }, ok: boolean, value: unknown, now = Date.now()) {
  const small = typeof value === "string" ? value.slice(0, MAX_CHARS) : (JSON.stringify(value)?.length ?? 0) <= MAX_CHARS ? value : "(kết quả quá dài)";
  const runs = [...(byChat.get(key) ?? []), { at: now, luc: new Date(now).toISOString(), ...(input.task ? { task: input.task } : {}), ok, code_dau: input.code.slice(0, 120), ket_qua: small }].slice(-KEEP);
  byChat.delete(key);
  byChat.set(key, runs);
  for (const [k, list] of byChat) if (byChat.size > MAX_CHATS || now - list.at(-1)!.at > IDLE_MS) byChat.delete(k); else break;
}

/** Newest first. */
export function recentRuns(key: string | undefined, now = Date.now()) {
  return (byChat.get(key ?? "") ?? []).filter(r => now - r.at <= IDLE_MS).reverse().map(({ at: _at, ...rest }) => rest);
}
