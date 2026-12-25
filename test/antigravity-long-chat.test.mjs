// 0.41.3: hook của Antigravity nhắc người dùng gọn chat dài.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { longChatNotice } from "../scripts/antigravity-long-chat.mjs";

const user = { type: "USER_INPUT", content: "làm tiếp" }, tool = { type: "GENERIC", content: "kết quả" };
const call = tokens => ({ type: "PLANNER_RESPONSE", input_tokens: 2_000, cache_read_tokens: tokens - 2_000, tool_calls: [{ name: "mcp_nhd-harness_code_run", args: {} }] });
const answer = tokens => ({ type: "PLANNER_RESPONSE", input_tokens: tokens, content: "Xong." });
const log = (...steps) => steps.map(step => JSON.stringify(step)).join("\n") + "\n";

test("nhắc một lần khi chat vượt 150.000 token, nhắc lại sau mỗi 50.000 token", () => {
  assert.equal(longChatNotice(log(user, answer(149_000))), null);
  assert.match(longChatNotice(log(user, answer(120_000), user, call(140_000), tool, answer(187_300))), /187\.000 token.*`\/compact`/);
  assert.equal(longChatNotice(log(user, answer(151_000), user, answer(199_000))), null);
  assert.match(longChatNotice(log(user, answer(199_000), user, answer(201_000))), /201\.000/);
});

test("đang gọi tool thì chưa nhắc; gọn chat rồi dài lại thì nhắc lại", () => {
  assert.equal(longChatNotice(log(user, answer(120_000), user, call(180_000))), null);
  assert.equal(longChatNotice(log(user, answer(240_000), user, answer(60_000))), null);
  assert.match(longChatNotice(log(user, answer(240_000), user, answer(60_000), user, answer(155_000))), /155\.000/);
});

test("nhật ký rỗng, dòng bị cắt đầu hay dạng lạ thì thôi", () => {
  for (const text of ["", "\n", '_tokens":5,"type":"PLANNER_RESPONSE"}\n', log({ type: "PLANNER_RESPONSE" }), "null\n"]) assert.equal(longChatNotice(text), null);
});

test("chạy như Antigravity gọi: nhận JSON ở stdin, trả đúng dạng injectSteps, mô hình không nhận chữ nào", () => {
  const path = join(mkdtempSync(join(tmpdir(), "nhac-chat-")), "transcript_full.jsonl");
  const run = () => JSON.parse(execFileSync(process.execPath, ["scripts/antigravity-long-chat.mjs"], { input: JSON.stringify({ hookEventName: "PostInvocation", transcriptPath: path }), encoding: "utf8" }));
  writeFileSync(path, log(user, { ...tool, content: "x".repeat(2_000_000) }, answer(160_000)));
  const { injectSteps: [{ systemMessage }], ...rest } = run();
  assert.deepEqual(rest, {});
  assert.equal(systemMessage.systemMessage, "");
  assert.match(systemMessage.metadata.user_markdown, /160\.000/);
  writeFileSync(path, log(user, answer(20_000)));
  assert.deepEqual(run(), {});
});
