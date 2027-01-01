// 0.48.1: đếm lại trí nhớ dài hạn trên hai ngày việc thật. Mỗi bài thử là một lỗi đã thấy lúc đếm; quán trà dưới đây là chuyện bịa.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after, before, mock } from "node:test";
import { LogWords, LongMemory, resolveLongMemory, tellsOfWork } from "../dist/long-memory.js";
import { readEntries } from "../dist/memory-entries.js";
import { MemoryIndex } from "../dist/memory-index.js";
import { jobTrail, noteJob, onlyReads } from "../dist/memory-jobs.js";
import { clausesOf, readQuery } from "../dist/memory-text.js";

const NOW = new Date(2026, 10, 30, 20, 0).getTime(), MINUTE = 60_000, HOUR = 60 * MINUTE;
const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute).getTime();
const LOG = `# Nhật ký quán Sao Mai
### 2026-11-02 09:10 – Claude – Chốt thực đơn mùa đông
- Chốt 12 món, bỏ món sữa đậu.
### 2026-11-05 14:30 – Claude – Sửa máy pha
- Máy hỏng vì gioăng bơm bị rách, thay gioăng mới hết 420.000 đồng.
### 2026-11-15 16:20 – Claude – Đổi giá trà gừng
- Từ 16/11 trà gừng tăng lên 39.000 đồng một ly vì gừng tươi lên giá.
### 2026-11-18 10:00 – Claude – Cài phần mềm bán hàng
- Đã cài TeaBrew lên máy quầy, sổ cũ chuyển hết sang đó.
### 2026-11-19 09:00 – Claude – Xem phần mềm ở quán bạn
- Quán bạn cũng dùng tea brew, trả 90.000 đồng một tháng.
### 2026-11-29 18:00 – Claude – Hợp đồng thuê mặt bằng
- Chủ nhà đồng ý ký tiếp 2 năm, tiền thuê 14 triệu một tháng, trả vào ngày 5.
`;
const BOOK = `# Sổ lỗi của quán
## Cách ghi
- Mỗi lỗi một dòng: ngày giờ, máy nào, lỗi gì, cách tạm.

### 2026-11-20 09:00 – Claude – Thay bàn ghế ngoài hiên (đợt 2)
- Thay sáu ghế gãy, còn hai bàn chờ thợ.
- 21/11/2026 08:15 | may_in | Giấy kẹt ở khay hai khi in hóa đơn dài | Tạm: kéo khay ra rồi đẩy lại | #L0a1b2c
- 22/11/2026 10:30 | may_pha.dun_nuoc | Nước chỉ tới 70 độ | Tạm: đun hai lần | #Lffee11
  Thợ hẹn sáng thứ hai tới xem.
- 23/11/2026 07:05 | Claude | Quên tắt đèn biển hiệu cả đêm
\`\`\`
- 24/11/2026 09:00 | mau_ghi | dòng mẫu trong phần hướng dẫn
\`\`\`

### 2026-11-25 18:00 – Claude – Đổi ca
- Ca tối đóng cửa 22 giờ.
- 26/11/2026 09:40 | ĐÃ SỬA #L0a1b2c | thay con lăn khay hai, in thử 30 tờ không kẹt
### 2026-11-27 18:00 – Claude – Kê lại quầy
- Quầy quay ra cửa.
`;
const read = (text, file = "quan/NHAT_KY.md", more) => readEntries(file, "quan", text, { mtime: NOW, now: NOW, ...more });
const textOf = entry => entry.units.map(u => u.text).join("\n");

let dir, memory;
// Bộ hẹn giờ ghi tệp không giữ tiến trình sống: trong bài thử thì phải có gì đó giữ.
const hold = setInterval(() => {}, 1_000);
before(() => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  dir = mkdtempSync(join(tmpdir(), "nhd-viec-that-"));
  mkdirSync(join(dir, "logs")); writeFileSync(join(dir, "logs", "NHAT_KY_QUAN.md"), LOG); writeFileSync(join(dir, "logs", "SO_LOI_QUAN.md"), BOOK);
  memory = new LongMemory(() => resolveLongMemory({ sources: [join(dir, "logs", "*.md")] }), () => "");
});
after(() => { clearInterval(hold); mock.timers.reset(); rmSync(dir, { recursive: true, force: true }); });
const ask = query => memory.recall({ query });

// ---- Sổ ghi mỗi việc một dòng ----

test("mỗi dòng có ngày giờ trong sổ là một mục mang tên và giờ của nó, kèm lần đã sửa", () => {
  const all = read(BOOK, "quan/SO_LOI.md"), named = title => all.find(e => e.title === title);
  const jam = named("may_in");
  assert.equal(jam.time, at(21, 8, 15)); assert.equal(jam.clock, "08:15"); assert.equal(jam.row, true); assert.equal(jam.kind, "log");
  assert.equal(textOf(jam), "Giấy kẹt ở khay hai khi in hóa đơn dài | Tạm: kéo khay ra rồi đẩy lại | #L0a1b2c\nĐÃ SỬA 26/11/2026 09:40: thay con lăn khay hai, in thử 30 tờ không kẹt", "lần sửa ghi dưới một tiêu đề khác vẫn về đúng lỗi của nó");
  assert.match(textOf(named("may_pha.dun_nuoc")), /70 độ[^]*Thợ hẹn sáng thứ hai/, "dòng thụt vào là phần tiếp của dòng trên");
  assert.ok(all.some(e => e.row && e.title === "" && /^Quên tắt đèn/.test(textOf(e))), "tên AI đứng đầu dòng không phải tên việc");
  assert.ok(!all.some(e => e.title === "mau_ghi"), "dòng trong khung mẫu thì để nguyên");
  const chairs = named("Thay bàn ghế ngoài hiên (đợt 2)");
  assert.match(textOf(chairs), /sáu ghế gãy/); assert.doesNotMatch(textOf(chairs), /khay hai|70 độ|Quên tắt/);
  assert.equal(all.filter(e => e.row).length, 3);
});

test("thêm một dòng vào sổ thì chỉ dòng ấy phải đọc lại; sổ chỉ có dòng, không có tiêu đề, cũng là nhật ký", () => {
  const before = read(BOOK, "quan/SO_LOI.md"), known = new Map(before.map(e => [e.key, e])), now = read(`${BOOK}- 28/11/2026 11:00 | tu_lanh | Không lạnh | Tạm: rút điện cắm lại | #L123456\n`, "quan/SO_LOI.md", { reuse: known });
  assert.deepEqual(now.filter(e => !before.includes(e)).map(e => e.title), ["tu_lanh"]);
  const list = `# Sổ giao hàng\n${Array.from({ length: 14 }, (_, i) => `- ${i + 1}/11/2026 09:00 | khách số ${i + 1} | giao ${i + 2} hộp trà`).join("\n")}\n`, rows = read(list, "quan/GIAO.md");
  assert.deepEqual([rows.length, new Set(rows.map(e => e.kind)).size, rows[0].kind, rows[13].time], [14, 1, "log", at(14, 9)]);
  assert.equal(read("# Bảng giá\n- 1/11/2026 09:00 | trà gừng | 39.000\n- Trà sen 45.000\n", "quan/GIA.md").find(e => !e.row).kind, "page", "vài dòng như thế không biến một trang thành nhật ký");
});

test("hỏi một lỗi trong sổ thì ra đúng lỗi ấy và biết đã sửa chưa; kể việc mới nhất thì không kể từng dòng lỗi", async () => {
  const [hit] = (await ask("máy in kẹt giấy ở khay hai sửa chưa")).results;
  assert.equal(hit.title, "may_in"); assert.match(hit.date, /^21\/11/);
  assert.match(hit.text, /kẹt ở khay hai[^]*ĐÃ SỬA 26\/11\/2026 09:40: thay con lăn/);
  const latest = (await memory.recall({})).results.map(r => r.title);
  assert.ok(latest.includes("Kê lại quầy") && !latest.includes("may_in"), latest.join(" | "));
  assert.ok((await memory.recall({ source: "so loi quan", limit: 20 })).results.some(r => r.title === "may_in"), "gọi tên sổ thì vẫn kể");
});

// ---- Việc nào đã có người ghi nhật ký ----

test("một việc chỉ bị coi là đã ghi nhật ký khi có mục kể đúng về nó", () => {
  const job = { task: "In bộ giấy chân đế tủ trà", first: at(28, 9), last: at(28, 9, 40) };
  const told = (row, { file, ...change } = {}) => new LogWords([...read(LOG), ...read(`${row}\n`, file)].filter(tellsOfWork)).tell({ ...job, ...change });
  const entry = (head, ...lines) => `### ${head}\n${lines.map(x => `- ${x}`).join("\n")}\n### 2026-11-01 08:00 – Claude – Mở quán\n- x\n### 2026-11-01 09:00 – Claude – Lau bàn\n- x\n`;
  assert.equal(told(entry("2026-11-28 10:05 – Claude – In bộ giấy chân đế tủ trà", "In hai bản, đã ký.")), true);
  assert.equal(told(entry("2026-11-28 08:55 – Claude – In bộ giấy chân đế tủ trà", "In hai bản.")), true, "giờ viết trong tiêu đề sớm hơn vài phút là chuyện thường");
  assert.equal(told(entry("2026-11-28 07:30 – Claude – In bộ giấy chân đế tủ trà", "In hai bản.")), false, "ghi trước khi việc bắt đầu thì là lần in khác");
  assert.equal(told(entry("2026-11-28 – Claude – In bộ giấy chân đế tủ trà", "In hai bản.")), true, "không ghi giờ thì tính cả ngày");
  assert.equal(told(entry("2026-11-28 10:05 – Claude – In bộ giấy, chân để tựa tủ trà", "In hai bản.")), false, "chân để không phải chân đế");
  assert.equal(told(entry("2026-11-28 10:05 – Claude – In bo giay chan de tu tra", "Da in hai ban, da ky ten va dong dau day du.")), true, "mục viết không dấu thì so không dấu");
  assert.equal(told(entry("2026-11-28 10:05 – Claude – Việc trong ngày", "In tờ rơi khai trương.", "Mua bộ ấm mới, giấy gói quà.", "Sơn lại chân quầy.", "Thay đế lót ly, kê tủ trà.")), false, "gom chữ từ bốn việc khác nhau trong một mục dài");
  assert.equal(told(entry("2026-11-28 10:05 – Claude – Việc trong ngày", "In tờ rơi khai trương.", "In bộ giấy chân đế cho tủ trà.", "Mua ấm mới.")), true);
  assert.equal(told("# Sổ lỗi\n### 2026-11-27 09:00 – Claude – Đợt 1\n- x\n### 2026-11-27 10:00 – Claude – Đợt 2\n- x\n### 2026-11-27 11:00 – Claude – Đợt 3\n- 28/11/2026 09:20 | may_in | In bộ giấy chân đế tủ trà thì kẹt giấy | Tạm: đẩy lại khay\n", { file: "quan/SO_LOI.md" }), false, "sổ lỗi chỉ nhắc tên việc làm chỗ gặp lỗi");
});

// ---- Câu hỏi ----

test("tên ghép đáng giá bằng một chữ, và viết kiểu nào cũng gặp nhau", async () => {
  const weight = query => readQuery(query).slots.reduce((n, s) => n + s.weight, 0), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`);
  near(weight("giá TeaBrew"), weight("giá Teabrew"));
  const { slots, pairs } = readQuery("giá TeaBrew mới"), named = pairs.map(([a, b]) => `${slots[a].fold}-${slots[b].fold}`);
  assert.deepEqual(named, ["gia-teabrew", "brew-moi"], "các mảnh của một tên không phải là những chữ đứng cạnh nhau");
  for (const query of ["TeaBrew", "tea brew"]) assert.deepEqual((await ask(query)).results.map(r => r.title).sort(), ["Cài phần mềm bán hàng", "Xem phần mềm ở quán bạn"], query);
  assert.equal((await ask("teabrew")).results[0].title, "Cài phần mềm bán hàng");
  for (const name of ["KemCheese", "PhoBun"]) assert.match((await ask(`giá phần mềm ${name} quầy`)).note, new RegExp(`Not found anywhere: ${name}\\.`), "tên lạ chỉ kể một lần");
});

test("câu hỏi gom nhiều điều: hỏi riêng từng khúc, nói rõ khúc nào tìm thấy", async () => {
  assert.deepEqual(clausesOf("giá trà gừng, lịch giao trà sen; máy bàn và hợp đồng 1,5 năm"), ["giá trà gừng", "lịch giao trà sen", "hợp đồng 1,5 năm"], "một từ thì quá rộng, dấu phẩy trong con số không phải chỗ chia");
  assert.deepEqual(clausesOf("giá trà gừng hiện nay"), []);
  const { note, results } = await ask("lịch bay Nha Trang của gia đình chị Lụa, đổi giá trà gừng, kết quả bóng đá tối thứ bảy, tiền thuê mặt bằng một tháng");
  assert.match(note, /^Not certain: no entry covers the whole question, only "đổi giá trà gừng", "tiền thuê mặt bằng một tháng"\./);
  const text = results.map(r => r.text).join("\n");
  assert.match(text, /39\.000/); assert.match(text, /14 triệu/);
  assert.ok(JSON.stringify(results).length < 1_600, String(JSON.stringify(results).length));
});

test("không đủ chữ để chắc: khớp nhiều chữ hiếm thì vẫn đưa, khớp ít thì nói là không có kèm một đoạn gần nhất", () => {
  const index = new MemoryIndex(); index.setFile("a", read(LOG));
  const look = query => index.search(query, { now: NOW });
  const long = look("gioăng bơm máy pha bị rách Siemens Bosch Electrolux bảo hành trung tâm Cầu Giấy Hoàn Kiếm phiếu hẹn tổng đài");
  assert.ok(long.coverage < index.options.floor && !long.none && !long.sure, JSON.stringify([long.coverage, long.none]));
  assert.match(long.hits[0].units[0].text, /gioăng bơm bị rách/);
  const thin = look("thay gioăng cửa tủ lạnh");
  assert.deepEqual([thin.none, thin.sure, thin.hits.length, thin.hits[0]?.units.length], [true, false, 1, 1]);
  assert.ok(thin.hits[0].units[0].text.length <= 250);
  assert.deepEqual(look("vé xem bóng đá Ngoại hạng Anh").hits, []);
});

test("không tìm thấy mà có đoạn gần nhất thì câu báo nói rõ nó có lẽ là chuyện khác", async () => {
  const { note, results } = await ask("thay gioăng cửa tủ lạnh");
  assert.match(note, /^Nothing about this in \d+ remembered entries, the nearest is most likely something else\. .*otherwise say it is not recorded\.$/);
  assert.equal(results.length, 1);
  const two = await ask("thay gioăng cửa tủ lạnh\ntiền thuê mặt bằng một tháng");
  assert.equal(two.note, 'Nothing about "thay gioăng cửa tủ lạnh".');
  assert.doesNotMatch(JSON.stringify(two.results), /gioăng/, "câu kia đã trả lời chắc thì thôi đoán");
});

// ---- Tệp lưu lúc một lượt đang chạy ----

test("lượt chỉ đọc không nhận tệp của việc chạy cùng lúc, trừ khi mã gọi đúng tên nó", async () => {
  const tools = { fs_read: { annotations: { readOnlyHint: true } }, fs_apply_write: { annotations: { readOnlyHint: false } }, la: undefined };
  assert.equal(onlyReads(undefined, [{ name: "fs_read" }], tools), true);
  assert.equal(onlyReads("js", [], tools), true);
  assert.equal(onlyReads("js", [{ name: "fs_read" }, { name: "fs_apply_write" }], tools), false);
  assert.equal(onlyReads("js", [{ name: "la" }], tools), false, "lệnh lạ thì coi như có ghi");
  for (const lang of ["py", "ps"]) assert.equal(onlyReads(lang, [], tools), false, "Python và PowerShell ghi thẳng được ra đĩa");

  const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, action TEXT, status TEXT, detail TEXT)");
  await jobTrail(db).jobs();
  const start = NOW - 4 * HOUR, path = "D:\\Quan\\In\\phieu_thu.pdf", saved = [{ path, t: start + 1_000 }];
  const go = (task, code, reads) => noteJob(db, { task, code, run: { ok: true, value: { moi_luu: [path] }, logs: [], calls: [{ name: "fs_recent" }] } }, start + 3_000, { saved: (from, to) => saved.filter(f => f.t >= from && f.t <= to), from: start, reads, waitMs: 1 });
  const kept = task => JSON.parse(db.prepare("SELECT seen FROM memory_jobs WHERE task = ?").get(task).seen).saved.map(x => x[0]);
  await go("Hỏi giá trà sen", 'tools.fs_recent({root:"D:/Quan/In"})', true);
  assert.deepEqual(kept("Hỏi giá trà sen"), [], "kết quả có nhắc tới tệp vẫn không phải là nó lưu");
  await go("In phiếu thu tháng 11", 'tools.fs_recent({root:"D:/Quan/In"})', false);
  assert.deepEqual(kept("In phiếu thu tháng 11"), [path]);
  await go("Chờ xuất phiếu thu", 'tools.fs_recent({query:"phieu_thu.pdf"})', true);
  assert.deepEqual(kept("Chờ xuất phiếu thu"), [path], "chờ tệp do việc nền của chính nó xuất ra");
});
