// 0.41.0: quên await một lệnh nằm ngoài giá trị trả về (t.click('Lưu'); return 'đã lưu'): câu trả lời phải nói lệnh đó chưa chạy.
import assert from "node:assert/strict";
import test from "node:test";
import { runCodeScript } from "../dist/code-run.js";
import { renderRun } from "../dist/code-run-format.js";

const wait = ms => new Promise(done => setTimeout(done, ms));
const run = async (code, checkMs = 0) => {
  const seen = [], deps = { checkTool: async () => { await wait(checkMs); return null; }, callTool: async name => { seen.push(name); await wait(150); return { structuredContent: { ok: true }, content: [] }; } };
  const r = await runCodeScript({ code, timeoutMs: 10_000, whole: true }, deps);
  return { r, seen, text: renderRun(r, { maxChars: 5_000, code }).text };
};

test("quên await: lệnh chưa kịp chạy thì câu trả lời nói ra, không chỉ in giá trị trả về", async () => {
  const { r, seen, text } = await run("callTool('coc_coc_click', { selector_id: 's1' }); return 'đã lưu'", 50);
  assert.equal(r.ok, true);
  assert.deepEqual(seen, []);
  assert.equal(text, "đã lưu\n[failed calls] coc_coc_click: never ran, the script returned first; put await before every call");
});

test("đã chờ đủ thì không có dòng nhắc", async () => {
  const { text } = await run("await callTool('coc_coc_click', { selector_id: 's1' }); return { a: callTool('fs_read', {}) }", 50);
  assert.doesNotMatch(text, /never ran|not finished/);
});
