// 0.41.1: bản giao thức MCP 2026-07-28: Claude tự nhận kết quả của script dài qua "task", không phải gọi code_job_wait để hỏi.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { mergeClientProfile } from "../dist/client-profile.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((done, fail) => { const s = createServer(); s.once("error", fail); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
const MODERN = "2026-07-28", KEY = "io.modelcontextprotocol/", TASKS = `${KEY}tasks`;

/** Harness thật, trả lời một lượt gọi trong một giây để script dài chuyển nền ngay. */
async function start(t, dataDir, clientProfile, more = {}) {
  const root = join(dataDir, "work"), port = await freePort(), local = await freePort();
  mkdirSync(root, { recursive: true });
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ roots: [root], accessMode: { mode: "open", credentialGuard: true }, codeOnly: { enabled: true }, terminalEnabled: true, writeEnabled: true, backupDir: join(dataDir, "backups"), clientProfile, ...more }));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../dist/server.js", import.meta.url))], {
    cwd: fileURLToPath(new URL("..", import.meta.url)), windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, WORKSTATION_MCP_DATA_DIR: dataDir, WORKSTATION_MCP_PORT: String(port), WORKSTATION_MCP_LOCAL_ENABLED: "1", WORKSTATION_MCP_LOCAL_PORT: String(local), WORKSTATION_OPENAI_TUNNEL_ENABLED: "0", WORKSTATION_COMPANION_SECRET: "v0411-test-secret", NHD_BRAIN_ONLY: "0", NHD_CODE_RUN_ANSWER_MS: "1000" },
  });
  let stderr = "";
  child.stderr.on("data", d => stderr += d);
  const stop = async () => { if (child.exitCode === null) { const gone = new Promise(r => child.once("exit", r)); child.kill(); await Promise.race([gone, sleep(5_000)]); } };
  t.after(stop);
  for (const end = Date.now() + 90_000; ; await sleep(100)) {
    if ((await fetch(`http://127.0.0.1:${local}/health`).catch(() => null))?.ok) break;
    if (Date.now() > end || child.exitCode !== null) throw new Error("máy chủ không lên: " + stderr.slice(-2_000));
  }
  const post = async (body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${local}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "claude-code/2.1.358", ...headers }, body: JSON.stringify(body) });
    const text = await r.text(), last = /^event:|^data:|^:/m.test(text) ? text.split(/\r?\n/).filter(l => l.startsWith("data: ") && l.length > 6).at(-1).slice(6) : text;
    return { status: r.status, ...(last ? JSON.parse(last) : {}) };
  };
  /** Một yêu cầu như Claude Code gửi theo bản mới. */
  const modern = (method, params = {}, { version = MODERN, tasks = true, headers = {} } = {}) => post(
    { jsonrpc: "2.0", id: 7, method, params: { ...params, _meta: { [`${KEY}protocolVersion`]: version, [`${KEY}clientInfo`]: { name: "claude-code", version: "2.1.358" }, [`${KEY}clientCapabilities`]: tasks ? { extensions: { [TASKS]: {} } } : {} } } },
    { "mcp-protocol-version": version, "mcp-method": method, ...(params.name ?? params.taskId ? { "mcp-name": params.name ?? params.taskId } : {}), ...headers });
  const run = (code, more, options) => modern("tools/call", { name: "code_run", arguments: { task: "Thử", code, ...more } }, options);
  /** Hỏi thăm như client: tới khi task không còn chạy. */
  const settled = async taskId => { for (let i = 0; i < 150; i++) { const { result } = await modern("tasks/get", { taskId }); if (result.status !== "working") return result; await sleep(100); } throw new Error("task không xong"); };
  const patch = clientProfile => fetch(`http://127.0.0.1:${port}/api/config`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientProfile }) });
  return { port, post, modern, run, settled, patch, stop };
}
const fresh = () => mkdtempSync(join(tmpdir(), "duong-truyen-"));
/** Câu trả lời ngay trong lượt gọi của một script ngắn. Lúc máy bận, script ngắn cũng có thể quá một giây rồi chuyển nền: gọi lại. */
const inOneGo = async call => { for (let i = 0; ; i++) { const answer = await call(); if (i === 9 || (answer.result?.content && !/job_id/.test(answer.result.content[0].text))) return answer; } };

test("chưa bật thì Harness từ chối bản mới bằng đúng câu trả lời cũ, nên client tự quay về initialize", async t => {
  const { port, post, modern } = await start(t, fresh(), {});
  const refused = await modern("server/discover");
  assert.equal(refused.status, 400);
  assert.equal(refused.error.code, -32000);
  assert.match(refused.error.message, /Unsupported protocol version/);
  const hello = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1.358" } } });
  assert.equal(hello.result.serverInfo.name, "chatgpt-workstation-bridge");
  // Vẫn biết được client nào đã hỏi thử, để quyết định có bật không.
  const { modern: seen } = await (await fetch(`http://127.0.0.1:${port}/api/harnesses`)).json();
  assert.deepEqual(seen.map(({ lastAt: _at, ...x }) => x), [{ client: "claude-code 2.1.358", protocol: MODERN, method: "server/discover", tasks: true, served: false, count: 1 }]);
});

test("script dài trả về task rồi kết quả tự tới, giống hệt câu trả lời của script ngắn", async t => {
  const dataDir = fresh(), scripts = join(dataDir, "code-scripts");
  mkdirSync(scripts);
  for (let i = 0; i < 20; i++) writeFileSync(join(scripts, `script_da_luu_${i}.js`), "return 1;");
  const first = await start(t, dataDir, { tasks: true }, { knowledgeLocalDir: dataDir });
  const { result: found } = await first.modern("server/discover");
  assert.deepEqual([found.resultType, found.supportedVersions, found.capabilities], ["complete", [MODERN], { tools: {}, extensions: { [TASKS]: {} } }]);
  assert.match(found.instructions, /CODE MODE/);
  const { result: list } = await first.modern("tools/list");
  assert.ok(list.ttlMs > 0 && list.cacheScope === "private" && list.resultType === "complete");
  const { description } = list.tools.find(x => x.name === "code_run");
  assert.match(description, /its result comes to you: do not poll/);
  // Dạng dài nhất: có brain_start, có task, danh sách script đã lưu dài quá mức.
  assert.match(description, /brain_start.*script_da_luu_0, .*…\.$/s);
  assert.ok(description.length <= 2_048, String(description.length));

  const quick = await inOneGo(() => first.run("return {ten:'tủ bếp', gia:12}"));
  assert.equal(quick.result.resultType, "complete");
  const slow = await first.run("await wait(2500); return {ten:'tủ bếp', gia:12}");
  assert.equal(slow.result.resultType, "task");
  assert.equal(slow.result.status, "working");
  assert.match(slow.result.taskId, /^job_\d{8}_\d{6}_[0-9a-f]{6}$/);
  assert.ok(slow.result.ttlMs >= 3_600_000 && slow.result.pollIntervalMs >= 1_000 && Date.parse(slow.result.createdAt) > 0);
  const done = await first.settled(slow.result.taskId);
  assert.equal(done.status, "completed");
  assert.deepEqual(done.result, quick.result);

  // Script hỏng là một kết quả có isError, không phải task hỏng.
  const broken = await first.settled((await first.run("await wait(1500); throw new Error('hỏng có chủ ý')")).result.taskId);
  assert.equal(broken.status, "completed");
  assert.equal(broken.result.isError, true);
  assert.match(broken.result.content[0].text, /hỏng có chủ ý/);

  // Bấm Dừng: script dừng thật, lần hủy sau vẫn được nhận.
  const stopped = (await first.run("await wait(60000); return 'không được tới đây'")).result.taskId;
  assert.deepEqual((await first.modern("tasks/cancel", { taskId: stopped })).result, { resultType: "complete" });
  assert.equal((await first.settled(stopped)).status, "cancelled");
  assert.deepEqual((await first.modern("tasks/cancel", { taskId: stopped })).result, { resultType: "complete" });

  // Harness khởi động lại (đưa bản mới vào chạy): việc xong rồi vẫn đọc lại được, việc dở nói rõ là bị ngắt.
  const cut = (await first.run("await wait(60000); return 1")).result.taskId;
  await first.stop();
  const second = await start(t, dataDir, { tasks: true });
  assert.deepEqual((await second.modern("tasks/get", { taskId: slow.result.taskId })).result.result, quick.result);
  const lost = (await second.modern("tasks/get", { taskId: cut })).result;
  assert.equal(lost.status, "failed");
  assert.match(lost.error.message, /khởi động lại giữa chừng/);
});

test("client không khai task thì vẫn nhận job_id; yêu cầu sai được từ chối đúng mã; tắt giữa chừng không làm đứt chat đang chạy", async t => {
  const { post, modern, run, patch } = await start(t, fresh(), { tasks: true });
  const plain = await run("await wait(2500); return 1", {}, { tasks: false });
  assert.equal(plain.result.resultType, "complete");
  assert.match(plain.result.content[0].text, /code_job_wait\(\{job_id:"job_/);
  assert.match((await modern("tools/list", {}, { tasks: false })).result.tools.find(x => x.name === "code_run").description, /you get a job_id/);

  const codes = async promise => { const r = await promise; return [r.status, r.error?.code]; };
  assert.deepEqual(await codes(modern("tasks/get", { taskId: "job_20260101_000000_abcdef" })), [200, -32602]);
  assert.deepEqual(await codes(modern("tasks/get", { taskId: "x" }, { tasks: false })), [400, -32021]);
  assert.deepEqual(await codes(modern("tasks/list")), [404, -32601]);
  assert.deepEqual(await codes(modern("ping")), [404, -32601]);
  assert.deepEqual(await codes(modern("tools/list", {}, { version: "2099-01-01" })), [400, -32022]);
  assert.deepEqual(await codes(modern("tools/list", {}, { headers: { "mcp-method": "tools/call" } })), [400, -32020]);
  assert.deepEqual(await codes(run("return 1", {}, { headers: { "mcp-name": "khac" } })), [400, -32020]);
  assert.equal((await inOneGo(() => run("return 1", {}, { headers: { "mcp-name": `=?base64?${Buffer.from("code_run").toString("base64")}?=` } }))).result.content[0].text, "1");
  assert.deepEqual(await codes(post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, { "mcp-protocol-version": MODERN })), [400, -32602]);

  assert.equal((await patch({ tasks: false })).ok, true);
  assert.equal((await modern("server/discover")).status, 400);
  assert.equal((await inOneGo(() => run("return 'vẫn chạy'"))).result.content[0].text, "vẫn chạy");
  assert.equal((await patch({ tasks: null })).ok, true);
  assert.deepEqual(await codes(run("return 1")), [400, -32000]);
});

test("cổng MCP trên máy từ chối trang web lạ, còn cầu stdio và trang trên máy vẫn dùng được", async t => {
  const { post } = await start(t, fresh(), {});
  const list = origin => post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, origin ? { origin } : {});
  for (const origin of ["http://trang-la.example", "http://trang-la.example:39104", "https://127.0.0.1.trang-la.example", "null"]) assert.equal((await list(origin)).status, 403, origin);
  for (const origin of [null, "http://127.0.0.1:39100", "http://localhost:6274"]) assert.equal((await list(origin)).status, 200, String(origin));
});

test("clientProfile.tasks: chỉ nhận đúng sai, null xóa về mặc định", () => {
  assert.deepEqual(mergeClientProfile({ stream: [] }, { tasks: true }), { stream: [], tasks: true });
  assert.deepEqual(mergeClientProfile({ stream: [], tasks: true }, { tasks: null }), { stream: [] });
  assert.equal(mergeClientProfile({}, { tasks: "có" }).tasks, undefined);
});
