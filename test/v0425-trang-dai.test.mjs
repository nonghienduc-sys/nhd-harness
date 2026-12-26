// 0.42.5: trang web nằm trong một cửa sổ Windows mà dài hơn cửa sổ. Bộ điều khiển đọc được cả phần phải cuộn mới thấy (far), và nói phần nào trang đang giấu (off mà không far).
// Phải giữ: AI thấy đủ ô, nút, bảng ngay lần đầu; bấm được vào chỗ chưa cuộn tới; không bấm vào thứ đang bị giấu.
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { DesktopAppService } from "../dist/desktop-apps.js";
import { TOP, webList } from "./helpers/web-list.mjs";
import { throughGates } from "./helpers/desktop-gates.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x)), hidden = { off: true, far: undefined };
const field = (n, y, more) => ({ t: "edit", n, y, more: { f: true, l: n, v: "", can: "v", ...more } }), button = (n, y, more) => ({ t: "button", n, y, more: { b: true, ...more } });
/** Tờ khai dài: danh sách nằm sâu 700 điểm ảnh, dưới nó còn ô, nút, chữ; hai thứ nằm trong phần đang gập. */
const page = (more = {}) => webList({
  n: 300, deep: 700, ...more,
  extra: [{ t: "text", n: "Phiếu nhập kho", y: 10 }, field("Người giao", 60), field("Ghi chú", 1030), button("Lưu phiếu", 1100), { t: "text", n: "Tổng cộng 12 dòng", y: 1200 }, button("Xóa hết", 900, hidden), field("Mã nội bộ", 940, hidden), { t: "text", n: "Chỉ dành cho kế toán", y: 980, more: hidden }],
});

test("the first form() of a long page names what is below the fold and what the page hides", async () => {
  const w = await page().useApp("Kho"), form = await w.form();
  for (const part of ['Người giao [text] = ""', 'Ghi chú [text] = ""', "Lưu phiếu", "MH0001 | Vít 0 | 0", "Tổng cộng 12 dòng"]) assert.ok(form.includes(part), part + "\n" + form);
  assert.match(form, /about 300 rows in all/); assert.match(form, /Xóa hết \(hidden\)/); assert.match(form, /Mã nội bộ \[text, hidden\]/); assert.doesNotMatch(form, /Lưu phiếu \(hidden\)/); assert.doesNotMatch(form, /Chỉ dành cho kế toán/);
});

test("read, waitText and table work on the part that has to be scrolled to", async () => {
  const app = page(), w = await app.useApp("Kho"), text = await w.read();
  assert.ok(text.includes("Tổng cộng 12 dòng") && !text.includes("Chỉ dành cho kế toán"), text);
  assert.ok((await w.waitText("Tổng cộng 12 dòng", 300)).includes("Tổng cộng 12 dòng")); await assert.rejects(w.waitText("Chỉ dành cho kế toán", 120));
  const got = plain(await w.table({ rows: 1000 })); assert.deepEqual([got.incomplete, got.rows.length], [undefined, 300]); assert.deepEqual(got.rows, plain(app.truth));
});

test("a click scrolls to a button or a row below the fold and hits it", async () => {
  const app = page(), w = await app.useApp("Kho"); await w.click("Lưu phiếu"); await w.click("MH0003"); await w.click("MH0200");
  assert.deepEqual(app.state.pressed.map((p) => p.n), ["Lưu phiếu", "MH0003", "MH0200"]); for (const p of app.state.pressed) assert.ok(p.top >= 40 && p.low <= TOP + 280, JSON.stringify(p));
});

test("the first and last rows of a list whose frame sticks out of the window are found without reading the whole list", async () => {
  // Trang kéo xuống thì đầu khung nằm trên mép cửa sổ, kéo lên thì đáy khung nằm dưới: cuộn riêng khung ấy không bao giờ đưa được mấy dòng này vào cửa sổ. Khung còn hiện hơn ba dòng nên không được đưa vào trước.
  for (const [scrolled, far, row] of [[950, "MH0200", "MH0001"], [600, "MH0100", "MH0300"]]) {
    const app = page(), w = await app.useApp("Kho"); await w.click(far); app.state.page = scrolled; const before = app.scrolls(); await w.click(row);
    assert.deepEqual(app.state.pressed.map((p) => p.n), [far, row]); assert.ok(app.scrolls() - before < 12, row + ": cuộn " + (app.scrolls() - before) + " lần"); const hit = app.state.pressed[1]; assert.ok(hit.top >= 40 && hit.low <= TOP + 280, JSON.stringify(hit));
  }
});

/** Cửa sổ vừa có trang web vừa có danh sách của Windows: chỉ dựng những dòng đang thấy, còn lại phải nhờ ứng dụng tìm. */
const mixed = ({ native, all }) => {
  const asked = [], nodes = [
    { i: 0, t: "window", w: 1, r: [0, 0, 900, 600], n: "Kho" }, { i: 1, p: 0, t: "document", w: 1, r: [0, 40, 600, 560], web: true }, { i: 2, p: 1, t: "button", w: 1, r: [20, 60, 90, 30], web: true, n: "In phiếu", b: true },
    ...(native ? [{ i: 3, p: 0, t: "list", w: 1, r: [610, 40, 280, 560], can: "c", ...(all ? { all } : {}) }, { i: 4, p: 3, t: "item", w: 1, r: [610, 40, 280, 30], n: "Khách 1", b: true }] : []),
  ], look = (more = []) => ({ id: 1, w: 1, title: "Kho", app: "Kho", tops: [{ w: 1, title: "Kho", cls: "Kho", enabled: true, main: true }], nodes: [...nodes, ...more], total: nodes.length, cut: false, modal: false, ms: 1 });
  const callTool = async (tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 1, app: "Kho", title: "Kho", pid: 5 }] }; if (args.op === "words") return { words: [] };
    if (args.find) { asked.push(args.find); return look(native ? [{ i: 9, p: 3, t: "item", w: 1, r: [610, 900, 280, 30], n: "Khách 80", b: true }] : []); } return look();
  };
  const context = vm.createContext({ console: { log() {} }, setTimeout }); return { asked, ...vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context)) };
};
const seek = async (kind) => { const app = mixed(kind), w = await app.useApp("Kho"), { controls } = await w.inspect({ query: "Khách 80" }); return { asked: app.asked, names: plain(controls).map((c) => c.name) }; };

test("only a Windows list that has not drawn every row is worth asking the application to search", async () => {
  // Trang web đã nằm trọn trong cây: nhờ tìm thêm chỉ tốn thời gian.
  assert.deepEqual((await seek({})).asked, []); assert.deepEqual((await seek({ native: true, all: 1 })).asked, []);
  const { asked, names } = await seek({ native: true }); assert.deepEqual(asked, ["Khách 80"]); assert.ok(names.includes("Khách 80"), names.join());
});

test("a button that pays or a password field below the fold still guards ENTER and free typing", async () => {
  const send = async (nodes, input) => {
    const sent = [], worker = { status: () => ({ online: true }), stop() {}, request: async ({ op }) => {
      sent.push(op); if (op === "windows") return { windows: [{ w: 1, app: "Kho", title: "Kho", pid: 5 }] }; if (op !== "look") return { how: "ok" };
      return { id: 1, w: 1, title: "Kho", app: "Kho", tops: [{ w: 1, title: "Kho", cls: "Kho", main: true }], nodes: nodes.map((n, k) => ({ i: k + 1, w: 1, r: [20, 700, 90, 30], web: true, ...n })) };
    } };
    await new DesktopAppService({ accessMode: { mode: "open", credentialGuard: true }, desktopEnabled: true, screenEnabled: true, emergencyStop: false }, { audit() {} }, { worker }).act({ w: 1, ...input }); return sent.at(-1);
  };
  const pay = { t: "button", n: "Thanh toán", b: true, off: true }, secret = { t: "edit", f: true, n: "Mã", pwd: true, off: true }, enter = { op: "keys", value: "ENTER" }, typing = { op: "type", value: "abc" };
  await assert.rejects(send([{ ...pay, far: true }], enter), /PAYMENT|thanh toán/i); await assert.rejects(send([{ ...secret, far: true }], typing), /CREDENTIAL_BLOCKED/);
  assert.equal(await send([pay], enter), "keys"); assert.equal(await send([secret], typing), "type"); // trang đang giấu thì phím không tới được
});
