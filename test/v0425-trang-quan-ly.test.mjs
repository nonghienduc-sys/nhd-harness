// 0.42.5: phần mềm quản lý viết bằng trang web, đặt trong một cửa sổ Windows (pywebview, WebView2). Hình dạng cây giao diện chép theo các trang thử chạy thật trên Windows ngày 26/12/2026.
// Trang như vậy đầy những chỗ người viết trang tự làm: nút là một khối trơn, menu thả xuống nằm ngay trong khối mở nó, ô chọn và công tắc không phải ô thật, nút không tên trong từng dòng.
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { throughGates } from "./helpers/desktop-gates.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x)), money = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const desk = () => {
  const state = { did: [], menu: false, dialog: false, open: false, ask: null, form: { who: "", sum: "", kind: "Tiền hàng", paid: false, note: "" }, short: "", search: "" };
  const order = [["Tủ bếp dưới", "m", 2, 3200000, false], ["Tủ bếp trên", "m", 2, 2800000, false], ["Bàn ăn 6 ghế", "bộ", 1, 12500000, false]], slips = [["PT0001", "Trần Văn Mai", 4100000], ["PT0002", "Phạm Văn An", 250000], ["PT0003", "Lê Thị Hòa", 900000]];
  let looks = 0; const past = new Map();
  /** Dựng cây của trang lúc này. does: việc trang làm khi thứ ấy được bấm hay điền. */
  const draw = () => {
    const nodes = [], does = new Map(), did = (s) => () => { state.did.push(s); };
    const add = (t, p, r, more = {}, act) => { const i = nodes.length; nodes.push({ i, t, w: 1, r, ...(p === undefined ? {} : { p }), ...(p === undefined || more.web === null ? {} : { web: true }), ...more }); if (act) does.set(i, act); return i; };
    const block = (p, r, more, act) => add("group", p, r, { can: "i", b: true, ...more }, act), text = (p, r, n) => add("text", p, r, { n, can: "x" });
    const win = add("window", undefined, [0, 0, 1200, 900], { n: "Sổ kho" }), doc = add("document", win, [0, 40, 1200, 860], { n: "Sổ kho", id: "RootWebArea" });
    // Menu thả xuống nằm trong chính khối mở nó, chữ của nó thì ở ngoài khung của khối.
    const menu = block(doc, [0, 40, 80, 40], { id: "tepm" }, () => { state.menu = !state.menu; }); text(menu, [20, 50, 35, 20], "Tệp");
    if (state.menu) ["In danh sách", "Xuất Excel"].forEach((n, k) => does.set(text(menu, [15, 90 + 40 * k, 110, 20], n), () => { state.did.push("menu " + n); state.menu = false; }));
    add("edit", doc, [300, 45, 230, 30], { n: "Tìm theo tên, số phiếu…", id: "tim", can: "vx", f: true, v: state.search }, (v) => { state.search = v; }); add("button", doc, [560, 45, 120, 30], { n: "＋ Thêm phiếu", can: "i", b: true }, () => { state.dialog = true; });
    [["Ván HDF 12 ly", 120, true], ["Keo sữa", 14, false], ["Ray trượt 45", 210, true]].forEach(([n, left, button], k) => {
      const x = 20 + 300 * k; text(doc, [x, 140, 130, 20], n); text(doc, [x, 160, 80, 20], "Còn " + left); if (button) text(block(doc, [x, 190, 60, 20], {}, did("chi tiết " + n)), [x, 190, 60, 20], "Chi tiết");
    });
    const grid = (top, heads, rows) => { const table = add("table", doc, [20, top, 1100, 30 * (rows.length + 1)]), line = (k) => add("row", table, [20, top + 30 * k, 1100, 30], { b: true }), head = line(0); heads.forEach((n, c) => n && add("headeritem", head, [20 + 180 * c, top, 180, 30], { n, b: true })); rows.forEach((cells, k) => { const row = line(k + 1); cells.forEach((cell, c) => cell([20 + 180 * c, top + 30 * (k + 1), 180, 30], row)); }); };
    const cell = (n) => (r, row) => add("row", row, r, { ...(n === undefined ? {} : { n: String(n) }), b: true }), inside = (n, make) => (r, row) => make(cell(n)(r, row), r);
    grid(240, ["", "Mặt hàng", "ĐVT", "Số lượng", "Thành tiền", ""], order.map((x) => [
      inside(undefined, (p, r) => add("checkbox", p, [r[0] + 10, r[1] + 5, 20, 20], { can: "tv", on: x[4], f: true }, (v) => { x[4] = v === undefined ? !x[4] : v === "true"; state.did.push("chọn " + x[0] + " " + x[4]); })), cell(x[0]), cell(x[1]),
      inside(x[2], (p, r) => add("edit", p, [r[0] + 10, r[1] + 3, 100, 24], { v: String(x[2]), can: "vx", f: true }, (v) => { x[2] = Number(v); })), cell(money(x[2] * x[3])), inside("Bỏ", (p, r) => block(p, [r[0] + 10, r[1] + 5, 25, 20], { n: "Bỏ" }, () => { state.did.push("bỏ " + x[0]); order.splice(order.indexOf(x), 1); })),
    ]));
    grid(420, ["Số phiếu", "Người nộp", "Số tiền", "Thao tác"], slips.map((x) => [cell(x[0]), cell(x[1]), cell(money(x[2])), inside("✏️🗑️", (p, r) => ["Sửa", "Xóa"].forEach((help, k) => block(p, [r[0] + 10 + 45 * k, r[1] + 5, 45, 20], { help }, () => { state.did.push(help + " " + x[0]); if (help === "Xóa") state.ask = x; })))]));
    if (state.dialog) {
      const box = add("window", doc, [300, 200, 600, 420], { modal: true }), at = (k) => 260 + 50 * k, form = state.form; add("text", box, [320, 215, 400, 30], { n: "Thêm phiếu thu", id: "tua" });
      const field = (k, l, key, id) => { text(box, [320, at(k), 100, 20], l); add("edit", box, [450, at(k), 400, 30], { l, id, can: "vx", f: true, ...(form[key] ? { v: form[key] } : {}) }, (v) => { form[key] = v; }); }; field(0, "Người nộp *", "who", "nguoi"); field(1, "Số tiền *", "sum", "tien");
      text(box, [320, at(2), 100, 20], "Loại"); const kind = block(box, [450, at(2), 400, 30], { l: "Loại", cls: "cb", id: "loai" }, () => { state.open = !state.open; }); text(kind, [460, at(2), 90, 20], form.kind);
      if (state.open) ["Tiền hàng", "Đặt cọc", "Hội phí"].forEach((n, k) => does.set(text(kind, [460, at(2) + 30 * (k + 1), 90, 20], n), () => { form.kind = n; state.open = false; }));
      text(box, [320, at(3), 100, 20], "Đã thu đủ"); block(box, [450, at(3), 60, 30], { l: "Đã thu đủ", cls: form.paid ? "gat bat" : "gat", id: "du" }, () => { form.paid = !form.paid; }); if (state.short) text(box, [320, at(4), 400, 20], state.short);
      add("button", box, [700, 580, 70, 30], { n: "Hủy", can: "i", b: true }, () => { state.dialog = false; }); add("button", box, [780, 580, 70, 30], { n: "Lưu", can: "i", b: true }, () => { state.short = form.who ? "" : "Chưa nhập người nộp"; if (form.who) { slips.push(["PT0004", form.who, Number(form.sum)]); state.dialog = false; state.did.push("lưu " + JSON.stringify(form)); } });
    }
    // Hộp hỏi của trình duyệt đứng ngoài trang, và khi nó mở thì cả trang không còn trong cây.
    if (state.ask) { nodes.splice(1); does.clear(); const box = add("window", win, [400, 60, 460, 160], { n: "127.0.0.1:5000 says" }); text(box, [420, 80, 400, 20], "127.0.0.1:5000 says"); text(box, [420, 110, 400, 20], "Xóa phiếu " + state.ask[0] + "?"); for (const [n, x] of [["OK", 600], ["Cancel", 700]]) add("button", box, [x, 170, 80, 30], { n, can: "i", b: true }, () => { if (n === "OK") slips.splice(slips.indexOf(state.ask), 1); state.ask = null; }); }
    const look = { id: ++looks, w: 1, title: "Sổ kho", app: "SoKho", tops: [{ w: 1, title: "Sổ kho", cls: "WindowsForms10.Window.8", enabled: true, main: true }], nodes, total: nodes.length, cut: false, modal: false, ms: 1 }; past.set(looks, { look, does }); return look;
  };
  const callTool = async (tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 1, app: "SoKho", title: "Sổ kho", pid: 5 }] }; if (args.op === "words") return { words: [] }; if (tool === "desktop_look") return draw(); if (args.op === "menu" || args.op === "keys") return { done: false, ...(args.after ? { look: draw() } : {}) };
    const { look, does } = past.get(args.id), act = does.get(args.i); if (!act) state.did.push("bấm nhầm " + JSON.stringify(look.nodes[args.i])); else act(args.op === "set" ? args.value : undefined); assert.match(args.op, /^(click|set)$/);
    return { how: args.op === "set" ? "value" : "mouse", now: args.value, ...(args.after ? { look: draw() } : {}) };
  };
  const context = vm.createContext({ console: { log() {} }, setTimeout }); return { state, ...vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context)) };
};
const start = async () => { const app = desk(); return { ...app, w: await app.useApp("Sổ kho") }; };

test("form() names the buttons a page draws itself and says how to press the one of a row or a block", async () => {
  const { w } = await start(), form = await w.form(), has = (part) => assert.ok(form.includes(part), part + "\n" + form);
  has("Each row has fields checkbox | Số lượng: w.fill({'Tủ bếp dưới > Số lượng': value}), buttons Bỏ: w.click('Tủ bếp dưới > Bỏ')"); has("Each row has buttons Sửa | Xóa: w.click('PT0001 > Sửa')");
  has("Items: Tệp | Chi tiết"); has(`2 times "Chi tiết", one per block: w.click('Ván HDF 12 ly > Chi tiết')`); has("Tìm theo tên, số phiếu… [text]"); has("PT0003 | Lê Thị Hòa | 900.000");
});

test("a button is pressed only when it surely belongs to the name in front of it", async () => {
  const { w, state } = await start(); await w.click("Ray trượt 45 > Chi tiết"); await w.click("Ván HDF 12 ly > Chi tiết"); assert.deepEqual(state.did.splice(0), ["chi tiết Ray trượt 45", "chi tiết Ván HDF 12 ly"]);
  await assert.rejects(w.click("Keo sữa > Chi tiết"), /không có nút "Chi tiết" nào chắc chắn thuộc về nó/); await assert.rejects(w.click("Ray trượt 45 > Bỏ")); assert.deepEqual(state.did, []);
});

test("a menu whose items hang inside the block that opens it: the item is pressed, by its text", async () => {
  const { w, state } = await start(); await w.click("Tệp > Xuất Excel"); assert.deepEqual([state.did.splice(0), state.menu], [["menu Xuất Excel"], false]);
  const { changes } = plain(await w.click("Tệp")); assert.deepEqual(changes, ["In danh sách", "Xuất Excel"]); await w.click("In danh sách"); assert.deepEqual(state.did, ["menu In danh sách"]);
});

test("the box, the field and the nameless button of one row, and of no other", async () => {
  const { w, state } = await start(); assert.equal((await w.click("Tủ bếp trên > checkbox")).on, true); assert.deepEqual(plain(await w.fill({ "Bàn ăn 6 ghế > Số lượng": 3, "Tìm theo tên, số phiếu": "ván" })), { "Bàn ăn 6 ghế > Số lượng": "3", "Tìm theo tên, số phiếu": "ván" }); assert.equal(state.search, "ván");
  const gone = plain(await w.click("Tủ bếp dưới > Bỏ")); assert.deepEqual(gone.removed, ["Tủ bếp dưới | m | 2 | 6.400.000"]); assert.deepEqual(state.did, ["chọn Tủ bếp trên true", "bỏ Tủ bếp dưới"]);
  assert.deepEqual(plain((await w.table("Mặt hàng")).rows).map((r) => [r["Mặt hàng"], r["Số lượng"], r["Thành tiền"]]), [["Tủ bếp trên", "2", "5.600.000"], ["Bàn ăn 6 ghế", "3", "37.500.000"]]);
});

test("the browser's own question box is answered like any dialog, though the page is gone behind it", async () => {
  const { w, state } = await start(), asked = plain(await w.click("PT0002 > Xóa")); assert.deepEqual(state.did, ["Xóa PT0002"]); assert.deepEqual([asked.dialog.text, asked.dialog.buttons], ["Xóa phiếu PT0002?", ["OK", "Cancel"]]);
  assert.deepEqual(plain(await w.click("Cancel")).removed, ['(dialog "127.0.0.1:5000 says" closed)']); assert.equal(plain((await w.table("Số phiếu")).rows).length, 3);
  await w.click("PT0002 > Xóa"); await w.click("OK"); assert.deepEqual(plain((await w.table("Số phiếu")).rows).map((r) => r["Số phiếu"]), ["PT0001", "PT0003"]);
  // confirm chỉ bấm đồng ý khi câu hỏi có đúng chữ ấy.
  assert.equal((await w.click("PT0003 > Xóa", { confirm: "PT0009" })).confirmed, false); assert.ok(state.ask, "câu hỏi vẫn còn đó"); await w.click("Cancel"); assert.match((await w.click("PT0003 > Xóa", { confirm: "PT0003" })).confirmed, /Xóa phiếu PT0003\?/); assert.deepEqual(plain((await w.table("Số phiếu")).rows).map((r) => r["Số phiếu"]), ["PT0001"]);
});

test("a dialog of the page: only it can be used, its hand-made select and switch are fields, and what it complains about is told", async () => {
  const { w, state } = await start(), opened = plain(await w.click("Thêm phiếu")); assert.deepEqual([opened.dialog.title, opened.dialog.buttons], ["Thêm phiếu thu", ["Hủy", "Lưu"]]); // nút tên "＋ Thêm phiếu"
  const form = await w.form(); assert.match(form, /^Dialog "Thêm phiếu thu"/); assert.match(form, /Loại \[select, drawn by the page\] = "Tiền hàng"/); assert.match(form, /Đã thu đủ \[switch, drawn by the page, class "gat"\] = off/); assert.doesNotMatch(form, /Tủ bếp|PT0001|Chi tiết/);
  await assert.rejects(w.click("PT0001 > Sửa")); assert.equal(plain(await w.click("Lưu")).dialog.text, "Chưa nhập người nộp"); assert.deepEqual(state.did, []);
  assert.deepEqual(plain(await w.fill({ "Người nộp": "Phạm Thử", "Số tiền": "500000", "Loại": "Đặt cọc", "Đã thu đủ": true })), { "Người nộp": "Phạm Thử", "Số tiền": "500000", "Loại": "Đặt cọc", "Đã thu đủ": "on" });
  const saved = plain(await w.click("Lưu")); assert.deepEqual(saved.changes, ["PT0004 | Phạm Thử | 500.000 | ✏️🗑️"]); assert.equal(saved.removed, undefined); assert.deepEqual(state.form, { who: "Phạm Thử", sum: "500000", kind: "Đặt cọc", paid: true, note: "" });
  await w.click("Thêm phiếu"); assert.deepEqual(plain(await w.click("Hủy")).removed, ['(dialog "Thêm phiếu thu" closed)']);
});

test("a table is asked for by one of its columns, and an answer without a name tells which other tables there are", async () => {
  const { w } = await start(), any = plain(await w.table()); assert.deepEqual([any.columns[0], any.also], ["Mặt hàng", ["w.table('Số phiếu')"]]); const named = plain(await w.table("Số phiếu")); assert.deepEqual([named.total, named.also], [3, undefined]); await assert.rejects(w.table("Không có cột này"));
});
