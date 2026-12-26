// 0.42.5: danh sách dài trên trang web nằm trong một cửa sổ Windows. Trang chỉ dựng những dòng gần chỗ đang xem, cộng vài dòng ngoài khung nhìn.
// Hai điều phải giữ: đọc hết thì đủ dòng, đúng thứ tự, hoặc nói rõ là thiếu; bấm một dòng đang khuất thì cuộn tới đúng dòng ấy rồi mới bấm.
import assert from "node:assert/strict";
import test from "node:test";
import { TOP, webList } from "./helpers/web-list.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x));
const readAll = async (shape, rows = 100000) => { const app = webList(shape), w = await app.useApp("Kho"), off = app.state.off, got = plain(await w.table({ rows })); return { got, app, off }; };
const named = { columns: null, text: (i) => "Dòng số " + i }, near = (app, off, name) => assert.ok(Math.abs(app.state.off - off) <= 1, name + ": trả danh sách về chỗ cũ");

test("a web list that only draws the rows near the view is read whole, in order, and put back", async () => {
  const shapes = {
    "khung thấp, dựng sẵn ba dòng mỗi bên": { n: 1000 }, "không dựng sẵn dòng nào": { n: 301, over: [0, 0] }, "chỉ dựng sẵn phía dưới": { n: 401, over: [0, 8] }, "trang dựng dòng mới chậm": { n: 301, late: 2 },
    "đang ở cuối danh sách": { n: 501, start: 1e9 }, "đang ở giữa": { n: 501, start: 9000 }, "dòng cao thấp khác nhau": { n: 301, tall: (i) => 30 + i * 37 % 50 }, "khung thò ra ngoài cửa sổ": { n: 401, clip: 90 },
    "khối dùng lại, thứ tự trong cây lộn xộn": { n: 401, ...named, reuse: true }, "chính danh sách là khung cuộn": { n: 401, ...named, own: true }, "hàng tiêu đề trôi theo": { n: 301, sticky: false },
    "trang dựng sẵn mọi dòng": { n: 301, over: [1e9, 1e9] }, "trang dựng sẵn mọi dòng, chính nó là khung cuộn": { n: 301, ...named, over: [1e9, 1e9], own: true }, "vừa khung nhìn": { n: 4 },
    "trên danh sách còn thứ khác": { n: 301, above: 900 }, "dưới danh sách còn nhiều thứ khác": { n: 301, below: 4000 }, "khung ôm vừa những dòng đang dựng": { n: 301, snug: true }, "khung ôm vừa, trang dựng chậm": { n: 201, snug: true, late: 2 },
    "khung ôm vừa, dòng đầu thấp hơn các dòng khác": { n: 11, height: 379, over: [1, 3], start: 1e9, snug: true, tall: (i) => 24 + i * 31 % 37 },
    "cả khung nằm dưới khung nhìn của trang": { n: 301, deep: 700 }, "khung chỉ ló ra một chút": { n: 301, deep: 240 }, "ba dòng, dưới còn trống": { n: 3, height: 476, deep: 418, ...named },
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const { got, app, off } = await readAll(shape); near(app, off, name);
    assert.deepEqual([got.incomplete, got.total, got.rows.length], [undefined, shape.n, shape.n], name); assert.deepEqual(got.rows, plain(app.truth), name);
  }
});

test("heights that are only measured once drawn, rows loaded at the end, a selected row kept far away: still every row", async () => {
  const shapes = {
    "đoán thấp": { n: 301, guess: 20 }, "đoán cao": { n: 301, guess: 90, tall: (i) => 30 + i * 37 % 50 }, "đoán thấp, đang ở giữa, dựng chậm": { n: 201, guess: 22, start: 3000, late: 2 }, "đoán thấp, chỉ ôm vừa": { n: 201, guess: 22, snug: true },
    "danh sách lặp lại sau 30 dòng, đoán thấp": { n: 157, guess: 20, over: [5, 4], columns: null, text: (i) => "Mã " + i % 30 },
    "tải thêm 50 dòng mỗi lần": { n: 183, chunk: 50 }, "tải thêm, có ngay cả dòng ở dưới": { n: 183, chunk: 20, over: [1e9, 1e9] }, "tải thêm, chậm": { n: 107, chunk: 25, slow: 4, ...named, own: true }, "tải thêm, dưới còn thứ khác": { n: 95, chunk: 30, slow: 2, below: 900 },
    "giữ lại dòng đầu": { n: 301, keep: 0, start: 1e9 }, "giữ lại dòng đầu, chỉ hai dòng trong khung": { n: 174, height: 161, over: [0, 1], keep: 0, start: 1e9 }, "giữ lại dòng ở giữa": { n: 301, keep: 150, late: 3 }, "giữ lại dòng cuối": { n: 95, keep: 94, late: 1, start: 1e9 }, "giữ lại, chính nó là khung cuộn": { n: 301, ...named, own: true, keep: 33 },
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const { got, app, off } = await readAll(shape); if (!shape.guess && !shape.chunk) near(app, off, name);
    assert.deepEqual([got.incomplete, got.total, got.rows.length], [undefined, shape.n, shape.n], name); assert.deepEqual(got.rows, plain(app.truth), name);
  }
});

test("rows drawn outside the view make each step longer", async () => {
  const few = await readAll({ n: 1001, over: [0, 0] }), some = await readAll({ n: 1001, over: [3, 3] }), many = await readAll({ n: 1001, over: [12, 12] });
  assert.ok(some.app.scrolls() < 130, "số lần cuộn: " + some.app.scrolls()); assert.ok(some.app.scrolls() < few.app.scrolls() / 2, few.app.scrolls() + " rồi " + some.app.scrolls()); assert.ok(many.app.scrolls() < 45, "số lần cuộn: " + many.app.scrolls());
  // Trang đã có đủ dòng thì khỏi cuộn. Số dòng tròn thì có khi là trang tải dần: xuống xem cuối danh sách một lần.
  assert.equal((await readAll({ n: 1001, over: [1e9, 1e9] })).app.scrolls(), 0); assert.ok((await readAll({ n: 1001, over: [1e9, 1e9], own: true, ...named })).app.scrolls() <= 7);
});

test("four hundred random web lists: complete and right, or said to be incomplete", async () => {
  let seed = 11, said = 0; const random = (k) => (seed = seed * 48271 % 2147483647) % k;
  for (let turn = 0; turn < 400; turn++) {
    const n = 1 + random(300), base = 24 + random(40), spread = random(3) ? 0 : random(40), repeat = [1, 1, 1, 1, 3, 30][random(6)], table = random(2) === 0, own = !table && random(3) === 0, snug = !own && random(4) === 0, kind = random(6);
    const shape = {
      n, height: 40 + Math.max(3 * (base + spread), 60 + random(500)), over: [random(6), random(6)], late: random(3) ? 0 : 1 + random(3), start: random(3) ? 0 : random(20000), clip: random(4) ? 0 : random(30), reuse: !table && random(2) === 0, own, snug, sticky: random(3) > 0,
      deep: random(4) ? 0 : random(1500), above: own || random(4) ? 0 : random(1500), below: own || random(4) ? 0 : random(3000), ...(kind === 0 ? { guess: Math.max(16, base + random(60) - 30) } : kind === 1 ? { chunk: [10, 12, 20, 25, 50, 100][random(6)], slow: random(5) } : kind === 2 && !snug ? { keep: random(n) } : {}),
    };
    const text = (i) => "Mã " + (repeat === 1 ? i : i % repeat), { got, app, off } = await readAll({ ...shape, tall: (i) => base + (spread ? i * 31 % spread : 0), ...(table ? { text: (i) => [text(i), "Khách " + i % 5, ""] } : { columns: null, text }) }), told = JSON.stringify({ turn, ...shape, table, base, spread, repeat, total: got.total, incomplete: got.incomplete });
    if (got.incomplete) said++; else { assert.equal(got.total, n, told); assert.deepEqual(got.rows.map((r) => r["Mã hàng"] ?? r), plain(app.truth).map((r) => r["Mã hàng"] ?? r), told); } if (kind > 1) near(app, off, told);
  }
  assert.ok(said < 8, "nói thiếu quá nhiều: " + said);
});

test("a row far down the list is found by halving when the list is sorted, by reading on when it is not", async () => {
  const press = async (shape, name) => { const app = webList(shape), w = await app.useApp("Kho"), r = await w.click(name).catch((e) => ({ error: e.message })), hit = app.state.pressed.at(-1); if (hit) assert.ok(hit.n === name && hit.top >= TOP && hit.low <= TOP + 280, JSON.stringify(hit)); return { r: plain(r), hit, scrolls: app.scrolls() }; };
  const money = (i) => ["Đơn", "a", (i * 1250).toLocaleString("vi")], day = (i) => ["Phiếu", "a", new Date(Date.UTC(2026, 11, 26) - i * 864e5).toISOString().slice(0, 10).split("-").reverse().join("/")];
  for (const [name, shape, at] of [["mã", { n: 1000 }, "MH0637"], ["dòng đầu", { n: 1000, start: 30000 }, "MH0001"], ["dòng cuối", { n: 1000 }, "MH1000"], ["số có dấu chấm", { n: 900, text: money }, "987.500"], ["ngày, mới trước", { n: 700, text: day }, "03/02/2026"], ["tên", { n: 676, columns: null, text: (i) => String.fromCharCode(65 + i / 26, 97 + i % 26) + " Bình" }, "Qk Bình"]]) {
    const { hit, r, scrolls } = await press(shape, at); assert.ok(hit, name + ": " + JSON.stringify(r)); assert.ok(scrolls <= 14, name + ": cuộn " + scrolls + " lần");
  }
  const mixed = { n: 240, text: (i) => ["Đơn " + i * 7919 % 997, "a", "b"] }; assert.ok((await press(mixed, "Đơn " + 200 * 7919 % 997)).hit, "danh sách không xếp theo cột nào");
  assert.ok((await press({ n: 240, chunk: 50, over: [1e9, 1e9] }, "MH0190")).hit, "dòng chỉ được tải khi cuộn tới cuối");
  const none = await press({ n: 241 }, "MH9999"); assert.equal(none.hit, undefined); assert.match(none.r.error, /không thấy "MH9999".*Đã cuộn xem 241 dòng/);
});
