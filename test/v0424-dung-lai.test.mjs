// 0.42.4: script vừa chạy đạt thành lệnh dùng lại, không phải gõ lại mã.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { commandTip, habitOf, habitTip, noteRun, taskKey } from "../dist/code-run-habits.js";
import { pieces, reuseRun, scriptFromRun } from "../dist/code-run-reuse.js";
import { finishedScripts, rememberDone } from "../dist/code-run-recent.js";
import { listSavedScripts } from "../dist/code-run-scripts.js";
import { Store } from "../dist/db.js";
import { FileService } from "../dist/files.js";
import { createWorkstationMcp } from "../dist/mcp.js";
import { TerminalService } from "../dist/terminal.js";
import { createWorkstationRuntime } from "../dist/workstation-runtime.js";
import "./helpers/mcp-legacy.mjs";

const NOTE = "Điền phiếu giao hàng. Trả về số dòng.";
/** Chạy mã gốc và bản lưu với cùng giá trị: mọi lệnh gọi và kết quả phải giống hệt. */
async function trace(source, args) {
  const seen = [], tool = name => async a => { seen.push([name, a]); return { text: `${name}!`, rows: [1, 2, 3] }; };
  const tools = new Proxy({}, { get: (_t, name) => tool(name) }), w = { fill: tool("fill"), click: tool("click") };
  const run = new Function("tools", "w", "scripts", "given", `return (async (${args ? "args" : ""}) => {${source}\n})(given)`);
  return { value: await run(tools, w, { save: async () => assert.fail("bản lưu không được tự lưu lần nữa") }, args), seen };
}
async function same(code, tham_so, other) {
  const made = scriptFromRun(code, { ghi_chu: NOTE, tham_so });
  assert.deepEqual(await trace(made.source, tham_so), await trace(code), made.source);
  if (other) {
    const swapped = Object.entries(tham_so).reduce((text, [k, v]) => text.replaceAll(String(v), String(other[k])), code);
    assert.deepEqual(await trace(made.source, other), await trace(swapped), made.source);
  }
  return made;
}

test("cắt mã thành từng mẩu rồi nối lại thì đúng từng chữ", () => {
  const codes = [
    "const a = 'x\\'y', b = \"/*\"; // 'chú thích\nreturn a / b / 2",
    "return `a${b ? `c${d}` : { e: '}' }.e}f` + /['\"`/]/.test(x) + (4 / 2)",
    "/* ` */ const r = x.replace(/[/'\"]+/g, '').split('/'); return r",
    "const chưa_đóng = 'abc", "return `chưa đóng ${a", "/", "x = 1 / 2; y = 'a/b'; z = /a\\/b/i", "",
  ];
  for (const code of codes) assert.equal(pieces(code).map(p => p.s).join(""), code);
  const kinds = pieces("return `a${b ? `c${d}` : '}'}f` + /['`]/.test(x) + (4 / 2) + 'z' // '").filter(p => p.kind !== "code").map(p => [p.kind, p.s]);
  assert.deepEqual(kinds, [["template", "`a${"], ["template", "`c${"], ["template", "}`"], ["text", "'}'"], ["template", "}f`"], ["regex", "/['`]/"], ["text", "'z'"], ["comment", "// '"]]);
});

test("bản lưu làm đúng như bản đã chạy, và làm đúng với giá trị khác", async () => {
  const code = `const khach = 'Công ty A', luong = 40;
// 'Công ty A' trong chú thích thì để nguyên
await w.fill({ 'Khách': khach, "Công ty A": true, 'Ghi chú': "Giao cho Công ty A ngày 26/12/2026", 'Số': luong });
await tools.fs_read({ path: \`D:/don/\${khach}/Công ty A - phiếu.docx\` });
switch (khach) { case'Công ty A': await w.click('Lưu'); }
return { khach, dong: luong / 2 };`;
  const made = await same(code, { khach: "Công ty A", ngay: "26/12/2026", luong: 40 }, { khach: "Xưởng B", ngay: "02/01/2027", luong: 12 });
  assert.deepEqual(made.da_thay, { khach: 5, ngay: 1, luong: 1 });
  assert.deepEqual(made.trong_cau, ["Giao cho Công ty A ngày 26/12/2026", "/Công ty A - phiếu.docx"]);
  assert.equal(made.con_ghi_cung, undefined);
  assert.match(made.source, /^\/\/ Điền phiếu giao hàng\. Trả về số dòng\.\n\/\/ Tham số, kèm giá trị của lần chạy đạt: \{"khach":"Công ty A","ngay":"26\/12\/2026","luong":40\}\n/);
  assert.match(made.source, /\/\/ 'Công ty A' trong chú thích thì để nguyên/);
  await assert.rejects(trace(made.source, { khach: "X", luong: 1 }), /Thiếu tham số ngay/);
});

test("dấu nháy, dấu \\, số đứng đầu câu và tên trùng nhau", async () => {
  await same(String.raw`return ['Quán "Lá" \'99', "Quán \"Lá\" '99", ${"`Quán \"Lá\" '99`"}]`, { ten: `Quán "Lá" '99` });
  await same(String.raw`return ['D:\\Đơn\\Khách A\\1.docx', String.raw${"`D:\\Đơn\\Khách A\\2.docx`"}]`, { thu_muc: "D:\\Đơn\\Khách A" });
  await same(String.raw`const r = String.raw; return [r${"`D:\\Đơn\\Khách A\\2.docx`"}, r${"`a${1}\\Đơn\\Khách A`"}]`, { thu_muc: "Đơn\\Khách A" });
  // Xuống dòng, tab, mã \u và \x đứng ngay trước tên: "\nHoa" không phải là một chữ "nHoa".
  const letter = String.raw`return ['Kính gửi:\nHoa Mai\tHoa Mai', "Hoa\u0020Mai\x21", ${"`a\\nHoa Mai\\u{21}`"}, 'nối \
Hoa Mai']`;
  assert.deepEqual((await same(letter, { ten: "Hoa Mai" })).da_thay, { ten: 5 });
  await same(String.raw`return String.raw${"`\\\\may\\chung\\Hoa Mai\\${'x'}\\Hoa Mai`"}`, { ten: "Hoa Mai" });
  // Tham số là số: 12 + 'x' phải ra chữ.
  const made = scriptFromRun("return '2026 và 2026'", { ghi_chu: NOTE, tham_so: { nam: "2026" } });
  assert.equal((await trace(made.source, { nam: 2027 })).value, "2027 và 2027");
  // Tên dài thay trước tên ngắn; "Kho" trong "Khoa" không bị đụng.
  await same("return ['Công ty A Bình', 'Công ty A', 'Kho', 'Khoa', 'Kho 2']", { a: "Công ty A", b: "Công ty A Bình", kho: "Kho" });
  // Chữ ngắn chỉ thay khi cả chuỗi đúng bằng nó.
  assert.deepEqual(scriptFromRun("return ['A', 'Công ty A']", { ghi_chu: NOTE, tham_so: { a: "A" } }).da_thay, { a: 1 });
  // Script đã có biến args.
  await same("const args = { x: 1 }; await tools.python_run({ code: 'print(1)', args: { ten: 'Hoa Mai' } }); return args.x", { ten: "Hoa Mai" });
  await same("if ('Hoa Mai'in { 'Hoa Mai': 1 }) return'Hoa Mai'", { ten: "Hoa Mai" });
});

test("lệnh lưu và brain_start không nằm trong bản lưu", async () => {
  const code = `const [b, r] = await Promise.all([tools.brain_start({ yeu_cau: 'gửi cho Công ty A (gấp)' }).catch(() => null), tools.fs_read({ path: 'D:/Công ty A.txt' })]);
const kq = { chu: r.text }; await scripts.save('doc_phieu', { ghi_chu: 'x)', tham_so: { khach: 'Công ty A' }, thu_dat: kq }); return kq;`;
  const { source, da_thay } = scriptFromRun(code, { ghi_chu: NOTE, tham_so: { khach: "Công ty A" } });
  assert.deepEqual(da_thay, { khach: 1 });
  assert.deepEqual(await trace(source, { khach: "B" }), { value: { chu: "fs_read!" }, seen: [["fs_read", { path: "D:/B.txt" }]] });
});

test("từ chối khi không chắc, và nói rõ vì sao", () => {
  const make = (code, tham_so, ghi_chu = NOTE) => () => scriptFromRun(code, { ghi_chu, tham_so });
  assert.throws(make("return 1", {}, "ngắn"), /Thiếu ghi_chu/);
  assert.throws(make("return 'a'", { x: "Công ty B" }), /Không thấy "Công ty B" \(tham_so\.x\)/);
  assert.throws(make("return [5, 5]", { x: 5 }), /nằm ở 2 chỗ/);
  // Thay được một chỗ mà chỗ khác còn chữ cũ thì lần sau làm nửa khách này nửa khách kia.
  assert.throws(make("return ['Hoa Mai', /Hoa Mai/.test(y)]", { x: "Hoa Mai" }), /còn nằm ở \/Hoa Mai\//);
  assert.throws(make(String.raw`return ['D:\\Khách A\\1.docx', 'D:/Khách A/2.docx']`, { x: "D:\\Khách A" }), /còn nằm ở D:\/Khách A/);
  assert.throws(make("return ['D:/Khách A/1.docx', String.raw`open(\"D:\\\\Khách A\\\\2.docx\")`]", { x: "D:/Khách A" }), /còn nằm ở open/);
  assert.throws(make("return 1", { "tên": 1 }), /Tên tham số/);
  assert.throws(make("return true", { x: true }), /Không rõ true nào trong script là tham_so\.x\..*const cùng tên/);
  assert.throws(make("return 1", { x: null }), /phải là chữ, số hoặc true\/false/);
  assert.throws(make(String.raw`return ['26/12/2026', /26\/12\/2026/.test(y)]`, { x: "26/12/2026" }), /còn nằm ở/);
  // Dính liền chữ khác thì để nguyên, nhưng phải kể ra.
  assert.deepEqual(scriptFromRun("return ['Công ty A', 'Công ty An', `Công ty Ba`, 40, '40 cái', '140']", { ghi_chu: NOTE, tham_so: { x: "Công ty A", so: 40 } }).de_nguyen, ["Công ty An", "40 cái"]);
  assert.deepEqual(scriptFromRun("return ['26/12/2026', '2026-12-26', 'Đơn 1.250']", { ghi_chu: NOTE, tham_so: { ngay: "26/12/2026" } }).con_ghi_cung, ["2026-12-26"]);
});

test("ô tích, số và chữ ngắn có mặt khắp nơi trong mã thì nhận ra nhờ nhãn đứng trước nó", async () => {
  // Mã Antigravity viết thật trong lượt đo ngày 26/12/2026, điền hai lần vì sợ ứng dụng không nhận kiểu ngày.
  const code = `const w2 = 2, discard = true;
try { await w.fill({ 'Tên khách': 'Cô Hạnh', 'Số lượng': '5', 'Đơn giá': 2350000, 'Có lắp đặt': true, 'Gấp': true, 'Tầng': 5 }); }
catch { await w.fill({ 'Tên khách': 'Cô Hạnh', 'Số lượng': '5', 'Đơn giá': 2350000, 'Có lắp đặt' : true, 'Tầng': 5 }); }
return [5, true, { discard: true, w2 }];`;
  const made = await same(code, { khach: "Cô Hạnh", so_luong: "5", lap_dat: true, don_gia: 2350000, uu_tien: "Gấp" });
  assert.deepEqual(made.da_thay, { khach: 2, so_luong: 2, lap_dat: 2, don_gia: 2, uu_tien: 1 });
  assert.match(made.source, /'Số lượng': args\.so_luong, 'Đơn giá': args\.don_gia, 'Có lắp đặt': args\.lap_dat, \[args\.uu_tien\]: true, 'Tầng': 5 /);
  assert.match(made.source, /return \[5, true, \{ discard: true, w2 \}\]/);
  // Giá trị false, số viết thành chữ, tên viết liền kiểu coLapDat, biến cùng tên, tên trường không có dấu nháy.
  const seen = (await trace(made.source, { khach: "B", so_luong: 7, lap_dat: false, don_gia: 1, uu_tien: "Thường" })).seen[0][1];
  assert.deepEqual(seen, { "Tên khách": "B", "Số lượng": 7, "Đơn giá": 1, "Có lắp đặt": false, "Thường": true, "Tầng": 5 });
  assert.deepEqual((await same("const ghim = true, n = 3; return [ghim, { conHang: false, so_luong: '12' }, true, n === 3, 3]", { ghim: true, con_hang: false, soLuong: 12, n: 3 })).da_thay, { ghim: 1, con_hang: 1, soLuong: 1, n: 1 });
  assert.deepEqual((await same("return ['2350000', 'x']", { gia: 2350000 })).da_thay, { gia: 1 });
  assert.deepEqual((await same("return [2350000, 'x']", { gia: "2350000" })).da_thay, { gia: 1 });
  // Không chắc thì nói nó đang nằm cạnh những nhãn nào, để lần gọi sau đặt tên cho đúng.
  const make = (text, tham_so) => () => scriptFromRun(text, { ghi_chu: NOTE, tham_so });
  assert.throws(make("await w.fill({ 'Có lắp đặt': true, 'Ghim': true })", { x: true }), /cạnh: "Có lắp đặt", "Ghim"\. Đặt tên tham số theo đúng nhãn/);
  assert.throws(make("await w.fill({ 'Ngày giao': true, 'Ngày lắp': true })", { ngay: true }), /cạnh: "Ngày giao", "Ngày lắp"/);
  assert.throws(make("return { a: 5, b: 5 }", { x: 5 }), /nằm ở 2 chỗ.*cạnh: "a", "b"/);
  assert.throws(make("return { 'Còn hàng': true }", { con_hang: false }), /Không rõ false nào/);
});

test("không gõ lại mã: lấy script chạy đạt gần nhất có đủ giá trị, bỏ qua lượt kiểm chạy sau nó", () => {
  const now = Date.now();
  const add = (code, { ok = true, lang, calls = ["fs_read"], value = { n: 3 } } = {}) => rememberDone("chat-luu", { code, lang }, { ok, value, calls: calls.map(name => ({ name })) }, now);
  add("return 'Công ty A' + (await tools.fs_read({path:'D:/a'})).text");
  add("return 'hỏng Công ty A'", { ok: false });
  add("print('Công ty A')", { lang: "py" });
  add("return 'Công ty A chờ'", { calls: ["code_job_wait"] });
  add("return (await tools.fs_stat({path:'D:/b'})).size", { value: { ok: false, dong: "x".repeat(5000) } });
  const done = finishedScripts("chat-luu", now);
  assert.deepEqual(done.map(d => d.code.slice(0, 20)), ["return (await tools.", "return 'Công ty A' +"]);
  const made = reuseRun({ ghi_chu: NOTE, tham_so: { khach: "Công ty A" } }, "scripts.save(...)", done);
  assert.match(made.source, /args\.khach \+ \(await/);
  assert.match(made.lay_tu, /^lượt \d\d:\d\d, \d+ ký tự: return 'Công ty A'/);
  assert.deepEqual(made.thu_dat, { n: 3 });
  assert.throws(() => reuseRun({ ghi_chu: NOTE, tham_so: { khach: "Công ty Z" } }, "", done), /Không thấy "Công ty Z"/);
  assert.throws(() => reuseRun({ ghi_chu: NOTE }, "", []), /Chưa có script JavaScript nào chạy đạt/);
  assert.throws(() => reuseRun({ ghi_chu: NOTE }, "", [{ luc: new Date(now).toISOString(), code: "return", value: null }]), /không trả về gì/);
  // Kết quả dài được rút gọn nhưng vẫn còn trường nói rằng không đạt.
  assert.equal(done[0].value.ok, false);
  assert.ok(JSON.stringify(done[0].value).length < 2500);
  assert.deepEqual(finishedScripts("chat-luu", now + 3_700_000), []);
});

/** Harness thật với một AI đọc chữ thuần, như Claude Code. */
async function harness(t, khach = "claude-code", kho = []) {
  const dir = mkdtempSync(join(tmpdir(), "dung-lai-")), at = name => join(dir, name);
  for (const name of ["backups", "scripts", "don"]) mkdirSync(at(name));
  for (const ten of kho) writeFileSync(at(`scripts/${ten}.js`), "// Lập phiếu\nreturn 1");
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [dir], intakeRoots: [], dataDir: dir, backupDir: at("backups"), writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST", accessMode: { mode: "open", credentialGuard: true }, codeScriptsDir: at("scripts") };
  const store = new Store(at("test.sqlite")), files = new FileService(config, store), d = {};
  const runtime = { ...Object.fromEntries("office skills screen projects documents desktop intake pdf desktopIntake browser".split(" ").map(name => [name, d])), config, store, files, terminal: new TerminalService(config, store, files) };
  const server = createWorkstationMcp(createWorkstationRuntime(runtime), { agent: khach });
  const [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name: khach, version: "1.0.0" });
  await server.connect(b); await client.connect(a);
  t.after(async () => { await client.close(); await server.close(); store.db.close(); });
  for (const [khach, tien] of [["Công ty A", 5], ["Xưởng B", 7]]) writeFileSync(at(`don/${khach}.txt`), `Khách: ${khach}\nTiền: ${tien} triệu`);
  const run = async (code, task) => { const r = await client.callTool({ name: "code_run", arguments: { code, task } }); return { hong: r.isError === true, chu: r.content.map(c => c.text).join("\n") }; };
  const moTa = async () => (await client.listTools()).tools.find(x => x.name === "code_run").description;
  return { store, at, run, moTa, don: at("don").replace(/\\/g, "/") };
}

test("qua Harness thật: chạy đạt, lưu bằng một câu, lần sau một câu gọi", async t => {
  const { at, run, don } = await harness(t), viec = "Lập phiếu giao hàng thử";
  const lam = `const khach = 'Công ty A';
const r = await tools.fs_read({ path: \`${don}/\${khach}.txt\` });
return { khach, tien: Number(/Tiền: (\\d+)/.exec(r.text)[1]) };`;
  assert.match((await run(lam, viec)).chu, /tien: 5/);
  // Lượt kiểm chen vào giữa không làm lưu nhầm.
  await run(`return (await tools.fs_list({ path: '${don}' })).entries.length`, viec);
  const luu = await run(`return await scripts.save('phieu_giao', { ghi_chu: 'Đọc phiếu giao của một khách. Trả về khách và số tiền.', tham_so: { khach: 'Công ty A' } })`, viec);
  assert.equal(luu.hong, false, luu.chu);
  for (const co of ['goi: scripts.phieu_giao({"khach":"Công ty A"})', 'da_thay: {"khach":1}', "const khach = 'Công ty A';"]) assert.ok(luu.chu.includes(co), `${co} không có trong ${luu.chu}`);
  const tep = readFileSync(at("scripts/phieu_giao.js"), "utf8");
  assert.match(tep, /^\/\/ Đọc phiếu giao của một khách[^\n]*\n\/\/ Tham số[^\n]*\n\/\/ Chạy thử đạt \d\d:\d\d \d{4}-\d\d-\d\d: \{"khach":"Công ty A","tien":5\}\n/);
  assert.match((await run("return await scripts.phieu_giao({ khach: 'Xưởng B' })", viec)).chu, /tien: 7/);
  assert.match((await run("return await scripts.phieu_giao({})", viec)).chu, /Thiếu tham số khach/);
});

test("qua Harness thật: lưu ngay trong script đang chạy, và không nhận hàm", async t => {
  const { at, run, don } = await harness(t), viec = "Đếm phiếu giao hàng thử";
  const r = await run(`const ds = await tools.fs_list({ path: '${don}' }), kq = { so: ds.entries.length };
await scripts.save('dem_phieu', { ghi_chu: 'Đếm số phiếu trong một thư mục. Trả về so.', tham_so: { thu_muc: '${don}' }, thu_dat: kq });
return kq;`, viec);
  assert.match(r.chu, /so: 2/);
  assert.doesNotMatch(readFileSync(at("scripts/dem_phieu.js"), "utf8"), /scripts\.save/);
  mkdirSync(at("trong"));
  assert.match((await run(`return await scripts.dem_phieu({ thu_muc: ${JSON.stringify(at("trong"))} })`, viec)).chu, /so: 0/);
  const ham = await run("const x = 1; return await scripts.save('ham_sai', async args => args.n + x, { thu_dat: 'x' })", viec);
  assert.match(ham.chu, /Không nhận hàm/);
  assert.equal(existsSync(at("scripts/ham_sai.js")), false);
});

test("mô tả code_run: ứng dụng nhận trọn mô tả thì thấy đủ tên script và cách lưu, Claude Code thì giữ dưới mức cắt", async t => {
  const kho = Array.from({ length: 30 }, (_, i) => `viec_hang_ngay_${String(i + 1).padStart(2, "0")}`);
  const claude = await (await harness(t, "claude-code", kho)).moTa(), antigravity = await (await harness(t, "antigravity-client", kho)).moTa();
  assert.ok(claude.length <= 2_048, String(claude.length));
  assert.match(claude, /viec_hang_ngay_01, .*…\.$/);
  assert.doesNotMatch(claude, /viec_hang_ngay_30|scripts\.save/);
  assert.match(antigravity, /viec_hang_ngay_01, .*viec_hang_ngay_30\. /);
  assert.match(antigravity, /scripts\.save\('ten_viec', \{ghi_chu:.*tham_so:/);
  assert.match(await (await harness(t, "antigravity-client")).moTa(), /blocked\. A job that comes back/);
});

const DAY = 86_400_000;
test("nhớ việc lặp lại: gộp tên theo chữ, tách theo ngày, lấy luôn từ sổ cũ", t => {
  const db = new DatabaseSync(":memory:"), now = Date.parse("2026-12-26T05:00:00Z");
  t.after(() => db.close());
  db.exec("CREATE TABLE audit(id INTEGER PRIMARY KEY, at TEXT, action TEXT, status TEXT, detail TEXT)");
  const ghi = (days, detail, action = "code_run") => db.prepare("INSERT INTO audit(at,action,status,detail) VALUES(?,?,?,?)").run(new Date(now - days * DAY).toISOString(), action, "ok", typeof detail === "string" ? detail : JSON.stringify(detail));
  for (const days of [1, 2, 2, 5]) ghi(days, { task: `Rà Fanpage ngày ${days}`, code: "return 1" });
  ghi(3, { task: "Rà fanpage ngày", code: "await scripts.save('x', {}); await scripts.list('a'); return await scripts.ra_khach({})" });
  ghi(2, "không phải JSON"); ghi(2, { task: "Rà fanpage ngày" }, "fs_read"); ghi(1, { code: "return 1" });
  assert.equal(taskKey("Rà Fanpage 25/12"), taskKey("rà fanpage 26/12"));
  assert.deepEqual(habitOf(db, "rà fanpage ngày 26", now), { days: 4, runs: 5, scripts: ["ra_khach"] });
  noteRun(db, "Rà fanpage ngày tối", ["tra_loi", "_phan_chung"], now);
  noteRun(db, "Thử", ["bo_qua"], now);
  // Hôm nay chưa tính vào số ngày đã làm, nhưng script vừa dùng thì kể. Tên thêm một chữ vẫn là việc ấy; tên chung hai chữ đầu thì không.
  assert.deepEqual(habitOf(db, "Rà fanpage ngày", now), { days: 4, runs: 5, scripts: ["tra_loi", "ra_khach"] });
  assert.deepEqual(habitOf(db, "Rà fanpage ngày tối", now), { days: 4, runs: 5, scripts: ["tra_loi", "ra_khach"] });
  assert.deepEqual(habitOf(db, "Rà fanpage", now), { days: 0, runs: 0, scripts: [] });
  assert.deepEqual(habitOf(db, "Rà fanpage tháng", now), { days: 0, runs: 0, scripts: [] });
  assert.deepEqual(habitOf(db, "", now), { days: 0, runs: 0, scripts: [] });
  // Cùng một việc mà AI đặt tên hơi khác: chỉ mượn tên script, không cộng số ngày.
  noteRun(db, "Tìm khách nhóm Facebook sáng", ["tim_khach"], now - DAY);
  assert.deepEqual(habitOf(db, "Tìm khách nhóm Facebook tối", now), { days: 0, runs: 0, scripts: ["tim_khach"] });
  for (const khac of ["Tìm khách", "Đăng nhóm Facebook sáng", "Đăng bài lên Facebook", "Tìm hiểu quảng cáo Facebook"]) assert.deepEqual(habitOf(db, khac, now).scripts, [], khac);
});

test("mách đúng lúc: có script đã dùng thì chỉ ra kèm cách gọi, việc lặp lại nhiều ngày thì nhắc lưu, mỗi câu một lần", async t => {
  const db = new DatabaseSync(":memory:"), now = Date.parse("2026-12-26T05:00:00Z"), scripts = mkdtempSync(join(tmpdir(), "kho-")), viec = "Xuất phiếu giao hôm nay";
  t.after(() => db.close());
  const dai = { code: `return ${"1+".repeat(400)}1`, task: viec }, ngan = { code: "return 1", task: viec }, run = { ok: true, callCount: 4, calls: [] };
  const mach = (chat, input, r = run) => habitTip(db, chat, input, r, now), lenh = (chat, input, r = run) => commandTip(db, scripts, chat, input, r, now);
  assert.equal(mach("a", dai), null);
  for (const days of [1, 2]) for (let i = 0; i < 5; i++) noteRun(db, viec, [], now - days * DAY);
  assert.equal(mach("a", ngan), null, "script ngắn thì không nhắc lưu");
  assert.equal(mach("a", dai, { ...run, ok: false }), null);
  assert.equal(mach("a", { ...dai, code: `${dai.code}; await scripts.save('x', {})` }), null);
  assert.match(mach("a", dai), /2 earlier days \(10 scripts\).*scripts\.save\('ten_viec', \{ghi_chu:/);
  assert.equal(mach("a", dai), null);
  noteRun(db, viec, ["phieu_giao"], now - DAY);
  assert.equal(await lenh("b", ngan), null, "script không còn trong kho thì không chỉ");
  writeFileSync(join(scripts, "phieu_giao.js"), '// Lập phiếu giao. Trả về số tiền.\n// Tham số, kèm giá trị của lần chạy đạt: {"khach":"A"}\nreturn 1');
  assert.equal(await lenh("b", { ...ngan, code: "return await scripts.phieu_giao({})" }), null, "đang dùng rồi");
  // Lượt đầu hỏng cũng nói, để lượt sau gọi luôn.
  assert.equal(await lenh("b", ngan, { ok: false, callCount: 1, calls: [] }), 'This task has used a saved script before, phieu_giao: do not write that part again. Call it: scripts.phieu_giao({"khach":"A"}). Lập phiếu giao. Trả về số tiền.');
  assert.equal(await lenh("b", ngan), null);
  // Script vừa chạy đã liệt kê kho và thấy đủ ghi chú thì chỉ nói tên. Dùng nhiều script thì kể cả những cái khác.
  writeFileSync(join(scripts, "gui_phieu.js"), "// Gửi phiếu\nreturn 1"); noteRun(db, viec, ["gui_phieu"], now - 2 * DAY);
  assert.equal(await lenh("c", { ...ngan, code: "return await scripts.list('phieu')" }, { ...run, value: [{ name: "phieu_giao", notes: "Lập phiếu giao. Trả về số tiền." }] }),
    "This task has used a saved script before, phieu_giao: do not write that part again. Call it: scripts.phieu_giao(…). Also used: gui_phieu (scripts.list('name') tells how).");
  assert.match(mach("b", dai), /earlier days/);
  assert.equal(mach("b", dai), null);
});

test("scripts.list: khớp trọn chữ đứng trước, cách gọi đứng riêng, script khớp nhất mới kèm đủ ghi chú", async () => {
  const kho = mkdtempSync(join(tmpdir(), "kho-")), dai = "Mô tả dài. ".repeat(60);
  const them = (ten, ghi_chu, tham_so) => writeFileSync(join(kho, `${ten}.js`), `// ${ghi_chu}\n${tham_so ? `// Tham số, kèm giá trị của lần chạy đạt: ${JSON.stringify(tham_so)}\n` : ""}// Chạy thử đạt 10:00 2026-12-26: {"n":1}\nreturn 1`);
  them("xoa_don", dai, { khach: "Công ty A", lap_dat: true }); them("nhap_kho", "Nhập một đơn hàng vào kho."); them("chuyen_ve_nhap", "Chọn dòng rồi đóng lại."); them("tim_khach", "Tìm khách.");
  const ten = async (q) => (await listSavedScripts(kho, q)).map((s) => s.name);
  // "don" cũng nằm trong "dòng" và "đóng": đã có script mang đúng chữ "đơn" thì thôi những cái ấy.
  assert.deepEqual(await ten("đơn"), ["xoa_don", "nhap_kho"]);
  assert.deepEqual(await ten("don"), ["xoa_don", "nhap_kho"]);
  assert.deepEqual(await ten("don kho"), ["nhap_kho"]);
  assert.deepEqual(await ten("nhap"), ["chuyen_ve_nhap", "nhap_kho"]);
  assert.deepEqual(await ten("dòn"), ["xoa_don", "nhap_kho"]);
  assert.deepEqual(await ten("đón"), ["xoa_don", "nhap_kho"]);
  assert.deepEqual(await ten("khac"), ["tim_khach", "xoa_don"], "chỉ có một mẩu chữ khớp thì vẫn kể, trong tên tham số cũng tính");
  assert.deepEqual(await ten("cong"), await ten("zzz"), "giá trị của lần chạy cũ không phải từ khóa");
  // Câu dài không script nào có đủ chữ: kể những cái có vài chữ, nhiều chữ đứng trước. Không khớp gì thì cả kho.
  assert.deepEqual(await ten("nhập đơn hàng cho ứng dụng mới"), ["nhap_kho", "chuyen_ve_nhap", "xoa_don"]);
  assert.equal((await ten("zzz")).length, 4);
  const [dau] = await listSavedScripts(kho, "xoa_don");
  assert.equal(dau.goi, 'scripts.xoa_don({"khach":"Công ty A","lap_dat":true})');
  assert.doesNotMatch(dau.notes, /Tham số, kèm/);
  // Nhiều script ghi chú dài: những cái đầu đủ chữ, phần còn lại ngắn và nói cách xem đủ.
  for (let i = 1; i <= 8; i++) them(`dai_${i}`, `Việc số ${i}. ${dai}`, { n: i });
  const nhieu = await listSavedScripts(kho, "viec so");
  assert.equal(nhieu.length, 8);
  assert.deepEqual(nhieu.map((s) => s.notes.length > 600), [true, true, true, false, false, false, false, false]);
  assert.match(nhieu[3].notes, /…\s\(đủ: scripts\.list\('dai_4'\)\)$/);
  assert.match(nhieu[4].notes, /^Việc số 5\. .*…$/);
  assert.ok(JSON.stringify(nhieu).length < 4_000, String(JSON.stringify(nhieu).length));
});
