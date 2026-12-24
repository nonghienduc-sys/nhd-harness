// 0.41.1: các lỗi tìm ra khi chạy thử mọi nhóm tool trên bản 0.41.0 (24/12/2026).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { partialNote, runCodeScript } from "../dist/code-run.js";
import { Store } from "../dist/db.js";
import { FileService, missingPath } from "../dist/files.js";
import { Housekeeping } from "../dist/housekeeping.js";
import { failure } from "../dist/mcp-registries/shared.js";
import { ProjectRagWatcher } from "../dist/project-rag-watch.js";
import { ProjectService } from "../dist/project.js";
import { TunnelSupervisorClient } from "../dist/tunnel-client.js";
import { WorkspaceContextService } from "../dist/workspace-memory.js";

const out = value => ({ structuredContent: value, content: [] });
const folder = name => mkdtempSync(join(tmpdir(), `nhd-0411-${name}-`));
const until = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(done => setTimeout(done, 50)); return check(); };

test("đường dẫn không có: nói rõ, kèm tên gần giống; tên bí mật không lộ ra", () => {
  const dir = folder("duong-dan");
  for (const name of ["Báo cáo tháng 12.docx", "Hợp đồng.pdf", "bao cao token.txt"]) writeFileSync(join(dir, name), "x");
  const said = missingPath(join(dir, "bao cao thang 12.doc"));
  assert.match(said, /^Không thấy \(ENOENT\): /);
  assert.match(said, /có: Báo cáo tháng 12\.docx/);
  assert.doesNotMatch(said, /Hợp đồng|token/);
  assert.match(missingPath(join(dir, "khong", "co", "a.txt")), new RegExp(`gần nhất: .*${basename(dir)}\\.$`));

  const files = new FileService({ roots: [dir] }, { audit() {} });
  const answer = run => { try { run(); } catch (error) { return failure(error).content[0].text; } };
  assert.match(answer(() => files.stat(join(dir, "hop dong.pdf"))), /ENOENT.*Hợp đồng\.pdf/);
  assert.match(answer(() => files.list(join(dir, "khong-co"))), /^Không thấy \(ENOENT\)/);
  assert.match(answer(() => files.readWithMeta(dir)), /Path is not a file: /);
  // Chương trình không có cũng ra ENOENT nhưng không phải chuyện tệp.
  const spawned = Object.assign(new Error("spawn python ENOENT"), { code: "ENOENT", syscall: "spawn python", path: "/khong/co/python" });
  assert.equal(failure(spawned).content[0].text, "spawn python ENOENT");
});

test("retry nhận tools.X như nhận tên, vẫn từ chối lệnh ghi", async () => {
  let tries = 0;
  const deps = { checkTool: async () => null, callTool: async name => ++tries < 3 ? { isError: true, content: [{ type: "text", text: "timed out" }] } : out({ name }) };
  const run = code => runCodeScript({ code, timeoutMs: 20_000 }, deps);
  const read = await run("return await retry(tools.fs_stat, {path:'a'}, {delay: 10})");
  assert.deepEqual([read.value, tries], [{ name: "fs_stat" }, 3], JSON.stringify(read));
  assert.match((await run("return await retry(tools.fs_apply_write, {path:'a'})")).error, /fs_apply_write có thể làm hai lần/);
  assert.match((await run("return await retry(() => 1)")).error, /cần một tool đọc/);
});

test("[incomplete] chỉ khi AI có thể tưởng là đã đủ", async () => {
  const cut = { truncated: true }, sheets = { sheets: [{ name: "A", rows: [1], truncated: true, total_rows: 9 }] };
  for (const args of [{ max_hits: 3 }, { max_chars: 500 }, { limit: 20 }]) assert.equal(partialNote(cut, args), null, JSON.stringify(args));
  for (const args of [{}, { max_chars: 100_000 }, { limit: 500 }, { timeout_s: 5 }]) assert.equal(partialNote(cut, args), "result was cut", JSON.stringify(args));
  assert.equal(partialNote({ timed_out: true }, { limit: 5 }), "stopped by its time limit");
  assert.match(partialNote(sheets, {}), /only 1 of 9 rows/);

  // Trang dài: t.read() tự nói phần còn lại, t.waitText() không cần cả trang. Gọi thẳng tool thì vẫn báo.
  const page = "x".repeat(150_000);
  const deps = { checkTool: async () => null, callTool: async (name, args) => name === "coc_coc_tab" ? out(args.action === "open" ? { tab_id: 5 } : { ok: true })
    : args.op === "snapshot" ? out({ text: page.slice(args.from ?? 0, (args.from ?? 0) + (args.max_chars ?? 20_000)), totalChars: page.length, from: args.from, truncated: (args.from ?? 0) + (args.max_chars ?? 20_000) < page.length }) : out({}) };
  const run = code => runCodeScript({ code: `return await withTab('https://a.vn/', async t => { ${code} }, {browser:'b-1'})`, timeoutMs: 20_000, whole: true }, deps);
  const read = await run("await t.waitText('x'); return (await t.read(20000)).length");
  assert.deepEqual([read.value, read.partial], [20_000, undefined], JSON.stringify(read));
  assert.match(read.logs.join(), /dài 150000 ký tự/);
  assert.match((await run("return (await t.inspect({op:'snapshot'})).text.length")).partial?.join() ?? "", /coc_coc_inspect 5: result was cut/);
});

test("dọn kết quả code_run quá 3 ngày, không đụng văn bản để cùng thư mục", async () => {
  const base = folder("don"), results = join(base, "tam"), recycled = [];
  mkdirSync(results);
  const names = ["out_20261215195400123_0a1b2c3d.json", "out_20261215194300123_0a1b2c3d.txt", "ps_0a1b2c3d4e.log", "van02_IN_trang1.pdf", "out_moi.docx"];
  for (const name of [...names, "out_20261224195400123_0a1b2c3d.json"]) writeFileSync(join(results, name), "x");
  const old = new Date(Date.now() - 4 * 86_400_000);
  for (const name of names) utimesSync(join(results, name), old, old);
  const report = await new Housekeeping({ backupDir: join(base, "sao-luu"), dataDir: base, tempDir: join(base, "temp"), scratchRoot: join(base, "viec"), resultDir: results,
    recycle: paths => { recycled.push(...paths); return { ok: paths, failed: [] }; } }).run();
  assert.deepEqual(recycled.map(path => basename(path)).sort(), names.slice(0, 3).sort());
  assert.equal(report.ket_qua_thung_rac, 3);
});

test("tệp vừa ghi chỉ thành tài liệu đang làm của dự án chứa nó", () => {
  const dir = folder("du-an");
  const config = { roots: [dir], dataDir: join(dir, "data"), backupDir: join(dir, "sao-luu"), projectWorkspaceRoot: join(dir, "NHD Projects"), writeEnabled: true, emergencyStop: false, instanceId: "test" };
  mkdirSync(config.dataDir); mkdirSync(config.backupDir);
  const store = new Store(join(dir, "runtime.sqlite")), projects = new ProjectService(config, store, new FileService(config, store));
  const memory = new WorkspaceContextService(config, projects), { root } = projects.autoInitTaskProject("Du an A", "mixed");
  memory.bootstrap(root, { activate: true });
  const current = () => memory.bootstrap(root, { activate: false }).workingState["working.current_document.path"];
  assert.equal(memory.recordFileWrite(join(dir, "ra_fanpage", "ket_qua.md"), "write"), null);
  assert.equal(memory.recordFileWrite(join(root, "_tmp", "nhap.py"), "write"), null);
  assert.equal(current(), undefined);
  // Khóa dự án chỉ nhận đường dẫn Windows.
  if (process.platform === "win32") {
    assert.equal(memory.recordFileWrite(join(root, "bao-cao.md"), "write").root, root);
    assert.equal(current(), join(root, "bao-cao.md"));
  }
  memory.close();
});

test("tệp không nạp được vì nội dung thì qua lần khởi động sau không đọc lại, tới khi tệp đổi", async () => {
  const dir = folder("rag"), root = join(dir, "PROJ"), scan = join(root, "quet.pdf"), locked = join(root, "khoa.docx");
  mkdirSync(root); writeFileSync(scan, "anh"); writeFileSync(locked, "x");
  const statePath = join(dir, "project-rag-watch.json"), tried = [];
  const rag = { resolveProject: path => path, scan: () => [scan, locked], eligible: () => true, excluded: () => false, indexedSources: async () => [], remove: async () => ({}),
    index: async (_root, path) => { tried.push(basename(path)); throw new Error(path === scan ? "Scanned PDF requires OCR before ingestion; no silent missing pages." : "EBUSY: resource busy or locked"); } };
  const watcher = () => new ProjectRagWatcher(rag, { statePath, store: { audit() {} }, gate: () => ({ writeEnabled: true }), rescanMs: 0, watchFn: () => ({ close() {}, on() {} }) });
  const once = async (start) => { tried.length = 0; const w = watcher(); start(w); await w.idle(); w.stopAll(); return [...tried]; };
  assert.deepEqual(await once(w => w.enable(root)), ["quet.pdf", "khoa.docx"]);
  assert.deepEqual(await once(w => w.restore()), ["khoa.docx"], "tệp đang bị khóa thì vẫn phải thử lại");
  writeFileSync(scan, "da nhan dang chu");
  assert.deepEqual(await once(w => w.restore()), ["quet.pdf", "khoa.docx"]);
});

test("supervisor giữ khóa cũ: đọc trạng thái ngay, không mở tiến trình mới; tắt thì tắt thật", { timeout: 30_000 }, async () => {
  const dataDir = folder("tunnel"), events = [];
  // Đóng vai supervisor và cloudflared của nó: hai tiến trình không làm gì.
  const [supervisor, cloudflared] = [0, 1].map(() => spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }));
  const server = createServer((_request, response) => response.writeHead(401, { "content-type": "application/json" }).end('{"error":"Unauthorized"}')).listen(0, "127.0.0.1");
  await once(server, "listening");
  const controlPort = server.address().port;
  const report = extra => writeFileSync(join(dataDir, "tunnel-supervisor-status.json"), JSON.stringify({ running: true, desiredRunning: true, pid: cloudflared.pid, instanceId: "i1", url: "https://a.vn",
    supervisor: { running: true, pid: supervisor.pid, controlPort }, updatedAt: new Date().toISOString(), ...extra }));
  process.env.WORKSTATION_TUNNEL_SUPERVISOR_PORT = String(controlPort);
  const client = new TunnelSupervisorClient({ dataDir, port: 1, instanceId: "i1", companionSecret: "moi", tunnelEnabled: true, tunnelMode: "named", publicHostname: "a.vn" }, { audit: (...event) => events.push(event) });
  try {
    report();
    const started = Date.now(), status = await client.start();
    assert.ok(Date.now() - started < 3_000);
    assert.deepEqual([status.running, status.lastError ?? null], [true, null]);
    assert.deepEqual(events.map(([, what, detail]) => [what, detail.readOnly]), [["attached", true]]);
    assert.equal(supervisor.exitCode ?? supervisor.signalCode, null);
    report();
    await client.stop();
    // Windows báo tiến trình bị tắt từ ngoài bằng mã thoát, không bằng tên tín hiệu.
    const ended = child => child.exitCode !== null || child.signalCode !== null;
    assert.ok(await until(() => ended(supervisor) && ended(cloudflared)), "cả hai tiến trình phải dừng");
  } finally {
    delete process.env.WORKSTATION_TUNNEL_SUPERVISOR_PORT;
    client.close(); server.close(); supervisor.kill(); cloudflared.kill();
  }
});
