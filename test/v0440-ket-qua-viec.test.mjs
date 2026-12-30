// 0.44.0: việc không ai ghi nhật ký vẫn nhớ được kết quả, và nói rõ điều nào Harness thấy, điều nào chưa chắc. Quán trà dưới đây là chuyện bịa.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { CocCocBridgeService } from "../dist/coc-coc-bridge.js";
import { DesktopAppService } from "../dist/desktop-apps.js";
import { LongMemory, resolveLongMemory } from "../dist/long-memory.js";
import { registerCodeRunTool } from "../dist/mcp-registries/code-run-tools.js";
import { jobTrail, noteJob } from "../dist/memory-jobs.js";
import { addSaved, addSeen, byFolder, gist, handedMs, linkText, namedLike, nothingSeen, outcomeOf, readsPrivate, reportsIn, savedBy } from "../dist/memory-seen.js";
import { RecentFiles } from "../dist/recent-files.js";
import { Witness, commits, effectOf, isPassing, isScratch, noticed, pressed, watched } from "../dist/run-witness.js";

const NOW = new Date(2026, 10, 30, 20, 0).getTime(), MINUTE = 60_000, HOUR = 60 * MINUTE;
const dir = mkdtempSync(join(tmpdir(), "ket-qua-")), logs = join(dir, "nhat_ky");
mkdirSync(logs); writeFileSync(join(logs, "NHAT_KY_QUAN.md"), "# Nhật ký\n\n### 2026-11-02 09:10 – Claude – Chốt thực đơn\n- Trà gừng 35.000 đồng.\n\n### 2026-11-05 14:30 – Claude – Sửa máy pha\n- Hết 420.000 đồng.\n\n### 2026-11-08 07:45 – Claude – Tuyển nhân viên\n- Chọn chị Lụa.\n");
mock.timers.enable({ apis: ["Date"], now: NOW });
// Bộ hẹn giờ ghi tệp không giữ tiến trình sống: Harness tắt thì thôi chờ. Trong bài thử thì phải có gì đó giữ.
const hold = setInterval(() => {}, 1_000);
after(() => { clearInterval(hold); mock.timers.reset(); rmSync(dir, { recursive: true, force: true }); });

const ok = (value, logs = []) => ({ ok: true, value, logs, calls: [] }), bad = error => ({ ok: false, error, logs: [], calls: [] });
const auditDb = () => { const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, action TEXT, status TEXT, detail TEXT)"); return db; };
const remember = (db, saved) => new LongMemory(() => resolveLongMemory({ sources: [join(logs, "*.md")] }), () => "", jobTrail(db, () => saved));
const clock = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

test("lệnh nào đã đổi điều gì: chạy thử, chỗ để tạm, nhật ký chung và lệnh chỉ đọc thì không kể", () => {
  const said = (name, args, value = {}) => effectOf(name, args, { structuredContent: value });
  assert.equal(said("fs_apply_write", { path: "D:/Quan/thuc_don.md", content: "x" }), "ghi D:\\Quan\\thuc_don.md");
  assert.equal(said("fs_apply_move", { path: "D:/Quan/a.pdf", destination: "D:/In/a.pdf" }), "chuyển a.pdf tới D:\\In\\a.pdf");
  assert.equal(said("docx_replace", { path: "D:/Quan/a.docx", out: "D:/Quan/a_moi.docx" }), "ghi D:\\Quan\\a_moi.docx");
  assert.equal(said("docx_replace", { path: "D:/Quan/a.docx" }), "sửa D:\\Quan\\a.docx");
  assert.equal(said("office_word_job", { op: "export_pdf", input: "D:/Quan/a.docx", output: "D:\\Quan\\a.pdf" }), "xuất D:\\Quan\\a.pdf");
  assert.equal(said("office_apply_export_pdf", { action_id: "x" }, { path: "D:\\Quan\\a.docx", output: "D:\\Quan\\a.pdf" }), "xuất D:\\Quan\\a.pdf", "lệnh hai bước chỉ nhận mã xác nhận, đường dẫn nằm trong kết quả");
  assert.equal(said("coc_coc_upload_file", { path: "C:/Users/X/Downloads/bia.png" }), "tải lên bia.png");
  assert.equal(said("fs_delete_many", { op: "xoa", ma: "x" }, { da_cho_vao_thung_rac: 12 }), "xóa 12 tệp");
  assert.equal(said("print_pass", { pass: 2 }), "in lượt 2");
  assert.equal(said("video_queue", { op: "them", ten: "tra_gung" }), "đưa phim tra_gung vào hàng đợi xuất");
  for (const [name, args] of [["fs_edit", { path: "D:/Quan/a.md", dry_run: true }], ["office_fix_runts", { path: "D:/a.docx", check_only: true }], ["fs_apply_write", { path: "D:/Quan/_tmp/nhap.py" }],
    ["fs_append", { path: "D:/Quan/NHAT_KY_DU_AN.md" }], ["fs_delete_many", { op: "xem" }], ["video_queue", { op: "xem" }], ["fs_read", { path: "D:/Quan/a.md" }]]) assert.equal(said(name, args), "", name);
});

test("chỉ kể cú bấm làm thay đổi thật", () => {
  for (const label of ["Đăng", "Lên lịch", "Gửi", "Lưu thay đổi", "Lưu nháp", "XÓA", "Publish", "Save", "Print", "Cập nhật"]) assert.equal(commits(label), true, label);
  for (const label of ["Đăng nhập", "Đang tải…", "Đang lưu", "Đăng xuất", "In đậm", "Tiếp", "Cài đặt", "Luật chơi", "Postman", "Huyền thoại", ""]) assert.equal(commits(label), false, label);
  const saw = new Witness();
  watched(saw, () => { pressed("Tiếp", "business.facebook.com"); pressed(" Lên\nlịch ", "business.facebook.com"); pressed("Lên lịch", "business.facebook.com"); noticed("chọn tệp bia.png trong Zalo"); });
  pressed("Đăng", "ngoài lượt chạy thì không ai ghi");
  saw.called("fs_apply_write", { path: "D:/Quan/a.md" }, { isError: true, content: [] });
  saw.called("context_checkpoint", { summary: "Đã chốt thực đơn", next_action: "in 40 quyển" }, { structuredContent: {} });
  saw.called("context_checkpoint", { summary: "mở tệp", kind: "operational" }, { structuredContent: {} });
  assert.deepEqual([...saw.did], [['bấm "Lên lịch" trong business.facebook.com', 2], ["chọn tệp bia.png trong Zalo", 1]]);
  assert.deepEqual(saw.said, ["Đã chốt thực đơn Còn: in 40 quyển"]);
});

test("điều một lượt trả về: giữ câu chốt, bỏ chữ AI viết sẵn, che số riêng", () => {
  assert.equal(gist(ok({ ok: true, da_in: 40, tep: "D:\\Quan\\thuc_don.pdf" }), 'const n = await dem(); return { ok: true, da_in: n, tep }'), "da_in: 40 | tep: D:\\Quan\\thuc_don.pdf");
  assert.equal(gist(ok("Đã xong hết"), 'await lam(); return "Đã xong hết"'), "", "câu viết sẵn không nói lên điều gì");
  assert.equal(gist(ok({ trang_thai: "đã hẹn" }), 'return { trang_thai: co ? "đã hẹn" : "chưa thấy" }'), "trang_thai: đã hẹn", "chọn câu nào là do máy thấy");
  assert.equal(gist(ok("D:\\Quan\\thuc_don.pdf"), 'return "D:\\Quan\\thuc_don.pdf"'), "D:\\Quan\\thuc_don.pdf", "đường dẫn nói thứ ấy nằm đâu");
  const lines = Array.from({ length: 60 }, (_, i) => `đang xem bàn số ${i + 1}, còn khách ngồi`), out = gist(ok({ stdout: ["QUÁN SAO MAI", ...lines, "Tổng: 6 bàn, 2 bàn hỏng"].join("\n"), stderr: "", code: 0 }), "print(x)");
  assert.match(out, /^QUÁN SAO MAI \| .*… \| .*Tổng: 6 bàn, 2 bàn hỏng$/);
  assert.ok(out.length < 480, String(out.length));
  const printed = text => gist(ok({ stdout: text, stderr: "", code: 0 }), "x");
  assert.equal(printed("Monday, November 30, 2026 8:00:00 PM\n30 d2648b9f50\n25 1234567890123\nT.docx 'H\\u1ee3p \\u0111\\u1ed3ng nguy\\xean v\\u1eadt'\n[\n],"), "T.docx 'Hợp đồng nguyên vật'", "ngày giờ, mã băm, dấu ngoặc trơ trọi thì bỏ; chữ in thành mã thì đọc lại");
  assert.equal(printed(JSON.stringify({ mon: "trà gừng", ban: ["số 1", "số 2"] }, null, 1)), gist(ok({ mon: "trà gừng", ban: ["số 1", "số 2"] }), "x"), "in JSON thì đọc như đối tượng");
  const long = Date.now(), huge = gist(ok({ stdout: `đầu\n${"dòng dài ".repeat(20_000)}\n${"số 5\n".repeat(200_000)}Tổng: 9 món`, stderr: "", code: 0 }), "x".repeat(50_000));
  assert.match(huge, /Tổng: 9 món$/);
  assert.equal(gist(ok({ danh_sach: `[${"a.dll,".repeat(9_000)}]` }), "x").length < 400, true, "một dòng rất dài thì cắt, không dựng thành mẫu tìm");
  assert.ok(Date.now() - long < 1_000);
  assert.equal(gist(bad("Error: fs_read: không thấy tệp D:\\Quan\\x.docx\n    at code_run.js:3"), "x"), "fs_read: không thấy tệp D:\\Quan\\x.docx");
  assert.equal(gist(ok({ sdt: "0912 345 678", ma: 123456789, tien: 1250000000, bai: "1234567890123456", mail: "lua@quan.vn", luc: "01-12-2026 08:30", khoa: "sk-abcdefghijklmnop1234" }), "x"),
    'sdt: [số riêng] | ma: [số riêng] | tien: 1250000000 | bai: "1234567890123456" | mail: [email] | luc: 01-12-2026 08:30 | khoa: [đã ẩn]');
  assert.deepEqual(reportsIn("// KQ: đã xuất 40 trang; còn chờ in\nconst x = 1; // KQ không phải\n// Kết quả: danh sách tên\n# kq: xong bìa"), ["đã xuất 40 trang; còn chờ in", "xong bìa"]);
});

test("cộng từng lượt: lỗi đã qua thì thôi, hỏi thăm nhiều lần thì giữ lần cuối, đọc tin nhắn thì không giữ chữ", () => {
  let seen = nothingSeen();
  const run = (code, result, at, w) => addSeen(seen, { code, run: result, witness: w }, NOW + at * MINUTE);
  run("a", ok({ gia: "35.000 đồng" }), 0); run("b", bad("mất mạng"), 1); run("c", ok("còn 3 quyển chờ in"), 2); run("c", ok("còn 0 quyển chờ in"), 3);
  assert.deepEqual(seen.out.map(([, words]) => words), ["gia: 35.000 đồng", "còn 0 quyển chờ in"]);
  run("d", bad("máy in kẹt giấy"), 4);
  assert.deepEqual(seen.out.at(-1), [NOW + 4 * MINUTE, "máy in kẹt giấy", 1], "lỗi sau cùng thì giữ");
  run("e", { ...ok("kết quả của việc nền"), calls: [{ name: "code_job_wait" }] }, 5);
  assert.equal(seen.out.length, 3, "chờ việc nền: việc ấy tự ghi");

  seen = nothingSeen();
  const w = new Witness(); w.note("nhấn ENTER trong Zalo");
  run("const w = await useApp('Zalo'); return w.text()", ok("chị Lụa hẹn gặp anh lúc 8 giờ"), 0, w);
  run("return await tools.desktop_look({w: 1234})", { ...ok("tin nhắn khác"), calls: [{ name: "desktop_look" }] }, 1);
  run("return (await last())[0].ket_qua", ok("chị Lụa hẹn gặp"), 2);
  run("return ghiSo()", ok({ dong_moi: 3 }), 3);
  assert.doesNotMatch(JSON.stringify(seen), /Lụa|tin nhắn/);
  assert.deepEqual([seen.quiet, seen.out.map(x => x[1]), seen.did.map(x => x[0])], [1, ["dong_moi: 3"], ["nhấn ENTER trong Zalo"]]);
  for (const code of ["openTab('https://www.facebook.com/messages/t/1')", "scripts.doc_zalo({ten})", "scripts.binh_luan_bai_nhom()", "đọc hộp thư", "tools.outlook_search({})"]) assert.equal(readsPrivate(code), true, code);
  for (const code of ["scripts.hen_bai_anh({chu})", "tools.office_read({path:'D:/Quan/thuc_don.docx'})", "thư mục in"]) assert.equal(readsPrivate(code), false, code);
});

test("tệp lưu trong lúc chạy: chỉ nhận tệp hay thư mục mà script hay kết quả có nhắc tới", () => {
  const files = ["D:\\Quan\\In\\thuc_don.pdf", "D:\\Quan\\In\\anh\\1.png", "D:\\Quan\\Inox\\gia.xlsx", "D:\\Khac\\so_thu_chi.xlsx", "D:\\Quan\\In\\_tmp\\nhap.pdf", "D:\\Quan\\In\\a.log", "D:\\Quan\\In\\NHAT_KY_IN.md", "D:\\Moi\\hop_dong.docx"].map((path, i) => ({ path, t: NOW + i }));
  const names = (code, value) => savedBy(files, linkText(code, value)).map(f => f.path);
  assert.deepEqual(names(String.raw`subprocess.run(["py", r"D:\Quan\In\xuat.py"])`), ["D:\\Quan\\In\\thuc_don.pdf", "D:\\Quan\\In\\anh\\1.png", "D:\\Quan\\In\\_tmp\\nhap.pdf"], "tài liệu ở chỗ để tạm thì để riêng, nhật ký và tệp .log thì không");
  assert.deepEqual(names("return tim()", { ra: "D:/Moi/hop_dong.docx" }), ["D:\\Moi\\hop_dong.docx"], "tên nằm trong kết quả");
  assert.deepEqual(names("doc('D:/')"), []);
  const all = addSaved(nothingSeen(), [...files.filter(f => !/NHAT_KY/.test(f.path)), ...Array.from({ length: 40 }, (_, i) => ({ path: `D:\\Quan\\In\\t${i}.json`, t: NOW }))]), kept = all.saved;
  assert.equal(kept.length, 24);
  assert.deepEqual(all.temp.map(x => x[0]), ["D:\\Quan\\In\\_tmp\\nhap.pdf"]);
  assert.match(kept[0][0], /hop_dong\.docx$/, "tài liệu đứng trước tệp phụ");
  assert.deepEqual(namedLike("Soạn hợp đồng thuê mặt bằng", [{ path: "C:\\Users\\X\\Downloads\\Hop_dong_thue_mat_bang_v2.docx", t: 2 }, { path: "D:\\Quan\\mat_bang.png", t: 3 }]).map(f => f.path), ["C:\\Users\\X\\Downloads\\Hop_dong_thue_mat_bang_v2.docx"]);
  assert.deepEqual(namedLike("In tệp", [{ path: "D:\\In tệp.pdf", t: 1 }]), [], "tên việc quá ngắn thì không đoán");
});

test("kể lại: điều thấy đứng trước, lời AI báo nói rõ là chưa kiểm, không thấy gì thì nói không thấy", () => {
  const told = (...args) => outcomeOf(...args).told;
  const seen = { did: [["xuất D:\\Quan\\a.pdf", NOW, 1], ['bấm "Lưu" trong Excel', NOW + MINUTE, 3]], saved: [["D:\\Quan\\a.pdf", NOW], ["D:\\Quan\\b.png", NOW], ["D:\\Quan\\c.png", NOW + MINUTE]], out: [[NOW, "40 trang"], [NOW + 2 * MINUTE, "đủ 12 món"]], said: [[NOW, "xong bìa"]] };
  assert.deepEqual(told(seen, clock), [
    'Đã thấy: xuất D:\\Quan\\a.pdf 20:00; bấm "Lưu" trong Excel (3 lần, tới 20:01).', "Đã thấy tệp lưu trong lúc làm, tới 20:01: D:\\Quan\\ (b.png, c.png).",
    "AI báo lúc 20:00, chưa ai kiểm: xong bìa", "Lượt cuối 20:02 trả về: đủ 12 món", "Lượt 20:00 trả về: 40 trang"]);
  assert.match(told({ ...nothingSeen(), like: [["C:\\X\\Downloads\\a.docx", NOW]] }, clock)[0], /^Có lẽ là kết quả, vì tên giống việc này: C:\\X\\Downloads\\a\.docx \(lưu 20:00\)/);
  assert.match(told({ ...nothingSeen(), temp: [["D:\\Quan\\_tmp\\nhap.pdf", NOW]] }, clock)[0], /^Đã thấy tệp để tạm, có thể nay đã xóa: D:\\Quan\\_tmp\\nhap\.pdf/);
  assert.doesNotMatch(told({ ...seen, temp: [["D:\\Quan\\_tmp\\nhap.pdf", NOW]] }, clock).join(), /để tạm/, "có kết quả thật thì không kể tệp tạm");
  assert.match(told(nothingSeen(), clock)[0], /^Chỉ thấy đọc và tra cứu/);
  assert.match(told({ ...nothingSeen(), quiet: 1 }, clock)[0], /^Có đọc tin nhắn riêng/);
});

test("nhiều tệp thì viết gọn, phần chưa kể vẫn tìm được; bản cất đi và chỗ làm dở thì không kể", () => {
  assert.equal(byFolder(["D:\\Quan\\In\\bia\\a.pdf", "D:\\Quan\\In\\bia\\b.pdf", "D:\\Quan\\In\\ruot\\c.pdf", "D:\\Quan\\In\\d.pdf"]), "trong D:\\Quan\\In\\: bia\\ (a.pdf, b.pdf); ruot\\c.pdf; d.pdf");
  assert.equal(byFolder(["D:\\Quan\\a.pdf", "D:\\Khac\\b.pdf"]), "D:\\Quan\\a.pdf; D:\\Khac\\b.pdf");
  const { told, more } = outcomeOf({ ...nothingSeen(), did: [["ghi D:\\Quan\\a.md", NOW, 2], ["sửa D:\\Quan\\a.md", NOW, 1], ["ghi D:\\Quan\\b.md", NOW + MINUTE, 1]], saved: Array.from({ length: 11 }, (_, i) => [`D:\\Quan\\ban_${i}.pdf`, NOW]) }, clock);
  assert.equal(told[0], "Đã thấy: sửa D:\\Quan\\a.md 20:00; ghi D:\\Quan\\ (a.md, b.md) tới 20:01.");
  assert.match(told[1], /ban_0\.pdf.*ban_7\.pdf\); và 3 tệp nữa\.$/);
  assert.equal(more, "Tệp khác lưu trong lúc làm: D:\\Quan\\ (ban_8.pdf, ban_9.pdf, ban_10.pdf)");
  const kept = addSaved(nothingSeen(), ["D:\\Quan\\99_BAN_CU\\thuc_don.docx", "D:\\Quan\\99_BAN_CU\\bia.docx", "D:\\Quan\\_kiem_word\\v2.pdf"].map((path, i) => ({ path, t: NOW + i })));
  assert.deepEqual(outcomeOf(kept, clock).told, ["Đã thấy cất bản cũ của: bia.docx, thuc_don.docx."], "bản cất đi nói lên tệp nào sắp sửa, không phải là kết quả");
  for (const name of ["99_BAN_CU", "_BAN_GOC_truoc_doi_ngay_26-12", "_SAO_LUU_truoc_ra_the_thuc", "Bản cũ", "_CU_DA_THAY", "_khong_dung", "backup"]) assert.deepEqual([isPassing(`D:\\Quan\\${name}\\a.pdf`), isScratch(`D:\\Quan\\${name}\\a.pdf`)], [true, false], name);
  for (const name of ["_tmp_xem", "_kiem_word", "_clips", "_tv3_build", ".git", "_Chạy thử"]) assert.deepEqual([isPassing(`D:/Quan/${name}/a.pdf`), isScratch(`D:/Quan/${name}/a.pdf`)], [true, true], name);
  for (const name of ["_IN_HOM_NAY", "BAN_CUNG_CAP", "thu_chi", "HO_SO_GOC", "_tai_lieu_khac", "_cong_cu"]) assert.equal(isPassing(`D:\\Quan\\${name}\\a.pdf`), false, name);
  assert.deepEqual(["Soạn hợp đồng", "Mô hình quán 3D", "Đăng bài", "Xem trang 7", "Kiểm tra giá", "Tra quy định", "Kiem bien ban", "Mo ho so"].map(task => handedMs(task) / MINUTE), [60, 60, 60, 10, 10, 10, 10, 10]);
});

test("đoán tệp theo tên: không nhận tệp của việc khác, tệp lưu quá lâu sau việc chỉ xem", async () => {
  const db = auditDb(), at = NOW - 5 * HOUR, file = name => `D:\\Quan\\${name}`;
  await jobTrail(db).jobs();
  const saved = [{ path: file("Hop_dong_thue_mat_bang.docx"), t: at + 5 * MINUTE }, { path: file("Bien_ban_thue_mat_bang_quan.pdf"), t: at + 30 * MINUTE }], files = (from, to) => saved.filter(f => f.t >= from && f.t <= to);
  const go = (task, i, code) => noteJob(db, { task, code, run: ok("xong bước này") }, at + i * MINUTE, { saved: files, from: at + i * MINUTE - 5_000, waitMs: 1 });
  await go("Hợp đồng thuê mặt bằng", 5, 'luu("D:/Quan/Hop_dong_thue_mat_bang.docx")');
  await go("Sửa giá thuê mặt bằng", 6, "sua()"); await go("Xem biên bản thuê mặt bằng", 7, "xem()");
  await jobTrail(db, () => files).jobs();
  const seen = Object.fromEntries(db.prepare("SELECT task, seen FROM memory_jobs WHERE key <> ''").all().map(r => [r.task, r.seen && JSON.parse(r.seen)]));
  assert.deepEqual(seen["Hợp đồng thuê mặt bằng"].saved.map(x => x[0]), [file("Hop_dong_thue_mat_bang.docx")]);
  assert.deepEqual(seen["Sửa giá thuê mặt bằng"].like.map(x => x[0]), [file("Bien_ban_thue_mat_bang_quan.pdf")], "hợp đồng đã là của việc kia");
  assert.equal(seen["Xem biên bản thuê mặt bằng"], "", "lưu 23 phút sau một việc chỉ xem thì không phải của nó");
});

test("hỏi đúng tên việc thì việc ấy đứng đầu, dù nhật ký có mục nói tới nhiều chữ giống thế; chữ máy in ra không làm lệch độ hiếm", async () => {
  const db = auditDb(), at = NOW - 40 * HOUR, book = join(logs, "NHAT_KY_KHAC.md");
  writeFileSync(book, "# Nhật ký\n\n" + ["Đổi ngày in thực đơn", "In lại bảng giá", "Dán tờ rơi thực đơn mùa đông ở cửa"].map((title, i) => `### 2026-11-2${i} 09:00 – Claude – ${title}\n- Thực đơn mùa đông in từng tệp sang giấy bìa, đổi ngày trên thực đơn mùa đông.\n`).join("\n"));
  try {
    await jobTrail(db).jobs();
    for (let i = 0; i < 6; i++) await noteJob(db, { task: "In thực đơn mùa đông từng tệp", code: `in(${i})`, run: ok(`máy in nhận tệp ${i + 1}, mã lượt P${i}`) }, at + i * MINUTE, { saved: () => [], from: at, waitMs: 1 });
    const { results } = await remember(db).recall({ query: "in thực đơn mùa đông từng tệp xong chưa" });
    assert.equal(results[0].title, "In thực đơn mùa đông từng tệp", JSON.stringify(results.map(r => r.title)));
    assert.match(results[0].text, /Lượt cuối .* trả về: máy in nhận tệp 6/);
  } finally { rmSync(book); }
});

test("cắt câu kể kết quả ở đâu thì vẫn còn phần nói nó chắc tới đâu", async () => {
  const db = auditDb(), at = NOW - 30 * HOUR;
  await jobTrail(db).jobs();
  const names = ["ban_ghe", "den_treo", "ly_su", "am_dun", "quay_bar", "rem_cua", "bien_hieu"].map(name => `D:\\Quan\\Trang tri quan nam 2026 dot hai ban day du\\${name}_kich_thuoc_va_gia_tien_chi_tiet_theo_tung_mon.xlsx`), files = () => names.map(path => ({ path, t: at }));
  await noteJob(db, { task: "Bảng giá đồ trang trí", code: String.raw`luu("D:/Quan/Trang tri quan nam 2026 dot hai ban day du")`, run: ok("đủ") }, at, { saved: files, from: at - 5_000, waitMs: 1 });
  const [hit] = (await remember(db).recall({ query: "bảng giá đồ trang trí, tệp biển hiệu bien_hieu để đâu" })).results;
  assert.match(hit.text, /Đã thấy tệp lưu trong lúc làm, tới 14:00: … .*bien_hieu/);
});

test("hỏi việc ấy xong chưa thì được điều đã thấy; việc vài lượt có làm ra gì cũng nhớ, việc chỉ xem thì không", async () => {
  const db = auditDb(), at = NOW - 26 * HOUR, trail = jobTrail(db);
  await trail.jobs();
  const saved = [], files = (from, to) => saved.filter(f => f.t >= from && f.t <= to);
  const go = (task, i, code, run, w) => noteJob(db, { task, code, run, witness: w }, at + i * MINUTE, { saved: files, from: at + i * MINUTE - 5_000, waitMs: 1 });
  const w = new Witness(); w.note("xuất D:\\Quan\\to_roi.pdf"); w.note('bấm "Lên lịch" trong business.facebook.com');
  saved.push({ path: "D:\\Quan\\to_roi_ban_in.docx", t: at + MINUTE - 1_000 }, { path: "D:\\Khac\\x.docx", t: at + MINUTE - 1_000 }, { path: "C:\\Users\\X\\Downloads\\To_roi_khai_truong_ban_cuoi.pdf", t: at + 40 * MINUTE });
  await go("Làm tờ rơi khai trương", 0, 'tools.brain_start({yeu_cau:"làm tờ rơi khai trương, hẹn giờ đăng luôn"})', ok({ muc: 2 }));
  await go("Làm tờ rơi khai trương", 1, 'xuat("D:/Quan/to_roi_ban_in.docx")', ok({ gio_dang: "19:30 ngày 02/12", trang: 2 }), w);
  await go("Xem giá gừng", 2, "return gia()", ok("35.000 đồng"));
  const memory = remember(db, files), answer = await memory.recall({ query: "tờ rơi khai trương làm xong chưa, hẹn đăng lúc nào" }), [hit] = answer.results;
  assert.equal(hit.source, "chua_ghi_nhat_ky", JSON.stringify(answer));
  for (const part of [/\(2 lượt, tới 18:01\)/, /Đã thấy: xuất D:\\Quan\\to_roi\.pdf 18:01; bấm "Lên lịch" trong business\.facebook\.com 18:01\./, /tệp lưu trong lúc làm, tới 18:00: D:\\Quan\\to_roi_ban_in\.docx/, /Có lẽ là kết quả.*To_roi_khai_truong_ban_cuoi\.pdf \(lưu 18:40\)/, /Lượt cuối 18:01 trả về: gio_dang: 19:30 ngày 02\/12/]) assert.match(hit.text, part);
  assert.doesNotMatch(hit.text, /Khac/);
  assert.equal(memory.status().jobs, 1, "việc một lượt chỉ xem giá thì không thành mục nhớ");
  assert.match((await memory.recall({ limit: 3 })).results.map(r => r.text).join("\n"), /to_roi\.pdf/, "kể việc mới nhất thì có luôn kết quả");
  assert.ok((await memory.forTask("làm tờ rơi khai trương, hẹn giờ đăng")).some(r => /to_roi\.pdf/.test(r.text)), "chat mới được nhờ làm tiếp thì thấy ngay");
});

test("bảng cũ từ 0.43 được thêm cột; việc cũ không ai theo dõi thì không nói là không thấy gì", async () => {
  const db = auditDb();
  db.exec("CREATE TABLE memory_jobs(id INTEGER PRIMARY KEY, key TEXT NOT NULL, task TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, runs INTEGER NOT NULL, asked TEXT NOT NULL, files TEXT NOT NULL, logged INTEGER NOT NULL)");
  const add = db.prepare("INSERT INTO memory_jobs(key,task,first,last,runs,asked,files,logged) VALUES(?,?,?,?,?,?,?,0)"), day = NOW - 30 * HOUR;
  add.run("", "", 0, 0, 0, "[]", "[]"); add.run("son lai ban ghe", "Sơn lại bàn ghế", day, day + MINUTE, 7, '["sơn lại bàn ghế màu xanh"]', "[]"); add.run("dong ke go", "Đóng kệ gỗ", NOW - 3 * HOUR, NOW - 2 * HOUR, 7, '["đóng kệ gỗ thông"]', "[]");
  const memory = remember(db);
  assert.equal((await memory.recall({ query: "sơn lại bàn ghế màu gì" })).results[0].text, "Lời nhờ: sơn lại bàn ghế màu xanh (7 lượt, tới 14:01)");
  noteJob(db, { task: "Đóng kệ gỗ", code: "return 1", run: ok({ da_dong: 3 }) }, NOW - HOUR);
  await memory.refresh(true);
  const [shelf] = (await memory.recall({ query: "đóng kệ gỗ tới đâu rồi" })).results;
  assert.match(shelf.text, /\(8 lượt, tới 19:00\) \/\/ Lượt cuối 19:00 trả về: da_dong: 3/, "việc đang dở lúc lên bản mới vẫn giữ được phần sau");
});

test("chạy qua code_run: lệnh JS, lệnh gọi từ Python và tệp vừa lưu đều vào trí nhớ", async () => {
  mock.timers.reset();
  const home = mkdtempSync(join(dirname(dirname(fileURLToPath(import.meta.url))), "thu-ket-qua-")), db = auditDb();
  try {
    await jobTrail(db).jobs();
    let handler;
    const inner = async name => { if (name === "coc_coc_click") pressed("Đăng", "quan.vn"); return { structuredContent: { ok: true } }; };
    registerCodeRunTool({ runtime: { config: { accessMode: { mode: "open" }, dataDir: home, writeEnabled: true }, store: { db }, files: {} }, server: { _registeredTools: { fs_apply_write: { enabled: true }, coc_coc_click: { enabled: true } }, registerTool(name, _schema, fn) { if (name === "code_run") handler = fn; } } },
      { listTools: async () => [{ name: "fs_apply_write", annotations: {} }, { name: "coc_coc_click", annotations: {} }], innerCall: inner });
    const answer = await handler({ task: "Đăng bài khai trương", code: 'await tools.fs_apply_write({path:"D:/Quan/bai.md",content:"x"}); await tools.coc_coc_click({selector_id:"a"}); return { bai: "đã lên trang " + 1 };' }, {});
    assert.equal(answer.isError, undefined, JSON.stringify(answer).slice(0, 400));
    const { seen, made } = db.prepare("SELECT seen, made FROM memory_jobs WHERE key <> ''").get(), kept = JSON.parse(seen);
    assert.equal(made, 1);
    assert.deepEqual(kept.did.map(x => x[0]), ["ghi D:\\Quan\\bai.md", 'bấm "Đăng" trong quan.vn']);
    assert.deepEqual(kept.out.map(x => x[1]), ["bai: đã lên trang 1"]);
    const recent = new RecentFiles(join(home, "recent.sqlite"), [home]);
    writeFileSync(join(home, "bang_gia.csv"), "a"); await recent.scan(home, true);
    assert.ok(recent.between(Date.now() - MINUTE, Date.now() + MINUTE).some(f => f.path.endsWith("bang_gia.csv")));
    assert.deepEqual(recent.between(0, 1), []);
    recent.stop(); recent.db.close();
  } finally { mock.timers.enable({ apis: ["Date"], now: NOW }); rmSync(home, { recursive: true, force: true }); }
});

test("bấm thật trong Chrome và trong ứng dụng Windows: bấm xong mới ghi, kèm chỗ đã bấm; hỏng hay bị chặn thì không", async () => {
  const url = "https://www.quan-tra.test/bai", saw = async fn => { const w = new Witness(); try { await watched(w, fn); } catch { /* hỏng thì không được ghi gì */ } return [...w.did.keys()]; };
  const page = (control, outcome = { ok: true, clicked: true, changed: ["dialogs"] }) => {
    const live = { tag: "div", type: "", role: "button", name: "", text: "", href: "", value: "", disabled: false, formAssociated: false, download: false, contentEditable: false, bounds: null, ...control };
    const chrome = new CocCocBridgeService({ audit() {} });
    chrome.pulse({ tabId: 7, url, title: "Quán", active: false, visible: false, focused: false, bridgeVersion: "0.4.1" });
    chrome.selectors.set("s", { tabId: 7, expiresAt: Date.now() + HOUR, meta: live });
    chrome.guardTabMutation = () => ({ releaseEphemeral() {} });
    chrome.issue = async (_id, type) => type === "real_target" ? { ok: true, result: { ok: true, planId: `cocsel-${"a".repeat(24)}`, url, rect: { left: 10, top: 20, width: 100, height: 30 }, point: { x: 60, y: 35 }, controls: [live] } } : { ok: true, result: outcome };
    return chrome;
  };
  const click = (control, outcome) => saw(() => page(control, outcome).action({ action: "click", selectorId: "s" }));
  assert.deepEqual(await click({ name: "Lưu" }), ['bấm "Lưu" trong quan-tra.test']);
  assert.deepEqual(await click({ name: "Xem thêm" }), []);
  assert.deepEqual(await click({ name: "Lưu" }, { ok: false, clicked: false, error: "real_click_not_sent:element_under_point_changed" }), []);
  assert.deepEqual(await click({ name: "Thanh toán" }), []);

  const app = answer => new DesktopAppService({ accessMode: { mode: "open", credentialGuard: true }, desktopEnabled: true, screenEnabled: true, emergencyStop: false }, { audit() {} }, { worker: { status: () => ({ online: true }), stop() {}, request: async p =>
    p.op === "windows" ? { windows: [{ w: 1, app: "SoQuan", title: "Sổ quán", pid: 4 }] }
    : p.op === "look" ? { id: 5, w: 1, app: "SoQuan", title: "Sổ quán", tops: [{ w: 1, title: "Sổ quán", cls: "WinForm", main: true }], nodes: [{ i: 0, t: "window", w: 1, r: [0, 0, 800, 600] }, { i: 1, p: 0, w: 1, t: "button", b: true, n: "Lưu", r: [10, 100, 80, 24] }, { i: 2, p: 0, w: 1, t: "button", b: true, n: "Thu nhỏ", r: [10, 140, 80, 24] }] }
    : answer() } });
  const act = async (input, answer = () => ({ how: "ok" })) => { const service = app(answer), { id } = await service.look({ op: "look", w: 1 }); return saw(() => service.act({ w: 1, ...(input.i ? { id } : {}), ...input })); };
  assert.deepEqual(await act({ op: "click", i: 1 }), ['bấm "Lưu" trong SoQuan']);
  assert.deepEqual(await act({ op: "click", i: 2 }), []);
  assert.deepEqual(await act({ op: "click", i: 1 }, () => { throw new Error("DISABLED: nút đang khóa."); }), []);
  assert.deepEqual(await act({ op: "menu", value: "Tệp > Lưu" }), ['bấm "Lưu" trong SoQuan']);
  assert.deepEqual(await act({ op: "keys", value: "CTRL+S" }), ["nhấn CTRL+S trong SoQuan"]);
  assert.deepEqual(await act({ op: "keys", value: "TAB" }), []);
});
