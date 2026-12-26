// 0.42.5: trang web thả menu xuống, mở một phần ra từ từ. Chromium trượt xong mới kể chỗ đứng mới, nên ngay sau cú bấm thì cây giao diện vẫn là trang cũ.
// Phải giữ: AI được kể đủ thứ vừa hiện ra, và form() ngay sau cú bấm không nói nhầm là "đang ẩn". Cửa sổ thường của Windows thì không được chậm đi.
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { throughGates } from "./helpers/desktop-gates.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x)), sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/**
 * parts: những thứ trên cửa sổ, [loại, tên, hiện ra sau bao nhiêu ms kể từ cú bấm (null: có sẵn), biến mất sau bao nhiêu ms]. Chưa tới lúc thì trang nói là đang ẩn, hoặc chưa có (born).
 * Bộ điều khiển giả trả lời cú bấm sau 30 ms (thật: chừng 250 ms), và chờ như thật: rest là chờ tới khi có gì đổi nhưng không quá ngần ấy.
 */
const moving = (parts, { web = true } = {}) => {
  const state = { from: 0, looks: [], pressed: [] }, spent = () => state.from ? Date.now() - state.from : 0; let id = 0;
  const look = () => {
    const now = spent(), nodes = [{ i: 0, t: "window", w: 1, r: [0, 0, 900, 600], n: "Kho" }, ...(web ? [{ i: 1, p: 0, t: "document", w: 1, r: [0, 40, 900, 560], web: true }] : [])], up = nodes.length - 1;
    parts.forEach(([t, n, come, more = {}], k) => {
      const shown = come === null || state.from && now >= come; if (!shown && more.born) return;
      nodes.push({ i: nodes.length, p: up, t, w: 1, r: [20, 60 + 40 * k, 200, 30], ...(web ? { web: true } : {}), n: more.then && state.from && now >= more.then[0] ? more.then[1] : n, ...(t === "button" ? { b: true } : {}), ...(shown ? {} : { off: true }) });
    });
    return { id: ++id, w: 1, title: "Kho", app: "Kho", tops: [{ w: 1, title: "Kho", cls: "Kho", enabled: true, main: true }], nodes, total: nodes.length, cut: false, modal: false, ms: 1 };
  };
  const times = parts.flatMap(([, , come, more = {}]) => [come, more.then && more.then[0]]).filter((x) => x > 0);
  const callTool = async (tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 1, app: "Kho", title: "Kho", pid: 5 }] }; if (args.op === "words") return { words: [] };
    if (tool === "desktop_look") { state.looks.push(args.rest || 0); const next = state.from ? times.filter((x) => x > spent()).sort((a, b) => a - b)[0] : undefined; if (args.rest) await sleep(Math.min(args.rest, next === undefined ? args.rest : next - spent() + 1)); return look(); }
    if (args.op === "click") { state.pressed.push(args.i); state.from = Date.now(); await sleep(30); return { how: "mouse", ...(args.after ? { look: look() } : {}) }; } throw new Error("không ngờ tới lệnh " + args.op);
  };
  const context = vm.createContext({ console: { log() {} }, setTimeout }); return { state, ...vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context)) };
};

test("a menu that slides in is reported once it has arrived", async () => {
  const w = await moving([["button", "Việc khác", null], ["text", "In tờ khai", 560], ["text", "Xuất Excel", 560]]).useApp("Kho");
  assert.deepEqual(plain(await w.click("Việc khác")).changes, ["In tờ khai", "Xuất Excel"]);
});

test("a section that opens step by step is reported whole", async () => {
  // 200 ms thì dòng chữ ló ra, 360 ms mới tới nút.
  const w = await moving([["button", "Mở phần phụ", null], ["text", "Người lập biểu ký tên", 200], ["button", "Ký thử", 360], ["button", "Xóa hết", 1e9]]).useApp("Kho");
  assert.deepEqual(plain(await w.click("Mở phần phụ")).changes, ["Người lập biểu ký tên", "Ký thử"]); const form = await w.form(); assert.match(form, /Ký thử(?! \(hidden\))/); assert.match(form, /Xóa hết \(hidden\)/);
});

test("form() right after a click never calls hidden what the click has just opened", async () => {
  // Nhãn của nút đổi ngay, nên lệnh bấm trả lời luôn. Phần nó mở ra thì nửa giây sau mới hiện.
  const app = moving([["button", "Mở", null, { then: [5, "Thu gọn"] }], ["button", "Gửi duyệt", 540]]), w = await app.useApp("Kho");
  assert.deepEqual(plain(await w.click("Mở")).changes, ["Thu gọn"]); const form = await w.form(); assert.match(form, /Gửi duyệt/); assert.doesNotMatch(form, /hidden/);
});

test("an ordinary window is not made to wait", async () => {
  const app = moving([["button", "Lưu", null], ["text", "Đã lưu", 10, { born: true }]], { web: false }), w = await app.useApp("Kho"); await w.form(); app.state.looks.length = 0; const from = Date.now();
  assert.deepEqual(plain(await w.click("Lưu")).changes, ["Đã lưu"]); await w.form(); assert.deepEqual([app.state.looks, Date.now() - from < 300], [[], true]);
});
