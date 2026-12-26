// 0.42.4: w.table() với danh sách dài mà ứng dụng chỉ tạo những dòng gần chỗ đang xem.
// Luật duy nhất: đủ dòng và đúng thứ tự, hoặc nói rõ trong incomplete là thiếu. Đếm thiếu mà im lặng là AI báo sai cho người dùng.
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";

const TOP = 100;
/**
 * Một cửa sổ có đúng một danh sách, trả lời như bộ điều khiển thật.
 * unit "item": mỗi nấc cuộn là một dòng (WPF); "pixel": cuộn mịn (trang web). cache: số trang dựng sẵn trước và sau chỗ đang xem.
 * whole: mọi dòng luôn có trong cây. late: cuộn xong thì lần đọc đầu vẫn còn những dòng cũ. native: WinForms, luôn kể đủ dòng và biết tổng;
 * dài quá 120 dòng thì bộ điều khiển chỉ đọc những dòng đang hiện, hoặc max dòng đầu khi được hỏi full.
 */
function longList({ n, height = 400, tall = () => 20, text = (i) => "Dòng " + i, unit = "item", cache = 0, whole, late, native, start = 0, parent, sticky, columns, limit = 100, type = "list", others = [], more, onScroll } = {}) {
  const at = [0]; for (let i = 0; i < n; i++) at.push(at[i] + tall(i));
  const state = { off: 0, shown: 0, calls: [], n, text, moves: [] };
  const fits = () => { let k = 0, sum = 0; for (let i = n - 1; i >= 0 && sum + tall(i) <= height; i--) { sum += tall(i); k++; } return Math.max(1, k); }, lastTop = () => n - fits();
  const range = () => unit === "item" ? lastTop() : at[n] - height;
  const y = () => unit === "item" ? at[Math.min(state.shown, n - 1)] : state.shown;
  const set = (p) => { const want = range() * Math.min(limit, p) / 100; state.off = Math.max(0, unit === "item" ? Math.floor(want + 1e-6) : Math.round(want)); };
  if (start) state.off = state.shown = Math.max(0, unit === "item" ? Math.min(start, lastTop()) : Math.min(at[start], range()));
  const percent = () => range() > 0 ? 100 * state.off / range() : -1, page = () => range() > 0 ? unit === "item" ? 100 * fits() / n : 100 * height / at[n] : 100;
  const looks = new Map(); let id = 10;
  const view = (part, { full, max } = {}) => {
    const top = y(), nodes = part ? [] : [{ i: 0, t: "window", n: "Kho", w: 1, r: [0, 0, 800, 700] }], add = (t, more) => { const node = { i: nodes.length, t, p: 0, w: 1, ...more }; nodes.push(node); return node; };
    if (!part) for (const [t, more] of others) add(t, more);
    let box, up = 0; if (parent) { if (!part) up = add("pane", { r: [10, TOP, 400, height], can: "c" }).i; box = add(type, { p: up, r: [10, TOP - top, 380, at[n]] }); } else box = add(type, { r: [10, TOP, 400, height], can: "c", ...(native ? { all: true, count: n } : {}), ...(more ? { more } : {}) });
    if (part) delete box.p;
    if (columns) { const head = add("header", { p: box.i, r: [10, TOP - 20, 400, 20] }); columns.forEach((c, k) => add("headeritem", { p: head.i, n: c, r: [10 + k * 100, TOP - 20, 100, 20] })); }
    if (sticky) add("item", { p: box.i, n: sticky, b: true, r: [10, TOP, 380, 20] });
    let from = 0, to = n - 1; const seen = (i) => at[i + 1] - top > 0 && at[i] - top < height;
    if (!whole && !native) { const near = cache * height; while (from < n - 1 && at[from + 1] - top <= -near) from++; while (to > from && at[to] - top >= height + near) to--; }
    const long = native && n > 120, first = long && full && max > 0 && n > max; if (first) to = max - 1;
    for (let i = from; i <= to; i++) {
      const on = seen(i); if ((part || long && !full) && !on) continue;
      const r = on || unit === "pixel" ? [10, TOP + at[i] - top, 380, tall(i)] : [0, 0, 0, 0], row = add("item", { p: box.i, n: columns ? "" : state.text(i), b: true, r, ...(on ? {} : { off: true }) });
      if (columns) state.text(i).forEach((v, k) => add("text", { p: row.i, n: v, r: on ? [10 + k * 100, r[1], 100, r[3]] : [0, 0, 0, 0], ...(on ? {} : { off: true }) }));
    }
    state.shown = state.off; const look = { id: part ? 0 : ++id, w: 1, title: "Kho", app: "Kho", tops: [{ w: 1, title: "Kho", cls: "Kho", enabled: true, main: true }], nodes, total: nodes.length, cut: Boolean(first || long && !full), modal: false, ms: 1 }; if (!part) looks.set(id, look); return look;
  };
  const callTool = async (tool, args) => {
    state.calls.push(args.op);
    if (args.op === "windows") return { windows: [{ w: 1, app: "Kho", title: "Kho", pid: 5 }] };
    if (tool === "desktop_look") return view(false, args);
    const node = looks.get(args.id)?.nodes[args.i]; if (!node) throw new Error("STALE: đọc lại."); if (!/c/.test(node.can || "")) throw new Error("cuộn nhầm chỗ: " + node.t);
    if (args.op !== "scroll") throw new Error("lệnh lạ " + args.op); if (range() <= 0) return { look: args.after ? view() : undefined };
    if (args.to >= 0) { set(args.to); if (!late) state.shown = state.off; state.moves.push(args.to); onScroll?.(state); }
    if (args.box !== undefined && !/^(list|tree|table|grid)$/.test(looks.get(args.id).nodes[args.box].t)) throw new Error("đọc nhầm danh sách");
    return { percent: percent(), page: page(), ...(args.box !== undefined ? { part: view(true) } : {}), ...(args.after ? { look: view() } : {}) };
  };
  const context = vm.createContext({ console: { log() {} } }), api = vm.runInContext(APP_BOOTSTRAP, context)(callTool, vm.runInContext(FORM_BOOTSTRAP, context));
  return { ...api, state, truth: () => Array.from({ length: n }, (_, i) => columns ? Object.fromEntries(columns.map((c, k) => [c, state.text(i)[k]])) : state.text(i)), plain: (x) => JSON.parse(JSON.stringify(x)) };
}
const readAll = async (options, rows = 100000) => { const app = longList(options), w = await app.useApp("Kho"), off = app.state.off, got = app.plain(await w.table(options.name, { rows })); return { got, truth: app.truth(), app, off }; };

test("every row of a list that only creates the rows near the view, in order, and the view is put back", async () => {
  const shapes = {
    "WPF, dựng sẵn một trang trước và sau": { n: 500, cache: 1 }, "dòng dựng sẵn tới trễ": { n: 500, cache: 1, late: true }, "không dựng sẵn dòng nào": { n: 500 },
    "đang cuộn dở ở giữa": { n: 500, cache: 1, start: 260 }, "cuộn mịn, dòng cao thấp khác nhau": { n: 400, unit: "pixel", tall: (i) => 18 + i * 37 % 60 },
    "trang web: khung cuộn nằm ngoài danh sách": { n: 400, unit: "pixel", parent: true }, "khung chỉ vừa ba dòng": { n: 60, height: 60 }, "một dòng mỗi trang, thấy một phần dòng sau": { n: 30, height: 60, tall: () => 40 },
    "bảng có cột": { n: 300, columns: ["Mã", "Khách"], text: (i) => ["DH" + i, ["Nam", "Hoa"][i % 2]] }, "cây luôn có đủ dòng": { n: 700, whole: true }, "cây luôn có đủ dòng, đang cuộn dở": { n: 700, whole: true, start: 300 }, "WinForms": { n: 700, native: true, start: 300 },
    "trang web có đủ dòng": { n: 300, unit: "pixel", whole: true, parent: true }, "tiêu đề nhóm bám ở đầu khung": { n: 200, sticky: "Tháng 12", text: (i) => i ? "Đơn " + i : "Tháng 12" }, "vừa khung nhìn": { n: 12 },
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const { got, truth, app, off } = await readAll(shape); if (shape.sticky) got.rows = got.rows.filter((r, i) => i === 0 || r !== shape.sticky), got.total = got.rows.length;
    assert.deepEqual([got.incomplete, got.total, got.rows.length], [undefined, truth.length, truth.length], name); assert.deepEqual(got.rows, truth, name); assert.equal(app.state.off, off, name + ": trả danh sách về chỗ cũ");
  }
});

test("rows says how many to read, and a total is given only when it is known", async () => {
  const some = await readAll({ n: 900, cache: 1 }, 100);
  assert.equal(some.got.rows.length, 100); assert.equal(some.got.total, undefined); assert.match(some.got.incomplete, /only the first 100 rows, w\.table\(\{rows:500\}\) reads on/); assert.deepEqual(some.got.rows, some.truth.slice(0, 100));
  assert.ok(Math.max(...some.app.state.moves) < 20, "xin trăm dòng đầu thì không nhảy tới cuối danh sách");
  // Cây có sẵn mọi dòng thì biết tổng mà không phải cuộn hết.
  const all = await readAll({ n: 900, whole: true }, 100); assert.deepEqual([all.got.rows.length, all.got.total, all.got.incomplete], [100, 900, undefined]); assert.ok(all.app.state.moves.length <= 2, all.app.state.moves.join());
  // WinForms, Win32 nói ngay có bao nhiêu dòng: chỉ đọc đủ số cần lấy, khỏi cuộn, mà vẫn biết tổng.
  const native = await readAll({ n: 900, native: true, start: 300 }, 100); assert.deepEqual([native.got.rows.length, native.got.total, native.got.incomplete, native.app.state.moves.length], [100, 900, undefined, 0]); assert.deepEqual(native.got.rows, native.truth.slice(0, 100));
  const options = longList({ n: 900, native: true }), w = await options.useApp("Kho"); assert.equal((await w.table({ rows: 150 })).rows.length, 150, "bảng không tên thì đưa thẳng tùy chọn"); assert.equal((await w.table()).rows.length, 200);
  // Vừa đọc 200 dòng đầu mà danh sách đang cuộn ở giữa: form() phải kể những dòng đang hiện, không phải những dòng vừa đọc.
  const middle = longList({ n: 3000, native: true, start: 1000 }), at = await middle.useApp("Kho"); assert.equal((await at.table()).total, 3000); assert.match(await at.form(), /List: Dòng 1000 \| Dòng 1001 .*\n {2}…\+2980 rows, w\.table\(\{rows:3000\}\) returns all/);
  // Số dòng xin vừa đúng bằng số dòng dựng sẵn thì chưa chắc đã hết.
  const edge = await readAll({ n: 900, cache: 1 }, 30); assert.equal(edge.got.total, undefined); assert.ok(edge.got.incomplete);
});

test("form() says that a list goes on, so its visible rows are not taken for all of them", async () => {
  const read = async (options) => { const app = longList(options); return (await app.useApp("Kho")).form(); };
  assert.match(await read({ n: 300, native: true }), /Dòng 19\n {2}…\+280 rows, w\.table\(\{rows:300\}\) returns all/);
  assert.match(await read({ n: 300, more: true }), /Dòng 19\n {2}…more rows, w\.table\(\{rows:200\}\) reads on/);
  assert.match(await read({ n: 300, more: true, columns: ["Mã", "Khách"], text: (i) => ["DH" + i, "Nam"] }), /DH14 \| Nam\n {2}…more rows, w\.table\(\{rows:200\}\) reads on/);
  assert.match(await read({ n: 90, native: true }), /Dòng 19\n {2}…\+70 rows, w\.table\(\) returns all/);
  assert.doesNotMatch(await read({ n: 12, native: true }), /rows, w\.table/);
});

test("a list without a name is called by its type, as the error lists it", async () => {
  const grid = ["list", { r: [450, 100, 200, 80] }], options = { n: 50, others: [grid] };
  await assert.rejects(readAll({ ...options, name: "kho" }), /tên "kho"\. Đang có: list \| list#2\./);
  assert.equal((await readAll({ ...options, name: "list#2" })).got.total, 50); assert.equal((await readAll({ ...options, name: "List" })).got.total, 0);
});

test("rows that cannot be joined for certain are reported, never dropped in silence", async () => {
  // Mọi dòng giống hệt nhau: không ai biết hai trang chung nhau mấy dòng.
  const same = await readAll({ n: 300, text: () => "Đã giao" }); assert.match(same.got.incomplete, /may be missing or repeated/); assert.equal(same.got.total, undefined);
  // Danh sách tự đổi trong lúc đọc.
  let turn = 0; const live = await readAll({ n: 300, text: (i) => "Dòng " + i + " lúc " + turn, onScroll: () => { turn++; } }); assert.match(live.got.incomplete, /may be missing or repeated/);
  // Ứng dụng không chịu cuộn tiếp.
  const stuck = await readAll({ n: 300, limit: 40 }); assert.match(stuck.got.incomplete, /stopped scrolling after row \d+/); assert.equal(stuck.got.total, undefined);
  // Vài dòng trùng chữ trong một danh sách bình thường thì vẫn nối được chắc chắn.
  const few = await readAll({ n: 400, cache: 1, text: (i) => "Đơn " + Math.floor(i / 3) }); assert.ok(few.got.incomplete || few.got.total === 400, JSON.stringify([few.got.total, few.got.incomplete])); if (!few.got.incomplete) assert.deepEqual(few.got.rows, few.truth);
});

test("five hundred random lists: complete and right, or said to be incomplete", async () => {
  let seed = 7, said = 0; const random = (k) => (seed = seed * 48271 % 2147483647) % k;
  for (let turn = 0; turn < 500; turn++) {
    const n = 1 + random(400), unit = random(2) ? "item" : "pixel", base = 14 + random(30), spread = random(3) ? 0 : random(50), repeat = [1, 1, 1, 2, 5, 40][random(6)], kind = random(8);
    // Khung nhìn thấp hơn ba dòng thì hai trang không còn dòng nào chung để nối.
    const shape = { n, unit, height: Math.max(50 + random(500), 3 * (base + spread)), tall: (i) => base + (spread ? i * 31 % spread : 0), cache: random(3), late: random(3) === 0, whole: kind === 1 || kind === 2, native: kind === 3, start: random(3) ? 0 : random(n), parent: unit === "pixel" && random(2) === 0, text: (i) => repeat === 1 ? "Mã " + i : "Loại " + i % repeat };
    const rows = [100000, 1 + random(300)][random(2)], { got, truth, app, off } = await readAll(shape, rows), told = JSON.stringify({ turn, ...shape, base, spread, repeat, rows, total: got.total, incomplete: got.incomplete });
    if (got.incomplete) { said++; if (/^only the first/.test(got.incomplete)) assert.deepEqual(got.rows, truth.slice(0, rows), told); else assert.ok(repeat > 1, "danh sách không có dòng trùng thì phải nối được: " + told); }
    else { assert.equal(got.total, n, told); assert.deepEqual(got.rows, truth.slice(0, rows), told); }
    assert.equal(app.state.off, off, told);
  }
  assert.ok(said < 250, "nói thiếu quá nhiều: " + said);
});
