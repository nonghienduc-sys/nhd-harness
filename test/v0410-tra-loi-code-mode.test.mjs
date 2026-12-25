// 0.41.0: câu trả lời chữ thuần cho AI. Phần khung thì bỏ, dữ liệu thì không được mất hay sai.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { answerMsFor, clientFamily, declaredAnswerMs, mergeClientProfile, readsText, replyLimit, streamsAnswer } from "../dist/client-profile.js";
import { renderRun, renderValue, runningJob } from "../dist/code-run-format.js";
import { brokenPath } from "../dist/code-run.js";
import { hintFor } from "../dist/code-run-hints.js";
import { recentRuns, rememberRun } from "../dist/code-run-recent.js";
import { Store } from "../dist/db.js";
import { FileService } from "../dist/files.js";
import { digestHealth } from "../dist/health-digest.js";
import { SERVER_INSTRUCTIONS_FOR } from "../dist/server-instructions.js";
import { TerminalService } from "../dist/terminal.js";
import { createWorkstationMcp } from "./helpers/mcp-legacy.mjs";

const OPEN = { mode: "open", credentialGuard: true };
const text = (value, room) => renderValue(value, room).text;

test("danh sách tệp thành bảng: thư mục chung nói một lần, tên và cỡ từng tệp còn đủ", () => {
  const folder = "D:\\HTX\\Hồ sơ\\";
  const files = ["a.txt", "b c.docx", "d.pdf"].map((name, i) => ({ name, path: folder + name, type: "file", size: 10 + i, modifiedAt: `2026-12-0${i + 1}T02:03:04.000Z` }));
  const shown = text(files);
  assert.equal(shown, `[3 rows] every row: path=${folder}<name>, type=file\nname|size|modifiedAt\na.txt|10|2026-12-01T02:03:04Z\nb c.docx|11|2026-12-02T02:03:04Z\nd.pdf|12|2026-12-03T02:03:04Z`);
  assert.ok(shown.length < JSON.stringify(files).length / 2);
});

test("ô có dấu ngăn cột, xuống dòng hay ngoặc kép thì viết dạng JSON, đọc lại được đúng", () => {
  const values = ["x|y", "dòng 1\ndòng 2", "\"trích\"", " lùi đầu dòng", "thường"];
  const rows = text(values.map((a, b) => ({ a, b }))).split("\n").slice(2);
  assert.equal(rows.length, values.length);
  assert.deepEqual(rows.map(r => r.slice(0, r.lastIndexOf("|"))).map(c => c.startsWith("\"") ? JSON.parse(c) : c), values);
});

test("bảng ngắn hay thưa giữ JSON từng dòng; giá trị rỗng, số dạng chữ và chữ nhiều dòng không bị nhầm", () => {
  assert.equal(text([{ a: 1, b: 2 }, { a: 3 }]), "[2]\n{\"a\":1,\"b\":2}\n{\"a\":3}");
  assert.equal(text({ trong: "", so: "12", that: 12, co: true, chu: "true" }), "trong: \"\"\nso: \"12\"\nthat: 12\nco: true\nchu: \"true\"");
  assert.equal(text({ ma: "a\r\n  b\r\n" }), "ma: \"\"\"\na\n  b\n\"\"\"");
  assert.equal(text(null), "null");
  assert.equal(text([]), "[]");
  assert.equal(text(0), "0");
});

test("lệnh máy chỉ còn chữ màn hình, lỗi và mã thoát; JSON in ra một dòng thì dựng như dữ liệu", () => {
  const run = { runId: "r1", pid: 5, startedAt: "x", completedAt: "y", elapsedMs: 9, stderr: "" };
  assert.equal(text({ ...run, code: 0, stdout: "\u001b[32mmột\u001b[0m\r\n10%\r50%\r100%   \r\nhai\r\n" }), "một\n100%\nhai\n[exit 0]");
  assert.equal(text({ ...run, code: 1, stdout: "", stderr: "ValueError: hỏng\r\n" }), "[stderr]\nValueError: hỏng\n[exit 1]");
  assert.equal(text({ ...run, code: null, timedOut: true, stdout: "đang làm" }), "đang làm\n[timed out]");
  const items = ["a", "b", "c", "d"].map((n, i) => ({ ten: `tệp ${n}`, dong: i, ghi_chu: `ghi chú ${n}` }));
  assert.match(text({ ...run, code: 0, stdout: JSON.stringify(items) }), /^\[4 rows\]\nten\|dong\|ghi_chu\ntệp a\|0\|ghi chú a\n/);
  // Mã bài Facebook dài hơn 15 chữ số sẽ sai nếu đọc thành số.
  const id = `{"post_id":122334455667788990011,"ten":"${"x".repeat(80)}"}`;
  assert.match(text({ ...run, code: 0, stdout: id }), /122334455667788990011/);
});

test("Python hỏng sau khi đã gọi tool: nói rõ việc nào đã xong", () => {
  const shown = text({ code: 1, stdout: "", stderr: "ToolError: fs_read", toolCalls: [{ name: "fs_append", ok: true }, { name: "fs_append", ok: true }, { name: "fs_read", ok: false }] });
  assert.match(shown, /\[already done before this error\] fs_append ×2\n\[exit 1\]$/);
});

test("quá dài thì giữ đầu và cuối, báo đã bỏ bao nhiêu; bảng giữ các dòng đầu và hai dòng cuối", () => {
  const long = Array.from({ length: 3000 }, (_, i) => `dòng ${i + 1}`);
  for (const [value, first, last] of [[long.join("\n"), "dòng 1\n", "dòng 3000"], [long.map((ten, i) => ({ ten, i })), "dòng 1|0\n", "dòng 3000|2999"]]) {
    const { text: shown, cut } = renderValue(value, 2_000);
    assert.equal(cut, true);
    assert.ok(shown.length <= 2_200, String(shown.length));
    assert.ok(shown.includes(first) && shown.endsWith(last), shown.slice(-60));
    assert.match(shown, /…\[(?:cut [\d,]+ chars, [\d,]+ lines|\+[\d,]+ rows)\]…/);
  }
  assert.equal(renderValue(long.join("\n")).cut, false);
});

/** Bảng như exceljs đọc ra: cột đầu trống, dòng trống là null, ngày có đuôi giờ, vài ô giá viết thành chữ. */
const sales = (n = 400) => [[null, "BẢNG BÁN HÀNG"], null, [null, "Ngày", "Mã đơn", "Loại", "Giá", "Ghi chú"], ...Array.from({ length: n }, (_, i) => i === 50 ? null
  : [null, `2026-11-${String(1 + i % 28).padStart(2, "0")}T00:00:00.000Z`, `DH${i}`, ["Bàn", "Ghế"][i % 2], i % 100 === 7 ? "1.250.000" : 1_000 * (i + 1), i % 200 ? null : "gấp"])];

const columnsOf = rows => text(rows, 4_000).split("\nColumns, all rows:\n")[1].split("\n");

test("bảng Excel dài: vài dòng mẫu, và mỗi cột một dòng tả đủ kiểu, khoảng giá trị, ô viết sai kiểu", () => {
  const { text: shown, cut } = renderValue({ rows: sales() }, 9_000);
  assert.equal(cut, true);
  assert.ok(shown.length < 2_500, String(shown.length));
  for (const line of ["rows: [403 rows] row[1]: dates end in T00:00:00.000Z, not shown", "|2026-11-01|DH0|Bàn|1000|gấp", "|2026-11-08|DH7|Ghế|\"1.250.000\"|", "…[+381 rows]…", "|2026-11-08|DH399|Ghế|400000|",
    "2 empty rows, not counted below: rows[1], rows[53]",
    'row[1]: date 2026-11-01 (rows[3]) to 2026-11-28 (rows[30]) in 399 cells; 2 text: rows[0] "BẢNG BÁN HÀNG", rows[2] "Ngày"',
    'row[2]: text, 400 different in 400 cells: rows[2] "Mã đơn", rows[3] "DH0"…; 1 blank: rows[0]',
    'row[3]: text rows[2] "Loại", "Bàn" ×199, "Ghế" ×200; 1 blank: rows[0]',
    'row[4]: number 1000 (rows[3]) to 400000 (rows[402]) in 395 cells; 5 text: rows[2] "Giá", rows[10] "1.250.000", rows[110] "1.250.000", rows[210] "1.250.000"…; 1 blank: rows[0]',
    'row[5]: text rows[2] "Ghi chú", "gấp" ×2; 398 blank: rows[0], rows[4], rows[5], rows[6]…']) assert.ok(shown.split("\n").includes(line), `${line}\n---\n${shown}`);
});

test("chỉ số dòng trong bản tả dùng được ngay trong script", () => {
  const rows = sales(), named = columnsOf(rows).flatMap(line => [...line.matchAll(/rows\[(\d+)\] "([^"]+)"/g)].map(([, i, shown]) => [Number(/^row\[(\d+)\]/.exec(line)[1]), i, shown]));
  assert.equal(named.length, 10);
  for (const [col, i, shown] of named) assert.equal(rows[i][col], shown);
});

test("bản tả không đoán dòng tiêu đề nên không bỏ sót dòng nào: tên bảng gộp ô, năm ở tiêu đề, dòng toàn chữ giữa bảng", () => {
  const goods = Array.from({ length: 600 }, (_, i) => [i + 1, `Tủ ${i}`, 1_000_000 + i * 1_000]);
  // exceljs lặp tên bảng ở mọi ô của vùng gộp.
  const title = "BÁO GIÁ NỘI THẤT", merged = columnsOf([[title, title, title], null, ["STT", "Tên hàng", "Đơn giá"], ...goods]);
  assert.deepEqual(merged.slice(0, 2), ["1 empty rows, not counted below: rows[1]", `1 rows with only one text, repeated, not counted below: rows[0] "${title}"`]);
  assert.equal(merged[4], 'row[2]: number 1000000 (rows[3]) to 1599000 (rows[602]) in 600 cells; 1 text: rows[2] "Đơn giá"');
  // Script đã bỏ tiêu đề; giá cao nhất nằm phía trên một dòng toàn chữ.
  const bare = goods.map((r, i) => i === 3 ? [4, "Bộ bếp", 99_000_000] : i === 20 ? ["liên hệ", "Tủ 20", "hết hàng"] : r);
  assert.equal(columnsOf(bare)[2], 'row[2]: number 1000000 (rows[0]) to 99000000 (rows[3]) in 599 cells; 1 text: rows[20] "hết hàng"');
  assert.equal(columnsOf([["Nội dung", 2024, 2025], ...goods.map(([n, name]) => [name, n % 90, n % 70])])[1], "row[1]: number 0 (rows[90]) to 2024 (rows[0]) in 601 cells");
  assert.equal(columnsOf(goods.map(([n, name]) => [name, `06${10_000_000 + n}`]))[1], 'row[1]: text, 600 different in 600 cells: rows[0] "0610000001", rows[1] "0610000002"…');
});

test("bản tả đếm đúng: loại hàng có dấu phẩy là một loại, dòng toàn \"Có\" vẫn là dữ liệu, một ô #DIV/0! không che cả cột", () => {
  const kinds = columnsOf(Array.from({ length: 600 }, (_, i) => [`M${i}`, i % 3 ? "Bàn, ghế" : "Tủ", i]));
  assert.equal(kinds[1], 'row[1]: text "Tủ" ×200, "Bàn, ghế" ×400');
  const ticks = columnsOf(Array.from({ length: 900 }, (_, i) => i % 9 ? ["Có", "Không", "Có"] : ["Có", "Có", "Có"]));
  assert.deepEqual(ticks, ['row[0]: text "Có" ×900', 'row[1]: text "Có" ×100, "Không" ×800', 'row[2]: text "Có" ×900']);
  const sums = columnsOf(Array.from({ length: 600 }, (_, i) => [`M${i}`, { formula: `B${i}*2`, result: i === 7 ? { error: "#DIV/0!" } : i }]));
  assert.equal(sums[1], 'row[1]: {formula,result}, result number 0 (rows[0]) to 599 (rows[599]) in 599 cells; 1 {formula,result}, result {error}: rows[7] {"formula":"B7*2","result":{"error":"#DIV/0!"}}');
});

test("bảng vừa chỗ thì đủ mọi dòng, không kèm bản tả", () => {
  assert.equal(text([["Tên", "Tuổi"], null, ["An", 5], ["Bình", "5"], ["Có | gạch", true]]), '[5 rows]\nTên|Tuổi\nnull\nAn|5\nBình|"5"\n"Có | gạch"|true');
  assert.equal(text([["2026-11-01T00:00:00.000Z", 1], ["2026-11-02T08:30:00.000Z", 2]]), "[2 rows]\n2026-11-01T00:00:00.000Z|1\n2026-11-02T08:30:00.000Z|2");
});

test("ô rất dài thì cắt ô, không bỏ dòng", () => {
  const { text: shown, cut } = renderValue(Array.from({ length: 25 }, (_, i) => [i, `Bài ${i} ${"nội dung ".repeat(80)}`]), 9_000);
  assert.equal(cut, true);
  assert.equal(shown.split("\n").length, 26);
  assert.match(shown, /^24\|Bài 24 nội dung [^\n]*…\[\+\d+\]$/m);
  assert.ok(shown.length <= 9_000);
});

test("ô công thức thì nói phải lấy .result; bảng rất rộng thì bản tả vẫn trong giới hạn", () => {
  const formulas = text([["STT", "Tiền"], ...Array.from({ length: 300 }, (_, i) => [i + 1, { formula: `A${i}*2`, result: i * 2 }])], 4_000);
  assert.match(formulas, /^row\[1\]: \{formula,result\}, result number 0 \(rows\[1\]\) to 598 \(rows\[300\]\) in 300 cells; 1 text: rows\[0\] "Tiền"$/m);
  const wide = renderValue(Array.from({ length: 200 }, (_, i) => Array.from({ length: 50 }, (_, c) => `ô ${i}.${c} chữ dài thêm`)), 6_000);
  assert.ok(wide.text.length <= 6_000, String(wide.text.length));
  assert.match(wide.text, /…\[\+\d+ columns\]$/);
  // Dòng tổng ngắn ở cuối không làm các dòng mẫu bị in quá dài; ghi chú rất dài ở cuối không lấy hết chỗ của các dòng mẫu.
  const data = Array.from({ length: 200 }, (_, i) => Array.from({ length: 30 }, (_, c) => `ô ${i}.${c} ${"chữ ".repeat(30)}`));
  for (const end of [["Tổng", 200], Array.from({ length: 60 }, () => "ghi chú ".repeat(40))]) {
    const shown = text([...data, end], 8_000).split("\nColumns, all rows:\n")[0].split("\n");
    assert.ok(shown.filter(line => line.startsWith("ô ")).length >= 5, shown.join("\n").slice(0, 300));
  }
  // Chỗ rất hẹp: bỏ bớt dòng mẫu và cột, không để câu trả lời bị cắt ngang giữa chừng.
  const tight = text(Array.from({ length: 200 }, (_, i) => Array.from({ length: 50 }, (_, c) => i * c)), 600);
  assert.ok(tight.length <= 600, String(tight.length));
  assert.match(tight, /^\[200 rows\]\n[\s\S]*\nColumns, all rows:\nrow\[0\]: number 0 ×200\n[\s\S]*…\[\+\d+ columns\]$/);
});

test("mảng có phần tử là đối tượng hay mảng con thì không coi là bảng tính", () => {
  for (const value of [[[1, { a: 1 }], [2, { a: 2 }]], [[1, [2, 3]], [4, [5, 6]]], [["một"], ["hai"]]]) assert.doesNotMatch(text(value), /\[\d+ rows\]/);
});

test("một phần tử rất dài không chiếm chỗ của các phần tử khác", () => {
  const shown = text({ dai: "x".repeat(50_000), ngan: "giữ nguyên", bang: [{ a: 1 }, { a: 2 }] }, 3_000);
  assert.match(shown, /ngan: giữ nguyên/);
  assert.match(shown, /\{"a":2\}/);
});

const run = over => ({ ok: true, value: "xong", calls: [], logs: [], callCount: 0, elapsedMs: 1, codeSha256: "x", ...over });

test("script hỏng: số dòng của chính script, việc đã làm trước đó, hình dạng kết quả", () => {
  const calls = [{ name: "fs_append", status: "ok" }, { name: "fs_append", status: "ok" }, { name: "fs_read", status: "err", error: "không thấy tệp" }];
  const { text: shown } = renderRun(run({ ok: false, error: "Error: không thấy tệp\n    at code_run.js:4:7\n    at x", calls, shapes: ["fs_list {entries:[{name,path}]}"], logs: ["đã ghi 2"] }),
    { maxChars: 9_000, code: "const a = 1;\nawait x;\nawait tools.fs_read({path:'x'});" });
  assert.equal(shown, "ERROR: không thấy tệp\nat line 3: await tools.fs_read({path:'x'});\n[what they returned] fs_list {entries:[{name,path}]}\n[already done before this error] fs_append ×2\n[log]\nđã ghi 2");
});

test("lỗi cú pháp: thông báo đi đầu, dòng hỏng chỉ in một lần, dòng rất dài thì lấy đoạn quanh chỗ sai", () => {
  const of = (line, column) => `code_run.js:3\n${line}\n${" ".repeat(column)}^^\n\nSyntaxError: Unexpected token ','\n    at new Script (node:vm:118:7)`;
  const shown = line => renderRun(run({ ok: false, error: of(line, line.indexOf(",,") + 1) }), { maxChars: 9_000, code: `const a = 1;\n${line}\nreturn b;` }).text;
  assert.equal(shown("const b = {x: 1,, y: 2};"), "ERROR: SyntaxError: Unexpected token ','\nat line 2, column 17: const b = {x: 1,, y: 2};");
  const long = shown(`const b = [${"1,".repeat(300)},${"2,".repeat(300)}];`);
  assert.match(long, /^ERROR: SyntaxError: Unexpected token ','\nat line 2, column 612: …[1,]{70,}2/);
  assert.ok(long.length < 260, String(long.length));
  // Thiếu ngoặc đóng: V8 chỉ vào dòng bọc sau script, và để trống hàng mũi tên khi hết chữ.
  for (const [mark, message] of [[" ^", "Unexpected token ')'"], ["    ", "Unexpected end of input"]])
    assert.equal(renderRun(run({ ok: false, error: `code_run.js:3\n})().then((v) => __finish(true, v));\n${mark}\n\nSyntaxError: ${message}\n    at new Script (node:vm:118:7)` }), { maxChars: 9_000, code: "if (a) { return 1" }).text,
      `ERROR: SyntaxError: ${message}\nat the end: the script is incomplete (unclosed bracket, quote or backtick?)`);
});

test("lỗi mà script đã nuốt, việc đọc dở và tab để mở vẫn được nói ra", () => {
  const calls = [1, 2, 3].map(() => ({ name: "fs_read", status: "err", error: "không thấy tệp\nchi tiết" }));
  const { text: shown } = renderRun(run({ calls, partial: ["fs_find: còn 3 thư mục"], leftoverTabs: [12], logs: ["ghi chú"] }), { maxChars: 9_000, dropped: 2 });
  assert.equal(shown, "xong\n[log]\nghi chú\n[failed calls] fs_read: không thấy tệp (×3)\n[incomplete] fs_find: còn 3 thư mục\n[tabs left open] 12\n[2 earlier images dropped]");
  assert.equal(renderRun(run({ value: undefined }), { maxChars: 9_000 }).text, "(nothing returned; use return)");
});

test("việc nền: đang chạy thì dặn không chạy lại, xong thì ra thẳng kết quả", () => {
  assert.match(runningJob({ job_id: "job_1", giay: 52, so_lenh: 3, dang_lam: ["python_run"] }), /^STILL RUNNING, do not run it again: job_1, 52 s, 3 calls, now: python_run\./);
  assert.equal(text({ job_id: "job_1", trang_thai: "xong", done: true, giay: 70, ket_qua: run({ value: { tong: 5 } }) }), "tong: 5\n[job job_1: xong after 70 s]");
});

test("brain_start: có quy trình thì ra các bước, chưa chắc thì ra danh sách để chọn; không chép điểm số", () => {
  const base = { luat_nen: "LUẬT NỀN", ung_vien: [{ id: "a", ten: "Soạn đơn", khi_nao: "cần đơn", diem: 5.1 }, { id: "b", ten: "In tệp", khi_nao: "cần in", diem: 1.2 }],
    memory: [{ id: "m1", mo_ta: "Cách xưng hô", noi_dung: "Gọi bằng anh" }, { id: "m2", mo_ta: "Dài", noi_dung: "x".repeat(180) }], buoc_tiep_theo: "bỏ", can_hoi_lai: false };
  const chosen = text({ ...base, quy_trinh: { id: "a", ten: "Soạn đơn", buoc: [{ so: 1, viec: "Đọc mẫu", cong: ["XAC_NHAN"] }, { so: 2, viec: "Soạn" }], ghi_chu: "Giữ phông" } });
  assert.match(chosen, /^LUẬT NỀN\n\nQUY TRÌNH GẦN NHẤT: Soạn đơn \(a\)\..*\n1\. Đọc mẫu \[cổng: XAC_NHAN\]\n2\. Soạn\nGhi chú: Giữ phông\nGần giống: b\n\nGHI NHỚ:\n- m1: Cách xưng hô \| Gọi bằng anh\n- m2: Dài\nĐọc trọn:/);
  assert.doesNotMatch(chosen, /5\.1|x{180}/);
  const unsure = text({ ...base, quy_trinh: null, quy_trinh_khac: ["c", "d"] });
  assert.match(unsure, /QUY TRÌNH: chưa chắc\..*\n- a: Soạn đơn\. cần đơn\n- b: In tệp\. cần in\nCòn có: c, d\n/);
});

test("nhận ra từng nền tảng; script trên máy và tên lạ giữ JSON", () => {
  assert.deepEqual(["claude-code", "claude-ai", "openai-mcp", "codex-mcp-client", "antigravity-client", "gemini-cli", "cursor-vscode", "nhd-code-mode", "node", "Python-urllib/3.12", "", undefined].map(clientFamily),
    ["claude", "claude", "openai", "openai", "antigravity", "antigravity", "ai", null, null, null, null, null]);
  for (const name of ["nhd-code-mode", "node", "code-mode-test", undefined]) assert.equal(readsText(undefined, name), false, String(name));
  assert.equal(readsText(undefined, "antigravity-client"), true);
  assert.equal(readsText({ output: "json" }, "antigravity-client"), false);
  assert.equal(readsText({ jsonClients: ["Antigravity"] }, "antigravity-client"), false);
  // ChatGPT từng nhận về {} khi tool chỉ trả chữ: giữ JSON cho tới khi có người thử và bật lên.
  for (const name of ["openai-mcp", "codex-mcp-client"]) assert.equal(readsText(undefined, name), false, name);
  assert.equal(readsText({ textClients: ["openai"] }, "openai-mcp"), true);
  assert.equal(readsText({ textClients: ["may-cua-toi"] }, "may-cua-toi 1.0"), true);
});

test("thời gian chờ và luồng SSE theo nền tảng; cài đặt đổi nóng chỉ nhận giá trị hợp lệ", () => {
  delete process.env.NHD_CODE_RUN_ANSWER_MS;
  assert.equal(answerMsFor(undefined, "openai-mcp", false), 50_000);
  assert.equal(answerMsFor(undefined, "claude-code", true), 110_000);
  assert.equal(answerMsFor(undefined, "claude-code", false), 50_000, "không có luồng thì phải trả lời trước 60 giây");
  assert.equal(answerMsFor(undefined, "antigravity-client", false), 150_000);
  assert.equal(answerMsFor(undefined, "nhd-code-mode", false), 50_000);
  assert.equal(streamsAnswer(undefined, "claude-code"), true);
  for (const name of ["openai-mcp", "antigravity-client", "nhd-code-mode", undefined]) assert.equal(streamsAnswer(undefined, name), false, String(name));
  // Ứng dụng khai thời hạn của nó (cầu stdio, NHD_MCP_TIMEOUT_S): trả lời trước hạn đó 30 giây, qua luồng SSE.
  const ms = declaredAnswerMs("600");
  assert.equal(ms, 570_000);
  assert.equal(answerMsFor({ answerMs: { antigravity: 60_000 } }, "antigravity-client", true, ms), 570_000);
  assert.equal(streamsAnswer({ stream: [] }, "antigravity-client", ms), true);
  assert.deepEqual([declaredAnswerMs("10"), declaredAnswerMs("999999"), declaredAnswerMs("x"), declaredAnswerMs("-5"), declaredAnswerMs(null)], [5_000, 1_800_000, undefined, undefined, undefined]);
  const changed = mergeClientProfile({ stream: ["claude"] }, { answerMs: { claude: 90_000, openai: 1, la: 5 }, stream: ["openai", "x"], output: "gì đó", khac: 1 });
  assert.deepEqual(changed.stream, ["openai"]);
  assert.equal(changed.output, "auto");
  assert.equal(changed.answerMs.claude, 90_000);
  assert.equal(changed.answerMs.openai, 5_000);
  assert.equal("khac" in changed, false);
  assert.equal("stream" in mergeClientProfile(changed, { stream: null }), false);
});

test("hỏi trạng thái máy: AI nhận vài dòng nói cái gì đang hỏng, không nhận cả bản kiểm 87.000 ký tự", () => {
  const good = {
    alive: true, restartHint: "mở lại app", version: "0.41.0", writeEnabled: true, terminalEnabled: true, emergencyStop: false, runtime: { uptimeMs: 3_900_000 },
    cocCoc: { connected: true, connectedTabs: 9, browsers: [{}, {}], pendingCommands: 0 }, tunnel: { desiredRunning: true, running: true, lastError: null },
    office: { companion: true, word: true, excel: false }, tasks: { active: 2 }, fastHealth: { lastError: null }, clientMcpGuard: { state: "missing", duplicateNhd: false }, resultTelemetry: { spans: "x".repeat(40_000) },
  };
  const shown = data => {
    const { content, structuredContent } = digestHealth({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
    assert.deepEqual(JSON.parse(content[0].text), structuredContent);
    return structuredContent;
  };
  const ok = shown(good);
  assert.ok(JSON.stringify(ok).length < 700, String(JSON.stringify(ok).length));
  assert.deepEqual([ok.version, ok.uptime, ok.problems, ok.officeOpen, ok.activeTasks], ["0.41.0", "1 h 5 min", "none", "word", 2]);
  assert.equal(ok.chrome, "connected, 2 browser(s), 9 tabs, 0 pending commands");
  const bad = shown({ data: { ...good, emergencyStop: true, cocCoc: { connected: false }, tunnel: { desiredRunning: true, running: false, lastError: "EOF" }, office: { companion: false } } });
  assert.equal(bad.problems.length, 5);
  for (const word of [/Emergency Stop/, /Chrome/, /tunnel is down/, /EOF/, /Office/]) assert.match(bad.problems.join("; "), word);
  assert.deepEqual(shown({ available: false, state: "warming" }), { available: false, state: "warming" });
  const failed = { isError: true, content: [{ type: "text", text: "hỏng" }], structuredContent: { ok: false } };
  assert.equal(digestHealth(failed), failed);
});

test("mỗi lời mách chỉ nói một lần cho một chat", () => {
  const long = `return await tools.python_run({code:${JSON.stringify("print(1)\n".repeat(80))}})`, one = run({ callCount: 1, calls: [{ name: "python_run", status: "ok" }] });
  assert.match(hintFor("chat-a", { code: long }, one), /lang:'py'/);
  assert.equal(hintFor("chat-a", { code: long }, one), null);
  assert.match(hintFor("chat-b", { code: long }, one), /lang:'py'/);
  const short = { code: "return await tools.fs_read({path:'D:/a'})" }, read = run({ callCount: 1, calls: [{ name: "fs_read", status: "ok" }] });
  assert.deepEqual([1, 2, 3, 4].map(() => hintFor("chat-c", short, read)?.slice(0, 13) ?? null), [null, null, "Three runs in", null]);
  // Chờ việc nền bằng code_job_wait thì một lượt một lệnh là đúng cách.
  const poll = run({ callCount: 1, calls: [{ name: "code_job_wait", status: "ok" }] });
  assert.deepEqual([1, 2, 3, 4].map(() => hintFor("chat-d", { code: "return await tools.code_job_wait({job_id})" }, poll)), [null, null, null, null]);
  // Vừa xem biểu mẫu mà chưa điền: chỉ cách điền, một lần; trang không có ô nào, hay đã điền rồi, thì thôi.
  const look = { code: "return await withTab(url, t => t.form())" }, seen = value => ({ ok: true, callCount: 3, calls: [], value });
  assert.equal(hintFor("chat-e", look, seen("Trang | http://thu.vn\nFields: none\nButtons: Xem thêm")), null);
  assert.equal(hintFor("chat-e", { code: "await t.form(); await t.fill({a:1})" }, seen({ f: "Trang\nFields:\nGiờ [text] = 19" })), null);
  assert.match(hintFor("chat-e", look, seen({ f: "Trang\nFields:\nGiờ [text] = \"\"" })), /t\.fill\(.*t\.upload\(path\) takes only files in .*t\.click\(/);
  assert.equal(hintFor("chat-e", look, seen("Trang\nFields:\nGiờ [text] = 19")), null);
  // Tự soi rồi tự bấm bằng selector: chỉ cách theo nhãn. Chỉ soi, hoặc đã dùng cách theo nhãn, thì thôi.
  const inspect = "const r = await tools.coc_coc_inspect({tab_id:1,browser:'c'});", act = `${inspect} await tools.coc_coc_click({tab_id:1,browser:'c',selector_id:r.controls[0].selectorId});`;
  assert.equal(hintFor("chat-g", { code: inspect }, seen(1)), null);
  assert.equal(hintFor("chat-g", { code: `${act} await t.click('Lưu')` }, seen(1)), null);
  // Script sửa một tệp hướng dẫn có nhắc tên các công cụ này thì không phải đang bấm tay.
  assert.equal(hintFor("chat-g", { code: "s = s.replace('coc_coc_inspect rồi coc_coc_click', 'script có sẵn')", lang: "py" }, seen(1)), null);
  assert.match(hintFor("chat-g", { code: act }, seen(1)), /^No selectors needed: .*t\.fill\(\{'Label':value\}\)/);
  assert.equal(hintFor("chat-g", { code: act }, seen(1)), null);
  // Chở cả tệp bằng base64, liền một mạch hay ngắt 76 ký tự một dòng: chỉ cách khỏi phải tự viết ra. Mã thường, đường dẫn dài thì thôi.
  const b64 = "iVBORw0KGgo+/9z".repeat(300), lines = b64.match(/.{76}/g).join("\n");
  assert.match(hintFor("chat-h", { code: `open('a.png','ab').write(b64decode('${b64}'))`, lang: "py" }, seen(1)), /^Base64 makes you type the whole file.*device_commit_files it into any folder that get_device_info lists as connected/);
  assert.equal(hintFor("chat-h", { code: b64 }, seen(1)), null);
  assert.match(hintFor("chat-i", { code: `const a = \`${lines}\`` }, seen(1)), /^Base64/);
  assert.equal(hintFor("chat-k", { code: `await tools.fs_read({path:"D:/Thu_Muc_Lam_Viec_Chung/${"thu-muc/".repeat(9)}"});\n`.repeat(60) }, seen(1)), null);
});

test("last() giữ ba lượt gần nhất của đúng chat đó, quá một giờ thì thôi", () => {
  const now = Date.now();
  for (let i = 1; i <= 5; i++) rememberRun("chat-1", { code: `lượt ${i}` }, true, `kết quả ${i}`, now + i);
  assert.deepEqual(recentRuns("chat-1", now + 10).map(r => r.ket_qua), ["kết quả 5", "kết quả 4", "kết quả 3"]);
  assert.deepEqual(recentRuns("chat-2", now + 10), []);
  assert.deepEqual(recentRuns("chat-1", now + 3_700_000), []);
});

// ---- Qua máy chủ thật ----

async function fixture(t, clientName) {
  const dir = mkdtempSync(join(tmpdir(), "tra-loi-"));
  const backupDir = join(dir, "backups"), root = join(dir, "work"), scripts = join(dir, "scripts"), knowledge = join(dir, "tri-thuc");
  for (const d of [backupDir, root, scripts, knowledge]) mkdirSync(d);
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [dir], intakeRoots: [], dataDir: dir, backupDir, writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST", accessMode: OPEN, codeOnly: { enabled: true }, codeScriptsDir: scripts, knowledgeLocalDir: knowledge };
  const store = new Store(join(dir, "test.sqlite")), files = new FileService(config, store), d = {};
  const server = createWorkstationMcp(config, store, files, new TerminalService(config, store, files), d, d, d, d, d, d, d, d, d, d);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: "1.0.0" });
  await server.connect(b); await client.connect(a);
  t.after(async () => { await client.close(); await server.close(); store.db.close(); });
  const call = async (name, args) => {
    const raw = await client.callTool({ name, arguments: args });
    return { raw, failed: raw.isError === true, text: raw.content.filter(c => c.type === "text").map(c => c.text).join("\n") };
  };
  return { root, config, client, call, code: (code, more = {}) => call("code_run", { code, task: "Thử", ...more }) };
}

test("Antigravity nhận chữ thuần dưới 10.000 byte, phần bị cắt nằm trọn trong một tệp đọc lại được", async t => {
  const { root, code } = await fixture(t, "antigravity-client");
  const path = join(root, "dai.txt"), whole = Array.from({ length: 1500 }, (_, i) => `dòng ${i + 1}: nội dung tiếng Việt khá dài`).join("\n");
  writeFileSync(path, whole);
  const r = await code(`return (await tools.fs_read({path:${JSON.stringify(path)}})).text`);
  assert.equal(r.raw.structuredContent, undefined);
  assert.ok(Buffer.byteLength(r.text) < 9_989, String(Buffer.byteLength(r.text)));
  assert.match(r.text, /^dòng 1: /);
  assert.match(r.text, /dòng 1500: nội dung/);
  const saved = /1,500 lines in (.+?): inside a script/.exec(r.text)?.[1];
  assert.ok(saved && existsSync(saved), r.text.slice(-300));
  assert.equal(readFileSync(saved, "utf8"), whole);
});

test("script trên máy vẫn nhận structuredContent như bản 0.40", async t => {
  const { root, code } = await fixture(t, "code-run-test");
  const r = await code(`return (await tools.fs_list({path:${JSON.stringify(root)}})).entries.length`);
  assert.deepEqual([r.raw.structuredContent.ok, r.raw.structuredContent.value, r.raw.structuredContent.callCount], [true, 0, 1]);
});

test("đổi sang JSON bằng một công tắc, không cần kết nối lại", async t => {
  const { config, code } = await fixture(t, "claude-code");
  assert.equal((await code("return {a:1}")).raw.structuredContent, undefined);
  config.clientProfile = { output: "json" };
  assert.deepEqual((await code("return {a:1}")).raw.structuredContent.value, { a: 1 });
});

test("tham số vượt trần được đưa về mức cho phép, không làm mất cả lượt gọi", async t => {
  const { client, code } = await fixture(t, "antigravity-client");
  const { properties } = (await client.listTools()).tools.find(x => x.name === "code_run").inputSchema;
  for (const name of ["timeout_ms", "max_calls", "max_result_chars"]) assert.deepEqual(properties[name], { type: "number" }, name);
  const r = await code("return 'x'.repeat(300)", { max_result_chars: 60_000, timeout_ms: 5_000_000, max_calls: 0, task: "" });
  assert.equal(r.text, "x".repeat(300));
  assert.deepEqual(replyLimit("claude-code", 60_000), { maxChars: 50_000, maxBytes: Infinity });
  assert.match((await code("")).text, /code rỗng/);
});

test("last() trả lại kết quả của lượt trước khi câu trả lời bị rơi", async t => {
  const { code } = await fixture(t, "antigravity-client");
  await code("return 'kết quả quý'");
  assert.match((await code("return (await last())[0].ket_qua")).text, /kết quả quý/);
});

test("gọi thẳng một tool chỉ đọc thì chạy luôn và mách một lần; tool ghi vẫn phải qua code_run", async t => {
  const { root, call } = await fixture(t, "antigravity-client");
  writeFileSync(join(root, "a.txt"), "x");
  const first = await call("fs_list", { path: root }), second = await call("fs_list", { path: root });
  assert.equal(first.failed, false, first.text);
  assert.match(first.text, /a\.txt/);
  assert.match(first.text, /\[tip\] In code_run/);
  assert.doesNotMatch(second.text, /\[tip\]/);
  const denied = await call("fs_append", { path: join(root, "b.txt"), text: "x" });
  assert.equal(denied.failed, true);
  assert.match(denied.text, /CODE_ONLY/);
  assert.equal(existsSync(join(root, "b.txt")), false);
});

test("mô tả code_run mang luật mở đầu, được nạp sẵn và không vượt mức cắt; hướng dẫn cũng vậy", async t => {
  const { client, call } = await fixture(t, "claude-code");
  const { tools } = await client.listTools(), tool = tools.find(x => x.name === "code_run");
  assert.deepEqual(tool._meta, { "anthropic/alwaysLoad": true });
  assert.ok(tool.description.length <= 2_048, String(tool.description.length));
  assert.ok(tool.description.indexOf("brain_start") < 512, "OpenAI chỉ ưu tiên 512 ký tự đầu");
  assert.deepEqual(tool.inputSchema.properties.lang.enum, ["js", "py", "ps"]);
  const guide = SERVER_INSTRUCTIONS_FOR({ accessMode: OPEN, codeOnly: { enabled: true }, scratchRoot: "D:\\Mot_Thu_Muc_Kha_Dai_Tren_May\\_tmp\\viec" }, true);
  assert.ok(guide.length <= 4_096, `Claude Code cắt ở 4.096 ký tự, đang là ${guide.length}`);
  assert.match(guide, /cloud sandbox: device_commit_files, never typed base64/);
  const about = await call("tool_describe", { names: ["fs_edit", "khong_co"] });
  assert.match(about.text, /fs_edit/);
  assert.match(about.text, /edits/);
  assert.equal(about.raw.structuredContent, undefined);
});

test("các tool nêu trong mô tả đều có thật và có đúng tham số đã nêu", async t => {
  const { client } = await fixture(t, "antigravity-client"), scripts = await fixture(t, "nhd-code-mode");
  const { description } = (await client.listTools()).tools.find(x => x.name === "code_run");
  const known = new Map((await scripts.client.listTools()).tools.map(x => [x.name, Object.keys(x.inputSchema.properties ?? {})]));
  const named = [...description.matchAll(/\b([a-z]+(?:_[a-z]+)+)\(\{([^}]*)/g)].map(m => ({ name: m[1], keys: m[2].replace(/\[.*|'[^']*'/g, "").split(",").map(k => /^\s*(\w+)/.exec(k)?.[1]).filter(Boolean) }));
  assert.ok(named.length >= 12, String(named.length));
  for (const { name, keys } of named) assert.deepEqual(keys.filter(k => !known.get(name)?.includes(k)), [], name);
});

const NOT_WINDOWS = process.platform !== "win32" && "chỉ chạy được trên Windows";

test("fs_edit qua máy chủ thật: dry_run không ghi, ghi thì đúng chỗ và giữ CRLF", { skip: NOT_WINDOWS }, async t => {
  const { root, code } = await fixture(t, "antigravity-client");
  const path = join(root, "a.txt"), before = "một\r\nhai\r\nba\r\n";
  writeFileSync(path, before);
  const edit = more => code(`return await tools.fs_edit({path:${JSON.stringify(path)}, edits:[{old:"hai",new:"HAI"}]${more}})`);
  const dry = await edit(", dry_run:true");
  assert.equal(dry.failed, false, dry.text);
  assert.equal(readFileSync(path, "utf8"), before);
  const done = await edit("");
  assert.match(done.text, /changed: true/);
  assert.equal(readFileSync(path, "utf8"), before.replace("hai", "HAI"));
  const again = await edit("");
  assert.equal(again.failed, true);
  assert.match(again.text, /chưa sửa gì/);
});

test("lang py: chữ in ra về thẳng, gọi tool được trong Python, lỗi chỉ đúng dòng và nói việc đã làm", async t => {
  const { root, code } = await fixture(t, "antigravity-client");
  for (const [name, content] of [["a.txt", "một"], ["b.txt", "hai chữ"]]) writeFileSync(join(root, name), content);
  const folder = JSON.stringify(root);
  const ok = await code(`r = tools.fs_list(path=${folder})\nprint(len(r.entries), sum(e["size"] for e in r["entries"]))\nprint(r.entries[0].modified_at == r.entries[0]["modifiedAt"])\nprint(r"\\d+")`, { lang: "py" });
  assert.equal(ok.text.split("\n[tip] ")[0], `2 ${Buffer.byteLength("mộthai chữ")}\nTrue\n\\d+\n[exit 0]`);
  const bad = await code(`n = len(tools.fs_list(path=${folder}).entries)\nprint("đã đếm", n)\nraise ValueError("hỏng")`, { lang: "py" });
  assert.match(bad.text, /đã đếm 2/);
  assert.match(bad.text, /line 3/);
  assert.match(bad.text, /ValueError: hỏng/);
  assert.match(bad.text, /\[already done before this error\] fs_list/);
  assert.doesNotMatch(bad.text, /<string>/, "không lộ phần khởi động của Harness");
});

test("Python gọi tool vẫn đi qua cùng cổng chặn thanh toán và không gọi được code_run lồng nhau", async t => {
  const { code } = await fixture(t, "antigravity-client");
  const paid = await code(`tools.terminal_execute(command="Start-Process https://vnpay.vn")`, { lang: "py" });
  assert.match(paid.text, /PAYMENT|thanh toán/i);
  const nested = await code(`try:\n    tools.code_run(code="return 1")\nexcept ToolError as e:\n    print("bị chặn:", e)`, { lang: "py" });
  assert.match(nested.text, /bị chặn: code_run/);
});

test("Python ghi bậy vào ống số 3: dòng hỏng bị bỏ qua, lệnh gọi tool sau đó vẫn chạy", async t => {
  const { root, code } = await fixture(t, "antigravity-client");
  const r = await code(`import os\nos.write(3, b'khong phai json\\n{"id":"x"}\\n[]\\n\\n')\nprint(len(tools.fs_list(path=${JSON.stringify(root)}).entries))`, { lang: "py" });
  assert.equal(r.text, "0\n[exit 0]");
});

test("đường dẫn mất dấu gạch chéo được báo đúng tên lỗi; chữ thường mở đầu bằng A: thì không", () => {
  for (const args of [{ path: "D:HTXa.docx" }, { file_path: "C:Usersx" }, { path: "D:\nhatky.txt" }, { out: "D:ketqua" }, { output: "E:a.pdf" }]) assert.match(brokenPath(args) ?? "", /mất dấu/, JSON.stringify(args));
  for (const args of [{ path: "D:/HTX/a.docx" }, { path: "D:\\HTX\\a.docx" }, { step: "B: chạy thử" }, { content: "A: xin chào\nB: chào" }, { profile_text: "A: một\nB: hai" }, { path: "D:" }]) assert.equal(brokenPath(args), null, JSON.stringify(args));
});

test("lang ps: PowerShell chạy thẳng, tiếng Việt và dấu gạch chéo còn nguyên", { skip: NOT_WINDOWS }, async t => {
  const { root, config, code } = await fixture(t, "antigravity-client");
  config.roots.push("D:\\");
  writeFileSync(join(root, "a.txt"), "x");
  const r = await code(`"tệp: " + (Get-ChildItem '${root}').Name\n'D:\\thử\\mới'`, { lang: "ps" });
  assert.equal(r.failed, false, r.text);
  assert.match(r.text, /^tệp: a\.txt\nD:\\thử\\mới\n\[exit 0\]$/);
});
