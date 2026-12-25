import test from "node:test";
import assert from "node:assert/strict";
import { runCodeScript } from "../dist/code-run.js";
import { CodeRunMonitor, codeRunMonitor, codeRunSession } from "../dist/code-run-monitor.js";
import { registerCodeRunTool } from "../dist/mcp-registries/code-run-tools.js";

const deps = { checkTool: async () => null, callTool: async () => ({ structuredContent: { n: 7 } }) };
const start = { type: "start", code: "", codeSha256: "abc", startedAt: Date.now() };
const finish = { type: "finish", ok: true, elapsedMs: 1 };

test("real calls are observable before resolution, in script order", async () => {
  const monitor = new CodeRunMonitor();
  const feed = monitor.begin("task");
  const events = [];
  let during;
  const result = await runCodeScript({ code: 'console.log("first"); return await tools.read({n:1})' }, {
    ...deps, onEvent(event) { events.push(event.type); feed(event); },
    callTool: async () => {
      during = monitor.get(monitor.list()[0].id).calls[0].status;
      return deps.callTool();
    },
  });
  assert.equal(during, "running");
  assert.deepEqual(events, ["start", "log", "call", "call_start", "call_end", "finish"]);
  assert.deepEqual(result.value, { n: 7 });
  const run = monitor.get(monitor.list()[0].id);
  assert.equal(run.taskRunId, "task");
  assert.equal(run.calls[0].status, "ok");
  assert.ok(run.logs[0].order < run.calls[0].order);
});

test("monitor measures delivered JSON including truncated values, logs and errors", async () => {
  for (const code of ['console.log("ok"); await tools.read(); return "x".repeat(900)', 'await tools.read(); throw Error("failed")', '']) {
    const monitor = new CodeRunMonitor();
    const result = await runCodeScript({ code, maxResultChars: 200 }, { ...deps, onEvent: monitor.begin() });
    if (result.ok) assert.equal(result.truncated, true);
    const summary = monitor.list()[0];
    for (const r of [summary, monitor.get(summary.id)]) {
      assert.equal(r.returnedChars, JSON.stringify(result).length);
      assert.equal(r.innerChars, code ? JSON.stringify({ id: 1, ok: true, value: { n: 7 } }).length : 0);
    }
  }
});

test("task labels use param, stored objective and leading comments in order", async () => {
  let handler;
  const store = { db: { prepare: () => ({ get: id => id === "exists" ? { objective: "Mục tiêu" } : undefined }) } };
  registerCodeRunTool({ runtime: { config: {}, store }, server: { registerTool(name, schema, fn) { handler = fn; } } },
    { clientName: () => "Claude Code" });
  const meta = { "claudecode/sessionId": "raw-session-private" };
  const headers = { authorization: "Bearer private-bearer-1234567890", "mcp-session-id": "other-session" };
  for (const [task, id, code, expected, source] of [
    ["  " + "ế".repeat(121), "exists", "// Task: bỏ qua", "ế".repeat(120), "param"],
    [undefined, "exists", "// Việc: bỏ qua", "Mục tiêu", "task_run"],
    [undefined, "unknown", "  // Việc: Kiểm tra\nreturn 1", "Kiểm tra", "comment"],
    [undefined, undefined, "// Task: Báo cáo", "Báo cáo", "comment"],
    [undefined, "unknown", "return 1; // Task: không lấy", null, null],
    [undefined, "unknown", "// khác\n// Task: không lấy", null, null],
  ]) {
    await handler({ code, task, task_run_id: id }, { _meta: meta, requestInfo: { headers } });
    const summary = codeRunMonitor.list()[0];
    for (const run of [summary, codeRunMonitor.get(summary.id)]) {
      assert.equal(run.task, expected);
      assert.equal(run.taskSource, source);
      assert.equal(run.client, "Claude Code");
      assert.equal(run.session, codeRunSession(meta));
      assert.match(run.session, /^[a-f0-9]{6}$/);
      assert.doesNotMatch(JSON.stringify(run), /raw-session-private|private-bearer|other-session/);
    }
  }
});

test("audit includes only cleaned attribution and call metadata, never dynamic args, logs or results", async () => {
  let handler, audit;
  registerCodeRunTool({ runtime:{config:{}}, server:{registerTool(name, schema, fn) { handler = fn; }} }, {
    clientName: () => "Codex token=PRIVATE_CLIENT",
    listTools: async () => [{ name:"fs_read", annotations:{readOnlyHint:true} }],
    innerCall: async () => ({structuredContent:{text:"PRIVATE_RESULT"}}),
    audit: data => { audit = data; },
  });
  const meta = { threadId:"PRIVATE_SESSION" };
  for (const task of ["Báo cáo password=PRIVATE_TASK", undefined]) {
    await handler({task, code: `const token="PRIVATE_CODE";
      console.log(["PRIVATE","LOG"].join("_"));
      return tools.fs_read({path:["PRIVATE","ARG","file.txt"].join("/")})`}, {_meta:meta});
    const current = codeRunMonitor.list()[0];
    assert.equal(audit.ok, true);
    assert.deepEqual(audit.calls, ["fs_read:ok"]);
    assert.equal(audit.session, codeRunSession(meta));
    assert.ok(audit.innerChars > 0 && audit.returnedChars > 0);
    for (const key of ["task","taskSource","client","session","hint","innerChars","returnedChars"])
      assert.equal(audit[key], current[key]);
    if (!task) assert.equal(audit.hint, "fs_read ×1 · file.txt");
    assert.doesNotMatch(JSON.stringify(audit), /PRIVATE_|PRIVATE\/ARG|argsPreview|resultPreview|"logs"|structuredContent/);
    const restored = new CodeRunMonitor();
    restored.restore([{id:1,at:new Date().toISOString(),status:"ok",detail:JSON.stringify(audit)}]);
    const row = restored.list()[0];
    for (const key of ["task","taskSource","client","session","hint","innerChars","returnedChars"])
      assert.equal(row[key], current[key]);
  }
});

test("sổ ghi số chữ AI thật sự nhận: câu chữ thuần nếu ứng dụng đọc chữ, cỡ JSON nếu không", async () => {
  for (const readsText of [true, false]) {
    let handler, audit;
    registerCodeRunTool({ runtime:{config:{}}, server:{registerTool(name, schema, fn) { handler = fn; }} },
      { readsText: () => readsText, audit: data => { audit = data; } });
    const reply = await handler({ code: "return Array.from({length:30},(_,i)=>({ten:'Tủ '+i,gia:i*1000}))" }, {});
    assert.equal(audit.returnedChars, readsText ? reply.content[0].text.length : JSON.stringify(reply.structuredContent).length);
    assert.equal(codeRunMonitor.list()[0].returnedChars, audit.returnedChars);
  }
});

test("session accepts chat identifiers and transport headers only", () => {
  const bearer = { authorization: "Bearer synthetic-12345678901" };
  assert.equal(codeRunSession({ progressToken: 3, "claudecode/toolUseId": "call", requestId: "request" }, bearer), null);
  assert.equal(codeRunSession(undefined, bearer), null);
  assert.equal(codeRunSession({ "openai/session": "synthetic-12345678901" }, bearer), null);
  assert.equal(codeRunSession({ "openai/session": bearer.authorization }), null);
  const key = codeRunSession({ "openai/session": "room-A" });
  assert.equal(key, codeRunSession({ threadId: "room-A", sessionId: "room-B" }));
  assert.equal(key, codeRunSession({ sessionId: "room-A" }));
  assert.equal(codeRunSession({ windowId: "room-A", itemId: "room-B" }), null);
  assert.equal(key, codeRunSession({}, { "mcp-session-id": "room-A", "x-nhd-connection-id": "other" }));
  assert.equal(key, codeRunSession({}, { "x-nhd-connection-id": "room-A" }));
  assert.notEqual(key, codeRunSession({ "openai/session": "room-B" }));
});

test("unnamed hints count tools and expose only the first safe domain or filename", () => {
  const monitor = new CodeRunMonitor();
  const feed = monitor.begin();
  feed(start);
  feed({ type: "call", index: 0, name: "inspect", args: { token: "https://secret.invalid", nested: [
    { url: "https://user:pass@docs.example.org/folder/path?token=abc#no" }] } });
  feed({ type: "call", index: 1, name: "inspect", args: { path: "/hidden/name" } });
  feed({ type: "call", index: 2, name: "read", args: {} });
  const first = monitor.list()[0];
  assert.equal(first.session, null);
  assert.equal(first.hint, "inspect ×2 · read ×1 · docs.example.org");
  assert.equal(monitor.get(first.id).hint, first.hint);
  for (const [path, leaf] of [["C:\\hidden\\doc.pdf?query=x", "doc.pdf"], ["/private/password=hidden.txt", "[REDACTED]"]]) {
    const f = monitor.begin(); f(start);
    f({ type: "call", index: 0, name: "fs_read", args: { path } });
    assert.ok(monitor.list()[0].hint.endsWith(leaf));
    assert.doesNotMatch(monitor.list()[0].hint, /hidden|private|query/);
  }
  monitor.begin(undefined, { task: "Kiểm tra token=hidden", client: "api_key=hidden" })(start);
  assert.doesNotMatch(JSON.stringify(monitor.list()[0]), /hidden/);
});

test("timeout freezes running and waiting calls", async () => {
  const monitor = new CodeRunMonitor();
  await runCodeScript({ code: "return Promise.all(Array.from({length:5},()=>tools.wait()))", timeoutMs: 1000 },
    { ...deps, onEvent: monitor.begin(), callTool: () => new Promise(() => {}) });
  const run = monitor.get(monitor.list()[0].id);
  assert.equal(run.status, "timeout");
  assert.deepEqual(run.calls.map(c => c.status), [...Array(4).fill("unfinished"), "not_started"]);
});

test("denied calls end without starting and excess calls are visible", async () => {
  const monitor = new CodeRunMonitor();
  const result = await runCodeScript({ code: "try {await tools.read()} catch {} return tools.read()", maxCalls: 1 },
    { ...deps, checkTool: async () => "denied", onEvent: monitor.begin() });
  const run = monitor.get(monitor.list()[0].id);
  assert.equal(run.calls[0].startedAt, null);
  assert.equal(run.calls[0].status, "err");
  assert.equal(run.calls[0].error, "denied");
  assert.match(run.logs[0].text, /Vượt trần/);
  assert.deepEqual(result.logs, []);
});

test("observer failure cannot affect valid or invalid scripts", async () => {
  for (const code of ["", " ".repeat(20001) + "x", "return 42"]) {
    const events = [];
    const result = await runCodeScript({ code }, { ...deps, onEvent(e) { events.push(e.type); throw Error(); } });
    assert.deepEqual(events, ["start", "finish"]);
    assert.equal(result.ok, code === "return 42");
  }
});

test("retention protects active runs and isolates subscribers", () => {
  const monitor = new CodeRunMonitor();
  let count = 0;
  monitor.subscribe(() => { throw Error(); });
  const off = monitor.subscribe(() => count++);
  const feeds = Array.from({ length: 32 }, (_, i) => {
    const feed = monitor.begin(String(i)); feed(start); return feed;
  });
  assert.equal(monitor.list().length, 32);
  off();
  feeds.forEach(feed => feed(finish));
  assert.equal(count, 32);
  assert.equal(monitor.list().length, 30);
  assert.equal(monitor.list()[0].taskRunId, "31");
  assert.equal(monitor.list().at(-1).taskRunId, "2");
});

test("redaction precedes all preview cuts, including the script result limit", async () => {
  const monitor = new CodeRunMonitor();
  const key = "sk-" + "Z".repeat(28);
  const value = { nested: [{ mat_khau: "hiddenOne", credential: "hiddenTwo" }], text: " ".repeat(110) + key };
  const result = await runCodeScript({ code: 'console.log(" ".repeat(490) + "' + key + '"); return tools.read()', maxResultChars: 200 },
    { ...deps, callTool: async () => ({ structuredContent: value }), onEvent: monitor.begin() });
  assert.equal(result.truncated, true);
  const run = monitor.get(monitor.list()[0].id);
  assert.doesNotMatch(JSON.stringify(run), /ZZZ|hiddenOne|hiddenTwo/);
  const feed = monitor.begin();
  feed({ ...start, code: " ".repeat(19990) + key });
  const args = { nested: [{ api_key: "hiddenThree", otp: "hiddenFour" }], text: " ".repeat(510) + key };
  args.self = args;
  args.big = Array(1_000_000);
  feed({ type: "call", index: 0, name: "read", args });
  feed({ type: "call_end", index: 0, ok: false, ms: 5, error: "password=hiddenFive" });
  feed({ ...finish, value: " ".repeat(3990) + key });
  const last = monitor.get(monitor.list()[0].id);
  assert.doesNotMatch(JSON.stringify(last), /ZZZ|hiddenThree|hiddenFour|hiddenFive/);
  assert.ok(last.calls[0].argsPreview.length <= 600);
  assert.ok(last.resultPreview.length <= 4000);
});
