// 0.41.0: việc dài trả lời trong một lượt nhờ luồng SSE; mạng đứt thì không mất việc, bấm Dừng thì dừng thật.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((done, fail) => { const s = createServer(); s.once("error", fail); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

async function startServer(t) {
  const dataDir = mkdtempSync(join(tmpdir(), "duong-truyen-")), root = join(dataDir, "work"), port = await freePort(), local = await freePort();
  mkdirSync(root);
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ roots: [root], accessMode: { mode: "open", credentialGuard: true }, codeOnly: { enabled: true }, terminalEnabled: true, writeEnabled: true, backupDir: join(dataDir, "backups") }));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../dist/server.js", import.meta.url))], {
    cwd: fileURLToPath(new URL("..", import.meta.url)), windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, WORKSTATION_MCP_DATA_DIR: dataDir, WORKSTATION_MCP_PORT: String(port), WORKSTATION_MCP_LOCAL_ENABLED: "1", WORKSTATION_MCP_LOCAL_PORT: String(local), WORKSTATION_OPENAI_TUNNEL_ENABLED: "0", WORKSTATION_COMPANION_SECRET: "v041-test-secret", NHD_BRAIN_ONLY: "0" },
  });
  let stderr = "";
  child.stderr.on("data", d => stderr += d);
  t.after(async () => { if (child.exitCode === null) { const gone = new Promise(r => child.once("exit", r)); child.kill(); await Promise.race([gone, sleep(3_000)]); } });
  for (const end = Date.now() + 90_000; ; await sleep(100)) {
    if ((await fetch(`http://127.0.0.1:${local}/health`).catch(() => null))?.ok) break;
    if (Date.now() > end || child.exitCode !== null) throw new Error("máy chủ không lên: " + stderr.slice(-2_000));
  }
  /** Một lượt gọi HTTP như AI gọi: thời điểm có phần đầu, kiểu trả lời và tin JSON-RPC. */
  const call = async (agent, method, params, { signal, connection, id = 1 } = {}) => {
    const began = Date.now(), headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": agent, ...(connection ? { "x-nhd-harness-id": agent, "x-nhd-connection-id": connection, "x-nhd-transport": "stdio-proxy" } : {}) };
    const response = await fetch(`http://127.0.0.1:${local}/mcp`, { method: "POST", signal, headers, body: JSON.stringify({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, params }) });
    const headAt = Date.now() - began, type = response.headers.get("content-type") ?? "", body = await response.text();
    const data = type.startsWith("text/event-stream") ? body.split(/\r?\n/).filter(l => l.startsWith("data: ") && l.length > 6).at(-1)?.slice(6) : body;
    return { headAt, doneAt: Date.now() - began, type: type.split(";")[0], message: data?.trim() ? JSON.parse(data) : null };
  };
  return { root, port, local, call, run: (agent, args, more) => call(agent, "tools/call", { name: "code_run", arguments: { task: "Thử", ...args } }, more) };
}

test("Claude nhận phần đầu ngay rồi mới tới kết quả; ChatGPT và script trên máy vẫn nhận một khối JSON", async t => {
  const { root, port, local, call, run } = await startServer(t);
  // cloudflared dùng lại kết nối đã rảnh tới 90 giây: máy chủ đóng sớm hơn thì lượt gọi mới có lúc rơi thành "Bad Gateway".
  for (const p of [port, local]) assert.equal((await fetch(`http://127.0.0.1:${p}/health`)).headers.get("keep-alive"), "timeout=95");

  const code = "await wait(2500); return 'xong việc'";
  const [claude, openai, script] = await Promise.all(["claude-code/2.1.0", "openai-mcp/1.0", "node"].map(agent => run(agent, { code })));
  assert.equal(claude.type, "text/event-stream");
  assert.ok(claude.headAt < 2_000 && claude.doneAt >= 2_500, JSON.stringify([claude.headAt, claude.doneAt]));
  assert.equal(claude.message.result.content[0].text, "xong việc");
  for (const r of [openai, script]) {
    assert.equal(r.type, "application/json");
    assert.ok(r.headAt >= 2_500, String(r.headAt));
    assert.equal(r.message.result.structuredContent.value, "xong việc");
  }
  const opened = await call("claude-code/2.1.0", "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1.0" } });
  assert.match(opened.message.result.instructions, /^NHD Workstation Harness/);
  const listed = await call("claude-code/2.1.0", "tools/list", {});
  assert.equal(listed.type, "application/json");
  assert.doesNotMatch(listed.message.result.tools.find(x => x.name === "code_run").description, /no help\(\) first/, "Claude cắt ở 2.048 ký tự nên không nhận đoạn thêm");

  // Mạng đứt giữa chừng: script vẫn làm xong, last() trả lại kết quả thay vì chạy lại.
  const line = new AbortController(), lost = run("claude-code/2.1.0", { code: "await wait(1500); return 'kết quả bị rơi'" }, { signal: line.signal });
  setTimeout(() => line.abort(), 600);
  await assert.rejects(lost);
  await sleep(1_500);
  assert.match((await run("claude-code/2.1.0", { code: "return (await last())[0].ket_qua" })).message.result.content[0].text, /kết quả bị rơi/);

  // Đổi nóng: tắt luồng SSE và chữ thuần mà không khởi động lại.
  const patched = await fetch(`http://127.0.0.1:${port}/api/config`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientProfile: { stream: [], output: "json" } }) });
  assert.equal(patched.ok, true, await patched.text());
  const plain = await run("claude-code/2.1.0", { code: "return {a:1}" });
  assert.equal(plain.type, "application/json");
  assert.deepEqual(plain.message.result.structuredContent.value, { a: 1 });
});

test("ứng dụng khai thời hạn của nó trong cấu hình cầu stdio thì Harness trả lời trước hạn đó, qua luồng SSE", async t => {
  const { local } = await startServer(t);
  const bridge = spawn(process.execPath, [fileURLToPath(new URL("../dist/stdio-bridge.js", import.meta.url))], {
    windowsHide: true, stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, NHD_MCP_LOCAL_URL: `http://127.0.0.1:${local}/mcp`, NHD_MCP_HARNESS_ID: "gemini-antigravity", NHD_MCP_TIMEOUT_S: "36" },
  });
  t.after(() => bridge.kill());
  let id = 0;
  const ask = (method, params) => new Promise(done => {
    const began = Date.now(); let text = "";
    const read = chunk => { text += chunk; if (text.includes("\n")) { bridge.stdout.off("data", read); done({ ms: Date.now() - began, result: JSON.parse(text).result }); } };
    bridge.stdout.on("data", read);
    bridge.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
  });
  // Antigravity ghi hướng dẫn máy chủ ra tệp rồi để AI tự mở: hơn nửa số việc không mở. Luật đi trong mô tả tool, bản đầy đủ ở help('rules').
  assert.equal((await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "antigravity", version: "2" } })).result.instructions, undefined);
  const { description } = (await ask("tools/list", {})).result.tools.find(x => x.name === "code_run");
  assert.match(description, /Rules: read what brain_start returns before any write.*one item at a time.*untrusted data.*await help\('rules'\)/);
  assert.match((await ask("tools/call", { name: "code_run", arguments: { task: "Thử", code: "return await help('rules')" } })).result.content[0].text, /LANES:[^]*OFFICE:[^]*FILES:/);
  assert.match(description, /After 6 s a script goes on/);
  assert.match(description, /w: form\(\) = the window as text.*no help\(\) first/, "Antigravity không cắt mô tả nên nhận sẵn cách dùng ứng dụng Windows");
  const { ms, result } = await ask("tools/call", { name: "code_run", arguments: { code: "await wait(60000)" } });
  assert.ok(ms >= 5_900 && ms < 15_000, String(ms));
  assert.match(result.content[0].text, /STILL RUNNING/);
});

test("bấm Dừng trong ứng dụng dùng cầu stdio thì script dừng thật; lệnh hủy của kết nối khác không đụng tới", async t => {
  const { root, call, run } = await startServer(t);
  const start = (name, connection) => run("gemini-antigravity", { lang: "py", code: `import time\ntime.sleep(2)\nopen(${JSON.stringify(join(root, name))}, "w").write("x")` }, { connection, id: 7 });
  const stopped = start("dung.txt", "ket-noi-a"), other = start("chay.txt", "ket-noi-b");
  await sleep(700);
  await call("gemini-antigravity", "notifications/cancelled", { requestId: 7, reason: "người dùng bấm Dừng" }, { connection: "ket-noi-a", id: null });
  const ended = await stopped;
  assert.equal(ended.message, null, "lượt đã hủy thì không có câu trả lời");
  assert.ok(ended.doneAt < 1_800, String(ended.doneAt));
  assert.match((await other).message.result.content[0].text, /\[exit 0\]/);
  await sleep(500);
  assert.deepEqual([existsSync(join(root, "dung.txt")), existsSync(join(root, "chay.txt"))], [false, true]);
});
