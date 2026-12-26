// Một cửa sổ Windows giả, bên trong là trang web có một danh sách dài, trả lời đúng như bộ điều khiển thật (workers/desktop-worker.cs) trả lời về Chromium.
import assert from "node:assert/strict";
import vm from "node:vm";
import { APP_BOOTSTRAP } from "../../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../../dist/code-run-form.js";
import { throughGates } from "./desktop-gates.mjs";

export const TOP = 200;
const LEFT = 10, WIDE = 600;

/**
 * Trong trang có một khung cuộn cao height, trong khung là một bảng (columns) hay một danh sách n dòng.
 * over: số dòng dựng sẵn phía trên và phía dưới khung nhìn.       late: cuộn xong thì ngần ấy lần đọc đầu trang chưa dựng dòng mới.
 * start: lúc đầu đang cuộn tới đâu.                                clip: đáy khung thò ra ngoài đáy cửa sổ ngần ấy điểm ảnh.
 * deep: trang dài hơn cửa sổ, khung nằm sâu thêm ngần ấy.          above, below: trong khung, trên và dưới danh sách còn thứ khác cao ngần ấy.
 * reuse: dùng lại khối cũ nên thứ tự trong cây lộn xộn.            own: chính danh sách là khung cuộn.
 * snug: khung của danh sách chỉ ôm vừa những dòng đang dựng, trang dời cả khung theo.
 * guess: dòng chưa dựng thì trang đoán nó cao ngần ấy, dựng rồi mới biết cao thật (tall).
 * chunk: mới tải ngần ấy dòng, cuộn tới cuối mới tải thêm, slow lần đọc sau mới có.
 * keep: dòng đang được chọn, trang giữ lại dù nó đã khuất rất xa.   extra: những thứ khác trên trang.
 */
export function webList({
  n, height = 280, tall = () => 50, columns = ["Mã hàng", "Tên hàng", "Tồn"], text = (i) => ["MH" + String(i + 1).padStart(4, "0"), "Vít " + i % 7, String(i * 3)],
  over = [3, 3], late = 0, start = 0, clip = 0, deep = 0, above = 0, below = 0, reuse, own, snug, sticky = true, guess, chunk = n, slow = 0, keep, extra = [],
} = {}) {
  const head = columns ? 40 : 0, high = Array.from({ length: n }, (_, i) => guess ?? tall(i)), view = [40, TOP + height - clip];
  const long = deep || extra.length ? Math.max(0, deep + height + 300 - (view[1] - TOP)) : 0;
  const state = { off: 0, drawn: 0, page: 0, wait: 0, load: slow, have: Math.min(n, chunk), calls: [], pressed: [] }, looks = new Map(); let id = 0, at = [];
  const lay = () => { at = [above + head]; for (let i = 0; i < state.have; i++) at.push(at[i] + high[i]); }, range = () => Math.max(0, at.at(-1) + below - height);
  // Trang đứng yên thì đã tải cho tới khi đầy khung nhìn.
  lay(); while (state.have < n && at.at(-1) <= Math.min(range(), start) + height + 5) { state.have = Math.min(n, state.have + chunk); lay(); } state.off = state.drawn = Math.min(range(), start);
  const frameTop = () => TOP + deep - state.page, open = () => Math.max(0, Math.min(view[1], frameTop() + height) - Math.max(view[0], frameTop()));
  /** Phần đang hiện chiếm mấy phần trăm (pg), đang đứng ở phần trăm nào (at). Khung không lộ ra thì trang không nói được. */
  const parts = (doc) => {
    const seen = doc ? view[1] - view[0] : open(), most = doc ? long : range();
    return seen && most ? { pg: 100 * seen / (most + seen), at: 100 * (doc ? state.page : state.off) / most } : {};
  };
  /** Những dòng trang đang dựng. */
  const live = () => {
    const last = state.have - 1; let from = 0, to = last;
    while (from < last && at[from + 1] <= state.drawn + (sticky ? head : 0)) from++;
    while (to > 0 && at[to] >= state.drawn + height) to--;
    const rows = Array.from({ length: Math.min(last, to + over[1]) - Math.max(0, from - over[0]) + 1 }, (_, k) => Math.max(0, from - over[0]) + k);
    return keep === undefined || keep > last || rows.includes(keep) ? rows : [keep, ...rows].sort((a, b) => a - b);
  };
  /** Trang vẽ xong một lượt: dựng dòng ở chỗ mới, đo bề cao thật, giữ yên những gì đang hiện, tới cuối thì tải thêm. */
  const settle = () => {
    if (state.wait > 0) { state.wait--; return; }
    if (state.have < n && state.drawn === state.off && at.at(-1) <= state.drawn + height + 5 && state.load-- <= 0) { state.have = Math.min(n, state.have + chunk); state.load = slow; lay(); }
    state.drawn = state.off;
    if (guess !== undefined) { for (const i of live()) if (high[i] !== tall(i)) { if (at[i] < state.off) state.off += tall(i) - high[i]; high[i] = tall(i); } lay(); state.drawn = state.off = Math.max(0, Math.min(range(), state.off)); }
  };
  const draw = (part) => {
    settle(); const nodes = [], top = frameTop(), pane = [top, top + height], y0 = top - state.off;
    /** Thứ nằm ngoài khung cuộn hay ngoài trang thì khuất (off); cuộn là tới được (far) thì bộ điều khiển cũng nói. */
    const add = (t, p, r, more = {}, held = true) => {
      const [a, b] = held ? pane : view, out = r[1] >= Math.min(b, view[1]) || r[1] + r[3] <= Math.max(a, view[0]);
      nodes.push({ i: nodes.length, t, w: 1, r, web: true, ...(p === undefined ? {} : { p }), ...(out ? { off: true, far: true } : {}), ...more }); return nodes.length - 1;
    };
    /** Đoạn chữ lấp kín từ y, cao tall. */
    const fill = (up, y, tall, name, held) => { for (let k = 0; k < tall; k += 200) add("text", up, [LEFT, y + k, 300, Math.min(tall - k, 200)], { n: name + " " + k }, held); };
    let up;
    if (!part) {
      up = add("window", undefined, [0, 0, 900, view[1]], { n: "Kho", web: undefined }, false);
      up = add("document", up, [0, view[0], 900, view[1] - view[0]], long ? { can: "c", ...parts(true) } : {}, false);
      fill(up, TOP - state.page, deep, "Đầu trang", false);
      for (const x of extra) add(x.t, up, [x.x ?? 700, TOP + x.y - state.page, x.wide ?? 180, x.tall ?? 30], { ...x.more, n: x.n }, false);
      if (!own) { up = add("group", up, [LEFT, top, WIDE, height], range() ? { can: "c", ...parts() } : {}, false); fill(up, y0, above, "Trên danh sách"); fill(up, y0 + at.at(-1), below, "Dưới danh sách"); }
    }
    const rows = live(), first = rows[0], last = rows.at(-1), shown = { off: undefined, far: undefined, ...(open() ? {} : { off: true, far: true }) };
    const box = add(columns ? "table" : "list", up, own ? [LEFT, top, WIDE, height] : snug ? [LEFT, y0 + at[first] - head, WIDE, at[last + 1] - at[first] + head] : [LEFT, y0 + above, WIDE, at.at(-1) - above], own && range() ? { can: "c", ...parts(), ...shown } : shown);
    if (columns) {
      const y = sticky ? Math.max(nodes[box].r[1], top) : nodes[box].r[1], row = add("row", box, [LEFT, y, WIDE, head], { b: true });
      columns.forEach((c, k) => add("headeritem", row, [LEFT + k * 200, y, 200, head], { n: c, b: true }));
    }
    if (reuse) rows.sort((a, b) => a % (over[0] + 3) - b % (over[0] + 3) || a - b);
    for (const i of rows) {
      const y = y0 + at[i]; if (!columns) { add("item", box, [LEFT, y, WIDE, high[i]], { n: text(i), b: true }); continue; }
      const row = add("row", box, [LEFT, y, WIDE, high[i]], { b: true }); text(i).forEach((v, k) => add("row", row, [LEFT + k * 200, y, 200, high[i]], { n: v, b: true }));
    }
    const look = { id: part ? 0 : ++id, w: 1, title: "Kho", app: "Kho", tops: [{ w: 1, title: "Kho", cls: "Kho", enabled: true, main: true }], nodes, total: nodes.length, cut: false, modal: false, ms: 1 };
    if (!part) looks.set(id, look); return look;
  };
  /** Trang tự cuộn để thứ ấy vào giữa khung nhìn. */
  const bring = ([, y, , tall]) => { state.page = Math.max(0, Math.min(long, Math.round(state.page + y + tall / 2 - (view[0] + view[1]) / 2))); };
  const callTool = async (tool, args) => {
    state.calls.push(args.op); if (args.op === "windows") return { windows: [{ w: 1, app: "Kho", title: "Kho", pid: 5 }] }; if (args.op === "words") return { words: [] };
    if (tool === "desktop_look") { if (args.rest && !state.wait) await new Promise((done) => setTimeout(done, args.rest)); const v = draw(); return args.until ? { ...v, hit: v.nodes.some((x) => (!x.off || x.far) && args.until.some((s) => (x.n || "").includes(s))) !== !!args.gone } : v; }
    const node = looks.get(args.id)?.nodes[args.i], after = () => args.after ? { look: draw() } : {}; if (!node) throw new Error("STALE: đọc lại.");
    if (args.op === "click") {
      const same = (x) => x.n === node.n && x.t === node.t; let now = draw().nodes.find((x) => same(x) && x.r[1] === node.r[1]); if (now?.off) { bring(now.r); now = draw().nodes.find((x) => same(x) && !x.off); }
      assert.ok(now && !now.off, "bấm vào thứ không còn ở đó: " + node.n); state.pressed.push({ n: node.n, top: now.r[1], low: now.r[1] + now.r[3] }); return { how: "mouse", ...after() };
    }
    assert.equal(args.op, "scroll"); assert.match(node.can || "", /c/, "cuộn nhầm chỗ"); if (args.inside) { bring(node.r); return after(); }
    const doc = node.t === "document", seen = doc ? view[1] - view[0] : open();
    if (args.to >= 0) { const to = Math.round((doc ? long : range()) * Math.min(100, args.to) / 100); if (doc) state.page = to; else if (to !== state.off) { state.off = to; state.wait = late; } }
    // Trang trả lời theo đúng thứ tự ấy: những dòng trước, đang ở đâu sau. Nó có thể vừa đo lại bề cao các dòng.
    const part = args.box !== undefined ? { part: draw(true) } : {}, most = doc ? long : range(); return { percent: most ? 100 * (doc ? state.page : state.off) / most : -1, page: 100 * seen / (most + seen), ...part, ...after() };
  };
  const context = vm.createContext({ console: { log() {} }, setTimeout }), api = vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context));
  return { ...api, state, truth: Array.from({ length: n }, (_, i) => columns ? Object.fromEntries(columns.map((c, k) => [c, text(i)[k]])) : text(i)), scrolls: () => state.calls.filter((c) => c === "scroll").length };
}
