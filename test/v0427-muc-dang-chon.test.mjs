// 0.42.7: trang tự viết chỉ tô màu, hay gắn thêm một tên lớp, cho mục đang chọn. Cây giao diện không kể điều đó: Antigravity bấm đúng một xã mà thấy "không có gì đổi",
// rồi mất 13 lượt chụp ảnh và bấm lại (đo 26/12/2026). Bộ điều khiển so dáng vẻ của chính thứ vừa bấm, rồi so hình của cả trang; ở đây thử phần kể lại cho AI.
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { throughGates } from "./helpers/desktop-gates.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x)), communes = ["Xã An Bình", "Xã Bình Minh", "Xã Đông Hải"];
/** Tờ khai có ba xã để bấm chọn, một nút đếm và một ô nhiều dòng. Bấm xã thì trang chỉ đổi tên lớp và màu nền của xã ấy; says: bộ điều khiển trả lời thế nào khi được hỏi cú bấm làm gì đổi. shows: câu trang viết ra, mỗi lượt nhìn sau cú bấm một câu. */
const desk = async ({ broken = false, says, shows } = {}) => {
  const state = { chosen: "", counted: 0, was: null, ops: [], id: 0, note: "", focus: -1 }, item = (i, n) => ({ i, p: 2, t: "text", w: 1, r: [20, 100 + 30 * i, 120, 20], n, can: "x", web: true });
  const look = () => ({ id: ++state.id, w: 1, title: "Tờ khai", app: "ToKhai", tops: [{ w: 1, title: "Tờ khai", cls: "WindowsForms10", enabled: true, main: true }], total: 8, cut: false, modal: false, ms: 1, nodes: [
    { i: 0, t: "window", w: 1, r: [0, 0, 800, 600], n: "Tờ khai" }, { i: 1, p: 0, t: "document", w: 1, r: [0, 40, 800, 560], n: "Tờ khai", id: "RootWebArea", web: true },
    { i: 2, p: 1, t: "group", w: 1, r: [10, 180, 300, 100], can: "i", b: true, web: true }, ...communes.map((n, k) => item(3 + k, n)),
    { i: 6, p: 1, t: "button", w: 1, r: [20, 400, 100, 30], n: "Đếm", can: "i", b: true, web: true }, { i: 7, p: 1, t: "text", w: 1, r: [20, 440, 100, 20], n: "Đã đếm " + state.counted, can: "x", web: true }, ...(state.said ? [{ i: 9, p: 1, t: "text", w: 1, r: [20, 570, 200, 20], n: state.said, can: "x", web: true }] : []),
    { i: 8, p: 1, t: "edit", w: 1, r: [20, 480, 300, 80], n: "Mục đích", can: "v", f: true, v: state.note, web: true }].map((n) => n.i === state.focus ? { ...n, foc: true } : n) });
  const callTool = async (tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 1, app: "ToKhai", title: "Tờ khai", pid: 5 }] }; state.ops.push(args.op + (args.closer ? " closer" : ""));
    if (args.op === "words") return { words: [] };
    if (args.op === "text") { if (broken) throw new Error("UIA: hỏng"); return { lit: state.chosen ? [3 + communes.indexOf(state.chosen)] : [] }; }
    // Như bộ điều khiển thật: chỉ lượt nhìn lại sau cú bấm (closer) mới so dáng vẻ.
    if (tool === "desktop_look") { if (shows && state.was) state.said = shows.length > 1 ? shows.shift() : shows[0]; return { ...look(), ...(args.closer && state.was ? { look: state.was } : {}) }; }
    if (args.op === "set") { state.note = args.value; return { done: true, now: args.value, same: true, ...(args.after ? { look: look() } : {}) }; }
    if (args.op === "click") {
      state.was = null; state.focus = args.i; if (says) state.was = says.shift(); else if (args.i === 6) state.counted++;
      else { const n = communes[args.i - 3]; if (n !== state.chosen) { state.chosen = n; state.was = { ground: ["#ffffff", "#1f7a55"], cls: ["", "chon"] }; } }
    }
    return { done: false, ...(args.after ? { look: look() } : {}) };
  };
  const context = vm.createContext({ console: { log() {} } }), { useApp } = vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context), async () => {});
  return { state, w: await useApp("Tờ khai") };
};

test("a click that only recolours the chosen item says so, instead of reporting that nothing changed", async () => {
  const { w } = await desk(), first = plain(await w.click("Xã Đông Hải"));
  assert.deepEqual(first, { clicked: "Xã Đông Hải", changes: ['"Xã Đông Hải" looks different now: background #ffffff → #1f7a55, class "" → "chon"'] });
  // Bấm lại mục đã chọn: không có gì đổi, nhưng AI phải biết là nó đang được chọn.
  assert.deepEqual(plain(await w.click("Xã Đông Hải")), { clicked: "Xã Đông Hải", changes: [], highlighted: true });
});

test("whatever the page draws differently is told by name", async () => {
  const says = [{ beside: 1 }, { beside: -1 }, { drawn: [], self: true }, { drawn: [], self: true, focus: true }, { drawn: ["Xã An Bình"], self: true }, { drawn: ["Trạng thái"], spot: [640, 380] }, { most: true }], { w } = await desk({ says });
  const told = async (what) => plain((await w.click(what)).changes);
  assert.deepEqual(await told("Xã An Bình"), ['"Xã An Bình" looks different now: something new is drawn beside it']);
  assert.deepEqual(await told("Xã An Bình"), ['"Xã An Bình" looks different now: something drawn beside it is gone']);
  assert.deepEqual(await told("Xã Bình Minh"), ['"Xã Bình Minh" is drawn differently now (its colour, or a mark)']);
  assert.deepEqual(await told("Đếm"), ['"Đếm" is drawn differently now, maybe only because it has the focus']);
  assert.deepEqual(await told("Xã Bình Minh"), ['"Xã Bình Minh" is drawn differently now, so is "Xã An Bình"']);
  assert.deepEqual(await told("Đếm"), ['drawn differently now, with the same text: "Trạng thái" | a spot at x 640, y 380 of the window']);
  assert.deepEqual(await told("Đếm"), ["most of the window is drawn differently now, its text is the same"]);
});

test("a click that changes nothing at all is said to change nothing, so no picture is taken to check", async () => {
  // Đo 26/12/2026: chỉ có changes trống thì Antigravity chụp ảnh hai lần, 10 lượt cho một tờ khai; nói rõ thì còn 6 lượt.
  const { w } = await desk({ says: [{ same: true, ms: 812 }, null] });
  const { note, ...rest } = plain(await w.click("Đếm")); assert.deepEqual(rest, { clicked: "Đếm", changes: [] });
  assert.match(note, /^the click landed \(it has the focus now\), 0\.8 s later the window still looks exactly as before: a picture would show nothing new$/);
  assert.deepEqual(plain(await w.click("Đếm")), { clicked: "Đếm", changes: [] }, "không chắc thì không nói");
});

test("a page that answers late is given a moment more, and what it then says is told by the click itself", async () => {
  const same = { same: true, ms: 700 }, late = await desk({ says: [same], shows: ["", "Đã lưu tờ khai"] }); assert.deepEqual(plain(await late.w.click("Đếm")), { clicked: "Đếm", changes: ["Đã lưu tờ khai"] });
  // Chữ "Đang lưu…" mới chỉ là nửa đường: chờ câu sau. Vẫn còn đang lưu sau 3 giây thì kể như đang thấy.
  const busy = await desk({ says: [same], shows: ["Đang lưu…", "Đang lưu…", "Đã lưu tờ khai"] }); assert.deepEqual(plain(await busy.w.click("Đếm")), { clicked: "Đếm", changes: ["Đã lưu tờ khai"] });
  const spins = await desk({ says: [{ moving: true, ms: 1610 }] }); assert.match((await spins.w.click("Đếm")).note, /^the click landed \(it has the focus now\), 1\.6 s later the text is as before, but something in the window keeps moving: it may still be loading$/);
});

test("a script that waits for the page sees the page as it is after the wait", async () => {
  const { w, state } = await desk(); assert.doesNotMatch(await w.form(), /Đã lưu/); state.said = "Đã lưu tờ khai"; await new Promise((r) => setTimeout(r, 400)); assert.match(await w.form("Đã lưu"), /Đã lưu tờ khai/);
  // Và câu ấy không bị tính cho cú bấm sau đó.
  state.said = "Đã in"; await new Promise((r) => setTimeout(r, 400)); assert.deepEqual(plain(await w.click("Đếm")), { clicked: "Đếm", removed: ["Đã đếm 0"], changes: ["Đã đếm 1"] });
});

test("line breaks of a long text stay visible after filling and in the listing", async () => {
  const { w } = await desk(), text = "Mua máy bào.\nTrả gốc cuối kỳ."; assert.deepEqual(plain(await w.fill({ "Mục đích": text })), { "Mục đích": text });
  assert.match(await w.form(), /^Mục đích \[[^\]]+\] = "Mua máy bào\.\\nTrả gốc cuối kỳ\."$/m);
});

test("the listing names what the page highlights", async () => {
  const { w } = await desk(); assert.doesNotMatch(await w.form(), /Highlighted/); await w.click("Xã Bình Minh");
  assert.match(await w.form(), /^Highlighted by the page \(chosen or current\): Xã Bình Minh$/m);
});

test("looks are only compared when nothing else on the page changed", async () => {
  const { w, state } = await desk(); await w.click("Xã An Bình"); state.ops.length = 0;
  assert.deepEqual(plain(await w.click("Đếm")), { clicked: "Đếm", removed: ["Đã đếm 0"], changes: ["Đã đếm 1"] }); assert.deepEqual(state.ops, ["click"], "trang đã đổi chữ thì khỏi hỏi thêm gì");
});

test("a worker that cannot tell colours changes nothing else", async () => {
  const { w } = await desk({ broken: true }); await w.click("Xã An Bình"); const again = plain(await w.click("Xã An Bình")); assert.deepEqual(again, { clicked: "Xã An Bình", changes: [] });
  const form = await w.form(); assert.match(form, /Đếm/); assert.doesNotMatch(form, /Highlighted/);
});
