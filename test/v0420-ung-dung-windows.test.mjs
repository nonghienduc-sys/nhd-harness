// 0.42.0: dùng ứng dụng Windows trong code_run (openApp, useApp, apps).
// Phần nối chạy trên một ứng dụng giả; cổng an toàn chạy trên một bộ điều khiển giả. Bộ điều khiển thật chỉ thử được trên Windows.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import vm from "node:vm";
import { APP_BOOTSTRAP, APP_DOCS } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { describeTools, HELPER_DOCS } from "../dist/code-run-helpers.js";
import { renderRun } from "../dist/code-run-format.js";
import { hintFor } from "../dist/code-run-hints.js";
import { appOffLimits, DesktopAppService } from "../dist/desktop-apps.js";
import { PersistentJsonWorker } from "../dist/persistent-json-worker.js";
import { runWithTabOwner } from "../dist/tab-ownership.js";

const OPEN = { accessMode: { mode: "open", credentialGuard: true }, desktopEnabled: true, screenEnabled: true, emergencyStop: false };

// ---- Phần nối: một ứng dụng nhập đơn hàng giả ----

/** Cửa sổ có biểu mẫu, bảng, menu, câu báo lỗi, hộp hỏi và hộp lưu tệp, trả lời theo đúng kiểu của bộ điều khiển thật. */
function orderApp({ windows, drawn } = {}) {
  const state = { khach: "", loai: "", gap: false, ngay: "2026-12-25", don: [["DH1", "Anh Nam", "Tủ bếp"], ["DH2", "Chị Hoa", "Bàn ăn"]], loi: "", hoi: "", luu: null, menu: false, chon: 0, late: 0, closed: false, saved: "", de: "", lan: 0, sua: false, giau: false, cu: 0, cuon: "" };
  const looks = new Map(), calls = [];
  let last = 1000;
  const view = () => {
    const nodes = []; let y = 0;
    const add = (t, more = {}) => { const node = { i: nodes.length, t, p: 0, w: 1, r: [10, y += 30, 200, 24], ...more }; nodes.push(node); return node; };
    nodes.push({ i: 0, t: "window", n: "Đơn hàng", w: 1, r: [0, 0, 800, 600] });
    const dis = state.hoi || state.luu ? { dis: true } : {};
    if (drawn) for (const [t, more] of drawn) add(t, more);
    else if (!state.hoi && !state.luu) {
      add("edit", { l: "Khách:", n: "Khách:", f: true, can: "v", v: state.khach, key: "khach" });
      add("combobox", { l: "Loại:", f: true, can: "e", v: state.loai, opts: ["Tủ bếp", "Giường"], key: "loai" });
      add("checkbox", { n: "Gấp", f: true, can: "t", on: state.gap, key: "gap" });
      add("edit", { l: "Ngày giao:", f: true, date: state.ngay, v: state.ngay, can: "v", key: "ngay" });
      // WinForms lấy câu báo lỗi đứng trước làm tên cho ô tìm kiếm: câu đó vẫn phải được đọc thấy.
      if (state.loi) add("text", { n: state.loi });
      add("edit", { l: "Tìm:", n: state.loi || "Tìm:", f: true, can: "v", v: "", key: "tim" });
      for (const name of ["Thêm", "Xóa", "Lưu ra tệp"]) add("button", { n: name, b: true, can: "i" });
      const menu = add("menuitem", { n: "Tệp", b: true, can: "e", open: state.menu });
      add("menuitem", { n: "Mới", b: true, p: menu.i, ...(state.menu ? {} : { r: [0, 0, 0, 0], off: true }) });
      const table = add("table", { l: "Danh sách", r: [10, 400, 600, 150], can: "c" }), head = add("header", { p: table.i, r: [10, 400, 600, 20] });
      if (!state.giau) ["Mã", "Khách", "Loại"].forEach((n, k) => add("headeritem", { n, p: head.i, r: [10 + k * 200, 400, 200, 20] }));
      state.don.forEach((row, k) => { const line = add("row", { n: "Row " + k, p: table.i, r: [10, 420 + k * 20, 600, 20], ...(state.chon === k ? { sel: true } : {}) }); row.forEach((v, c) => add("row", { n: ["Mã", "Khách", "Loại"][c] + " Row " + k, v, b: true, can: "i", p: line.i, r: [10 + c * 200, 420 + k * 20, 200, 20] })); });
    }
    const tops = [{ w: 1, title: "Đơn hàng", cls: "WinForm", enabled: !state.hoi && !state.luu, main: true }];
    if (state.hoi) { tops.push({ w: 2, title: "Xác nhận", cls: "#32770", enabled: true, main: false }); add("text", { n: state.hoi, w: 2 }); add("button", { n: "Có", b: true, w: 2 }); add("button", { n: "Không", b: true, w: 2 }); }
    // Tệp đã có: câu hỏi ghi đè che hộp lưu, bộ điều khiển chỉ đọc hộp trên cùng.
    if (state.de) { tops.push({ w: 4, title: "Confirm Save As", cls: "#32770", enabled: true, main: false }); add("text", { n: state.de, w: 4 }); for (const n of ["Yes", "No"]) add("button", { n, b: true, w: 4 }); }
    else if (state.luu) { tops.push({ w: 3, title: "Save As", cls: "#32770", enabled: true, main: false }); add("edit", { l: "File name:", id: "1001", f: true, can: "v", v: state.luu.name, w: 3, key: "tep" }); add("button", { n: "Save", id: "1", b: true, w: 3 }); add("button", { n: "Cancel", id: "2", b: true, w: 3 }); }
    const look = { id: ++last, w: 1, title: "Đơn hàng", app: "DonHang", tops, nodes, total: nodes.length, cut: false, modal: Boolean(state.hoi || state.luu), ms: 1 };
    void dis; looks.set(look.id, look); return look;
  };
  const press = (name) => {
    state.loi = "";
    if (name === "Thêm") { if (!state.khach) state.loi = "Thiếu tên khách"; else { state.don.push(["DH" + (state.don.length + 1), state.khach, state.loai]); state.khach = ""; } }
    else if (name === "Xóa") state.hoi = "Xóa đơn của " + state.don[state.chon][1] + "?";
    else if (name === "Có") { state.don.splice(state.chon, 1); state.hoi = ""; } else if (name === "Không") { state.hoi = ""; state.closed = state.sua; }
    else if (name === "Lưu ra tệp") state.luu = { name: "" }; else if (name === "Save") { if (state.saved === state.luu.name) state.de = "don.txt already exists.\nDo you want to replace it?"; else { state.saved = state.luu.name; state.luu = null; } } else if (name === "Yes") { state.lan++; state.de = ""; state.luu = null; } else if (name === "No") state.de = ""; else if (name === "Cancel") state.luu = null;
    else if (name === "Tệp") state.menu = !state.menu; else if (name === "Mới") { state.menu = false; state.khach = "mới"; }
  };
  const callTool = async (tool, args) => {
    calls.push(args.op);
    if (tool === "desktop_look") {
      if (state.closed && args.op !== "windows") throw new Error("GONE: cửa sổ đã đóng.");
      if (args.op === "windows") return { windows: windows ?? [{ w: 1, app: "DonHang", title: "Đơn hàng", pid: 9 }, { w: 7, app: "DonHang", title: "Đơn hàng cũ", pid: 8 }, { w: 8, app: "chrome", title: "Trang web", pid: 7, blocked: "là trình duyệt: dùng openTab(url) hoặc useTab()" }] };
      if (args.op === "shot") state.luoi = args.grid;
      if (args.op === "shot") return { width: 400, height: 300, scale: 0.5, left: 100, top: 50 };
      if (args.until) { if (state.late && !--state.late) state.loi = "Đã nhận"; const look = view(); look.hit = look.nodes.some((n) => args.until.some((t) => (n.n || "").includes(t))) !== Boolean(args.gone); return look; }
      return view();
    }
    if (args.op === "open") { state.lenh = [args.file, args.args]; state.moi = args.own; }
    if (args.op === "open") return { w: 1, title: "Đơn hàng", app: "DonHang", pid: 9, existing: args.args === "cũ", ...(args.args === "vừa mở" ? { seen: true } : {}) };
    if (args.op === "menu") return { done: false };
    if (args.op === "close") { if (state.don.length > 5 && !args.own) throw new Error("USER_WINDOW: cửa sổ này mở từ trước."); if (state.hoi) throw new Error("DISABLED: một hộp thoại đang mở và khóa cửa sổ này."); if (state.sua) { state.hoi = "Lưu thay đổi?"; return { closed: false, look: view() }; } state.closed = true; return { closed: true }; }
    if (args.op === "keys") { if (args.value === "F5") state.don.push(["DH9", "Phím F5", ""]); return { front: true, look: view() }; }
    if (args.x !== undefined) { state.point = args; return { look: view() }; }
    const look = looks.get(args.id), node = look && look.nodes[args.i]; if (!node) throw new Error("STALE: đọc lại.");
    if (state.cu && state.cu--) throw new Error('STALE: chỗ này nay là "Tổng cộng", không còn là điều khiển đã đọc.');
    if (args.op === "scroll") { state.cuon = node.t; return { percent: 100, look: view() }; }
    if (args.op === "set") {
      if (node.key === "loai" && !node.opts.includes(args.value)) throw new Error('OPTION: danh sách không có mục "' + args.value + '". Có: ' + node.opts.join(" | ") + ".");
      if (node.key === "tep") state.luu.name = args.value; else state[node.key] = node.key === "gap" ? args.value === "true" : args.value;
      return { how: "value", now: args.value, same: true, ...(args.after ? { look: view() } : {}) };
    }
    if (node.t === "row") state.chon = Number(/Row (\d+)$/.exec(node.n)[1]); else press(node.n);
    return { how: "invoke", look: view() };
  };
  const logs = [], context = vm.createContext({ console: { log: (x) => logs.push(x) } });
  const api = vm.runInContext(APP_BOOTSTRAP, context)(callTool, vm.runInContext(FORM_BOOTSTRAP, context));
  return { ...api, state, calls, logs, plain: (x) => JSON.parse(JSON.stringify(x)) };
}

test("w.form() returns the whole window as text, fill checks itself, click tells what changed", async () => {
  const { openApp, state, calls, plain } = orderApp();
  const w = await openApp("D:/x/DonHang.exe"), text = await w.form();
  assert.match(text, /^Đơn hàng \| DonHang\nFields:\nKhách: \[text\] = ""\nLoại: \[select of: Tủ bếp \| Giường\] = ""\nGấp \[checkbox\] = off\nNgày giao: \[date\] = "2026-12-25"/);
  assert.match(text, /Buttons: Thêm \| Xóa \| Lưu ra tệp\n/);
  assert.match(text, /Table Danh sách: Mã \| Khách \| Loại\n {2}DH1 \| Anh Nam \| Tủ bếp \(selected\)\n {2}DH2 \| Chị Hoa \| Bàn ăn/);
  assert.ok(text.length < 700, `cả cửa sổ chỉ nên vài trăm ký tự, đang là ${text.length}`);
  await w.fill({ Khách: "Cô Lan", Loại: "Giường", Gấp: true, "Ngày giao": "15/01/2027" });
  assert.deepEqual([state.khach, state.loai, state.gap, state.ngay], ["Cô Lan", "Giường", true, "2027-01-15"]);
  const before = calls.length, done = plain(await w.click("Thêm"));
  assert.deepEqual(done, { clicked: "Thêm", changes: ["DH3 | Cô Lan | Giường"] });
  assert.ok(calls.length - before <= 2, "một cú bấm không được hỏi cửa sổ quá hai lần");
});

test("controls are listed the way the eye reads them, whatever order the app creates them in", async () => {
  const text = (l, x, y) => ["edit", { l, f: true, can: "v", v: "", r: [x, y, 150, 23] }], drawn = [
    ["button", { n: "Hủy", b: true, r: [420, 200, 80, 30] }], ["button", { n: "Lưu", b: true, r: [320, 201, 80, 30] }], text("Ghi chú", 200, 150), text("Loại", 400, 98), text("Khách", 200, 100),
    ["text", { n: "Phiếu mới", r: [200, 10, 100, 20] }], ["image", { n: "", r: [0, 0, 180, 400] }], ["group", { n: "Giao hàng", r: [200, 40, 300, 50] }], ["edit", { l: "Ngày", f: true, can: "v", v: "", p: 8, r: [360, 60, 80, 23] }], ["edit", { l: "Giờ", f: true, can: "v", v: "", p: 8, r: [210, 60, 80, 23] }],
    ["button", { n: "Ẩn", b: true, off: true, r: [0, 0, 0, 0] }]];
  const w = await orderApp({ drawn }).openApp("DonHang"), form = await w.form();
  assert.deepEqual([...form.matchAll(/^(\S+(?: \S+)?)(?:: )? ?\[text\]/gm)].map((m) => m[1].replace(/:$/, "")), ["Giờ", "Ngày", "Khách", "Loại", "Ghi chú"]);
  assert.match(form, /Buttons: Lưu \| Hủy/);
});

test("a chat app: the hint drawn inside a box is its name, also after the text has replaced it", async () => {
  // Đo ở một ứng dụng nhắn tin thật: ô tìm và chỗ soạn không có tên, chỉ có lời nhắc vẽ sẵn bên trong, gõ chữ vào là mất.
  const looks = new Map(); let soan = "", tim = "", id = 700;
  const view = () => {
    const nodes = [{ i: 0, t: "window", n: "Chat", w: 1, r: [0, 0, 800, 600] }, { i: 1, p: 0, t: "edit", id: "search-input", f: true, can: "v", v: tim, ...(tim ? {} : { l: "Tìm kiếm" }), w: 1, r: [10, 10, 200, 24] },
      { i: 2, p: 0, t: "group", id: "richInput", rich: true, f: true, v: soan, ...(soan ? {} : { l: "Nhập @, tin nhắn tới An" }), w: 1, r: [300, 560 - 20 * soan.split("\n").length, 400, 20 * soan.split("\n").length] },
      { i: 3, p: 0, t: "list", w: 1, r: [10, 40, 200, 500] }, ...["", "An · 5 phút", "Bình · 7 phút"].map((n, k) => ({ i: 4 + k, p: 3, t: "item", n, b: true, w: 1, r: [10, 40 + 60 * k, 200, 60] })),
      ...["Chào anh", "👍", "Dạ em gửi báo giá", "👍"].flatMap((n, k) => { const at = { w: 1, r: [300, 40 + 40 * k, 300, 30] }; return [{ i: 7 + 2 * k, p: 0, t: "group", b: true, ...at }, { i: 8 + 2 * k, p: 7 + 2 * k, t: "text", n, ...at }]; })];
    const look = { id: ++id, w: 1, title: "Chat", app: "Chat", tops: [{ w: 1, title: "Chat", cls: "Chrome_WidgetWin_1", enabled: true, main: true }], nodes, total: nodes.length, ms: 1 }; looks.set(look.id, look); return look;
  };
  const context = vm.createContext({ console }), { openApp } = vm.runInContext(APP_BOOTSTRAP, context)(async (tool, a) => {
    if (a.op === "open") return { w: 1, title: "Chat", app: "Chat", pid: 5 };
    if (a.op === "set") { if (looks.get(a.id).nodes.find((n) => n.i === a.i).rich) soan = a.value; else tim = a.value; return { how: "type", now: a.value, look: view() }; }
    return tool === "desktop_look" ? view() : { look: view() };
  }, vm.runInContext(FORM_BOOTSTRAP, context));
  const w = await openApp("Chat"), form = await w.form();
  assert.match(form, /Fields:\nTìm kiếm \[text\] = ""\nNhập @, tin nhắn tới An \[rich text\] = ""/);
  assert.match(form, /\nList: An · 5 phút \| Bình · 7 phút\n/, "mục không có chữ thì không kể");
  assert.match(form, /Chào anh \| 👍 \| Dạ em gửi báo giá(\n|$)/, "mục trùng tên chỉ kể một lần");
  await w.fill({ "Tìm kiếm": "An", "Nhập @, tin nhắn tới An": "Dạ chị,\nmai em qua" });
  assert.deepEqual([tim, soan], ["An", "Dạ chị,\nmai em qua"]);
  await w.click("Bình · 7 phút");
  assert.match(await w.form(), /\[search-input\] \[text\] = "An"\nNội dung \[rich text\] = "Dạ chị,/, "xong việc điền thì không gọi theo tên cũ nữa: có thể đã sang người khác");
  // Xóa hết chữ thì lời nhắc hiện lại làm tên: vẫn phải nhận ra đó là ô vừa xóa. Zalo thật, 25/12/2026.
  await w.fill({ "Nội dung": "" }, { replace: true }); assert.equal(soan, "");
});

test("w.form(query) answers at once with the table row too, a grid without a header line is still a table", async () => {
  const { openApp, state, calls, plain } = orderApp(), w = await openApp("DonHang"), from = Date.now(), before = calls.length;
  assert.match(await w.form("chị hoa"), /Fields: none\nButtons: none\nAlso here:\n {2}DH2 \| Chị Hoa \| Bàn ăn$/);
  assert.ok(Date.now() - from < 1000 && calls.length - before <= 2, "không có ô hay nút nào khớp thì cũng không ngồi chờ");
  assert.doesNotMatch(await w.form("Khách:"), /Also here/);
  state.giau = true; await w.click("Thêm");
  assert.match(await w.form(), /Table Danh sách: Mã \| Khách \| Loại\n {2}DH1 \| Anh Nam \| Tủ bếp/);
  assert.deepEqual(plain(await w.table()).rows[1], { Mã: "DH2", Khách: "Chị Hoa", Loại: "Bàn ăn" });
});

test("an error line is reported even when Windows also uses it as the name of the next field", async () => {
  const { openApp, plain } = orderApp(), w = await openApp("DonHang");
  assert.deepEqual(plain(await w.click("Thêm")), { clicked: "Thêm", changes: ["Thiếu tên khách"] });
});

test("a wrong option or label stops there and lists what exists", async () => {
  const { openApp, state } = orderApp(), w = await openApp("DonHang");
  await assert.rejects(w.fill({ Loại: "Tủ lạnh" }), /w\.fill dừng ở ô Loại.*Tủ bếp \| Giường/);
  await assert.rejects(w.fill({ "Ô lạ": "B", Khách: "A" }), /Ô lạ.*Khách.*Chưa điền ô nào/s);
  assert.equal(state.khach, "");
});

test("a confirm box comes back with the click, the answer tells which lines went away", async () => {
  const { openApp, plain } = orderApp(), w = await openApp("DonHang");
  await w.click("Chị Hoa");
  assert.deepEqual(plain(await w.click("Xóa")).dialog, { title: "Xác nhận", text: "Xóa đơn của Chị Hoa?", buttons: ["Có", "Không"] });
  const done = plain(await w.click("Có"));
  assert.deepEqual(done.removed, ["DH2 | Chị Hoa | Bàn ăn"]);
  assert.equal(done.dialog, undefined);
});

test("confirm answers the question that follows only when it is about the right thing", async () => {
  const { openApp, state, plain } = orderApp(), w = await openApp("DonHang");
  await w.click("Chị Hoa");
  const wrong = plain(await w.click("Xóa", { confirm: "Anh Nam" }));
  assert.deepEqual([wrong.confirmed, wrong.dialog.text, state.don.length], [false, "Xóa đơn của Chị Hoa?", 2]);
  await w.click("Không");
  assert.deepEqual(plain(await w.click("Xóa", { confirm: "chi hoa" })), { clicked: "Xóa", confirmed: "Xác nhận: Xóa đơn của Chị Hoa?", removed: ["DH2 | Chị Hoa | Bàn ăn"] });
  assert.deepEqual(state.don.map((row) => row[1]), ["Anh Nam"]);
  await w.fill({ Khách: "Cô Lan" });
  assert.deepEqual(plain(await w.click("Thêm", { confirm: true })), { clicked: "Thêm", changes: ["DH2 | Cô Lan |"] }, "không có câu hỏi nào thì như thường");
  const from = Date.now(); await w.click("Xóa"); await assert.rejects(w.click("Đồng ý xóa"), /không thấy "Đồng ý xóa".*Có \| Không/);
  assert.ok(Date.now() - from < 2500, "hộp hỏi không có nút đó thì báo sớm");
});

test("whatever a dialog hides is reported together with the question of that dialog", async () => {
  const { openApp } = orderApp(), w = await openApp("DonHang"), asks = /Hộp thoại "Xác nhận" đang mở, trả lời nó trước: Xóa đơn của Anh Nam\? \[Có \| Không\]/;
  await w.click("Xóa");
  await assert.rejects(w.table(), asks);
  await assert.rejects(w.click("Thêm"), asks);
  await w.click("Không");
  await assert.rejects(w.table("Kho"), (error) => /không thấy bảng/.test(error.message) && !/Hộp thoại/.test(error.message));
});

test("an app that redraws between the look and the command is read again, not given up", async () => {
  const { openApp, state, plain } = orderApp(), w = await openApp("DonHang");
  state.cu = 1; assert.equal(plain(await w.table()).total, 2);
  state.cu = 2; assert.deepEqual(plain(await w.scroll(400, { at: "Chị Hoa" })), { percent: 100, changes: [] }); assert.equal(state.cuon, "table");
  state.cu = 1; assert.equal((await w.click("Chị Hoa")).clicked, "Chị Hoa"); assert.equal(state.chon, 1);
  state.cu = 1; assert.equal((await w.click("Tệp > Mới")).clicked, "Tệp > Mới"); assert.equal(state.khach, "mới");
  state.cu = 9; await assert.rejects(w.scroll(400), /STALE|đọc/); state.cu = 0;
  await w.shot(); await w.scroll(300, { at: { x: 100, y: 50 } }); assert.deepEqual([state.point.op, state.point.x, state.point.y, state.point.dy], ["scroll", 300, 150, 300]);
});

test("menus by path, keys, waiting, tables, pictures and file dialogs", async () => {
  const { openApp, state, plain } = orderApp(), w = await openApp("DonHang");
  assert.equal((await w.click("Tệp > Mới")).clicked, "Tệp > Mới");
  assert.equal(state.khach, "mới");
  assert.deepEqual(plain(await w.keys("F5")).changes, ["DH9 | Phím F5 |"]);
  state.late = 2;
  assert.match(await w.waitText("Đã nhận", 3000), /Đã nhận/);
  assert.deepEqual(plain(await w.table("Danh sách")).rows[1], { Mã: "DH2", Khách: "Chị Hoa", Loại: "Bàn ăn" });
  assert.deepEqual(plain(await w.shot()), { width: 400, height: 300 });
  await w.shot({ grid: true }); assert.equal(state.luoi, 100);
  await w.click({ x: 340, y: 40 }, { label: "Duyệt" });
  assert.deepEqual([state.point.x, state.point.y, state.point.label], [780, 130, "Duyệt"]);
  assert.match((await w.click("Lưu ra tệp")).dialog.text, /w\.choose/);
  await w.choose("D:/ra/don.txt");
  assert.equal(state.saved, "D:\\ra\\don.txt");
});

test("w.choose overwrites only when told to, also as an answer to the question it returned", async () => {
  const { openApp, state, plain } = orderApp(), w = await openApp("DonHang"); state.saved = "D:\\ra\\don.txt";
  await w.click("Lưu ra tệp");
  const asked = plain(await w.choose("D:/ra/don.txt"));
  assert.deepEqual([asked.chosen, asked.dialog.buttons, state.lan], [false, ["Yes", "No"], 0]);
  assert.match(asked.dialog.text, /already exists/);
  assert.equal(plain(await w.choose("D:/ra/don.txt", { replace: true })).chosen, "D:\\ra\\don.txt");
  await w.click("Lưu ra tệp");
  await w.choose("D:/ra/don.txt", { replace: true });
  assert.equal(state.lan, 2);
});

test("w.close answers the save question only with discard:true, also when the question is already open", async () => {
  const { openApp, state, plain } = orderApp(), w = await openApp("DonHang"); state.sua = true;
  for (let i = 0; i < 2; i++) assert.deepEqual(plain(await w.close()), { closed: false, dialog: { title: "Xác nhận", text: "Lưu thay đổi?", buttons: ["Có", "Không"] } });
  assert.equal((await w.close({ discard: true })).closed, true);
  assert.equal(state.closed, true);
});

test("openApp takes arguments the way AIs write them", async () => {
  const { openApp, state } = orderApp(), exe = "D:\\x\\DonHang.exe";
  for (const [file, more, args] of [
    ["D:/x/DonHang.exe", { args: '"D:\\a b\\t.json"' }, '"D:\\a b\\t.json"'], ['D:/x/DonHang.exe "D:\\a b\\t.json" --moi', undefined, '"D:\\a b\\t.json" --moi'], ['"D:/x/DonHang.exe" t.json', {}, "t.json"],
    ["D:/x/DonHang.exe", ["D:\\a b\\t.json", "Sổ 12", "-x", ""], '"D:\\a b\\t.json" "Sổ 12" -x ""'], ["D:/x/DonHang.exe", { args: ['nói "vâng"', "D:\\a b\\"] }, '"nói \\"vâng\\"" "D:\\a b\\\\"'], ["D:/x/DonHang.exe", "t.json", "t.json"], ["D:/x/DonHang.exe", undefined, ""],
  ]) { await openApp(file, more); assert.deepEqual([...state.lenh], [exe, args]); }
});

test("useApp wants exactly one window, refuses blocked apps and says so before any reading", async () => {
  const { useApp, apps, calls } = orderApp();
  await assert.rejects(useApp("đơn"), /có 2 cửa sổ khớp/);
  await assert.rejects(useApp("Trang web"), /APP_BLOCKED: chrome là trình duyệt: dùng openTab/);
  await assert.rejects(useApp("Photoshop"), /không có cửa sổ nào khớp.*Đơn hàng/);
  assert.equal((await useApp("Đơn hàng")).existing, true);
  assert.equal((await apps()).at(-1).blocked, true);
  assert.ok(!calls.includes("look"));
});

test("of several matching windows useApp takes the one this job opened last, twins are told apart by id", async () => {
  const many = (...more) => orderApp({ windows: [{ w: 1, app: "SoThu", title: "Sổ thử", pid: 9 }, ...more] });
  const users = many({ w: 2, app: "SoThu", title: "Sổ thử", pid: 8 });
  await assert.rejects(users.useApp("Sổ thử"), /có 2 cửa sổ khớp "Sổ thử": "Sổ thử" \(SoThu, id 1\), "Sổ thử" \(SoThu, id 2\)\. Ghi rõ hơn, hoặc useApp\(id\)/);
  assert.deepEqual(users.plain(await users.apps()).map((x) => x.id), [1, 2]);
  assert.equal((await users.useApp(2)).id, 2);
  const own = many({ w: 2, app: "SoThu", title: "Sổ thử", pid: 8, mine: 1 }, { w: 3, app: "SoThu", title: "Sổ thử", pid: 7, mine: 2 });
  assert.equal((await own.useApp("Sổ thử")).id, 3);
  assert.match(own.logs[0], /3 cửa sổ khớp.*mở sau cùng: "Sổ thử" \(SoThu, id 3\)/);
  assert.equal(own.plain(await own.apps())[1].opened_by_you, true);
});

test("openApp says when it uses the window that is already there, and can still ask for one more", async () => {
  const { openApp, logs, state } = orderApp();
  await openApp("DonHang", { fresh: true });
  assert.deepEqual([state.moi, logs.length], [true, 0]);
  await openApp("DonHang", { args: "vừa mở" });
  assert.equal(state.moi, undefined);
  assert.match(logs.at(-1), /dùng luôn "Đơn hàng" mà việc này đã mở và chưa bấm hay gõ gì.*fresh:true/);
});

test("a second command while the first still runs is refused, a window of the user is named in the log", async () => {
  const { openApp, logs } = orderApp(), w = await openApp("DonHang", { args: "cũ" });
  assert.match(logs[0], /đã mở từ trước/);
  const first = w.form();
  await assert.rejects(w.click("Thêm"), /w\.form chưa xong.*await/);
  await first;
  assert.equal((await w.close()).closed, true);
});

// ---- Cổng an toàn ----

const box = (y = 100, height = 24) => [10, y, 200, height];
/** Bộ điều khiển giả: trả đúng cửa sổ đã dựng, ghi lại mọi lệnh thật sự tới nó. */
function guarded({ app = "SoSach", title = "Sổ sách", nodes = [], tops = [], config = {}, ask, pid = 42 } = {}) {
  const sent = [], audit = []; let id = 500;
  const worker = {
    status: () => ({ online: true }), stop() {},
    request: async (payload) => {
      sent.push(payload);
      const own = await ask?.(payload, sent);
      if (own !== undefined) return own;
      if (payload.op === "windows") return { windows: [{ w: 1, app, title, pid }] };
      if (payload.op === "which") return { file: payload.file, args: payload.args, dir: "" };
      if (payload.op === "open") return { w: 1, app, title, pid, existing: false };
      if (payload.op === "look") return { id: ++id, w: 1, app, title, tops: [{ w: 1, title, cls: "WinForm", main: true }, ...tops], nodes: [{ i: 0, t: "window", w: 1, r: [0, 0, 800, 600] }, ...nodes.map((n, k) => ({ i: k + 1, p: 0, w: 1, r: box(150 + k * 30), ...n }))] };
      if (payload.op === "shot") return { data: "iVBOR", mime: "image/png", width: 10, height: 10 };
      return { how: "ok" };
    },
  };
  const service = new DesktopAppService({ ...OPEN, ...config }, { audit: (...row) => audit.push(row) }, { worker });
  const look = async () => (await service.look({ op: "look", w: 1 })).id;
  const acted = () => sent.filter((x) => !/^(?:windows|look|which)$/.test(x.op));
  return { service, sent, audit, look, acted };
}

test("buttons that pay are never pressed, also through the text inside them, a menu, a point or ENTER", async () => {
  const nodes = [{ t: "button", b: true, n: "Thanh toán ngay" }, { t: "button", b: true, web: true }, { t: "text", n: "Chuyển khoản", p: 2, web: true }, { t: "button", b: true, n: "Lưu" }, { t: "item", n: "Bảng thanh toán tháng 12.xlsx" }];
  const { service, look, acted } = guarded({ nodes }), id = await look();
  for (const i of [1, 2, 3]) await assert.rejects(service.act({ op: "click", w: 1, id, i }), /PAYMENT|thanh toán|chuyển khoản/i, `nút ${i}`);
  await assert.rejects(service.act({ op: "click", w: 1, x: 20, y: 155, label: "Nút xanh" }), /PAYMENT|thanh toán/i);
  await assert.rejects(service.act({ op: "click", w: 1, x: 700, y: 500, label: "Đặt hàng" }), /PAYMENT|đặt hàng/i);
  await assert.rejects(service.act({ op: "click", w: 1, x: 700, y: 500 }), /phải ghi chỗ đó là gì/);
  await assert.rejects(service.act({ op: "menu", w: 1, value: "Tệp > Thanh toán" }), /PAYMENT|thanh toán/i);
  await assert.rejects(service.act({ op: "keys", w: 1, value: "TAB ENTER" }), /PAYMENT|thanh toán/i);
  assert.equal(acted().length, 0, "không lệnh nào được tới bộ điều khiển");
  await service.act({ op: "click", w: 1, id, i: 4 });
  await service.act({ op: "click", w: 1, id, i: 5 });
  await service.act({ op: "keys", w: 1, value: "CTRL+S" });
  assert.deepEqual(acted().map((x) => x.op), ["click", "click", "keys"]);
});

test("a dialog about paying only accepts its cancel button", async () => {
  const { service, look } = guarded({ tops: [{ w: 5, title: "Thanh toán", cls: "#32770", main: false }], nodes: [{ t: "button", b: true, n: "OK", w: 5 }, { t: "button", b: true, n: "Hủy", w: 5 }] }), id = await look();
  await assert.rejects(service.act({ op: "click", w: 1, id, i: 1 }), /PAYMENT|thanh toán/i);
  await service.act({ op: "click", w: 1, id, i: 2 });
});

test("password and card fields stay closed, free typing too while a password field shows", async () => {
  const { service, look, acted } = guarded({ nodes: [{ t: "edit", f: true, n: "Mật khẩu", pwd: true }, { t: "edit", f: true, l: "Số thẻ:" }, { t: "edit", f: true, l: "Tên:" }] }), id = await look();
  await assert.rejects(service.act({ op: "set", w: 1, id, i: 1, value: "x" }), /CREDENTIAL_BLOCKED/);
  await assert.rejects(service.act({ op: "set", w: 1, id, i: 2, value: "4111" }), /PAYMENT|thẻ/i);
  await assert.rejects(service.act({ op: "type", w: 1, value: "abc" }), /CREDENTIAL_BLOCKED/);
  await assert.rejects(service.act({ op: "keys", w: 1, value: "a b c" }), /CREDENTIAL_BLOCKED/);
  assert.equal(acted().length, 0);
  await service.act({ op: "set", w: 1, id, i: 3, value: "Lan" });
  await service.act({ op: "keys", w: 1, value: "TAB" });
});

test("a control is only pressed from a look of that same window that is still remembered", async () => {
  const { service, look, acted } = guarded({ nodes: [{ t: "button", b: true, n: "Lưu" }] }), id = await look();
  await assert.rejects(service.act({ op: "click", w: 1, id: id + 9, i: 1 }), /^Error: STALE:/);
  await assert.rejects(service.act({ op: "click", w: 1, id, i: 99 }), /^Error: STALE:/);
  await assert.rejects(service.act({ op: "click", w: 2, id, i: 1 }), /GONE/);
  assert.equal(acted().length, 0);
});

test("the user's unsent message or open document is not overwritten without replace", async () => {
  let text = "Anh đang soạn dở";
  const nodes = [{ t: "edit", f: true, rich: true, n: "Nhập tin nhắn", get v() { return text; } }];
  const { service, look, acted } = guarded({ app: "Zalo", title: "Zalo", nodes });
  await assert.rejects(look().then((id) => service.act({ op: "set", w: 1, id, i: 1, value: "Chào anh" })), /DRAFT:.*Anh đang soạn dở.*replace:true/);
  assert.equal(acted().length, 0);
  text = ""; await service.act({ op: "set", w: 1, id: await look(), i: 1, value: "Chào  anh\nem gửi báo giá" });
  text = "Chào anh em gửi báo giá"; await service.act({ op: "set", w: 1, id: await look(), i: 1, value: "Chào anh, em gửi lại" });
  text = "Nhập tin nhắn"; await service.act({ op: "set", w: 1, id: await look(), i: 1, value: "Chỉ có câu nhắc thì không phải nháp" });
  text = "Nháp khác"; await service.act({ op: "set", w: 1, id: await look(), i: 1, value: "Thay", replace: true });
  assert.equal(acted().length, 4);
  assert.ok(!("replace" in acted().at(-1)));
});

test("while a message is being written ENTER may send it, also next to a button that pays", async () => {
  const { service, look } = guarded({ app: "Zalo", nodes: [{ t: "edit", f: true, rich: true, n: "Nhập tin nhắn", v: "" }, { t: "button", b: true, n: "Chuyển khoản" }] }), id = await look();
  await assert.rejects(service.act({ op: "keys", w: 1, value: "ENTER" }), /PAYMENT|chuyển khoản/i);
  await service.act({ op: "set", w: 1, id, i: 1, value: "Chào anh" });
  await service.act({ op: "keys", w: 1, value: "ENTER" });
});

test("file dialogs: no secret files, and what a chat app sends must lie in Downloads or Videos", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "nhd-app-")), before = process.env.NHD_UPLOAD_ALLOWED_ROOTS; mkdirSync(join(home, "Downloads")); writeFileSync(join(home, "Downloads", "a.jpg"), "x"); writeFileSync(join(home, "b.jpg"), "x");
  process.env.NHD_UPLOAD_ALLOWED_ROOTS = join(home, "Downloads");
  t.after(() => { if (before === undefined) delete process.env.NHD_UPLOAD_ALLOWED_ROOTS; else process.env.NHD_UPLOAD_ALLOWED_ROOTS = before; rmSync(home, { recursive: true, force: true }); });
  const dialog = (app, id, v = "") => guarded({ app, tops: [{ w: 5, title: "Open", cls: "#32770", main: false }], nodes: [{ t: "edit", f: true, id, l: "File name:", v, w: 5 }, { t: "button", b: true, id: "1", n: "Open", w: 5 }, { t: "item", n: "kế hoạch.docx", w: 5 }] });
  const office = dialog("SoSach", "1148"), oid = await office.look();
  await assert.rejects(office.service.act({ op: "set", w: 1, id: oid, i: 1, value: "D:\\du an\\.env" }), /Sensitive or excluded/);
  await assert.rejects(office.service.act({ op: "type", w: 1, value: "D:\\a.txt" }), /w\.choose/);
  await office.service.act({ op: "set", w: 1, id: oid, i: 1, value: "D:\\du an\\bao gia.docx" });
  const chat = dialog("Zalo", "1148"), cid = await chat.look();
  await assert.rejects(chat.service.act({ op: "set", w: 1, id: cid, i: 1, value: join(home, "b.jpg") }), /path_not_allowed.*Zalo/);
  await assert.rejects(chat.service.act({ op: "click", w: 1, id: cid, i: 3, how: "double" }), /path_not_allowed/);
  await chat.service.act({ op: "set", w: 1, id: cid, i: 1, value: join(home, "Downloads", "a.jpg") });
  // 0.42.12: gửi qua ứng dụng nhắn tin thì được mọi định dạng, kể cả nhiều tệp một lượt.
  const names = ["goi 17.zip", "báo giá.docx", "bảng.xlsx", "ban ve.pdf", "nha.dwg", "cai dat.exe", "phim.mkv", "khong duoi"];
  for (const name of names) { writeFileSync(join(home, "Downloads", name), "x"); await chat.service.act({ op: "set", w: 1, id: cid, i: 1, value: join(home, "Downloads", name) }); }
  await chat.service.act({ op: "set", w: 1, id: cid, i: 1, value: names.map((name) => `"${join(home, "Downloads", name)}"`).join(" ") });
  const ready = dialog("Zalo", "1148", join(home, "Downloads", names[0])); await ready.service.act({ op: "click", w: 1, id: await ready.look(), i: 2 });
  writeFileSync(join(home, "ngoai.zip"), "x"); writeFileSync(join(home, "Downloads", "mat-khau.password.zip"), "x");
  await assert.rejects(chat.service.act({ op: "set", w: 1, id: cid, i: 1, value: join(home, "ngoai.zip") }), /path_not_allowed.*mọi định dạng/);
  await assert.rejects(chat.service.act({ op: "set", w: 1, id: cid, i: 1, value: join(home, "Downloads", "mat-khau.password.zip") }), /Sensitive or excluded/);
  await assert.rejects(chat.service.act({ op: "set", w: 1, id: cid, i: 1, value: join(home, "Downloads", "thieu.zip") }), /file_not_found/);
  const typed = dialog("Zalo", "1148", "kế hoạch.docx");
  await assert.rejects(typed.service.act({ op: "click", w: 1, id: await typed.look(), i: 2 }), /path_not_allowed/);
  await assert.rejects(typed.service.act({ op: "keys", w: 1, value: "ENTER" }), /path_not_allowed/);
  const save = dialog("Zalo", "1001"); await save.service.act({ op: "set", w: 1, id: await save.look(), i: 1, value: "D:\\anh\\a.docx" });
});

test("browsers, AI apps, terminals, password managers and the Harness itself are off limits", async () => {
  for (const app of ["chrome", "browser", "msedge", "claude", "ChatGPT", "Antigravity", "Code", "WindowsTerminal", "powershell", "KeePassXC", "1Password", "SecHealthUI", "UltraViewer_Desktop", "MoMo"]) assert.ok(appOffLimits(app), app);
  for (const app of ["Zalo", "notepad", "EXCEL", "WINWORD", "CalculatorApp", "explorer", "mspaint", "AutoCAD", "SketchUp"]) assert.equal(appOffLimits(app), null, app);
  assert.match(appOffLimits("electron", "NHD MCP Control Center"), /Harness/);
  const { service, acted } = guarded({ app: "claude", title: "Claude" });
  await assert.rejects(service.look({ op: "look", w: 1 }), /APP_BLOCKED/);
  await assert.rejects(service.act({ op: "keys", w: 1, value: "ENTER" }), /APP_BLOCKED/);
  assert.equal((await service.look({ op: "windows" })).windows[0].blocked.length > 10, true);
  assert.equal(acted().length, 0);
});

test("openApp starts windows, not commands, scripts, browsers or secret files", async () => {
  const plans = { "Command Prompt": { file: "C:\\Windows\\System32\\cmd.exe" }, Terminal: { file: "shell:AppsFolder\\Microsoft.WindowsTerminal_8wekyb3d8bbwe!App" }, robocopy: { file: "C:\\Windows\\System32\\robocopy.exe", cui: true }, "Google Chrome": { file: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" }, GPT: { file: "shell:AppsFolder\\OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0!ChatGPT" }, "D:\\a.pdf": { file: "D:\\a.pdf", by: "msedge" } };
  const { service, acted } = guarded({ ask: (p) => p.op === "which" ? { args: p.args, dir: "", file: p.file, ...plans[p.file] } : undefined });
  for (const file of [...Object.keys(plans), "D:\\x\\a.bat", "D:\\x\\a.ps1", "D:\\x\\a.py", "D:\\x\\trang.html", "D:\\x\\.env", "https://google.com", "mailto:a@b.c", ""]) await assert.rejects(service.act({ op: "open", file }), /APP_BLOCKED|Sensitive|openTab|không mở được|cần tên/, file);
  await assert.rejects(service.act({ op: "open", file: "D:\\x\\app.exe", args: '"D:\\x\\credentials.json"' }), /Sensitive/);
  assert.equal(acted().length, 0);
  await service.act({ op: "open", file: "D:\\x\\Bảng thanh toán tháng 12.xlsx" });
  await service.act({ op: "open", file: "ms-settings:display" });
  assert.equal(acted().length, 2);
});

test("only windows the AI opened are closed; that is still known after the worker restarts", async () => {
  const mine = guarded(); await mine.service.act({ op: "open", file: "SoSach" }); await mine.service.act({ op: "close", w: 1 });
  assert.equal(mine.acted().at(-1).pid, 42);
  const users = guarded({ nodes: [{ t: "button", b: true, n: "Close Tab", r: box(4) }, { t: "button", b: true, n: "Close", r: box(500) }] });
  await assert.rejects(users.service.act({ op: "close", w: 1 }), /USER_WINDOW/);
  const id = await users.look();
  await assert.rejects(users.service.act({ op: "click", w: 1, id, i: 1 }), /USER_WINDOW.*asked:true/);
  assert.equal(users.acted().length, 0);
  await users.service.act({ op: "click", w: 1, id, i: 2 });
  await users.service.act({ op: "click", w: 1, id, i: 1, own: true });
  await users.service.act({ op: "close", w: 1, own: true });
});

test("a window is marked for the job that opened it, opening the same app again is reported", async () => {
  let made = 0;
  const { service } = guarded({ ask: async ({ op }) => op === "open" ? { w: ++made, app: "SoSach", title: "Sổ " + made, pid: 42, existing: false } : op === "windows" ? { windows: Array.from({ length: made }, (_, k) => ({ w: k + 1, app: "SoSach", title: "Sổ " + (k + 1), pid: 42 })) } : undefined });
  const as = (owner, run) => runWithTabOwner(owner, run), open = () => service.act({ op: "open", file: "SoSach", own: true }), mine = async () => (await service.look({ op: "windows" })).windows.map((x) => x.mine);
  assert.equal((await as("viec:A", open)).already, undefined);
  assert.deepEqual((await as("viec:A", open)).already, [{ w: 1, title: "Sổ 1", app: "SoSach" }]);
  assert.equal((await as("viec:B", open)).already, undefined);
  assert.deepEqual([await as("viec:A", mine), await as("viec:B", mine)], [[1, 2, undefined], [undefined, undefined, 3]]);
});

test("a window this job opened and only looked at is used again, so a saved script does not leave a second one", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "nhd-mo-lai-")), data = join(home, "don.json"); writeFileSync(data, "1"); t.after(() => rmSync(home, { recursive: true, force: true }));
  let made = 0; const shut = new Set();
  const { service } = guarded({ ask: ({ op, w }) => op === "open" ? { w: ++made, app: "DonHang", title: "Đơn hàng", pid: 42, existing: false } : op === "windows" ? { windows: Array.from({ length: made }, (_, k) => ({ w: k + 1, app: "DonHang", title: "Đơn hàng", pid: 42 })).filter((x) => !shut.has(x.w)) }
    : op === "look" ? { id: 900 + w, w, app: "DonHang", title: "Đơn hàng", tops: [], nodes: [{ i: 0, t: "window", w, r: [0, 0, 800, 600] }, { i: 1, t: "button", b: true, n: "Lưu", p: 0, w, r: box() }] } : undefined });
  const as = (owner, run) => runWithTabOwner(owner, run), open = async (more = {}, owner = "viec:A") => { const r = await as(owner, () => service.act({ op: "open", file: "D:\\x\\DonHang.exe", args: `"${data}"`, ...more })); return [r.w, r.seen]; };
  const look = (w) => as("viec:A", () => service.look({ op: "look", w })), press = (w) => as("viec:A", () => service.act({ op: "click", w, id: 900 + w, i: 1 }));
  assert.deepEqual(await open(), [1, undefined]);
  await look(1); await as("viec:A", () => service.act({ op: "scroll", w: 1, dy: 300 }));
  assert.deepEqual(await open(), [1, true]);
  assert.deepEqual([await open({ args: "" }), await open({ own: true }), await open({}, "viec:B"), await open({}, ""), await open({}, "")], [2, 3, 4, 5, 6].map((w) => [w, undefined]), "tham số khác, xin cửa sổ mới, việc khác, không có tên việc");
  // Cửa sổ mở sau cùng trong những cửa sổ còn nguyên; bấm rồi thì không còn là cửa sổ vừa mở.
  assert.deepEqual(await open(), [3, true]);
  await look(3); await press(3);
  assert.deepEqual(await open(), [1, true]);
  // Tệp đổi từ sau lần nhìn cuối thì cửa sổ ấy đang hiện nội dung cũ.
  writeFileSync(data, "đã sửa");
  assert.deepEqual(await open(), [7, undefined]);
  shut.add(7); await look(1);
  assert.deepEqual(await open(), [1, true]);
  shut.add(1);
  assert.deepEqual(await open(), [8, undefined]);
});

test("two jobs do not press in one window at the same time", async () => {
  const { service, look } = guarded({ nodes: [{ t: "button", b: true, n: "Lưu" }] }), id = await look();
  await runWithTabOwner("viec:Nhập sổ", () => service.act({ op: "click", w: 1, id, i: 1 }));
  await assert.rejects(runWithTabOwner("viec:Việc khác", () => service.act({ op: "click", w: 1, id, i: 1 })), /BUSY: việc khác \(Nhập sổ\)/);
  await runWithTabOwner("viec:Nhập sổ", () => service.act({ op: "click", w: 1, id, i: 1 }));
});

test("a read that meets a worker shutting down is asked again, a press is not", async () => {
  let gone = 1; const ask = (p) => { if (p.op !== "windows" && gone-- > 0) throw new Error("desktop-apps persistent worker exited (code=0, signal=null)."); };
  const reading = guarded({ ask }); await reading.look();
  assert.equal(reading.sent.filter((x) => x.op === "look").length, 2);
  const pressing = guarded({ nodes: [{ t: "button", b: true, n: "Lưu" }], ask: (p) => { if (p.op === "click") throw new Error("desktop-apps persistent worker exited (code=0, signal=null)."); } }), id = await pressing.look();
  await assert.rejects(pressing.service.act({ op: "click", w: 1, id, i: 1 }), /exited/);
  assert.equal(pressing.acted().length, 1);
  assert.deepEqual(pressing.audit.at(-1).slice(0, 2), ["desktop_app", "failed"]);
});

test("the owner's switches still decide, Outlook stays read-only, the audit holds no text", async () => {
  for (const config of [{ emergencyStop: true }, { desktopEnabled: false }, { accessMode: { mode: "guarded" } }]) await assert.rejects(guarded({ config }).service.look({ op: "windows" }), /disabled by the owner|chế độ mở/);
  await assert.rejects(guarded({ config: { screenEnabled: false } }).service.look({ op: "shot", w: 1 }), /Screen access/);
  const mail = guarded({ app: "OUTLOOK", nodes: [{ t: "button", b: true, n: "Send" }] }), id = await mail.look();
  await assert.rejects(mail.service.act({ op: "click", w: 1, id, i: 1 }), /chỉ được đọc/);
  const { service, look, audit } = guarded({ nodes: [{ t: "edit", f: true, l: "Tên riêng" }] });
  await service.act({ op: "set", w: 1, id: await look(), i: 1, value: "chữ bí mật" });
  assert.doesNotMatch(JSON.stringify(audit), /bí mật|Tên riêng|Sổ sách/);
});

// ---- Chỗ nối còn lại ----

test("a worker client passes its own environment, lets the worker finish and survives a broken pipe", async () => {
  const script = `process.stdout.write(JSON.stringify({kind:"ready",pid:process.pid})+"\\n");process.stdin.setEncoding("utf8");let b="";process.stdin.on("data",(d)=>{b+=d;let k;while((k=b.indexOf("\\n"))>=0){const m=JSON.parse(b.slice(0,k));b=b.slice(k+1);if(m.payload.die)process.exit(0);process.stdout.write(JSON.stringify({kind:"response",id:m.id,ok:true,result:{env:process.env.THU,secret:process.env.BI_MAT??null}})+"\\n");}});process.stdin.on("end",()=>{require("fs").writeFileSync(process.env.THU_TEP,"xong");process.exit(0);});`;
  const dir = mkdtempSync(join(tmpdir(), "nhd-worker-")), file = join(dir, "xong.txt"); process.env.BI_MAT = "khong duoc thay";
  try {
    const worker = new PersistentJsonWorker("thu", process.execPath, ["-e", script], dir, { env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, THU: "co", THU_TEP: file }, closeMs: 3000 });
    assert.deepEqual(await worker.request({}), { env: "co", secret: null });
    await assert.rejects(worker.request({ die: true }), /exited/);
    assert.equal((await worker.request({})).env, "co", "tự chạy lại");
    worker.stop();
    const { existsSync } = await import("node:fs");
    for (let i = 0; i < 60 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(existsSync(file), "bộ điều khiển được dọn dẹp trước khi tắt");
  } finally { delete process.env.BI_MAT; rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test("a window left see-through by a worker that died is handed back at once, a clean stop calls nobody", async () => {
  const script = `process.stdout.write(JSON.stringify({kind:"ready",pid:process.pid})+"\\n");process.stdin.setEncoding("utf8");process.stdin.on("data",(d)=>{const m=JSON.parse(d);if("exit" in m.payload)process.exit(m.payload.exit);process.stdout.write(JSON.stringify({kind:"response",id:m.id,ok:true,result:{}})+"\\n");});process.stdin.on("end",()=>process.exit(0));`;
  let lost = 0; const pause = (ms) => new Promise((r) => setTimeout(r, ms)), worker = new PersistentJsonWorker("thu", process.execPath, ["-e", script], tmpdir(), { closeMs: 3000, onLost: () => lost++ });
  await assert.rejects(worker.request({ exit: 0 }), /exited/); await pause(50); assert.equal(lost, 0, "tự tắt lúc rảnh");
  await assert.rejects(worker.request({ exit: 7 }), /exited/); await pause(50); assert.equal(lost, 1, "chết ngang");
  await worker.request({}); worker.stop(); await pause(400); assert.equal(lost, 1, "được bảo tắt");

  const marks = mkdtempSync(join(tmpdir(), "nhd-dau-")), sent = [], audit = []; let broken = false;
  const service = new DesktopAppService(OPEN, { audit: (...row) => audit.push(row) }, { marks, worker: { status: () => ({ pid: 42 }), stop() {}, request: async (payload) => { if (broken) throw new Error("không chạy được"); sent.push(payload.op); return {}; } } });
  try {
    writeFileSync(join(marks, "ghi chú 77.txt"), ""); assert.equal(await service.heal(), false);
    writeFileSync(join(marks, "nhd-cua-so-42.txt"), ""); assert.equal(await service.heal(), false, "bộ đang chạy tự trả lấy"); assert.deepEqual(sent, []);
    writeFileSync(join(marks, "nhd-cua-so-77.txt"), ""); assert.equal(await service.heal(), true); assert.deepEqual(sent, ["heal"]);
    broken = true; assert.equal(await service.heal(), false); assert.equal(audit.at(-1)[1], "failed");
  } finally { rmSync(marks, { recursive: true, force: true }); }
});

test("help and the hint lead to openApp and useApp", () => {
  assert.match(describeTools([], ["w.fill"])[0], /^w\.fill/);
  assert.match(describeTools([], ["useApp"])[0], /already open/);
  // Helium hỏi help('window'), help('app') rồi mất thêm lượt vì bị trả lời là không có.
  for (const name of ["window", "app", "w"]) assert.equal(describeTools([], [name])[0], HELPER_DOCS.openApp, name);
  for (const name of ["tab", "t"]) assert.equal(describeTools([], [name])[0], HELPER_DOCS.withTab, name);
  for (const name of Object.keys(APP_DOCS)) assert.ok(HELPER_DOCS.openApp.includes(APP_DOCS[name]), name);
  assert.ok(HELPER_DOCS.openApp.length < 2_400, `help('openApp') dài ${HELPER_DOCS.openApp.length}`);
  const run = { ok: true, value: 1, logs: [], calls: [{ name: "desktop_windows" }], callCount: 2 };
  assert.match(hintFor("chat-app", { code: "const r = await tools.desktop_inspect({window_id:'1'})" }, run), /useApp\('window title'\)/);
  assert.equal(hintFor("chat-app", { code: "const r = await tools.desktop_inspect({window_id:'1'})" }, run), null);
  // Nhìn cửa sổ xong là lúc AI sắp viết phần chính: dặn cách gộp ngay lúc đó, không đưa lời dặn của trang web.
  const seen = { ...run, value: "Đơn hàng | DonHang\nFields:\nKhách: [text]", calls: [{ name: "desktop_act" }] }, look = { code: "const w = await openApp('x.exe');\nreturn await w.form();" };
  assert.match(hintFor("chat-win", look, seen), /w\.click\('Delete',\{confirm:'words/);
  assert.equal(hintFor("chat-win", look, seen), null);
  assert.match(hintFor("chat-cho", { code: "const w = await useApp('x');\nawait w.click('Lưu');\nawait wait(500);\nreturn await w.form();" }, seen), /no wait\(\)/);
  assert.equal(hintFor("chat-gon", { code: "const w = await useApp('x');\nreturn await w.click('Lưu');" }, seen), null);
});

test("after an error the AI reads which window it already opened", () => {
  const { text } = renderRun({ ok: false, error: "Error: hỏng", logs: [], callCount: 2, calls: [{ name: "desktop_act", status: "ok", ok: true, ms: 1, note: 'openApp "Sổ thử" (still open, go on with useApp)' }, { name: "desktop_look", status: "ok", ok: true, ms: 1 }] }, {});
  assert.match(text, /\[already done before this error\] openApp "Sổ thử" \(still open, go on with useApp\), desktop_look/);
});

test("the real worker starts on Windows PowerShell and lists windows", { skip: process.platform !== "win32" }, async () => {
  const worker = new PersistentJsonWorker("desktop-apps", "powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", resolve("workers", "desktop-worker.ps1")], process.cwd(), { closeMs: 800 });
  try {
    const { windows } = await worker.request({ op: "windows" });
    assert.ok(Array.isArray(windows));
    assert.match((await worker.request({ op: "which", file: "notepad.exe" })).file, /notepad/i);
    await assert.rejects(worker.request({ op: "look", w: 1 }), /GONE/);
  } finally { worker.stop(); }
});
