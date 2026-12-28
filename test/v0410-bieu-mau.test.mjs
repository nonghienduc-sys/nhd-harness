// 0.41.0: làm việc với trang web theo chữ hiện trên trang (openTab, t.form, t.fill, t.click, t.upload) và bớt chữ thừa của lệnh trình duyệt.
// Sai một nhịp ở đây là bấm nhầm nút hay đăng nhầm bài, nên phần lớn bài thử là các ca phải từ chối.
import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { renderRun, renderValue } from "../dist/code-run-format.js";
import { runCodeScript } from "../dist/code-run.js";
import { compactToolHelp, describeTools } from "../dist/code-run-helpers.js";
import { explainFolder, mediaFolderNames, mediaFolders } from "../dist/media-folders.js";

/** Máy chủ thật đổi tên trường cho khớp tham số trước khi trả vào script (src/param-names.ts). */
const NAMES = new Map([["selectorId", "selector_id"], ["tabId", "tab_id"]]);
const out = value => ({ structuredContent: value, content: [] });
const error = text => ({ isError: true, content: [{ type: "text", text }] });

/** Trang giả: ô nào ghi được bằng đúng tool của loại ô đó, giống luật của tiện ích Chrome. */
function page(list, { onClick, onChange, onLeave, fail, upload, url = "http://thu.vn/soan" } = {}) {
  const controls = list.map((c, i) => ({ selectorId: `s${i}`, tag: "input", role: "", type: "", name: "", text: "", value: "", disabled: false, contentEditable: false, bounds: { x: 10, y: 40 * i, width: 200, height: 30 }, ...c }));
  const state = { controls, calls: [], open: new Set(), url, text: "Soạn bài" };
  const find = id => controls.find(c => c.selectorId === id);
  const set = (c, value) => { if (c.contentEditable) c.text = value; else c.value = value; onChange?.(state, c); };
  const reply = {
    coc_coc_tab: a => a.action === "open" ? (state.open.add(7), { tab_id: 7, da_noi: true }) : a.action === "close" ? (state.open.delete(7), { ok: true }) : { tabs: [...state.open].map(tabId => ({ tabId })) },
    coc_coc_inspect: a => a.op === "inspect" ? { page: { title: "Trang thử", url: state.url }, controls: controls.filter(c => !a.query || [c.name, c.text, c.value].join(" ").toLowerCase().includes(a.query.toLowerCase())) } : { page: { url: state.url }, text: state.text, totalChars: state.text.length },
    coc_coc_fill: a => { const c = find(a.selector_id); if (c.type === "password") return error("CREDENTIAL_BLOCKED: ô mật khẩu"); assert.ok(!c.contentEditable && c.tag !== "select"); set(c, a.text); return { ok: true }; },
    coc_coc_edit_text: a => { assert.deepEqual([a.mode, a.clear_first], ["paste", true]); set(find(a.selector_id), a.text); return { verified: true }; },
    coc_coc_action: a => {
      if (a.action === "press") { assert.deepEqual([a.tab_id, a.key], [7, "TAB"]); onLeave?.(state); return { ok: true }; }
      const c = find(a.selector_id);
      if (a.action === "type") { assert.equal(a.real, true); const [h, m] = c.text.split(" : "); c.text = a.x_ratio < 0.5 ? `${a.value} : ${m}` : `${h} : ${a.value}`; return { ok: true }; }
      const o = c.options.find(x => x.toLowerCase() === a.value.toLowerCase()); if (!o) return error(`option_not_found: ${c.options.join(", ")}`); set(c, o); return { value: o, displayed: o, verified: true }; },
    coc_coc_click: a => { const c = find(a.selector_id); if (c.value === "checked" || c.value === "unchecked") c.value = c.value === "checked" ? "unchecked" : "checked"; return onClick?.(state, c) ?? { clicked: true }; },
    coc_coc_upload_file: a => upload(a),
  };
  state.deps = { checkTool: async () => null, paramNames: () => NAMES, callTool: async (name, args) => { state.calls.push({ name, args }); const r = fail?.(state, name, args) ?? reply[name](args); return r.isError ? r : out(r); } };
  state.wrote = () => state.calls.filter(c => !["coc_coc_tab", "coc_coc_inspect"].includes(c.name) && c.args.action !== "press");
  return state;
}
const on = (state, body, options = {}) => runCodeScript({ code: `const t = await openTab('http://thu.vn/soan', {browser:'b1'}); ${body}`, timeoutMs: 20_000, ...options }, state.deps);
const button = (name, more) => ({ tag: "button", role: "button", name, text: name, ...more });

const POST = () => [
  { tag: "div", role: "textbox", name: "Nội dung bài viết", contentEditable: true },
  { type: "date", name: "Ngày đăng" }, { name: "Giờ" },
  { tag: "select", name: "Tỉnh thành", text: "Chọn Hà Nội Bắc Ninh", value: "Chọn", options: ["Chọn", "Hà Nội", "Bắc Ninh"] },
  { tag: "div", role: "switch", name: "Đăng lên Instagram", value: "checked" }, { type: "checkbox", name: "Ghim", value: "unchecked" },
  button("Lên lịch"), button("Lên lịch thử"), button("Hủy", { disabled: true }), { tag: "a", role: "link", name: "Trang chủ", text: "Trang chủ" },
];

test("t.form: nhãn, loại, giá trị của từng ô và các nút, trong vài dòng", async () => {
  const r = await on(page(POST()), "return await t.form()");
  assert.equal(r.value, `Trang thử | http://thu.vn/soan
Fields:
Nội dung bài viết [rich text] = ""
Ngày đăng [date] = ""
Giờ [text] = ""
Tỉnh thành [select of: Chọn | Hà Nội | Bắc Ninh] = "Chọn"
Đăng lên Instagram [switch] = on
Ghim [checkbox] = off
Buttons: Lên lịch | Lên lịch thử | Hủy (locked)
Links: 1`);
});

test("t.fill: mỗi ô dùng đúng tool của loại ô, công tắc đã đúng thì không bấm, ngày kiểu Việt đổi sang dạng ô ngày cần", async () => {
  const s = page(POST());
  const r = await on(s, "return await t.fill({'Nội dung bài viết':'Tủ bếp\\n\\n• gỗ sồi', 'ngay dang':'5/1/2027', 'Giờ':19, 'Tỉnh thành':'bắc ninh', 'Đăng lên Instagram':true, 'Ghim':true})");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value, { "Nội dung bài viết": "Tủ bếp • gỗ sồi", "ngay dang": "2027-01-05", "Giờ": "19", "Tỉnh thành": "Bắc Ninh", "Đăng lên Instagram": "on", "Ghim": "on" });
  assert.deepEqual(s.wrote().map(c => c.name), ["coc_coc_edit_text", "coc_coc_fill", "coc_coc_fill", "coc_coc_action", "coc_coc_click"]);
  assert.equal(s.controls[0].text, "Tủ bếp\n\n• gỗ sồi");
});

test("giá trị ô có ngoặc kép như ô trống, bài dài thấy cả câu đầu lẫn câu cuối; help() biết các lệnh của t", async () => {
  const s = page(POST()), post = `Tủ bếp gỗ sồi Nga, phủ sơn 5 lớp ✨\n${"• Kích thước đo theo bếp nhà mình\n".repeat(9)}Nhắn tin để xưởng gửi bản vẽ nhé 📐\n#tubep #gosoi`;
  const r = await on(s, `const done = await t.fill({'Nội dung bài viết':${JSON.stringify(post)}, 'Giờ':19}); const f = await t.form(); return { done, f, ok: f.includes('"19"') && f.includes('Tủ bếp gỗ sồi Nga') && f.includes('#tubep #gosoi') }`);
  assert.equal(r.value?.ok, true, r.error ?? r.value.f);
  assert.match(r.value.f, /\nNội dung bài viết \[rich text\] = "Tủ bếp gỗ sồi Nga[^\n]* … [^\n]*#tubep #gosoi"\n/);
  assert.match(r.value.done["Nội dung bài viết"], /^Tủ bếp gỗ sồi Nga.* … .*#tubep #gosoi$/);
  // Chỗ cắt rơi đúng giữa một biểu tượng: bỏ nửa còn lại, không để ký tự hỏng.
  const split = await on(page([{ name: "Bài", value: `${"a".repeat(59)}📐${"b".repeat(60)}📐${"c".repeat(39)}` }]), "return await t.form()");
  assert.match(split.value, new RegExp(`= "a{59} … c{39}"`));
  const [upload, fill, form] = describeTools([{ name: "coc_coc_upload_file", inputSchema: {} }], ["upload", "t.fill", "form"]);
  assert.match(upload, /^t\.upload\(path\)/); assert.match(fill, /^t\.fill\(/); assert.match(form, /^t\.form\(query\?\)/);
});

/** Các ô của trang soạn bài Business Suite, chép theo trang thật ngày 24/12/2026. */
const SUITE = () => [
  { tag: "div", role: "combobox", text: "\u200b Trang Thử \u200b", bounds: { x: 60, y: 0, width: 560, height: 37 } },
  { tag: "div", role: "combobox", contentEditable: true, name: "Hãy viết vào ô hộp thoại để thêm văn bản", bounds: { x: 70, y: 60, width: 540, height: 20 } },
  { role: "switch", type: "checkbox", name: "Đặt ngày và giờ", value: "checked", bounds: { x: 560, y: 90, width: 39, height: 23 } },
  { name: "dd/mm/yyyy", type: "text", value: "24 December, 2026", bounds: { x: 100, y: 100, width: 236, height: 20 } },
  { tag: "div", role: "application", text: "15 : 46", bounds: { x: 383, y: 100, width: 44, height: 20 } },
  { tag: "div", role: "button", text: "Mọi người Ai cũng xem được", bounds: { x: 60, y: 200, width: 500, height: 50 } }, { type: "radio", value: "checked", bounds: { x: 63, y: 210, width: 24, height: 24 } },
  { tag: "div", role: "button", text: "Hạn chế Chỉ vài người", bounds: { x: 60, y: 260, width: 500, height: 50 } }, { type: "radio", value: "unchecked", bounds: { x: 63, y: 270, width: 24, height: 24 } },
  button("Hủy\u200b", { bounds: { x: 60, y: 400, width: 60, height: 30 } }), button("Lên lịch", { bounds: { x: 200, y: 400, width: 80, height: 30 } }),
];

test("Business Suite: ô soạn mang role combobox vẫn là ô chữ, ô giờ, nút tròn và ký tự ẩn trong nhãn", async () => {
  assert.equal((await on(page(SUITE()), "return await t.form()")).value, `Trang thử | http://thu.vn/soan
Fields:
#1 [select] = "Trang Thử"
Hãy viết vào ô hộp thoại để thêm văn bản [rich text] = ""
Đặt ngày và giờ [switch] = on
dd/mm/yyyy [text] = "24 December, 2026"
Giờ [time] = "15:46"
Mọi người Ai cũng xem được [radio] = on
Hạn chế Chỉ vài người [radio] = off
Buttons: Hủy | Lên lịch`);
  // Ô ngày chỉ nhận ngày mới khi con trỏ rời ô, rồi viết lại theo kiểu của trang.
  const s = page(SUITE(), { onLeave: st => { if (st.controls[3].value === "28/12/2026") st.controls[3].value = "28 December, 2026"; } });
  const r = await on(s, "return await t.fill({'Hãy viết vào ô hộp thoại…':'Tủ bếp', 'dd/mm/yyyy':'28/12/2026', 'Giờ':'19:30', 'Hạn chế…':true})");
  // Nhãn cắt bằng "…" thì câu trả lời ghi nhãn thật; "Giờ" là ô giờ, không phải công tắc "Đặt ngày và giờ".
  assert.deepEqual(r.value, { "Hãy viết vào ô hộp thoại để thêm văn bản": "Tủ bếp", "dd/mm/yyyy": "28 December, 2026", "Giờ": "19:30", "Hạn chế Chỉ vài người": "on" });
  assert.equal(s.controls[2].value, "checked");
  assert.deepEqual(s.wrote().map(c => c.args.x_ratio).filter(Boolean), [0.15, 0.85]);
  assert.equal((await on(s, "return await t.click('Hủy')")).value.clicked, "Hủy");
  const stuck = await on(page(SUITE()), "return await t.fill({'dd/mm/yyyy':'28/12/2026', time:'7 giờ'})");
  assert.match(stuck.error, /dừng ở ô time: ô giờ cần dạng HH:MM\. Đã điền trước đó: dd\/mm\/yyyy/);
});

test("ô bật tắt chỉ nhận đúng/sai; ô biến mất sau khi điền thì báo lỗi", async () => {
  const s = page([{ role: "switch", type: "checkbox", name: "Đặt ngày và giờ", value: "checked" }]);
  assert.match((await on(s, "return await t.fill({'Giờ':'19:30'},{ms:0})")).error, /không thấy "Giờ"\. Ô đang có: Đặt ngày và giờ\. Chưa điền ô nào/);
  assert.match((await on(s, "return await t.fill({'Đặt ngày và giờ':'19:30'})")).error, /ô bật tắt "Đặt ngày và giờ", chỉ nhận true hoặc false/);
  assert.equal(s.wrote().length, 0);
  assert.deepEqual((await on(s, "return await t.fill({'Đặt ngày và giờ':'tắt'})")).value, { "Đặt ngày và giờ": "off" });
  const gone = page([{ name: "Ngày" }, { name: "Loại" }], { onChange: (st, c) => { if (c.name === "Loại") st.controls.shift(); } });
  assert.match((await on(gone, "return await t.fill({'Ngày':'1/2/2027','Loại':'x'})")).error, /Ngày không còn trên trang/);
});

test("trang hơn 500 điều khiển: hỏi thêm theo chữ khi danh sách bị cắt", async () => {
  const s = page([...Array.from({ length: 4 }, (_, i) => ({ name: `Ô ${i}` })), { name: "Ghi chú cuối" }]);
  const whole = s.deps.callTool;
  s.deps.callTool = async (name, args) => { const r = await whole(name, args); if (name === "coc_coc_inspect" && args.op === "inspect" && !args.query) { r.structuredContent.controls = r.structuredContent.controls.slice(0, 4); r.structuredContent.truncated = true; } return r; };
  assert.deepEqual((await on(s, "return await t.fill({'Ghi chú cuối':'x'})")).error ?? s.controls[4].value, "x");
});

test("khối lớn bọc nhiều nút tròn thì chữ của nó không thành nhãn", async () => {
  const dialog = { tag: "div", role: "dialog", text: "Chọn một", bounds: { x: 0, y: 0, width: 900, height: 900 } };
  const r = await on(page([dialog, { type: "radio", value: "checked" }, { type: "radio", value: "unchecked" }]), "return await t.form()");
  assert.match(r.value, /#1 \[radio\] = on\n#2 \[radio\] = off/);
});

test("máy nặng báo page_slow: ô chữ điền lại, công tắc chỉ đọc lại, cú bấm không lặp", async () => {
  const slow = (on, times = 1) => { let n = 0; return (st, name, args) => name === on && args.action !== "press" && n++ < times ? (on === "coc_coc_click" && (st.controls.find(c => c.selectorId === args.selector_id).value = "checked"), error("page_slow: chưa trả lời")) : undefined; };
  const text = page([{ name: "Tên" }], { fail: slow("coc_coc_fill") });
  assert.deepEqual((await on(text, "return await t.fill({'Tên':'An'})")).value, { "Tên": "An" });
  const toggle = page([{ name: "Ghim", type: "checkbox", value: "unchecked" }], { fail: slow("coc_coc_click") });
  assert.deepEqual((await on(toggle, "return await t.fill({'Ghim':true})")).value, { "Ghim": "on" });
  assert.equal(toggle.wrote().length, 1);
  const post = page([button("Lên lịch")], { fail: slow("coc_coc_click", 9) });
  setTimeout(() => { post.text = "Đã lên lịch"; }, 500);
  assert.deepEqual((await on(post, "return await t.click('Lên lịch',{waitText:'Đã lên lịch'})")).value, { clicked: "Lên lịch", saw: "Đã lên lịch" });
  const lost = page([button("Lên lịch")], { fail: slow("coc_coc_click", 9) });
  assert.match((await on(lost, "return await t.click('Lên lịch',{waitText:'Đã lên lịch', ms:0})")).error, /đã gửi cú bấm "Lên lịch" một lần, trang không trả lời.*Đọc lại trang trước khi bấm nữa/s);
  assert.equal(lost.wrote().length + post.wrote().length, 2);
});

test("t.fill dừng ngay ở ô hỏng, nói ô nào đã điền; cổng mật khẩu vẫn chặn", async () => {
  const s = page([{ name: "Họ tên" }, { name: "Mật khẩu", type: "password" }, { name: "Ghi chú" }]);
  const r = await on(s, "return await t.fill({'Họ tên':'An', 'Mật khẩu':'x', 'Ghi chú':'y'})");
  assert.equal(r.ok, false);
  assert.match(r.error, /dừng ở ô Mật khẩu: .*CREDENTIAL_BLOCKED.*Đã điền trước đó: Họ tên\./s);
  assert.equal(s.controls[2].value, "");
  const none = await on(page(POST()), "return await t.fill({'Giá bán':'5'},{ms:0})");
  assert.match(none.error, /không thấy "Giá bán"\. Ô đang có: Nội dung bài viết \| Ngày đăng \| Giờ .*Chưa điền ô nào/s);
});

test("t.fill đọc lại mọi ô: trang tự sửa ô khác thì báo, trang chỉ đổi cách viết số thì thôi", async () => {
  const fields = () => [{ name: "Số lượng" }, { name: "Thành tiền" }];
  const r = await on(page(fields(), { onChange: (st, c) => { if (c.name === "Thành tiền") st.controls[0].value = "1"; } }), "return await t.fill({'Số lượng':'3','Thành tiền':'45000000'})");
  assert.match(r.error, /đọc lại thấy khác: Số lượng đang là "1"/);
  const mask = await on(page(fields(), { onChange: (_, c) => { if (c.name === "Thành tiền") c.value = "45.000.000"; } }), "return await t.fill({'Thành tiền':'45000000'})");
  assert.deepEqual(mask.value, { "Thành tiền": "45.000.000" });
});

test("t.fill so ngày theo đúng ngày và tháng, trang viết kiểu nào cũng được", async () => {
  const shows = async (typed, becomes) => (await on(page([{ name: "Ngày" }], { onLeave: st => { st.controls[0].value = becomes; } }), `return await t.fill({'Ngày':'${typed}'})`)).ok;
  for (const becomes of ["5/1/2027", "05-01-2027", "2027-01-05", "5 Tháng 1, 2027", "Thứ Ba, 5 tháng 1 năm 2027", "5 January, 2027", "Jan 5, 2027", "05/01/2027 00:00"]) assert.equal(await shows("5/1/2027", becomes), true, becomes);
  for (const becomes of ["1/5/2027", "May 1, 2027", "5 Tháng 1, 2026", "6/1/2027", ""]) assert.equal(await shows("5/1/2027", becomes), false, becomes);
  assert.equal(await shows("7:05", "07 : 05"), true);
  assert.equal(await shows("5/1/2027 19:30", "05/01/2027 7:30"), false);
});

test("nhãn trùng: từ chối và chỉ cách ghi rõ; #2 trỏ đúng ô thứ hai", async () => {
  const s = page([{ name: "Số lượng" }, { name: "Số lượng" }, button("Xóa"), button("Xóa", { bounds: { x: 300, y: 80, width: 40, height: 20 } })]);
  assert.match((await on(s, "return await t.fill({'Số lượng':'3'})")).error, /có 2 chỗ cùng tên "Số lượng".*"Số lượng#2"/s);
  assert.match((await on(s, "return await t.click('Xóa')")).error, /có 2 chỗ cùng tên "Xóa"/);
  assert.equal(s.wrote().length, 0);
  assert.equal((await on(s, "return await t.fill({'Số lượng#2':'8'})")).ok, true);
  assert.deepEqual(s.controls.slice(0, 2).map(c => c.value), ["", "8"]);
});

test("t.click chỉ bấm nút đúng cả nhãn: Đăng không trúng Đăng xuất, thiếu nút thì kể các nút đang có", async () => {
  const s = page([button("Đăng xuất"), button("Đăng ký")]);
  const r = await on(s, "return await t.click('Đăng',{within:0})");
  assert.match(r.error, /không thấy "Đăng"\. Nút đang có: Đăng xuất \| Đăng ký\./);
  assert.equal(s.wrote().length, 0);
});

test("nút lồng nhau cùng chữ là một nút; nút khóa thì chờ mở rồi mới bấm", async () => {
  const s = page([{ tag: "div", role: "button", name: "Lên lịch", bounds: { x: 0, y: 0, width: 120, height: 40 } }, { tag: "span", role: "button", text: "Lên lịch", bounds: { x: 10, y: 8, width: 90, height: 20 } }, button("Tiếp", { disabled: true, bounds: { x: 0, y: 200, width: 90, height: 20 } })]);
  assert.equal((await on(s, "return await t.click('Lên lịch')")).ok, true);
  assert.deepEqual(s.wrote().map(c => c.args.selector_id), ["s1"]);
  setTimeout(() => { s.controls[2].disabled = false; }, 700);
  assert.equal((await on(s, "return await t.click('Tiếp')")).ok, true);
  s.controls[2].disabled = true;
  assert.match((await on(s, "return await t.click('Tiếp',{within:0})")).error, /đang bị khóa/);
});

test("t.click chờ chữ: chữ có sẵn từ trước không được tính, bấm đúng một lần dù chờ không thấy", async () => {
  const s = page(POST(), { onClick: st => { setTimeout(() => { st.text = "Soạn bài\nĐã lên lịch bài LH-9"; }, 300); } });
  const done = await on(s, "return await t.click('Lên lịch',{waitText:'Đã lên lịch'})");
  assert.deepEqual(done.value, { clicked: "Lên lịch", saw: "Đã lên lịch bài LH-9" });
  const stale = page(POST()); stale.text = "Đã lên lịch bài LH-1";
  const r = await on(stale, "return await t.click('Lên lịch',{waitText:'Đã lên lịch', ms:600})");
  assert.match(r.error, /đã bấm "Lên lịch" một lần.*vẫn như trước khi bấm.*Đọc lại trang trước khi bấm nữa/s);
  assert.equal(stale.wrote().length, 1);
});

test("thông báo và lỗi biểu mẫu sau cú bấm về tới AI, cả khi chữ chờ không hiện", async () => {
  const s = page(POST(), { onClick: () => ({ clicked: true, thong_bao: [{ text: "Thiếu ngày đăng", kind: "loi" }], loi_form: { loi: ["Chọn ngày"] } }) });
  assert.deepEqual((await on(s, "return await t.click('Lên lịch')")).value, { clicked: "Lên lịch", thong_bao: ["Thiếu ngày đăng"], loi_form: { loi: ["Chọn ngày"] } });
  assert.match((await on(s, "return await t.click('Lên lịch',{waitText:'xong', ms:0})")).error, /Trang báo: Thiếu ngày đăng\. Lỗi biểu mẫu: \["Chọn ngày"\]/);
});

test("t.upload: xong thì nói tên tệp, không được thì nói thư mục nào được và làm gì tiếp", async () => {
  const ok = await on(page([], { upload: () => ({ ok: true, fileName: "anh.png", size: 9, previewCount: 1 }) }), "return await t.upload('C:/x/anh.png')");
  assert.deepEqual(ok.value, { uploaded: "anh.png", size: 9, previews: 1 });
  const no = await on(page([], { upload: () => explainFolder({ ok: false, error: "path_not_allowed" }) }), "return await t.upload('D:/anh.png')");
  assert.ok(no.error.includes(`path_not_allowed. The path must be inside ${mediaFolderNames()}: copy the file there first.`), no.error);
  const unsure = await on(page([], { upload: () => ({ ok: false, error: "preview_not_seen" }) }), "return await t.upload('C:/x/anh.png')");
  assert.match(unsure.error, /đọc lại trang trước khi tải lần nữa/);
});

test("openTab giữ tab mở và câu trả lời nói rõ; t.close() thì thôi nhắc; dừng giữa chừng tab vẫn còn", async () => {
  const s = page(POST());
  const kept = await on(s, "return t.tabId");
  assert.deepEqual([kept.value, kept.openTabs, s.open.size], [7, [7], 1]);
  assert.match(renderRun(kept, { room: 5000 }).text, /\[tab still open\] useTab\(7\)/);
  const again = await runCodeScript({ code: "const t = useTab(7,'b1'); await t.fill({'Giờ':'19'}); return await t.close()", timeoutMs: 20_000 }, s.deps);
  assert.deepEqual([again.value, again.openTabs, s.open.size], [{ closed: true }, undefined, 0]);
  const closed = await on(s, "await t.close(); return 1");
  assert.equal(closed.openTabs, undefined);
  const failed = await on(s, "throw new Error('hỏng')");
  assert.deepEqual([failed.ok, failed.openTabs, s.open.size], [false, [7], 1]);
});

test("t.read() trả chuỗi mà .text vẫn đọc được; in mã nguồn một lệnh của t thì ra cách dùng", async () => {
  const s = page(POST());
  const r = await on(s, "const p = await t.read(); return [typeof p, p.text, (await t.readAll())?.text?.length, Object.keys(p).length === p.length, JSON.stringify({p})]");
  assert.deepEqual(r.value, ["string", "Soạn bài", 8, true, '{"p":"Soạn bài"}']);
  const told = (await on(s, "return Object.fromEntries(Object.keys(t).filter(k => typeof t[k] === 'function').map(k => [k, String(t[k])]))")).value;
  for (const [name, doc] of Object.entries(told)) assert.ok(doc.startsWith(`t.${name}(`) && doc.length < 260, `${name}: ${doc}`);
  assert.ok(told.upload.includes(mediaFolderNames()));
});

test("quên await: lời hứa nằm trong giá trị trả về được chờ xong, lỗi của nó làm script hỏng", async () => {
  const s = page(POST());
  const r = await on(s, "return { bieu_mau: t.form('Giờ'), hai: [t.read(), 2] }");
  assert.match(r.value.bieu_mau, /Giờ \[text\]/);
  assert.deepEqual(r.value.hai, ["Soạn bài", 2]);
  const bad = await on(s, "return { xong: t.click('Không có',{within:0}) }");
  assert.match(bad.error, /không thấy "Không có"/);
});

test("chữ gọn cho AI: khối trang thành một dòng, ô trống và mức rủi ro bỏ đi, chữ và mã điều khiển còn đủ", () => {
  const block = { title: "Trang thử", url: "http://thu.vn/soan", readyState: "complete", visibilityState: "visible", scroll: { x: 0, y: 0, maxX: 0, maxY: 2400 }, viewport: { width: 1280, height: 800 } };
  const control = { selectorId: "nhd-1-2", tag: "input", role: "", type: "text", name: "Giờ", text: "", value: "19", href: null, disabled: false, checked: null, bounds: { x: 10.4, y: 20.6, width: 200, height: 30 } };
  const value = { page: block, risk: { level: "low", taskAuthorizationRequired: false }, taskAuthorization: null, controls: [control] };
  const shown = renderValue(value, 5000).text;
  assert.match(shown, /page: Trang thử \| http:\/\/thu\.vn\/soan \| scroll 0\/2400/);
  assert.match(shown, /nhd-1-2/);
  assert.match(shown, /10,21 200x30/);
  assert.doesNotMatch(shown, /risk|taskAuthorization|readyState|disabled|href/);
  assert.ok(shown.length < JSON.stringify(value).length / 2);
  const warned = renderValue({ page: { ...block, readyState: "loading", viewportCollapsed: true }, risk: { level: "high" } }, 5000).text;
  assert.match(warned, /loading \| viewport collapsed/);
  assert.match(warned, /high/, "rủi ro không phải mẫu mặc định thì vẫn nói");
});

test("thư mục tải ảnh: nêu trong hướng dẫn và trong lỗi; kết quả khác giữ nguyên", () => {
  const old = { roots: process.env.NHD_UPLOAD_ALLOWED_ROOTS, home: process.env.USERPROFILE };
  try {
    delete process.env.NHD_UPLOAD_ALLOWED_ROOTS;
    process.env.USERPROFILE = join(tmpdir(), "nha");
    const folders = ["Downloads", "Videos"].map(n => join(tmpdir(), "nha", n));
    assert.deepEqual(mediaFolders(), folders);
    const told = explainFolder({ ok: false, error: "path_not_allowed" });
    assert.equal(told.nextStep, `The path must be inside ${folders.join(" or ")}: copy the file there first.`);
    for (const other of [{ ok: true }, { ok: false, error: "file_too_big" }, null]) assert.equal(explainFolder(other), other);
    for (const name of ["coc_coc_upload_file", "coc_coc_save_image"]) assert.ok(compactToolHelp({ name, inputSchema: {} }).includes(folders[0]), name);
    process.env.NHD_UPLOAD_ALLOWED_ROOTS = homedir();
    assert.deepEqual(mediaFolders(), [homedir()]);
  } finally {
    for (const [name, value] of [["NHD_UPLOAD_ALLOWED_ROOTS", old.roots], ["USERPROFILE", old.home]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});
