import test from "node:test";
import assert from "node:assert/strict";
import { isRespelling } from "../dist/code-run-args.js";
import { runCodeScript } from "../dist/code-run.js";

test("0.42.10: chỉ khác cách viết thì không tính là đổi tên cần báo", () => {
  assert.equal(isRespelling("selectorId→selector_id"), true);
  assert.equal(isRespelling("tabId→tab_id"), true);
  assert.equal(isRespelling("content→text"), false);
  assert.equal(isRespelling("timeout_ms→timeout_seconds"), false);
});

test("0.42.10: selectorId vẫn được sửa nhưng không ghi nhật ký; đổi tên khác hẳn chỉ báo một lần", async () => {
  const logs = [], seen = [];
  const click = { type: "object", properties: { selector_id: { type: "string" } }, required: ["selector_id"] };
  const append = { type: "object", properties: { path: { type: "string" }, text: { type: "string" } }, required: ["path", "text"] };
  const r = await runCodeScript({
    code: "for (let i = 0; i < 3; i++) { await tools.coc_coc_click({ selectorId: 's' + i }); await tools.fs_append({ path: 'D:/a.txt', content: 'x' }); } return 1;",
  }, {
    checkTool: async () => null,
    callTool: async (name, args) => { seen.push([name, args]); return { content: [{ type: "text", text: '{"ok":true}' }] }; },
    toolSchema: (name) => name === "coc_coc_click" ? click : append,
    onEvent: (e) => { if (e.type === "log") logs.push(e.text); },
  });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(seen.filter(([n]) => n === "coc_coc_click").map(([, a]) => a.selector_id), ["s0", "s1", "s2"]);
  assert.deepEqual(seen.filter(([n]) => n === "fs_append").map(([, a]) => a.text), ["x", "x", "x"]);
  assert.deepEqual(logs.filter((t) => t.startsWith("Sửa tham số")), ["Sửa tham số fs_append: content→text"]);
});
