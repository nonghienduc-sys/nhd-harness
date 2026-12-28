// 0.42.0: openApp(), useApp(), apps(): điều khiển ứng dụng Windows trong code_run theo chữ hiện trên cửa sổ, cùng lệnh với t của một tab.
// Cách cũ "chụp màn hình, suy nghĩ, bấm một cái" tốn một lượt AI cho mỗi cú bấm. Ở đây cả cửa sổ là chữ (UI Automation), nên AI viết cả
// việc trong một script; mỗi lệnh tự kiểm rồi trả về những dòng vừa đổi trên cửa sổ, khỏi phải nhìn lại.
// Tìm ô theo nhãn, điền rồi đọc lại, chờ chữ mới hiện: dùng chung mã với biểu mẫu trên Chrome (code-run-form.ts).
// 0.42.1: chữ mà ứng dụng tự vẽ thì đọc từ hình ngay trên máy (drawn-text.ts), nên w.form, w.click, w.waitText cũng dùng được với nó.

import { drawnText } from "./drawn-text.js";

/** Cách dùng từng lệnh của `w`: cho help('openApp'), help('w.fill') và String(w.fill). */
export const APP_DOCS: Record<string, string> = {
  form: "w.form(query?) returns the window, or its open dialog, as text: fields with values, buttons, tabs, menus, tables, lists, other text, drawn text too",
  read: "w.read(maxChars=20000) returns all text, documents in full",
  fill: "w.fill({'Label':value,...}) as t.fill: text, numbers, dates 25/12/2026, dropdowns (item text), switches (true/false); reads all back, throws on the first problem. A document or message box that holds text you did not write needs {replace:true}. Excel cells are labels too: {'B2':3,'D5':'=SUM(D2:D4)','A7':[[row],[row]]}; was = old content",
  edit: "w.edit([{old,new,all?}]) replaces text in a Word document, keeps its format; old must occur once, or all:true",
  click: "w.click('Text',{waitText?,ms?,double?,right?,confirm?}) clicks a button, tab, link, row or item once and returns {clicked, changes: new lines in the window, dialog?}. confirm:'words' also presses Yes/OK of the question that follows, if it contains those words, else returns that dialog. Menus, trees and the button of one row by path: 'File > Save As', 'text in the row > Edit'. On a picture from w.shot(): w.click({x,y},{label:'what is there'})",
  keys: "w.keys('CTRL+S') or 'DOWN DOWN ENTER' goes to this window only: {changes, dialog?, saved?}; takes confirm too",
  type: "w.type('text') types at the cursor; fields: w.fill",
  waitText: "w.waitText(text, ms=15000) returns the window text once it holds it, else throws; w.waitGone(text, ms) the opposite",
  table: "w.table(name?,{rows=200}) returns {columns, rows:[{column:value}], total, incomplete?} of a whole table, list or sheet",
  scroll: "w.scroll(dy=800,{at:'text in the list' or {x,y} on the last w.shot()}); rows out of view need none, w.click finds them",
  shot: "w.shot({grid?,crop:[x,y,w,h]?}) pictures the window, with code_run images:true; only for shapes and layout: w.form() reads the text and w.click('text') finds it, in drawings too",
  show: "w.show() puts it in front on the user's screen, when they ask to see it; returns {shown}",
  choose: "w.choose('D:/x/a.pdf') fills the open Open/Save dialog and confirms; {replace:true} overwrites",
  close: "w.close({discard?}) closes a window that openApp opened; discard:true answers Don't save. {asked:true} only when the user asked to close theirs",
};

/** Chạy trong vm context của code_run. makeForms là FORM_BOOTSTRAP, nhận một callTool và wait riêng cho từng cửa sổ. sleep(ms): chỉ dùng để chờ một cửa sổ hiện ra. */
export const APP_BOOTSTRAP = String.raw`((callTool, makeForms, sleep) => {
  const clean = (s) => String(s ?? "").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const fold = (s) => clean(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const bare = (s) => clean(s).toLowerCase().normalize("NFC").replace(/[\s:*….]+$/, "");
  /** "＋ Thêm phiếu" và "Thêm phiếu" là một: bỏ ký hiệu hai đầu, phần còn lại phải là chữ. */
  const core = (s) => { const one = bare(s).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""); return /^\p{L}.*\p{L}/u.test(one) ? one : bare(s); };
  const short = (s, n = 80) => { const one = clean(s); return one.length > n ? one.slice(0, n).replace(/[\ud800-\udbff]$/, "") + "…" : one; };
  const msg = (e) => String(e && e.message || e);
  const words = (s) => /[\p{L}\p{N}]/u.test(s ?? "");
  const DAY = /^\d\d:\d\d$/;
  const YES = /^(yes|co|ok|dong y|xac nhan|chap nhan|confirm|accept|continue|tiep tuc|delete|xoa|remove|go bo)\b/;

  // ---- Cây giao diện thành danh sách điều khiển, cùng hình dạng với coc_coc_inspect ----
  const placed = (n) => n.r[2] > 0 && n.r[3] > 0, shows = (n) => !n.off && placed(n), mid = (n) => n.r[1] + n.r[3] / 2, low = (n) => n.r[1] + n.r[3];
  /** Đang hiện, hay cuộn trang web là thấy (far). Mọi lệnh tự cuộn tới. */
  const reach = (n) => shows(n) || !!n.far;
  /** Trong cửa sổ có trang web: cả cửa sổ là một trang, hay một khung của nó. */
  const onWeb = (v) => v.nodes.some((n) => n.t === "document" && n.web);
  /** WinForms kể các ô theo lớp chồng nhau, thường là ngược từ dưới lên. Xếp lại như mắt đọc: từ trên xuống, từ trái sang. */
  const asRead = (v) => {
    const by = new Map(v.nodes.map((n) => [n.i, n])), kids = new Map(), out = [], leftFirst = (row) => row.sort((a, b) => a.r[0] - b.r[0]);
    for (const n of v.nodes) { if (!kids.has(n.p)) kids.set(n.p, []); kids.get(n.p).push(n); }
    const rows = (list) => {
      const placed = list.filter((n) => n.r[2] > 0 && n.r[3] > 0).sort((a, b) => a.r[1] - b.r[1]), done = []; let row = [], low = Infinity;
      for (const n of placed) { if (mid(n) > low) { done.push(...leftFirst(row)); row = []; low = Infinity; } row.push(n); low = Math.min(low, n.r[1] + n.r[3]); }
      return [...done, ...leftFirst(row), ...list.filter((n) => !placed.includes(n))];
    };
    const walk = (list, up) => { for (const n of up && !up.web && /^(window|pane|group|custom|tab)$/.test(up.t) ? rows(list) : list) { out.push(n); if (kids.has(n.i)) walk(kids.get(n.i), n); } };
    walk(v.nodes.filter((n) => !by.has(n.p))); if (out.length === v.nodes.length) v.nodes = out;
    return v;
  };
  const treeOf = (v) => {
    if (v.tree) return v.tree;
    const by = new Map(v.nodes.map((n) => [n.i, n])), kids = new Map();
    for (const n of v.nodes) if (n.p !== undefined) { if (!kids.has(n.p)) kids.set(n.p, []); kids.get(n.p).push(n); }
    const under = (n) => (kids.get(n.i) || []).flatMap((k) => [k, ...under(k)]);
    const ups = (n) => { const list = []; for (let p = by.get(n.p); p; p = by.get(p.p)) list.push(p); return list; };
    Object.defineProperty(v, "tree", { value: { by, under, ups, said: new Map() }, enumerable: false });
    return v.tree;
  };
  /** Chữ của một dòng không có tên riêng (khung chat trong ứng dụng web, dòng của bảng WPF): ghép chữ bên trong nó. */
  const inner = (v, n) => clean(treeOf(v).under(n).filter((k) => (k.t === "text" || k.t === "edit") && !hung(v, k, n)).map((k) => k.n || k.v).filter(Boolean).join(" · "));
  /**
   * Menu thả xuống do trang web tự làm: các mục nằm trong chính khối mở ra nó mà vẽ hẳn ra ngoài khung của khối. Chúng là những mục riêng, không phải chữ của khối ấy.
   * Khối không có chữ nào ở trong khung của mình thì thôi.
   */
  const hung = (v, k, up) => {
    if (!k.web || k.t !== "text" || !placed(k)) return false; const T = treeOf(v), b = up || T.ups(k).find((p) => p.b && !isBox(p)); if (!b || !b.b || !b.web || isBox(b) || /^(row|item)$/.test(b.t)) return false;
    const out = (x) => x.r[0] >= b.r[0] + b.r[2] || x.r[0] + x.r[2] <= b.r[0] || x.r[1] >= low(b) || low(x) <= b.r[1]; if (!out(k)) return false;
    if (!T.said.has(b.i)) T.said.set(b.i, T.under(b).some((x) => x.t === "text" && words(x.n) && !out(x))); return T.said.get(b.i);
  };
  const isBox = (n) => /^(table|grid|list|tree)$/.test(n.t);
  const ON = /(^|[\s_-])(on|active|checked|enabled?|selected|true|bat|is-?on)(?=$|[\s_-])/i;
  const madeAs = (v, n) => {
    if (!n.b || !n.l || n.f || isBox(n) || !/^(group|pane|custom|image)$/.test(n.t)) return "";
    const [, , wide, high] = n.r; return words(inner(v, n)) ? wide >= 60 && wide >= 2 * high ? "select" : "" : high <= 60 && wide >= 1.5 * high && wide <= 2.8 * high ? "switch" : "";
  };
  const control = (v, n, labels) => {
    if (/^System\./.test(n.id || "") && (treeOf(v).by.get(n.p) || {}).t === "item") return null; // các cột của một tệp trong File Explorer
    const c = { selector_id: v.id + ":" + n.i, disabled: !!n.dis, frame: n.w, bounds: { x: n.r[0], y: n.r[1], width: n.r[2], height: n.r[3] }, name: clean(n.l || n.n || n.help), text: "", value: "", tag: "", type: "", role: "" };
    Object.defineProperty(c, "node", { value: n, enumerable: false }); const as = (more) => Object.assign(c, more);
    // Ô chọn, công tắc do trang web tự làm bằng một khối thường: tên là chữ đứng cạnh, giá trị là chữ bên trong, còn công tắc thì chỉ tên lớp nói đang bật hay tắt.
    const made = madeAs(v, n); if (made) return as({ made, ...(made === "select" ? { role: "combobox", type: "custom-select", value: inner(v, n), text: inner(v, n), note: "drawn by the page" } : { role: "switch", value: ON.test(n.cls || "") ? "checked" : "unchecked", note: "drawn by the page" + (n.cls ? ', class "' + short(n.cls, 40) + '"' : "") }) });
    if (n.f) {
      // Trên trang web, có cả nhãn lẫn tên nghĩa là tên ấy chỉ là lời nhắc vẽ mờ trong ô: gọi ô bằng tên nào cũng được.
      if (n.web && n.l && n.n && bare(n.l) !== bare(n.n)) { c.alts = [clean(n.n)]; c.note = 'hint "' + short(n.n, 40) + '"'; }
      if (!c.name && !n.rich && n.t !== "document" && /\p{L}{3}/u.test(n.id || "")) c.name = "[" + n.id + "]";
      if (n.pwd) return as({ tag: "input", type: "password", role: "textbox" });
      if ("on" in n) return as({ tag: "input", type: n.t === "radio" ? "radio" : "checkbox", role: n.t === "radio" ? "radio" : "checkbox", value: n.on ? "checked" : "unchecked" });
      const locked = c.disabled || !/[vr]/.test(n.can || "") && !n.rich && !("date" in n) && n.t !== "combobox";
      if (n.rich || n.t === "document") {
        // Lời nhắc trang vẽ trong ô trống ("Ghi chú cho kho…"), hay một dòng đang có trong ô: gọi ô bằng chữ ấy cũng được. Câu đứng trên mà đã có số liệu ("Tổng: 34.300.000 đ") thì không phải nhãn.
        const drawn = clean(n.ph), hint = drawn || (n.web && n.rich && !/\n/.test(n.v || "") && clean(n.v).length <= 60 ? clean(n.v) : ""), alts = [...(n.alts || []), ...(hint ? [hint] : [])];
        if (hint && n.l && !n.alts && /:\s*\S/.test(n.l) || drawn && !c.name) c.name = hint; if (drawn && bare(c.name) !== bare(drawn)) c.note = 'hint "' + short(drawn, 40) + '"';
        return as({ contentEditable: true, role: "textbox", name: c.name || "Nội dung", text: String(n.v ?? ""), disabled: locked, ...(alts.length ? { alts } : {}) });
      }
      if (n.t === "combobox") return as({ role: "combobox", type: "custom-select", value: String(n.v ?? ""), options: n.opts });
      if ("date" in n) return as({ tag: "input", role: "textbox", type: DAY.test(n.date) ? "time" : "date", value: n.date || String(n.v ?? "") });
      if (n.t === "spinner" || n.t === "slider") return as({ tag: "input", role: "spinbutton", type: n.t === "slider" ? "range" : "number", value: String(n.v ?? "") });
      return as({ tag: n.r[3] > 60 ? "textarea" : "input", type: "text", role: "textbox", value: String(n.v ?? ""), disabled: locked });
    }
    if ((n.t === "button" || n.t === "splitbutton") && "on" in n) return as({ role: "switch", value: n.on ? "checked" : "unchecked", name: words(n.n) ? c.name : clean(n.help || n.n || n.id) });
    // Nút chỉ có ký hiệu ("+", "➤") thì lời nhắc khi rê chuột mới là tên; không có cả hai thì gọi bằng mã của nó.
    if (n.t === "button" || n.t === "splitbutton") return as({ tag: "button", name: words(n.n) ? clean(n.n) : clean(n.help) || clean(n.n) || (n.id ? "[" + n.id + "]" : ""), text: clean(n.n) });
    const role = { link: "link", tab: "tab", menuitem: "menuitem", item: "option", treeitem: "treeitem" }[n.t];
    if (role) return as({ tag: "a", role, name: clean(n.n) || inner(v, n) || clean(n.help) });
    if (n.t === "row") return as({ tag: "a", role: "gridcell", name: clean(n.v) || inner(v, n) || clean(n.n) });
    if (n.t === "header" || n.t === "headeritem") return clean(n.n) ? as({ role: "columnheader" }) : null;
    if (n.t === "window") return n.p === undefined && n.w === v.w ? null : as({ role: "dialog" });
    if (n.b && !isBox(n)) return as(words(n.n) || n.help ? { tag: "button", name: words(n.n) ? clean(n.n) : clean(n.help), text: inner(v, n) } : { tag: "a", role: "option", name: inner(v, n) || clean(n.n) || (n.id ? "[" + n.id + "]" : "") });
    if (n.t === "text") return hung(v, n) ? as({ tag: "a", role: "option" }) : labels.has(clean(n.n)) ? null : as({ tag: "span" });
    return null;
  };
  /** Hộp thoại của chính trang web đang mở: hộp trang tự làm (aria-modal), hay hộp hỏi do trình duyệt vẽ khi trang gọi confirm, alert. Hộp sau đứng ngoài phần trang. */
  const asking = (v, n) => { const T = treeOf(v), all = T.under(n); return !!n.n && n.p !== undefined && !T.ups(n).some((p) => p.t === "document") && !all.some((k) => k.t === "document") && all.some((k) => k.t === "button"); };
  const overlay = (v) => v.modal || v.found ? null : v.nodes.filter((n) => shows(n) && (n.modal || n.web && n.t === "window" && asking(v, n))).at(-1) || null;
  /**
   * Phần đang dùng được của cửa sổ. Hộp thoại của trang web mở ra thì phần trang phía sau không bấm được nữa mà vẫn nằm đủ trong cây: bỏ những gì đứng trước hộp ấy.
   * Đứng sau nó là danh sách thả xuống, câu báo mà trang gắn vào cuối: giữ lại.
   */
  const front = (v) => {
    if (v.front) return v.front; const box = overlay(v), f = box ? { ...v, over: box, nodes: v.nodes.filter((n) => !n.web || n.i >= box.i) } : v;
    Object.defineProperty(v, "front", { value: f, enumerable: false }); return f;
  };
  const controlsOf = (v) => {
    if (v.controls) return v.controls;
    const labels = new Set(v.nodes.filter((n) => n.f || madeAs(v, n)).map((n) => clean(n.l || n.n)).filter(Boolean)), all = [];
    for (const n of v.nodes) if (v.found || n.t === "menuitem" || (n.r[2] > 0 && n.r[3] > 0)) { const c = control(v, n, labels); if (c && (c.name || n.f)) all.push(c); }
    // Ô nhập nằm trong từng dòng của bảng: tên là tiêu đề cột, còn chữ đầu của dòng cho biết là dòng nào.
    const heads = new Map();
    for (const c of all) if (c.node.f) {
      const box = inBox(v, c.node); if (!box || box.t === "tree") continue; if (!heads.has(box.i)) heads.set(box.i, headsOf(v, box)); const { names, at, low } = heads.get(box.i), n = c.node; if (!names.length || n.r[1] < low - 4) continue;
      const up = treeOf(v).ups(n), line = up[up.findIndex((p) => p.i === box.i) - 1], key = line && [line, ...treeOf(v).under(line)].find((x) => !x.f && !treeOf(v).ups(x).some((p) => p.f) && /^(row|text|item|link)$/.test(x.t) && words(x.n) && !treeOf(v).under(x).some((k) => words(k.n))); if (!line) continue;
      const col = names[at(n.r[0] + n.r[2] / 2)] || ""; c.line = key ? clean(key.n) : ""; if (!c.name || c.name[0] === "[") c.name = col; else if (col && bare(col) !== bare(c.name)) c.alts = [...(c.alts || []), col];
    }
    // Phần đang khuất vẫn bấm được, nhưng trùng tên với thứ đang hiện thì thứ đang hiện được chọn.
    const seen = new Set(all.filter((c) => shows(c.node)).map((c) => bare(c.name))), list = all.filter((c) => shows(c.node) || c.node.f || !seen.has(bare(c.name)));
    // Hai ô cùng nhãn: ghi thêm tên khung chứa mỗi ô.
    const same = new Map(); for (const c of list) if (c.node.f) same.set(bare(c.name), (same.get(bare(c.name)) || 0) + 1);
    for (const c of list) if (c.line) c.note = "row " + short(c.line, 40); else if (c.node.f && same.get(bare(c.name)) > 1) { const up = treeOf(v).ups(c.node).find((p) => /^(group|pane|custom|tab)$/.test(p.t) && words(p.n)); if (up) c.note = "in " + short(up.n, 40); }
    Object.defineProperty(v, "controls", { value: list, enumerable: false });
    return list;
  };

  // ---- Bảng, danh sách, cây, chữ ----
  const CELL = /^([A-Z]{1,3})(\d{1,7})$/, colNo = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0), colName = (n) => n > 0 ? colName(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + (n - 1) % 26) : "";
  /** Trang tính: mỗi ô mang địa chỉ làm mã. Cột gọi bằng chữ cái, thêm cột "#" là số dòng, đủ để viết lại địa chỉ ô. */
  const cellsOf = (all, box) => {
    const cells = all.filter((n) => n.p === box.i && CELL.test(n.id || "")); if (cells.length < 4) return null;
    const full = cells.filter((n) => clean(n.v)), rows = new Map();
    for (const n of full) { const [, col, no] = CELL.exec(n.id); if (!rows.has(no)) rows.set(no, { node: n, y: mid(n), h: n.r[3], cells: { "#": no } }); const row = rows.get(no); row.cells[col] = clean(n.v); if (n.sel) row.sel = true; }
    return { columns: ["#", ...[...new Set(full.map((n) => CELL.exec(n.id)[1]))].sort((a, b) => colNo(a) - colNo(b))], rows: [...rows.values()].sort((a, b) => a.cells["#"] - b.cells["#"]) };
  };
  /** Các cột của một bảng, theo hàng tiêu đề trên cùng; hai cột trùng tên thì cột sau thêm "#2". */
  const headsOf = (v, box) => {
    const T = treeOf(v), all = T.under(box), isHead = (n) => /^header(item)?$/.test(n.t) || /button$/.test(n.t) && (T.by.get(n.p) || {}).t === "header", names = [];
    const heads = all.filter((n) => isHead(n) && placed(n) && clean(n.n) && n.n !== "Top Left Header Cell" && !T.under(n).some(isHead)), bareGrid = new Map();
    // Lưới WinForms giấu hàng tiêu đề thì tên cột vẫn nằm trong tên ô.
    if (!heads.length) for (const n of all) { const cell = / Row \d+$/.exec(n.n || ""); if (cell && placed(n) && !bareGrid.has(n.n.slice(0, cell.index))) bareGrid.set(n.n.slice(0, cell.index), { n: n.n.slice(0, cell.index), r: n.r }); }
    const top = Math.min(...heads.map((n) => n.r[1])), cols = (heads.length ? heads.filter((n) => n.r[1] < top + 6) : [...bareGrid.values()]).sort((a, b) => a.r[0] - b.r[0]);
    for (const c of cols) { let name = clean(c.n); for (let k = 2; names.includes(name); k++) name = clean(c.n) + "#" + k; names.push(name); }
    return { isHead, cols, names, low: heads.length ? Math.max(...cols.map((n) => n.r[1] + n.r[3])) : -Infinity, at: (x) => cols.findIndex((c) => x >= c.r[0] - 1 && x < c.r[0] + c.r[2]) };
  };
  /**
   * Bảng của WinForms, WPF, Windows và trang web dựng cây mỗi loại một kiểu, nên đọc theo chỗ đứng: tiêu đề cột ở hàng trên cùng, mỗi ô
   * thuộc cột nằm ngay trên nó. Dòng đang khuất không có chỗ đứng thì theo số thứ tự ghi trong tên hay mã của ô.
   */
  const tableOf = (v, box) => { if (!v.tables) Object.defineProperty(v, "tables", { value: new Map(), enumerable: false }); if (!v.tables.has(box.i)) v.tables.set(box.i, builtOf(v, box)); return v.tables.get(box.i); };
  const builtOf = (v, box) => {
    const T = treeOf(v), all = T.under(box), cells = cellsOf(all, box); if (cells) return cells;
    const { isHead, names, low, at } = headsOf(v, box), rows = [], done = new Set(), col = (n) => at(n.r[0] + n.r[2] / 2); if (!names.length) return null;
    const text = (n) => "on" in n ? (n.on ? "on" : "off") : clean(n.t === "row" || n.t === "edit" || n.f ? n.v ?? n.n : n.n);
    const put = (row, k, s) => { if (k < 0 || !s) return; const had = row.cells[names[k]]; row.cells[names[k]] = !had ? s : had.includes(s) ? had : had + " " + s; };
    const line = (n, key, y) => { let row = rows.find((r) => key !== undefined ? r.key === key : Math.abs(r.y - y) < Math.max(6, Math.min(r.h, n.r[3]) / 2)); if (!row) rows.push(row = { key, y, h: n.r[3], node: n, cells: {} }); if (n.sel) row.sel = true; return row; };
    for (const n of all) {
      if (done.has(n.i) || isHead(n)) continue;
      const kids = T.under(n).filter((k) => !isHead(k) && !T.ups(k).some((p) => p.i !== n.i && isHead(p) && T.ups(p).some((q) => q.i === box.i)));
      if (placed(n) && n.r[1] < low - 4 && !/^(item|row)$/.test(n.t)) continue;
      // Ô của DataGridView tên là "Khách Row 5".
      const cell = / Row (\d+)$/.exec(n.n || ""), name = cell && names.indexOf(clean(n.n.slice(0, cell.index)));
      if (cell && name >= 0) { put(line(n, Number(cell[1]), mid(n)), name, clean(n.v ?? "") || ("on" in n ? text(n) : "")); continue; }
      const left = placed(n) ? at(n.r[0] + 2) : 0, whole = kids.length && (n.t === "item" || !placed(n) || kids.some((k) => placed(k) && col(k) >= 0 && col(k) !== left));
      if (whole) {
        const row = { y: mid(n), h: n.r[3], node: n, cells: {}, ...(n.sel ? { sel: true } : {}) }; let first = false; rows.push(row);
        kids.forEach((k, i) => { done.add(k.i); const sub = /^ListViewSubItem-(\d+)$/.exec(k.id || ""), c = sub ? Number(sub[1]) : placed(k) ? col(k) : kids.length === names.length ? i : i + 1; if (c === 0) first = true; put(row, c < names.length ? c : -1, text(k)); });
        if (n.t === "item" && !first) put(row, 0, clean(n.n)); continue;
      }
      if (placed(n)) put(line(n, undefined, mid(n)), n.t === "item" ? left : col(n), text(n));
    }
    const list = rows.filter((r) => Object.keys(r.cells).length); if (list.every((r) => placed(r.node))) list.sort((a, b) => a.y - b.y); else if (list.every((r) => r.key !== undefined)) list.sort((a, b) => a.key - b.key);
    return { columns: names, rows: list };
  };
  const inBox = (v, n) => treeOf(v).ups(n).find(isBox);
  const outer = (v) => v.nodes.filter((n) => isBox(n) && reach(n) && !inBox(v, n));
  /** Gọi một bảng, một danh sách bằng gì: tên của nó, không có thì tiêu đề cột mà bảng khác không có, cùng lắm là loại kèm số thứ tự (list, list#2). */
  const callsOf = (v, all) => {
    const heads = new Map(all.map((b) => [b, (tableOf(v, b) || { columns: [] }).columns]));
    return (b) => { const k = all.filter((x) => x.t === b.t && !(x.l || x.n)).indexOf(b); return b.l || b.n || heads.get(b).find((c) => words(c) && all.every((x) => x === b || !heads.get(x).some((y) => bare(y) === bare(c)))) || b.t + (k > 0 ? "#" + (k + 1) : ""); };
  };
  const rolls = (n) => /c/.test(n.can || "") && reach(n);
  /** Trang web hay để cả danh sách nằm dài trong một khung cuộn khác. */
  const ownRoll = (v, b) => [b, ...treeOf(v).under(b)].find(rolls), frameRoll = (v, b) => { const list = treeOf(v).ups(b).filter(rolls); return list.find((n) => b.r[1] < n.r[1] - 2 || low(b) > low(n) + 2) || (blankOf(v, b).rows ? list[0] : undefined); };
  /** Phần khung cuộn đang lộ ra, từ điểm ảnh nào tới điểm ảnh nào: đáy cửa sổ hay khung bên ngoài có khi cắt mất một khúc. */
  const openOf = (v, pane) => [pane, ...treeOf(v).ups(pane).filter((n) => rolls(n) || n.t === "document")].reduce(([a, b], n) => [Math.max(a, n.r[1]), Math.min(b, low(n))], [-Infinity, Infinity]);
  /**
   * Chỗ trống ngay trên (above) và ngay dưới (below) một danh sách mà trang không kể gì ở đó, tính bằng điểm ảnh: còn dòng chưa dựng. Nhiều trang chỉ dựng những dòng gần khung nhìn rồi dời
   * cả khung danh sách theo, nên nhìn riêng danh sách thì dòng đầu chạm đỉnh, dòng cuối chạm đáy, tưởng là đã đủ. Trống chưa bằng dòng thấp nhất thì coi là lề. head, tail: hai chỗ ấy chứa được
   * bao nhiêu dòng; chỗ trống đang hiện ngay cạnh danh sách thì không tính, vì trang đứng yên bao giờ cũng dựng đủ những dòng đang hiện. rows: cộng cả hai.
   */
  const blankOf = (v, box) => {
    if (!v.blanks) Object.defineProperty(v, "blanks", { value: new Map(), enumerable: false }); if (v.blanks.has(box.i)) return v.blanks.get(box.i);
    const T = treeOf(v), pane = T.ups(box).find(rolls), out = { rows: 0, head: 0, tail: 0, above: 0, below: 0 }; v.blanks.set(box.i, out); if (!box.web || !pane || !pane.pg) return out;
    const high = itemsOf(v, box).filter(placed).map((n) => n.r[3]), step = median(high); if (!step) return out; const least = Math.max(high[0], step / 2);
    const [a, b] = openOf(v, pane), range = (b - a) * (100 / pane.pg - 1); let top = pane.r[1] - range * pane.at / 100, till = top + range + pane.r[3];
    const mine = new Set([box, ...T.ups(box), ...T.under(box)].map((n) => n.i)); for (const n of T.under(pane)) if (!mine.has(n.i) && placed(n)) { if (low(n) <= box.r[1] + 2) top = Math.max(top, low(n)); else if (n.r[1] >= low(box) - 2) till = Math.min(till, n.r[1]); }
    const some = (px) => px > 0.9 * least ? px : 0, above = some(box.r[1] - top), below = some(till - low(box)), head = box.r[1] <= a + step ? Math.ceil(above / step) : 0, tail = low(box) >= b - step ? Math.ceil(below / step) : 0; return Object.assign(out, { above, below, head, tail, rows: head + tail });
  };
  /** Những danh sách có thể còn dòng chưa được dựng ra. WinForms, Win32 thì kể đủ mọi dòng (all). */
  const longOf = (v) => outer(v).filter((b) => b.t !== "tree" && !b.all && (ownRoll(v, b) || frameRoll(v, b)));
  /**
   * Số dòng thật của một danh sách chỉ dựng những dòng đang hiện, đoán theo phần đang thấy của thanh cuộn, hay theo chỗ trống mà trang web chừa cho phần còn lại. 0: không có dấu hiệu nào.
   */
  const guessed = (v, box, known) => {
    if (box.pg) return Math.round(known.filter(shows).length * 100 / box.pg); if (blankOf(v, box).rows > 3) return known.length + blankOf(v, box).rows; if (!box.web || known.length < 3 || !frameRoll(v, box)) return 0;
    const list = known.filter(placed).sort((a, b) => a.r[1] - b.r[1]), steps = list.slice(1).map((n, k) => n.r[1] - list[k].r[1]).filter((d) => d > 4).sort((a, b) => a - b), step = steps[steps.length >> 1];
    return step && box.r[3] - low(list.at(-1)) + list[0].r[1] > 4 * step ? Math.round(box.r[3] / step) - 1 : 0;
  };
  const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  /**
   * Thước đo một danh sách trên trang web, tính bằng điểm ảnh. Trang kể đúng chỗ của từng dòng, kể cả những dòng nó dựng sẵn ngoài khung nhìn, nên khỏi đoán theo số dòng.
   * Mỗi lần đọc (page): đang ở phần trăm nào của quãng cuộn (at), khung nhìn chiếm mấy phần trăm (page), chỗ của cả danh sách (box), các dòng (rows).
   * own: chính danh sách là khung cuộn. cap: hàng tiêu đề bám ở đỉnh cao bao nhiêu.
   */
  const rulerOf = (v, pane, cap, own) => {
    const [top, till] = openOf(v, pane), from = top + cap, unit = Math.max(1, till - top); // Chromium tính phần trăm theo phần khung nhìn thấy được
    const y = (x) => x.n.r[1], end = (x) => low(x.n), range = (page) => unit * (100 / page.page - 1), floor = (page) => page.box[1] + page.box[3]; let base = null;
    const step = (page) => median(page.rows.slice(1).map((x, k) => y(x) - y(page.rows[k])).filter((d) => d > 4)) || (page.rows[0] ? page.rows[0].n.r[3] : 0);
    /**
     * Trước những dòng nào (k) có chỗ hở lớn hơn khoảng cách thường thấy hơn more điểm ảnh, không kể chỗ của những thứ khác trong danh sách (others, như tiêu đề nhóm): ở giữa còn dòng
     * chưa dựng. Trang hay giữ lại dòng đang được chọn dù nó đã khuất rất xa.
     */
    const holes = (rows, others, more) => {
      let foot = -Infinity; const gaps = rows.map((x) => { const from = foot; foot = Math.max(foot, end(x)); return [from, y(x)]; }), wide = gaps.map(([a, b]) => b - a).filter((d) => d >= 0 && d < Infinity).sort((a, b) => a - b), usual = Math.min(wide[(wide.length - 1) >> 1] || 0, step({ rows }) / 2);
      const blank = (a, b) => { let bare = b - a, till = a; for (const n of others.filter((n) => n.r[1] >= a - 2 && low(n) <= b + 2).sort((x, y) => x.r[1] - y.r[1])) { bare -= Math.max(0, low(n) - Math.max(till, n.r[1])); till = Math.max(till, low(n)); } return bare; };
      return gaps.flatMap(([a, b], k) => k && b - a > usual + more && blank(a, b) > usual + more ? [k] : []);
    };
    /** Những dòng đang hiện, cùng những dòng dựng sẵn liền với chúng. Rỗng: khung nhìn không có dòng nào. */
    const near = (rows, others) => {
      const [a, b] = [rows.findIndex((x) => end(x) > top), rows.findLastIndex((x) => y(x) < till)]; if (a < 0 || b < a) return [];
      const cuts = holes(rows, others, 4); return rows.slice(cuts.filter((k) => k <= a).at(-1) || 0, cuts.find((k) => k > b));
    };
    /** Trang chừa sẵn chỗ cho những dòng chưa dựng: đỉnh và đáy của khung danh sách là đỉnh và đáy thật. Có trang lại để khung ôm vừa những dòng đang dựng rồi dời cả khung theo. */
    const sized = (page) => { const rows = page.rows.length ? page.rows : page.all || []; return !own && rows.length > 0 && (Math.max(y(rows[0]) - page.box[1] - cap, floor(page) - end(rows.at(-1))) > step({ rows }) || !page.rows.length && holes(rows, [], step({ rows })).length > 0); }, real = (page) => sized(page) || !own && page.at <= 0.1;
    /** Một chỗ trên màn hình là chỗ nào trong cả trang dài nằm trong khung cuộn. */
    const place = (page, y) => base !== null && sized(page) ? y - page.box[1] + base : y - pane.r[1] + page.at / 100 * range(page);
    /** Cuộn thêm ngần ấy điểm ảnh thì tới phần trăm nào. */
    const to = (page, px) => Math.max(0, Math.min(100, page.at + 100 * px / range(page)));
    /** Đã cuộn hết cỡ. Tính bằng điểm ảnh: ở danh sách vài nghìn dòng, một phần nghìn quãng cuộn đã là mấy dòng. */
    const last = (page) => range(page) * (100 - page.at) < 200;
    /** Dòng cuối còn cách đáy khung, hay đáy danh sách nếu đáy ấy đang hiện, bao nhiêu điểm ảnh. Đã cuộn hết cỡ thì tính tới đáy thật của khung, kể cả khi nó thò ra ngoài cửa sổ. */
    const lack = (page) => (real(page) ? last(page) ? floor(page) : Math.min(till, floor(page)) : last(page) ? low(pane) : till) - (page.rows.length ? end(page.rows.at(-1)) : from);
    /** Trang chưa kịp dựng những dòng ở chỗ mới: khung nhìn còn trống. */
    const hollow = (page) => {
      const a = real(page) ? Math.max(from, page.box[1] + cap) : from, b = real(page) ? Math.min(till, floor(page)) : till; if (b - a < Math.min(step(page) / 2, 8)) return false;
      return !page.rows.length || holes(page.rows.filter((x) => end(x) > top && y(x) < till), page.others, step(page) * 0.9).length > 0 || y(page.rows[0]) > a + step(page) * (page.at <= 0.1 || a > from ? 0.5 : 1) || lack(page) > step(page) * (last(page) || real(page) && floor(page) <= till ? 0.5 : 1);
    };
    /** Còn trống phía trên dòng đầu, khi đang đứng ở đầu danh sách. */
    const late = (page) => page.rows.length > 0 && y(page.rows[0]) - Math.max(from, page.box[1] + cap) > 0.9 * step(page);
    /** Đã tới đáy danh sách, dù bên dưới nó trang còn thứ khác. */
    const ended = (page) => last(page) || sized(page) && floor(page) <= till + 2;
    /** Chỗ xa nhất cuộn tới được mà những dòng dựng sẵn phía trên khung nhìn (over) còn chạm mấy dòng cuối của lần đọc này, và không quá đáy danh sách. */
    const next = (page, over) => Math.min(sized(page) ? Math.max(1, floor(page) - till + 1) : Infinity, Math.max(unit / 2, end(page.rows.at(-1)) - top - 2.5 * step(page) + (over && page.at > 0.1 ? Math.max(0, top - y(page.rows[0])) : 0)));
    /** Còn phải cuộn bao nhiêu điểm ảnh để dòng này nằm trọn trong khung nhìn, không bị hàng tiêu đề bám ở đỉnh che; 0 là đã thấy trọn. */
    const off = (x) => y(x) >= from - 2 && (end(x) <= till + 2 || x.n.r[3] > till - from) ? 0 : x.n.r[3] > till - from ? y(x) - from : (y(x) + end(x) - from - till) / 2;
    /** Dòng nằm trọn trong khung cuộn, chỉ là chỗ ấy của khung đang ở ngoài cửa sổ, mà trang thì còn cuộn tới được. */
    const inside = (x) => y(x) >= pane.r[1] - 2 && end(x) <= low(pane) + 2 && treeOf(v).ups(pane).some(rolls);
    return { inside, top, to, range, step, sized, hollow, late, ended, lack, next, off, place, holes, near, begin: (page) => { base = null; base = place(page, page.box[1]); }, peeks: (x) => y(x) < till - 4 && end(x) > from + 4 };
  };
  const collate = new Intl.Collator("vi", { numeric: true, sensitivity: "accent" });
  /** Thứ tự hai giá trị trong một cột đã xếp: ngày theo lịch, số bỏ dấu ngăn hàng nghìn, còn lại theo bảng chữ cái, "MH9" đứng trước "MH10". */
  const order = (a, b) => {
    const [x, y] = [a, b].map((s) => { const d = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); return d ? d[3] * 1e4 + d[2] * 100 + Number(d[1]) : /^-?\d[\d.,\s]*$/.test(s) ? Number(s.replace(/[.,\s]/g, "")) : NaN; });
    return isNaN(x) || isNaN(y) ? collate.compare(a, b) : x - y;
  };
  const rowText = (t, r) => t.columns.map((c) => short(r.cells[c] ?? "", 60)).join(" | ");
  const itemsOf = (v, box) => { const all = treeOf(v).under(box), made = all.filter((n) => /^(item|row|treeitem)$/.test(n.t)); return made.length ? made : all.filter((n) => n.b && n.t !== "button" && !treeOf(v).ups(n).some((k) => k.b)); };
  const pathOf = (v, n) => [...treeOf(v).ups(n).filter((p) => p.t === n.t).reverse(), n].map((p) => clean(p.n)).join(" > ");
  /** Mỗi dòng một điều có trên cửa sổ, trừ ô điền. Dùng để đọc, để chờ chữ và để biết lệnh vừa rồi làm đổi gì. near: chỉ những gì đang nằm trong khung nhìn. */
  const linesOf = (v, fields, near) => {
    const key = (fields ? "full" : "lines") + (near ? "Near" : ""), on = near ? shows : reach; if (v[key]) return v[key]; const lines = []; Object.defineProperty(v, key, { value: lines, enumerable: false });
    const used = new Set(), tables = new Map(outer(v).map((b) => [b.i, tableOf(v, b)]));
    for (const c of controlsOf(v)) {
      const n = c.node; if (!on(n) || used.has(n.i)) continue;
      if (c.made) { for (const k of treeOf(v).under(n)) if (!hung(v, k, n)) used.add(k.i); lines.push(c.name + ": " + (c.made === "switch" ? c.value === "checked" ? "on" : "off" : c.value)); continue; }
      if (n.f) { if (fields) { const text = "on" in n ? (n.on ? "on" : "off") : c.contentEditable ? c.text : c.value; lines.push((c.name ? c.name + ": " : "") + text); } continue; }
      const box = inBox(v, n), table = box && tables.get(box.i);
      if (table) { if (!used.has("t" + box.i)) { used.add("t" + box.i); lines.push(table.columns.join(" | "), ...table.rows.filter((r) => on(r.node)).map((r) => rowText(table, r))); } continue; }
      if (c.role === "option" || c.role === "gridcell") for (const k of treeOf(v).under(n)) if (!hung(v, k, n)) used.add(k.i);
      if (c.name) lines.push(c.name);
    }
    return lines;
  };
  /** Ô tên tệp của hộp Mở, Lưu do Windows vẽ. */
  const fileField = (n) => n.f && shows(n) && (/^(1148|1001)$/.test(n.id || "") || /^(file name|ten tep|ten tap tin)/.test(fold(n.l || n.n)));
  const dialogOf = (v) => {
    const tops = v.tops.filter((t) => !t.main && t.enabled !== false), top = v.modal ? tops.find((t) => t.title) || tops[0] : tops.find((t) => t.cls === "#32770"), box = overlay(v);
    if (!top && box) {
      const all = treeOf(v).under(box).filter(reach), text = all.filter((n) => n.t === "text" && words(n.n) && !treeOf(v).ups(n).some((p) => p.b)).map((n) => clean(n.n)), title = clean(box.n) || text[0] || "", said = text.filter((s) => s !== title);
      const d = { title: short(title), text: short(said.join(" "), 600), buttons: all.filter((n) => /button$/.test(n.t) && words(n.n)).map((n) => clean(n.n)).slice(0, 12) };
      const own = new Set([box, ...treeOf(v).under(box)].map((n) => n.i)); Object.defineProperty(d, "said", { value: said, enumerable: false }); Object.defineProperty(d, "lines", { value: () => linesOf({ ...v, nodes: v.nodes.filter((n) => own.has(n.i)) }, true), enumerable: false }); return d;
    }
    if (!top) return null;
    const of = v.nodes.filter((n) => n.w === top.w && shows(n)); if (of.some(fileField)) return { title: top.title, text: "file dialog, answer with w.choose('D:/path/name.ext')", buttons: of.filter((n) => /button$/.test(n.t) && /^[12]$/.test(n.id || "")).map((n) => clean(n.n)) };
    const text = of.filter((n) => n.t === "text" || n.t === "edit" && !/v/.test(n.can || "")).map((n) => clean(n.n || n.v)).filter((s) => s && s !== top.title);
    return { title: top.title, text: short(text.join(" "), 600), buttons: of.filter((n) => /button$/.test(n.t) && words(n.n)).map((n) => clean(n.n)).slice(0, 12) };
  };

  // ---- Nút của một dòng, một khối: 'PT0213 > Sửa' ----
  /** Các khung chứa một điều khiển, từ ngoài vào, kể cả những khung không tên mà danh sách điều khiển không có. */
  const chain = (v, n) => { const list = []; for (let i = n.i; i !== undefined && i >= 0; i = v.ups ? v.ups[i] : (treeOf(v).by.get(i) || {}).p) list.push(i); return list.reverse(); };
  const line = (a, b) => Math.abs(mid(a) - mid(b)) < Math.max(a.r[3], b.r[3]) / 2;
  const isPress = (c) => /^(button|a)$/.test(c.tag) || /^(switch|checkbox|radio)$/.test(c.role) || !!c.made;
  /**
   * Mỗi dòng hay mỗi khối thường có một nút cùng tên. Nút thuộc về chữ nào thì chung với chữ ấy cái khung nhỏ nhất; nhiều nút chung một khung thì lấy
   * nút cùng hàng ngang. Không chắc thì báo cho AI chọn, không bấm bừa: bấm nhầm Xóa là mất một dòng khác. Trả về null khi không có chữ ấy.
   * field: tìm ô để điền thay vì nút để bấm.
   */
  const inBlock = (v, parts, field = false) => {
    const T = treeOf(v), want = parts.at(-1), said = parts.slice(0, -1).flatMap((s) => clean(s).split(" | ")).map(bare).filter(Boolean), known = new Map(), path = (n) => known.get(n.i) || known.set(n.i, chain(v, n)).get(n.i);
    const common = (a, b) => { const p = path(a), q = path(b); let k = 0; while (k < p.length && p[k] === q[k]) k++; return k; }, holds = (a, b) => a !== b && path(b).includes(a.i);
    /** Chữ đúng nguyên một ô; không có thì chữ nằm trong một câu dài hơn, lấy phần tử trong cùng. */
    const at = (one) => {
      const own = (n) => [n.n, n.v, n.l].filter(Boolean).map(bare), whole = v.nodes.filter((n) => own(n).includes(one)); if (whole.length) return whole.filter((n) => !whole.some((x) => holds(n, x)));
      const part = v.nodes.filter((n) => n.t !== "document" && n.t !== "window" && own(n).some((s) => (" " + s.replace(/[^\p{L}\p{N}]+/gu, " ") + " ").includes(" " + one.replace(/[^\p{L}\p{N}]+/gu, " ") + " "))); return part.filter((n) => !part.some((x) => holds(n, x)));
    };
    const [first, ...more] = said.map(at); if (!first || !first.length || more.some((l) => !l.length)) return null;
    const all = field ? controlsOf(v).filter((c) => c.node.f || c.made).map((c) => [c.node, c]) : v.nodes.map((n) => [n, n.b || "on" in n ? control(v, n, new Set()) : null]).filter(([, c]) => c && isPress(c)), called = (test) => all.filter(([, c]) => [c.name, ...(c.alts || []), field ? "" : c.text].some((x) => x && test(x))).map(([n]) => n);
    const tiers = [(x) => bare(x) === bare(want), (x) => core(x) === core(want), (x) => fold(want) === bare(want) && fold(core(x)) === fold(core(want))], box = /^checkbox$/i.test(want.trim());
    let press = box ? all.filter(([, c]) => /^(checkbox|switch|radio)$/.test(c.role)).map(([n]) => n) : []; for (const test of tiers) if (!press.length) press = called(test); press = press.filter((b) => !press.some((x) => holds(b, x)));
    /** Chữ này là cả một mục menu bấm được: nút ở xa nó không phải nút của nó. */
    const menu = (a) => { const up = [a, ...T.ups(a)].find((n) => n.b && !/^(row|item)$/.test(n.t)); return !!up && bare(up.n || inner(v, up)) === bare(a.n); };
    const away = (p, q) => Math.hypot(Math.max(0, p.r[0] - q.r[0] - q.r[2], q.r[0] - p.r[0] - p.r[2]), Math.max(0, p.r[1] - q.r[1] - q.r[3], q.r[1] - p.r[1] - p.r[3]));
    /**
     * Thẻ hàng, khối tin trên trang web: khung của từng thẻ không có trong cây giao diện, nên tên, lời ghi, nút của mọi thẻ là anh em ngang hàng. Khi đó nút của
     * một thẻ là nút đầu tiên kể sau chữ ấy, đứng sát ngay dưới, và giữa hai bên không có chỗ nào giống ranh giới của hai thẻ. Còn ngờ thì trả về null.
     */
    const flat = (a, list, deep) => {
      const order = [...list].sort((x, y) => x.i - y.i), b = order.find((x) => x.i > a.i), before = order.filter((x) => x.i < a.i).at(-1), frame = path(a)[deep - 1]; if (!b || !a.web || menu(a)) return null;
      const texts = v.nodes.filter((n) => n.t === "text" && words(n.n) && reach(n) && path(n)[deep - 1] === frame && !T.ups(n).some((p) => p.b)), between = (from, to) => texts.filter((n) => n.i > from && n.i < to), run = between(a.i, b.i).filter((n) => !holds(a, n));
      const high = a.r[3], right = Math.min(Infinity, ...texts.filter((n) => n !== a && !run.includes(n) && line(n, a) && n.r[0] > a.r[0]).map((n) => n.r[0])); let [left, to, low, gap, last] = [a.r[0], a.r[0] + a.r[2], a, 0, 0];
      for (const n of [...run, b]) {
        const over = Math.min(to, n.r[0] + n.r[2]) > Math.max(left, n.r[0]), side = n.r[0] >= left - 4 && n.r[0] + n.r[2] / 2 < right, step = line(low, n) ? 0 : n.r[1] - low.r[1] - low.r[3];
        if (!over && !side || step < -4 || step > high * (n === b ? 1.5 : 0.8)) return null;
        if (n === b) last = step; else gap = Math.max(gap, step); if (n.r[1] + n.r[3] > low.r[1] + low.r[3]) low = n; left = Math.min(left, n.r[0]); to = Math.max(to, n.r[0] + n.r[2]);
      }
      // Nút đứng trước tên thẻ: nút vừa tìm được là của thẻ sau.
      if (before && away(before, a) <= Math.max(1, last)) return null;
      // Mỗi thẻ có mấy dòng chữ: khoảng cách giữa hai nút cùng tên cho biết. Chữ này đứng xa hơn thế thì thẻ của nó không có nút.
      const each = Math.min(...order.slice(1).map((x, k) => between(order[k].i, x.i).length)), above = v.nodes.filter((n) => n.i < a.i && reach(n) && words(n.n) && path(n)[deep - 1] === frame && Math.min(a.r[0] + a.r[2], n.r[0] + n.r[2]) > Math.max(a.r[0], n.r[0]) && n.r[1] + n.r[3] <= a.r[1] + 2).at(-1);
      const sure = !run.some((n) => Math.abs(n.r[3] - high) <= 1) || order.length > 1 && run.length < each || !!above && a.r[1] - above.r[1] - above.r[3] > 1.5 * gap + 4;
      return sure ? { a, b, up: path(a).slice(0, deep), said: [a, ...run] } : null;
    };
    const owner = (a) => {
      const near = press.filter((b) => b !== a && !holds(b, a)), deep = Math.max(0, ...near.map((b) => common(a, b))), even = near.filter((b) => common(a, b) === deep), list = even.length > 1 ? even.filter((b) => line(a, b)) : even;
      const b = list[0]; if (!b && !even.length) return null;
      /** Cạnh chữ này có chữ khác cùng cỡ, cùng khung, thẳng hàng với nó: có thể là nhiều thẻ nằm phẳng. */
      const loose = a.web && (list.length !== 1 || !line(a, b) && v.nodes.some((x) => x !== a && x.t === "text" && words(x.n) && reach(x) && Math.abs(x.r[3] - a.r[3]) <= 1 && common(x, b) === deep && !holds(x, b)));
      if (loose) { const one = flat(a, even, deep); if (one) return more.every((l) => l.some((y) => one.said.includes(y) || (flat(y, even, deep) || {}).b === one.b)) ? one : null; if (list.length === 1) return null; }
      if (list.length !== 1) return list.length ? { a, b: null } : null;
      if (menu(a) && !line(a, b) && Math.max(a.r[1] + a.r[3], b.r[1] + b.r[3]) - Math.min(a.r[1], b.r[1]) > 4 * Math.max(a.r[3], b.r[3])) return null;
      // Có chữ khác cùng cột hay cùng hàng với chữ này, cùng cỡ, mà lại gần nút hơn: nút ấy là của dòng khác, khối khác; dòng này không có nút.
      const peer = (x) => x !== a && words(x.n) && Math.abs(x.r[3] - a.r[3]) <= 1 && !holds(x, b) && !holds(b, x) && (Math.abs(x.r[0] - a.r[0]) <= 2 || Math.abs(x.r[1] - a.r[1]) <= 2 && !(line(a, b) && [x, ...T.ups(x)].some((p) => p.b && !/^(row|item)$/.test(p.t))));
      if (v.nodes.some((x) => peer(x) && common(x, b) > deep)) return null;
      return more.every((l) => l.some((y) => common(y, b) >= deep)) ? { a, b, up: path(a).slice(0, deep) } : null;
    };
    const got = first.map(owner).filter(Boolean), sure = got.filter((x) => x.b && !got.some((y) => y.b && y !== x && y.up.length > x.up.length && x.up.every((i, k) => y.up[k] === i))), targets = [...new Set(sure.map((x) => x.b))];
    const row = (x) => { if (x.said) return '"' + short(x.said.map((n) => clean(n.n)).join(" | "), 100) + '"'; const top = (x.up || path(x.a)).at(-1); return '"' + short(v.nodes.filter((n) => path(n).includes(top) && words(n.n) && !T.under(n).length && !n.b || n.t === "row" && path(n).includes(top) && words(n.n)).map((n) => clean(n.n)).join(" | ") || x.a.n, 100) + '"'; };
    if (targets.length > 1) throw new Error("có " + targets.length + ' chỗ khớp "' + parts.join(" > ") + '": ' + sure.slice(0, 6).map(row).join(", ") + ". Ghi thêm một chữ chỉ dòng đó có: w.click('" + clean(parts[0]) + " | chữ khác cùng dòng > " + clean(want) + "').");
    if (targets.length === 1) return field ? all.find(([n]) => n === targets[0])[1] : Object.assign(control(v, targets[0], new Set()), { name: parts.join(" > ") });
    // Có chữ ấy mà không có nút: kể những nút thật sự nằm cạnh nó.
    const by = first.map((a) => { const near = all.filter(([n, c]) => n !== a && words(c.name) && !/^(row|item)$/.test(n.t)).map(([n, c]) => [common(a, n), c.name]), deep = Math.max(0, ...near.map((x) => x[0])); return [deep, near.filter((x) => x[0] === deep).map((x) => x[1])]; }).sort((a, b) => b[0] - a[0])[0];
    return { missing: 'thấy "' + clean(parts.slice(0, -1).join(" > ")) + '" nhưng ' + (got.length ? "có nhiều " : "không có ") + (field ? "ô" : "nút") + ' "' + clean(want) + '" nào chắc chắn thuộc về nó.' + (by && by[1].length ? (field ? " Ô" : " Nút") + " gần nó nhất: " + [...new Set(by[1])].slice(0, 8).map((x) => short(x, 40)).join(" | ") + "." : "") };
  };

  // ---- Chữ chỉ có trong hình: ứng dụng tự vẽ thì cây giao diện không kể gì ----
  const few = (v) => !v.modal && v.nodes.filter(shows).length < 6;
  const drawn = (v) => (v.blank || []).length > 0;
  /** Chỗ này cây giao diện đã kể bằng chữ rồi. */
  const told = (v, x, y) => v.nodes.some((n) => shows(n) && (isBox(n) && treeOf(v).under(n).length || (n.f || n.b || /^(text|tab|menuitem|header|headeritem)$/.test(n.t)) && words(n.n || n.l || n.v || n.help)) && x >= n.r[0] && x < n.r[0] + n.r[2] && y >= n.r[1] && y < n.r[1] + n.r[3]);
  const { apart, differ, find, inRows, middle, phrase, rowText: rowSeen, seek, together } = (${drawnText.toString()})();

  const sections = (v, rows, told) => {
    const out = [], on = v.nodes.filter(reach), list = (name, items, max = 40) => { if (items.length) out.push(name + ": " + items.slice(0, max).join(" | ") + (items.length > max ? " | …+" + (items.length - max) : "")); };
    list("Tabs", on.filter((n) => n.t === "tab" && n.n).map((n) => short(n.n, 40) + (n.sel ? "*" : "")));
    list("Menu", on.filter((n) => n.t === "menuitem" && n.n).map((n) => short(pathOf(v, n), 60) + (n.dis ? " (locked)" : "") + (n.open ? " (open)" : "")));
    const inside = new Set();
    /** Nút lặp lại ở từng dòng: nói luôn cách bấm nút của đúng một dòng. */
    const tools = (v, box, cells) => {
      const press = new Map(), fields = new Map(), add = (m, s) => { if (words(s) && s.length <= 30) m.set(s, (m.get(s) || 0) + 1); }, often = (m) => [...m].filter(([, k]) => k > 1 && k >= cells.length / 2).map(([s]) => s).slice(0, 8);
      for (const n of treeOf(v).under(box)) if (reach(n) && n.b && !n.f && !/^(row|item|header|headeritem|treeitem)$/.test(n.t)) { const c = control(v, n, new Set()); if (c && isPress(c)) add(press, clean(c.name)); }
      const own = controlsOf(v).filter((c) => c.line && reach(c.node) && inBox(v, c.node) === box); for (const c of own) add(fields, c.name || ("on" in c.node ? "checkbox" : ""));
      const every = cells.flat().map(String), one = (own.find((c) => every.filter((x) => x === c.line).length === 1) || {}).line || every.find((s) => words(s) && s.length <= 40 && every.filter((x) => x === s).length === 1), a = often(fields), b = often(press); if (!one || !a.length && !b.length) return [];
      return ["  Each row has " + [...(a.length ? ["fields " + a.join(" | ") + ": w.fill({'" + one + " > " + a.at(-1) + "': value})"] : []), ...(b.length ? ["buttons " + b.join(" | ") + ": w.click('" + one + " > " + b[0] + "')"] : [])].join(", ")];
    };
    /** AI đọc bảng ở đây rồi đếm: còn dòng khuất thì phải nói, kẻo nó tưởng bấy nhiêu là hết. */
    const boxes = outer(v), calls = callsOf(v, boxes), how = (box, many) => "w.table(" + [...(boxes.filter((b) => b.t !== "tree").length > 1 ? ["'" + calls(box) + "'"] : []), ...(many > 200 ? ["{rows:" + many + "}"] : [])].join(",") + ")";
    const rest = (box, known, told) => {
      const guess = box.t === "tree" ? 0 : guessed(v, box, known); if (guess > known.length * 1.2 + 3) return ["  …about " + guess + " rows in all, " + how(box, Math.ceil(guess * 1.1)) + " returns them"];
      const all = Math.max(known.length, box.count || 0), left = all - told;
      return box.more && (!box.web || !guess) ? ["  …more rows, " + how(box, 0) + " reads on"] : left > 0 ? ["  …+" + left + " rows, " + how(box, all) + " returns all"] : [];
    };
    for (const box of boxes) {
      // Bảng nằm dưới khung nhìn của trang: kể vài dòng đầu cho biết nó là gì.
      const some = (list, max) => shows(box) ? list.filter((x) => shows(x.node || x)).slice(0, max) : list.slice(0, 3), table = tableOf(v, box); for (const n of treeOf(v).under(box)) inside.add(n.i); if (told && box.t === "grid") continue;
      const name = box.l || (box.n && !/^(DataGridView)$/.test(box.n) ? box.n : "");
      if (table) { const list = some(table.rows, rows); out.push("Table" + (name ? " " + short(name, 40) : "") + ": " + table.columns.join(" | "), ...list.map((r) => "  " + rowText(table, r) + (r.sel ? " (selected)" : "")), ...rest(box, table.rows.map((r) => r.node), list.length), ...tools(v, box, list.map((r) => Object.values(r.cells)))); continue; }
      const every = itemsOf(v, box), items = box.t === "tree" ? every.filter((n) => !n.off) : some(every, Infinity);
      if (box.t === "tree") list("Tree" + (name ? " " + short(name, 40) : ""), items.map((n) => short(pathOf(v, n), 80) + (n.open === false ? " >" : "") + (n.sel ? "*" : "")), rows * 2);
      else { list("List" + (name ? " " + short(name, 40) : ""), items.map((n) => [short(clean(n.n) || clean(n.v) || inner(v, n), 80), n.sel ? "*" : ""]).filter((x) => x[0]).map((x) => x.join("")), rows * 2); if (items.length) out.push(...rest(box, every, items.length)); }
    }
    // Ứng dụng web hay làm danh sách bằng các khối bấm được không tên: kể như một danh sách.
    const blocks = controlsOf(v).filter((c) => c.role === "option" && c.node.t !== "item" && reach(c.node) && !inside.has(c.node.i)), loose = blocks.filter((c) => shows(c.node));
    const names = [...new Set(loose.map((c) => c.name))], few = names.join("").length < 1500, more = blocks.length - loose.length; list("Items", [...names.map((s) => short(s, few ? 400 : 80)).slice(0, rows * 2), ...(names.length > rows * 2 ? ["…+" + (names.length - rows * 2)] : []), ...(more ? ["…+" + more + " when scrolled"] : [])], Infinity);
    const taken = new Set(blocks.flatMap((c) => treeOf(v).under(c.node).map((n) => n.i)));
    const text = [...new Set(controlsOf(v).filter((c) => c.tag === "span" && reach(c.node) && !inside.has(c.node.i) && !taken.has(c.node.i) && c.name !== v.title && !treeOf(v).ups(c.node).some((p) => p.b)).map((c) => c.name))];
    if (text.length) { let s = text.join(" | "); out.push("Text: " + (s.length > 1500 ? s.slice(0, 700) + " …… " + s.slice(-800) + " (w.read() returns all)" : s)); }
    // Mỗi thẻ, mỗi khối có một nút cùng tên: chỉ luôn cách bấm nút của đúng một thẻ. Nút trong bảng thì đã nói ở bảng.
    const same = new Map(); for (const n of on) if (n.b && !n.f && !/^(row|item|header|headeritem|treeitem|menuitem|tab)$/.test(n.t) && !/^(table|grid)$/.test((inBox(v, n) || {}).t)) { const c = control(v, n, new Set()); if (c && isPress(c) && words(c.name) && c.name.length <= 30) same.set(c.name, [...(same.get(c.name) || []), n]); }
    for (const [name, list] of [...same].filter(([, l]) => l.length > 1).slice(0, 4)) {
      const hit = (n) => { try { const c = inBlock(v, [n.n, name]); return !!c && c.node === list[0]; } catch { return false; } }, near = v.nodes.filter((n) => n.t === "text" && words(n.n) && n.n.length <= 40 && !/[>|]/.test(n.n) && reach(n) && n.i < list[0].i).slice(-5).find(hit);
      if (near) out.push(list.length + ' times "' + name + '", one per block: ' + "w.click('" + clean(near.n) + " > " + name + "')");
    }
    if (v.cut) out.push("Long list: only visible rows are read. w.click('row text') and w.form('text') also find hidden rows.");
    return out;
  };

  /** Phần dùng chung nói về trang web; ở đây là cửa sổ. */
  const say = (e) => {
    const text = msg(e).replace(/\bt\.(\w+)/g, "w.$1").replace(/ hoặc bớt ô nên/, " hoặc bớt ô, nên").replace(/page_slow: ?/g, "")
      .replace(/([Đđ])ọc lại trang/g, "$1ọc lại cửa sổ").replace(/ không còn trên trang/g, " không còn trên cửa sổ").replace(/Đầu trang:/g, "Cửa sổ đang có:")
      .replace(/trang (chưa cho dùng|chọn mục|không giữ|vừa thêm|không trả lời)/g, "ứng dụng $1").replace(/Trang (báo|đang gợi ý)/g, "Ứng dụng $1").replace(/ thì thử coc_coc_action type với real:true/, " thì bấm vào ô rồi w.type").replace(/^USER_WINDOW: (.*)$/, "$1 Khi đó: w.close({asked:true}).");
    const out = new Error(text); if (e && e.touched) out.touched = true; return out;
  };

  const windows = async () => (await callTool("desktop_look", { op: "windows" })).windows;

  /** win: {w, title, app, pid, existing}. */
  const make = (win) => {
    const excel = /^excel$/i.test(win.app), word = /^winword$/i.test(win.app);
    // was: cửa sổ ngay trước lệnh đang chạy. floor: mấy lần đọc trước nữa, lúc bắt đầu lệnh ấy.
    let cur = null, at = 0, acted = 0, dirty = true, next = {}, filling = false, over = {}, how = {}, picture = null, was = null, floor = null, views = [], news = [], gone = false, last = null, found = [], hints = [], aim = null, rowed = [], listing = false;
    // Tên của ô có khi chỉ là lời nhắc vẽ sẵn bên trong, gõ chữ vào là mất, xóa hết chữ thì lại hiện: trong lúc điền thì vẫn gọi nó bằng tên lúc đầu. Chỗ soạn tin cao lên theo số dòng nên không so chiều dọc.
    const recall = (v) => { for (const h of hints) { const n = v.nodes.find((x) => x.f && x.t === h.t && (x.id || "") === h.id && x.r[0] === h.r[0] && (h.rich || x.r[1] === h.r[1])); if (n && bare(n.l || n.n) !== bare(h.name)) n.l = h.name; if (n && h.alts) n.alts = h.alts; } };
    const take = (v, over) => { recall(v); if (word) v.blank = []; cur = v; at = Date.now(); dirty = false; win.title = v.title; views = [v, ...(over ? views.slice(1) : views)].slice(0, 6); return v; };
    const look = async (more = {}) => {
      const args = { op: "look", restore: true, ...next, ...more }; next = {};
      return asRead(await here(() => callTool("desktop_look", { ...args, w: win.w })));
    };
    /** Lệnh gửi tới một cửa sổ đã đóng thì chưa làm gì: có cửa sổ thay nó thì hỏi lại cửa sổ ấy. Không dùng cho lệnh nhắm vào một điều khiển đã đọc. */
    const here = async (run) => { try { return await run(); } catch (e) { if (!/^GONE:/.test(msg(e)) || !await moved()) throw e; return run(); } };
    /** Cửa sổ vừa đóng sau lệnh trước, và đúng một cửa sổ mới của ứng dụng hiện ra thay nó (Excel bỏ chế độ chỉ xem, màn đăng nhập nhường cho cửa sổ chính): w đi tiếp với cửa sổ ấy. */
    const moved = async () => {
      const { window: to } = await callTool("desktop_look", { op: "next", w: win.w }).catch(() => ({})); if (!to) return false;
      console.log('"' + short(win.title, 60) + '" đã đóng, w nay là "' + short(to.title, 60) + '".'); Object.assign(win, { w: to.w, title: to.title, pid: to.pid });
      cur = null; was = floor = null; views = []; news = []; found = []; gone = false; return true;
    };
    /** Cửa sổ vừa đọc xong và chưa có lệnh nào làm nó đổi thì khỏi đọc lại. Lâu hơn 0,3 giây là script đã chờ trang trả lời: phải đọc lại, kẻo AI chờ xong vẫn thấy trang cũ. */
    const fresh = async () => cur && !dirty && Date.now() - at < 300 ? cur : take(await look());
    /**
     * Trang web thả menu xuống, trượt hộp thoại vào, mở một phần ra từ từ: trượt xong nó mới kể chỗ đứng mới, chậm nhất chừng 600 ms sau lệnh (đo trên hiệu ứng 320 ms). Đọc sớm hơn là thấy trang
     * cũ, và AI tưởng thứ vừa mở vẫn đang ẩn. Kể cho AI thì chờ tới lúc ấy; giữa chừng có gì đổi thì nhìn lại ngay.
     */
    const calm = async () => { for (let left; !gone && cur && onWeb(cur) && (left = acted + 650 - Date.now()) > 5;) take(await look({ rest: left }), true); };
    /** Phần dùng chung chờ theo đồng hồ; ở đây bộ điều khiển chờ tới khi ứng dụng vẽ xong hoặc có gì đổi, thường chỉ vài chục ms. */
    const pause = async (ms) => { dirty = true; next = ms === 800 ? { calm: 800 } : { rest: Math.min(ms, 1500) }; };
    const act = async (args) => {
      dirty = true; if (args.op !== "scroll") acted = Date.now();
      const run = () => callTool("desktop_act", { w: win.w, ...args }), r = await (args.i === undefined && args.x === undefined && args.op !== "close" ? here(run) : run());
      if (r.ago >= 0) acted = Date.now() - r.ago - 50; // phải cuộn tới nơi mới bấm được thì cú bấm tới trang muộn hơn lúc gọi lệnh, có khi cả giây
      if (r.opened) news.push(...r.opened);
      if (r.gone || r.closed) gone = true; else if (r.look) take(asRead(r.look));
      return r;
    };
    /** Ứng dụng vẽ lại giữa lúc đọc và lúc làm: đọc lại, tìm lại đúng chỗ ấy rồi mới làm. */
    const onto = async (find, run) => {
      for (let tries = 1; ; tries++) {
        const n = find(); if (!n) return null;
        try { return await run({ id: cur.id, i: n.i }); }
        catch (e) { if (!/^STALE:/.test(msg(e)) || tries > 2) throw e; dirty = true; await fresh(); }
      }
    };
    /** Bấm, gõ phím: nhớ cửa sổ trước đó để biết lệnh làm đổi những gì. */
    const press = async (args) => { if (!was) { was = cur; floor = views.slice(1); } return act({ ...args, after: true }); };
    const node = (id) => { const [look, i] = String(id).split(":").map(Number); return { id: look, i }; };
    const stale = async (run) => { try { return await run(); } catch (e) { if (/^(STALE|SLOW):/.test(msg(e))) throw new Error("page_slow: " + (/^STALE:/.test(msg(e)) ? "selector expired. " : "") + msg(e).replace(/^\w+: /, "")); throw e; } };
    // ---- Ô chọn và công tắc do trang web tự làm ----
    const wrote = (text) => Object.assign(new Error(text), { touched: true });
    /** Khối ấy sau khi trang vẽ lại: cùng nhãn, gần chỗ cũ nhất. */
    const again = (was) => front(cur).nodes.filter((n) => n.b && n.t === was.t && shows(n) && (n.l === was.l || !!n.id && n.id === was.id || n.r.join() === was.r.join())).sort((a, b) => Math.abs(a.r[0] - was.r[0]) + Math.abs(a.r[1] - was.r[1]) - Math.abs(b.r[0] - was.r[0]) - Math.abs(b.r[1] - was.r[1]))[0];
    /** Bấm công tắc rồi xem tên lớp của nó có đổi không. Không đổi thì không ai biết nó đang bật hay tắt: nói ra, đừng đoán. */
    const flip = async (n) => {
      await act({ op: "click", id: cur.id, i: n.i, after: true }); let now = again(n); for (let k = 0; k < 3 && now && now.cls === n.cls; k++) { await pause(250); await fresh(); now = again(n); }
      if (!now || now.cls === n.cls) throw wrote('đã bấm công tắc "' + n.l + '" nhưng trang không cho biết nó đang bật hay tắt. Xem bằng w.shot({crop}) trước khi bấm nữa.');
      return {};
    };
    /** Bấm mở danh sách, bấm mục đúng chữ trong những gì vừa hiện ra, rồi đọc lại khối. */
    const choosing = async (n, value) => {
      const is = [(x) => bare(x) === bare(value), (x) => core(x) === core(value), (x) => fold(value) === bare(value) && fold(x) === fold(value)], text = (x) => clean(x.n || x.v || (x.b ? inner(cur, x) : "")), shape = (x) => text(x) + "|" + x.r.join();
      const done = (b) => b && is.some((test) => test(inner(cur, b))), as = (b) => ({ verified: true, chosen: inner(cur, b), displayed: inner(cur, b) }); if (done(n)) return as(n);
      const had = new Set(cur.nodes.filter(shows).map(shape)), fresh1 = (x) => shows(x) && !had.has(shape(x)); let list = [], hit;
      // Mục cuộn khuất trong danh sách vừa mở cũng tính, chữ khuất ở chỗ khác của trang thì không.
      const born = () => front(cur).nodes.filter((x) => x.i !== n.i && text(x) && !/^(document|window)$/.test(x.t) && !x.f && (fresh1(x) || !shows(x) && treeOf(cur).ups(x).some((p) => isBox(p) && fresh1(p))));
      await act({ op: "click", id: cur.id, i: n.i, after: true });
      for (let k = 0; ; k++) {
        list = born(); for (const test of is) if (!hit) { const all = list.filter((x) => test(text(x))), seen = all.filter(shows); hit = (seen.length ? seen : all).at(-1); }
        if (hit || k > 5) break; await pause(300); await fresh();
      }
      if (!hit) {
        const names = [...new Set(list.map(text))]; if (list.length) { const b = again(n); if (b) await act({ op: "click", id: cur.id, i: b.i, after: true }); }
        throw wrote(names.length ? 'không có mục "' + short(value) + '". Các mục: ' + short(names.join(" | "), 400) + "." : 'bấm vào "' + n.l + '" nhưng không thấy danh sách nào mở ra. Đây có thể không phải ô chọn: dùng w.click rồi đọc lại.');
      }
      const up = [hit, ...treeOf(cur).ups(hit)].find((x) => x.b && !isBox(x) && !hung(cur, hit, x) && inner(cur, x).length <= text(hit).length + 2) || hit;
      await act({ op: "click", id: cur.id, i: up.i, after: true });
      for (let k = 0; k < 4 && !done(again(n)); k++) { await pause(300); await fresh(); }
      const now = again(n); if (!done(now)) throw wrote('đã bấm mục "' + short(value) + '" nhưng ô vẫn là "' + short(now ? inner(cur, now) : "") + '".'); return as(now);
    };
    const send = (name, a) => stale(async () => {
      if (name === "coc_coc_click") {
        const n = cur && node(a.selector_id).id === cur.id ? treeOf(cur).by.get(node(a.selector_id).i) : null;
        if (filling && n && "on" in n) return act({ op: "set", ...node(a.selector_id), value: String(!n.on) });
        if (filling && n && madeAs(cur, n) === "switch") return flip(n);
        return press({ op: "click", ...node(a.selector_id), ...how });
      }
      if (name === "coc_coc_fill" || name === "coc_coc_edit_text") {
        const n = cur && node(a.selector_id).id === cur.id ? treeOf(cur).by.get(node(a.selector_id).i) : null; const named = filling && n && (n.l || n.n || n.rich) ? controlsOf(cur).find((c) => c.node === n) : null; if (named) hints.push({ t: n.t, id: n.id || "", r: n.r, rich: n.rich, name: named.name || n.l || n.n, alts: n.rich && named.alts });
        const r = await act({ op: "set", ...node(a.selector_id), value: a.text, ...over }); last = a.selector_id; dirty = false;
        const now = r.same ? a.text : String(r.now ?? ""), flat = (s) => s.split(/\r?\n/).map((l) => clean(l)).filter(Boolean).join("\n");
        return name === "coc_coc_fill" ? { ok: true, value: now } : { verified: flat(now) === flat(a.text), error: "ô đang có: " + short(now, 200) };
      }
      if (name === "coc_coc_action" && a.action === "select" && cur && node(a.selector_id).id === cur.id && madeAs(cur, treeOf(cur).by.get(node(a.selector_id).i) || {}) === "select") return choosing(treeOf(cur).by.get(node(a.selector_id).i), a.value);
      if (name === "coc_coc_action" && a.action === "select") { const r = await act({ op: "set", ...node(a.selector_id), value: a.value }); dirty = false; return { verified: true, chosen: String(r.now ?? a.value), displayed: String(r.now ?? a.value) }; }
      if (name === "coc_coc_action" && a.action === "press") {
        // Rời ô vừa gõ để ứng dụng nhận giá trị. Ô nhiều dòng thì phím TAB có thể thành một dấu cách dài trong bài: bỏ qua.
        const n = cur && last && node(last).id === cur.id ? treeOf(cur).by.get(node(last).i) : null;
        return n && (n.r[3] > 60 || n.t === "document") ? {} : act({ op: "keys", value: a.key });
      }
      throw new Error("Lệnh này không dùng được với ứng dụng Windows.");
    });
    /** Phần dùng chung chờ tới 4 giây nếu không thấy ô hay nút nào; ở cửa sổ thì có chờ cũng không có thêm. */
    const some = (all) => all.some((c) => c.node.f || c.tag === "button") ? all : [...all, { selector_id: "", node: {}, tag: "button", name: "" }];
    /** Chữ trong những khung ứng dụng tự vẽ, đọc ngay trên máy: lần đầu 0,3 đến 0,8 giây, sau đó chỉ đọc lại phần hình đã đổi. Máy không có bộ nhận chữ thì coi như không thấy gì. */
    const sights = async (v, closer = false) => {
      const kept = closer ? "closer" : "sights"; if (v[kept]) return v[kept]; let list = [], sum = 0;
      if (drawn(v)) try {
        const r = await callTool("desktop_look", { op: "words", w: win.w, boxes: v.blank, ...(closer ? { closer } : {}) }); sum = r.sum;
        // Lần đọc kỹ thì ghép vào những gì lần đầu đã thấy, để một mẩu của "Cô Lan" không bị nhận là nút "Có".
        list = together(...(closer ? [await sights(v)] : []), r.words, r.more).filter((run) => /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(phrase(run)) && apart(v.title, phrase(run)) === 99 && !run.every((x) => told(v, x[1] + x[3] / 2, x[2] + x[4] / 2)));
      } catch { /* chỉ là phần thêm */ }
      Object.defineProperty(v, kept, { value: list }); if (!closer) Object.defineProperty(v, "sum", { value: sum }); return list;
    };
    /** Tìm trong hình; không thấy thì đọc lại hình ở hai cỡ khác rồi tìm lần nữa: 9 trong 28 nhãn chữ thường bị sót được tìm ra nhờ lần thứ hai. */
    const search = async (v, test) => test(await sights(v)) || test(await sights(v, true));
    const saw = (list, text) => list.some((run) => text instanceof RegExp ? phrase(run).search(text) >= 0 : seek([run], text, true).length > 0);
    const inspect = async ({ op, query } = {}) => {
      const v = await fresh(), page = { title: v.title, url: v.app };
      if (op === "snapshot") return { text: linesOf(v, true).join("\n") };
      // 'Bàn ăn > Số lượng' khi điền: ô ấy mang thêm tên này.
      for (const [label, parts] of rowed) if (!controlsOf(front(v)).some((c) => c.name === label)) { const c = inBlock(front(v), parts, true); if (c && !c.missing && !(c.alts || []).includes(label)) c.alts = [...(c.alts || []), label]; }
      if (aim) { const c = inBlock(front(v), aim); return { controls: c && !c.missing ? [c] : some([]), total: v.total, page }; }
      const all = controlsOf(front(v)).filter((c) => !listing || !c.line || query), want = bare(query), scrolls = v.cut || v.nodes.some((n) => /c/.test(n.can || "") && isBox(n));
      if (want) {
        const near = all.filter((c) => bare(c.name).includes(want) || bare(c.text).includes(want)); if (near.some((c) => [c.name, c.text].some((x) => bare(x) === want || core(x) === want))) return { controls: some(near), total: v.total, page };
        // Trang web đã nằm trọn trong cây; chỉ danh sách của Windows mới còn dòng phải nhờ ứng dụng dựng ra.
        if (!v.cut && v.nodes.some((n) => n.t === "document" && n.web) && !v.nodes.some((n) => isBox(n) && !n.web && !n.all)) return { controls: some(near), total: v.total, page };
        const far = await look({ find: clean(query) }); far.found = true; found = controlsOf(far); return { controls: some([...near, ...found]), total: v.total, page };
      }
      // Phần trang đang gập lại vẫn nằm trong cây: kể ra, nhưng nói là đang ẩn.
      const told = (c) => !c.node.web || reach(c.node) ? c : Object.defineProperty({ ...c, ...(c.node.f ? { note: [c.note, "hidden"].filter(Boolean).join(", ") } : { name: c.name + " (hidden)", text: "" }) }, "node", { value: c.node, enumerable: false });
      return { controls: some(listing ? all.map(told) : all), truncated: scrolls, total: v.total, page };
    };

    const w = { app: win.app, get id() { return win.w; }, get title() { return win.title; }, existing: !!win.existing, inspect };
    makeForms(send, pause, { plainer: true })(w);
    const base = { form: w.form, fill: w.fill, click: w.click };

    const tally = (lines) => { const m = new Map(); for (const l of lines) m.set(l, (m.get(l) || 0) + 1); return m; };
    /** Những dòng của a không có trong b, dòng lặp lại thì tính theo số lần. */
    const extra = (a, b) => { const m = tally(b); return a.filter((l) => { const n = m.get(l) || 0; if (n) m.set(l, n - 1); return !n; }); };
    /**
     * Phần trang đang gập mà nằm ngoài khung nhìn thì trông như cuộn tới là thấy, tới nơi mới biết trang đang giấu nó. Trang vừa cuộn thì chữ ấy không phải vừa mất hay vừa hiện ra.
     * Trả về những chữ như vậy: ở far còn nằm xa, ở near thì bị giấu, cùng cỡ mà khác chỗ.
     */
    const folded = (far, near) => {
      const hidden = new Map(near.nodes.filter((n) => n.web && n.off && !n.far && n.n && placed(n)).map((n) => [clean(n.n), n]));
      return new Set(far.nodes.filter((n) => { const x = n.far && hidden.get(clean(n.n)); return x && x.r[1] !== n.r[1] && x.r[2] === n.r[2] && x.r[3] === n.r[3]; }).map((n) => clean(n.n)));
    };
    /** Cú bấm không làm đổi chữ nào nhưng có gì đó nay trông khác: nói đúng cái đã đổi, để AI tự hiểu là vừa chọn hay vừa bỏ chọn, hoặc biết chỗ nào đáng xem. */
    const restyled = (name, { ground, cls, beside, most, drawn, self, focus, spot }) => {
      const it = '"' + short(name, 60) + '"'; if (most) return "most of the window is drawn differently now, its text is the same";
      if (!drawn) return it + " looks different now: " + [ground && "background " + ground.join(" → "), cls && "class " + cls.map((c) => '"' + short(c, 40) + '"').join(" → "), beside && (beside > 0 ? "something new is drawn beside it" : "something drawn beside it is gone")].filter(Boolean).join(", ");
      const rest = [...drawn.map((x) => '"' + short(x, 60) + '"'), ...(spot ? ["a spot at x " + spot[0] + ", y " + spot[1] + " of the window"] : [])].join(" | ");
      return self ? it + " is drawn differently now" + (rest ? ", so is " + rest : focus ? ", maybe only because it has the focus" : " (its colour, or a mark)") : "drawn differently now, with the same text: " + rest;
    };
    /** Những mục trang tô khác các mục đứng cạnh, thường là mục đang chọn. Tốn chừng 1 ms mỗi mục nên chỉ hỏi khi kể cả cửa sổ cho AI, hay khi cú bấm không làm đổi gì. */
    const lit = async (v) => {
      const page = v.nodes.find((n) => n.t === "document" && n.web); if (!page || v.modal) return [];
      if (!v.lit) { const r = await callTool("desktop_look", { op: "text", w: win.w, id: v.id, i: page.i, closer: true }).catch(() => ({})); Object.defineProperty(v, "lit", { value: new Set(r.lit || []) }); }
      return front(v).nodes.filter((n) => v.lit.has(n.i));
    };
    /** Lệnh vừa rồi làm đổi gì: dòng mới hiện ra, dòng vừa mất, hộp thoại vừa mở, cửa sổ khác vừa mở. near: chỉ xét phần đang nằm trong khung nhìn, sau khi cuộn. */
    const outcome = async (more, { again = false, near = false, later = false } = {}) => {
      const out = { ...more }, begin = was, past = floor || []; was = floor = null;
      if (news.length) { out.opened = news.map((x) => x.title); news = []; }
      if (gone) { if (!await moved()) return { ...out, closed: true }; const v = take(await look()); return { ...out, window: win.title, ...(dialogOf(v) ? { dialog: dialogOf(v) } : { changes: linesOf(v).slice(0, 8).map((l) => short(l, 200)) }) }; }
      if (dirty) take(await look());
      const said = (v) => linesOf(v, false, near), hid = (v) => v.nodes.filter((n) => n.web && n.off && !n.far && (n.n || n.f)).map((n) => n.t + n.n).sort().join("\u0001");
      // Có thứ vừa thôi ẩn, hay vừa bị ẩn: một phần của trang đang mở ra hay gập lại. Chờ nó xong rồi hãy kể, kẻo thiếu nút.
      if (begin && onWeb(cur) && hid(cur) !== hid(begin)) await calm();
      const now = said(cur), d = dialogOf(cur), asked = begin && dialogOf(begin); if (d && (!asked || asked.title !== d.title || asked.text !== d.text)) { out.dialog = d; if (cur.nodes.some(fileField)) return out; }
      // Hộp thoại của trang web vẫn mở, như khi còn thiếu ô: chỉ kể những chữ vừa hiện thêm trong đó.
      if (out.dialog && d.said && asked && asked.said && asked.title === d.title) { const more = extra(d.said, asked.said); if (more.length) out.dialog = { ...d, text: short(more.join(" "), 600) }; else delete out.dialog; }
      // Hộp thoại vừa đóng, hay quay lại một thẻ đã xem: so với lần trước thấy đúng màn hình ấy, kẻo cả cửa sổ bị kể là mới.
      let base = begin, old = begin ? said(begin) : [], least = extra(now, old).length;
      for (const v of past) { const n = extra(now, said(v)).length; if (n + Math.max(3, now.length * 0.3) <= least) { least = n; base = v; old = said(v); } }
      const same = base ? { born: folded(cur, base), lost: folded(base, cur) } : { born: new Set(), lost: new Set() };
      const inside = new Set(out.dialog && d.lines && !(asked && asked.title === d.title) ? d.lines() : []), seen = new Set(linesOf(cur, false, true)), born = [...new Set(extra(now, old))].filter((l) => !same.born.has(l)), fresh = [...born.filter((l) => seen.has(l)), ...born.filter((l) => !seen.has(l))].filter((l) => !out.dialog || l !== d.title && !out.dialog.text.includes(l) && !d.buttons.includes(l) && !inside.has(l)), lost = out.dialog ? [] : [...new Set(extra(old, now))].filter((l) => !same.lost.has(l) && (!fresh.length || words(l)));
      // Chỗ tự vẽ thì cú bấm chỉ đổi hình: so chữ trong hình trước và sau. Chữ như cũ mà hình khác, như một dòng vừa được tô, thì cũng nói.
      if (!out.dialog && !fresh.length && !lost.length && begin && begin.sights && drawn(cur)) {
        const d = differ(begin.sights, await sights(cur)); fresh.push(...d.fresh); lost.push(...d.lost); if (!fresh.length && !lost.length && begin.sum !== cur.sum) fresh.push("(the picture changed, its text did not)");
      }
      // Trang tự viết chỉ tô màu, gắn thêm tên lớp hay vẽ dấu tích cho mục vừa chọn: chữ trên trang không đổi gì, bộ điều khiển so dáng vẻ của thứ vừa bấm rồi so hình của cả trang.
      const mute = (v) => !v.look || v.look.same || v.look.moving, still = again && !out.dialog && !out.opened && !out.selected && !("on" in out) && !fresh.length && !lost.length; if (still && !mute(cur)) fresh.push(restyled(out.clicked || "", cur.look));
      // Ứng dụng đang bận thì cửa sổ đổi chậm hơn lệnh trả về: chưa thấy gì đổi thì nhìn thêm một lần nữa rồi mới nói là không đổi.
      const reading = /\bProtected View\b/.test(win.title), id = win.w, glance = (args) => look(args).catch((e) => { if (/^GONE:/.test(msg(e))) return null; throw e; });
      const retell = (seen, how) => { if (!seen) return { ...out, closed: true }; if (win.w !== id) out.window = seen.title; take(seen); was = begin; floor = past; const { dialog: _, ...rest } = out; return outcome(rest, { again: true, near, ...how }); };
      if (!again && !out.dialog && !out.opened && !fresh.length && (!lost.length || reading)) {
        // Bấm Enable Editing thì Office mất vài giây mới thay cửa sổ chỉ xem bằng cửa sổ sửa được, và cửa sổ đang đóng thì các nút mất dần.
        const brief = out.selected || "on" in out, wait = () => brief ? 150 : onWeb(cur) ? Math.max(150, acted + 650 - Date.now()) : 400, old = now.join("\n"); let more, left = reading ? 10 : 1;
        do more = await glance({ rest: wait(), ...(out.clicked && onWeb(cur) ? { closer: true } : {}) }); while (more && win.w === id && (--left > 0 || !brief && onWeb(more) && wait() > 150 && said(more).join("\n") === old));
        return retell(more);
      }
      const name = still && out.clicked && fresh.length === 0 && bare(out.clicked.split(" > ").at(-1)), marked = name && (await lit(cur)).some((n) => [n, ...treeOf(cur).under(n)].some((x) => bare(x.n) === name));
      // Trang trả lời chậm hơn thế: chưa có gì khác, chỉ có vòng quay, hay mới hiện chữ "Đang lưu…". Chờ thêm tới khi có gì mới rồi hãy kể: AI quay lại hỏi thì mất thêm cả một lượt.
      const dots = (x) => x.length <= 80 && /(?:…|\.{3})\W*$/.test(x), saving = (v) => { const box = dialogOf(v), l = box ? [box.title, box.text] : extra(said(v), old); return (box ? !box.buttons.length : l.length <= 3) && l.some(dots); };
      if (!later && !out.opened && (out.clicked || out.keys) && onWeb(cur)) {
        const busy = saving(cur), quiet = still && !fresh.length && !marked && (out.clicked ? cur.look && mute(cur) : /\bENTER\b/i.test(out.keys)), text = now.join("\n"), end = busy ? Date.now() + 3000 : acted + 1600;
        if (busy || quiet) { let more = cur; while (more && win.w === id && end - Date.now() > 50 && (busy ? saving(more) : said(more).join("\n") === text && mute(more))) more = await glance({ rest: end - Date.now(), ...(out.clicked ? { closer: true } : {}) }); return retell(more, { later: true }); }
      }
      // Chữ của chính hộp thoại vừa đóng thì gộp thành một câu.
      const held = new Set(asked && !d && asked.lines ? asked.lines() : []), missing = asked && !d ? lost.filter((l) => l !== asked.title && !asked.text.includes(l) && !asked.buttons.includes(l) && !held.has(l)) : lost;
      if (missing.length && missing.length <= 4) out.removed = missing.map((l) => short(l, 200));
      else if (asked && !d && !fresh.length && !out.opened) out.removed = ["(dialog" + (asked.title ? ' "' + asked.title + '"' : "") + " closed)"];
      if (fresh.length || !out.dialog && !out.removed) out.changes = fresh.slice(0, 8).map((l) => short(l, 200)).concat(fresh.length > 8 ? ["…+" + (fresh.length - 8)] : []);
      // Không có gì đổi mà chỉ trả changes trống thì AI chụp ảnh xem lại hoặc bấm lần nữa, mất vài lượt: nói mục ấy đang được tô sẵn, hay cả trang vẫn y như trước cú bấm.
      if (marked) out.highlighted = true;
      else if (name && cur.look) {
        const late = (cur.look.ms / 1000).toFixed(1) + " s "; // trang trả lời chậm nữa thì AI biết mới chờ bấy nhiêu lâu
        out.note = (cur.nodes.some((n) => n.foc && bare(n.n) === name) ? "the click landed (it has the focus now), " + late + "later" : late + "after the click")
          + (cur.look.same ? " the window still looks exactly as before: a picture would show nothing new" : " the text is as before, but something in the window keeps moving: it may still be loading");
      }
      return out;
    };

    // ---- Excel, Word: đọc và ghi thẳng vào tài liệu đang mở, vì trên cửa sổ chỉ có những ô đang hiện, và ghi qua ô ấy thì bảng tính không nhận ----
    const SPOT = /^(?:(?:'[^']+'|[^'!:]+)!)?\$?[a-z]{1,3}\$?\d{1,7}(?::\$?[a-z]{1,3}\$?\d{1,7})?$/i;
    /** Tệp đang mở ở chế độ chỉ xem thì Excel chưa cho đọc lối này: trả về null, khi đó dùng những ô đang hiện trên cửa sổ. */
    const sheetOf = async (more) => { try { return await here(() => callTool("desktop_look", { op: "sheet", w: win.w, ...more })); } catch (e) { if (/^OFFICE:/.test(msg(e))) return null; throw e; } };
    const has = (x) => x !== null && x !== undefined && x !== "", sheetRows = (s) => s.cells.map((r, k) => ({ "#": s.at[0] + k, ...Object.fromEntries(r.map((x, c) => [colName(s.at[1] + c), x]).filter(([, x]) => has(x))) })).filter((r) => Object.keys(r).length > 1);
    const sheetLines = (s, max) => {
      const list = sheetRows(s), wide = Math.max(0, ...s.cells.map((r) => r.reduce((n, x, c) => has(x) ? c + 1 : n, 0))), made = Object.entries(s.formulas || {});
      return ["Sheet " + short(s.sheet, 40) + ", cells " + s.used + (s.selected ? ", " + s.selected + " selected" : "") + (s.sheets.length > 1 ? ", all sheets: " + s.sheets.join(" | ") : "") + ". Write with w.fill({'B2':value or '=formula'}):",
        ...(wide ? ["  # | " + Array.from({ length: wide }, (_, c) => colName(s.at[1] + c)).join(" | ")] : ["  (empty)"]), ...list.slice(0, max).map((r) => "  " + r["#"] + " | " + s.cells[r["#"] - s.at[0]].slice(0, wide).map((x) => short(x ?? "", 60)).join(" | ")),
        ...(list.length > max || s.rows > s.cells.length ? ["  … " + s.rows + " rows, w.table() returns them"] : []), ...(made.length ? ["Formulas: " + made.slice(0, 12).map(([at, f]) => at + " " + short(f, 80)).join(" | ") + (made.length > 12 ? " | …+" + (made.length - 12) : "")] : [])];
    };
    const edit = async (edits) => {
      if (!word) throw new Error("w.edit chỉ dùng cho văn bản đang mở trong Word. " + (excel ? "Ở Excel: w.fill({'B2': giá trị})." : "Ở đây dùng w.fill({'Nhãn': chữ})."));
      const list = [edits].flat(); if (!list.length || list.some((x) => !x || typeof x.old !== "string" || !x.old || typeof x.new !== "string")) throw new Error("w.edit cần [{old:'chữ đang có', new:'chữ mới'}].");
      return act({ op: "edit", edits: list.map((x) => ({ old: x.old, new: x.new, ...(x.all ? { all: true } : {}) })) });
    };
    /** Ghi ô rồi đọc lại. was là nội dung cũ: Excel không cho Hoàn tác những gì ghi kiểu này. */
    const cells = async (values, replace) => {
      const r = await act({ op: "cells", cells: values, ...(replace ? { replace: true } : {}) });
      if (r.bad) throw new Error("đã ghi nhưng đọc lại thấy khác: " + Object.entries(r.bad).map(([at, x]) => at + " " + x).join("; ") + ". Nội dung cũ: " + short(JSON.stringify(r.was), 400));
      return { ...r.now, was: r.was };
    };

    const form = async (query, { rows = 15 } = {}) => {
      await calm(); found = []; listing = true; const text = await base.form(query && String(query)).finally(() => { listing = false; }), v = cur, d = dialogOf(v);
      if (d && v.nodes.some(fileField)) return ['Dialog "' + d.title + '" of ' + short(v.title) + " | " + v.app, "File name = " + JSON.stringify(v.nodes.find(fileField).v || ""), "Buttons: " + d.buttons.join(" | "), "Files here: " + v.nodes.filter((n) => n.t === "item" && shows(n)).slice(0, 30).map((n) => clean(n.n)).join(" | "), "Answer with w.choose('D:/path/name.ext')"].join("\n");
      const lines = text.split("\n").filter((l) => !/^(Links: |Not all: )/.test(l));
      lines[0] = (d ? 'Dialog "' + d.title + '" of ' : "") + short(v.title) + " | " + v.app;
      if (!query) {
        const text = word && !d && (await texts(v, 3000)).join("\n");
        if (text) return [...lines, ...sections(front(v), rows), "Document" + (text.length >= 3000 ? ", its first 3000 characters, w.read() returns all" : "") + ". Change it with w.edit([{old,new}]):", text.slice(0, 3000)].join("\n");
        const page = excel && !d && await sheetOf({ max: 200 });
        if (page) return [...lines, ...sections(front(v), rows, true), ...sheetLines(page, rows)].join("\n");
        const seen = inRows(await sights(v)).map((r) => "  " + rowSeen(r)).join("\n");
        const marked = await lit(v);
        return [...lines, ...sections(front(v), rows), ...(marked.length ? ["Highlighted by the page (chosen or current): " + marked.slice(0, 20).map((n) => short(inner(v, n) || clean(n.n) || treeOf(v).under(n).map((x) => clean(x.n)).filter(Boolean).join(" · "), 80)).join(" | ")] : []), ...(seen ? ["Drawn by the app, read from its picture (accents and letters may be wrong, w.click('right text') finds them):\n" + (seen.length > 1500 ? seen.slice(0, 1500) + "…" : seen)]
          : few(v) ? ["Almost nothing here can be read as text. Look with w.shot() and code_run images:true, then w.click({x,y},{label})."] : [])].join("\n");
      }
      // Hỏi một chữ mà chữ ấy nằm trong bảng, danh sách hay lời ghi: đưa cả dòng chứa nó, kể cả dòng đang cuộn khuất.
      const want = bare(query), named = new Set([...controlsOf(v).filter((c) => c.node.f || c.tag === "button").map((c) => c.name), ...outer(v).map((b) => (tableOf(v, b) || { columns: [] }).columns.join(" | "))]), far = found.filter((c) => !c.node.f && c.tag !== "button").map((c) => c.name || inner(cur, c.node));
      const near = [...linesOf(v).filter((l) => bare(l).includes(want) && !named.has(l)), ...inRows(await sights(v)).filter((r) => r.some((run) => bare(phrase(run)).includes(want)) || saw(r, String(query))).map(rowSeen)], all = [...new Set([...near, ...far.filter((l) => bare(l).includes(want) && !near.some((x) => x.includes(l)))])];
      if (all.length) lines.push("Also here:", ...all.slice(0, rows).map((l) => "  " + short(l, 200)), ...(all.length > rows ? ["  …+" + (all.length - rows)] : []));
      return lines.join("\n");
    };
    const fill = async (values, options) => {
      const spots = excel && values && typeof values === "object" ? Object.keys(values).filter((k) => SPOT.test(k.trim())) : [];
      if (spots.length) {
        const done = await cells(Object.fromEntries(spots.map((k) => [k.trim(), values[k]])), options && options.replace), rest = Object.fromEntries(Object.entries(values).filter(([k]) => !spots.includes(k)));
        return Object.keys(rest).length ? { ...await fill(rest, options), ...done } : done;
      }
      filling = true; last = null; over = options && options.replace ? { replace: true } : {};
      try {
        // Tên của chỗ soạn tin thường đổi theo người đang chọn ("Nhập tin nhắn tới An"): cả cửa sổ chỉ có một chỗ soạn thì gọi "Nội dung" là đủ.
        const keys = Object.keys(values || {}), any = keys.find((k) => /^(noi dung|tin nhan|message|text)$/.test(fold(k))), all = any === undefined ? [] : controlsOf(front(await fresh())).filter((c) => c.node.f), rich = all.filter((c) => c.contentEditable);
        if (rich.length === 1 && !all.some((c) => bare(c.name) === bare(any))) values = Object.fromEntries(keys.map((k) => [k === any ? rich[0].name : k, values[k]]));
        rowed = keys.filter((k) => k.includes(">")).map((k) => [k, k.split(/\s*>\s*/).map(clean).filter(Boolean)]).filter(([, parts]) => parts.length > 1);
        return await base.fill(values, options);
      } catch (e) {
        const label = (/không thấy "([^"]+)"/.exec(msg(e)) || [])[1], row = label && cur && !gone && rowed.find(([k]) => k === label), near = row && inBlock(front(cur), row[1], true); if (near && near.missing) throw new Error(msg(e).replace(/không thấy "[^]*?" Ô đang có: [^]*?\.(?= |$)/, near.missing));
        if (!label || !cur || !seek(await sights(cur), label).length) throw e;
        throw new Error(msg(e) + " Chữ ấy nằm trong hình ứng dụng tự vẽ: w.click('" + label + "') rồi w.type('...').");
      } finally { filling = false; over = {}; hints = []; rowed = []; }
    };

    /** 'Tệp > Lưu', 'Ván > HDF': mở từng nấc rồi bấm nấc cuối. */
    const walk = async (parts, options) => {
      const label = parts.join(" > ");
      if (!options.double && !options.right) { await fresh(); if ((await press({ op: "menu", value: label })).done) return outcome({ clicked: label }); was = null; dirty = false; }
      const begin = await fresh(); let up = null;
      for (let k = 0; k < parts.length - 1; k++) {
        const find = () => {
          const v = front(cur), menu = (n) => /^(menuitem|treeitem|tab|button|splitbutton)$/.test(n.t) && bare(n.n) === bare(parts[k]) && (!up || treeOf(v).ups(n).some((p) => bare(p.n) === bare(up)) || n.t === "menuitem");
          const all = v.nodes.filter((n) => menu(n) && ((inBox(v, n) || { t: "tree" }).t === "tree")); return all.find(shows) || all[0];
        };
        /** Menu do trang web tự làm: một khối bấm được mang đúng chữ ấy. */
        const plainly = () => { const v = front(cur); return v.nodes.find((n) => n.web && n.b && /^(group|pane|custom|link|image)$/.test(n.t) && reach(n) && !inBox(v, n) && bare(n.n || inner(v, n) || n.help) === bare(parts[k])); };
        let n = find(), row = null, at = find;
        for (let i = 0; !n; i++) {
          row = k ? null : inBlock(front(cur), parts); if (row && !row.missing) return ofRow(parts, options);
          n = plainly(); if (n) { at = plainly; break; } if (i > 3) break; await pause(400); await fresh(); n = find();
        }
        if (!n && row) throw new Error(row.missing);
        if (!n) throw new Error('không thấy "' + parts[k] + '" của "' + label + '". Đang có: ' + (cur.nodes.filter((x) => /^(menuitem|treeitem)$/.test(x.t) && shows(x)).map((x) => short(pathOf(cur, x), 50)).slice(0, 40).join(" | ") || "(không có menu hay cây nào)") + (k ? "" : "; cũng không có dòng, khối nào mang chữ ấy") + ".");
        if (!n.open) await onto(at, (to) => act({ op: "click", ...to, ...(/e/.test(n.can || "") ? { how: "open" } : {}), after: true }));
        up = parts[k];
      }
      was = begin; floor = []; how = { inside: true }; const r = await base.click(parts.at(-1), { ...(options.waitText ? { waitText: options.waitText, ms: options.ms } : {}) }).finally(() => { how = {}; });
      return outcome({ clicked: label, ...(r.saw ? { saw: r.saw } : {}), ...(gone ? {} : state(parts.at(-1))) });
    };
    /** Bấm nút của đúng dòng ấy. inspect tính lại nút mỗi lần cửa sổ được đọc lại. */
    const ofRow = async (parts, options) => {
      const label = parts.join(" > "), find = () => { try { return gone ? null : inBlock(front(cur), parts); } catch { return null; } };
      was = null; aim = parts; how = { ...(options.double ? { how: "double" } : options.right ? { how: "right" } : {}), ...(options.asked ? { own: true } : {}) };
      try { const r = await base.click(label, { ...(options.waitText ? { waitText: options.waitText } : {}), ...(options.ms ? { ms: options.ms } : {}) }); const out = await outcome({ clicked: label, ...(r.saw ? { saw: r.saw } : {}) }), now = find(); return { ...out, ...(now && now.node && "on" in now.node ? { on: !!now.node.on } : {}) }; }
      finally { aim = null; how = {}; }
    };
    /** Điểm trên ảnh vừa chụp thành điểm trên màn hình. */
    const onPicture = ({ x, y }) => {
      if (!picture) throw new Error("chụp bằng w.shot() trước, rồi dùng tọa độ trên ảnh đó.");
      return { x: Math.round(picture.left + x / picture.scale), y: Math.round(picture.top + y / picture.scale) };
    };
    /** Bấm vào một điểm trên ảnh vừa chụp. Chỗ đó không có tên thì AI phải ghi nó là gì, để cổng chặn thanh toán đọc được. */
    const point = async (dot, { label, double, right } = {}) => {
      const { x: px, y: py } = onPicture(dot), v = await fresh(); await sights(v);
      const under = controlsOf(front(v)).filter((c) => shows(c.node) && c.role !== "dialog" && px >= c.bounds.x && px < c.bounds.x + c.bounds.width && py >= c.bounds.y && py < c.bounds.y + c.bounds.height).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)[0];
      const name = clean(label) || (under ? under.name : "");
      if (!name) throw new Error("chỗ này không có tên. Ghi nó là gì: w.click({x,y},{label:'Duyệt'}).");
      await press({ op: "click", x: px, y: py, label: name + (under && label ? " / " + under.name : ""), ...(double ? { how: "double" } : right ? { how: "right" } : {}) });
      return outcome({ clicked: short(name) });
    };
    /** Chữ cần bấm chỉ có trong hình: bộ nhận chữ chỉ chỗ, rồi bấm vào giữa chữ ấy. */
    const spot = async (label, { double, right, waitText: want, ms } = {}) => {
      const run = await search(await fresh(), (list) => find(list, label)); if (!run) return null; const { x, y } = middle(run), text = phrase(run);
      await press({ op: "click", x, y, label: clean(label) + " / " + text, ...(double ? { how: "double" } : right ? { how: "right" } : {}) });
      if (want) await until(want, ms ?? 15000, false);
      return outcome({ clicked: short(label), drawn: text });
    };
    /** Thứ vừa bấm nay đang được chọn, đang bật hay đang mở: khỏi phải đọc lại cửa sổ chỉ để biết điều đó. */
    const state = (label) => { const n = (controlsOf(front(cur)).find((c) => bare(c.name) === bare(label)) || {}).node; return n ? { ...(n.sel ? { selected: true } : {}), ...("on" in n ? { on: !!n.on } : {}), ...("open" in n ? { open: !!n.open } : {}) } : {}; };
    const click = async (label, options = {}) => {
      if (label && typeof label === "object") return point(label, options);
      const text = String(label), parts = text.split(/\s*>\s*/).map(clean).filter(Boolean), v = await fresh();
      const direct = controlsOf(front(v)).filter((c) => bare(c.name) === bare(text) || bare(c.text) === bare(text));
      if (excel && SPOT.test(text) && !direct.length && !v.modal) { const r = await act({ op: "select", value: text }); return { selected: r.selected }; }
      const long = !v.modal && !direct.length && longOf(front(v)).length > 0, missed = (e) => long && /^không thấy "/.test(msg(e));
      if (parts.length > 1 && !direct.length) {
        try { return await walk(parts, options); }
        catch (e) { if (!missed(e) || await hunt(parts[0].split(" | ")[0]) !== true) throw e; return await walk(parts, options); }
      }
      // Mục menu còn nằm trong menu chưa mở: đi từ menu ngoài cùng.
      if (direct.length && direct.every((c) => c.node.t === "menuitem" && !shows(c.node))) return walk(pathOf(v, direct[0].node).split(" > "), options);
      how = { ...(options.double ? { how: "double" } : options.right ? { how: "right" } : {}), ...(options.asked ? { own: true } : {}) };
      // Hộp thoại đang mở thì nút không có trong đó cũng sẽ không hiện thêm: khỏi chờ lâu. Cửa sổ có chỗ tự vẽ thì tìm chữ ấy trong hình trước khi chờ tiếp.
      const eyes = !v.modal && !direct.length && drawn(v), run = async (within) => { const r = await base.click(text, { ...(within ? { within } : {}), ...(options.waitText ? { waitText: options.waitText } : {}), ...(options.ms ? { ms: options.ms } : {}) }); return outcome({ clicked: r.clicked, ...(r.saw ? { saw: r.saw } : {}), ...(gone ? {} : state(r.clicked)) }); };
      try {
        if (eyes && few(v)) { const done = await spot(text, options); if (done) return done; }
        try { return await run(v.modal ? 1000 : eyes ? 500 : front(v).over ? 2000 : long ? 400 : 0); }
        catch (e) {
          if (missed(e) && !eyes) { const got = await hunt(text); try { return await run(got === true ? 2000 : got.seen ? 300 : 3000); } catch (e) { throw got.seen ? new Error(msg(e) + " Đã cuộn xem " + got.seen + " dòng của danh sách dài, " + (got.all ? "không dòng nào mang đúng chữ ấy." : "chưa hết danh sách: thu hẹp bằng ô tìm kiếm hay bộ lọc của ứng dụng.")) : e; } }
          if (!eyes || !/^không thấy "/.test(msg(e))) throw e;
        }
        try { return await spot(text, options) || await run(4000); }
        catch (e) {
          const list = cur ? await sights(cur) : []; if (!list.length || !/^không thấy "/.test(msg(e))) throw e;
          const part = seek(list, text, true)[0]; throw new Error(msg(e) + (part ? ' Chỉ có ở giữa câu "' + short(phrase(part.line), 100) + "\", đúng là chỗ đó thì w.click('" + text + "#1')." : "") + " Chữ trong hình: " + short(list.map(phrase).join(" | "), 600));
        }
      } finally { how = {}; was = null; }
    };
    /**
     * {confirm:'Ván MDF'}: trả lời đồng ý câu hỏi vừa hiện, chỉ khi câu ấy có đúng những chữ đó và có đúng một nút đồng ý. Không khớp thì để
     * nguyên hộp hỏi cho AI đọc. Đo 25/12/2026: AI không biết nút tên "Có" hay "Yes" nên phải dừng lại nhìn, hoặc đoán sai rồi hỏng cả script.
     */
    const agreeing = (run) => async (what, options = {}) => {
      const out = await run(what, options), want = options.confirm; if (!want || gone) return out;
      const d = out.dialog, asks = d ? [d.title, d.text] : out.changes || [], fits = want === true || asks.some((s) => want instanceof RegExp ? s.search(want) >= 0 : fold(s).includes(fold(want)));
      const yes = controlsOf(front(cur)).filter((c) => c.tag === "button" && shows(c.node) && !c.disabled && (d ? d.buttons : asks).includes(c.name) && YES.test(fold(c.name)));
      if (!d && !yes.length) return out;
      if (!fits || yes.length !== 1) return { ...out, confirmed: false };
      await press({ op: "click", ...node(yes[0].selector_id) });
      return outcome({ ...(out.clicked ? { clicked: out.clicked } : { keys: out.keys }), confirmed: short(asks.filter((s) => s !== yes[0].name).join(": "), 200) });
    };
    const keys = async (value, { waitText: want, ms } = {}) => { await fresh(); const { saved } = await press({ op: "keys", value: String(value) }); if (want) await waitText(want, ms); return outcome({ keys: String(value), ...(saved === undefined ? {} : { saved }) }); };
    const type = async (text) => { await fresh(); await press({ op: "type", value: String(text) }); return outcome({ typed: String(text).length }); };

    /** Chữ của những ô, văn bản dài hơn phần đã đọc cùng cửa sổ. */
    const texts = async (v, max) => {
      const list = []; for (const n of v.nodes) if (reach(n) && !n.pwd && (n.vl || n.t === "document" && /x/.test(n.can || "") && (n.f || !n.web))) { const r = await callTool("desktop_look", { op: "text", w: win.w, id: v.id, i: n.i, max: Math.max(1000, max) }); list.push(String(r.text ?? "").replace(/\r\n?|[\v\f\u0007]/g, "\n")); }
      return list;
    };
    const read = async (max = 20000) => {
      await calm(); const v = await fresh(), page = excel && !v.modal && await sheetOf({ max: 5000 }); if (page) return sheetLines(page, Infinity).join("\n").slice(0, max);
      const lines = await texts(v, max);
      // Văn bản Word: tên hai trăm nút trên thanh công cụ chỉ làm loãng.
      if (word && lines.length && !v.modal) return lines.join("\n").slice(0, max);
      return [...lines, ...linesOf(v, !lines.length), ...inRows(await sights(v)).map(rowSeen)].join("\n").slice(0, max);
    };
    const until = async (text, ms, away) => {
      const want = [text].flat().map((x) => x instanceof RegExp ? { re: x.source, flags: x.flags } : String(x)), end = Date.now() + ms;
      for (let eyes = !!cur && drawn(cur); ;) {
        const v = take(await look({ until: want, gone: away, ms: Math.max(0, Math.min(eyes ? 600 : 8000, end - Date.now())) })), asks = away ? v.hit : !v.hit;
        // Chữ chỉ có trong hình thì cây giao diện không biết: hỏi thêm bộ nhận chữ.
        eyes = drawn(v); const held = (list) => [text].flat().some((x) => saw(list, x)), drew = asks && eyes && await search(v, held);
        // Chỉ lần đọc kỹ mới thấy: có khi chữ vừa hiện ra giữa hai lần đọc. Nhìn lại, kẻo phần "vừa đổi" thiếu đúng chữ đang chờ.
        if (away ? v.hit && !drew : v.hit || drew) return drew && !held(await sights(v)) ? take(await look()) : v; if (drew) await pause(400);
        if (Date.now() >= end) throw new Error("Chờ " + ms + " ms " + (away ? "vẫn còn: " : "không thấy: ") + [text].flat().join(" | ") + ". Cửa sổ đang có: " + short(linesOf(v, true).join(" | "), 300));
      }
    };
    const waitText = async (text, ms = 15000) => linesOf(await until(text, ms, false), true).join("\n");
    const waitGone = async (text, ms = 15000) => { await until(text, ms, true); return true; };

    const firstOnly = (rows) => "only the first " + rows + " rows, w.table({rows:" + rows * 5 + "}) reads on";
    /** Danh sách này trong lần đọc mới nhất: cùng loại, cùng mã, cùng mép trái, cùng thứ tự. */
    const follow = (box) => { const twins = () => cur.nodes.filter((b) => isBox(b) && b.t === box.t && (b.id || "") === (box.id || "") && b.r[0] === box.r[0] && !inBox(cur, b)), nth = twins().indexOf(box); return () => twins()[nth]; };
    /**
     * Mọi dòng của một danh sách. Ứng dụng hay chỉ dựng những dòng gần chỗ đang xem, nên đi từ đầu, mỗi lần chưa tới một trang để hai lần đọc có
     * dòng chung, nối ở đúng chỗ chung ấy, xong thì trả danh sách về chỗ cũ. Dừng khi chưa hết, hay nối không chắc, thì nói ra trong missing:
     * thiếu dòng mà không báo thì AI đếm sai, cộng sai mà không ai biết.
     * find: chỉ cần tới chỗ thấy dòng mang đúng chữ ấy (hit).
     */
    const whole = async (v, box, read, most, more = {}) => {
      if (box.web) return wholeWeb(v, box, read, most, more); const { find, ms = 60000 } = more;
      const all = read(v, box), end = Date.now() + ms, again = follow(box), roller = () => { const b = again(); return b && (ownRoll(cur, b) || frameRoll(cur, b)); };
      const [head, tail] = all.length ? [all[0].n, all[all.length - 1].n] : [], gap = all.reduce((low, x) => Math.min(low, x.n.r[3] / 2), 8), top = Math.max(box.r[1], ...treeOf(v).under(box).filter((n) => /^header/.test(n.t) && shows(n)).map(low));
      // WinForms, Win32 kể đủ mọi dòng, khỏi cuộn. Dòng đầu chạm đỉnh, dòng cuối chạm đáy của cả danh sách nằm dài trong một khung cuộn khác: cũng đã đủ.
      const full = () => head.r[1] - top < gap && low(box) - low(tail) < gap;
      if (box.all || !head || !ownRoll(cur, box) && (!frameRoll(cur, box) || full())) return { rows: all, missing: [], still: true };
      const move = (to, more) => onto(roller, (at) => act({ op: "scroll", ...at, to, ...more(again()) })), same = (a, b) => a.length > 0 && a.every((x, k) => x.key === (b[k] || {}).key);
      /** Cuộn tới chỗ ấy (phần trăm quãng cuộn, số âm là đứng yên), rồi đọc những dòng đang hiện. */
      const go = async (to) => { const r = await move(to, (b) => ({ box: b.i })) || {}, part = r.part && asRead(r.part); return { at: r.percent, page: r.page, rows: part ? read(part, part.nodes[0]).filter((x) => shows(x.n)) : [] }; };
      /** Có ứng dụng báo đã cuộn xong mà dòng thì vài chục ms sau mới đổi: đọc lại tới khi hai lần liền như nhau. */
      const steady = async (page) => { for (let k = 0; k < 5; k++) { const now = await go(-1), still = now.at === page.at && now.rows.length === page.rows.length && same(now.rows, page.rows); page = now; if (still) break; } return page; };
      const here = await move(-1, () => ({})), missing = []; if (!here || here.percent === undefined || !(here.page < 99.9)) return { rows: all, missing, still: true };
      const back = async () => { if (!gone) await move(Math.min(100, here.percent + 1e-6), () => ({ after: true })); }, seen = all.filter((x) => shows(x.n));
      let last = { at: here.percent, page: here.page, rows: seen }; for (let k = 0; k < 4 && !(last.at <= 0.1 && last.rows.length); k++) last = await steady(await go(0));
      if (!last.rows.length) return { rows: all, missing: ["the list could not be scrolled"] };
      const pane = roller() || box, there = (page) => !!find && page.rows.some((x) => (page.at >= 99.9 || x.n.r[1] >= pane.r[1] - 2 && low(x.n) <= low(pane) + 2) && find.words(x).some((s) => bare(s) === find.want)); if (there(last)) return { hit: true };
      /** Quãng vừa cuộn, tính ra số dòng. */
      const moved = (page) => (page.at - last.at) / 100 * (100 / last.page - 1) * last.rows.length;
      // Cây có gần đủ số dòng mà thanh cuộn cho biết, và bắt đầu đúng từ dòng đầu: nhảy tới cuối, thấy đúng những dòng cuối của nó, cách đầu đúng bằng quãng vừa cuộn, thì nó đã có sẵn cả.
      if (!find && all.length > 0.7 * 100 / here.page * seen.length && same(last.rows, all)) {
        const page = await steady(await go(100)), size = page.rows.length, k = all.findIndex((x, k) => same(page.rows, all.slice(k, k + size)));
        if (k === all.length - size && Math.abs(k - moved(page)) <= 1 + moved(page) / 4) { await back(); return { rows: all, missing }; }
      }
      if (last.at > 0.1) missing.push("rows above the first one: the list did not go to its top");
      const rows = [...last.rows]; let first = 0;
      /** Trang này nối vào từ dòng nào của phần đã có. Chỗ khớp phải gần với quãng vừa cuộn. sure: chỉ khớp một chỗ, hoặc những chỗ khớp khác đều xa. */
      const fit = (page) => {
        const far = moved(page), off = (j) => Math.abs(j - first - far), spots = [];
        for (let j = 0; j < rows.length; j++) if (rows[j].key === (page.rows[0] || {}).key && off(j) <= 3 + Math.abs(far) / 2 && same(rows.slice(j, j + page.rows.length), page.rows)) spots.push(j);
        const [a, b] = spots.sort((a, b) => off(a) - off(b)); if (a !== undefined) return { j: a, near: off(a) <= 2, sure: b === undefined || off(a) <= 1.5 && off(b) > 2 * off(a) + 1.5 };
        // Dòng tiêu đề nhóm bám ở đầu khung nhìn thì trang nào cũng có nó.
        return page.rows.length > 1 && rows.some((r) => r.key === page.rows[0].key) && page.rows.shift() ? fit(page) : { j: -1 };
      };
      // wide: mỗi lần cuộn mấy phần của trang, nhân thêm khi cuộn mà không nhích. less: chia nhỏ khi hai lần đọc không có dòng chung.
      for (let wide = 1, less = 1, tries = 0; last.at < 99.9;) {
        if (rows.length >= most) { missing.push(firstOnly(most)); break; }
        if (Date.now() > end) { missing.push("stopped at row " + rows.length + " after " + Math.round(ms / 1000) + " s"); break; }
        let page = await go(Math.min(100, last.at + 100 * Math.max(0.5, 1 - 2.5 / last.rows.length) * wide * less / (100 / last.page - 1))); if (there(page)) return { hit: true };
        let { j, sure, near } = fit(page);
        // Vẫn y nguyên những dòng của lần trước: ứng dụng chưa kịp vẽ, hoặc danh sách lặp đi lặp lại mấy dòng giống nhau.
        const twin = () => moved(page) > 1 && page.rows.length === last.rows.length && same(page.rows, last.rows);
        if (page.at >= 99.9 || !near || j + page.rows.length <= rows.length || twin()) { page = await steady(page); if (there(page)) return { hit: true }; ({ j, sure } = fit(page)); if (twin()) sure = false; }
        if (page.at === undefined) { missing.push("the list was lost after row " + rows.length); break; }
        const stuck = page.at <= last.at; if ((stuck || j < 0) && tries < 3) { tries++; if (stuck) wide *= 1.5; else less /= 2; continue; }
        if (!sure && !stuck) missing.push("rows may be missing or repeated after row " + (j < 0 ? rows.length : j));
        first = j < 0 ? rows.length : j; rows.push(...page.rows.slice(j < 0 ? 0 : Math.max(0, rows.length - j)));
        // Có khung cuộn làm tròn quãng cuộn nên chỗ cuối cùng có khi chỉ là 99%.
        if (stuck) { if (page.at < 98) missing.push("the list stopped scrolling after row " + rows.length); break; }
        last = page; less = 1; tries = 0;
      }
      await back(); return { rows, missing: missing.slice(0, 3) };
    };
    /**
     * Mọi dòng của một danh sách trên trang web. Trang kể đúng chỗ của từng dòng nên mỗi dòng được nhận ra theo chỗ đứng của nó, chữ chỉ để kiểm lại: danh sách lặp đi lặp lại mấy dòng
     * giống nhau vẫn đủ, và chỗ nào còn trống là biết ngay. quick: chỉ nhảy theo cột đã xếp để tìm một dòng, không cuộn qua từng trang.
     */
    const wholeWeb = async (v, box, read, most, { find, quick, ms = 60000, brought } = {}) => {
      const all = read(v, box), end = Date.now() + ms, missing = [], again = follow(box), own = !!ownRoll(cur, box);
      const around = (b) => own ? [ownRoll(cur, b)].filter(Boolean) : treeOf(cur).ups(b).filter(rolls), near = all.length ? around(box)[0] : null; if (!near) return { rows: all, missing, still: true };
      // Khung cuộn chứa nó còn nằm ngoài khung nhìn của trang, hay chỉ ló ra một chút: đưa vào trước. Trang chỉ nói được mình cuộn tới đâu khi khung ấy đang hiện.
      const [a, b] = openOf(cur, near); if (!brought && b - a < Math.min(near.r[3], 3 * all[0].n.r[3])) {
        await onto(() => again() && around(again())[0], (at) => act({ op: "scroll", ...at, inside: true, after: true })); await fresh(); const now = again(); if (now) return wholeWeb(cur, now, read, most, { find, quick, ms: end - Date.now(), brought: true });
      }
      // Khung cuộn chọn một lần: cuộn về đầu rồi thì cả danh sách có khi nằm gọn trong khung, nhìn lại sẽ tưởng không phải cuộn.
      const turn = own ? 0 : around(box).indexOf(frameRoll(cur, box) || near), roller = () => { const b = again(); return b && around(b)[turn]; }, frame = roller();
      const heads = treeOf(v).under(box).filter((n) => /^header/.test(n.t) && placed(n)), cap = heads.length ? Math.max(...heads.map(low)) - Math.min(...heads.map((n) => n.r[1])) : 0, ruler = rulerOf(cur, frame, cap, own);
      /**
       * "all": trang đã có đủ dòng, dòng đầu chạm đỉnh, dòng cuối chạm đáy danh sách. Dưới dòng cuối còn chỗ trống đang hiện mà trang không dựng gì thêm thì nó cũng là dòng cuối thật.
       * "head": có đủ từ dòng đầu, nhưng phải xuống tận nơi mới biết cuối danh sách đã hết chưa: dưới nó còn chỗ trống đang khuất, hay số dòng đang có là số tròn. Trang tải dần thì mỗi lần
       * tải một số dòng tròn, cuộn tới cuối mới tải tiếp. Hàng tiêu đề bám theo khung nhìn nên chỉ lấy bề cao của nó, không xét chỗ nó đang đứng.
       */
      const round = (n) => n > 9 && [10, 12, 15, 16, 25].some((k) => n % k === 0);
      const rest = (v, box, rows) => { const own = new Set(rows.map((x) => x.n.i)); return treeOf(v).under(box).filter((n) => placed(n) && !own.has(n.i)); };
      const full = (v, box, rows) => {
        const [head, tail] = [rows[0], rows.at(-1)].map((x) => x && x.n), gap = rows.reduce((low, x) => Math.min(low, x.n.r[3] / 2), 8), view = treeOf(v).ups(box).find((n) => rolls(n) || n.t === "document");
        const blank = blankOf(v, box); if (own || !head || !view || blank.head || head.r[1] - box.r[1] - cap >= gap || ruler.holes(rows, rest(v, box, rows), ruler.step({ rows }) / 4).length) return ""; const [from, till] = openOf(v, view);
        return low(box) - low(tail) < gap ? blank.tail || round(rows.length) && low(box) > till + 2 ? "head" : "all" : low(tail) > from && low(tail) + tail.r[3] < Math.min(till, low(box)) ? "all" : "";
      };
      const known = full(cur, box, all); if (known === "all" || known && quick) return { rows: all, missing, still: true };
      const move = (to, more) => onto(roller, (at) => act({ op: "scroll", ...at, to, ...more(again()) })); let long = 0, alive = false; // alive: bề dài trang đổi trong lúc đọc, tức là trang tải thêm hay đo lại dòng

      /** Cuộn tới chỗ ấy (phần trăm quãng cuộn, số âm là đứng yên, chờ tới khi trang có gì đổi nhưng không quá ms), rồi đọc cả những dòng đã dựng sẵn ngoài khung nhìn. Dòng tiêu đề nhóm bám ở đỉnh thì nằm đè lên dòng khác: không phải chỗ thật của nó. */
      const go = async (to, ms) => {
        const r = await move(to, (b) => ({ box: b.i, ...(ms ? { ms } : {}) })) || {}, part = r.part && asRead(r.part), rows = part ? read(part, part.nodes[0]).filter((x) => placed(x.n)) : [], was = long; long = r.page ? ruler.range(r) : 0; if (was && long && Math.abs(long - was) > 2) alive = true;
        const under = (x) => rows.some((o) => o !== x && Math.abs(o.n.r[0] - x.n.r[0]) < 4 && Math.min(low(o.n), low(x.n)) - Math.max(o.n.r[1], x.n.r[1]) > x.n.r[3] / 2); const all = rows.filter((x) => Math.abs(x.n.r[1] - ruler.top - cap) > 3 && Math.abs(x.n.r[1] - ruler.top) > 3 || !under(x)); const others = part ? rest(part, part.nodes[0], rows) : []; return { at: r.percent, page: r.page, box: part ? part.nodes[0].r : box.r, all, others, rows: ruler.near(all, others) };
      };
      /** Trang dựng dòng mới sau khi cuộn vài chục ms: đọc lại tới khi khung nhìn không còn chỗ trống. */
      const jump = async (to) => { let page = await go(to), empty = ruler.hollow(page); for (let k = 0; k < 8 && page.at !== undefined && empty; k++) { page = await go(-1, 40 + 10 * k); empty = ruler.hollow(page); } return Object.assign(page, { empty }); };
      const here = await go(-1); if (here.at === undefined || !(here.page < 99.9)) return { rows: all, missing, still: true }; const back = async () => { if (!gone) await move(Math.min(100, here.at + 1e-6), () => ({ after: true })); };
      /**
       * Dòng cần tìm đang hiện trọn trong khung thì đứng lại ở đây; trang đã dựng nó ngoài khung nhìn thì cuộn thêm đúng quãng ấy. Khung cuộn hết cỡ mà vẫn chưa thấy thì khung ấy đang thò ra
       * ngoài cửa sổ, như những dòng đầu của bảng khi trang đã kéo xuống: bấm vào dòng thì cả trang tự cuộn tới nó.
       */
      const there = async (page) => {
        for (let k = 0; find; k++) {
          const row = page.rows.find((x) => find.words(x).some((s) => bare(s) === find.want)), px = row && ruler.off(row); if (!row || !px) return !!row;
          const to = ruler.to(page, px); if (k === 3 || Math.abs(to - page.at) * ruler.range(page) < 200) return ruler.peeks(row) || ruler.inside(row); page = await jump(to);
        }
        return false;
      };
      if (await there(here)) return { hit: true };
      let last = here; for (let k = 0; k < 4 && !known && !(k && last.at <= 0.1 && last.rows.length); k++) last = await jump(0);
      // Trên danh sách, trong cùng khung cuộn, có khi còn thứ khác: xem trọn cửa sổ một lần để biết danh sách bắt đầu ở đâu. Chỗ trống không rõ là gì thì trang đang dựng dở.
      if (known) { last = await go(-1); last.rows = last.all; } else if (!own) {
        const near = box.r[1] <= ruler.top + 2 && here.at > 0.1; for (let k = 0; k < 10; k++) { take(await look()); if (!near || !again() || !blankOf(cur, again()).above) break; await pause(60); }
        const now = again(), rows = now ? read(cur, now) : []; if (now && full(cur, now, rows) === "all") { if (!find) { await back(); return { rows, missing }; } if (!rows.some((x) => find.words(x).some((s) => bare(s) === find.want))) return { rows, missing }; }
        const high = now ? now.r[1] - ruler.top : 0; last = await jump(high > 40 ? ruler.to(await go(-1), high) : 0); if (last.at > 0.1 && high <= 40) missing.push("rows above the first one: the list did not go to its top");
      } else if (last.at > 0.1) missing.push("rows above the first one: the list did not go to its top");
      if (!last.rows.length) return { rows: all, missing: ["the list could not be scrolled"] }; if (await there(last)) return { hit: true };
      /**
       * Đọc lại mỗi khi trang đổi, tới một giây rưỡi, cho tới khi được như ý. Trang chừa chỗ trống lâu hơn thế thì chỗ trống ấy là của trang, không phải dòng chưa dựng.
       * calm: trang đứng yên ngần ấy ms thì thôi, vì trang đang tải thêm bao giờ cũng đổi gì đó ngay: hiện vòng quay, chữ Đang tải.
       */
      const wait = async (page, good, calm = 1500) => {
        for (let k = 0, still = Date.now(), stop = still + 1500; k < 40 && Date.now() < stop && !good(page); k++) {
          const from = Date.now(), now = await go(-1, 150); if (now.at === undefined) break; page = now; if (Date.now() - from < 150) still = Date.now(); else if (Date.now() - still >= calm) break;
        }
        return page;
      };
      last = await wait(last, (page) => !ruler.late(page)); ruler.begin(last);
      /** Danh sách xếp theo một cột (mã, ngày, tên): nhảy vào giữa, so, bỏ đi một nửa, khỏi cuộn qua từng trang. Không có cột nào như vậy thì thôi. */
      const halves = async () => {
        const far = await jump(100); if (await there(far)) return true; const sides = [...last.rows, ...far.rows].map(find.words);
        for (const c of sides[0].keys()) {
          const col = sides.map((x) => x[c] || ""), way = Math.sign(order(col.at(-1), col[0])), by = (a, b) => way * order(a, b); if (!way || by(find.want, col[0]) < 0 || by(col.at(-1), find.want) < 0 || col.some((x, k) => k && by(x, col[k - 1]) < 0)) continue;
          for (let lo = last.at, hi = far.at, k = 0; k < 16 && Date.now() < end; k++) {
            const page = await jump((lo + hi) / 2); if (await there(page)) return true; const [a, b] = [page.rows[0], page.rows.at(-1)].map((x) => x ? find.words(x)[c] || "" : "");
            if (a && by(find.want, a) < 0) hi = page.at; else if (b && by(b, find.want) < 0) lo = page.at; else break;
          }
        }
        return false;
      };
      if (quick) { if (await halves()) return { hit: true }; await back(); return { rows: last.rows, missing }; }
      const rows = []; let drift = 0;
      /** Chỗ của đỉnh khung nhìn trong cả trang dài, đã bù quãng xê dịch. */
      const spot = (page) => ruler.place(page, ruler.top) + drift;
      /**
       * Ghép một lần đọc vào những dòng đã có. Hai lần đọc phải có dòng chung: chỗ đứng cho biết đó là dòng nào, chữ để kiểm lại. Có trang chỉ đoán bề cao của dòng chưa dựng, dựng rồi mới đo,
       * nên mọi chỗ xê đi. Chữ khớp mà chỗ thì lệch chưa phải là bằng chứng: danh sách lặp lại sau vài chục dòng cũng khớp như vậy. false: không có dòng chung, hay không chắc, cần cuộn lại
       * gần hơn. tries: đã cuộn lại mấy lần. Một lần rồi mà vẫn lệch thì tin khi có hai dòng chung mang chữ không dòng nào khác có, hai lần thì tin quãng xê nhỏ nhất làm mọi dòng chung khớp chữ;
       * hết cách thì cứ ghép theo chỗ đứng và nói là không chắc.
       */
      const join = (page, tries = 0) => {
        const step = ruler.step(page), near = Math.min(10, step / 2), list = page.rows.map((x) => ({ ...x, top: ruler.place(page, x.n.r[1]) + drift, left: x.n.r[0], high: x.n.r[3] })), from = Math.max(0, rows.length - 4 * list.length - 20), spots = [];
        for (let j = from; j < rows.length; j++) {
          let text = Math.abs(rows[j].left - list[0].left) < 4, still = text; for (let k = 0; (text || still) && k < list.length && j + k < rows.length; k++) { text &&= rows[j + k].key === list[k].key; still &&= Math.abs(rows[j + k].top - list[k].top) < 3; }
          if (text || still) spots.push({ j, by: rows[j].top - list[0].top, text });
        }
        const far = (x) => Math.abs(x.by), [a, b] = spots.filter((x) => x.text).sort((x, y) => far(x) - far(y)), hit = a || spots[0], doubt = () => missing.push("rows may be missing or repeated after row " + (hit ? hit.j : rows.length));
        const both = () => rows.slice(hit.j, hit.j + list.length).map((r) => r.key), sure = () => both().filter((k) => rows.filter((r) => r.key === k).length === 1).length > 1;
        if (hit && (far(hit) < near || tries && spot(page) + hit.by > spot(last) - near && (sure() || tries > 1 && both().length > 3))) {
          if (hit.text && far(hit) >= near && b && far(b) <= 2 * far(hit) + step) doubt();
          drift += hit.by; if (hit.j + list.length >= rows.length) rows.splice(hit.j, Infinity, ...list.map((x) => ({ ...x, top: x.top + hit.by }))); return true;
        }
        if (rows.length && tries < 3) return false; if (rows.length) doubt(); const foot = Math.max(-Infinity, ...rows.slice(from).map((r) => r.top + r.high)); rows.push(...list.filter((x) => x.top + x.high / 2 >= foot)); return true;
      };
      /** Đã tới cuối danh sách. Khung danh sách chỉ ôm vừa những dòng đang dựng thì phải nhìn cả trang: ngay dưới nó đã là thứ khác, hay là chỗ trống đang hiện mà trang không dựng gì thêm. */
      const done = async (page) => { if (ruler.ended(page)) return true; if (own || ruler.sized(page) || !ruler.hollow(page)) return false; take(await look()); return !!again() && !blankOf(cur, again()).tail; };
      join(last); let over = true, now = last;
      // now: lần đọc mới nhất, dù có ghép được hay không. less: chia nhỏ quãng cuộn khi hai lần đọc không nối được với nhau. stuck: cuộn mà không nhích, cũng không thêm dòng nào.
      for (let less = 1, tries = 0, stuck = 0; ;) {
        if (await done(last)) {
          // Cuối danh sách còn trống thì chờ xem trang có dựng gì nữa không. Có trang cuộn tới cuối mới tải thêm: danh sách dài ra, đi tiếp.
          const was = rows.length, blank = !last.empty && ruler.lack(last) > 0.9 * ruler.step(last), more = blank || alive || round(was); let first = true;
          now = last = await wait(last, (page) => { if (first) return first = false; join(page); return rows.length > was || !ruler.ended(page) || !more; }, blank || alive ? 1500 : 300);
          if ((rows.length > was || last.at !== undefined && !await done(last)) && Date.now() < end && rows.length < most) continue; if (rows.length < most) break;
        }
        if (rows.length >= most) { missing.push(firstOnly(most)); break; }
        if (Date.now() > end) { missing.push("stopped at row " + rows.length + " after " + Math.round(ms / 1000) + " s"); break; }
        const page = await jump(ruler.to(now, spot(last) + ruler.next(last, over) * less - spot(now))); if (await there(page)) return { hit: true };
        if (page.at === undefined || !page.rows.length && tries > 2) { missing.push("the list was lost after row " + rows.length); break; }
        const was = rows.length, before = spot(last); now = page; if (!page.rows.length || !join(page, tries)) { over = false; tries++; less /= 2; continue; }
        if (rows.length === was && spot(page) <= before + 1) { if (stuck++ > 2) { missing.push("the list stopped scrolling after row " + rows.length); break; } } else stuck = 0;
        last = page; less = 1; tries = 0;
      }
      await back(); return { rows, missing: missing.slice(0, 3) };
    };
    /** Đọc các dòng của một bảng hay danh sách; key để nhận ra cùng một dòng ở hai lần cuộn. */
    const reader = (v, box) => {
      const columns = (tableOf(v, box) || { columns: [] }).columns;
      return { columns, words: (x) => typeof x.is === "string" ? [x.is, ...x.is.split(" · ")] : columns.map((c) => x.is[c] ?? ""), read: (v, b) => {
        const t = tableOf(v, b); if (t) return t.rows.map((r) => ({ n: r.node, key: columns.map((c) => r.cells[c] ?? "").join("\u0001"), is: Object.fromEntries(columns.filter((c) => c in r.cells).map((c) => [c, r.cells[c]])) }));
        const items = itemsOf(v, b); if (b.web && items.every(placed)) items.sort((x, y) => Math.abs(mid(x) - mid(y)) < Math.min(x.r[3], y.r[3]) / 2 ? x.r[0] - y.r[0] : x.r[1] - y.r[1]); // trang web hay dùng lại khối cũ cho dòng mới, thứ tự trong cây không còn đúng
        return items.map((n) => { const text = clean(n.n) || clean(n.v) || inner(v, n); return { n, key: text, is: text }; });
      } };
    };
    /** Bảng đọc hết cả những dòng đang khuất. */
    const table = async (name, more = {}) => {
      if (name && typeof name === "object") [name, more] = [undefined, name]; const rows = Math.max(1, Math.floor(Number((more || {}).rows)) || 200);
      const page = excel && await sheetOf({ max: Math.min(20000, rows), ...(name ? { find: String(name) } : {}) });
      if (page) return { sheet: page.sheet, columns: ["#", ...page.cells[0].map((_, c) => colName(page.at[1] + c))], rows: sheetRows(page), total: page.rows, ...(Object.keys(page.formulas).length ? { formulas: page.formulas } : {}) };
      await calm(); const v = take(await look({ full: true, max: rows })), want = bare(name), headsIn = (b) => (tableOf(v, b) || { columns: [] }).columns;
      /** Tìm theo tên bảng, rồi theo một tiêu đề cột, rồi theo cách câu báo lỗi dưới đây gọi nó, cùng lắm là cả hàng tiêu đề. */
      const named = (all) => {
        if (!want) return all.filter((b) => b.t !== "tree"); const calls = callsOf(v, all);
        for (const test of [(b) => [b.l, b.n].some((x) => bare(x).includes(want)), (b) => headsIn(b).some((c) => bare(c) === want), (b) => bare(calls(b)) === want, (b) => bare(headsIn(b).join(" | ")).includes(want)]) { const hit = all.filter(test); if (hit.length) return hit; }
        return [];
      };
      const near = named(outer(front(v))), all = outer(v), hits = near.length ? near : named(all), box = hits.map((b) => ({ b, t: tableOf(v, b), size: treeOf(v).under(b).length })).sort((a, b) => !!b.t - !!a.t || b.size - a.size)[0];
      if (!box) throw new Error("không thấy bảng hay danh sách nào" + (want ? ' tên "' + name + '"' : "") + ". Đang có: " + (all.map(callsOf(v, all)).join(" | ") || "(không có)") + ".");
      // Không nói bảng nào mà cửa sổ có vài bảng: đọc cái lớn nhất, và kể những cái kia để AI khỏi tưởng chỉ có một.
      const also = want ? [] : hits.filter((b) => b !== box.b && tableOf(v, b) && tableOf(v, b).rows.length).map((b) => "w.table('" + callsOf(v, all)(b) + "')");
      const { columns, read } = reader(v, box.b), got = await whole(v, box.b, read, rows);
      // Danh sách Win32, WinForms tự nói có bao nhiêu dòng. Không cuộn mà cửa sổ bị đọc cắt: hoặc đã đủ số dòng cần lấy, hoặc nó quá chậm.
      if (v.cut) dirty = true; // mới đọc những dòng đầu, chưa chắc là những dòng đang hiện
      const n = got.rows.length, total = Math.max(n, box.b.count || 0), cut = v.cut && got.still && !(n >= rows && box.b.count) && (n >= rows ? firstOnly(rows) : n < total || !box.b.count ? "the window is too slow to be read in full" : "");
      const missing = [cut, ...got.missing].filter(Boolean).join("; ");
      return { columns, rows: got.rows.slice(0, rows).map((r) => r.is), ...(missing ? { incomplete: missing } : {}), ...(!missing || box.b.count ? { total } : {}), ...(also.length ? { also: also.slice(0, 5) } : {}) };
    };
    /**
     * Trang web chỉ dựng những dòng đang hiện của một danh sách dài: tìm dòng mang đúng chữ ấy rồi dừng ở đó (true). Lượt đầu chỉ nhảy theo cột đã xếp, mỗi danh sách
     * chưa tới một giây; không có thì lượt sau cuộn xem hết từng danh sách. Không thấy thì trả về đã xem bao nhiêu dòng, và có kịp xem hết không.
     */
    const hunt = async (text) => {
      const want = bare(text), end = Date.now() + 8000; let seen = 0, all = true; take(await look({ full: true, max: 200 }));
      for (const quick of [true, false]) for (let k = 0, box; (box = longOf(front(cur))[k]); k++) {
        if (quick && !box.web) continue; const { read, words } = reader(cur, box), got = await whole(cur, box, read, 20000, { ms: Math.max(0, end - Date.now()), find: { want, words }, quick });
        if (got.hit) return true; if (!quick && !got.still) { seen += got.rows.length; if (got.missing.length) all = false; }
      }
      return { seen, all };
    };
    const scroll = async (dy = 800, { at: spot } = {}) => {
      const v = await fresh(), can = (n) => /c/.test(n.can || ""), dot = spot && typeof spot === "object" ? onPicture(spot) : null, by = { op: "scroll", dy: Number(dy) || 0 };
      const find = () => { const f = front(cur), inn = spot && controlsOf(f).find((c) => bare(c.name).includes(bare(spot))); return inn ? [inn.node, ...treeOf(cur).ups(inn.node)].find(can) : [f, cur].map((v) => v.nodes.filter((x) => can(x) && shows(x)).sort((a, b) => b.r[2] * b.r[3] - a.r[2] * a.r[3])[0]).find(Boolean); };
      was = v; const r = dot ? await press({ ...by, ...dot }) : await onto(find, (at) => press({ ...by, ...at })) || await press(by); return outcome(r.percent === undefined ? {} : { percent: Math.round(r.percent) }, { near: true });
    };
    const shot = async ({ grid = 0, crop, max = 1280 } = {}) => { await calm(); const r = await callTool("desktop_look", { op: "shot", w: win.w, max, grid: grid === true ? 100 : Number(grid) || 0, ...(crop ? { crop } : {}) }); picture = r; const seen = inRows(await sights(await fresh())).slice(0, 60).map((row) => row.map((run) => { const { x, y } = middle(run); return phrase(run) + " @" + Math.round((x - r.left) * r.scale) + "," + Math.round((y - r.top) * r.scale); }).join(" | ")); return { width: r.width, height: r.height, ...(seen.length ? { text: seen.join("\n"), tip: "w.click('words in the picture') finds and presses them, also where this reading is off: no need to open the image" } : {}) }; };

    /** Mọi lệnh khác chạy ngầm sau các cửa sổ của người dùng. Họ bảo mở cho họ xem thì phải đưa ra trước, kẻo AI nói đã mở mà họ không thấy gì. */
    const show = async () => {
      const { seen, away, off = 0 } = await act({ op: "show" });
      const why = away ? "cửa sổ nằm ở màn hình ảo khác: nhờ người dùng bấm biểu tượng của nó trên thanh tác vụ" : off >= 100 - seen - 10 ? "phần còn lại nằm ngoài màn hình" : "một cửa sổ luôn nằm trên cùng đang che nó";
      return { shown: seen >= 50, ...(seen < 90 ? { seen: seen + "%", why } : {}) };
    };

    /** Hộp chọn tệp của Windows đang mở: điền đường dẫn vào ô tên tệp rồi bấm nút chính. */
    const choose = async (path, { replace = false } = {}) => {
      const file = String(path).replace(/\//g, "\\"), name = fold(file.split("\\").pop());
      // Lần gọi trước dừng ở câu hỏi ghi đè của chính tệp này: gọi lại với replace:true thì trả lời tiếp, không đòi mở lại từ đầu.
      const asked = (v) => { const d = dialogOf(v); return Boolean(d && fold(d.text || "").includes(name)); };
      let n; for (const end = Date.now() + 8000; ;) { const v = await fresh(); n = v.nodes.find(fileField); if (n || asked(v)) break; if (Date.now() > end) throw new Error("chưa có hộp chọn tệp nào đang mở. Bấm nút mở hộp đó trước."); await pause(400); }
      const box = n && n.w;
      if (n) {
        await stale(() => act({ op: "set", id: cur.id, i: n.i, value: file, after: true }));
        const ok = cur.nodes.find((x) => /button$/.test(x.t) && x.w === box && x.id === "1") || cur.nodes.find((x) => /button$/.test(x.t) && x.w === box && /^(open|save|mo|luu)$/.test(fold(x.n)));
        if (!ok) throw new Error("đã điền tên tệp nhưng không thấy nút Open/Save.");
        await press({ op: "click", id: cur.id, i: ok.i });
      }
      for (const end = Date.now() + 8000; !gone;) {
        const v = await fresh(), d = dialogOf(v), open = v.nodes.some(fileField), top = d && v.tops.find((t) => t.title === d.title && !t.main);
        if (!open && d && top && top.w !== box) {
          const yes = v.nodes.find((x) => x.t === "button" && /^(yes|co)$/.test(fold(x.n)));
          if (!replace || !yes) return { chosen: false, dialog: d };
          await press({ op: "click", id: v.id, i: yes.i }); continue;
        }
        if (!open) break;
        if (Date.now() > end) return { chosen: false, dialog: d };
        await pause(400);
      }
      return outcome({ chosen: file });
    };
    const close = async ({ discard = false, asked = false } = {}) => {
      const own = asked ? { own: true } : {}, no = () => cur.nodes.find((x) => /button$/.test(x.t) && shows(x) && /^(don'?t save|khong luu|no|khong|discard.*|bo qua)$/.test(fold(x.n)));
      for (let turn = 0; !gone; turn++) {
        // Câu hỏi lưu còn mở từ lần gọi trước thì cửa sổ đang bị khóa: trả lời câu đó rồi mới đóng tiếp.
        await act({ op: "close", ...own }).catch(async (e) => { if (!/^DISABLED:/.test(msg(e))) throw e; await fresh(); });
        if (gone) break;
        const d = cur && dialogOf(cur), answer = discard && d && turn < 3 && no(); if (!answer) return { closed: false, ...(d ? { dialog: d } : {}) };
        await onto(no, (at) => act({ op: "click", ...at, after: true }));
        for (let i = 0; !gone && i < 10; i++) { await pause(400); await fresh().catch((e) => { if (/^GONE:/.test(msg(e))) gone = true; else throw e; }); if (!gone && !dialogOf(cur)) break; }
      }
      return { closed: true };
    };

    /** Không tìm thấy gì vì một hộp thoại đang che: nói hộp ấy hỏi gì, để AI trả lời nó trước. */
    const byRow = (e) => {
      const name = (/^có \d+ chỗ cùng tên "([^"]+)"/.exec(msg(e)) || [])[1], v = cur && !gone ? front(cur) : null; if (!name || !v) return e;
      if (v.nodes.filter((n) => n.b && !/^(row|item)$/.test(n.t) && inBox(v, n) && bare(words(n.n) ? n.n : n.help) === bare(name)).length < 2) return e;
      return new Error(msg(e) + " Nút của từng dòng thì gọi theo chữ trong dòng: w.click('chữ trong dòng > " + name + "').");
    };
    const blockedBy = (e) => {
      const d = cur && !gone && (cur.modal || front(cur).over) && /không thấy|^DISABLED:/.test(msg(e)) ? dialogOf(cur) : null; if (!d) return e;
      const out = new Error(msg(e).replace(/[\s.]+$/, "") + '. Hộp thoại "' + d.title + '" đang mở, trả lời nó trước: ' + short(d.text, 200) + (d.buttons.length ? " [" + d.buttons.join(" | ") + "]" : "")); if (e && e.touched) out.touched = true; return out;
    };
    // Quên await một lệnh rồi gọi lệnh sau là hai lệnh chen nhau trên cùng cửa sổ: lệnh sau phải từ chối.
    let busy = "";
    const only = (name, run) => async (...args) => {
      if (busy) throw new Error("w." + name + " được gọi khi w." + busy + " chưa xong. Viết await trước từng lệnh của w.");
      busy = name; try { return await run(...args); } catch (e) { throw say(blockedBy(byRow(e))); } finally { busy = ""; }
    };
    const all = { form, read, fill, edit, click: agreeing(click), keys: agreeing(keys), type, waitText, waitGone, table, scroll, shot, show, choose, close };
    for (const [name, run] of Object.entries(all)) { w[name] = only(name, run); const doc = DOCS[name]; if (doc) Object.defineProperty(w[name], "toString", { value: () => doc }); }
    w.upload = () => { throw new Error("w không có upload. Bấm nút mở hộp chọn tệp, rồi w.choose('D:/…')."); };
    return w;
  };
  const DOCS = ${JSON.stringify(APP_DOCS)};

  /** Hai cửa sổ trùng cả tiêu đề lẫn ứng dụng thì chỉ còn mã để phân biệt. */
  const twins = (all) => { const seen = new Map(); for (const x of all) seen.set(x.title + "|" + x.app, (seen.get(x.title + "|" + x.app) || 0) + 1); return (x) => seen.get(x.title + "|" + x.app) > 1; };
  const apps = async () => {
    const all = await windows(), twin = twins(all), yes = (name, on) => on ? { [name]: true } : {};
    return all.map((x) => ({ title: x.title, app: x.app, ...(twin(x) ? { id: x.w } : {}), ...yes("opened_by_you", x.mine), ...yes("minimized", x.min), ...yes("front", x.front), ...yes("dialog", x.owner), ...yes("blocked", x.blocked) }));
  };
  const ready = async (w, { waitText, ms }) => { if (waitText) await w.waitText(waitText, ms); return w; };
  /** Mở ứng dụng theo tên trong Start Menu, đường dẫn .exe, hoặc một tài liệu. Cửa sổ mới nằm dưới các cửa sổ khác. */
  const openApp = async (file, more = {}) => {
    const { args: given = "", ms = 20000, fresh, ...options } = typeof more === "string" || Array.isArray(more) ? { args: more } : more;
    // AI hay viết cả dòng lệnh vào một chuỗi, hoặc đưa tham số thành danh sách.
    const whole = !given.length && /^\s*"?([^"]+?\.exe)"?\s+(\S.*)$/i.exec(String(file)), quote = (x) => /[\s"]/.test(x) || !x ? '"' + x.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1") + '"' : x;
    const args = whole ? whole[2] : Array.isArray(given) ? given.map((x) => quote(String(x))).join(" ") : String(given);
    const r = await callTool("desktop_act", { op: "open", file: (whole ? whole[1] : String(file)).trim().replace(/\//g, "\\"), args, ms, ...(fresh ? { own: true } : {}) });
    if (r.seen) console.log('openApp: dùng luôn "' + short(r.title, 60) + '" mà việc này đã mở và chưa bấm hay gõ gì. Cần thêm một cửa sổ nữa thì openApp(…, {fresh:true}).');
    if (r.already) console.log("openApp: việc này đang mở sẵn " + r.already.map((x) => '"' + short(x.title, 60) + '" (' + x.app + ", id " + x.w + ")").join(", ") + ", nay có thêm một cửa sổ nữa. Muốn dùng cửa sổ cũ: useApp(id).");
    if (r.again) console.log('"' + short(r.title, 60) + '" vẫn mở từ lần trước của việc này: dùng lại, nội dung chưa lưu còn nguyên.');
    if (r.existing) console.log('"' + short(r.title, 60) + '" đã mở từ trước: đây là cửa sổ của người dùng, w.close() sẽ không đóng nó.');
    return ready(make(r), options);
  };
  /** Cửa sổ đang mở, theo vài chữ trong tiêu đề hoặc tên ứng dụng, hoặc theo mã trong apps(). ms: chưa thấy thì chờ nó hiện ra, như khi vừa mở bằng một lệnh. */
  const useApp = async (query, options = {}) => {
    const want = fold(query).split(" ").filter(Boolean), text = (x) => fold(x.title + " " + x.app), ms = Math.min(Number(options.ms) || 0, 120000), end = Date.now() + ms;
    const find = (all) => all.some((x) => String(x.w) === String(query)) ? all.filter((x) => String(x.w) === String(query)) : all.filter((x) => want.length && want.every((p) => text(x).includes(p)));
    let all = await windows(), hit = find(all); while (!hit.length && Date.now() < end) { await sleep(250); all = await windows(); hit = find(all); }
    const exact = hit.filter((x) => fold(x.title) === fold(query) || fold(x.app) === fold(query)), list = exact.length ? exact : hit;
    // Hộp thoại đi cùng cửa sổ chính của nó.
    let main = list.filter((x) => !x.owner || !list.some((y) => y.w === x.owner)); const twin = twins(all), show = (l) => l.slice(0, 20).map((x) => '"' + short(x.title, 60) + '" (' + x.app + (twin(x) ? ", id " + x.w : "") + ")").join(", ");
    // Nhiều cửa sổ khớp mà có cái việc này tự mở: là cái mở sau cùng.
    const own = main.length > 1 ? main.filter((x) => x.mine).sort((a, b) => b.mine - a.mine) : [];
    if (own.length) { console.log("useApp: " + main.length + ' cửa sổ khớp "' + query + '", lấy cửa sổ việc này mở sau cùng: ' + show([own[0]]) + ". Cái khác: " + show(main.filter((x) => x !== own[0]))); main = [own[0]]; }
    if (main.length !== 1) throw new Error(main.length ? "có " + main.length + ' cửa sổ khớp "' + query + '": ' + show(main) + ". Ghi rõ hơn" + (main.some(twin) ? ", hoặc useApp(id)" : "") + "." : 'không có cửa sổ nào khớp "' + query + '"' + (ms ? " sau " + Math.round(ms / 1000) + " giây chờ" : "") + '. Đang mở: ' + (show(all) || "(không có)") + ". Mở bằng openApp().");
    if (main[0].blocked) throw new Error("APP_BLOCKED: " + main[0].app + " " + main[0].blocked + ".");
    return ready(make({ ...main[0], existing: true }), options);
  };
  return { openApp, useApp, apps };
})`;
