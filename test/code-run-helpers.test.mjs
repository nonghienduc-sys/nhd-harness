import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCodeScript } from "../dist/code-run.js";
import { compactToolHelp, describeTools, RETRYABLE_TOOLS, saveLongResult, valueShape } from "../dist/code-run-helpers.js";

const out = value => ({ structuredContent: value, content: [] });
const error = text => ({ isError: true, content: [{ type: "text", text }] });
function browser(overrides = {}) {
  const calls = [];
  const open = new Set();
  let next = 100;
  return { calls, open, deps: {
    checkTool: async () => null,
    callTool: async (name, args) => {
      calls.push({ name, args });
      const custom = await overrides[`${name}:${args.action ?? args.op ?? ""}`]?.(args, { calls, open });
      if (custom) return custom;
      if (name === "coc_coc_tab" && args.action === "open") { open.add(++next); return out({ tab_id: next, da_noi: true }); }
      if (name === "coc_coc_tab" && args.action === "close") { open.delete(args.tab_id); return out({ ok: true }); }
      if (name === "coc_coc_tab") return out({ tabs: [...open].map(tabId => ({ tabId })) });
      if (args.op === "snapshot") return out({ text: "Trang mẫu: lịch đăng" });
      if (args.op === "inspect") return out({ controls: [{ selectorId: "a", text: "Nút" }] });
      return out({});
    },
  } };
}
const run = (code, deps, options = {}) => runCodeScript({ code, timeoutMs: 20_000, ...options }, deps);

test("wait uses the parent clock, costs no call and still obeys the time limit", async () => {
  const { deps } = browser();
  const ok = await run("const a = Date.now(); await wait(300); return Date.now() - a", deps);
  assert.ok(ok.ok && ok.value >= 250, JSON.stringify(ok));
  assert.equal(ok.callCount, 0);
  const late = await run("await wait(50000)", deps, { timeoutMs: 1000 });
  assert.equal(late.ok, false);
  assert.match(late.error, /wait\(50000\) dài hơn thời gian còn lại/);
  assert.equal((await run("return [typeof setTimeout, typeof ask, typeof process, typeof require]", deps)).value.join(), "undefined,undefined,undefined,undefined");
});

test("helpers cannot be used to escape the sandbox", async () => {
  const { deps } = browser();
  const r = await run("return await Promise.all([wait, help, retry, withTab].map(f => f.constructor('return typeof process')()))", deps);
  assert.ok(r.value.every(v => v === "undefined"), JSON.stringify(r));
});

test("withTab opens a background tab, reads it and closes it", async () => {
  const { deps, calls, open } = browser();
  const r = await run("return await withTab('https://example.com/', async t => [await t.read(), (await t.controls('Nút')).length], {browser:'b-1', waitText:/lịch/})", deps);
  assert.deepEqual(r.value, ["Trang mẫu: lịch đăng", 1]);
  assert.deepEqual(calls[0].args, { action: "open", url: "https://example.com/", browser: "b-1", active: false, agent_window: true });
  assert.equal(open.size, 0);
  assert.equal(r.leftoverTabs, undefined);
  assert.ok(calls.every(c => c.args.browser === "b-1"));
});

test("withTab closes the tab and keeps the original error when the script throws", async () => {
  const { deps, open } = browser();
  const r = await run("await withTab('https://example.com/', async () => { throw new Error('lỗi gốc') }, {browser:'b-1'})", deps);
  assert.equal(r.ok, false);
  assert.match(r.error, /lỗi gốc/);
  assert.equal(open.size, 0);
});

test("a stopped script still gets its tab closed, also when the open returns late", async () => {
  const a = browser();
  const r = await run("await withTab('https://example.com/', async () => { await wait(50000) }, {browser:'b-1'})", a.deps, { timeoutMs: 1500 });
  assert.equal(r.ok, false);
  assert.equal(a.open.size, 0);
  const b = browser({ "coc_coc_tab:open": async () => { await new Promise(done => setTimeout(done, 1800)); } });
  await run("await withTab('https://example.com/', async () => 1, {browser:'b-1'})", b.deps, { timeoutMs: 1000 });
  await new Promise(done => setTimeout(done, 1500));
  assert.equal(b.calls.filter(c => c.args.action === "open").length, 1);
  assert.equal(b.open.size, 0);
});

test("a tab that refuses to close is reported, and a false close error is not", async () => {
  const stuck = browser({ "coc_coc_tab:close": async () => error("unsaved_changes: còn chữ") });
  const r = await run("return await withTab('https://example.com/', async () => 1, {browser:'b-1'})", stuck.deps);
  assert.equal(r.value, 1);
  assert.deepEqual(r.leftoverTabs, [101]);
  assert.match(r.logs.join(), /CHƯA ĐÓNG tab 101: unsaved_changes/);
  const gone = browser({ "coc_coc_tab:close": async (args, { open }) => { open.delete(args.tab_id); return error("bridge_missing: closed"); } });
  const ok = await run("return await withTab('https://example.com/', async () => 1, {browser:'b-1'})", gone.deps);
  assert.equal(ok.leftoverTabs, undefined);
  assert.deepEqual(ok.logs, []);
});

test("retry repeats only reads and only transient failures", async () => {
  let n = 0;
  const { deps, calls } = browser({ "coc_coc_inspect:page": async () => ++n < 3 ? error("bridge_missing: chưa nối") : out({ url: "u" }) });
  assert.equal((await run("return (await retry('coc_coc_inspect',{op:'page'},{delay:10})).url", deps)).value, "u");
  assert.equal(n, 3);
  const write = await run("await retry('coc_coc_click',{selector_id:'a'})", deps);
  assert.match(write.error, /chỉ dùng cho lệnh đọc/);
  assert.equal(calls.filter(c => c.name === "coc_coc_click").length, 0);
  const close = await run("await retry('coc_coc_tab',{action:'open'})", deps);
  assert.match(close.error, /chỉ dùng cho lệnh đọc/);
  let hard = 0;
  const b = browser({ "fs_read:": async () => { hard++; return error("Path is outside configured roots."); } });
  assert.equal((await run("await retry('fs_read',{path:'x'})", b.deps)).ok, false);
  assert.equal(hard, 1);
});

test("chromeId refuses to guess between browsers", async () => {
  process.env.NHD_CHROME_BROWSER_ID = "b-fixed";
  try { assert.equal((await run("return await chromeId()", browser().deps)).value, "b-fixed"); }
  finally { delete process.env.NHD_CHROME_BROWSER_ID; }
  const list = majors => ({ "coc_coc_browsers:": async () => out({ browsers: majors.map((v, i) => ({ browserId: `b${i}`, browser: "chrome", userAgent: `Chrome/${v}.0.0.0` })) }) });
  const r = await run("return await chromeId()", browser(list([1, 1])).deps);
  assert.match(r.error, /đúng một Google Chrome/);
  assert.match(r.error, /b0/);
});

test("help is compact and shows enums, ranges and traps; unknown names get suggestions", () => {
  const tools = [{ name: "coc_coc_tab", description: "Long. More.", inputSchema: { type: "object", required: ["action"], properties: {
    action: { type: "string", enum: ["list", "open"] }, tab_id: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } } } },
    { name: "fs_read", inputSchema: { properties: { max_chars: { type: "integer", minimum: 100, maximum: 100000 }, path: { type: "string" } }, required: ["path"] } }];
  const text = compactToolHelp(tools[0]);
  assert.match(text, /^coc_coc_tab\(action: list\|open, tab_id\?: int 0\.\.\) — /);
  assert.match(text, /never open again/);
  assert.match(describeTools(tools, ["fs_read"])[0], /max_chars\?: int 100\.\.100000, path: str/);
  assert.match(describeTools(tools, ["coc_tab"])[0], /Gần giống: coc_coc_tab/);
});

test("a wrong parameter error carries the usage line", async () => {
  const { deps } = browser({ "fs_read:": async () => error("MCP error -32602: Input validation error: Invalid arguments for tool fs_read") });
  const r = await run("await tools.fs_read({})", { ...deps, describe: async names => names.map(n => `${n}(path: str)`) });
  assert.match(r.error, /Cách dùng: fs_read\(path: str\)/);
  assert.equal((await run("return await help('fs_read','fs_list')", { ...deps, describe: async names => names })).value, "fs_read\nfs_list");
});

test("a long result goes to a file in full, with secrets masked", async t => {
  const dir = await mkdtemp(join(tmpdir(), "code-run-result-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const deps = { ...browser().deps, saveResult: async (value, sha) => { await new Promise(done => setTimeout(done, 200)); return saveLongResult(dir, value, sha); } };
  const r = await run("return Array.from({length: 3000}, (_, i) => ({ i, ten: 'Dòng ' + i }))", deps);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.truncated, true);
  assert.equal(r.resultShape, "array(3000) of {i,ten}");
  assert.equal(r.value.length, 15_000);
  const saved = JSON.parse(await readFile(r.resultFile, "utf8"));
  assert.equal(saved.length, 3000);
  assert.equal(saved[2999].ten, "Dòng 2999");
  const secret = "sk-" + "a1B2".repeat(12);
  const s = await run(`return ${JSON.stringify(secret)} + "\\n" + "x ".repeat(9000)`, deps);
  assert.match(s.resultFile, /out_\d{17}_[a-f0-9]{8}\.txt$/);
  assert.ok(!(await readFile(s.resultFile, "utf8")).includes(secret));
  const broken = await run("return 'x'.repeat(16000)", { ...deps, saveResult: async () => { throw new Error("disk"); } });
  assert.equal(broken.value.length, 15_000);
  assert.equal(broken.resultFile, undefined);
  assert.equal(valueShape({ a: [1], b: "xy" }), "{a: array(1), b: string(2)}");
});

test("every retryable tool is a read", () => {
  assert.ok(RETRYABLE_TOOLS.every(name => !/click|fill|edit|action|apply|execute|upload|tab$/.test(name)));
});

test("withTab waits for the open lock, but never reopens after another error", async () => {
  let n = 0;
  const busy = browser({ "coc_coc_tab:open": async () => ++n < 2 ? error("Resource is busy: browser:coccoc:tab:new is locked by task x in background mode (write).") : undefined });
  assert.equal((await run("return await withTab('https://example.com/', async () => 1, {browser:'b-1'})", busy.deps)).value, 1);
  assert.equal(n, 2);
  let m = 0;
  const lost = browser({ "coc_coc_tab:open": async () => { m++; return error("bridge_missing: mất nối"); } });
  assert.equal((await run("return await withTab('https://example.com/', async () => 1, {browser:'b-1'})", lost.deps)).ok, false);
  assert.equal(m, 1);
});

test("t.scroll sends background scrolls and stops after the area stays still twice", async () => {
  const left = [800, 300, 0, 0, 0];
  const { deps, calls } = browser({ "coc_coc_action:scroll": args => {
    const y = left.shift();
    return out({ ok: true, area: "page", moved: { x: 0, y }, atEnd: y < args.delta_y });
  } });
  const r = await run("return await useTab(7, 'b-1').scroll(800, {selectorId:'s', times:9, delay:1})", deps);
  assert.deepEqual(r.value, { moved: 1100, atEnd: true, area: "page" }, JSON.stringify(r));
  const sent = calls.filter(c => c.name === "coc_coc_action");
  assert.equal(sent.length, 4);
  assert.deepEqual(sent[0].args, { action: "scroll", tab_id: 7, browser: "b-1", delta_y: 800, selector_id: "s" });
});
