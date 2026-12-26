// 0.42.1: chữ mà ứng dụng tự vẽ, cây giao diện không kể: đọc từ hình ngay trên máy, rồi bấm, chờ và so như mọi chữ khác.
// Kết quả nhận chữ trong các bài này là kết quả thật của Windows (bộ tiếng Anh đọc tiếng Việt), đo ngày 25/12/2026.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import vm from "node:vm";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { DesktopAppService } from "../dist/desktop-apps.js";
import { drawnText } from "../dist/drawn-text.js";

const OPEN = { accessMode: { mode: "open", credentialGuard: true }, desktopEnabled: true, screenEnabled: true, emergencyStop: false };
/** Một cụm chữ ở [x, y]: mỗi chữ rộng 10 điểm mỗi ký tự, cao 16, cách nhau 6. */
const run = (text, x, y) => text.split(" ").map((word) => { const at = [word, x, y, word.length * 10, 16]; x += word.length * 10 + 6; return at; });

/** Ứng dụng tự vẽ: `seen()` là những chữ bộ nhận chữ thấy (closer: ở lần đọc kỹ hơn), `press` nhận chữ gần chỗ bấm nhất, `paint.shade` đổi là hình đổi mà chữ như cũ. */
function drawnApp({ seen, press = () => {}, nodes = [], blank = [[10, 40, 780, 500]], broken = false }) {
  const calls = [], points = [], paint = { shade: 0 }; let id = 100;
  const view = () => { const list = typeof nodes === "function" ? nodes() : nodes; return { id: ++id, w: 1, title: "Kho gỗ", app: "Ve", tops: [{ w: 1, title: "Kho gỗ", cls: "Qt", enabled: true, main: true }], nodes: [{ i: 0, t: "window", n: "Kho gỗ", w: 1, r: [0, 0, 800, 600] }, ...list.map((n, k) => ({ i: k + 1, p: 0, w: 1, ...n }))], blank, total: 1, ms: 1 }; };
  const words = (closer) => seen(closer).map(([text, x, y]) => run(text, x, y));
  const callTool = async (tool, args) => {
    calls.push(args);
    if (args.op === "open") return { w: 1, title: "Kho gỗ", app: "Ve", pid: 5 };
    if (args.op === "words") { if (broken) throw new Error("OCR: máy này chưa cài bộ nhận chữ nào."); return { words: words(args.closer), sum: JSON.stringify(seen()).length * 10 + paint.shade }; }
    if (args.op === "shot") return { width: 400, height: 300, scale: 0.5, left: 0, top: 0 };
    if (args.op === "click" && args.x !== undefined) { points.push(args); const hit = [...seen(), ...seen(true)].find(([text, x, y]) => args.x >= x && args.x <= x + text.length * 10 && args.y >= y && args.y <= y + 16); press(hit?.[0], paint, args); return { look: view() }; }
    if (args.op === "click") { press(view().nodes[args.i].n, paint); return { look: view() }; }
    if (args.rest || args.until) await new Promise((resolve) => setTimeout(resolve, 40)); // bộ điều khiển thật cũng chờ ứng dụng vẽ xong
    const look = view(); if (args.until) look.hit = look.nodes.some((n) => args.until.some((t) => (n.n || "").includes(t))) !== Boolean(args.gone); return look;
  };
  const context = vm.createContext({ console }), api = vm.runInContext(APP_BOOTSTRAP, context)(callTool, vm.runInContext(FORM_BOOTSTRAP, context));
  return { ...api, calls, points, paint, plain: (x) => JSON.parse(JSON.stringify(x)), reads: () => calls.filter((c) => c.op === "words").length };
}
/** Màn hình của ứng dụng thử thật, đúng như bộ nhận chữ đọc ra. */
const SHEET = [["Ddn chd duyet", 20, 50], ["Tim dan hång", 470, 50], ["DHOI", 30, 100], ["Anh Nam", 130, 101], ["Tda bép gb söi", 290, 99], ["12.500.ooo", 560, 100], ["DH03", 30, 140], ["CO Lan", 130, 140], ["Giudng ngdJ", 290, 140], ["15.200.ooo", 560, 140],
  ["Duyet dan", 20, 430], ["X6a dan", 140, 431], ["Thanh toån", 380, 430], ["05", 500, 430], ["06", 620, 430]];

// Bài nào cũng có ứng dụng riêng và hay phải chờ, nên chạy cùng lúc.
describe("chữ trong hình", { concurrency: true }, () => {

test("w.form() prints drawn text row by row, a window without drawn areas is never read as a picture", async () => {
  const app = drawnApp({ seen: () => SHEET }), w = await app.openApp("Ve"), form = await w.form();
  assert.match(form, /read from its picture[^\n]*:\n {2}Ddn chd duyet \| Tim dan hång\n {2}DHOI \| Anh Nam \| Tda bép gb söi \| 12\.500\.000\n {2}DH03 \| CO Lan/);
  assert.doesNotMatch(form, /Almost nothing/);
  assert.match(await w.form("Giường"), /Also here:\n {2}DH03 \| CO Lan \| Giudng ngdJ \| 15\.200\.000/, "hỏi một chữ thì được cả hàng chứa nó");
  const plain = drawnApp({ seen: () => { throw new Error("không được đọc hình"); }, blank: [], nodes: ["Lưu", "Hủy", "Thêm", "Sửa", "In", "Đóng"].map((n, k) => ({ t: "button", n, b: true, r: [10, 50 + 30 * k, 80, 24] })) }), v = await plain.openApp("Ve");
  assert.match(await v.form(), /Buttons: Lưu \| Hủy/); await v.click("Lưu"); await assert.rejects(v.click("Gửi"), /không thấy "Gửi"/);
  assert.equal(plain.reads(), 0);
});

test("a label is found although accents are misread, digits and plain letters must be right", async () => {
  let state = "Chua duyet dan nåo", app = drawnApp({ seen: () => [...SHEET, [state, 20, 480]], press: (hit) => { state = "Vüa bäm " + hit; } }), w = await app.openApp("Ve");
  assert.deepEqual(app.plain(await w.click("Duyệt đơn")), { clicked: "Duyệt đơn", drawn: "Duyet dan", removed: ["Chua duyet dan nåo"], changes: ["Vüa bäm Duyet dan"] }, "nút chứ không phải câu có chứa chữ ấy");
  assert.equal(app.points.at(-1).label, "Duyệt đơn / Duyet dan", "cổng an toàn đọc được cả chữ cần tìm lẫn chữ thấy trong hình");
  for (const [label, drawn] of [["Ô 5", "05"], ["Ô 6", "06"], ["Cô Lan", "CO Lan"], ["Tủ bếp gỗ sồi", "Tda bép gb söi"], ["Giường ngủ", "Giudng ngdJ"], ["DH01", "DHOI"], ["12.500.000", "12.500.000"], ["Xóa đơn", "X6a dan"]]) assert.equal((await w.click(label)).drawn, drawn, label);
  // Không chắc thì không bấm, và nói trong hình có gì. Mỗi nhãn chờ đủ mấy giây nên thử cùng lúc.
  await Promise.all(["Ô 7", "Xóa dòng", "DH02", "15.200.001", "Thanh lý", "Lưu"].map(async (label) => {
    const other = drawnApp({ seen: () => SHEET }), v = await other.openApp("Ve");
    await assert.rejects(v.click(label), (e) => /^không thấy "/.test(e.message) && /Chữ trong hình: .*Duyet dan/.test(e.message), label);
    assert.equal(other.points.length, 0, label);
  }));
});

test("which misreadings still count as the same label", () => {
  const { apart, find, phrase, together } = drawnText(), same = (want, seen) => apart(want, seen) < 99;
  for (const [want, seen] of [["Đơn chờ duyệt", "Ddn chd duyet"], ["Bàn ăn sáu ghế", "Bån Jn Siu ghé"], ["Tủ quần áo", "Tü quin So"], ["Người nhận", "Ngtrdi nhön"], ["Lưu", "Ltru"], ["Bác Tư", "Båc Tur"], ["Khởi động lại", "Kh&i döng lai"], ["Đồng ý", "Döng 'j"], ["Đơn giá", "Odn giå"], ["Làm mới", "I-am rnöi"],
    ["Tổng cộng: 59.350.000 đ", "Tdng céng: 59.350.000 d"], ["Cancel", "Canoel"], ["Ô 5", "05"], ["DH01", "DHOI"], ["Phiên bản", "Phién bin"]]) assert.ok(same(want, seen), `${want} = ${seen}`);
  for (const [want, seen] of [["Đồng ý", "Döng"], ["Đơn giá", "Dang låm"], ["Đồng ý", "Ddn giå"], ["Đơn giá", "Döng 'j"], ["Xóa đơn", "X6a döng"], ["Thanh lý", "Thanh toån"], ["Ô 5", "04"], ["Ô 5", "15"], ["DH01", "DH07"], ["1.500.000", "15.000.000"], ["Lưu", "Hüy"], ["Có", "Döng"], ["Trang 3", "Trang 8"], ["Xóa tất cả", "Xöa"]]) assert.ok(!same(want, seen), `${want} khác ${seen}`);
  // Hai lượt đọc cùng một hình bù cho nhau: lượt đầu sót chữ, lượt sau thấy; con số đọc ra chữ o thì sửa lại.
  const one = [run("Thém", 10, 10), run("12.500.ooo", 200, 10), run("Döng", 300, 10), run("Bån lé", 10, 50)], two = [run("Thém m&i", 10, 11), run("Döng j", 300, 10), run("06", 400, 10), run("Bån", 10, 50), run("lé giåm", 46, 50)], both = together(one, two);
  assert.deepEqual(both.map(phrase).sort(), ["06", "12.500.000", "Bån lé giåm", "Döng j", "Thém m&i"]);
  assert.equal(phrase(find(both, "Thêm mới")), "Thém m&i"); assert.equal(phrase(find(both, "Đồng ý")), "Döng j"); assert.equal(find(both, "Đóng"), null, "mẩu của một nhãn dài hơn không phải là nhãn khác");
  // Các mục của một thanh menu đứng gần nhau nên có khi thành một cụm; chữ nằm giữa câu thì không phải là nút.
  const menu = [["File", 10, 10, 30, 14], ["Edit", 54, 10, 30, 14], ["Du", 98, 10, 16, 14], ["ån", 118, 10, 16, 14]];
  assert.deepEqual([phrase(find([menu], "Edit")), phrase(find([menu], "Dự án")), find([menu], "Dự")], ["Edit", "Du ån", null]);
});

test("the same drawn words in several rows: the error names the rows, #2 picks one", async () => {
  let hit; const app = drawnApp({ seen: () => ["Anh Nam", "Chi Hoa", "CO Lan"].flatMap((name, k) => [["Sda", 600, 100 + 40 * k], [name, 30, 101 + 40 * k]]), press: (_, _paint, at) => { hit = at.y; } }), w = await app.openApp("Ve");
  await assert.rejects(w.click("Sửa"), /trong hình có 3 chỗ giống "Sửa": "Sửa#1" \(Anh Nam \| Sda\), "Sửa#2" \(Chi Hoa \| Sda\), "Sửa#3" \(CO Lan \| Sda\)\. Ghi rõ một chỗ/);
  await w.click("Sửa#2"); assert.equal(hit, 148);
});

test("waiting works on drawn text too, a click that only repaints is reported", async () => {
  let since = 0; const app = drawnApp({ seen: () => since ? [["Dang tåi", 20, 480], ...(Date.now() - since > 150 ? [["Tåi xong 5 dan", 300, 480]] : [])] : [["Tåi lai", 20, 430]], press: () => { since = Date.now(); } }), w = await app.openApp("Ve");
  const done = app.plain(await w.click("Tải lại", { waitText: "Tải xong 5 đơn" })); assert.ok(done.changes.includes("Tåi xong 5 dan"));
  await assert.rejects(w.waitText("Tải xong 6 đơn", 700), /Chờ 700 ms không thấy/);
  await assert.rejects(w.waitGone("Đang tải", 700), /vẫn còn: Đang tải/); since = 0; assert.equal(await w.waitGone("Đang tải", 700), true);
  let shade = 7; const same = drawnApp({ seen: () => [["Anh Nam", 30, 100]], press: (hit, paint) => { paint.shade = shade; } }), v = await same.openApp("Ve");
  assert.deepEqual(same.plain(await v.click("Anh Nam")).changes, ["(the picture changed, its text did not)"]);
  assert.deepEqual(same.plain(await v.click("Anh Nam")).changes, []);
});

test("words that appear between the usual reading and the closer one are still told as new", async () => {
  let step = 0; const app = drawnApp({ seen: (closer) => { if (step && closer) step = 2; return [[["Tåi lai", 20, 430]], [["Dang tåi", 20, 480]], [["Dang tåi", 20, 480], ["Tåi xong 5 dan", 300, 480]]][step]; }, press: () => { step = 1; } }), w = await app.openApp("Ve");
  assert.deepEqual(app.plain(await w.click("Tải lại", { waitText: "Tải xong 5 đơn" })).changes, ["Dang tåi", "Tåi xong 5 dan"]);
});

test("a label the usual reading misses is looked up in a closer one", async () => {
  let last; const app = drawnApp({ seen: (closer) => closer ? [["C6", 200, 100], ["Khöng", 300, 100]] : [["Khöng", 300, 100]], press: (hit) => { last = hit; } }), w = await app.openApp("Ve");
  await w.click("Không"); assert.equal(app.calls.some((c) => c.closer), false, "thấy rồi thì khỏi đọc kỹ");
  assert.equal((await w.click("Có")).drawn, "C6"); assert.equal(last, "C6"); assert.ok(await w.waitText("Có", 500) !== undefined);
});

test("a row that is only repainted is told once, a changed number is told as new", async () => {
  const { differ } = drawnText(), before = [run("DH03", 30, 140), run("Cd Lan", 130, 140), run("Giudng ngi", 290, 140), run("Tdng 5", 30, 300), run("Chua duyet dan nåo", 30, 480)];
  assert.deepEqual(differ(before, [run("DH03", 30, 140), run("CO Lan", 130, 141), run("Giucng ngdJ", 290, 140), run("Tdng 4", 30, 300), run("Dä duyet DH03", 30, 480)]), { fresh: ["DH03 | CO Lan | Giucng ngdJ (redrawn)", "Tdng 4", "Dä duyet DH03"], lost: ["Tdng 5", "Chua duyet dan nåo"] });
  assert.deepEqual(differ(before, before.map((r) => r.map(([text, x, y, a, b]) => [text, x, y - 40, a, b]))), { fresh: [], lost: [] }, "cuộn thì chữ dời chỗ chứ không mới");
  assert.deepEqual(differ([run("Bat", 30, 100)], [run("Tåt", 30, 100)]), { fresh: ["Tåt (redrawn)"], lost: [] }, "chữ đang có vẫn được nói ra");
});

test("a drawn field cannot be filled by name, the error says how to type into it", async () => {
  const app = drawnApp({ seen: () => SHEET }), w = await app.openApp("Ve");
  await assert.rejects(w.fill({ "Tìm đơn hàng": "Hoa" }), /không thấy "Tìm đơn hàng".*w\.click\('Tìm đơn hàng'\) rồi w\.type/);
  await assert.rejects(w.fill({ "Mã kho": "K1" }), (e) => /không thấy "Mã kho"/.test(e.message) && !/w\.type/.test(e.message));
});

test("a word inside a sentence is not a button, unless the script asks for that very place", async () => {
  const app = drawnApp({ seen: () => [["Chua c6 tåi khoån? Dång k9", 30, 100]] }), w = await app.openApp("Ve");
  await assert.rejects(w.click("Đăng ký"), /Chỉ có ở giữa câu "Chua c6 tåi khoån\? Dång k9", đúng là chỗ đó thì w\.click\('Đăng ký#1'\)/); assert.equal(app.points.length, 0);
  assert.equal((await w.click("Đăng ký#1")).drawn, "Dång k9"); assert.ok(app.points[0].x > 200);
});

test("beside real controls: they come first, only the drawn area is read, w.shot() tells where its text is", async () => {
  let last; const nodes = ["Lưu", "Hủy", "Thêm", "Sửa", "In", "Đóng"].map((n, k) => ({ t: "button", n, b: true, r: [10, 50 + 30 * k, 80, 24] })), app = drawnApp({ nodes, blank: [[400, 40, 380, 300]], seen: () => [["Luu", 10, 54], ["Ö 4", 450, 60], ["05", 600, 60]], press: (hit) => { last = hit; } }), w = await app.openApp("Ve");
  await w.click("Lưu"); assert.deepEqual([last, app.reads()], ["Lưu", 0]);
  await w.click("Ô 5"); assert.equal(last, "05");
  assert.deepEqual(app.plain(app.calls.find((c) => c.op === "words").boxes), [[400, 40, 380, 300]]);
  const form = await w.form(); assert.match(form, /its picture[^\n]*:\n {2}Ö 4 \| 05$/, "chữ của nút thật không kể lại lần nữa");
  const { tip, ...picture } = app.plain(await w.shot());
  assert.deepEqual(picture, { width: 400, height: 300, text: "Ö 4 @232,34 | 05 @305,34" }); assert.match(tip, /w\.click\('/);
  assert.doesNotMatch(JSON.stringify(await w.inspect()), /"node"/, "phần nội bộ không in ra cho AI");
});

test("a PC without text recognition works as before", async () => {
  const app = drawnApp({ seen: () => SHEET, broken: true }), w = await app.openApp("Ve");
  assert.match(await w.form(), /Almost nothing here can be read as text\. Look with w\.shot\(\)/);
  await assert.rejects(w.click("Duyệt đơn"), /không thấy "Duyệt đơn"/);
  await w.shot(); await w.click({ x: 40, y: 219 }, { label: "Duyệt đơn" }); assert.equal(app.points.length, 1);
});

/** Bộ điều khiển giả cho cổng an toàn: trong khung tự vẽ có một nút trả tiền ở [380, 430]. */
function guarded({ config = {}, words = () => ({ words: [run("Thanh toån", 380, 430), run("Chuy6n ti6n", 380, 470), run("Duyet dan", 20, 430)] }), blank = [[0, 400, 800, 200]] } = {}) {
  const sent = [], audit = [], nodes = Array.from({ length: 8 }, (_, i) => ({ i, t: i ? "text" : "window", n: "x" + i, w: 1, r: [0, 0, 10, 10] })); let id = 0;
  const worker = { status: () => ({}), stop() {}, request: async (p) => { sent.push(p); return p.op === "windows" ? { windows: [{ w: 1, app: "Ve", title: "Kho gỗ", pid: 3 }] } : p.op === "look" ? { id: ++id, w: 1, app: "Ve", title: "Kho gỗ", tops: [{ w: 1, title: "Kho gỗ", cls: "Qt", main: true }], nodes, blank } : p.op === "words" ? words(p) : {}; } };
  return { service: new DesktopAppService({ ...OPEN, ...config }, { audit: (...row) => audit.push(row) }, { worker }), sent, audit, clicks: () => sent.filter((p) => p.op === "click").length };
}

test("a drawn pay button stays closed, whatever name the AI gives that place", async () => {
  const { service, sent, clicks } = guarded(), click = (x, y, label) => service.act({ op: "click", w: 1, x, y, label });
  await assert.rejects(click(420, 438, "Tiếp tục"), /PAYMENT|thanh toan/i); await assert.rejects(click(480, 478, "Tiếp tục"), /PAYMENT|chuyen tien/i, "số 6 đứng giữa chữ là chữ o hay ê đọc nhầm");
  assert.equal(clicks(), 0);
  await click(60, 438, "Duyệt đơn"); await click(300, 438, "Chỗ trống bên cạnh"); assert.equal(clicks(), 2);
  assert.deepEqual(sent.find((p) => p.op === "words").boxes, [[0, 400, 800, 200]], "cùng khung với lần đọc trước, để bộ điều khiển khỏi nhận chữ lại");
  const read = sent.filter((p) => p.op === "words").length; await click(60, 100, "Chỗ này không tự vẽ"); assert.equal(sent.filter((p) => p.op === "words").length, read);
  const blind = guarded({ words: () => { throw new Error("OCR: máy này chưa cài bộ nhận chữ nào."); } }); await blind.service.act({ op: "click", w: 1, x: 60, y: 438, label: "Duyệt đơn" });
  await assert.rejects(blind.service.act({ op: "click", w: 1, x: 420, y: 438, label: "Thanh toán" }), /PAYMENT|thanh toan/i);
});

test("reading a picture obeys the screen switch and is in the audit without its text", async () => {
  await assert.rejects(guarded({ config: { screenEnabled: false } }).service.look({ op: "words", w: 1 }), /Screen access is disabled/);
  const { service, audit } = guarded(); assert.equal((await service.look({ op: "words", w: 1, boxes: [[0, 0, 10, 10]] })).words.length, 3);
  assert.deepEqual(audit, [["desktop_app", "success", { op: "words", app: "Ve" }]]);
});

});
