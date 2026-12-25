// Mỗi test là một nguyên nhân thật đã làm code_run hỏng hay chậm từ 13/12 đến 24/12/2026.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { BackgroundTurboService } from "../dist/background-turbo.js";
import { runCodeScript } from "../dist/code-run.js";
import { Store } from "../dist/db.js";
import { FileService } from "../dist/files.js";
import { TerminalService } from "../dist/terminal.js";
import { ToolGovernorService } from "../dist/tool-governor.js";
import { WorkspaceContextService } from "../dist/workspace-memory.js";
import { createWorkstationMcp } from "./helpers/mcp-legacy.mjs";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = value => ({ structuredContent: value, content: [] });

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "loi-code-mode-"));
  const root = join(dir, "work"), backupDir = join(dir, "backups"), scripts = join(dir, "scripts");
  for (const d of [root, backupDir, scripts]) mkdirSync(d);
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [root], intakeRoots: [], dataDir: dir, backupDir, writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST", accessMode: { mode: "open", credentialGuard: true }, codeOnly: { enabled: true }, codeScriptsDir: scripts };
  const store = new Store(join(dir, "test.sqlite"));
  t.after(() => store.db.close());
  return { dir, root, config, store, files: new FileService(config, store) };
}

async function server(t) {
  const base = setup(t), d = {};
  const mcp = createWorkstationMcp(base.config, base.store, base.files, new TerminalService(base.config, base.store, base.files), d, d, d, d, d, d, d, d, d, d);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "code-run-test", version: "1.0.0" });
  await mcp.connect(b); await client.connect(a);
  t.after(async () => { await client.close(); await mcp.close(); });
  const run = async code => {
    const r = await client.callTool({ name: "code_run", arguments: { code, task: "Thử", timeout_ms: 30_000 } });
    return r.structuredContent ?? { ok: false, error: JSON.stringify(r.content) };
  };
  return { ...base, run };
}

/** Chạy script với một công cụ giả có lược đồ thật; trả tham số mà công cụ nhận được. */
async function received(name, shape, args) {
  let got;
  const r = await runCodeScript({ code: `return await callTool(${JSON.stringify(name)}, ${JSON.stringify(args)})`, timeoutMs: 10_000 }, {
    checkTool: async () => null, toolSchema: () => z.object(shape),
    callTool: async (_n, a) => { got = z.object(shape).parse(a); return out({}); },
  });
  return { got, logs: r.logs, ok: r.ok, error: r.error };
}

// 1. Tham số sai tên: 82 trên 411 lượt hỏng, và 11% script có khóa bị bỏ mà không ai biết.
test("fs_append({content}) ghi được qua máy chủ thật (44 lượt hỏng)", async t => {
  const { root, run } = await server(t);
  const path = join(root, "nhat-ky.txt");
  const r = await run(`await tools.fs_append({ path: ${JSON.stringify(path)}, content: "dòng một\\n" }); return (await tools.fs_read({ path: ${JSON.stringify(path)}, start_line: "1", encoding: "utf8" })).text`);
  assert.equal(r.ok, true, r.error);
  assert.match(r.value, /dòng một/);
  assert.equal(readFileSync(path, "utf8"), "dòng một\n");
  assert.deepEqual(r.logs, [], "đổi tên đúng ý thì không tốn chữ nào của AI");
});

test("tên đồng nghĩa và kiểu viết khác được đổi về tên của công cụ", async () => {
  const word = { op: z.enum(["export_pdf", "run_steps"]), input: z.string(), output: z.string().optional(), timeout_s: z.number().int().min(5).max(600).optional() };
  assert.deepEqual((await received("coc_coc_fill", { selector_id: z.string(), text: z.string() }, { selectorId: "s1", value: "chữ", tab_id: 7 })).got, { selector_id: "s1", text: "chữ" });
  assert.deepEqual((await received("office_word_job", word, { action: "export_pdf", path: "a.docx", out: "a.pdf", timeout_ms: 90_000 })).got, { op: "export_pdf", input: "a.docx", output: "a.pdf", timeout_s: 90 });
  const inspect = { op: z.enum(["inspect", "snapshot"]).optional(), tab_id: z.number().int().optional(), limit: z.number().int().min(1).max(500).optional() };
  assert.deepEqual((await received("coc_coc_inspect", inspect, { op: "controls", tabId: 812, max_controls: 900 })), { got: { op: "inspect", tab_id: 812, limit: 500 }, logs: ["coc_coc_inspect: limit=900 ngoài khoảng 1..500, đã dùng 500."], ok: true, error: undefined });
  assert.deepEqual((await received("fs_apply_move", { path: z.string(), destination: z.string() }, { from: "a", to: "b" })).got, { path: "a", destination: "b" });
  assert.deepEqual((await received("pdf_pages_view", { path: z.string(), pages: z.union([z.array(z.number().int()), z.literal("all")]) }, { path: "a.pdf", pages: "1,5-7" })).got.pages, [1, 5, 6, 7]);
  assert.equal((await received("pdf_pages_view", { path: z.string(), pages: z.union([z.array(z.number().int()), z.literal("all")]) }, { path: "a.pdf", pages: "all" })).got.pages, "all");
  // Gặp thật 25/12/2026: mở tab bằng action "new".
  assert.deepEqual((await received("coc_coc_tab", { action: z.enum(["list", "open", "navigate", "close"]), url: z.string().optional() }, { action: "new", url: "https://a.vn" })).got, { action: "open", url: "https://a.vn" });
});

test("tên đúng đã có thì không đụng tới; khóa lạ được báo một lần", async () => {
  const shape = { path: z.string(), text: z.string() };
  const both = await received("fs_append", shape, { path: "a", text: "đúng", content: "thừa" });
  assert.equal(both.got.text, "đúng");
  assert.match(both.logs[0], /fs_append không có tham số content, đã bỏ qua: có path, text/);
  let n = 0;
  const r = await runCodeScript({ code: `for (let i = 0; i < 4; i++) await tools.coc_coc_click({ selector_id: "s", x_ratio: 0.2 }); return 1`, timeoutMs: 10_000 }, { checkTool: async () => null, toolSchema: () => z.object({ selector_id: z.string() }), callTool: async () => { n++; return out({}); } });
  assert.equal(n, 4);
  assert.equal(r.logs.length, 1);
  assert.match(r.logs[0], /đã bấm giữa phần tử/);
});

test("timeout_ms của lệnh máy: nới dài thì theo, ngắn hơn mặc định thì giữ mặc định", async () => {
  const shape = { command: z.string(), timeout_seconds: z.number().int().min(1).max(1800).optional() };
  assert.equal((await received("terminal_execute", shape, { command: "x", timeout_ms: 300_000 })).got.timeout_seconds, 300);
  assert.equal((await received("terminal_execute", shape, { command: "x", timeout_s: 400 })).got.timeout_seconds, 400);
  // 36 trên 640 script chạy tốt có lệnh lâu hơn timeout_ms đã ghi.
  assert.deepEqual((await received("terminal_execute", shape, { command: "x", timeout_ms: 20_000 })), { got: { command: "x" }, logs: [], ok: true, error: undefined });
  assert.equal((await received("terminal_execute", shape, { command: "x", timeout_seconds: 20 })).got.timeout_seconds, 20);
});

test("cổng thanh toán xét tham số sau khi sửa, và không có đường lách qua __proto__", async () => {
  let calls = 0;
  const deps = { checkTool: async () => null, toolSchema: () => z.object({ command: z.string() }), callTool: async () => { calls++; return out({}); } };
  const r = await runCodeScript({ code: `return await tools.terminal_execute({ Command: "pay now" })`, timeoutMs: 10_000 }, deps);
  assert.match(r.error ?? "", /PAYMENT_BLOCKED/);
  assert.equal(calls, 0);
  const sneaky = await runCodeScript({ code: `return await callTool("terminal_execute", JSON.parse('{"__proto__":{"command":"pay now"},"cwd":"D:/"}'))`, timeoutMs: 10_000 }, {
    ...deps, toolSchema: () => z.object({ command: z.string().optional(), cwd: z.string() }), callTool: async (_n, args) => out({ command: args.command ?? "không có" }) });
  assert.equal(sneaky.value?.command ?? sneaky.error, "không có");
});

// 2. Hàm quen tay không có trong hộp cát: 18 lượt hỏng.
const plain = { checkTool: async () => null, toolNames: async () => ["fs_list"], callTool: async (name, args) => out({ name, args }) };
const script = (code, deps = plain, options = {}) => runCodeScript({ code, timeoutMs: 20_000, ...options }, deps);

test("setTimeout, clearTimeout, log và gọi thẳng tên công cụ", async () => {
  const r = await script(`
    const t0 = Date.now(); await new Promise(r => setTimeout(r, 300)); const slept = Date.now() - t0;
    let fired = false; const id = setTimeout(() => { fired = true; }, 50); clearTimeout(id); await wait(150);
    log("xin chào");
    const slow = await Promise.race([wait(5000).then(() => "xong"), new Promise((_, rej) => setTimeout(() => rej(new Error("hết kiên nhẫn")), 100))]).catch(e => e.message);
    return { slept, fired, slow, r: (await fs_list({ path: "D:/" })).name, keys: Object.keys(globalThis).includes("fs_list") }`);
  assert.equal(r.ok, true, r.error);
  assert.ok(r.value.slept >= 250);
  assert.deepEqual({ ...r.value, slept: 0 }, { slept: 0, fired: false, slow: "hết kiên nhẫn", r: "fs_list", keys: false });
  assert.deepEqual(r.logs, ["xin chào"]);
});

test("setTimeout dài hơn giờ còn lại thì chạy tiếp ở sát hạn, không treo tới lúc bị cắt", async () => {
  const r = await script(`await new Promise(r => setTimeout(r, 50000)); return "kịp trả kết quả"`, plain, { timeoutMs: 4_000 });
  assert.equal(r.value, "kịp trả kết quả", r.error);
  assert.ok(r.elapsedMs >= 2_000 && r.elapsedMs < 4_000, String(r.elapsedMs));
});

test("Buffer, btoa, atob, TextEncoder cho kết quả như Node", async () => {
  const samples = ["", "a", "Xưởng gỗ Bình An", "🙂 đủ kiểu", "\u0000\u00ff\u20ac", "đ".repeat(9_000)];
  const kinds = ["utf8", "base64", "base64url", "hex", "latin1", "utf16le"];
  const inside = `const S = ${JSON.stringify(samples.slice(0, 5))}.concat("đ".repeat(9000));
    const cut = s => s.length > 300 ? [s.length, s.slice(0, 40), s.slice(-40)] : s;
    return S.map(s => ${JSON.stringify(kinds)}.map(e => cut(Buffer.from(s).toString(e))).concat(cut(Buffer.from(Buffer.from(s).toString("base64"), "base64").toString()),
      Buffer.byteLength(s), cut(new TextDecoder().decode(new TextEncoder().encode(s))), cut(Buffer.concat([Buffer.from(s), Buffer.from("é")]).toString("hex"))))`;
  const r = await script(inside);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value, new Function(inside)());
  const b = await script(`return [btoa("abc"), atob("YWJj"), Buffer.from([255, 254, 65]).toString(), Buffer.from("ff41", "hex").length, (() => { try { btoa("đ"); } catch (e) { return e.message; } })()]`);
  assert.deepEqual(b.value.slice(0, 4), ["YWJj", "abc", "\ufffd\ufffdA", 2]);
  assert.match(b.value[4], /Buffer\.from/);
});

test("hàm bù không mở đường ra khỏi hộp cát", async () => {
  const r = await script(`return [setTimeout, clearTimeout, log, btoa, atob, fs_list, Buffer, Buffer.from, TextEncoder].map(f => f.constructor("return typeof process + typeof require")())`);
  assert.deepEqual([...new Set(r.value)], ["undefinedundefined"]);
});

test("kết quả đọc được dưới tên AI hay đoán, mà JSON và Object.keys không đổi", async () => {
  const real = { fs_read: { text: "chữ" }, fs_list: { entries: [{ name: "a" }] }, terminal_execute: { stdout: "ra", code: 3 }, coc_coc_tab: { items: [], tabs: [], text: "t", content: "của tool" } };
  const deps = { checkTool: async () => null, callTool: async name => out(real[name]) };
  const r = await runCodeScript({ code: `const [doc, ds, lenh, tab] = [await tools.fs_read({path:"a"}), await tools.fs_list({path:"a"}), await tools.terminal_execute({command:"a"}), await tools.coc_coc_tab({action:"list"})];
    return { doan: [doc.content, lenh.exitCode, lenh.exit_code, tab.content, (ds.items || ds).entries.length], that: JSON.stringify(doc) + Object.keys(ds) + JSON.stringify({ ...lenh }) }` }, deps);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value, { doan: ["chữ", 3, 3, "của tool", 1], that: '{"text":"chữ"}entries{"stdout":"ra","code":3}' });
});

test("kết quả đọc được cả actionId lẫn action_id (7 trên 7 lượt chỉ đọc action_id đều hỏng)", async () => {
  const deps = { checkTool: async () => null, callTool: async name => out(name === "office_preview_export_pdf" ? { actionId: "a1", confirmationToken: "t" } : { tab_id: 5, tabs: [{ tabId: 6, title: "x" }], tab: { tabId: 7 } }) };
  const r = await script(`const p = await tools.office_preview_export_pdf({}); const t = await tools.coc_coc_tab({ action: "open" });
    return { ids: [p.action_id, p.confirmation_token, t.tabId, t.tabs[0].tab_id, t.tab.tab_id], keys: [Object.keys(p), JSON.stringify(t), Object.keys({ ...t.tabs[0] })], value: p.value ?? "không có" }`, deps);
  assert.deepEqual(r.value.ids, ["a1", "t", 5, 6, 7]);
  assert.deepEqual(r.value.keys, [["actionId", "confirmationToken"], '{"tab_id":5,"tabs":[{"tabId":6,"title":"x"}],"tab":{"tabId":7}}', ["tabId", "title"]]);
  assert.equal(r.value.value, "không có", "r.value || r đang được nhiều script dùng, nên không bịa ra value");
});

// 3. Lệnh máy thứ tư: code_run cho 4 lệnh song song, dịch vụ chỉ nhận 3.
function fakeRuns({ config, store, files }, options = {}) {
  const children = [];
  const terminal = new TerminalService(config, store, files, { drainGraceMs: 0, isProcessAlive: () => true, spawnProcess: () => {
    const child = Object.assign(new EventEmitter(), { pid: 7000 + children.length, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    child.end = () => child.emit("exit", 0, null);
    children.push(child);
    return child;
  }, ...options });
  const start = n => { const p = terminal.preview(`Write-Output 'lenh ${n}'`, config.roots[0], 30); return terminal.execute(p.actionId, p.commandHash, p.confirmationToken); };
  return { terminal, children, start };
}

test("lệnh thứ tư xếp hàng rồi chạy, đúng thứ tự tới trước", async t => {
  const { children, start, terminal } = fakeRuns(setup(t));
  const runs = [1, 2, 3, 4, 5].map(start);
  await sleep(200);
  assert.equal(children.length, 3);
  assert.equal(terminal.listRunning().length, 3);
  children[1].end();
  await sleep(150);
  assert.equal(children.length, 4, "một chỗ trống thì đúng một lệnh vào");
  children[0].end(); children[2].end();
  await sleep(150);
  assert.equal(children.length, 5);
  children[3].end(); children[4].end();
  assert.deepEqual((await Promise.all(runs)).map(r => r.code), [0, 0, 0, 0, 0]);
  assert.equal(terminal.listRunning().length, 0);
});

test("chờ quá lâu thì báo rõ lệnh chưa chạy, và không giữ chỗ", async t => {
  const { children, start } = fakeRuns(setup(t), { maxConcurrentRuns: 1, queueWaitMs: 200 });
  const first = start(1);
  await assert.rejects(start(2), /At most 1 terminal processes may run concurrently.*chưa chạy/);
  assert.equal(children.length, 1);
  children[0].end(); await first;
  const third = start(3); await sleep(100); assert.equal(children.length, 2); children[1].end();
  assert.equal((await third).code, 0);
});

test("ảnh chụp Word lấy sau khi hết xếp hàng: Word ẩn của việc khác không bị coi là của lệnh này", async t => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
  const open = [], killed = [];
  const provider = { list: async () => open.map(p => ({ ...p })), kill: async pid => { killed.push(pid); }, sleep: async () => {} };
  const { children, start } = fakeRuns(setup(t), { maxConcurrentRuns: 1, wordProcessProvider: provider });
  const first = start(1); await sleep(50);
  const second = start(2); await sleep(80);
  open.push({ pid: 900, parentPid: 1, startedAt: Date.now(), mainWindowTitle: "" });
  await sleep(30);
  // Lệnh 1 đang chạy lúc Word 900 mở, nên theo luật cũ nó vẫn là của lệnh 1.
  children[0].end(); await first;
  await sleep(150); children[1].end(); await second;
  assert.deepEqual(killed, [900], "chỉ một lần, từ lệnh 1");
});

// 4. Dò Word quanh mỗi lệnh máy: hai lần tasklist, khoảng 1,1 giây mỗi lệnh.
test("dò tiến trình Word qua PowerShell đang chạy sẵn, hỏng thì mới dùng tasklist", async t => {
  const { createWordProcessProvider } = await import("../dist/word-cleanup.js");
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
  assert.deepEqual((await createWordProcessProvider(async () => [11896, 12]).list()).map(p => p.pid), [11896, 12]);
  const { store, files } = setup(t);
  const turbo = new BackgroundTurboService(store, files);
  const asked = [];
  const worker = (waiting, online, answer) => ({ waiting, online, start: async () => { asked.push("start"); }, request: async (p, ms) => { asked.push([Buffer.from(p.commandBase64, "base64").toString(), ms]); return answer; } });
  Object.assign(turbo, { psWorkers: [worker(3, true, {}), worker(0, true, { ok: true, code: 0, stdout: "11896\r\n240\r\n" })] });
  assert.deepEqual(await turbo.wordPids(), [11896, 240]);
  assert.match(asked[0][0], /GetProcessesByName\('WINWORD'\)/);
  Object.assign(turbo, { psWorkers: [worker(0, true, { code: 0, stdout: "" })] });
  assert.deepEqual(await turbo.wordPids(), []);
  Object.assign(turbo, { psWorkers: [worker(0, false, {})] });
  await assert.rejects(turbo.wordPids(), /No PowerShell worker/);
  assert.equal(asked.at(-1), "start", "khởi động sẵn cho lần sau");
});

// 5. Harness đứng: mỗi lượt gọi công cụ và mỗi 15 giây đọc lại 4,5 đến 18 MB chỉ để đếm.
test("governor hỏi đúng một khóa dự án, không đếm cả kho nhớ ở mỗi lượt gọi", async t => {
  const { dir, root } = setup(t);
  let counted = 0, asked = 0;
  const governor = new ToolGovernorService({ dataDir: dir, inventoryProvider: () => [], workspaceMemory: {
    stats: () => { counted++; return { activeProjectRoot: root }; }, activeProjectRoot: () => { asked++; return root; },
    listFacts: () => [], projects: { status: () => ({ root }), listDecisions: () => [] }, taskRuns: { list: () => [] },
  } });
  t.after(() => governor.close());
  for (const name of ["fs_read", "terminal_execute", "coc_coc_tab"]) await governor.intercept(name, {}, { readOnlyHint: true }, async () => ({ ok: true }));
  assert.equal(counted, 0);
  assert.equal(asked, 3);
});

test("số tệp trong chỉ mục luôn đúng mà chỉ đếm một lần", t => {
  const { store } = setup(t);
  const prepare = store.db.prepare.bind(store.db);
  let scans = 0;
  store.db.prepare = sql => { if (/COUNT\(\*\).*indexed_files|MAX\(indexed_at\)/.test(sql)) scans++; return prepare(sql); };
  const real = () => prepare("SELECT COUNT(*) AS files, MAX(indexed_at) AS last FROM indexed_files").get();
  const same = () => { const s = store.stats(), r = real(); assert.deepEqual([s.indexedFiles, s.lastIndexedAt], [r.files, r.last]); };
  same();
  store.indexReplace("a.txt", "text", "một", 3, 1); same();
  store.indexReplace("b.txt", "text", "hai", 3, 1); same();
  store.indexReplace("a.txt", "text", "ba", 2, 2); same();
  assert.equal(store.indexDelete("khong-co.txt"), false); same();
  assert.equal(store.indexDelete("a.txt"), true);
  assert.equal(store.stats().indexedFiles, real().files);
  assert.equal(scans, 1);
});

test("số liệu kho nhớ đúng sau khi ghi, kể cả từ kết nối khác, và không đếm lại khi không đổi", t => {
  const { dir } = setup(t), root = "D:\\Dự án thử";
  const projects = { status: () => ({ projectId: "p", name: "P", root, type: "software", stateDir: root, updatedAt: "2026-12-24T00:00:00.000Z", documents: 0, decisions: [], unresolved: 0, currentEdit: null, lastQa: null }), readMemory: () => ({ section: "memory", text: "" }), listDecisions: () => [] };
  const memory = new WorkspaceContextService({ dataDir: dir }, projects);
  t.after(() => memory.close());
  const db = memory.db, prepare = db.prepare.bind(db);
  let counts = 0;
  db.prepare = sql => { if (/SELECT COUNT\(\*\)/.test(sql)) counts++; return prepare(sql); };
  const facts = () => prepare("SELECT COUNT(*) AS n FROM workspace_facts").get().n;
  const before = memory.stats();
  assert.equal(before.facts, facts());
  const first = counts;
  memory.stats(); memory.stats();
  assert.equal(counts, first, "không có gì đổi thì không đếm lại");
  memory.checkpoint(root, { summary: "Ghi thử.", facts: [{ key: "k", value: "v", category: "runtime", confidence: "verified", source: "test" }] });
  assert.equal(memory.stats().facts, facts());
  assert.ok(memory.stats().facts > before.facts);
  const other = new DatabaseSync(db.location());
  other.exec("DELETE FROM workspace_facts"); other.close();
  assert.equal(memory.stats().facts, 0);
  assert.equal(memory.activeProjectRoot(), memory.stats().activeProjectRoot);
});

// 6. Script bị giết lúc công cụ còn chạy hay vừa trả xong: 33 lượt hỏng, việc đã làm bị bỏ.
test("timeout_ms ngắn không giết script đang làm việc; script tự lặp vẫn bị dừng", async () => {
  const deps = { checkTool: async () => null, callTool: async (_n, a) => { await sleep(a.ms); return out({ ms: a.ms }); } };
  const work = await runCodeScript({ code: `const a = await tools.cham({ ms: 1800 }); await wait(1500); const b = await tools.cham({ ms: 300 }); return a.ms + b.ms`, timeoutMs: 1_200, detachable: true }, deps);
  assert.equal(work.value, 2_100, work.error);
  assert.equal(work.logs.length, 1);
  assert.match(work.logs[0], /Quá timeout_ms=1200 lúc tool cham đang chạy .*chạy tiếp/);
  const old = await runCodeScript({ code: `await tools.cham({ ms: 1800 }); return 1`, timeoutMs: 1_200 }, deps);
  assert.match(old.error, /Quá thời gian 1200 ms/, "việc nền và lượt không tách được giữ hạn như cũ");
  const t0 = Date.now();
  const loop = await runCodeScript({ code: `await tools.cham({ ms: 100 }); for (;;) await null`, timeoutMs: 1_200, detachable: true }, deps);
  assert.equal(loop.ok, false);
  assert.ok(Date.now() - t0 < 8_000);
});

test("đồng hồ reo sớm thì hạn chót được đặt lại, script tự lặp vẫn bị dừng", async () => {
  const real = globalThis.setTimeout, stop = new AbortController();
  globalThis.setTimeout = (fn, ms, ...rest) => real(fn, ms > 500 ? ms - 200 : ms, ...rest);
  try {
    const running = runCodeScript({ code: "for (;;) await null", timeoutMs: 1_000, signal: stop.signal }, { checkTool: async () => null, callTool: async () => out({}) });
    const ended = await Promise.race([running, new Promise(done => real(done, 6_000, null))]);
    assert.ok(ended, "mất hạn chót: script chạy mãi");
    assert.match(ended.error, /Quá thời gian 1000 ms/);
  } finally { globalThis.setTimeout = real; stop.abort(); }
});

// 7. Thử bền ngày 24/12/2026: 6 AI gọi cùng lúc, một phần năm số lượt trả danh sách hay chữ dài báo "Tiến trình mã thoát (0) trước khi trả kết quả".
test("Harness đang bận thì kết quả script không bị rơi, dù ngắn hay dài", async () => {
  const busy = setInterval(() => { for (const until = Date.now() + 60; Date.now() < until;); }, 10);
  try {
    const runs = await Promise.all(Array.from({ length: 10 }, (_, i) => runCodeScript({ code: i % 2 ? 'return "chữ ".repeat(200000)' : `return ${i}`, timeoutMs: 60_000, whole: true }, { checkTool: async () => null, callTool: async () => out({}) })));
    assert.deepEqual(runs.map(r => r.error ?? String(r.value).length), runs.map((_, i) => i % 2 ? 800_000 : 1));
  } finally { clearInterval(busy); }
});

// 8. Script mở nhiều lệnh rồi chờ từng cái: lệnh hỏng trước lúc được await làm Node tắt cả tiến trình ("Tiến trình mã thoát (1)").
test("lệnh không được chờ mà trả lời đúng lúc script vừa xong: vẫn giữ kết quả", async () => {
  // "cham" giữ luồng chính tới khi script đã trả kết quả và thoát, rồi mới trả lời vào một tiến trình không còn.
  const callTool = async name => {
    if (name !== "cham") return out({ name });
    await new Promise(setImmediate);
    for (const until = Date.now() + 500; Date.now() < until;);
    return out({ name });
  };
  for (const dai of [10, 300_000]) {
    const r = await script(`const xong = tools.nhanh(); tools.cham(); await xong; return "v".repeat(${dai})`, { ...plain, callTool }, { whole: true });
    assert.equal(r.value?.length, dai, r.error);
  }
});

test("lệnh hỏng trước lúc được await không làm mất cả script, nhưng cũng không cho lệnh sau chạy tiếp", async () => {
  const ran = [], deps = { checkTool: async () => null, callTool: async (name, { ms = 5, hong }) => {
    ran.push(name);
    await sleep(ms);
    return hong ? { isError: true, content: [{ type: "text", text: hong }] } : out({ name });
  } };
  const go = code => script(code, deps);
  const caught = await go(`const a = tools.doc({hong:"không thấy tệp"}), b = tools.cham({ms:200}); const y = await b; try { await a } catch (e) { return [y.name, e.message] }`);
  assert.deepEqual(caught.value, ["cham", "không thấy tệp"], caught.error);
  const own = await go(`const viec = [3,1].map(async i => { await wait(i * 50); if (i === 1) throw new Error("việc " + i + " hỏng"); return i }); const ra = []; for (const v of viec) try { ra.push(await v) } catch (e) { ra.push(e.message) } return ra`);
  assert.deepEqual(own.value, [3, "việc 1 hỏng"], own.error);
  assert.deepEqual([...caught.logs, ...own.logs], [], "đã có người nhận lỗi thì không kể nữa");
  const plainError = await go(`const a = tools.doc({hong:"hỏng A"}); await tools.cham({ms:200}); return await a`);
  assert.match(plainError.error, /^Error: hỏng A\n\s+at code_run\.js:2/);
  // Quên await lúc điền rồi bấm: không được bấm.
  ran.length = 0;
  const posted = await go(`tools.dien({hong:"không có ô Giờ"}); await wait(200); await tools.bam({}); return "đã bấm"`);
  assert.equal(posted.ok, false);
  assert.match(posted.error, /^Error: không có ô Giờ\nLệnh này hỏng khi script chưa await nó, nên script dừng trước bam\./);
  assert.deepEqual(ran, ["dien"]);
  const lost = await go(`tools.dien({hong:"không có ô Giờ"}); await wait(200); return "xong phần khác"`);
  assert.equal(lost.ok, false, "không nói đã xong khi có lệnh hỏng");
  assert.match(lost.error, /^Error: không có ô Giờ\nLệnh này hỏng khi script chưa await nó, và script không biết nên chạy tiếp tới cuối\./);
  assert.deepEqual(lost.logs, ['Script vẫn trả về: "xong phần khác"']);
  const two = await go(`tools.dien({hong:"không có ô Giờ"}); tools.dien({hong:"không có ô Ngày"}); await wait(200); return 5`);
  assert.deepEqual([two.ok, ...two.logs], [false, "LỖI chưa ai nhận, thiếu await: không có ô Ngày", "Script vẫn trả về: 5"]);
});

// 9. Lệnh hỏng nằm trong một việc không ai await: việc đó không bao giờ xong, script chờ nó thì treo tới hết giờ và mất câu báo lỗi.
test("việc bên trong hỏng mà script cứ chờ: dừng ngay với đúng lỗi đó, không treo tới hết giờ", async () => {
  const ran = [], deps = { checkTool: async () => null, callTool: async (name, { ms = 5, hong }) => {
    ran.push(name);
    await sleep(ms);
    return hong ? { isError: true, content: [{ type: "text", text: hong }] } : out({ name });
  } };
  for (const [code, why] of [
    [`await new Promise(async (xong) => { await tools.dien({hong:"không có ô Giờ"}); xong() }); return 1`, "và script đang chờ một việc không bao giờ xong"],
    [`await new Promise(xong => setTimeout(async () => { await tools.dien({hong:"không có ô Giờ"}); xong() }, 20)); return 1`, "và script đang chờ một việc không bao giờ xong"],
    [`let xong = false; (async () => { await tools.dien({hong:"không có ô Giờ"}); xong = true })(); while (!xong) await wait(20); return 1`, "nên script dừng trước wait"],
  ]) {
    const r = await script(code, deps);
    assert.equal(r.ok, false);
    assert.ok(r.error.startsWith(`Error: không có ô Giờ\nLệnh này hỏng khi script chưa await nó, ${why}.`), r.error);
    assert.ok(r.elapsedMs < 5_000, String(r.elapsedMs));
  }
  // Việc khác còn đang chạy thì vẫn chờ nó: script có thể tự nhận lỗi sau.
  const later = await script(`let bao; const viec = new Promise(async (xong, hong) => { bao = hong; await tools.cham({ms:200}); xong("đã đọc") }); const phu = tools.dien({hong:"không có ô Giờ"}); const ra = await viec; return [ra, await phu.catch(e => e.message)]`, deps);
  assert.deepEqual(later.value, ["đã đọc", "không có ô Giờ"], later.error);
  // Script hỏng vì lỗi khác thì vẫn nói lỗi bị bỏ quên trước đó, nhưng không nói hai lần cùng một lỗi.
  const other = await script(`tools.dien({hong:"không có ô Giờ"}); await tools.cham({ms:100}); null.x`, deps);
  assert.match(other.error, /^TypeError: /);
  assert.deepEqual(other.logs, ["LỖI chưa ai nhận, thiếu await: không có ô Giờ"]);
  const same = await script(`const a = tools.dien({hong:"không có ô Giờ"}); a.then(r => r.ok); await tools.cham({ms:100}); await a`, deps);
  assert.match(same.error, /^Error: không có ô Giờ/);
  assert.deepEqual(same.logs, []);
});

test("Map, Set, Error và BigInt ra chữ đọc được thay vì {}; không chuyển được thì nói lý do", async () => {
  const shown = await script(`console.log(new Set([1, 2]), new Error("hỏng"), () => 1); return { dem: new Map([["Tủ", 3]]), cap: new Map([[{ a: 1 }, 2]]), ma: new Set(["x"]), loi: new Error("không thấy ô"), lon: 12345678901234567890n }`);
  assert.deepEqual(shown.value, { dem: { "Tủ": 3 }, cap: [[{ a: 1 }, 2]], ma: ["x"], loi: "không thấy ô", lon: "12345678901234567890" }, shown.error);
  assert.deepEqual(shown.logs, [`[1,2] "hỏng" () => 1`]);
  assert.match((await script("const a = {}; a.a = a; return a")).error, /không chuyển được sang JSON: Converting circular/);
  assert.match((await script("return { get x() { throw new Error('ô đã mất') } }")).error, /không chuyển được sang JSON: ô đã mất/);
  assert.equal((await script("throw { ma: 5 }")).error, '{"ma":5}');
});
