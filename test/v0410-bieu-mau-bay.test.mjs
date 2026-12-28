// 0.41.0: các trang gài bẫy cho t.fill và t.click. Mỗi bài là một ca đã làm sai thật trên Chrome ngày 24/12/2026: bấm nhầm nút cùng tên,
// điền nhầm ô có tên gần giống, hoặc báo đã điền đúng trong khi trang giữ giá trị khác. Cùng các ca đó trên trang HTML thật: bộ "bay-bieu-mau".
import assert from "node:assert/strict";
import test from "node:test";
import { runCodeScript } from "../dist/code-run.js";

/** Máy chủ thật đổi tên trường cho khớp tham số trước khi trả vào script (src/param-names.ts). */
const NAMES = new Map([["selectorId", "selector_id"], ["tabId", "tab_id"]]);
const error = text => ({ isError: true, content: [{ type: "text", text }] });
const box = (x, y, width = 200, height = 30) => ({ x, y, width, height });
const button = (name, more) => ({ tag: "button", type: "submit", name: "", text: name, ...more });
const field = (name, more) => ({ tag: "input", type: "text", name, ...more });

/** Trang giả trả lời như tiện ích Chrome: danh sách cắt ở `cut`, coc_coc_fill trả lại chữ ô đang giữ, ô chọn so mã trước rồi mới so chữ. */
function page(list, { cut = 500, keep = (_, text) => text, onClick, fail, text = "Trang", url = "http://thu.vn/a" } = {}) {
  let id = 0;
  const make = (c, i) => ({ selectorId: `s${id++}`, tag: "div", role: "", type: "", name: "", text: "", value: "", disabled: false, contentEditable: false, bounds: box(10, 40 * i), ...c });
  const state = { controls: list.map(make), clicked: [], wrote: [], text, url, add: (c, at = state.controls.length) => state.controls.splice(at, 0, make(c, 90 + at)) };
  const find = key => state.controls.find(c => c.selectorId === key), title = c => c.name || c.text;
  const reply = {
    coc_coc_tab: a => a.action === "open" ? { tab_id: 7 } : { ok: true },
    coc_coc_inspect: a => {
      if (a.op !== "inspect") return { page: { url: state.url }, text: state.text, totalChars: state.text.length };
      const all = state.controls.filter(c => !a.query || `${c.name} ${c.text} ${c.value}`.toLowerCase().includes(a.query.toLowerCase()));
      return { page: { title: "Trang", url: state.url }, controls: all.slice(0, cut).map(({ options: _, ...c }) => ({ ...c })), total: all.length, truncated: !a.query && all.length > cut };
    },
    coc_coc_fill: a => { const c = find(a.selector_id); c.value = keep(c, a.text); state.wrote.push(title(c)); state.onFill?.(c); return { ok: true, value: c.value, verified: c.value === a.text }; },
    coc_coc_edit_text: a => { const c = find(a.selector_id); c.text = a.text; state.wrote.push(title(c)); return { verified: true }; },
    coc_coc_click: a => { const c = find(a.selector_id); state.clicked.push(title(c)); if (/^(un)?checked$/.test(c.value)) c.value = c.value === "checked" ? "unchecked" : "checked"; return onClick?.(state, c) ?? { ok: true }; },
    coc_coc_action: a => {
      if (a.action === "press") return { ok: true };
      const c = find(a.selector_id); state.wrote.push(title(c));
      if (a.action === "type") { const [, h, m, half] = /^(\d+) : (\d+)(.*)$/.exec(c.text); c.text = a.x_ratio < 0.5 ? `${a.value} : ${m}${half}` : `${h} : ${a.value}${half}`; return { ok: true }; }
      if (c.type === "custom-select") { const o = c.options.find(x => x.toLowerCase().includes(a.value.toLowerCase())); if (!o) return error("page_slow: option_not_found"); c.value = o; return { ok: true, chosen: o, displayed: o, verified: true }; }
      const o = c.options.find(x => x[0] === a.value) ?? c.options.find(x => x[1].toLowerCase() === a.value.trim().toLowerCase());
      if (!o) return error(`page_slow: option_not_found: "${a.value}"`);
      c.value = o[0]; state.onFill?.(c); return { ok: true, value: o[0], selectedText: o[1] };
    },
  };
  state.deps = { checkTool: async () => null, paramNames: () => NAMES, callTool: async (name, args) => { const r = fail?.(state, name, args) ?? reply[name](args); return r.isError ? r : { structuredContent: r, content: [] }; } };
  return state;
}
const on = (state, body) => runCodeScript({ code: `const t = await openTab('http://thu.vn/a', {browser:'b1'}); ${body}`, timeoutMs: 20_000 }, state.deps);
const dialog = (text = "") => ({ role: "dialog", text, bounds: box(100, 100, 400, 200) });

test("nút cùng tên mà một chỗ đang khóa: không tự bấm chỗ còn lại, ghi #2 thì chờ đúng nút đó mở", async () => {
  const s = page([button("Lưu"), dialog("Sửa bài"), button("Lưu", { disabled: true, bounds: box(120, 200, 60, 30), id: 2 })], { onClick: (st, c) => { st.which = c.id ?? 1; } });
  assert.match((await on(s, "return await t.click('Lưu')")).error, /có 2 chỗ cùng tên "Lưu": "Lưu#1" \(nút, x 10 y 0\), "Lưu#2" \(nút, đang khóa, trong hộp thoại, x 120 y 200\)/);
  assert.deepEqual(s.clicked, []);
  setTimeout(() => { s.controls[2].disabled = false; }, 500);
  assert.equal((await on(s, "return await t.click('Lưu#2')")).ok, true);
  assert.equal(s.which, 2);
  const form = page([field("Ngày", { disabled: true }), field("Ngày")]);
  assert.match((await on(form, "return await t.fill({'Ngày':'1/2/2027'},{ms:0})")).error, /có 2 chỗ cùng tên "Ngày".*đang khóa/);
  assert.deepEqual(form.wrote, []);
});

test("trang dài hơn danh sách: thấy cả nút cùng tên trong hộp thoại ở cuối trang; t.form nói là chưa đủ", async () => {
  const s = page([button("Xóa"), field("Tìm kiếm"), ...Array.from({ length: 6 }, (_, i) => button(`Bài ${i}`)), dialog("Xóa nháp?"), button("Xóa", { bounds: box(120, 200, 60, 30) }), field("Tìm kiếm", { bounds: box(120, 150) })], { cut: 5 });
  assert.match((await on(s, "return await t.click('Xóa',{within:0})")).error, /có 2 chỗ cùng tên "Xóa"/);
  assert.match((await on(s, "return await t.fill({'Tìm kiếm':'tủ'},{ms:0})")).error, /có 2 chỗ cùng tên "Tìm kiếm"/);
  assert.deepEqual([s.clicked, s.wrote], [[], []]);
  assert.match((await on(s, "return await t.form()")).value, /Not all: first 5 of 11\+ controls/);
});

test("nhãn chỉ gần giống thì không điền: chờ đúng ô hiện ra, không có thì kể ô gần giống trước", async () => {
  const late = page([field("Ngày sinh")]);
  setTimeout(() => late.add(field("Ngày")), 700);
  assert.deepEqual((await on(late, "return await t.fill({'Ngày':'26/12/2026'})")).value, { "Ngày": "26/12/2026" });
  assert.deepEqual(late.wrote, ["Ngày"]);
  const none = page([field("Mã"), field("Thời gian giao"), field("Ngày đăng ký")]);
  for (const label of ["Giá", "Ngày đăng", "Thời gian"]) assert.match((await on(none, `return await t.fill({'${label}':'5'},{ms:0})`)).error, new RegExp(`không thấy "${label}"\\. Ô đang có: .*Chưa điền ô nào`));
  assert.match((await on(none, "return await t.fill({'Ngày đăng':'5'},{ms:0})")).error, /Ô đang có: Ngày đăng ký \| Mã/);
  assert.deepEqual(none.wrote, []);
  assert.deepEqual((await on(none, "return await t.fill({'Ngày đăng…':'5/1/2027'})")).value, { "Ngày đăng ký": "5/1/2027" });
});

test("dấu tiếng Việt: Hủy không phải Huy, Đóng không phải Dòng; Xoá với Xóa là một; viết không dấu thì phải có đúng một chỗ", async () => {
  const s = page([button("Huy"), button("Dòng"), button("Bán"), button("Bạn"), button("Xoá"), button("Lên lịch")]);
  for (const label of ["Hủy", "Đóng"]) assert.match((await on(s, `return await t.click('${label}',{within:0})`)).error, new RegExp(`không thấy "${label}"`));
  assert.match((await on(s, "return await t.click('ban',{within:0})")).error, /"ban#1" \("Bán", nút.*"ban#2" \("Bạn", nút/);
  assert.deepEqual(s.clicked, []);
  for (const label of ["Bạn", "Xóa", "len lich"]) assert.equal((await on(s, `return await t.click('${label}')`)).ok, true, label);
  assert.deepEqual(s.clicked, ["Bạn", "Xoá", "Lên lịch"]);
});

test("ô của hộp thoại nằm đè lên ô soạn bài, ô trong khung: t.form kể đủ, và #1 của t.form cũng là #1 của t.fill", async () => {
  const editor = { role: "textbox", name: "Nội dung bài", contentEditable: true, bounds: box(0, 0, 900, 500) };
  const s = page([editor, { tag: "a", name: "Liên kết", contentEditable: true, bounds: box(10, 10, 50, 20) }, field("dd/mm/yyyy", { bounds: box(100, 100) }), dialog(), field("dd/mm/yyyy", { bounds: box(110, 150) }), field("Giờ hẹn", { bounds: box(110, 190) })]);
  assert.match((await on(s, "return await t.form()")).value, /Fields:\nNội dung bài \[rich text\] = ""\ndd\/mm\/yyyy#1 \[text\] = ""\ndd\/mm\/yyyy#2 \[text\] = ""\nGiờ hẹn \[text\] = ""\nButtons/);
  await on(s, "return await t.fill({'dd/mm/yyyy#2':'1/2/2027'})");
  assert.deepEqual(s.controls.map(c => c.value), ["", "", "", "", "1/2/2027", ""]);
  const select = page([{ type: "custom-select", role: "combobox", name: "Tỉnh", bounds: box(0, 0) }, { ...field(""), role: "combobox", bounds: box(5, 5, 100, 20) }]);
  assert.match((await on(select, "return await t.form()")).value, /Fields:\nTỉnh \[select\] = ""\nButtons/, "ô gõ bên trong ô chọn không phải ô riêng");
});

test("nhãn #2: trang chen thêm ô sau khi điền ô đầu thì dừng, không gõ vào ô mới", async () => {
  const s = page([{ tag: "select", text: "Cá nhân Công ty", options: [["cn", "Cá nhân"], ["cty", "Công ty"]] }, field(""), field("")]);
  s.onFill = c => { if (c.value === "cty") s.add(field(""), 1); };
  const r = await on(s, "return await t.fill({'#1':'Công ty','#2':'An Phát','#3':'Hà Nội'})");
  assert.match(r.error, /dừng ở ô #2: trang vừa thêm hoặc bớt ô.*Gọi t\.form\(\) lại.*Đã điền trước đó: #1/);
  assert.deepEqual(s.controls.map(c => c.value), ["cty", "", "", ""]);
});

test("trang giữ giá trị khác thì không được báo đã điền; chỉ đổi cách viết thì được", async () => {
  const check = async (typed, kept, name = "Ô") => (await on(page([field(name)], { keep: () => kept }), `return await t.fill({'${name}':${JSON.stringify(typed)}})`)).ok;
  for (const [typed, kept] of [["2,5", "25"], [2.5, "25"], ["500000", "5.000,00"], ["0605123456", "605123456"], ["-5", "5"], ["100", "1,00"], ["5", "5 triệu"], ["1.500", "1,5"], ["09:15", "09:15 PM"], ["Tủ bếp Đà Nẵng", "Tu bep Da Nang"], ["12/5/2026", "Dec 5, 2026"], ["0", ""]])
    assert.equal(await check(typed, kept), false, `${typed} → ${kept}`);
  for (const [typed, kept] of [["1500000", "1.500.000 đ"], ["500000", "500.000,00"], [2.5, "2,50"], ["0605123456", "0605 123 456"], ["0605123456", "+84 605 123 456"], ["19:30", "7:30 PM"], ["3", "3 cái"], ["5", "05"], ["Tủ bếp", "TỦ BẾP"], ["123456789012", "1234 5678 9012"]])
    assert.equal(await check(typed, kept), true, `${typed} → ${kept}`);
  assert.equal(await check("12/5/2026", "Dec 5, 2026", "mm/dd/yyyy"), true, "ô ghi mm/dd/yyyy thì tháng đứng trước");
});

test("bài dài bị trang cắt bớt hay mất chỗ xuống dòng thì báo ngay, giữ nguyên văn thì qua", async () => {
  const write = (length, keep) => on(page([{ tag: "textarea", type: "textarea", name: "Bài" }], { keep }), `return await t.fill({'Bài':'Tủ bếp gỗ.\\n'.repeat(${length / 11})})`);
  assert.match((await write(990, (_, x) => x.slice(0, 600))).error, /gửi 990 ký tự, ô còn 600\. Đọc lại ô này/);
  assert.match((await write(22, (_, x) => x.replace(/\n/g, " "))).error, /mất chỗ xuống dòng/);
  assert.equal((await write(990, (_, x) => x)).ok, true);
});

test("ô chọn: chữ của mục được ưu tiên hơn mã, vẫn nhận mã; câu trả lời ghi chữ của mục", async () => {
  const month = page([{ tag: "select", name: "Tháng", text: "1 2 3", options: [["0", "1"], ["1", "2"], ["2", "3"]] }]);
  assert.deepEqual((await on(month, "return await t.fill({'Tháng':1})")).value, { "Tháng": "1" });
  assert.equal(month.controls[0].value, "0");
  assert.match((await on(month, "return await t.form()")).value, /Tháng \[select of: 1 2 3\] = code 0\n/, "mã 0 là tháng 1: phải ghi rõ là mã");
  const type = page([{ tag: "select", name: "Loại", text: "Cá nhân Công ty", options: [["cn", "Cá nhân"], ["cty", "Công ty"]] }]);
  assert.deepEqual((await on(type, "return await t.fill({'Loại':'cty'})")).value, { "Loại": "Công ty" });
  // Danh sách dài: inspect chỉ đưa 500 ký tự đầu nên không thấy "150", và mã "150" lại là mục "151".
  const options = Array.from({ length: 200 }, (_, i) => [String(i), String(i + 1)]), long = page([{ tag: "select", name: "Lô", text: options.map(o => o[1]).join(" ").slice(0, 500), options }]);
  assert.deepEqual((await on(long, "return await t.fill({'Lô':150})")).value, { "Lô": "150" });
  assert.deepEqual((await on(long, "return await t.fill({'Lô':0})")).value, { "Lô": "1" }, "không mục nào ghi 0 thì 0 là mã");
});

test("ô chọn tự vẽ: chữ xin chỉ nằm trong tên mục thì báo mục đã chọn, không coi là đúng", async () => {
  const s = page([{ type: "custom-select", role: "combobox", name: "Tỉnh", options: ["Hà Nam", "Hà Nội", "Nghệ An"] }]);
  assert.match((await on(s, "return await t.fill({'Tỉnh':'Nam'})")).error, /trang chọn mục "Hà Nam" chứ không phải "Nam"\. Đúng ý thì ghi nguyên chữ của mục\. Đọc lại ô này/);
  assert.deepEqual((await on(s, "return await t.fill({'Tỉnh':'Hà Nội'})")).value, { "Tỉnh": "Hà Nội" });
});

test("trang tự thêm dòng cùng nhãn: ô vừa điền vẫn được nhận ra; nhãn có #N mà số ô cùng tên đổi thì nói ra", async () => {
  const order = page([field("Tên hàng")]);
  order.onFill = () => { if (order.controls.length === 1) order.add(field("Tên hàng")); };
  assert.deepEqual((await on(order, "return await t.fill({'Tên hàng':'Tủ bếp'})")).value, { "Tên hàng": "Tủ bếp" });
  const s = page([field("Ngày"), field("Ngày")]);
  s.onFill = () => { if (s.controls.length === 2) s.add(field("Ngày"), 1); };
  assert.match((await on(s, "return await t.fill({'Ngày#1':'1/2/2027','Ngày#2':'3/2/2027'})")).value.goi_y, /^Ngày: lúc đầu có 2 ô cùng tên, nay có 3, nên có thể đã điền vào ô khác\. Xem lại bằng t\.form\(\)\.$/);
});

test("giá trị thiếu hay sai loại: từ chối trước khi đụng vào trang", async () => {
  const s = page([field("Giá", { value: "500000" }), field("Tên")]);
  for (const bad of ["undefined", "null", "NaN", "{a:1}", "new Date()"]) assert.match((await on(s, `return await t.fill({'Tên':'An','Giá':${bad}})`)).error, /giá trị của "Giá" là .*Chưa điền ô nào/, bad);
  assert.match((await on(s, "return await t.fill({'Giá':true})")).error, /không nhận true hay false/);
  assert.deepEqual([s.wrote, s.controls[0].value], [[], "500000"]);
  assert.deepEqual((await on(s, "return await t.fill({'Giá':''})")).value, { "Giá": "" });
});

test("trang trả lại giá trị cũ sau nửa giây thì t.fill thấy", async () => {
  const s = page([field("Tên", { value: "Cũ" })]);
  s.onFill = c => setTimeout(() => { c.value = "Cũ"; }, 600);
  assert.match((await on(s, "return await t.fill({'Tên':'Mới'})")).error, /Tên đang là "Cũ"/);
});

test("ô giờ kiểu 12 tiếng: gõ giờ theo mặt đồng hồ, sai buổi thì báo", async () => {
  const time = half => page([{ role: "application", text: `08 : 00 ${half}` }]);
  assert.deepEqual((await on(time("PM"), "return await t.fill({'Giờ':'21:15'})")).value, { "Giờ": "09:15 PM" });
  assert.match((await on(time("AM"), "return await t.fill({'Giờ':'21:15'})")).error, /Giờ đang là "09:15 AM"/);
});

test("ô gợi ý: chữ mới gõ mà chưa chọn mục thì câu trả lời nói rõ", async () => {
  const s = page([field("Vị trí", { role: "combobox" }), { tag: "li", role: "option", text: "Hà Nội" }]);
  assert.match((await on(s, "return await t.fill({'Vị trí':'Hà Nội'})")).value.goi_y, /Vị trí: mới gõ chữ, chưa chọn mục nào.*Hà Nội/);
});

test("waitText: đổi tham số địa chỉ, đồng hồ nhảy số không tính là xong; dòng mới, giờ hẹn đổi, số đếm tăng, thông báo nhanh thì tính", async () => {
  const clock = plus => new Date(Date.now() + plus * 60_000).toTimeString().slice(0, 5);
  const press = async (before, after, options = {}) => {
    const s = page([button("Lên lịch")], { text: before, onClick: st => { st.text = after; if (options.url) st.url = options.url; return options.toast ? { ok: true, thong_bao: [{ text: options.toast }] } : undefined; } });
    const r = await on(s, "return await t.click('Lên lịch',{waitText:'Đã lên lịch', ms:600})");
    assert.deepEqual(s.clicked, ["Lên lịch"]);
    assert.ok(r.ok || /một lần/.test(r.error) && (before === after ? /vẫn như trước khi bấm/ : /chỉ nhảy số thành|vẫn như trước khi bấm/).test(r.error), r.error);
    return r.ok && r.value.saw;
  };
  assert.equal(await press("Đã lên lịch", "Đã lên lịch\nBạn chắc chứ?", { url: "http://thu.vn/a?hoi=1" }), false);
  assert.equal(await press("Đã lên lịch 1 phút trước", "Đã lên lịch 2 phút trước"), false);
  assert.equal(await press(`Đã lên lịch lúc ${clock(-1)}`, `Đã lên lịch lúc ${clock(0)}`), false);
  assert.equal(await press(`Đã lên lịch lúc ${clock(120)}`, `Đã lên lịch lúc ${clock(240)}`), `Đã lên lịch lúc ${clock(240)}`);
  assert.equal(await press("Đã lên lịch 26 tháng 12", "Đã lên lịch 27 tháng 12"), "Đã lên lịch 27 tháng 12");
  assert.equal(await press("Đã lên lịch (12)", "Đã lên lịch (13)"), "Đã lên lịch (13)");
  assert.equal(await press("Bài A\nĐã lên lịch", "Bài A\nĐã lên lịch\nBài B\nĐã lên lịch"), "Đã lên lịch\nĐã lên lịch");
  assert.equal(await press("Đã lên lịch", "Đã lên lịch", { url: "http://thu.vn/lich" }), "Đã lên lịch");
  assert.equal(await press("Trang", "Trang", { toast: "Đã lên lịch bài" }), "Đã lên lịch bài");
});

test("trang không trả lời: nói rõ có thể đã bấm, đã đổi; mã điều khiển hết hạn thì tìm lại và chỉ bấm một lần", async () => {
  const slow = (tool, times, text) => { let n = 0; return (_, name) => name === tool && n++ < times ? error(text) : undefined; };
  const quiet = page([button("Gửi báo giá")], { fail: slow("coc_coc_click", 9, "page_slow: no answer") });
  assert.match((await on(quiet, "return await t.click('Gửi báo giá')")).error, /đã gửi cú bấm "Gửi báo giá" một lần.*có thể đã được bấm\. Đọc lại trang trước khi bấm nữa/);
  const toggle = page([{ tag: "input", type: "checkbox", name: "Đặt lịch", value: "unchecked" }], { fail: slow("coc_coc_click", 9, "page_slow: no answer.") });
  const r = await on(toggle, "return await t.fill({'Đặt lịch':true})");
  assert.match(r.error, /Lệnh đã gửi, có thể ô đã đổi\. Đọc lại ô này/);
  assert.doesNotMatch(r.error, /Chưa điền ô nào/);
  const drawn = page([button("Lưu")], { fail: slow("coc_coc_click", 1, "page_slow: Cốc Cốc selector expired; inspect the tab again.") });
  assert.deepEqual((await on(drawn, "return await t.click('Lưu')")).value, { clicked: "Lưu" });
  assert.deepEqual(drawn.clicked, ["Lưu"]);
});

test("quên await t.fill rồi gọi t.click: từ chối, không bấm Lưu khi ô còn trống", async () => {
  const s = page([field("Tên"), button("Lưu")]);
  const r = await on(s, "const p = t.fill({'Tên':'An'}); try { await t.click('Lưu'); } catch (e) { await p; return e.message; }");
  assert.match(r.value, /t\.click được gọi khi t\.fill chưa xong.*await/);
  assert.deepEqual([s.clicked, s.controls[0].value], [[], "An"]);
});
