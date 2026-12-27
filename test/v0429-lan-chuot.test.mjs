// 0.42.9: Zalo đang bị che thì Chromium vứt nấc lăn chuột đi mà không báo, nên AI tưởng danh sách đã tới cuối. Bộ điều khiển nay cuộn thẳng khung nằm dưới điểm ấy và trả phần trăm đã tới; không cuộn được thì nói ra.
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { throughGates } from "./helpers/desktop-gates.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x));
/** Cửa sổ có một bản đồ vẽ bằng canvas, không có khung cuộn nào trong cây giao diện. `rolled`: bộ điều khiển trả lời lệnh cuộn thế nào. */
const map = async (rolled) => {
  const asked = [], look = () => ({ id: 1, w: 7, title: "Bản đồ", app: "Figma", tops: [{ w: 7, title: "Bản đồ", cls: "Chrome_WidgetWin_1", enabled: true, main: true }], total: 1, cut: false, modal: false, ms: 1, nodes: [{ i: 0, t: "window", w: 7, r: [100, 100, 800, 600], n: "Bản đồ" }] });
  const callTool = async (_tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 7, app: "Figma", title: "Bản đồ", pid: 5 }] };
    if (args.op === "shot") return { width: 400, height: 300, left: 100, top: 100, scale: 0.5, data: "", mime: "image/png" };
    if (args.op === "words") return { lines: [] };
    if (args.op === "scroll") { asked.push(args); return { ...rolled(), look: look() }; }
    return look();
  };
  const context = vm.createContext({ console: { log() {} } }), { useApp } = vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context), async () => {});
  const w = await useApp("Bản đồ"); await w.shot();
  return { asked, w };
};

test("a scroll at a point says how far the pane under it went", async () => {
  const { w, asked } = await map(() => ({ percent: 41.6 }));
  assert.equal(plain(await w.scroll(600, { at: { x: 200, y: 150 } })).percent, 42);
  assert.deepEqual(asked.map(({ x, y, dy }) => [x, y, dy]), [[500, 400, 600]], "điểm trên ảnh đổi ra điểm trên màn hình");
});

test("a scroll the page cannot take is reported, once, instead of looking like the end of the list", async () => {
  const { w, asked } = await map(() => { throw new Error("HIDDEN: chỗ này đang bị cửa sổ khác che nên trang không nhận nấc lăn chuột. Chưa cuộn gì."); });
  await assert.rejects(w.scroll(600, { at: { x: 200, y: 150 } }), /Chưa cuộn gì/);
  assert.equal(asked.length, 1);
});
