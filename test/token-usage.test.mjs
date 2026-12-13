import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, appendFileSync, writeFileSync, utimesSync } from "node:fs";
import * as zlib from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScanner, parseClaudeQuery, usageHandler } from "../dist/token-usage.js";
import { createHash } from "node:crypto";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "usage-"));
  const claude = join(root, "claude"), codex = join(root, "codex");
  return { claude, codex, scan: createScanner({ claude, codex }) };
}
const now = Date.now();
const line = obj => JSON.stringify(obj) + "\n";
const message = (id, n, time = now, model = "real") => line({
  timestamp: new Date(time), message: { id, model, content: "private-marker",
    usage: { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: n } }
});

test("Claude groups share totals and keep only safe labels across copies, subagents and appends", () => {
  const { claude, scan } = fixture();
  const sessionId = "private-parent", path = join(claude, sessionId + ".jsonl");
  const sub = join(claude, sessionId, "subagents", "nested");
  mkdirSync(sub, { recursive: true });
  const title = aiTitle => line({ type: "ai-title", sessionId, aiTitle });
  const block = (id, n, ago, content, owner = sessionId) => {
    const row = JSON.parse(message(id, n, now - ago));
    row.message.content = [content];
    return line({ ...row, type: "assistant", sessionId: owner });
  };
  const tool = (name, description) => ({ type: "tool_use", name,
    input: { description, command: "private-command", path: "private-path", text: "private-chat" } });
  writeFileSync(join(claude, "a.jsonl"), block("dup", 8, 10, { type: "text", text: "private-chat" }, "private-copy"));
  writeFileSync(path, title("old") + title("last") + block("dup", 2, 30, tool("Read", "Xem bảng")) +
    block("dup", 8, 20, tool("Bash", "password=private-secret")) +
    block("dup", 4, 15, { type: "thinking", thinking: "private-thinking" }) +
    block("dup", 3, 13, tool("Edit", "Xem C:\\private-folder\\private-file")));
  writeFileSync(join(sub, "agent.jsonl"), block("other", 4, 1, { type: "text", text: "private-chat" }, "private-child"));
  const q = parseClaudeQuery({ hours: "24" });
  const group = createHash("sha256").update(sessionId).digest("hex").slice(0,24);
  const result = scan(24, now);
  const list = scan.page(q);
  assert.deepEqual(list, { generatedAt: now, groups: [{ id: group, title: "last", folder: null, requests: 2,
    firstAt: now-30, lastAt: now-1, ...result.totals.claude }] });
  const page = scan.page({ ...q, group });
  assert.equal(page.total, 2);
  assert.equal(page.requests[0].subagent, true);
  assert.equal(page.requests[0].work, "Trả lời bằng chữ");
  assert.match(page.requests[1].work, /Read.*Xem bảng.*Bash/);
  assert.match(page.requests[1].work, /Edit/);
  assert.equal(page.requests[1].output, 8);
  appendFileSync(path, line({ type: "custom-title", sessionId, customTitle: "Tên mới password=private-secret" }) + title("ignored"));
  scan(24, now+1);
  assert.match(scan.page(q).groups[0].title, /^Tên mới/);
  assert.doesNotMatch(JSON.stringify([list, page, result, scan.page(q)]), /private-/);
});

test("Claude folders use safe main assistant basenames and never supply a title", () => {
  const { claude, scan } = fixture();
  const sub = join(claude, "main", "subagents");
  mkdirSync(sub, { recursive: true });
  function request(id, sessionId, cwd, isSidechain = false) {
    return line({ ...JSON.parse(message(id, 1)), type:"assistant", sessionId, cwd, isSidechain });
  }
  const path = join(claude, "main.jsonl");
  writeFileSync(path, line({type:"last-prompt", sessionId:"main", lastPrompt:"private-prompt"}) +
    request("side", "main", "/private/child", true) +
    request("one", "main", "C:\\private\\Dự án\\") +
    request("two", "second", "/private/work/") +
    request("three", "third", "/private/password=private-secret"));
  writeFileSync(join(sub, "child.jsonl"), request("four", "main", "/private/child"));
  scan(24, now);
  const {groups} = scan.page(parseClaudeQuery({}));
  assert.equal(groups[0].folder, "Dự án");
  assert.ok(groups.some(g => g.folder === "work"));
  assert.ok(groups.every(g => g.title === null));
  assert.doesNotMatch(JSON.stringify(groups), /private|child|C:/);
  appendFileSync(path, line({type:"ai-title", sessionId:"main", aiTitle:"Tên thật"}));
  scan(24, now);
  const updated = scan.page(parseClaudeQuery({})).groups[0];
  assert.equal(updated.folder, "Dự án");
  assert.equal(updated.title, "Tên thật");
});

test("Claude request pages validate parameters, sort, expire and reconcile both windows", () => {
  const { claude, scan } = fixture();
  mkdirSync(claude);
  writeFileSync(join(claude, "main.jsonl"), Array.from({length: 105}, (_,i) => message(String(i), i, now-i)).join(""));
  writeFileSync(join(claude, "small.jsonl"), message("old", 1, now-2*86400000));
  for (const hours of [24,168]) {
    const data = scan(hours, now);
    const {groups} = scan.page(parseClaudeQuery({hours:String(hours)}));
    assert.equal(groups.length, hours === 24 ? 1 : 2);
    for (const [key,value] of Object.entries(data.totals.claude))
      assert.equal(groups.reduce((n,g) => n + g[key], 0), value);
    const group = groups[0].id, args = {hours:String(hours), group};
    const page = scan.page(parseClaudeQuery(args));
    assert.equal(page.total, 105);
    assert.equal(page.requests.length, 100);
    assert.equal(page.requests[0].output, 0);
    assert.equal(scan.page(parseClaudeQuery({...args, sort:"tokens"})).requests[0].output, 104);
    assert.equal(scan.page(parseClaudeQuery({...args, offset:"100"})).requests.length, 5);
    assert.equal(scan.page(parseClaudeQuery({...args, group:"0".repeat(24)})), null);
    for (const bad of [{hours:"1"}, {group:"../"}, {sort:"x"}, {offset:"-1"}, {offset:"1.2"},
      {offset:"9007199254740992"}, {group:[group]}, {unknown:"x"}])
      assert.equal(parseClaudeQuery({...args, ...bad}), null);
  }
  assert.equal(parseClaudeQuery({offset:"1"}), null);
});

test("Claude dedup across blocks and subagents, partial append, corrupt lines, truncation and privacy", () => {
  const { claude, scan } = fixture();
  assert.deepEqual(scan(24).sources, { claude: "missing", codex: "missing" });
  const sub = join(claude, "project", "subagents");
  mkdirSync(sub, { recursive: true });
  const path = join(claude, "main.jsonl");
  writeFileSync(path, message("same", 4) + message("same", 6) + message("fake", 99, now, "<synthetic>") +
    '{"usage":bad}\n' + message("later", 3).slice(0, -2));
  writeFileSync(join(sub, "child.jsonl"), message("same", 5) + message("child", 2));
  const result = scan(24, now);
  assert.deepEqual(result.totals.claude, { input: 2, cacheWrite: 4, cacheRead: 6, output: 8 });
  assert.doesNotMatch(JSON.stringify(result), /private-marker|usage-|main.jsonl|child|same/);
  appendFileSync(path, "}\n" + message("new", 1));
  assert.equal(scan(24, now).totals.claude.output, 12);
  writeFileSync(path, message("short", 9));
  assert.equal(scan(24, now).totals.claude.output, 16);
});

test("oversize lines resynchronise at LF and a missing peer does not suppress valid data", () => {
  const { claude, scan } = fixture();
  mkdirSync(claude);
  writeFileSync(join(claude, "test.jsonl"), message("big", 10).replace("private-marker", "x".repeat(9 * 1024 * 1024)) + message("ok", 4));
  const data = scan(24, now);
  assert.deepEqual(data.sources, { claude: "ok", codex: "missing" });
  assert.equal(data.totals.claude.output, 4);
});

test("Codex fork copies, repeated and decreasing totals, null info and expired limit", () => {
  const { codex, scan } = fixture();
  mkdirSync(codex);
  const usage = n => ({ input_tokens: n, cached_input_tokens: n/2, output_tokens: n,
    total_tokens: n*2, reasoning_output_tokens: n/2, cache_write_input_tokens: 1 });
  const event = (ago, n) => line({ timestamp: new Date(now - ago), type: "event_msg",
    payload: { type: "token_count", info: n ? { total_token_usage: usage(n), last_token_usage: usage(2) } : null,
      rate_limits: { primary: { window_minutes: 10080, used_percent: 50 - ago, resets_at: Math.floor(now/1000)-1 } } } });
  const prefix = event(5, 10) + event(4, 10) + event(3, 16);
  writeFileSync(join(codex, "one.jsonl"), prefix + event(2, 4) + event(0, null));
  writeFileSync(join(codex, "fork.jsonl"), prefix + event(1, 20));
  const data = scan(24, now);
  assert.deepEqual(data.totals.codex, { input: 7, cached: 7, output: 14 });
  assert.equal(data.codexLimit.recordedAt, now);
  assert.equal(data.codexLimit.reset, true);
  assert.equal(data.buckets.at(-1).codexPercent, 50);
  assert.equal(data.buckets[0].codexPercent, null);
});

const archiveTest = typeof zlib.zstdCompressSync === "function" && typeof zlib.zstdDecompressSync === "function"
  ? test : test.skip;
test("Codex sessions deduplicate copied history, isolate tool metadata and refresh turns and titles", async t => {
  const { codex, scan } = fixture();
  const tasks = join(codex, "..", "tasks"), dir = join(tasks, "demo");
  const before = process.env.NHD_CODEX_TASKS_DIR;
  process.env.NHD_CODEX_TASKS_DIR = tasks;
  t.after(() => {
    if (before === undefined) delete process.env.NHD_CODEX_TASKS_DIR;
    else process.env.NHD_CODEX_TASKS_DIR = before;
  });
  mkdirSync(codex);
  mkdirSync(dir, {recursive:true});
  const status = join(dir, "trang_thai.json");
  const secret = "CANARY_PRIVATE";
  const thread = secret + "-thread";
  const event = (type, payload, ms = 0) => line({timestamp:new Date(now-ms).toISOString(), type, payload});
  const meta = id => event("session_meta", {id, cwd:secret, account_id:secret}, 1000);
  const turn = (type, ms) => event("event_msg", {type}, ms);
  const usage = (thread_id, n) => event("token_usage_record", {thread_id, response_id:secret+n,
    turn_id:secret, model:"gpt-test", usage:{input_tokens:10, cached_input_tokens:6, output_tokens:n,
      reasoning_output_tokens:1, cache_write_input_tokens:8, total_tokens:10+n}}, n);
  const item = (type, tool) => event("event_msg", {type:"item_completed", thread_id:thread, item:{
    type, tool, server:secret, arguments:secret, command:secret, path:secret, message:secret,
    query:secret, kind:secret, result:secret, aggregated_output:secret.repeat(25000)}});
  const file = join(codex, "main.jsonl");
  const prefix = meta(thread) + turn("task_started", 500) + usage(thread, 5);
  writeFileSync(file, prefix + usage("other", 1) + item("CommandExecution") + item("UserMessage") +
    item("AgentMessage") + item("McpToolCall", "code_run"));
  writeFileSync(join(codex, "fork.jsonl"), prefix + meta("fork") + turn("task_started", 600));
  writeFileSync(status, "{");
  const page = (args = {}) => scan.page(parseClaudeQuery(args), "codex");
  const snapshot = scan(24, now);
  assert.deepEqual(snapshot.totals.codex, { input:0, cached:0, output:0 });
  const list = page();
  assert.equal(list.generatedAt, snapshot.generatedAt);
  assert.equal(list.groups.length, 3);
  const [main, fork, other] = list.groups;
  const group = createHash("sha256").update(thread).digest("hex").slice(0,24);
  assert.deepEqual(main, {id:group, title:null, requests:1, running:true, firstAt:now-500,
    lastAt:now-5, input:4, cached:6, output:5});
  assert.equal(fork.requests, 0);
  assert.equal(page({group:fork.id}).total, 0);
  assert.equal(other.running, false);
  assert.equal(page({group:other.id}).requests[0].work, "Trả lời bằng chữ");
  assert.deepEqual(page({group}).requests, [{at:now-5, model:"gpt-test", input:4, cached:6,
    output:5, work:"CommandExecution · code_run"}]);
  assert.ok(!JSON.stringify([snapshot,list,page({group})]).includes(secret));
  const title = tieu_de => writeFileSync(status, JSON.stringify({thread_id:thread,tieu_de,cwd:secret}));
  title("Tên đầu");
  const tail = item("FileChange");
  appendFileSync(file, tail.slice(0, -1));
  scan(24, now);
  assert.equal(page().groups[0].title, "Tên đầu");
  assert.equal(page({group}).requests[0].work, "CommandExecution · code_run");
  appendFileSync(file, "\n" + meta(thread) + turn("task_complete", 0));
  title("Tên đã đổi");
  scan(24, now);
  assert.equal(page({group}).requests[0].work, "CommandExecution · code_run · FileChange");
  const finished = page().groups.find(g => g.id === group);
  assert.equal(finished.running, false);
  assert.equal(finished.firstAt, now-500);
  assert.equal(finished.title, "Tên đã đổi");
  appendFileSync(file, turn("task_started", 0) + Array.from({length:104}, (_,i) => usage(thread,i+10)).join(""));
  utimesSync(file, new Date(now-601000), new Date(now-601000));
  writeFileSync(status, " ".repeat(1024*1024) + JSON.stringify({thread_id:thread,tieu_de:"large"}));
  scan(24, now);
  assert.equal(page().groups.find(g => g.id === group).running, false);
  assert.equal(page().groups.find(g => g.id === group).title, null);
  assert.equal(page({group}).requests.length, 100);
  assert.equal(page({group, offset:"100"}).requests.length, 5);
  assert.equal(page({group, sort:"tokens"}).requests[0].output, 113);
  appendFileSync(file, turn("turn_aborted", 0));
  scan(24, now);
  assert.equal(page().groups.find(g => g.id === group).running, false);
  const handle = usageHandler("codex", scan.page);
  for (const [query, expected] of [[{hours:"1"},400],[{group:"bad"},400],[{offset:"0"},400],
    [{group,sort:"bad"},400],[{group,offset:"-1"},400],[{group:"0".repeat(24)},404],[{group},200]]) {
    let code = 200, cache;
    await handle({query}, { set(k,v) { if (k === "Cache-Control") cache = v; },
      status(s) { code = s; return this; }, json(data) { assert.ok(!JSON.stringify(data).includes(secret)); } });
    assert.equal(code, expected);
    assert.equal(cache, "no-store");
  }
});

function codexEvent(time, n) {
  const usage = { input_tokens: n, cached_input_tokens: 1, output_tokens: n, total_tokens: 2*n };
  return line({ timestamp: new Date(time), type: "event_msg", payload: {
    type: "token_count", info: { total_token_usage: usage, last_token_usage: usage },
    rate_limits: { primary: { window_minutes: 10080, used_percent: 12, resets_at: Math.floor(now/1000)+3600 } }
  } });
}

archiveTest("Codex archives match plain logs, respect event time and reuse decoded counts across windows", () => {
  const plain = fixture(), packed = fixture();
  mkdirSync(plain.codex);
  mkdirSync(packed.codex);
  const day = 86400000;
  const content = codexEvent(now-10*day, 10) + codexEvent(now-3*day, 15) + codexEvent(now, 18);
  writeFileSync(join(plain.codex, "X.jsonl"), content);
  const path = join(packed.codex, "X.jsonl.zst");
  writeFileSync(path, zlib.zstdCompressSync(content));
  let calls = 0;
  const scan = createScanner(packed, (input, options) => {
    calls++;
    assert.ok(options.maxOutputLength > 0 && options.maxOutputLength <= 128*1024*1024);
    return zlib.zstdDecompressSync(input, options);
  });
  for (const hours of [168, 24, 168]) {
    const result = scan(hours, now);
    assert.deepEqual(result, plain.scan(hours, now));
    assert.equal(result.totals.codex.output, hours === 168 ? 8 : 3);
  }
  assert.equal(calls, 1);
  writeFileSync(path, zlib.zstdCompressSync(codexEvent(now, 4)));
  assert.equal(scan(168, now).totals.codex.output, 4);
  assert.equal(calls, 2);
  utimesSync(path, new Date(now), new Date(now-10*day));
  assert.equal(scan(168, now).totals.codex.output, 0);
  assert.equal(calls, 2);
});

archiveTest("matching .jsonl and .jsonl.zst count once, including overlapping fork history", () => {
  const { codex, scan } = fixture();
  mkdirSync(codex);
  const content = codexEvent(now-2, 4) + codexEvent(now-1, 9);
  writeFileSync(join(codex, "X.jsonl"), content);
  writeFileSync(join(codex, "X.jsonl.zst"), zlib.zstdCompressSync(content));
  assert.equal(scan(168, now).totals.codex.output, 9);
  writeFileSync(join(codex, "fork.jsonl.zst"), zlib.zstdCompressSync(content + codexEvent(now, 12)));
  assert.equal(scan(168, now).totals.codex.output, 12);
});

archiveTest("corrupt Codex archive leaves both healthy archives and live logs intact", () => {
  const { codex, scan } = fixture();
  mkdirSync(codex);
  writeFileSync(join(codex, "bad.jsonl.zst"), "invalid frame");
  writeFileSync(join(codex, "good.jsonl.zst"), zlib.zstdCompressSync(codexEvent(now-1, 4)));
  writeFileSync(join(codex, "live.jsonl"), codexEvent(now, 5));
  const result = scan(168, now);
  assert.equal(result.sources.codex, "ok");
  assert.equal(result.totals.codex.output, 9);
});

test("an output limit error is isolated and not retried on unchanged archives", () => {
  const roots = fixture();
  mkdirSync(roots.codex);
  writeFileSync(join(roots.codex, "large.jsonl.zst"), "frame");
  writeFileSync(join(roots.codex, "live.jsonl"), codexEvent(now, 5));
  let calls = 0;
  const scan = createScanner(roots, () => { calls++; throw new RangeError("output too large"); });
  for (const hours of [24, 168]) assert.equal(scan(hours, now).totals.codex.output, 5);
  assert.equal(calls, 1);
});

test("runtime without Zstandard skips archives and keeps ordinary Codex usage", () => {
  const roots = fixture();
  mkdirSync(roots.codex);
  const content = codexEvent(now-1, 4);
  writeFileSync(join(roots.codex, "old.jsonl.zst"), zlib.zstdCompressSync?.(content) ?? content);
  writeFileSync(join(roots.codex, "live.jsonl"), codexEvent(now, 5));
  const result = createScanner(roots, null)(168, now);
  assert.equal(result.sources.codex, "ok");
  assert.equal(result.totals.codex.output, 5);
});

test("24 hourly and seven local calendar buckets include the first boundary only", () => {
  const { claude, scan } = fixture();
  mkdirSync(claude);
  for (const hours of [24, 168]) {
    const date = new Date(now);
    date.setMinutes(0,0,0);
    if (hours === 24) date.setTime(date.getTime() - 23 * 3600000);
    else { date.setHours(0); date.setDate(date.getDate() - 6); }
    writeFileSync(join(claude, hours + ".jsonl"), message("outside", 99, +date-1) + message("first", 1, +date));
    const { buckets } = scan(hours, now);
    assert.equal(buckets.length, hours === 24 ? 24 : 7);
    assert.equal(buckets[0].start, +date);
    assert.equal(buckets[0].claude.output, 1);
    assert.equal(buckets[1].claude.output, 0);
  }
});

test("stages come from titles and opening messages without exposing their text", () => {
  const { claude, codex } = fixture();
  mkdirSync(claude, { recursive: true });
  const rules = [{ name: "Film", pattern: "video|reel" }, { name: "Reply", pattern: "customer" }, { name: "Bad", pattern: "(" }];
  const put = (sessionId, first, id, extra = "") => {
    const row = JSON.parse(message(id, 10));
    row.sessionId = sessionId;
    writeFileSync(join(claude, sessionId + ".jsonl"), line({ type: "user", sessionId, message: { content: first } }) +
      line({ type: "user", sessionId, message: { content: "video video video video" } }) + line(row) + extra);
  };
  put("a", [{ type: "text", text: "<system-reminder>customer customer</system-reminder>private-marker reel video customer" }], "1");
  put("b", "customer customer video", "2");
  put("c", "hello", "3");
  put("d", "customer customer", "4", line({ type: "ai-title", sessionId: "d", aiTitle: "Fix video" }));
  const data = createScanner({ claude, codex }, undefined, rules)(24, now);
  assert.deepEqual(data.stages.map(s => [s.name, s.sessions, s.requests]), [["Film",2,2],["Reply",1,1],["Chưa rõ",1,1]]);
  assert.deepEqual([data.stages[0].fresh, data.stages[0].cached], [26, 6]);
  assert.equal(data.top.requests, 1);
  assert.ok(!JSON.stringify(data).includes("private-marker"));
  assert.equal(createScanner({ claude, codex })(24, now).stages, null);
});
