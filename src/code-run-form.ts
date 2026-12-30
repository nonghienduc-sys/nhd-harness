// 0.41.0: t.form(), t.fill(), t.click(), t.upload(): làm việc với biểu mẫu theo chữ hiện trên trang.
// Đo bằng Antigravity (24/12/2026): đặt lịch một bài trên trang thử tốn 10 đến 20 lượt AI. Mỗi ô phải inspect, dò selector_id, chọn
// đúng tool cho loại ô đó, rồi inspect lại vì cú bấm nào cũng làm selector_id hết hạn. Ở đây cả biểu mẫu nằm trong một script.
// Mọi thao tác vẫn là lệnh tool bình thường, nên cổng thanh toán, ô mật khẩu, chủ tab và bộ chặn tin nháp giữ nguyên.

import { mediaFolderNames } from "./media-folders.js";

/** Cách dùng từng lệnh của `t`: cho help('withTab'), và cho String(t.fill), vì AI hay in mã nguồn của lệnh ra để tự học. */
export const TAB_DOCS: Record<string, string> = {
  read: "t.read(maxChars=20000,{from}) returns the page text; what is typed in inputs is in t.form(), not here",
  readAll: "t.readAll() returns all of it",
  waitText: "t.waitText(text, ms=15000) returns the page text once it holds that text, else throws",
  scroll: "t.scroll(dy=800,{selector_id,dx,times,delay})",
  controls: "t.controls(query, limit=200) returns an array of {selector_id,tag,role,name,text,value}",
  inspect: "t.inspect(args) is coc_coc_inspect on this tab",
  form: "t.form(query?) returns text: a line per field, Label [kind] = \"value\" (switches on/off, long text start … end), then the buttons",
  fill: "t.fill({'Whole label':value,...}) fills text, rich text, dates, dropdowns (option text) and switches (true/false) in order, reads all back and throws on the first problem",
  upload: `t.upload(path) attaches an image or video from ${mediaFolderNames()}: copy the file there first`,
  click: "t.click('Button text',{waitText?, ms=15000}) clicks once and returns {clicked, thong_bao?, loi_form?, saw?}, saw = the new line with waitText; throws if that text never shows",
  close: "t.close({discard?}) closes the tab; discard:true also drops text not sent yet",
};

/**
 * Chạy trong vm context của code_run. Nhận callTool và wait, trả hàm gắn thêm lệnh biểu mẫu vào đối tượng `t` của withTab.
 * plainer: nhãn chỉ khác nhau ở ký hiệu trang trí hai đầu cũng là một. Chỉ bật cho cửa sổ ứng dụng; trên Chrome giữ nguyên cách khớp nhãn cũ.
 */
export const FORM_BOOTSTRAP = String.raw`((callTool, wait, { plainer = false } = {}) => (t) => {
  // Business Suite chèn ký tự không bề rộng vào nhãn nút ("Hủy\u200b"), phải bỏ thì nhãn mới khớp.
  const clean = (s) => String(s ?? "").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const raw = (s) => clean(s).toLowerCase().normalize("NFC");
  /** Giữ dấu tiếng Việt: "Đóng" khác "Dòng", "Hủy" khác "Huy". Riêng dấu thanh dời về cuối chữ, để "Xóa" và "Xoá" là một. */
  const plain = (s) => raw(s).normalize("NFD").replace(/[a-z\u0300-\u036f]+/g, (w) => w.replace(/[\u0300\u0301\u0303\u0309\u0323]/g, "") + (w.match(/[\u0300\u0301\u0303\u0309\u0323]/g) || []).join(""));
  const fold = (s) => plain(s).replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const TAIL = /[\s:*…]+$/, CUT = /…\s*$/;
  const key = (s) => plain(clean(s).replace(TAIL, ""));
  /** "＋ Thêm phiếu", "🗑 Xóa", "Lưu ✓" bỏ ký hiệu hai đầu. Phần còn lại phải là chữ, để "-5" không thành "5". */
  const core = (s) => { const one = raw(s).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""); return plainer && /^\p{L}.*\p{L}/u.test(one) ? plain(one) : ""; };
  /** Cắt chữ mà không để lại nửa biểu tượng cảm xúc. */
  const piece = (s, from, to) => s.slice(from, to).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "");
  const short = (s, n = 80) => { const one = clean(s); return one.length > n ? piece(one, 0, n) + "…" : one; };
  /** Chữ dài trong ô: AI đối chiếu cả câu đầu lẫn câu cuối của bài, nên giữ hai đầu. Ở cửa sổ ứng dụng còn giữ chỗ xuống dòng: thiếu nó AI phải đọc lại lần nữa mới biết chữ đã vào đủ dòng. */
  const ends = (s) => { const one = plainer ? String(s ?? "").split(/\r\n?|\n/).map(clean).join("\n").trim() : clean(s); return one.length > 110 ? piece(one, 0, 60) + " … " + piece(one, -40) : one; };
  const msg = (e) => String(e && e.message || e);
  /** Lỗi xảy ra sau khi đã gửi lệnh ghi: ô có thể đã đổi. */
  const touched = (text) => Object.assign(new Error(text), { touched: true });

  // Loại điều khiển, theo những gì coc_coc_inspect trả về.
  const isToggle = (c) => /^(checkbox|radio)$/.test(c.type) || /^(switch|checkbox|radio)$/.test(c.role);
  const isButton = (c) => c.tag === "button" || (c.tag === "input" && /^(submit|button|image|reset)$/.test(c.type));
  // Ô soạn bài của Facebook cũng mang role combobox, nên soạn được thì không phải ô chọn.
  const isSelect = (c) => !c.contentEditable && (c.tag === "select" || c.type === "custom-select" || (c.role === "combobox" && !/^(input|textarea)$/.test(c.tag)));
  /** Ô giờ của Business Suite: một khối role=application chữ "09 : 15", hai ô số bên trong không hiện ra khi inspect. */
  const isTime = (c) => c.role === "application" && /^\d{1,2} ?: ?\d\d( ?([ap]m|sa|ch))?$/i.test(clean(c.text));
  const isField = (c) => !isButton(c) && (isToggle(c) || isSelect(c) || isTime(c) || c.contentEditable || /^(textarea|input)$/.test(c.tag) || /^(textbox|searchbox|spinbutton)$/.test(c.role));
  const isClickable = (c) => isButton(c) || isToggle(c) || isSelect(c) || /^(a|summary)$/.test(c.tag) || /^(button|link|tab|option|menuitem\w*|treeitem|gridcell)$/.test(c.role);
  const kind = (c) => isToggle(c) ? c.role || c.type : isTime(c) ? "time" : isSelect(c) ? "select" + (c.options ? " of: " + short(c.options.join(" | "), 160) : c.tag === "select" && c.text ? " of: " + short(c.text, 120) : "") : c.contentEditable ? "rich text" : c.type === "date-picker" ? "date" : c.tag === "textarea" ? "long text" : c.type || "text";
  const shown = (c) => isToggle(c) ? (c.value === "checked" ? "on" : c.value === "unchecked" ? "off" : "?") : isTime(c) ? clean(c.text).replace(/ ?: ?/, ":") : c.contentEditable ? c.text : c.value || (isSelect(c) && c.tag !== "select" ? c.text : "");
  const labelsOf = (c, click) => [c.name, ...(c.alts || []), (click ? !isField(c) || c.made : isToggle(c)) ? c.text : "", isButton(c) ? c.value : "", isTime(c) ? "time" : ""].filter((l) => key(l));
  const nameOf = (c) => clean(c.name) || clean(c.text) || clean(c.value);

  // Cùng một nhãn hay hiện ở cả phần tử ngoài lẫn trong: soạn thảo lấy phần ngoài, bấm lấy phần trong vì cú bấm tự nổi lên trên.
  const inside = (a, b) => {
    const p = a.bounds, q = b.bounds;
    return a.frame === b.frame && !!p && !!q && p.width > 0 && p.height > 0 && p.x >= q.x - 2 && p.y >= q.y - 2 && p.x + p.width <= q.x + q.width + 2 && p.y + p.height <= q.y + q.height + 2;
  };
  const innermost = (list, holds = () => true) => list.filter((b, i) => !list.some((a, j) => j > i && inside(a, b) && holds(b, a)));
  /** a là phần bên trong của ô b. Nằm lọt thôi chưa đủ: ô của hộp thoại hay của khung cũng đè lên ô soạn bài mà là ô riêng. */
  const partOf = (a, b) => inside(a, b) && !/^(input|textarea|select)$/.test(b.tag) && (b.contentEditable
    ? a.contentEditable && !(/^(textbox|combobox|searchbox)$/.test(a.role) && key(a.name) && key(a.name) !== key(b.name))
    : isSelect(b) || isTime(b) || (isToggle(a) && isToggle(b)) || !key(a.name) || key(a.name) === key(b.name));
  const fieldsOf = (all) => { const list = all.filter(isField); return list.filter((a, i) => !list.some((b, j) => j < i && partOf(a, b))); };

  /** Nút tròn, ô đánh dấu không có nhãn riêng thì lấy chữ của khối bấm được nhỏ nhất bọc ngoài nó. */
  const named = (all) => all.map((c) => {
    if (isTime(c) && !c.name) return { ...c, name: "Giờ" };
    if (!isToggle(c) || c.name || c.text) return c;
    const around = all.filter((x) => x !== c && !isField(x) && clean(x.text) && inside(c, x)).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)[0];
    // Khối lớn (cả trang, cả hộp thoại) hay bọc nhiều ô thì chữ của nó không phải nhãn.
    if (!around || clean(around.text).length > 200 || all.some((x) => x !== c && isToggle(x) && inside(x, around))) return c;
    return { ...c, name: clean(around.text), around };
  });
  const inspectAll = async (query) => { const r = await t.inspect({ op: "inspect", limit: 500, ...(query ? { query: query.slice(0, 500) } : {}) }); return { ...r, controls: named(r.controls || []) }; };

  /** 3: đúng cả nhãn. 2: nhãn t.form đã cắt bằng "…". 1,5: chỉ khác ký hiệu trang trí. 1: AI viết không dấu. Nhãn chỉ gần giống thì không nhận: "Ngày" không phải "Ngày sinh". */
  const level = (label, l) => {
    const want = key(label);
    if (key(l) === want) return 3;
    if (CUT.test(label)) return raw(l).startsWith(raw(label).replace(TAIL, "")) ? 2 : 0;
    const bald = core(label); if (bald && core(l) === bald) return 1.5;
    return fold(want) === want && (fold(key(l)) === want || !!bald && fold(core(l)) === fold(bald)) ? 1 : 0;
  };
  const matches = (all, label, click) => {
    if (!key(label)) return { best: 0, hit: [] };
    const list = click ? all : fieldsOf(all), rated = list.map((c) => Math.max(0, ...labelsOf(c, click).map((l) => level(label, l)))), best = Math.max(0, ...rated);
    const hit = best ? list.filter((c, i) => rated[i] === best) : [];
    if (!click) return { best, hit };
    const real = hit.filter(isClickable);
    return { best, hit: innermost(real.length ? real : hit) };
  };
  const pick = (all, label, click) => {
    const whole = matches(all, label, click), numbered = /^(.*?)\s*#(\d+)\s*$/.exec(label);
    if (whole.hit.length || !numbered) return whole;
    const list = key(numbered[1]) ? matches(all, numbered[1], click).hit : click ? [] : fieldsOf(all), hit = list.slice(numbered[2] - 1, numbered[2]);
    return { best: hit.length ? 3 : 0, hit };
  };
  /** Danh sách bị cắt ở 500 điều khiển mà hộp thoại lại hay nằm cuối trang: hỏi thêm theo chữ, kẻo bấm nhầm nút cùng tên ở đầu trang. */
  const seek = async (page, label, click) => {
    const near = { ...pick(page.controls, label, click), all: page.controls }, words = clean(label).replace(/\s*#\d+$/, "").replace(TAIL, "");
    if (!page.truncated || !words) return near;
    const all = (await inspectAll(words)).controls, far = { ...pick(all, label, click), all };
    return far.best > near.best || (far.best === near.best && far.hit.length > near.hit.length) ? far : near;
  };
  /** Nút để bấm; khối đã cho mượn chữ làm nhãn của một ô thì không kể lại. */
  const buttonsOf = (all) => {
    const taken = new Set(all.map((c) => c.around && c.around.selector_id));
    return innermost(all.filter((c) => isClickable(c) && !isField(c) && !taken.has(c.selector_id)), (b, a) => clean(b.text).includes(clean(a.text)));
  };
  const names = (all, label, click) => {
    const list = [...new Set((click ? buttonsOf(all).map((c) => short(nameOf(c), 40)) : fieldsOf(all).map((c, i) => short(c.name, 40) || "#" + (i + 1))).filter(Boolean))];
    // Tên gần giống kể trước: AI thường chỉ viết thiếu hay viết khác vài chữ.
    const want = fold(key(label)), near = want ? list.filter((n) => fold(n).includes(want)) : [], all40 = [...near, ...list.filter((n) => !near.includes(n))].slice(0, 40);
    return (click ? "Nút đang có: " : "Ô đang có: ") + (all40.join(" | ") + (list.length > 40 ? " | …+" + (list.length - 40) : "") || "(không có)") + ".";
  };
  const place = (c, all, label) => [plain(nameOf(c)) === plain(label) ? "" : '"' + short(nameOf(c), 40) + '"', isField(c) ? kind(c) : c.tag === "a" ? "liên kết" : "nút", c.disabled ? "đang khóa" : "",
    all.some((d, i) => /^(alert)?dialog$/.test(d.role) && i < all.indexOf(c) && inside(c, d)) ? "trong hộp thoại" : "", c.bounds ? "x " + Math.round(c.bounds.x) + " y " + Math.round(c.bounds.y) : ""].filter(Boolean).join(", ");
  /** Ô và nút hay hiện muộn, hộp thoại cũ hay tắt chậm, nên chờ một lúc rồi mới nói là không có hay có nhiều chỗ. */
  const locate = async (label, click, ms) => {
    for (const from = Date.now(); ;) {
      const { hit, all } = await seek(await inspectAll(), label, click), spent = Date.now() - from;
      if (hit.length === 1 && !hit[0].disabled) return { ...hit[0], all };
      if (hit.length > 1 && spent >= Math.min(ms, 1000)) throw new Error('có ' + hit.length + ' chỗ cùng tên "' + label + '": ' + hit.slice(0, 8).map((c, i) => '"' + label + "#" + (i + 1) + '" (' + place(c, all, label) + ")").join(", ") + ". Ghi rõ một chỗ.");
      if (spent >= ms) throw new Error(hit.length ? '"' + label + '" đang bị khóa, trang chưa cho dùng.' : 'không thấy "' + label + '". ' + names(all, label, click));
      await wait(400);
    }
  };

  // Trang được đổi cách viết (1000000 thành 1.000.000 đ, 26/12/2026 thành 26 December, 2026), không được đổi giá trị.
  const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const numbers = (s) => (s.match(/\d+/g) || []).map(Number).join();
  /** "19:30", "7:30 PM", "7:30 CH" thành số phút trong ngày. */
  const minutes = (s) => {
    const [, h, m, half] = /^(\d{1,2}) ?[:h] ?(\d\d)(?: ?: ?\d\d)?(?: ?([ap]m|sa|ch))?$/.exec(s.trim()) || [];
    return h === undefined ? null : (half ? h % 12 + (/^(pm|ch)$/.test(half) ? 12 : 0) : Number(h)) * 60 + Number(m);
  };
  /** Ngày trong chuỗi, dạng "ngày/tháng/năm", và phần còn lại. Ngày và tháng đảo chỗ là hai ngày khác nhau. */
  const readDate = (text, monthFirst) => {
    const s = fold(text).replace(/,/g, " ").replace(/\bthang (\d\d?)\b/g, " m$1").replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/g, (_, m) => " m" + (MONTHS.indexOf(m) + 1)).replace(/\s+/g, " ");
    for (const [form, d, m, y] of [[/(\d{4})-(\d\d?)-(\d\d?)/, 3, 2, 1], [/(\d\d?)[/.-](\d\d?)[/.-](\d{4})/, monthFirst ? 2 : 1, monthFirst ? 1 : 2, 3], [/(\d\d?) m(\d\d?) (?:nam )?(\d{4})/, 1, 2, 3], [/m(\d\d?) (\d\d?) (\d{4})/, 2, 1, 3]]) {
      const hit = form.exec(s);
      if (hit) { const rest = s.replace(hit[0], " ").trim(), time = minutes(rest); return { day: [hit[d], hit[m], hit[y]].map(Number).join("/"), rest: time === null ? numbers(rest) : "phút " + time }; }
    }
    return null;
  };
  /** "1.500.000" và "1,500,000.00" là 1500000; "2,5" là 2.5. Chỉ bỏ dấu chấm, dấu phẩy khi nó ngăn hàng nghìn. */
  const amount = (s) => {
    const [, sign, body] = /^(?:[^\d-]*?)(-?) ?(\d[\d., ]*)$/.exec(s) || [];
    if (!body) return null;
    const parts = body.replace(/ /g, "").replace(/[.,]+$/, "").split(/([.,])/), marks = parts.filter((_, i) => i % 2), groups = parts.filter((_, i) => i % 2 === 0), last = marks[marks.length - 1];
    const cents = marks.length && (marks.indexOf(last) === marks.length - 1 && marks.length > 1 || (marks.length === 1 && !/^\d{3}$/.test(groups[1]))) ? groups.pop() : "";
    if (groups.slice(1).some((g) => g.length !== 3) || (groups.length > 1 && groups[0].length > 3)) return null;
    return sign + groups.join("").replace(/^0+(?=\d)/, "") + (/[1-9]/.test(cents) ? "." + cents.replace(/0+$/, "") : "");
  };
  const same = (want, now, monthFirst) => {
    const unit = (s) => raw(s).replace(/ ?(vnđ|vnd|đồng|₫|đ|%)$/, ""), a = unit(want), b = unit(now);
    if (raw(want) === raw(now) || a === b) return true;
    if (!/^[\d\s.,:/-]*\d[\d\s.,:/-]*( ?([ap]m|sa|ch))?$/.test(a)) return false;
    const x = readDate(a, monthFirst), y = readDate(b, monthFirst);
    if (x && y) return x.day === y.day && (!x.rest || x.rest === y.rest);
    if (minutes(a) !== null && minutes(b) !== null) return minutes(a) === minutes(b);
    // Trang thêm đơn vị sau số ("3 cái") thì được, "5 triệu" thì không còn là 5.
    const tail = (/[^\d.,]*$/.exec(b) || [""])[0], bare = b.slice(0, b.length - tail.length);
    if (/nghìn|ngàn|triệu|tỷ|tỉ|\b(k|tr|m|b)\b/.test(tail)) return false;
    // Số điện thoại, mã số thuế: số 0 đứng đầu là một phần của mã.
    const digits = (s) => s.replace(/\D/g, "").replace(/^84(?=\d{9}$)/, "0");
    if (/^0\d/.test(a)) return digits(a) === digits(bare);
    if (/^\d+$/.test(a) && !/[.,]/.test(bare)) return !/^\D*-/.test(bare) && digits(a) === digits(bare).replace(/^0+(?=\d)/, "");
    const p = amount(a), q = amount(bare);
    return p === q && (p !== null || numbers(a) === numbers(b));
  };
  /** Ô c có đang giữ đúng giá trị không. inspect chỉ đưa 500 ký tự đầu; phần sau put đã đối chiếu lúc điền. */
  const holds = (want, c) => {
    const now = shown(c), whole = String((c.contentEditable ? c.text : c.value) ?? "");
    return same(want, now, /mm ?[/.-] ?dd/i.test(c.name)) || (whole.length >= 500 && raw(want).startsWith(raw(now).replace(/[\ud800-\udfff\ufffd]+$/, "")));
  };
  const lines = (s) => s.split(/\r?\n/).map(raw).filter(Boolean).join("\n");

  /** Điền một ô bằng đúng tool của loại ô đó; trả giá trị ô phải hiện sau đó. again() tìm lại chính ô đó khi mã điều khiển hết hạn. */
  const put = async (c, value, again) => {
    const at = { selector_id: c.selector_id };
    if (isToggle(c)) {
      const on = /^(true|on|checked|yes|1|bat|co)$/.test(fold(value));
      if (!on && !/^(false|off|unchecked|no|0|tat|khong)$/.test(fold(value))) throw new Error('đây là ô bật tắt "' + short(c.name) + '", chỉ nhận true hoặc false.');
      if (shown(c) === "?") throw new Error("không đọc được ô này đang bật hay tắt; dùng t.click rồi đọc lại trang.");
      if ((shown(c) === "on") !== on) await callTool("coc_coc_click", at);
      return { want: on ? "on" : "off" };
    }
    if (typeof value === "boolean") throw new Error("đây là ô " + kind(c) + ", không nhận true hay false.");
    const text = String(value);
    if (isTime(c)) {
      const [, hour, minute] = /^(\d{1,2})[:h.](\d\d)$/.exec(text.trim()) || [];
      if (!hour || hour > 23 || minute > 59) throw new Error("ô giờ cần dạng HH:MM.");
      const type = (at, part, x) => callTool("coc_coc_action", { action: "type", selector_id: at.selector_id, value: String(part).padStart(2, "0"), real: true, x_ratio: x });
      await type(c, /[a-z]/i.test(clean(c.text)) ? (Number(hour) + 11) % 12 + 1 : hour, 0.15);
      await type(await again(), minute, 0.85);
      return { want: hour.padStart(2, "0") + ":" + minute };
    }
    if (isSelect(c)) {
      const choose = (v) => callTool("coc_coc_action", { action: "select", ...at, value: v });
      // Tiện ích nhận cả mục chỉ chứa chữ đã xin ("Nam" ra "Hà Nam"): đã chọn rồi, nhưng phải nói là mục khác.
      const chose = (got) => { if (got !== undefined && !level(text, got)) throw touched('trang chọn mục "' + short(got) + '" chứ không phải "' + short(text) + '". Đúng ý thì ghi nguyên chữ của mục.'); };
      if (c.tag !== "select") {
        const r = await choose(text);
        if (r.verified === false) throw touched(r.note || "đã chọn nhưng ô chưa hiện giá trị đó.");
        chose(r.chosen);
        return { want: r.displayed };
      }
      // Tiện ích so mã của mục trước rồi mới so chữ: ô tháng đếm từ 0 thì "1" ra tháng 2. Thêm dấu cách thì mã không trúng, chỉ còn chữ.
      // inspect chỉ đưa 500 ký tự đầu của danh sách: dài hơn thì thử theo chữ trước, không có mới coi số đó là mã.
      const listed = (" " + plain(c.text) + " ").includes(" " + plain(text) + " "), cut = clean(c.text).length >= 490;
      const r = await choose(/^\d+$/.test(text) && (listed || cut) ? text + " " : text).catch((e) => { if (listed || !cut || !/option_not_found/.test(msg(e))) throw e; return choose(text); });
      if (r.value !== text) chose(r.selectedText);
      return { want: r.value, say: r.selectedText };
    }
    if (c.type === "file") throw new Error("đây là ô chọn tệp, dùng t.upload(path).");
    if (c.contentEditable) {
      const r = await callTool("coc_coc_edit_text", { ...at, text, mode: "paste", clear_first: true });
      if (r.verified === false) throw touched("chữ trong ô không đúng nguyên văn sau khi dán. " + short(r.error || r.mismatch, 300));
      return { want: text };
    }
    const day = c.type === "date" && /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim());
    left = true;
    const r = await callTool("coc_coc_fill", { ...at, text: day ? [day[3], day[2].padStart(2, "0"), day[1].padStart(2, "0")].join("-") : text });
    if (r.ok === false) throw touched(r.error || "ô không nhận giá trị này.");
    // Chỗ xuống dòng và phần sau 500 ký tự thì lúc đọc lại không thấy được, nên đối chiếu ngay ở đây.
    if ((text.length > 480 || /\n/.test(text.trim())) && typeof r.value === "string" && lines(r.value) !== lines(text)) throw touched("trang không giữ nguyên văn: gửi " + text.length + " ký tự, ô còn " + r.value.length + (/\n/.test(text.trim()) && !/\n/.test(r.value) ? ", mất chỗ xuống dòng" : "") + ".");
    return { want: text };
  };

  /** Máy nặng thì lệnh hay báo page_slow dù trang có thể đã nhận: ghi lại cùng giá trị thì vô hại, riêng công tắc chỉ đọc lại. */
  const putFor = async (label, value, ms, check) => {
    const find = async () => { const c = await locate(label, false, ms); check(label, c.all); return c; };
    for (let tries = 1; ; tries++) {
      const c = await find();
      try { return { ...await put(c, value, find), name: CUT.test(label) ? short(nameOf(c)) : label }; }
      catch (e) {
        // Tiện ích gắn page_slow vào mọi lỗi không có mã riêng; mã điều khiển hết hạn thì chắc chắn chưa làm gì.
        if (e.touched || !/page_slow|da_go_chu=false/.test(msg(e)) || /option_|dropdown_|control_disabled/.test(msg(e))) throw e;
        const missed = /selector (expired|identity changed)/.test(msg(e)), doubt = () => touched(msg(e) + (/\.$/.test(msg(e)) ? "" : ".") + " Lệnh đã gửi, có thể ô đã đổi.");
        if (tries > 2) throw missed ? e : doubt();
        await wait(1500);
        if (isToggle(c) && !missed) { const now = await find().then(shown, () => "?"); if (now === "?" || now === shown(c)) throw doubt(); return { want: now, name: label }; }
      }
    }
  };

  // Có ô vừa gõ mà con trỏ chưa rời đi: ô ngày của Business Suite chỉ nhận ngày mới khi rời ô.
  let left = false;
  const fill = async (values, { ms = 4000 } = {}) => {
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("t.fill cần {'Nhãn ô': giá trị, ...}. Xem nhãn bằng t.form().");
    // Biến chưa có giá trị mà cứ điền thì thành xóa trắng ô, hoặc gõ chữ "undefined" vào trang.
    for (const [label, value] of Object.entries(values)) if (!/^(string|number|boolean)$/.test(typeof value) || Number.isNaN(value)) throw new Error('t.fill: giá trị của "' + label + '" là ' + (value && typeof value === "object" ? "object" : String(value)) + ', cần chữ, số hoặc true/false. Muốn xóa trắng ô thì ghi "". Chưa điền ô nào.');
    // Nhãn "#3" đếm theo thứ tự ô: trang chen thêm ô ở phía trước là số đó trỏ sang ô khác.
    const nth = (label) => (/^\s*#(\d+)\s*$/.exec(label) || [])[1], order = (all) => fieldsOf(all).map((f) => [f.tag, f.type, f.role, key(f.name)].join());
    const start = Object.keys(values).some((l) => /#\d+\s*$/.test(l)) ? (await inspectAll()).controls : [], first = order(start);
    // Trước khi ghi thì cả danh sách phải y như lúc đầu; lúc đọc lại chỉ cần các ô đứng trước còn nguyên.
    const check = (label, all, upTo) => {
      const n = nth(label);
      if (n && order(all).slice(0, upTo && n).join("|") !== first.slice(0, upTo && n).join("|")) throw new Error("trang vừa thêm hoặc bớt ô nên số này không còn chỉ ô cũ. Gọi t.form() lại rồi điền tiếp.");
    };
    const done = new Map(), before = () => done.size ? " Đã điền trước đó: " + [...done.keys()].join(", ") + "." : "";
    for (const [label, value] of Object.entries(values)) {
      try { done.set(label, await putFor(label, value, ms, check)); }
      catch (e) { throw new Error("t.fill dừng ở ô " + label + ": " + msg(e) + (e.touched ? " Đọc lại ô này trước khi điền hay bấm tiếp." : done.size ? "" : " Chưa điền ô nào.") + before()); }
    }
    if (left) { left = false; await callTool("coc_coc_action", { action: "press", tab_id: t.tabId, ...(t.browser ? { browser: t.browser } : {}), key: "TAB" }).catch(() => {}); }
    // Ô điền sau có thể làm trang xóa hay sửa ô điền trước, có trang còn trả lại giá trị cũ sau nửa giây: đọc lại tất cả rồi mới coi là xong.
    await wait(800);
    const page = await inspectAll(), now = {}, wrong = [], hints = [];
    for (const [label, { want, say, name }] of done) {
      const { hit, all } = await seek(page, label, false);
      // Trang tự thêm một dòng trống cùng nhãn sau khi điền: chỗ duy nhất đang giữ đúng giá trị là ô vừa điền.
      const kept = hit.length > 1 ? hit.filter((h) => holds(want, h)) : hit, c = kept.length === 1 ? kept[0] : null;
      now[name] = c ? ends(shown(c)) : "";
      if (!c) wrong.push(name + (hit.length ? " nay có " + hit.length + " chỗ cùng tên, chưa đọc lại được" : " không còn trên trang"));
      else if (!holds(want, c)) wrong.push(name + ' đang là "' + now[name] + '"' + (c.note ? " (" + c.note + ")" : ""));
      else { try { check(label, all, true); } catch (e) { wrong.push(name + ": " + msg(e)); } if (say) now[name] = short(say); }
      // Ô gợi ý: chữ đã nằm trong ô nhưng trang chỉ nhận khi chọn một mục.
      const tips = c && c.tag === "input" && c.role === "combobox" ? all.filter((o) => o.role === "option").map((o) => short(nameOf(o), 40)).filter(Boolean) : [];
      if (tips.length) hints.push(name + ": mới gõ chữ, chưa chọn mục nào. Trang đang gợi ý: " + tips.slice(0, 8).join(" | ") + ". Chọn bằng t.click.");
      const [, twin, n] = /^(.*\S)\s*#(\d+)\s*$/.exec(label) || [], had = twin ? matches(start, twin, false).hit.length : 0, has = twin ? matches(all, twin, false).hit.length : 0;
      if (had >= n && had !== has) hints.push(twin + ": lúc đầu có " + had + " ô cùng tên, nay có " + has + ", nên có thể đã điền vào ô khác. Xem lại bằng t.form().");
    }
    if (wrong.length) throw new Error("t.fill đã điền nhưng đọc lại thấy khác: " + wrong.join("; ") + ". Ô tự đổi giá trị thì thử coc_coc_action type với real:true.");
    return hints.length ? { ...now, goi_y: [...new Set(hints)].join(" ") } : now;
  };

  const look = async () => { const r = await t.inspect({ op: "snapshot", max_chars: 100000 }); return { text: String(r.text ?? ""), url: r.page ? String(r.page.url).split(/[?#]/)[0] : "" }; };
  /** Che phần tự nhảy số của một dòng: "1 phút trước", và giờ sát lúc bấm ("Đã lưu lúc 15:46"). Giờ khác hẳn, như giờ hẹn đăng, thì giữ nguyên. */
  const ticking = (ms) => {
    const at = new Date(), from = at.getHours() * 60 + at.getMinutes() - 2, span = 4 + Math.ceil(ms / 60000);
    return (line) => raw(line).replace(/\b(\d{1,2}):(\d\d)(:\d\d)?\b/g, (all, h, m) => (h * 60 + Number(m) - from + 1440) % 720 <= span ? "#" : all)
      .replace(/\d+(?= ?(giây|phút|sec|min|[sm]\b|(giờ|hours?|hrs?|h) (trước|ago)))/g, "#");
  };
  const DOWNLOAD = /(^|\s)(tải (xuống|về)|download)(\s|$)/i;
  const click = async (label, { waitText, ms = 15000, within = 5000 } = {}) => {
    const still = ticking(ms), wants = [waitText ?? []].flat(), fits = (line) => wants.some((w) => w instanceof RegExp ? line.search(w) >= 0 : clean(line).normalize("NFC").includes(clean(w).normalize("NFC")));
    const count = (list) => { const n = new Map(); for (const line of list) n.set(still(line), (n.get(still(line)) || 0) + 1); return n; };
    let c = await locate(String(label), true, within);
    const name = short(nameOf(c)), first = wants.length ? await look() : null, old = first ? first.text.split("\n").filter(fits) : [];
    let before = count(old), r = {}, doubt = false;
    for (let tries = 1; ; tries++) {
      try { r = await callTool("coc_coc_click", { selector_id: c.selector_id }); break; }
      catch (e) {
        // Trang vẽ lại giữa lúc tìm và lúc bấm: chưa bấm gì, tìm lại nút rồi bấm. Còn trang không trả lời thì có thể đã nhận cú bấm: không bấm lại.
        if (/selector (expired|identity changed)/.test(msg(e)) && tries < 3) { c = await locate(String(label), true, within); continue; }
        if (!/page_slow/.test(msg(e))) throw e;
        if (!wants.length) throw new Error('đã gửi cú bấm "' + name + '" một lần nhưng trang không trả lời (page_slow), nút có thể đã được bấm. Đọc lại trang trước khi bấm nữa.');
        doubt = true; break;
      }
    }
    const told = (r.thong_bao || []).map((x) => x.text), out = { clicked: name, ...(r.thong_bao ? { thong_bao: told } : {}), ...(r.loi_form ? { loi_form: r.loi_form } : {}) };
    if (!wants.length) return DOWNLOAD.test(name) ? { ...out, note: "Tệp tải về nằm trong Downloads. Không thấy thì Chrome đang hỏi chỗ lưu: tools.coc_coc_save_as({op:'list',wait_ms:8000})." } : out;
    if (told.some(fits)) return { ...out, saw: short(told.find(fits), 300) };
    // Chữ chờ có thể đã nằm trên trang từ trước cú bấm: chỉ tin dòng mới có, hoặc khi đã sang trang khác.
    for (const until = Date.now() + ms; ;) {
      const { text, url } = await look().catch(() => ({ text: "", url: "" })), seen = text.split("\n").filter(fits), now = count(seen);
      const moved = !!url && url !== first.url, fresh = moved ? seen : seen.filter((line) => now.get(still(line)) > (before.get(still(line)) || 0));
      if (fresh.length) return { ...out, saw: fresh.slice(0, 3).map((line) => short(line, 300)).join("\n") };
      const ticked = seen.filter((line) => !old.includes(line));
      if (text) before = new Map([...before].map(([k, n]) => [k, Math.min(n, now.get(k) || 0)]));
      if (Date.now() >= until) throw new Error((doubt ? 'đã gửi cú bấm "' + name + '" một lần, trang không trả lời, và sau ' : 'đã bấm "' + name + '" một lần, nhưng sau ') + ms + " ms " + (old.length ? 'dòng "' + short(old.join(" / "), 100) + '" ' + (ticked.length ? 'chỉ nhảy số thành "' + short(ticked.join(" / "), 100) + '"' : "vẫn như trước khi bấm") : "chưa thấy chữ " + wants.join(" | ")) + "."
        + (told.length ? " Trang báo: " + told.join("; ") + "." : "") + (out.loi_form ? " Lỗi biểu mẫu: " + JSON.stringify(out.loi_form.loi || out.loi_form) + "." : "") + " Đọc lại trang trước khi bấm nữa. Đầu trang: " + short(text, 300));
      await wait(500);
    }
  };

  const upload = async (path, { method, selector, waitMs = 30000 } = {}) => {
    const r = await callTool("coc_coc_upload_file", { tab_id: t.tabId, path: String(path), wait_preview_ms: waitMs, ...(method ? { method } : {}), ...(selector ? { selector } : {}) });
    if (r.ok) return { uploaded: r.fileName, size: r.size, previews: r.previewCount };
    if (r.inputs) throw new Error("t.upload: " + r.error + ". " + r.note + " " + JSON.stringify(r.inputs));
    throw new Error("t.upload: " + r.error + ". " + (r.nextStep || (r.error === "preview_not_seen" ? "Tệp có thể đã vào trang: đọc lại trang trước khi tải lần nữa." : "Chưa tải tệp nào.")));
  };

  /** Biểu mẫu của trang trong vài dòng: nhãn dùng được ngay cho t.fill và t.click. */
  const form = async (query) => {
    let r, all = [];
    for (const until = Date.now() + 4000; ;) {
      r = await inspectAll(query && String(query)); all = r.controls;
      if (all.some((c) => isField(c) || isButton(c)) || Date.now() >= until) break;
      await wait(400);
    }
    const fields = fieldsOf(all), seen = new Map(), links = all.filter((c) => c.tag === "a").length;
    const count = new Map(); for (const c of fields) count.set(key(c.name), (count.get(key(c.name)) || 0) + 1);
    // inspect chỉ cho mã của mục đang chọn: "Tháng = 11" có thể là tháng 12, nên ghi rõ đó là mã.
    const line = (c, i) => {
      const nth = (seen.get(key(c.name)) || 0) + 1; seen.set(key(c.name), nth);
      // Ô trống hiện "" thì ô có chữ cũng phải có ngoặc kép: đo 24/12/2026, AI tự kiểm bằng form.includes('"19"') rồi không dám bấm.
      const value = isToggle(c) ? shown(c) : c.tag === "select" && /^\d+$/.test(c.value) ? "code " + c.value : '"' + ends(shown(c)).replace(/\n/g, "\\n") + '"';
      return (c.name ? short(c.name) + (count.get(key(c.name)) > 1 ? "#" + nth : "") : query ? "(no label)" : "#" + (i + 1)) + " [" + kind(c) + (c.note ? ", " + c.note : "") + (c.disabled ? ", locked" : "") + "] = " + value;
    };
    const buttons = [...new Set(buttonsOf(all.filter((c) => c.tag !== "a")).map((c) => short(nameOf(c), 60) + (c.disabled ? " (locked)" : "")).filter((s) => s && s !== " (locked)"))];
    return [short(r.page && r.page.title) + " | " + (r.page ? r.page.url : ""),
      "Fields:" + (fields.length ? "\n" + fields.slice(0, 80).map(line).join("\n") + (fields.length > 80 ? "\n…+" + (fields.length - 80) : "") : " none"),
      "Buttons: " + (buttons.slice(0, 80).join(" | ") || "none") + (buttons.length > 80 ? " | …+" + (buttons.length - 80) : ""),
      ...(links ? ["Links: " + links + (r.truncated ? "+" : "")] : []),
      ...(r.truncated ? ["Not all: first " + all.length + " of " + r.total + "+ controls; a dialog at the end may be missing. t.form('part of a label') searches the whole page."] : [])].join("\n");
  };
  /** discard: bỏ luôn chữ chưa gửi, chưa lưu trên trang. */
  const close = async ({ discard = false } = {}) => {
    const r = await callTool("coc_coc_tab", { action: "close", tab_id: t.tabId, ...(t.browser ? { browser: t.browser } : {}), ...(discard ? { accept_dialog: true } : {}) });
    return r && r.ok === false ? { closed: false, reason: r.reason } : { closed: true };
  };
  // Quên await t.fill rồi gọi t.click là bấm Lưu khi ô còn trống: lệnh sau phải từ chối.
  let busy = "";
  const alone = (name, run) => async (...args) => {
    if (busy) throw new Error("t." + name + " được gọi khi t." + busy + " chưa xong. Viết await trước từng lệnh của t, lần lượt từng lệnh một.");
    busy = name; try { return await run(...args); } finally { busy = ""; }
  };
  Object.assign(t, { form, fill: alone("fill", fill), click: alone("click", click), upload: alone("upload", upload), close: alone("close", close) });
  for (const [name, doc] of Object.entries(${JSON.stringify(TAB_DOCS)})) if (t[name]) Object.defineProperty(t[name], "toString", { value: () => doc });
  return t;
})`;
