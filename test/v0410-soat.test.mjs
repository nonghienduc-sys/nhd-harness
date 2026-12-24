// 0.41.0: mười lỗi do lần đọc soát độc lập trước khi đưa vào chạy tìm ra.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { renderValue } from "../dist/code-run-format.js";
import { Store } from "../dist/db.js";
import { FileService } from "../dist/files.js";
import { applyEdits } from "../dist/fs-edit.js";
import { OfficeService } from "../dist/office.js";
import { TerminalService } from "../dist/terminal.js";
import { createWorkstationMcp } from "./helpers/mcp-legacy.mjs";

async function fixture(t, clientName) {
  const dir = mkdtempSync(join(tmpdir(), "soat-0410-"));
  const backupDir = join(dir, "backups"), root = join(dir, "work"), scripts = join(dir, "scripts"), knowledge = join(dir, "tri-thuc");
  for (const d of [backupDir, root, scripts, knowledge]) mkdirSync(d);
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [dir], intakeRoots: [], dataDir: dir, backupDir, writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST", accessMode: { mode: "open", credentialGuard: true }, codeOnly: { enabled: true }, codeScriptsDir: scripts, knowledgeLocalDir: knowledge };
  const store = new Store(join(dir, "test.sqlite")), files = new FileService(config, store), d = {};
  const server = createWorkstationMcp(config, store, files, new TerminalService(config, store, files), new OfficeService(config, store, files), d, d, d, d, d, d, d, d, d);
  const pressed = [];
  // Đóng vai một nút bấm chậm như "Lên lịch" trên Business Suite.
  server.registerTool("thu_bam", { description: "x", inputSchema: { nut: z.string(), ms: z.number().optional() }, annotations: { readOnlyHint: false, destructiveHint: true } },
    async ({ nut, ms }) => { pressed.push(nut); await new Promise(done => setTimeout(done, ms ?? 0)); return { structuredContent: { da_bam: nut }, content: [{ type: "text", text: "{}" }] }; });
  const pythonArgs = [], python = server._registeredTools.python_run, field = python.handler ? "handler" : "callback", real = python[field];
  python[field] = (args, extra) => { pythonArgs.push(args); return real(args, extra); };
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: "1.0.0" });
  await server.connect(b); await client.connect(a);
  t.after(async () => { await client.close(); await server.close(); store.db.close(); });
  const call = async (name, args) => {
    const raw = await client.callTool({ name, arguments: args });
    return { raw, failed: raw.isError === true, text: raw.content.filter(c => c.type === "text").map(c => c.text).join("\n") };
  };
  return { root, scripts, client, call, pressed, pythonArgs, code: (code, more = {}) => call("code_run", { code, task: "Thử", ...more }) };
}

test("fs_edit: old mở đầu bằng xuống dòng trong tệp CRLF không để lại dấu \\r thừa", () => {
  const source = "import os\r\nimport json\r\nprint(1)\r\n";
  for (const [old, now, want] of [
    ["\nimport json", "", "import os\r\nprint(1)\r\n"],
    ["\nimport json", "\nimport re", "import os\r\nimport re\r\nprint(1)\r\n"],
    ["\nprint(1)", "\nimport re\nprint(1)", "import os\r\nimport json\r\nimport re\r\nprint(1)\r\n"],
  ]) assert.equal(applyEdits(source, [{ old, new: now }]).text, want, JSON.stringify([old, now]));
  assert.equal(applyEdits("a\r\nb\r\nc", [{ old: "\n", new: ", ", all: true }]).text, "a, b, c");
  // Tệp lẫn hai kiểu xuống dòng: vẫn thấy đủ hai chỗ.
  assert.throws(() => applyEdits("x\r\nb\r\ny\nb\r\n", [{ old: "\nb", new: "" }]), /có ở 2 chỗ/);
  assert.equal(applyEdits("a\nb\nc\n", [{ old: "\nb", new: "" }]).text, "a\nc\n");
});

test("trần số lệnh áp cho cả lệnh gọi từ Python", async t => {
  const { root, code } = await fixture(t, "antigravity-client");
  const file = join(root, "dem.txt"), lines = () => readFileSync(file, "utf8").trim().split("\n").length;
  const few = await code(`for i in range(12): tools.fs_append(path=${JSON.stringify(file)}, text="x\\n")`, { lang: "py", max_calls: 3 });
  assert.match(few.text, /Vượt trần 3 lệnh/);
  assert.equal(lines(), 3);
  const loop = await code(`while True: tools.fs_append(path=${JSON.stringify(file)}, text="x\\n")`, { lang: "py", timeout_ms: 20_000 });
  assert.match(loop.text, /Vượt trần 200 lệnh/);
  assert.equal(lines(), 203);
});

test("Python bị dừng khi một lệnh còn chạy: nói rõ lệnh đó chưa biết kết quả", async t => {
  const { code, pressed } = await fixture(t, "antigravity-client");
  const late = await code("tools.thu_bam(nut='Lưu nháp')\ntools.thu_bam(nut='Lên lịch', ms=4000)", { lang: "py", timeout_ms: 4000 });
  assert.deepEqual(pressed, ["Lưu nháp", "Lên lịch"]);
  assert.match(late.text, /already done before this error\] thu_bam$/m);
  assert.match(late.text, /thu_bam: not finished, check whether it took effect/);
  // Thoát mã 0 trong khi luồng phụ còn đang bấm.
  const gone = await code("import threading,time\nthreading.Thread(target=lambda: tools.thu_bam(nut='Đăng', ms=2500), daemon=True).start()\ntime.sleep(0.6)\nprint('xong')", { lang: "py" });
  assert.match(gone.text, /^xong\n/);
  assert.match(gone.text, /thu_bam: not finished/);
});

test("việc nền hỏng giữa chừng: vẫn biết lệnh nào đã xong, tên việc và số lệnh", async t => {
  const before = process.env.NHD_CODE_RUN_ANSWER_MS;
  process.env.NHD_CODE_RUN_ANSWER_MS = "3000";
  t.after(() => { if (before === undefined) delete process.env.NHD_CODE_RUN_ANSWER_MS; else process.env.NHD_CODE_RUN_ANSWER_MS = before; });
  const { root, code } = await fixture(t, "antigravity-client");
  const file = JSON.stringify(join(root, "bai.txt"));
  const first = await code(`for (let i = 1; i <= 3; i++) await tools.fs_append({path:${file}, text:"bài " + i + "\\n"}); await wait(3500); await tools.fs_read({path:"D:/khong/co.txt"});`, { task: "Đăng ba bài" });
  const id = /job_\d{8}_\d{6}_[a-f0-9]{6}/.exec(first.text)[0];
  let last = first;
  for (let i = 0; i < 40 && !/ERROR/.test(last.text); i++) { await new Promise(done => setTimeout(done, 250)); last = await code(`return await tools.code_job_wait({job_id:"${id}"})`); }
  assert.match(last.text, /ERROR: /);
  assert.match(last.text, /already done before this error\] fs_append ×3/);
  assert.match(last.text, /\[job [^\]]*4 calls, 1 failed/);
  const listed = await code(`return await tools.code_job({op:"list"})`);
  assert.match(listed.text, /Đăng ba bài/);
});

test("kết quả việc nền trả kèm trường riêng của script thì trường đó không mất", () => {
  const job = { job_id: "job_20261224_060000_abcdef", task: "Đăng bài", trang_thai: "xong", giay: 3, so_lenh: 2, lenh_loi: 0, ket_qua: { ok: true, value: { a: 1 }, logs: [] } };
  const { text } = renderValue({ ...job, bai_da_dang: ["bài 1", "bài 2"], con_lai: 5 });
  assert.match(text, /bài 2/);
  assert.match(text, /con_lai: 5/);
});

test("script đã lưu bị hỏng: chỉ đúng dòng của nó, cả khi lỗi do tool báo", async t => {
  const { scripts, code } = await fixture(t, "claude-code");
  writeFileSync(join(scripts, "thu_hong.js"), "// thử\nconst a = {};\nconst b = 1;\nconst c = a.khong_co.map(x => x);\nreturn c;");
  writeFileSync(join(scripts, "thu_tool.js"), "// thử\nconst a = 1;\nawait tools.fs_read({path: 'D:/khong/co.txt'});");
  assert.match((await code("const x = 1;\nreturn await scripts.thu_hong({})")).text, /thu_hong(\.js)?\D{1,8}4/);
  assert.match((await code("return await scripts.thu_tool({})")).text, /thu_tool(\.js)?\D{1,8}3/);
});

test("lang py, ps bị cổng chặn: không đổ lỗi cho dòng đầu của script", async t => {
  const { code } = await fixture(t, "claude-code");
  const r = await code("import json\nprint(1)\nurl = 'https://vnpay.vn/pay'", { lang: "py" });
  assert.match(r.text, /PAYMENT|thanh toán/i);
  assert.doesNotMatch(r.text, /line 1: import json/);
});

test("bảng tính lớn: đọc được phần vừa mức và nói là còn thiếu, không hỏng cả lượt", async t => {
  const { root, code } = await fixture(t, "antigravity-client");
  const { default: ExcelJS } = await import("exceljs");
  const path = join(root, "so_cai.xlsx"), rows = 9_000, note = "Xuất kho gỗ sồi trắng làm tủ bếp cho khách hàng tại Bắc Ninh, đã đối chiếu với thủ kho ".repeat(16);
  const book = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path }), sheet = book.addWorksheet("So cai");
  for (let i = 1; i <= rows; i++) sheet.addRow([i, note]).commit();
  await book.commit();
  const r = await code(`const s = (await tools.office_read({path:${JSON.stringify(path)}})).sheets[0]; return [s.rows.length, s.rows[0][1], s.truncated ?? false, s.total_rows ?? s.rows.length].join(" ")`);
  assert.equal(r.failed, false, r.text);
  const [got, first, cut, total] = r.text.split("\n")[0].split(" ");
  assert.ok(Number(got) >= 500, got);
  assert.deepEqual([first, cut, total], ["1", "true", String(rows)]);
});

test("tool_describe nhận 40 tên thì phải trả đủ, hoặc nói tên nào chưa trả", async t => {
  const { call } = await fixture(t, "claude-code"), all = await fixture(t, "nhd-code-mode");
  const names = (await all.client.listTools()).tools.map(x => x.name).filter(n => /^(fs|office|web|docx|pdf)_/.test(n)).slice(0, 20);
  assert.equal(names.length, 20);
  const { text } = await call("tool_describe", { names });
  assert.deepEqual(names.filter(n => !text.includes(n)), []);
});

test("lang py xin quá trần giờ của code_run: Python phải dừng trước trần đó, để chữ đã in còn về tới AI", async t => {
  const { code, pythonArgs } = await fixture(t, "antigravity-client");
  const r = await code("print('chạy')", { lang: "py", timeout_ms: 1_200_000 });
  assert.equal(r.text, "chạy\n[exit 0]");
  assert.ok(pythonArgs[0].timeout_ms < 600_000, String(pythonArgs[0].timeout_ms));
});
