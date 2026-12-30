// Trí nhớ dài hạn 0.43.0: tìm trong nhật ký, trang luật, ghi nhớ và quy trình. Quán trà dưới đây là chuyện bịa.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after, before, mock } from "node:test";
import { renderValue } from "../dist/code-run-format.js";
import { hintFor } from "../dist/code-run-hints.js";
import { DEFAULT_LONG_MEMORY, LongMemory, expandSource, resolveLongMemory, sourceName } from "../dist/long-memory.js";
import { registerBrainKitTools } from "../dist/mcp-registries/brain-kit-tools.js";
import { registerCodeRunTool } from "../dist/mcp-registries/code-run-tools.js";
import { registerContextTools } from "../dist/mcp-registries/context-tools.js";
import { readEntries } from "../dist/memory-entries.js";
import { MemoryIndex } from "../dist/memory-index.js";
import { asksIn, filesIn, jobTrail, noteJob } from "../dist/memory-jobs.js";
import { readQuery, tokenize } from "../dist/memory-text.js";
import { SERVER_INSTRUCTIONS_FOR } from "../dist/server-instructions.js";

const NOW = new Date(2026, 10, 30, 20, 0).getTime();
const LOG = `# NHẬT KÝ DỰ ÁN: Quán trà Sao Mai

## Hướng dẫn ghi nhật ký
Mỗi mục ghi ngày giờ, ai làm, đã làm gì, tệp đã sửa, việc còn dở.

## Tình trạng hiện tại (cập nhật 02/11/2026)
- Quán có 6 bàn, mở cửa từ 7 giờ.

### 2026-11-02 09:10 – Claude – Chốt thực đơn mùa đông
- Đã làm: chốt 12 món, giá trà gừng 35.000 đồng một ly, bỏ món sữa đậu.
- File đã sửa: D:\\Quan\\thuc_don_dong.docx
- Việc còn dở: in 40 quyển thực đơn.

### 2026-11-05 14:30 – Antigravity
- Đã làm: gọi thợ sửa máy pha. Máy hỏng vì gioăng bơm bị rách, thay gioăng mới hết 420.000 đồng, bảo hành đến 05/05/2027.

### 2026-11-08 07:45 – Claude (luồng "Tuyển nhân viên")
- Đã làm: đăng tin tuyển phục vụ ca tối, nhận hồ sơ của 9 người, hẹn phỏng vấn 3 người chiều 10/11.
- Chọn chị Lụa vì ở gần quán và từng pha trà ba năm.

### 11/11/2026 10:00 – Claude – Nhap hang dot 1
- Da lam: nhap 25 kg tra san tuyet cua xuong Ta Xua, don gia 480.000 dong mot kg, da tra du tien.
- Luu y: bao tra phai de cho kho, tranh nang.

### 2026-11-15 16:20 – Claude – Đổi giá trà gừng
- Đã làm: từ 16/11 trà gừng tăng lên 39.000 đồng một ly vì gừng tươi lên giá. Các món khác giữ nguyên.

### 2026-11-20 21:05 – Claude – Kiểm kho cuối ngày 20/11
- Kho đủ hàng, không có gì lạ.

### 2026-11-21 21:02 – Claude – Kiểm kho cuối ngày 21/11
- Kho đủ hàng, không có gì lạ.

### 2026-11-22 21:04 – Claude – Kiểm kho cuối ngày 22/11
- Kho đủ hàng, không có gì lạ.

### 2026-11-29 18:00 – Claude – Hợp đồng thuê mặt bằng
- Chủ nhà đồng ý ký tiếp 2 năm, tiền nhà 14 triệu một tháng, trả vào ngày 5.
- Mã khách hàng điện: PD0599. Căn cước chủ nhà 001099123456, mật khẩu: SaoMai#2026
- Việc còn dở: chờ chủ nhà gửi bản hợp đồng đã ký.
`;
const BEES = `# Nhật ký trại ong
## 2026-11-03 08:00 – Claude – Đếm đàn ong
- Trại còn 52 đàn ong, 4 đàn yếu, cho ăn thêm đường.
## 2026-11-09 08:00 – Claude – Bán mật
- Bán 30 lít mật cho ông Tư, giá 210.000 đồng một lít.
## 2026-11-18 08:00 – Claude – Tủ sấy phấn hoa
- Mua tủ sấy 12 khay, để ở nhà kho số 2.
## 2026-11-30 15:00 – Claude – Tách đàn
- Chiều nay tách 5 đàn khỏe, trại có 57 đàn ong.
`;
const RULES = `# Quy tắc của quán
## 1. Trả lời khách
- Luôn xưng "quán", không hứa giờ giao khi chưa hỏi bếp.
- Khách chê thì xin lỗi trước, rồi báo chủ quán.
## 2. Việc cấm
- Không giảm giá quá 10% nếu chủ quán chưa đồng ý.
`;
const NOTE = `---\nid: cach_pha_tra\nloai: reference\nmo_ta: Cách pha trà san tuyết để không chát\n---\nNước 85 độ, hãm 40 giây, bỏ nước đầu.\n`;
const STEPS = `---\nid: mo_quan\nten: Mở quán buổi sáng\ntu_khoa: [mở cửa, đầu ngày, chuẩn bị]\nkhi_nao: Bắt đầu một ngày bán hàng\nbuoc:\n  - so: 1\n    viec: Bật bếp và đun nước\n  - so: 2\n    viec: Kiểm tiền lẻ trong két\n---\n`;

let dir, memory, settings;
const files = {};
const put = (path, text, at) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); if (at) utimesSync(path, at / 1000, at / 1000); return path; };
before(async () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  dir = mkdtempSync(join(tmpdir(), "nhd-tri-nho-"));
  const old = new Date(2026, 10, 25).getTime();
  files.tea = put(join(dir, "logs", "Quan_tra_Sao_Mai", "NHAT_KY.md"), LOG, NOW);
  files.bees = put(join(dir, "logs", "Trai_ong", "NHAT_KY.md"), BEES, NOW);
  files.rules = put(join(dir, "chung", "QUY_TAC_QUAN.md"), RULES, old);
  put(join(dir, "logs", "_luu_tru", "NHAT_KY.md"), "## 2026-01-01 – cũ\n- giá trà gừng 1 đồng\n", old);
  put(join(dir, "tri_thuc", "memory", "cach_pha_tra.md"), NOTE, old);
  put(join(dir, "tri_thuc", "quy_trinh", "mo_quan.md"), STEPS, old);
  settings = resolveLongMemory({ sources: [join(dir, "logs", "*", "NHAT_KY.md"), join(dir, "chung", "*.md")] });
  memory = new LongMemory(() => settings, () => join(dir, "tri_thuc"));
});
after(() => { mock.timers.reset(); rmSync(dir, { recursive: true, force: true }); });
const ask = (query, more) => memory.recall({ query, ...more });
const first = async (query, more) => (await ask(query, more)).results[0]?.text ?? "";

test("ngày, giờ, tiền và phần trăm viết kiểu nào cũng là một chữ", () => {
  const words = text => tokenize(text.normalize("NFC")).map(t => t.fold);
  for (const text of ["2026-12-24", "24/12/2026", "24-12-2026", "24/12", "24 tháng 12", "24 thg 12"]) assert.ok(words(text).includes("@24/12"), text);
  for (const text of ["7h30", "7:30", "07:30", "7 giờ 30"]) assert.ok(words(text).includes("#7:30") && words(text).includes("gio"), text);
  for (const text of ["200 triệu", "200tr", "200.000.000"]) assert.ok(words(text).includes("200000000"), text);
  assert.deepEqual(words("hoà kỹ"), words("hòa kĩ"));
});

test("hỏi có dấu, không dấu hay gõ Telex đều ra đúng chỗ", async () => {
  for (const query of ["máy pha hỏng vì sao", "may pha hong vi sao", "masy pha hoorng vif sao"]) assert.match(await first(query), /gioăng bơm bị rách/, query);
  // Mục viết không dấu vẫn tìm được bằng câu có dấu.
  assert.match(await first("đơn giá trà san tuyết nhập của xưởng Tà Xùa"), /480\.000 dong/);
  // Bỏ dấu thì "ông" và "ong" là một; có dấu thì không.
  assert.match(await first("còn bao nhiêu đàn ong"), /5[27] đàn ong/);
  assert.match(await first("bán mật cho ông nào"), /ông Tư/);
});

test("điều đã đổi thì thấy cả điều mới", async () => {
  const { results } = await ask("giá trà gừng bao nhiêu một ly");
  assert.match(results.map(r => r.text).join("\n"), /39\.000 đồng/);
  assert.equal(results.find(r => /39\.000/.test(r.text)).date, "15/11 16:20");
});

test("mục giống nhau gộp lại, chỉ đưa mục mới nhất", async () => {
  const { results } = await ask("kiểm kho cuối ngày có gì lạ không");
  const same = results.filter(r => /Kho đủ hàng/.test(r.text));
  assert.equal(same.length, 1);
  assert.equal(same[0].date, "22/11 21:04");
  assert.match(same[0].text, /\(\+2 similar\)/);
});

test("hỏi theo ngày, theo hôm qua và từ một ngày trở đi", async () => {
  assert.match(await first("ngày 8/11 làm gì"), /tuyển phục vụ ca tối/);
  assert.match(await first("hôm qua làm gì với chủ nhà"), /ký tiếp 2 năm/);
  assert.deepEqual((await ask("đàn ong", { since: "20/11" })).results.map(r => r.date), ["30/11 15:00"]);
  assert.deepEqual((await ask("đàn ong", { since: "2026-12-01" })).results, []);
  await assert.rejects(ask("đàn ong", { since: "chẳng biết" }), /since/);
});

test("trang luật, ghi nhớ và quy trình cũng là trí nhớ", async () => {
  assert.match(await first("được giảm giá tối đa bao nhiêu phần trăm"), /10%/);
  assert.match(await first("pha trà san tuyết nước mấy độ"), /85 độ/);
  const [steps] = (await ask("quy trình chuẩn bị đầu ngày")).results;
  assert.equal(steps.title, "Mở quán buổi sáng");
  assert.match(steps.text, /đun nước/);
});

test("không có thì nói không có, thiếu chữ nào nói chữ ấy", async () => {
  const none = await ask("lịch bay đi Nha Trang của gia đình");
  assert.deepEqual(none.results, []);
  assert.match(none.note, /Nothing about this/);
  const near = await ask("giá trà gừng ở chi nhánh Bevy");
  assert.match(near.note, /Not found anywhere: chi nhánh, Bevy\./);
  // Kho có từng chữ của một tên ghép thì không gọi là thiếu.
  assert.doesNotMatch((await ask("KiemKho cuối ngày")).note ?? "", /KiemKho/);
});

test("nhiều dòng hỏi: cùng một điều thì gộp lại, khác điều thì mỗi câu một phần trả lời", async () => {
  const same = await ask("hợp đồng thuê mặt bằng\ntiền nhà bao nhiêu một tháng");
  assert.equal(same.note, undefined);
  assert.match(same.results[0].text, /14 triệu/);
  assert.equal(new Set(same.results.map(r => r.id)).size, same.results.length);
  // Một cách dùng chữ kho không có thì cách kia vẫn đủ để trả lời chắc.
  assert.equal((await ask("giá trà gừng\ngiá trà gừng Bevy")).note, undefined);
  const two = await ask("giá trà gừng\ntrại còn bao nhiêu đàn ong"), text = two.results.map(r => r.text).join("\n");
  assert.equal(two.note, undefined);
  assert.match(text, /39\.000 đồng/); assert.match(text, /57 đàn/);
  // Chữ dành cho kết quả chia đều cho các câu, không để câu đầu lấy hết.
  const tight = await memory.recall({ query: "giá trà gừng\ntrại còn bao nhiêu đàn ong", maxChars: 500 });
  assert.match(tight.results.map(r => r.text).join("\n"), /39\.000 đồng[^]*57 đàn/);
});

test("nhiều dòng hỏi: dòng nào kho không có thì nói đúng dòng ấy", async () => {
  const { note, results } = await ask("lịch bay đi Nha Trang\nhợp đồng thuê mặt bằng");
  assert.equal(note, 'Nothing about "lịch bay đi Nha Trang".');
  assert.match(results[0].text, /14 triệu/);
  const none = await ask("lịch bay đi Nha Trang\nvé tàu Sa Pa");
  assert.match(none.note, /^Nothing about this in \d+ remembered entries\. Not found anywhere: [^.]*Nha Trang[^.]*tàu/);
  assert.deepEqual(none.results, []);
});

test("khóa bí mật và số căn cước không ra khỏi máy", async () => {
  const text = JSON.stringify([await ask("hợp đồng thuê mặt bằng căn cước chủ nhà mật khẩu"), await memory.recall({ source: "sao mai", limit: 30, maxChars: 20_000 })]);
  assert.doesNotMatch(text, /001099123456|SaoMai#2026/);
  assert.match(text, /đã ẩn/);
});

test("đọc trọn một mục, kể mục mới nhất, tên nguồn lạ", async () => {
  const { results: [{ id }] } = await ask("tuyển nhân viên ca tối");
  const { results: [whole] } = await memory.recall({ id });
  assert.equal(whole.title, "Tuyển nhân viên");
  assert.match(whole.text, /9 người[\s\S]*chị Lụa/);
  assert.equal(whole.path, files.tea);
  assert.match((await memory.recall({ id: `${id},zzzzzz` })).note, /zzzzzz/);
  const latest = (await memory.recall({ limit: 2 })).results;
  assert.deepEqual(latest.map(r => [r.source, r.date]), [["Trai_ong", "30/11 15:00"], ["Quan_tra_Sao_Mai", "29/11 18:00"]]);
  assert.match(latest[1].text, /Việc còn dở: chờ chủ nhà/);
  assert.match((await ask("giá mật", { source: "không có" })).note, /Quan_tra_Sao_Mai/);
  assert.ok((await ask("giá", { source: "trại ong" })).results.every(r => r.source === "Trai_ong"));
});

test("câu hỏi đầu tiên sau khi nạp đã thấy đủ chữ, và mục cũ được dùng lại", async () => {
  const index = new MemoryIndex(), opts = { mtime: NOW, now: NOW }, entries = readEntries("a.md", "a", LOG, opts);
  index.setFile("a.md", entries);
  assert.ok(index.search("gioăng bơm", { now: NOW }).coverage > 0.5);
  const again = readEntries("a.md", "a", `${LOG}\n### 2026-11-30 19:00 – Claude – Mua đèn\n- Mua 3 bóng đèn.\n`, { ...opts, reuse: new Map(entries.map(e => [e.key, e])) });
  assert.equal(again.length, entries.length + 1);
  assert.ok(entries.every(e => again.includes(e)));
});

test("tệp vừa ghi thêm, vừa xóa hay ghi kiểu UTF-16 đều theo kịp", async () => {
  appendFileSync(files.bees, "\n## 2026-11-30 19:30 – Claude – Thuốc trị ve\n- Mua thuốc trị ve Apistan, mỗi thùng treo 2 thanh.\n");
  await memory.refresh(true);
  assert.match(await first("thuốc trị ve ong dùng loại gì"), /Apistan/);
  const wide = put(join(dir, "chung", "SO_DO_BAN.md"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("# Sơ đồ bàn\n- Bàn số 6 cạnh cửa sổ, hay bị nắng chiếu.\n", "utf16le")]));
  await memory.refresh(true);
  assert.match(await first("bàn nào cạnh cửa sổ"), /Bàn số 6/);
  renameSync(wide, `${wide}.bak`);
  await memory.refresh(true);
  assert.doesNotMatch(await first("bàn nào cạnh cửa sổ"), /Bàn số 6/);
});

test("mẫu đường dẫn: bỏ thư mục lưu trữ, tên chung thì gọi theo thư mục", async () => {
  assert.deepEqual(await expandSource(join(dir, "logs", "*", "NHAT_KY.md")), [files.tea, files.bees].sort());
  assert.deepEqual(await expandSource(join(dir, "khong_co", "*.md")), []);
  assert.deepEqual(await expandSource("tuong_doi/*.md"), []);
  assert.equal(sourceName("/x/Trai_ong/NHAT_KY_DU_AN.md", ""), "Trai_ong");
  assert.equal(sourceName("/x/chung/QUY_TAC_QUAN.md", ""), "QUY_TAC_QUAN");
  assert.deepEqual(resolveLongMemory({ enabled: "no", sources: "x", maxChars: -5 }), DEFAULT_LONG_MEMORY);
  assert.deepEqual(resolveLongMemory({ enabled: false, sources: [" a ", "a", ""], maxChars: 99_999 }), { enabled: false, brain: true, sources: ["a"], maxChars: 20_000 });
});

test("câu dài chỉ xét những chữ đáng giá nhất", () => {
  const long = readQuery("Anh nhờ em xem lại giúp hợp đồng thuê mặt bằng của quán trà, coi chủ nhà đã gửi bản ký chưa, nếu chưa thì soạn một tin nhắn nhắc nhẹ nhàng rồi đưa anh duyệt trước khi gửi, nhớ xưng hô lễ phép", NOW);
  assert.ok(long.long && long.slots.length <= 48);
});

// ---- Nối vào context_recall và brain_start ----
function toolsWith(longMemory, old = () => ({ results: ["cũ"] })) {
  const tools = {}, server = { registerTool: (name, definition, handler) => { tools[name] = { definition, call: async args => { const r = await handler(args); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; } }; } };
  const config = { knowledgeLocalDir: join(dir, "tri_thuc"), dataDir: dir }, workspaceMemory = { recall: old };
  const ctx = { server, runtime: { config, workspaceMemory, longMemory } };
  registerContextTools(ctx); registerBrainKitTools(ctx);
  return tools;
}

test("context_recall: trí nhớ chung khi không nêu dự án, cách cũ khi nêu dự án hay khi tắt", async () => {
  const tools = toolsWith(memory), recall = tools.context_recall;
  assert.equal(recall.definition.annotations.readOnlyHint, true);
  assert.match((await recall.call({ query: "giá trà gừng" })).results[0].text, /trà gừng/);
  assert.deepEqual((await recall.call({ root: dir, query: "giá trà gừng" })).results, ["cũ"]);
  settings = { ...settings, enabled: false };
  try {
    assert.deepEqual((await recall.call({ query: "giá trà gừng" })).results, ["cũ"]);
    await assert.rejects(recall.call({}), /query required/);
    assert.equal((await tools.brain_start.call({ yeu_cau: "xem lại hợp đồng thuê mặt bằng với chủ nhà" })).tri_nho, undefined);
  } finally { settings = { ...settings, enabled: true }; }
  const empty = toolsWith(new LongMemory(() => resolveLongMemory({}), () => join(dir, "khong_co")));
  assert.deepEqual((await empty.context_recall.call({ query: "giá trà gừng" })).results, ["cũ"]);
});

test("brain_start kèm mục cũ khớp chắc, không kèm khi câu quá ngắn, việc lặp lại hay việc lạ", async () => {
  const { brain_start } = toolsWith(memory), start = yeu_cau => brain_start.call({ yeu_cau });
  const asked = await start("Xem lại hợp đồng thuê mặt bằng với chủ nhà");
  assert.match(asked.tri_nho[0].text, /ký tiếp 2 năm/);
  assert.ok(JSON.stringify(asked.tri_nho).length < 1_300);
  for (const yeu_cau of ["làm tiếp đi", "sửa đi", "Kiểm kho cuối ngày", "Dịch bài hát tiếng Pháp sang tiếng Nhật"]) assert.equal((await start(yeu_cau)).tri_nho, undefined, yeu_cau);
  const text = renderValue(asked).text;
  assert.match(text, /TỪ NHẬT KÝ CŨ \(tìm thêm: tools\.context_recall/);
  assert.match(text, new RegExp(`- ${asked.tri_nho[0].id} \\| 29/11 18:00 \\| Quan_tra_Sao_Mai \\| Hợp đồng thuê mặt bằng \\| `));
  assert.doesNotMatch(renderValue(await start("sửa đi")).text, /TỪ NHẬT KÝ CŨ/);
  settings = { ...settings, brain: false };
  try { assert.equal((await start("Xem lại hợp đồng thuê mặt bằng với chủ nhà")).tri_nho, undefined); } finally { settings = { ...settings, brain: true }; }
});

test("kết quả gọn: một câu hỏi tốn dưới 2.300 ký tự", async () => {
  for (const query of ["giá trà gừng", "đàn ong", "việc còn dở", "hợp đồng"]) assert.ok(renderValue(await ask(query)).text.length < 2_300, query);
  assert.ok(statSync(files.tea).size > 1_000);
});

// ---- AI có biết là hỏi được trí nhớ không ----
test("nhớ nhật ký thì mô tả và hướng dẫn nói tới context_recall mà vẫn dưới mức Claude Code cắt", () => {
  const scripts = join(dir, "lenh"); mkdirSync(scripts);
  for (let i = 0; i < 30; i++) writeFileSync(join(scripts, `ten_lenh_kha_dai_${i}.js`), "/** Lệnh */ return 1");
  const open = { accessMode: { mode: "open", credentialGuard: true }, codeOnly: { enabled: true }, scratchRoot: "D:\\Mot_Thu_Muc_Kha_Dai_Tren_May\\_tmp\\viec" };
  const described = (longMemory, client) => {
    let text; const server = { registerTool: (_, definition) => { text = definition.description; } };
    registerCodeRunTool({ server, runtime: { config: { ...open, longMemory, dataDir: dir, codeScriptsDir: scripts, knowledgeLocalDir: join(dir, "tri_thuc") }, store: {} } }, { clientName: () => client, onTask: () => {}, listTools: async () => [], innerCall: async () => ({}) });
    return text;
  };
  const on = resolveLongMemory({ sources: [join(dir, "*.md")] }), none = resolveLongMemory({}), off = { ...on, enabled: false };
  for (const client of ["claude-code", "claude-ai", "openai-mcp"]) assert.ok(described(on, client).length <= 2_048, `${client} ${described(on, client).length}`);
  assert.match(described(on, "claude-code"), /context_recall\(\{query\}\)/);
  assert.match(SERVER_INSTRUCTIONS_FOR({ ...open, longMemory: on }, true), /CONTEXT: .*context_recall\(\{query\}\).*do not read whole logs/);
  assert.ok(SERVER_INSTRUCTIONS_FOR({ ...open, longMemory: on }, true).length <= 4_096);
  // Chưa khai nhật ký nào hay đã tắt thì AI nhận đúng từng chữ như bản trước.
  for (const quiet of [none, off]) {
    assert.equal(described(quiet, "claude-code"), described(undefined, "claude-code"));
    assert.equal(SERVER_INSTRUCTIONS_FOR({ ...open, longMemory: quiet }, true), SERVER_INSTRUCTIONS_FOR(open, true));
  }
});

test("đọc cả nhật ký để tìm một điều thì được mách một lần; ghi nhật ký hay chưa nhớ nhật ký thì không", () => {
  const long = { ok: true, value: "x".repeat(6_000), logs: [], calls: [{ name: "fs_read" }], callCount: 1 }, short = { ...long, value: "ngắn" };
  const read = 'return (await tools.fs_read({path:"D:/Quan/NHAT_KY_QUAN.md"})).text', tip = (chat, code, run = long, remembers = true) => /context_recall/.test(hintFor(chat, { code, remembers }, run) ?? "");
  assert.deepEqual([tip("nho-a", read), tip("nho-a", read)], [true, false]);
  assert.equal(tip("nho-b", read, long, false), false);
  assert.equal(tip("nho-c", read, short), false);
  assert.equal(tip("nho-d", `${read}; await tools.fs_append({path:"D:/Quan/NHAT_KY_QUAN.md",text:"x"})`), false);
  assert.equal(tip("nho-e", 'return await tools.fs_read({path:"D:/Quan/thuc_don.md"})'), false);
});

// ---- Việc không ai ghi nhật ký ----
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const auditDb = () => { const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, action TEXT, status TEXT, detail TEXT)"); return db; };
const ran = (db, at, task, code) => db.prepare("INSERT INTO audit(at,action,status,detail) VALUES(?,'code_run','ok',?)").run(new Date(at).toISOString(), JSON.stringify({ task, code }));

test("lời nhờ và tệp đọc ra từ mã của script, bỏ chỗ để tạm và đường dẫn chưa điền", () => {
  assert.deepEqual(asksIn('return await tools.brain_start({yeu_cau: "in \\"menu\\" ở D:\\\\Quan\\\\thuc_don.docx,\\nhai mặt"})'), ['in "menu" ở D:\\Quan\\thuc_don.docx, hai mặt']);
  assert.deepEqual(asksIn("r = tools.brain_start(yeu_cau='đếm số bàn')\nprint(r)"), ["đếm số bàn"]);
  assert.deepEqual(asksIn("tools.brain_start({yeu_cau: loiNho})"), []);
  assert.deepEqual(asksIn(String.raw`tools.brain_start({yeu_cau: "xem k\u1ebf ho\u1ea1ch"})`), ["xem kế hoạch"]);
  assert.deepEqual(filesIn(String.raw`"D:\\Quan\\K\u1ebf ho\u1ea1ch.docx"; "D:\\Quan\\u1234.pdf"`), ["D:\\Quan\\Kế hoạch.docx", "D:\\Quan\\u1234.pdf"]);
  assert.deepEqual(filesIn(String.raw`open("D:\\Quan\\Thực đơn mới.docx"); 'D:/Quan/anh/bia.png'; "D:\\Quan\\_tmp_in\\a.pdf"; "D:\\Quan\\\${ten}.pdf"; "C:\\Users\\X\\AppData\\Local\\b.pdf"; "https://quan.vn/c.pdf"; "D:\\Quan\\NHAT_KY_DU_AN.md"`),
    ["D:\\Quan\\Thực đơn mới.docx", "D:\\Quan\\anh\\bia.png"]);
});

test("mỗi việc một dòng: nghỉ quá nửa ngày là việc khác, lời nhờ thật thắng lời đọc từ mã", async () => {
  const db = auditDb(), at = NOW - 40 * HOUR, trail = jobTrail(db);
  for (let i = 0; i < 5; i++) ran(db, at + i * MINUTE, "Vẽ biển hiệu", i ? "return 1" : 'tools.brain_start({yeu_cau:"vẽ biển hiệu gỗ"})');
  noteJob(db, { task: "Vẽ biển hiệu", code: "return 1" }, at + 5 * MINUTE);
  const [first, ...none] = await trail.jobs();
  assert.deepEqual([first.runs, first.asked, none.length], [5, ["vẽ biển hiệu gỗ"], 0], "chưa lấy xong sổ cũ thì chưa ghi thêm, khỏi tính hai lần");
  noteJob(db, { task: "vẽ biển hiệu", code: "tools.brain_start({yeu_cau: x})", asked: "vẽ thêm mũi tên" }, at + 6 * MINUTE);
  for (let i = 0; i < 5; i++) noteJob(db, { task: "Vẽ biển hiệu", code: 'tools.fs_append({path:"D:/Quan/NHAT_KY_QUAN.md"})' }, at + 20 * HOUR + i);
  const jobs = await trail.jobs();
  assert.deepEqual(jobs.map(j => [j.runs, j.asked, j.logged]), [[6, ["vẽ biển hiệu gỗ", "vẽ thêm mũi tên"], false], [5, [], true]]);
  assert.deepEqual((await jobTrail(db).jobs()).map(j => j.runs), [6, 5], "mở lại không lấy sổ cũ lần nữa");
});

test("hỏi tới việc không có nhật ký thì được lời nhờ, giờ làm và tệp; đã có nhật ký hay còn đang làm thì không kể", async () => {
  const db = auditDb(), day = 24 * HOUR, many = (at, task, code, n = 6) => { for (let i = 0; i < n; i++) ran(db, at + i * MINUTE, task, i ? "return 1" : code); };
  many(NOW - 3 * day, "Vẽ biển hiệu mặt tiền", 'tools.brain_start({yeu_cau:"vẽ biển hiệu gỗ lim khắc chữ Sao Mai, khổ 2 mét"}); "D:/Quan/bien_hieu_go.dwg"');
  many(new Date(2026, 10, 29, 17, 0).getTime(), "Hợp đồng thuê mặt bằng", 'tools.brain_start({yeu_cau:"xem hợp đồng thuê mặt bằng"})');
  many(NOW - 10 * MINUTE, "Đo lại sân phơi hoa cúc", 'tools.brain_start({yeu_cau:"đo lại sân phơi hoa cúc"})');
  many(NOW - 2 * day, "Xem thử đèn lồng", "return 1", 3);
  let live = { ...settings }, clock = NOW;
  const remember = new LongMemory(() => live, () => join(dir, "tri_thuc"), jobTrail(db)), find = async query => (await remember.recall({ query })).results.filter(r => r.source === "chua_ghi_nhat_ky");
  const [sign] = await find("biển hiệu gỗ làm hôm nào, tệp ở đâu");
  assert.equal(sign.title, "Vẽ biển hiệu mặt tiền");
  assert.equal(sign.date, "27/11 20:00");
  assert.match(sign.text, /Lời nhờ: vẽ biển hiệu gỗ lim khắc chữ Sao Mai, khổ 2 mét \(6 lượt, tới 20:05\) \/\/ Tệp nhắc tới: D:\\Quan\\bien_hieu_go\.dwg/);
  assert.equal(remember.status().jobs, 1, JSON.stringify(remember.status()));
  assert.deepEqual(await find("hợp đồng thuê mặt bằng"), [], "đã có mục nhật ký ngày ấy");
  assert.deepEqual(await find("sân phơi hoa cúc"), [], "còn đang làm");
  assert.equal((await remember.recall({ id: sign.id })).results[0].path, undefined);
  assert.ok((await remember.recall({ since: "27/11" })).results.some(r => r.id === sign.id), "kể việc mới nhất thì có cả nó");
  assert.match(JSON.stringify(await remember.forTask("vẽ tiếp biển hiệu gỗ khắc chữ Sao Mai")), /bien_hieu_go/);
  mock.timers.setTime(clock += HOUR);
  try { await remember.refresh(true); assert.equal((await find("sân phơi hoa cúc")).length, 1, "xong nửa giờ rồi thì kể"); }
  finally { mock.timers.setTime(NOW); }
  live = { ...live, sources: [] };
  await remember.refresh(true);
  assert.equal(remember.status().jobs, 0, "không khai nhật ký nào thì không giữ dấu vết");
});

test("chat đã sáu lượt mà chưa ghi kết luận thì được nhắc, kèm đúng chỗ ghi; quên tiếp thì nhắc thêm một lần", () => {
  const run = { ok: true, value: 1, logs: [], calls: [{ name: "a" }, { name: "b" }], callCount: 2 }, logs = ["D:\\Quan\\*\\NHAT_KY_DU_AN.md"];
  const told = (chat, code = "return 1", where = logs) => Array.from({ length: 30 }, (_, i) => hintFor(chat, { code: i === 4 ? code : "return 1", logs: where }, run)).map((tip, i) => tip && /KQ: what came out/.test(tip) ? i + 1 : 0).filter(Boolean);
  assert.deepEqual(told("ghi-a"), [6, 24]);
  assert.deepEqual(told("ghi-e", "// KQ: đã xuất tờ rơi, còn chờ in\nreturn 1"), [], "đã báo kết quả bằng một dòng chú thích");
  assert.deepEqual(told("ghi-b", 'await tools.fs_append({path:"D:/Quan/Tra/NHAT_KY_DU_AN.md",text})'), []);
  assert.deepEqual(told("ghi-c", "return 1", []), []);
  for (let i = 0; i < 5; i++) hintFor("ghi-d", { code: "return 1", logs }, run);
  assert.match(hintFor("ghi-d", { code: "return 1", logs }, run), /D:\\Quan\\\*\\NHAT_KY_DU_AN\.md/);
});

test("sổ lượt chạy hỏng thì nhật ký vẫn trả lời được và báo lỗi ở trạng thái", async () => {
  let tries = 0;
  const broken = new LongMemory(() => settings, () => join(dir, "tri_thuc"), { stamp: () => String(++tries), jobs: async () => { throw new Error("sổ khóa"); } });
  assert.match((await broken.recall({ query: "giá trà gừng hiện nay" })).results[0].text, /39\.000/);
  assert.equal(broken.status().error, "sổ khóa");
  await broken.refresh(true); await broken.refresh(true);
  assert.equal(tries, 1, "không thử lại ngay ở mỗi câu hỏi");
});

test("số token đã tốn không bị coi là khóa bí mật", () => {
  const read = text => readEntries("a/NHAT_KY.md", "a", `# A\n${text}`, { mtime: NOW, now: NOW }).flatMap(e => e.units.map(u => u.text)).join(" ");
  assert.match(read("Mỗi lượt token: 2.954, trước đó token = 18.247 ký tự"), /token: 2\.954, trước đó token = 18\.247/);
  assert.doesNotMatch(read("token: abcd1234efgh5678 và api key = K9x81mQz77Lp, mã OTP: 482913"), /abcd1234|K9x81|482913/);
});

// ---- Chọn đoạn nào để trả ----
const indexOf = (text, file = "san/NHAT_KY.md") => { const index = new MemoryIndex(); index.setFile(file, readEntries(file, "san", text, { mtime: NOW, now: NOW })); return index; };
const shown = (index, query) => index.search(query, { now: NOW }).hits.map(h => `${h.entry.title}: ${h.units.map(u => u.text).join(" // ")}`);

test("lời nhờ giống hệt câu hỏi không che mất mục nhật ký ghi kết quả", async () => {
  const db = auditDb(), asked = "đơn xin treo đèn lồng của tôi đã được duyệt chưa";
  for (let i = 0; i < 6; i++) ran(db, new Date(2026, 10, 28, 8, i).getTime(), "Hỏi đơn treo đèn lồng", i ? "return 1" : `tools.brain_start({yeu_cau:"${asked}"})`);
  mkdirSync(join(dir, "logs", "Den"), { recursive: true });
  put(join(dir, "logs", "Den", "NHAT_KY.md"), "# Đèn\n### 2026-11-29 09:00 – Claude – Phường trả lời đơn treo đèn\n- Kết quả: phường đã duyệt đơn treo đèn lồng, treo từ 01/12.\n");
  const answer = await new LongMemory(() => settings, () => join(dir, "tri_thuc"), jobTrail(db)).recall({ query: asked });
  rmSync(join(dir, "logs", "Den"), { recursive: true });
  assert.deepEqual(answer.results.slice(0, 2).map(r => r.source), ["chua_ghi_nhat_ky", "Den"], JSON.stringify(answer));
  assert.match(answer.results[1].text, /treo từ 01\/12/);
});

test("hỏi bao nhiêu thì mục nào cũng đưa ra con số của nó, không chỉ đường dẫn mang đúng tên", () => {
  const found = shown(indexOf(`# Sân
### 2026-11-10 09:00 – Claude – Dự toán lát sân sau
- Dự toán lát sân sau: 20 triệu đồng, gồm gạch và công thợ.
### 2026-11-14 09:00 – Claude – Đổi loại gạch
- Tệp: D:\\Quan\\san_sau\\DU_TOAN_LAT_SAN_SAU.xlsx, bản cũ để trong san_sau\\ban_cu
- Đổi gạch xong thì dự toán lát sân là 26 triệu đồng.
### 2026-11-20 09:00 – Claude – Mua cây cảnh
- Mua 4 chậu cúc.
`), "dự toán lát sân sau bao nhiêu");
  assert.ok(found.some(text => /DU_TOAN_LAT_SAN_SAU/.test(text) && /26 triệu/.test(text)), found.join("\n"));
});

test("lời giới thiệu ở đầu tệp nhật ký đứng sau mục nói về việc thật", () => {
  const found = shown(indexOf(`# NHẬT KÝ: Làm sân sau
Tệp nhật ký chung của việc làm sân sau, ai làm sân sau thì ghi vào đây.
### 2026-11-10 09:00 – Claude – Chọn thợ
- Việc làm sân sau giao cho thợ Bảy.
### 2026-11-14 09:00 – Claude – Đổi loại gạch
- Gạch bóng đổi sang gạch nhám.
### 2026-11-20 09:00 – Claude – Mua cây cảnh
- Mua 4 chậu cúc.
`), "việc làm sân sau giao ai");
  assert.match(found[0], /thợ Bảy/);
});
