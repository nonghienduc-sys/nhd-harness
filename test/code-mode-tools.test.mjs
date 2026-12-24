import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { saveScript } from "../dist/code-run-scripts.js";
import { Store } from "../dist/db.js";
import { FileService } from "../dist/files.js";
import { grepFile } from "../dist/fs-grep.js";
import { assertPaymentTool } from "../dist/payment-policy.js";
import { TerminalService } from "../dist/terminal.js";
import { checkDeadlines, parseDeadline } from "../dist/video-queue-control.js";
import { createWorkstationMcp } from "./helpers/mcp-legacy.mjs";

const OPEN = { mode: "open", credentialGuard: true };

async function fixture(t, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), "code-mode-"));
  const backupDir = join(dir, "backups"), root = join(dir, "work"), scripts = join(dir, "scripts"), films = join(dir, "films");
  for (const d of [backupDir, root, scripts, films]) mkdirSync(d);
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [root], intakeRoots: [], dataDir: dir, backupDir, writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST", accessMode: OPEN, codeOnly: { enabled: true }, codeScriptsDir: scripts, videoQueueDir: films, ...over };
  const store = new Store(join(dir, "test.sqlite"));
  const files = new FileService(config, store);
  const terminal = new TerminalService(config, store, files);
  const d = {};
  const connect = async () => {
    const server = createWorkstationMcp(config, store, files, terminal, d, d, d, d, d, d, d, d, d, d);
    const [a, b] = InMemoryTransport.createLinkedPair();
    // Tên lạ thì vẫn nhận JSON như cũ; chữ thuần cho AI được thử ở v0410-tra-loi-code-mode.test.mjs.
    const client = new Client({ name: "code-mode-test", version: "1.0.0" });
    await server.connect(b); await client.connect(a);
    return { client, close: async () => { await client.close(); await server.close(); } };
  };
  const main = await connect();
  t.after(main.close);
  const runOn = async (client, code, task = "Thử") => {
    const r = await client.callTool({ name: "code_run", arguments: { code, task, timeout_ms: 60_000 } });
    return r.structuredContent ?? { ok: false, error: JSON.stringify(r.content) };
  };
  return { dir, root, scripts, films, config, connect, runOn, run: (code, task) => runOn(main.client, code, task) };
}

async function until(read, done, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) {
    const v = await read();
    if (done(v)) return v;
  }
  throw new Error("hết giờ chờ");
}

test("python_run passes args, parses JSON, reports errors and times out", async t => {
  const { run } = await fixture(t);
  const ok = await run("return await tools.python_run({ code: 'import json; print(json.dumps({\"chao\": args[\"ten\"], \"n\": 2}))', args: { ten: 'Xưởng gỗ' } })");
  assert.equal(ok.ok, true, ok.error);
  assert.deepEqual(ok.value.json, { chao: "Xưởng gỗ", n: 2 });
  assert.equal(ok.value.code, 0);
  const bad = await run("return await tools.python_run({ code: 'raise ValueError(\"hỏng\")' })");
  assert.equal(bad.ok, true, bad.error);
  assert.notEqual(bad.value.code, 0);
  assert.match(bad.value.stderr, /ValueError: hỏng/);
  const slow = await run("return await tools.python_run({ code: 'import time; time.sleep(30)', timeout_ms: 1500 })");
  assert.equal(slow.value.timedOut, true);
  assert.ok(slow.elapsedMs < 15_000);
});

test("python_run stays inside the roots and obeys the terminal switch", async t => {
  const { run } = await fixture(t);
  const out = await run("return await tools.python_run({ code: 'print(1)', cwd: 'C:/Windows' })");
  assert.equal(out.ok, false);
  const off = await fixture(t, { terminalEnabled: false });
  assert.equal((await off.run("return await tools.python_run({ code: 'print(1)' })")).ok, false);
});

test("fs_grep returns passages with line numbers and merges neighbours", async t => {
  const { root, run } = await fixture(t);
  const file = join(root, "dai.md");
  writeFileSync(file, Array.from({ length: 20_000 }, (_, i) => i === 15_000 || i === 15_001 ? `dòng có KHÁCH ${i}` : `dòng ${i}`).join("\r\n"), "utf8");
  const r = await run(`return await tools.fs_grep({ path: ${JSON.stringify(file)}, pattern: "khách", context_lines: 1 })`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.hitCount, 2);
  assert.equal(r.value.passages.length, 1);
  assert.equal(r.value.passages[0].from, 15_000);
  assert.match(r.value.passages[0].text, /15001/);
  const limited = await grepFile(file, { pattern: "^dòng \\d+$", regex: true, max_hits: 3 });
  assert.equal(limited.returned, 3);
  assert.equal(limited.truncated, true);
  await assert.rejects(grepFile(file, { pattern: "(", regex: true }));
});

const FAKE_QUEUE = `
import json, pathlib, sys
Q = pathlib.Path(__file__).parent / "_hang_doi"
def alive(): return False
def start(): (Q / "da_mo.txt").write_text("1")
if __name__ == "__main__":
    op, rest = sys.argv[1], sys.argv[2:]
    ten = rest[-1]
    Q.mkdir(exist_ok=True)
    f = Q / (ten + ".json")
    if op == "them":
        if ten == "thieu":
            print("Thiếu src/dung.py", file=sys.stderr); sys.exit(2)
        f.write_text(json.dumps({"phim": ten, "trang_thai": "cho", "so_khung": 10, "loai": "khac" if "--loai=khac" in rest else "xuong"}), encoding="utf-8")
        print("Đã thêm " + ten)
    elif op == "bo":
        d = json.loads(f.read_text(encoding="utf-8")); d["trang_thai"] = "huy"
        f.write_text(json.dumps(d), encoding="utf-8")
`;

test("video_queue goes through the queue script and never waits for a film", async t => {
  const { films, run } = await fixture(t);
  writeFileSync(join(films, "hang_doi_xuat.py"), FAKE_QUEUE, "utf8");
  const r = await run(`
    const them = await tools.video_queue({ op: "them", ten: "phim_a", loai: "khac" });
    const xem = await tools.video_queue({ op: "xem" });
    const han = await tools.video_queue({ op: "han_dang", gio_dang: [{ ten: "phim_a", luc: "2099-01-01T08:00" }, { ten: "khong_co", luc: "2099-01-01 08:00" }] });
    const chay = await tools.video_queue({ op: "chay" });
    const bo = await tools.video_queue({ op: "bo", ten: "phim_a" });
    return { them, xem, han, chay, bo };`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value.them.phim.trang_thai, "cho");
  assert.equal(r.value.them.phim.loai, "khac");
  assert.equal(r.value.xem.videos.length, 1);
  assert.equal(r.value.han.canh_bao.length, 2);
  assert.equal(r.value.chay.runner, "da_mo");
  assert.equal(r.value.bo.phim.trang_thai, "huy");
  const missing = await run("return await tools.video_queue({ op: 'them', ten: 'thieu' })");
  assert.equal(missing.ok, false);
  assert.match(missing.error, /Thiếu src/);
});

test("deadlines compare the estimated finish with the post time", () => {
  const now = new Date(2026, 11, 14, 8, 0).getTime();
  const film = (phim, trang_thai, more = {}) => ({ phim, trang_thai, eta: null, stalled: false, loi: "", ...more });
  const queue = { waitingForRunner: false, videos: [film("xong", "xong"), film("loi", "loi", { loi: "hết đĩa" }),
    film("kip", "dang_xuat", { eta: new Date(now + 3_600_000).toISOString() }), film("tre", "cho", { eta: new Date(now + 10 * 3_600_000).toISOString() })] };
  const r = checkDeadlines(queue, ["xong", "loi", "kip", "tre"].map(ten => ({ ten, luc: "10:00" })), now);
  assert.deepEqual(r.phim.map(p => p.kip), [true, false, true, false]);
  assert.equal(r.canh_bao.length, 2);
  assert.equal(parseDeadline("2026-12-14 19:30"), new Date(2026, 11, 14, 19, 30).getTime());
  assert.throws(() => parseDeadline("chiều mai"));
});

test("code_job outlives its connection, reports progress and keeps the result", async t => {
  const f = await fixture(t);
  const other = await f.connect();
  const started = await f.runOn(other.client, `return await job(async args => { console.log("bắt đầu"); await wait(2500); const p = await tools.python_run({ code: "print(args)", args: args.n }); return { gap: p.json * 2 }; }, { task: "Việc dài", args: { n: 21 } })`);
  assert.equal(started.ok, true, started.error);
  assert.ok(started.elapsedMs < 2_000);
  await other.close();
  const id = started.value.job_id;
  const ask = async op => { const r = await f.run(`return await tools.code_job({ op: "${op}", job_id: "${id}" })`); assert.equal(r.ok, true, r.error); return r.value; };
  const mid = await until(() => ask("status"), s => s.logs.length > 0);
  assert.equal(mid.trang_thai, "dang_chay");
  const done = await until(() => ask("result"), s => s.trang_thai !== "dang_chay");
  assert.equal(done.trang_thai, "xong", done.loi);
  assert.deepEqual(done.ket_qua.value, { gap: 42 });
  assert.equal(done.so_lenh, 1);
  assert.equal(JSON.parse(readFileSync(join(f.dir, "code-jobs", `${id}.json`), "utf8")).trang_thai, "xong");
});

test("code_job cancels, limits concurrency, refuses nesting and times out", async t => {
  const { run } = await fixture(t);
  const start = (body, opts) => `(await job(async () => { ${body} }, ${JSON.stringify(opts)})).job_id`;
  const r = await run(`
    const a = ${start("await wait(50000)", { task: "a" })}, b = ${start("await wait(50000)", { task: "b" })};
    const third = await job(async () => 1, { task: "c" }).then(() => "mở được", e => e.message);
    const huy = [await tools.code_job({ op: "cancel", job_id: a }), await tools.code_job({ op: "cancel", job_id: b })];
    return { third, huy };`);
  assert.equal(r.ok, true, r.error);
  assert.match(r.value.third, /Đang có 2 việc nền/);
  assert.deepEqual(r.value.huy.map(h => h.trang_thai), ["da_huy", "da_huy"]);
  const s = await run(`return { long: ${start("const r = await job(async () => 1, { task: 'con' }).then(() => 'mở được', e => e.message); return r;", { task: "cha" })}, slow: ${start("await tools.python_run({ code: 'import time; time.sleep(40)' })", { task: "chậm", timeout_ms: 1500 })} }`);
  assert.equal(s.ok, true, s.error);
  const result = id => until(async () => (await run(`return await tools.code_job({ op: "result", job_id: "${id}" })`)).value, v => v.trang_thai !== "dang_chay");
  assert.match((await result(s.value.long)).ket_qua.value, /không được mở thêm/);
  assert.equal((await result(s.value.slow)).trang_thai, "qua_gio");
});

test("a script past the answer limit keeps running and code_job_wait returns its result once", async t => {
  process.env.NHD_CODE_RUN_ANSWER_MS = "1500";
  t.after(() => { delete process.env.NHD_CODE_RUN_ANSWER_MS; });
  const { root, run } = await fixture(t);
  const log = join(root, "dem.txt");
  const started = Date.now();
  const r = await run(`const p = await tools.python_run({ code: "open(args['f'],'a').write('x'); import time; time.sleep(4); print(7)", args: { f: ${JSON.stringify(log)} } }); return { so: p.json, chu: "đã xong" };`);
  assert.ok(Date.now() - started < 4_000);
  assert.equal(r.done, false);
  assert.match(r.note, /code_job_wait/);
  const early = await run(`return await tools.code_job_wait({ job_id: "${r.job_id}", max_s: 0, timeout_ms: 120000 })`);
  assert.equal(early.value.done, false);
  assert.match(early.value.note, /timeout_ms=120000/);
  const done = await until(async () => (await run(`return await tools.code_job_wait({ job_id: "${r.job_id}" })`)).value, v => v?.done);
  assert.equal(done.ok, true, done.error_message);
  assert.deepEqual(done.ket_qua.value, { so: 7, chu: "đã xong" });
  assert.equal(readFileSync(log, "utf8"), "x");
});

test("code_job_wait names the failure of a job", async t => {
  const { run } = await fixture(t);
  const r = await run(`const j = await job(async () => { throw new Error("hỏng giữa chừng"); }, { task: "hỏng" }); return await tools.code_job_wait({ job_id: j.job_id, max_s: 20 });`);
  assert.equal(r.value.ok, false);
  assert.equal(r.value.error_code, "JOB_FAILED");
  assert.match(r.value.error_message, /hỏng giữa chừng/);
});

test("a PowerShell command in plain ASCII still returns Vietnamese file names", async t => {
  const { root, run } = await fixture(t);
  const names = Array.from({ length: 200 }, (_, i) => `Kế hoạch đồ gỗ ${i}.txt`);
  for (const name of names) writeFileSync(join(root, name), "");
  const r = await run(`return (await tools.terminal_execute({ command: "Get-ChildItem -Name", cwd: ${JSON.stringify(root)} })).stdout`);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value.trim().split(/\r?\n/).sort(), [...names].sort());
});

test("a job left running by an earlier process reads as interrupted", async t => {
  const { dir, run } = await fixture(t);
  mkdirSync(join(dir, "code-jobs"));
  const id = "job_20261214_080000_abcdef";
  writeFileSync(join(dir, "code-jobs", `${id}.json`), JSON.stringify({ job_id: id, task: "cũ", trang_thai: "dang_chay", bat_dau: "2026-12-14T01:00:00.000Z", boot: "khac", so_lenh: 3, lenh_loi: 0, logs: [] }));
  const r = await run(`return [await tools.code_job({ op: "status", job_id: "${id}" }), await tools.code_job({ op: "list" })]`);
  assert.equal(r.value[0].trang_thai, "bi_ngat");
  assert.equal(r.value[1].jobs.find(j => j.job_id === id)?.trang_thai, "bi_ngat");
  assert.equal((await run(`return await tools.code_job({ op: "status", job_id: "../config" })`)).ok, false);
});

test("the payment gate looks inside code_job arguments too", () => {
  assert.throws(() => assertPaymentTool("code_job", { args: { action: "thanh toán" } }));
  assert.doesNotThrow(() => assertPaymentTool("code_job", { op: "list" }));
});

test("scripts.save needs a trial result, stamps it and archives the old version", async t => {
  const { scripts, run } = await fixture(t);
  const src = "// Nhân đôi\n// Tham số: n\nreturn args.n * 2;";
  const none = await run(`return await scripts.save("gap_doi", ${JSON.stringify(src)}, {})`);
  assert.equal(none.ok, false);
  assert.match(none.error, /Chưa lưu/);
  assert.equal((await run(`return await scripts.save("gap_doi", ${JSON.stringify(src)}, { thu_dat: { ok: false } })`)).ok, false);
  assert.equal((await run(`return await scripts.save("gap_doi", "// x\\nreturn (", { thu_dat: "4" })`)).ok, false);
  assert.deepEqual(readdirSync(scripts), []);
  const saved = await run(`await scripts.save("gap_doi", ${JSON.stringify(src)}, { thu_dat: { n: 2, ra: 4 } }); return await scripts.gap_doi({ n: 5 })`);
  assert.equal(saved.value, 10, saved.error);
  const again = await run(`await scripts.gap_doi({ n: 1 }); await scripts.save("gap_doi", ${JSON.stringify(src.replace("* 2", "* 3"))}, { thu_dat: { ra: 3 } }); return await scripts.gap_doi({ n: 5 })`);
  assert.equal(again.value, 15, again.error);
  const text = readFileSync(join(scripts, "gap_doi.js"), "utf8");
  assert.equal(text.match(/Chạy thử đạt \d\d:\d\d \d{4}-\d\d-\d\d/g).length, 1);
  assert.equal(readdirSync(join(scripts, "_archive")).length, 1);
  await assert.rejects(saveScript(scripts, "../ra", src, { thu_dat: "1" }));
  await assert.rejects(saveScript(scripts, "khong_mo_ta", "return 1", { thu_dat: "1" }), /\/\//);
});

test("web_read and web_search are callable inside code_run and keep their guards", async t => {
  const { run } = await fixture(t);
  const r = await run("const e = async f => { try { await f(); return 'ok'; } catch (x) { return String(x.message); } }; return [await e(() => tools.web_read({ url: 'http://127.0.0.1:39100/' })), await help('web_search', 'web_read')]");
  assert.equal(r.ok, true, r.error);
  assert.match(r.value[0], /Địa chỉ nội bộ/);
  assert.match(JSON.stringify(r.value[1]), /web_search\(query: .*web_read\(url: /);
});
