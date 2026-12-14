import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { Store } from "../dist/db.js";
import { DeviceTools } from "../dist/device-tools.js";
import { FileService } from "../dist/files.js";
import { duplexPasses } from "../dist/print-duplex.js";
import { TerminalService } from "../dist/terminal.js";

const PY = process.env.NHD_DOC_PYTHON || join(process.env.LOCALAPPDATA ?? "", "Programs", "Python", "Python312", "python.exe");
const python = { skip: existsSync(PY) ? false : "needs Python 3.12 with PyMuPDF" };
const py = (code, ...args) => execFileSync(PY, ["-X", "utf8", "-I", "-c", code, ...args], { encoding: "utf8", windowsHide: true });
// argv: out, pages, then the numbers of the blank pages
const PDF = `
import sys,fitz
d=fitz.open(); blank=[int(x) for x in sys.argv[3:]]
for i in range(int(sys.argv[2])):
    p=d.new_page(width=595.3,height=841.9)
    if i+1 not in blank: p.insert_text((90,90),f'Trang {i+1}')
d.save(sys.argv[1])`;
const READ = `
import sys,fitz,json
print(json.dumps([p.get_text().strip() for p in fitz.open(sys.argv[1])]))`;
const sha = data => createHash("sha256").update(data).digest("hex");
const code = expected => error => { assert.equal(error.code, expected, error.message); return true; };

function fixture(deps = {}, over = {}) {
  const dir = mkdtempSync(join(tmpdir(), "device-tools-")), root = join(dir, "Hồ sơ có dấu"), tempDir = join(dir, "tmp"), backupDir = join(dir, "backups");
  for (const path of [root, tempDir, backupDir]) mkdirSync(path);
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [dir], intakeRoots: [], dataDir: join(dir, "data"), tempDir, backupDir,
    writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, desktopEnabled: true, browserEnabled: true, visualDesktopEnabled: true, intakeEnabled: true, ocrEnabled: true,
    disabledSkills: [], tunnelEnabled: false, tunnelMode: "quick", namedTunnelName: "", namedTunnelConfig: "", publicHostname: "", emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST",
    cloudflaredPath: "cloudflared.exe", accessMode: { mode: "open", credentialGuard: true }, ...over };
  mkdirSync(config.dataDir);
  const store = new Store(join(dir, "test.sqlite")), files = new FileService(config, store), terminal = new TerminalService(config, store, files);
  return { dir, root, terminal, tools: new DeviceTools(config, files, terminal, deps) };
}
const online = { printer: "P", online: true, jobs: [] };

test("the pages of each pass put every sheet back to back", () => {
  assert.deepEqual(duplexPasses(4), { mode: "even", sheets: 2, passes: [{ pass: 1, side: "front", pages: [1, 3] }, { pass: 2, side: "back", pages: [4, 2] }] });
  assert.deepEqual(duplexPasses(5), { mode: "optimal", sheets: 3, passes: [{ pass: 1, side: "front", pages: [5, 1, 3] }, { pass: 2, side: "back", pages: [4, 2] }] });
  assert.deepEqual(duplexPasses(5, "standard").passes.map(p => p.pages), [[1, 3], [4, 2], [5]]);
  assert.equal(duplexPasses(27).sheets, 14);
  // The sheet printed last is pulled first on pass 2, so pairing pass 2 with the reversed fronts must give n, n+1.
  for (let n = 2; n <= 41; n++) for (const mode of ["standard", "optimal"]) for (const copies of [1, 3]) {
    const { passes, sheets } = duplexPasses(n, mode, copies), fronts = [...passes[0].pages].reverse(), backs = passes[1].pages;
    backs.forEach((page, i) => assert.equal(page, fronts[i] + 1, `${n} ${mode} ${copies}`));
    const all = passes.flatMap(p => p.pages).sort((a, b) => a - b);
    assert.deepEqual(all, Array.from({ length: n }, (_, i) => Array(copies).fill(i + 1)).flat());
    assert.equal(sheets, Math.ceil(n / 2) * copies);
  }
});

test("a print pass goes out once, in order, and only when the printer answers", python, async () => {
  const sent = []; let reply = { ok: false, error_code: "PRINTER_OFFLINE", ...online, online: false };
  const { root, tools } = fixture({ runPrinter: async request => { sent.push(request); return reply; } });
  const path = join(root, "Điều lệ .pdf"); py(PDF, path, "5");
  const plan = await tools.duplexPlan({ path, mode: "optimal" });
  assert.equal(plan.paper_sheets, 3); assert.equal(plan.passes.length, 2);
  assert.deepEqual(JSON.parse(py(READ, plan.passes[0].file)), ["Trang 5", "Trang 1", "Trang 3"]);
  assert.deepEqual(JSON.parse(py(READ, plan.passes[1].file)), ["Trang 4", "Trang 2"]);
  assert.equal(sent.length, 0, "planning sends nothing");

  const pass = (n, again) => tools.printPass({ plan_id: plan.plan_id, pass: n, again });
  await assert.rejects(pass(2), code("PASS_ORDER"));
  await assert.rejects(pass(1), code("PRINTER_OFFLINE"));
  reply = { ok: true, job_id: 7 };
  const first = await pass(1);
  assert.equal(first.job_id, 7); assert.match(first.tell_user, /giữ nguyên úp/);
  await assert.rejects(pass(1), code("PASS_ALREADY_SENT"));
  reply = { ok: false, error_code: "PRINT_NOT_QUEUED" };
  await assert.rejects(pass(2), code("PRINT_NOT_QUEUED"));
  await assert.rejects(pass(2), code("PASS_ALREADY_SENT"));
  reply = { ok: true, job_id: 8 };
  assert.equal((await pass(2, true)).job_id, 8);
  await assert.rejects(pass(3), code("PASS_NOT_FOUND"));
  await assert.rejects(tools.printPass({ plan_id: "../x", pass: 1 }), code("PLAN_NOT_FOUND"));

  reply = { ok: true, ...online, removed: [8] };
  await tools.printerStatus({ clear_mine: true });
  assert.deepEqual(sent.at(-1).jobs.map(job => job.id), [7, 8], "only jobs of its own plans");
});

test("two calls for the same pass cannot both reach the printer", python, async () => {
  let count = 0;
  const { root, tools } = fixture({ runPrinter: async () => { count++; await new Promise(done => setTimeout(done, 50)); return { ok: true, job_id: 1 }; } });
  const path = join(root, "a.pdf"); py(PDF, path, "2");
  const { plan_id } = await tools.duplexPlan({ path });
  const results = await Promise.allSettled([tools.printPass({ plan_id, pass: 1 }), tools.printPass({ plan_id, pass: 1 })]);
  assert.equal(count, 1);
  assert.equal(results.filter(r => r.status === "rejected")[0].reason.code, "PRINTER_BUSY");
});

test("blank pages stop the plan in the middle and are dropped at the end", python, async () => {
  const { root, tools } = fixture(), middle = join(root, "giữa.pdf"), end = join(root, "cuối.pdf");
  py(PDF, middle, "6", "3"); py(PDF, end, "5", "5");
  await assert.rejects(tools.duplexPlan({ path: middle }), error => { assert.deepEqual(error.extra?.blank_pages ?? error.blank_pages, [3]); return code("BLANK_PAGES")(error); });
  const plan = await tools.duplexPlan({ path: end });
  assert.equal(plan.page_count, 4); assert.match(plan.warnings[0], /trang trắng ở cuối/);
  const trial = await tools.duplexPlan({ path: end, test_sheets: 1 });
  assert.equal(trial.paper_sheets, 1); assert.match(trial.passes[0].file, /thu_/);
});

test("a file leaves the inbox only after its copy was checked", async () => {
  const { root, tools } = fixture(), name = "Thư mời họp.docx";
  assert.equal((await tools.inboxList()).count, 0);
  writeFileSync(join(tools.inboxDir, name.normalize("NFD")), "một");
  assert.deepEqual((await tools.inboxList()).files.map(f => f.name), [name]);
  const taken = await tools.inboxTake({ name, dest: join(root, "Mới", "/") });
  assert.equal(taken.path, join(root, "Mới", name)); assert.equal(taken.sha256, sha("một"));
  assert.equal((await tools.inboxList()).count, 0);
  writeFileSync(join(tools.inboxDir, name), "hai");
  const second = await tools.inboxTake({ name, dest: join(root, "Mới") });
  assert.equal(basename(second.path), "Thư mời họp_v2.docx");
  assert.equal(readFileSync(taken.path, "utf8"), "một");
  await assert.rejects(tools.inboxTake({ name, dest: root }), code("FILE_NOT_FOUND"));
  await assert.rejects(tools.inboxTake({ name: "..\\test.sqlite", dest: root }), code("INVALID_REQUEST"));
  writeFileSync(join(tools.inboxDir, name), "ba");
  await assert.rejects(tools.inboxTake({ name, dest: "C:\\Windows\\Temp\\" }));
  assert.equal((await tools.inboxList()).count, 1);
});

test("a download keeps a real file and nothing else", async t => {
  const body = Buffer.from("nội dung tệp");
  const server = createServer((req, res) => {
    if (req.url === "/page.docx") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<html>");
    if (req.url === "/none.pdf") return res.writeHead(404).end();
    if (req.url === "/go") return res.writeHead(302, { location: "/B%C3%A1o%20c%C3%A1o.pdf" }).end();
    if (req.url === "/big.pdf") { res.writeHead(200, { "content-type": "application/pdf" }); res.write(Buffer.alloc(800)); return res.end(Buffer.alloc(800)); }
    return res.writeHead(200, { "content-type": "application/pdf" }).end(body);
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise(done => server.close(done)));
  const at = path => `http://127.0.0.1:${server.address().port}${path}`;
  const { root, tools } = fixture({ isAllowedAddress: address => address === "127.0.0.1", maxBytes: 1_000 });

  const got = await tools.fetchUrl({ url: at("/go"), dest: root, sha256: sha(body).toUpperCase() });
  assert.equal(got.path, join(root, "Báo cáo.pdf")); assert.deepEqual(readFileSync(got.path), body); assert.equal(got.sha256, sha(body));
  await assert.rejects(tools.fetchUrl({ url: at("/page.docx"), dest: root }), code("FETCH_GOT_PAGE"));
  await assert.rejects(tools.fetchUrl({ url: at("/none.pdf"), dest: root }), code("FETCH_HTTP"));
  await assert.rejects(tools.fetchUrl({ url: at("/big.pdf"), dest: root }), code("FETCH_TOO_LARGE"));
  await assert.rejects(tools.fetchUrl({ url: at("/a.pdf"), dest: root, sha256: "0".repeat(64) }), code("SHA256_MISMATCH"));
  await assert.rejects(tools.fetchUrl({ url: at("/setup.exe"), dest: join(root, "x.pdf") }), code("FILE_KIND"));
  await assert.rejects(tools.fetchUrl({ url: at("/a.pdf"), dest: join(root, "x.ps1") }), code("FILE_KIND"));
  assert.deepEqual(readdirSync(root), ["Báo cáo.pdf"], "no partial file is left");
  await assert.rejects(fixture().tools.fetchUrl({ url: at("/a.pdf"), dest: root }), code("FETCH_FAILED"));
});

test("ps_script_run passes arguments untouched and reports the exit code", async () => {
  const { root, tools } = fixture(), path = join(root, "Chạy thử.ps1");
  const args = ["Kế hoạch HTX 2026", "it's", "‘cong’", "$HOME;exit 9", "a \"b\" c", ""];
  writeFileSync(path, "param([string]$Ten,[switch]$Nhanh)\n[Console]::Out.Write((ConvertTo-Json -Compress @{ten=$Ten;nhanh=[bool]$Nhanh;con=@($args);goc=$PSScriptRoot}))\n", "utf8");
  for (const value of args.slice(0, 5)) {
    const run = await tools.psScript({ path, args: ["-Ten", value, "-Nhanh"] });
    assert.equal(run.ok, true, run.stderr);
    const seen = JSON.parse(run.stdout);
    assert.equal(seen.ten, value); assert.equal(seen.nhanh, true); assert.equal(seen.goc, root);
  }
  const exits = async (text, expected) => { writeFileSync(path, text, "utf8"); const run = await tools.psScript({ path }); assert.equal(run.exit_code, expected, JSON.stringify(run)); return run; };
  assert.equal((await exits("Write-Output 'xong'\nexit 3", 3)).error_code, "SCRIPT_FAILED");
  assert.equal((await exits("Write-Output 'Tiếng Việt'", 0)).stdout.trim(), "Tiếng Việt");
  const broken = await exits("Write-Output 'a'\nif (1 { 'b' }", 87);
  assert.equal(broken.error_code, "SCRIPT_SYNTAX", JSON.stringify(broken)); assert.match(broken.error_message, /line 2/);
  await assert.rejects(tools.psScript({ path: join(root, "mất.ps1") }), code("FILE_NOT_FOUND"));
  writeFileSync(path + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n");
  await assert.rejects(tools.psScript({ path }), code("SCRIPT_DOWNLOADED"));
});

test("ps_script_run stops at its timeout, and in the background writes a log", async () => {
  const { root, tools } = fixture(), path = join(root, "lâu.ps1");
  writeFileSync(path, "Write-Output 'bắt đầu'\nStart-Sleep 30", "utf8");
  const slow = await tools.psScript({ path, timeout_s: 3 });
  assert.equal(slow.ok, false); assert.equal(slow.error_code, "SCRIPT_TIMEOUT");
  writeFileSync(path, "Write-Output 'bắt đầu'\nStart-Sleep 1\nWrite-Output 'kết thúc'\nexit 4", "utf8");
  const run = await tools.psScript({ path, background: true });
  assert.equal(run.status, "running"); assert.ok(run.run_id && run.log);
  for (let i = 0; i < 60 && !/\[xong\]/.test(existsSync(run.log) ? readFileSync(run.log, "utf8") : ""); i++) await new Promise(done => setTimeout(done, 250));
  const log = readFileSync(run.log, "utf8");
  assert.match(log, /bắt đầu[\s\S]*kết thúc[\s\S]*\[xong\] mã thoát 4/);
});

test("the payment rule still looks inside a .ps1 file", async () => {
  const { root, tools } = fixture(), path = join(root, "x.ps1");
  writeFileSync(path, "Start-Process 'https://vcbdigibank.vietcombank.com.vn/'", "utf8");
  await assert.rejects(tools.psScript({ path }), /platform-hard-denied/i);
});

test("script_from_file runs a long .py as a real file", python, async () => {
  const { root, tools } = fixture(), path = join(root, "Báo cáo.py");
  writeFileSync(join(root, "ben_canh.py"), "GIA_TRI = 'từ tệp bên cạnh'\n", "utf8");
  const filler = Array.from({ length: 1_000 }, (_, i) => `# dòng ${i} ${"x".repeat(45)}`).join("\n");
  writeFileSync(path, `${filler}\nimport sys, json, ben_canh\nprint(json.dumps([__file__, sys.argv[1:], ben_canh.GIA_TRI], ensure_ascii=False))\n`, "utf8");
  assert.ok(readFileSync(path).length > 54_000);
  const run = await tools.scriptFromFile({ path, args: ["Kế hoạch", "2"] });
  assert.equal(run.ok, true, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), [path, ["Kế hoạch", "2"], "từ tệp bên cạnh"]);
  writeFileSync(path, "x = 1\nraise ValueError('hỏng')\n", "utf8");
  const failed = await tools.scriptFromFile({ path });
  assert.equal(failed.ok, false); assert.equal(failed.error_code, "SCRIPT_FAILED"); assert.match(failed.error_message, /Báo cáo\.py.*line 2[\s\S]*hỏng/);
});

test("device tools obey the stop switches of the harness", async () => {
  for (const [over, expected] of [[{ emergencyStop: true }, "TERMINAL_DISABLED"], [{ terminalEnabled: false }, "TERMINAL_DISABLED"], [{ accessMode: { mode: "safe", credentialGuard: true } }, "OPEN_MODE_REQUIRED"]]) {
    const { root, tools } = fixture({ runPrinter: () => assert.fail("no printer") }, over);
    writeFileSync(join(root, "a.ps1"), "1");
    await assert.rejects(tools.psScript({ path: join(root, "a.ps1") }), code(expected));
    await assert.rejects(tools.printPass({ plan_id: "p0", pass: 1 }), code(expected));
  }
  const { root, tools } = fixture({}, { writeEnabled: false });
  await assert.rejects(tools.inboxTake({ name: "a.docx", dest: root }), code("WRITE_DISABLED"));
  await assert.rejects(tools.fetchUrl({ url: "https://example.com/a.pdf", dest: root }), code("WRITE_DISABLED"));
});
