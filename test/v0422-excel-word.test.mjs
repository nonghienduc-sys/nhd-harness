// 0.42.2: Excel và Word. Bảng tính, văn bản đang mở được đọc và ghi thẳng, vì ghi qua ô trên cửa sổ thì Excel báo xong mà bảng tính không đổi.
// Phần nối chạy trên Excel, Word giả; cổng an toàn chạy trên bộ điều khiển giả. Excel, Word thật thử trên Windows bằng tệp thử riêng.
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { DesktopAppService } from "../dist/desktop-apps.js";
import { runWithTabOwner } from "../dist/tab-ownership.js";

const OPEN = { accessMode: { mode: "open", credentialGuard: true }, desktopEnabled: true, screenEnabled: true, emergencyStop: false };
const plain = (x) => JSON.parse(JSON.stringify(x));

/** Một ứng dụng Office giả: chỉ kể những ô đang hiện, còn cả trang tính hay văn bản thì hỏi bằng op riêng. */
function office({ app = "EXCEL", title = "so_kho.xlsx - Excel", readonly = false, slow = 0, bad, reply = {} } = {}) {
  const state = { w: 1, readonly, title, slow }, calls = [], logs = []; let id = 100;
  const view = () => {
    const nodes = [{ i: 0, t: "window", n: state.title, w: state.w, r: [0, 0, 900, 700] }], add = (t, more) => nodes.push({ i: nodes.length, t, p: 0, w: state.w, r: [10, 10 + nodes.length * 24, 80, 20], ...more });
    if (state.readonly) add("button", { n: "Enable Editing", b: true, can: "i" });
    add("button", { n: "Save", b: true, can: "i" });
    if (app === "WINWORD") add("document", { n: "Page 1 content", can: "x", b: true, r: [10, 200, 800, 400] });
    else {
      add("grid", { n: "Grid", r: [0, 300, 900, 300] }); const grid = nodes.length - 1; add("headeritem", { n: "Select All", b: true, p: grid });
      for (const n of ["A", "B"]) add("row", { n, b: true, p: grid });
      [["A1", "Mặt hàng"], ["B1", "Số lượng"], ["A2", "Tủ bếp"], ["B2", "2"], ["A3", ""], ["B3", ""]].forEach(([at, v]) => add("row", { n: at, id: at, ...(v ? { v } : {}), can: "isv", b: true, p: grid, r: [at[0] === "A" ? 40 : 140, 300 + at[1] * 20, 100, 20] }));
    }
    return { id: ++id, w: state.w, title: state.title, app, tops: [{ w: state.w, title: state.title, cls: "XLMAIN", enabled: true, main: true }], nodes, total: nodes.length, blank: app === "WINWORD" ? [[10, 200, 800, 400]] : [], cut: false, modal: false, ms: 1 };
  };
  const callTool = async (tool, args) => {
    calls.push(args);
    if (args.op === "windows") return { windows: [{ w: state.w, app, title: state.title, pid: 5 }] };
    if (args.op === "next") return state.w === 2 && args.w === 1 ? { window: { w: 2, title: state.title, app, pid: 5 } } : {};
    if (args.w !== state.w) throw new Error("GONE: cửa sổ này đã đóng.");
    if (args.op === "look") { if (state.leaving && !state.slow--) { state.readonly = false; state.w = 2; state.title = "so_kho.xlsx - Excel"; throw new Error("GONE: cửa sổ này đã đóng."); } return view(); }
    if (args.op === "text") return { text: "Báo giá\rKính gửi khách hàng\r\u0007" };
    if (args.op === "sheet") { if (state.readonly) throw new Error("OFFICE: bảng tính này đang mở ở chế độ chỉ xem."); return reply.sheet ?? { book: "so_kho.xlsx", sheet: args.find ?? "Kho", sheets: ["Kho", "Giá"], used: "A1:C4", at: [1, 1], rows: 4, columns: 3, selected: "B2", cells: [["Mặt hàng", "Số lượng", "Tiền"], ["Tủ bếp", 2, 30000000], [null, null, null], ["Cộng", null, 30000000]], formulas: { "C2": "=B2*15000000", "C4": "=SUM(C2:C3)" } }; }
    if (args.op === "cells") return { now: Object.fromEntries(Object.entries(args.cells).map(([k, v]) => [k, String(v)])), was: Object.fromEntries(Object.keys(args.cells).map((k) => [k, "cũ"])), ...(bad ? { bad } : {}) };
    if (args.op === "select") return { selected: args.value.toUpperCase() };
    if (args.op === "edit") return { edited: args.edits.length };
    if (args.op === "click" && state.slow) { state.leaving = true; return { how: "invoke", look: view() }; }
    if (args.op === "click") { if (state.readonly) { state.readonly = false; state.w = 2; state.title = "so_kho.xlsx - Excel"; return { how: "invoke", gone: true }; } return { how: "invoke", look: view() }; }
    throw new Error("không có op " + args.op);
  };
  const context = vm.createContext({ console: { log: (x) => logs.push(x) } }), api = vm.runInContext(APP_BOOTSTRAP, context)(callTool, vm.runInContext(FORM_BOOTSTRAP, context));
  return { ...api, state, calls, logs };
}

test("a workbook: form() shows the open sheet with cell addresses, table() returns the whole of any sheet", async () => {
  const x = office(), w = await x.useApp("so_kho"), text = await w.form();
  assert.match(text, /Sheet Kho, cells A1:C4, B2 selected, all sheets: Kho \| Giá/);
  assert.match(text, /# \| A \| B \| C\n {2}1 \| Mặt hàng \| Số lượng \| Tiền\n {2}2 \| Tủ bếp \| 2 \| 30000000\n {2}4 \| Cộng \| {2}\| 30000000/);
  assert.match(text, /Formulas: C2 =B2\*15000000 \| C4 =SUM\(C2:C3\)/);
  assert.doesNotMatch(text, /Table Grid/, "ô trên cửa sổ không kể lại lần nữa");
  const t = plain(await w.table("Giá"));
  assert.deepEqual([t.sheet, t.columns, t.total], ["Giá", ["#", "A", "B", "C"], 4]);
  assert.deepEqual(t.rows, [{ "#": 1, A: "Mặt hàng", B: "Số lượng", C: "Tiền" }, { "#": 2, A: "Tủ bếp", B: 2, C: 30000000 }, { "#": 4, A: "Cộng", C: 30000000 }]);
  assert.match(await w.read(), /4 \| Cộng/);
});

test("cells are written by address in one go, with what they held before; other labels stay ordinary fields", async () => {
  const x = office(), w = await x.useApp("so_kho"), r = plain(await w.fill({ B2: 3, " D5 ": "=SUM(D2:D4)", A7: [["Ghế", 4], ["Sofa", 1]], "'Giá mới'!C3": "x" }));
  const sent = x.calls.filter((c) => c.op === "cells");
  assert.equal(sent.length, 1); assert.deepEqual(plain(sent[0].cells), { B2: 3, D5: "=SUM(D2:D4)", A7: [["Ghế", 4], ["Sofa", 1]], "'Giá mới'!C3": "x" });
  assert.equal(r.B2, "3"); assert.equal(r.was.B2, "cũ"); assert.equal(sent[0].replace, undefined);
  await w.fill({ "A1:B2": [["a", "b"]] }, { replace: true });
  assert.equal(x.calls.filter((c) => c.op === "cells")[1].replace, true);
  await assert.rejects(w.fill({ "Khách hàng": "An" }), /không thấy "Khách hàng"/);
});

test("a cell that does not hold what was written is an error that names the cell and its old content", async () => {
  const x = office({ bad: { G1: "#NAME?" } }), w = await x.useApp("so_kho");
  await assert.rejects(w.fill({ G1: "=KHONGCO(1)" }), /G1 #NAME\?.*Nội dung cũ: \{"G1":"cũ"\}/);
});

test("w.click('A1:D1') selects cells, a button of that name still wins", async () => {
  const x = office(), w = await x.useApp("so_kho");
  assert.deepEqual(plain(await w.click("a1:d1")), { selected: "A1:D1" });
  assert.equal((await w.click("Save")).clicked, "Save");
  assert.equal(x.calls.filter((c) => c.op === "select").length, 1);
});

test("a read-only view still shows its cells; when a new window replaces it, w goes on with that one", async () => {
  const x = office({ readonly: true, title: "so_kho.xlsx  -  Protected View - Excel" }), w = await x.useApp("so_kho"), text = await w.form();
  assert.match(text, /Table Grid: # \| A \| B\n {2}1 \| Mặt hàng \| Số lượng\n {2}2 \| Tủ bếp \| 2/);
  const r = plain(await w.click("Enable Editing"));
  assert.equal(r.window, "so_kho.xlsx - Excel"); assert.equal(r.closed, undefined);
  assert.equal(w.id, 2); assert.match(x.logs.join("\n"), /w nay là "so_kho\.xlsx - Excel"/);
  assert.equal((await w.fill({ B2: 9 })).B2, "9");
});

test("Word replaces the read-only window seconds after the click: the click waits for it", async () => {
  const x = office({ readonly: true, slow: 5, title: "so_kho.xlsx  -  Protected View - Excel" }), w = await x.useApp("so_kho"), r = plain(await w.click("Enable Editing"));
  assert.equal(r.window, "so_kho.xlsx - Excel"); assert.equal(w.id, 2); assert.equal(r.closed, undefined);
  assert.equal(x.calls.filter((c) => c.op === "click").length, 1);
  assert.equal(plain(await w.fill({ B2: 3 })).B2, "3");
});

test("a window that closes for good is still reported as closed", async () => {
  const x = office(), w = await x.useApp("so_kho"); await w.form(); x.state.w = 9;
  await assert.rejects(w.form(), /^Error: GONE/); assert.equal(x.calls.at(-1).op, "next");
  await assert.rejects(w.fill({ B2: 1 }), /GONE/); assert.equal(x.calls.filter((c) => c.op === "cells").length, 1, "không ghi lại lần nữa");
});

test("a Word document: its text without the toolbar, exact replacements, never read as a picture", async () => {
  const x = office({ app: "WINWORD", title: "bao_gia.docx - Word" }), w = await x.useApp("bao_gia"), text = await w.form();
  assert.match(text, /Document\. Change it with w\.edit\(\[\{old,new\}\]\):\nBáo giá\nKính gửi khách hàng/);
  assert.equal(await w.read(), "Báo giá\nKính gửi khách hàng\n\n"); assert.equal(x.calls.some((c) => c.op === "words"), false);
  assert.deepEqual(plain(await w.edit([{ old: "khách hàng", new: "anh Nam" }, { old: "Báo giá", new: "", all: true }])), { edited: 2 });
  assert.deepEqual(plain(x.calls.at(-1).edits), [{ old: "khách hàng", new: "anh Nam" }, { old: "Báo giá", new: "", all: true }]);
  await assert.rejects(w.edit([{ old: "", new: "x" }]), /w\.edit cần/);
  const excel = await office().useApp("so_kho"); await assert.rejects(excel.edit([{ old: "a", new: "b" }]), /chỉ dùng cho văn bản đang mở trong Word.*w\.fill/);
});

// ---- Cổng an toàn ----
function guarded({ app = "EXCEL", title = "so_kho.xlsx - Excel", ask } = {}) {
  const sent = [], audit = [], request = async (payload) => {
    sent.push(payload); const own = await ask?.(payload); if (own !== undefined) return own;
    if (payload.op === "windows") return { windows: [{ w: 1, app, title, pid: 42 }] };
    if (payload.op === "which") return { file: payload.file, args: "", dir: "" };
    if (payload.op === "open") return { w: 1, app, title, pid: 42, existing: false };
    return { ok: true };
  };
  const service = new DesktopAppService(OPEN, { audit: (...row) => audit.push(row) }, { worker: { status: () => ({}), stop() {}, request } });
  return { service, sent, audit, ops: () => sent.map((x) => x.op).filter((op) => op !== "windows") };
}

test("formulas that start another program are refused before anything is written, a | inside text is fine", async () => {
  const { service, ops } = guarded();
  for (const cells of [{ A1: "=cmd|'/c calc'!A1" }, { A1: 1, B1: [["x"], ["+cmd|' /c x'!A0"]] }, { A1: "@SUM(1)|x" }]) await assert.rejects(service.act({ op: "cells", w: 1, cells }), /DDE.*Chưa ghi gì/);
  assert.deepEqual(ops(), []);
  await service.act({ op: "cells", w: 1, cells: { A1: '=IF(A2="a|b",1,2)', A2: "Tủ | Kệ", A3: -5 } });
  assert.deepEqual(ops(), ["cells"]);
});

test("writing into a sheet or document obeys the same limits as any other window", async () => {
  const mail = guarded({ app: "OUTLOOK", title: "Thư mới" });
  await assert.rejects(mail.service.act({ op: "edit", w: 1, edits: [{ old: "a", new: "b" }] }), /chỉ được đọc/);
  const { service, audit } = guarded();
  await service.act({ op: "cells", w: 1, cells: { A1: "riêng tư 123" } });
  assert.equal(JSON.stringify(audit).includes("riêng tư"), false, "sổ ghi việc không giữ nội dung ô");
  const off = new DesktopAppService({ ...OPEN, emergencyStop: true }, { audit() {} }, { worker: { status: () => ({}), stop() {}, request: async () => ({}) } });
  await assert.rejects(off.act({ op: "cells", w: 1, cells: { A1: 1 } }), /disabled by the owner/);
});

test("the window that replaces one the AI opened is the AI's too, one that replaces the user's is not", async () => {
  const next = (payload) => payload.op === "next" ? { window: { w: 2, app: "EXCEL", title: "so_kho.xlsx - Excel", pid: 42 } } : payload.op === "windows" ? { windows: [{ w: 2, app: "EXCEL", title: "so_kho.xlsx - Excel", pid: 42 }] } : undefined;
  const mine = guarded({ ask: next }); await mine.service.act({ op: "open", file: "D:\\so_kho.xlsx" });
  assert.equal((await mine.service.look({ op: "next", w: 1 })).window.w, 2);
  await mine.service.act({ op: "close", w: 2 });
  // Excel mải thay cửa sổ nên cửa sổ cũ đã mất khỏi danh sách trước khi script hỏi cửa sổ thay nó.
  const late = guarded({ ask: next }); await late.service.act({ op: "open", file: "D:\\so_kho.xlsx" }); await late.service.look({ op: "windows" });
  await late.service.look({ op: "next", w: 1 }); await late.service.act({ op: "close", w: 2 });
  // Hay chính lệnh vừa làm trả lời rằng cửa sổ đã đóng.
  const press = guarded({ ask: (p) => p.op === "select" ? { gone: true } : p.op === "windows" && !press.ops().includes("select") ? undefined : next(p) }); await press.service.act({ op: "open", file: "D:\\so_kho.xlsx" });
  await press.service.act({ op: "select", w: 1, value: "A1" }); await press.service.look({ op: "next", w: 1 }); await press.service.act({ op: "close", w: 2 });
  const user = guarded({ ask: next }); await user.service.look({ op: "next", w: 1 });
  await assert.rejects(user.service.act({ op: "close", w: 2 }), /USER_WINDOW/);
  const pay = guarded({ ask: (p) => p.op === "next" ? { window: { w: 2, app: "chrome", title: "x", pid: 42 } } : undefined });
  await assert.rejects(pay.service.look({ op: "next", w: 1 }), /APP_BLOCKED/);
});

test("a document that is still open is reused: ours when this job opened it, the user's when it was there before", async () => {
  const open = (before) => { let opened = before; return guarded({ ask: (p) => { if (p.op !== "open") return undefined; const existing = opened; opened = true; return { w: 1, app: "EXCEL", title: "so_kho.xlsx - Excel", pid: 42, existing }; } }).service; };
  const as = (service, owner) => runWithTabOwner(owner, () => service.act({ op: "open", file: "D:\\so_kho.xlsx" })), brief = ({ existing, again, already }) => ({ existing, again, already });
  const ours = open(false);
  assert.deepEqual(brief(await as(ours, "viec:A")), { existing: false, again: undefined, already: undefined });
  assert.equal((await as(ours, "viec:A")).seen, true);
  await runWithTabOwner("viec:A", () => ours.act({ op: "cells", w: 1, cells: { A1: 1 } }));
  assert.deepEqual(brief(await as(ours, "viec:A")), { existing: false, again: true, already: undefined });
  await assert.rejects(as(ours, "viec:B"), /BUSY: việc khác/);
  const users = open(true);
  assert.deepEqual(brief(await as(users, "viec:A")), { existing: true, again: undefined, already: undefined });
  await assert.rejects(runWithTabOwner("viec:A", () => users.act({ op: "close", w: 1 })), /USER_WINDOW/);
});
