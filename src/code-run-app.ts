// 0.42.0: openApp(), useApp(), apps(): điều khiển ứng dụng Windows trong code_run theo chữ hiện trên cửa sổ, cùng lệnh với t của một tab.
// Cách cũ "chụp màn hình, suy nghĩ, bấm một cái" tốn một lượt AI cho mỗi cú bấm. Ở đây cả cửa sổ là chữ (UI Automation), nên AI viết cả
// việc trong một script; mỗi lệnh tự kiểm rồi trả về những dòng vừa đổi trên cửa sổ, khỏi phải nhìn lại.
// Tìm ô theo nhãn, điền rồi đọc lại, chờ chữ mới hiện: dùng chung mã với biểu mẫu trên Chrome (code-run-form.ts).
// 0.42.1: chữ mà ứng dụng tự vẽ thì đọc từ hình ngay trên máy (drawn-text.ts), nên w.form, w.click, w.waitText cũng dùng được với nó.

import { drawnText } from "./drawn-text.js";

/** Cách dùng từng lệnh của `w`: cho help('openApp'), help('w.fill') và String(w.fill). */
export const APP_DOCS: Record<string, string> = {
  form: "w.form(query?) returns the window as text: fields with their values, buttons, tabs, menus, tables, lists, other text, and text drawn as a picture; an open dialog replaces its window",
  read: "w.read(maxChars=20000) returns all text of the window, documents in full",
  fill: "w.fill({'Label':value,...}) as t.fill: text, numbers, dates 25/12/2026, dropdowns (item text), switches (true/false); reads all back and throws on the first problem. A document or message box that holds text you did not write needs {replace:true}. Excel cells are labels too: {'B2':3,'D5':'=SUM(D2:D4)','A7':[[row],[row]]}; was = old content",
  edit: "w.edit([{old,new,all?}]) replaces text in a Word document, keeps its format; old must occur exactly once, or all:true",
  click: "w.click('Text',{waitText?,ms?,double?,right?,confirm?}) clicks a button, tab, link, row or item once and returns {clicked, changes: new lines in the window, dialog?}. confirm:'words' also presses Yes/OK of the question that follows, if it contains those words, else returns that dialog. Menus and trees by path: 'File > Save As'. On a picture from w.shot(): w.click({x,y},{label:'what is there'})",
  keys: "w.keys('CTRL+S') or 'DOWN DOWN ENTER' goes to this window only: {changes, dialog?, saved?}; takes confirm too",
  type: "w.type('text') types where the cursor is; for a field use w.fill",
  waitText: "w.waitText(text, ms=15000) returns the window text once it holds that text, else throws; w.waitGone(text, ms) waits until it is gone",
  table: "w.table(name?,{rows=200}) returns {columns, rows:[{column:value}], total, incomplete?} of a whole table, list or sheet",
  scroll: "w.scroll(dy=800,{at:'text inside the list' or {x,y} on the last w.shot()}) scrolls; hidden rows need no scrolling, w.click finds them",
  shot: "w.shot({grid?,crop:[x,y,w,h]?}) pictures the window even when covered, with code_run images:true; only for shapes and layout: w.form() reads the text and w.click('text') finds it, also inside drawings",
  choose: "w.choose('D:/x/a.pdf') fills the open Open/Save dialog and confirms; {replace:true} overwrites",
  close: "w.close({discard?}) closes a window that openApp opened; discard:true answers Don't save. {asked:true} only when the user asked to close their own window",
};

/** Chạy trong vm context của code_run. makeForms là FORM_BOOTSTRAP, nhận một callTool và wait riêng cho từng cửa sổ. */
export const APP_BOOTSTRAP = String.raw`((callTool, makeForms) => {
  const clean = (s) => String(s ?? "").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const fold = (s) => clean(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const bare = (s) => clean(s).toLowerCase().normalize("NFC").replace(/[\s:*….]+$/, "");
  const short = (s, n = 80) => { const one = clean(s); return one.length > n ? one.slice(0, n).replace(/[\ud800-\udbff]$/, "") + "…" : one; };
  const msg = (e) => String(e && e.message || e);
  const words = (s) => /[\p{L}\p{N}]/u.test(s ?? "");
  const DAY = /^\d\d:\d\d$/;
  const YES = /^(yes|co|ok|dong y|xac nhan|chap nhan|confirm|accept|continue|tiep tuc|delete|xoa|remove|go bo)\b/;

  // ---- Cây giao diện thành danh sách điều khiển, cùng hình dạng với coc_coc_inspect ----
  const shows = (n) => !n.off && n.r[2] > 0 && n.r[3] > 0;
  const mid = (n) => n.r[1] + n.r[3] / 2;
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
    Object.defineProperty(v, "tree", { value: { by, under, ups }, enumerable: false });
    return v.tree;
  };
  /** Chữ của một dòng không có tên riêng (khung chat trong ứng dụng web, dòng của bảng WPF): ghép chữ bên trong nó. */
  const inner = (v, n) => clean(treeOf(v).under(n).filter((k) => k.t === "text" || k.t === "edit").map((k) => k.n || k.v).filter(Boolean).join(" · "));
  const isBox = (n) => /^(table|grid|list|tree)$/.test(n.t);
  const control = (v, n, labels) => {
    if (/^System\./.test(n.id || "") && (treeOf(v).by.get(n.p) || {}).t === "item") return null; // các cột của một tệp trong File Explorer
    const c = { selectorId: v.id + ":" + n.i, disabled: !!n.dis, frame: n.w, bounds: { x: n.r[0], y: n.r[1], width: n.r[2], height: n.r[3] }, name: clean(n.l || n.n || n.help), text: "", value: "", tag: "", type: "", role: "" };
    Object.defineProperty(c, "node", { value: n, enumerable: false }); const as = (more) => Object.assign(c, more);
    if (n.f) {
      if (!c.name && !n.rich && n.t !== "document" && /\p{L}{3}/u.test(n.id || "")) c.name = "[" + n.id + "]";
      if (n.pwd) return as({ tag: "input", type: "password", role: "textbox" });
      if ("on" in n) return as({ tag: "input", type: n.t === "radio" ? "radio" : "checkbox", role: n.t === "radio" ? "radio" : "checkbox", value: n.on ? "checked" : "unchecked" });
      const locked = c.disabled || !/[vr]/.test(n.can || "") && !n.rich && !("date" in n) && n.t !== "combobox";
      if (n.rich || n.t === "document") return as({ contentEditable: true, role: "textbox", name: c.name || "Nội dung", text: String(n.v ?? ""), disabled: locked });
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
    if (n.t === "text") return labels.has(clean(n.n)) ? null : as({ tag: "span" });
    return null;
  };
  const controlsOf = (v) => {
    if (v.controls) return v.controls;
    const labels = new Set(v.nodes.filter((n) => n.f).map((n) => clean(n.l || n.n)).filter(Boolean)), all = [];
    for (const n of v.nodes) if (v.found || n.t === "menuitem" || (n.r[2] > 0 && n.r[3] > 0)) { const c = control(v, n, labels); if (c && (c.name || n.f)) all.push(c); }
    // Phần đang khuất vẫn bấm được, nhưng trùng tên với thứ đang hiện thì thứ đang hiện được chọn.
    const seen = new Set(all.filter((c) => shows(c.node)).map((c) => bare(c.name))), list = all.filter((c) => shows(c.node) || c.node.f || !seen.has(bare(c.name)));
    // Hai ô cùng nhãn: ghi thêm tên khung chứa mỗi ô.
    const same = new Map(); for (const c of list) if (c.node.f) same.set(bare(c.name), (same.get(bare(c.name)) || 0) + 1);
    for (const c of list) if (c.node.f && same.get(bare(c.name)) > 1) { const up = treeOf(v).ups(c.node).find((p) => /^(group|pane|custom|tab)$/.test(p.t) && words(p.n)); if (up) c.note = "in " + short(up.n, 40); }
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
  /**
   * Bảng của WinForms, WPF, Windows và trang web dựng cây mỗi loại một kiểu, nên đọc theo chỗ đứng: tiêu đề cột ở hàng trên cùng, mỗi ô
   * thuộc cột nằm ngay trên nó. Dòng đang khuất không có chỗ đứng thì theo số thứ tự ghi trong tên hay mã của ô.
   */
  const tableOf = (v, box) => {
    const T = treeOf(v), all = T.under(box), cells = cellsOf(all, box); if (cells) return cells;
    const placed = (n) => n.r[2] > 0 && n.r[3] > 0, isHead = (n) => /^header(item)?$/.test(n.t) || /button$/.test(n.t) && (T.by.get(n.p) || {}).t === "header";
    const heads = all.filter((n) => isHead(n) && placed(n) && clean(n.n) && n.n !== "Top Left Header Cell" && !T.under(n).some(isHead)), bareGrid = new Map();
    // Lưới WinForms giấu hàng tiêu đề thì tên cột vẫn nằm trong tên ô.
    if (!heads.length) for (const n of all) { const cell = / Row \d+$/.exec(n.n || ""); if (cell && placed(n) && !bareGrid.has(n.n.slice(0, cell.index))) bareGrid.set(n.n.slice(0, cell.index), { n: n.n.slice(0, cell.index), r: n.r }); }
    if (!heads.length && !bareGrid.size) return null;
    const top = Math.min(...heads.map((n) => n.r[1])), cols = (heads.length ? heads.filter((n) => n.r[1] < top + 6) : [...bareGrid.values()]).sort((a, b) => a.r[0] - b.r[0]), names = [], rows = [], done = new Set();
    for (const c of cols) { let name = clean(c.n); for (let k = 2; names.includes(name); k++) name = clean(c.n) + "#" + k; names.push(name); }
    const low = heads.length ? Math.max(...cols.map((n) => n.r[1] + n.r[3])) : -Infinity, at = (x) => cols.findIndex((c) => x >= c.r[0] - 1 && x < c.r[0] + c.r[2]), col = (n) => at(n.r[0] + n.r[2] / 2);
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
  /** Chỉ những dòng đang hiện: bảng đọc hết có cả dòng khuất. */
  const seenRows = (t) => t.rows.filter((r) => shows(r.node));
  const outer = (v) => v.nodes.filter((n) => isBox(n) && shows(n) && !inBox(v, n));
  const rowText = (t, r) => t.columns.map((c) => short(r.cells[c] ?? "", 60)).join(" | ");
  const itemsOf = (v, box) => { const all = treeOf(v).under(box), made = all.filter((n) => /^(item|row|treeitem)$/.test(n.t)); return made.length ? made : all.filter((n) => n.b && n.t !== "button" && !treeOf(v).ups(n).some((k) => k.b)); };
  const pathOf = (v, n) => [...treeOf(v).ups(n).filter((p) => p.t === n.t).reverse(), n].map((p) => clean(p.n)).join(" > ");
  /** Mỗi dòng một điều đang hiện trên cửa sổ, trừ ô điền. Dùng để đọc, để chờ chữ và để biết lệnh vừa rồi làm đổi gì. */
  const linesOf = (v, fields) => {
    const key = fields ? "full" : "lines"; if (v[key]) return v[key]; const lines = []; Object.defineProperty(v, key, { value: lines, enumerable: false });
    const used = new Set(), tables = new Map(outer(v).map((b) => [b.i, tableOf(v, b)]));
    for (const c of controlsOf(v)) {
      const n = c.node; if (!shows(n) || used.has(n.i)) continue;
      if (n.f) { if (fields) { const text = "on" in n ? (n.on ? "on" : "off") : c.contentEditable ? c.text : c.value; lines.push((c.name ? c.name + ": " : "") + text); } continue; }
      const box = inBox(v, n), table = box && tables.get(box.i);
      if (table) { if (!used.has("t" + box.i)) { used.add("t" + box.i); lines.push(table.columns.join(" | "), ...seenRows(table).map((r) => rowText(table, r))); } continue; }
      if (c.role === "option" || c.role === "gridcell") for (const k of treeOf(v).under(n)) used.add(k.i);
      if (c.name) lines.push(c.name);
    }
    return lines;
  };
  /** Ô tên tệp của hộp Mở, Lưu do Windows vẽ. */
  const fileField = (n) => n.f && shows(n) && (/^(1148|1001)$/.test(n.id || "") || /^(file name|ten tep|ten tap tin)/.test(fold(n.l || n.n)));
  const dialogOf = (v) => {
    const tops = v.tops.filter((t) => !t.main && t.enabled !== false), top = v.modal ? tops.find((t) => t.title) || tops[0] : tops.find((t) => t.cls === "#32770"); if (!top) return null;
    const of = v.nodes.filter((n) => n.w === top.w && shows(n)); if (of.some(fileField)) return { title: top.title, text: "file dialog, answer with w.choose('D:/path/name.ext')", buttons: of.filter((n) => /button$/.test(n.t) && /^[12]$/.test(n.id || "")).map((n) => clean(n.n)) };
    const text = of.filter((n) => n.t === "text" || n.t === "edit" && !/v/.test(n.can || "")).map((n) => clean(n.n || n.v)).filter((s) => s && s !== top.title);
    return { title: top.title, text: short(text.join(" "), 600), buttons: of.filter((n) => /button$/.test(n.t) && words(n.n)).map((n) => clean(n.n)).slice(0, 12) };
  };

  // ---- Chữ chỉ có trong hình: ứng dụng tự vẽ thì cây giao diện không kể gì ----
  const few = (v) => !v.modal && v.nodes.filter(shows).length < 6;
  const drawn = (v) => (v.blank || []).length > 0;
  /** Chỗ này cây giao diện đã kể bằng chữ rồi. */
  const told = (v, x, y) => v.nodes.some((n) => shows(n) && (isBox(n) && treeOf(v).under(n).length || (n.f || n.b || /^(text|tab|menuitem|header|headeritem)$/.test(n.t)) && words(n.n || n.l || n.v || n.help)) && x >= n.r[0] && x < n.r[0] + n.r[2] && y >= n.r[1] && y < n.r[1] + n.r[3]);
  const { apart, differ, find, inRows, middle, phrase, rowText: rowSeen, seek, together } = (${drawnText.toString()})();

  const sections = (v, rows, told) => {
    const out = [], on = v.nodes.filter(shows), list = (name, items, max = 40) => { if (items.length) out.push(name + ": " + items.slice(0, max).join(" | ") + (items.length > max ? " | …+" + (items.length - max) : "")); };
    list("Tabs", on.filter((n) => n.t === "tab" && n.n).map((n) => short(n.n, 40) + (n.sel ? "*" : "")));
    list("Menu", on.filter((n) => n.t === "menuitem" && n.n).map((n) => short(pathOf(v, n), 60) + (n.dis ? " (locked)" : "") + (n.open ? " (open)" : "")));
    const inside = new Set();
    /** AI đọc bảng ở đây rồi đếm: còn dòng khuất thì phải nói, kẻo nó tưởng bấy nhiêu là hết. */
    const rest = (box, known, seen, max) => {
      const all = Math.max(known, box.count || 0), left = all - Math.min(seen, max), how = "w.table(" + (all > 200 ? "{rows:" + all + "}" : "") + ") returns all";
      return box.more ? ["  …more rows, w.table({rows:200}) reads on"] : left > 0 ? ["  …+" + left + " rows, " + how] : [];
    };
    for (const box of outer(v)) {
      const table = tableOf(v, box); for (const n of treeOf(v).under(box)) inside.add(n.i); if (told && box.t === "grid") continue;
      const name = box.l || (box.n && !/^(DataGridView)$/.test(box.n) ? box.n : "");
      if (table) { const list = seenRows(table); out.push("Table" + (name ? " " + short(name, 40) : "") + ": " + table.columns.join(" | "), ...list.slice(0, rows).map((r) => "  " + rowText(table, r) + (r.sel ? " (selected)" : "")), ...rest(box, table.rows.length, list.length, rows)); continue; }
      const every = itemsOf(v, box), items = every.filter((n) => shows(n) || box.t === "tree" && !n.off);
      if (box.t === "tree") list("Tree" + (name ? " " + short(name, 40) : ""), items.map((n) => short(pathOf(v, n), 80) + (n.open === false ? " >" : "") + (n.sel ? "*" : "")), rows * 2);
      else { list("List" + (name ? " " + short(name, 40) : ""), items.map((n) => [short(clean(n.n) || clean(n.v) || inner(v, n), 80), n.sel ? "*" : ""]).filter((x) => x[0]).map((x) => x.join("")), rows * 2); if (items.length) out.push(...rest(box, every.length, items.length, Infinity)); }
    }
    // Ứng dụng web hay làm danh sách bằng các khối bấm được không tên: kể như một danh sách.
    const loose = controlsOf(v).filter((c) => c.role === "option" && c.node.t !== "item" && shows(c.node) && !inside.has(c.node.i));
    const names = [...new Set(loose.map((c) => c.name))], few = names.join("").length < 1500; list("Items", names.map((s) => short(s, few ? 400 : 80)), rows * 2);
    const taken = new Set(loose.flatMap((c) => treeOf(v).under(c.node).map((n) => n.i)));
    const text = [...new Set(controlsOf(v).filter((c) => c.tag === "span" && shows(c.node) && !inside.has(c.node.i) && !taken.has(c.node.i) && c.name !== v.title && !treeOf(v).ups(c.node).some((p) => p.b)).map((c) => c.name))];
    if (text.length) { let s = text.join(" | "); out.push("Text: " + (s.length > 1500 ? s.slice(0, 700) + " …… " + s.slice(-800) + " (w.read() returns all)" : s)); }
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
    let cur = null, at = 0, dirty = true, next = {}, filling = false, over = {}, how = {}, picture = null, was = null, floor = null, views = [], news = [], gone = false, last = null, found = [], hints = [];
    // Tên của ô có khi chỉ là lời nhắc vẽ sẵn bên trong, gõ chữ vào là mất, xóa hết chữ thì lại hiện: trong lúc điền thì vẫn gọi nó bằng tên lúc đầu. Chỗ soạn tin cao lên theo số dòng nên không so chiều dọc.
    const recall = (v) => { for (const h of hints) { const n = v.nodes.find((x) => x.f && x.t === h.t && (x.id || "") === h.id && x.r[0] === h.r[0] && (h.rich || x.r[1] === h.r[1])); if (n && bare(n.l || n.n) !== bare(h.name)) n.l = h.name; } };
    const take = (v) => { recall(v); if (word) v.blank = []; cur = v; at = Date.now(); dirty = false; win.title = v.title; views = [v, ...views].slice(0, 6); return v; };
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
    /** Cửa sổ vừa đọc chưa quá một giây và chưa có lệnh nào làm nó đổi thì khỏi đọc lại. */
    const fresh = async () => cur && !dirty && Date.now() - at < 1000 ? cur : take(await look());
    /** Phần dùng chung chờ theo đồng hồ; ở đây bộ điều khiển chờ tới khi ứng dụng vẽ xong hoặc có gì đổi, thường chỉ vài chục ms. */
    const pause = async (ms) => { dirty = true; next = ms === 800 ? { calm: 800 } : { rest: Math.min(ms, 1500) }; };
    const act = async (args) => {
      dirty = true;
      const run = () => callTool("desktop_act", { w: win.w, ...args }), r = await (args.i === undefined && args.x === undefined && args.op !== "close" ? here(run) : run());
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
    const send = (name, a) => stale(async () => {
      if (name === "coc_coc_click") {
        const n = cur && node(a.selector_id).id === cur.id ? treeOf(cur).by.get(node(a.selector_id).i) : null;
        if (filling && n && "on" in n) return act({ op: "set", ...node(a.selector_id), value: String(!n.on) });
        return press({ op: "click", ...node(a.selector_id), ...how });
      }
      if (name === "coc_coc_fill" || name === "coc_coc_edit_text") {
        const n = cur && node(a.selector_id).id === cur.id ? treeOf(cur).by.get(node(a.selector_id).i) : null; if (filling && n && (n.l || n.n || n.rich)) hints.push({ t: n.t, id: n.id || "", r: n.r, rich: n.rich, name: n.l || n.n || "Nội dung" });
        const r = await act({ op: "set", ...node(a.selector_id), value: a.text, ...over }); last = a.selector_id; dirty = false;
        const now = r.same ? a.text : String(r.now ?? ""), flat = (s) => s.split(/\r?\n/).map((l) => clean(l)).filter(Boolean).join("\n");
        return name === "coc_coc_fill" ? { ok: true, value: now } : { verified: flat(now) === flat(a.text), error: "ô đang có: " + short(now, 200) };
      }
      if (name === "coc_coc_action" && a.action === "select") { const r = await act({ op: "set", ...node(a.selector_id), value: a.value }); dirty = false; return { verified: true, chosen: String(r.now ?? a.value), displayed: String(r.now ?? a.value) }; }
      if (name === "coc_coc_action" && a.action === "press") {
        // Rời ô vừa gõ để ứng dụng nhận giá trị. Ô nhiều dòng thì phím TAB có thể thành một dấu cách dài trong bài: bỏ qua.
        const n = cur && last && node(last).id === cur.id ? treeOf(cur).by.get(node(last).i) : null;
        return n && (n.r[3] > 60 || n.t === "document") ? {} : act({ op: "keys", value: a.key });
      }
      throw new Error("Lệnh này không dùng được với ứng dụng Windows.");
    });
    /** Phần dùng chung chờ tới 4 giây nếu không thấy ô hay nút nào; ở cửa sổ thì có chờ cũng không có thêm. */
    const some = (all) => all.some((c) => c.node.f || c.tag === "button") ? all : [...all, { selectorId: "", node: {}, tag: "button", name: "" }];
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
      const all = controlsOf(v), want = bare(query), scrolls = v.cut || v.nodes.some((n) => /c/.test(n.can || "") && isBox(n));
      if (want) {
        const near = all.filter((c) => bare(c.name).includes(want) || bare(c.text).includes(want)); if (near.some((c) => bare(c.name) === want || bare(c.text) === want)) return { controls: some(near), total: v.total, page };
        const far = await look({ find: clean(query) }); far.found = true; found = controlsOf(far); return { controls: some([...near, ...found]), total: v.total, page };
      }
      return { controls: some(all), truncated: scrolls, total: v.total, page };
    };

    const w = { app: win.app, get id() { return win.w; }, get title() { return win.title; }, existing: !!win.existing, inspect };
    makeForms(send, pause)(w);
    const base = { form: w.form, fill: w.fill, click: w.click };

    const tally = (lines) => { const m = new Map(); for (const l of lines) m.set(l, (m.get(l) || 0) + 1); return m; };
    /** Những dòng của a không có trong b, dòng lặp lại thì tính theo số lần. */
    const extra = (a, b) => { const m = tally(b); return a.filter((l) => { const n = m.get(l) || 0; if (n) m.set(l, n - 1); return !n; }); };
    /** Lệnh vừa rồi làm đổi gì: dòng mới hiện ra, dòng vừa mất, hộp thoại vừa mở, cửa sổ khác vừa mở. */
    const outcome = async (more, again = false) => {
      const out = { ...more }, begin = was, past = floor || []; was = floor = null;
      if (news.length) { out.opened = news.map((x) => x.title); news = []; }
      if (gone) { if (!await moved()) return { ...out, closed: true }; const v = take(await look()); return { ...out, window: win.title, ...(dialogOf(v) ? { dialog: dialogOf(v) } : { changes: linesOf(v).slice(0, 8).map((l) => short(l, 200)) }) }; }
      if (dirty) take(await look());
      const now = linesOf(cur), d = dialogOf(cur), asked = begin && dialogOf(begin); if (d && (!asked || asked.title !== d.title || asked.text !== d.text)) { out.dialog = d; if (cur.nodes.some(fileField)) return out; }
      // Hộp thoại vừa đóng, hay quay lại một thẻ đã xem: so với lần trước thấy đúng màn hình ấy, kẻo cả cửa sổ bị kể là mới.
      let old = begin ? linesOf(begin) : [], least = extra(now, old).length;
      for (const v of past) { const n = extra(now, linesOf(v)).length; if (n + Math.max(3, now.length * 0.3) <= least) { least = n; old = linesOf(v); } }
      const fresh = [...new Set(extra(now, old))].filter((l) => !out.dialog || l !== d.title && !d.text.includes(l) && !d.buttons.includes(l)), lost = out.dialog ? [] : [...new Set(extra(old, now))].filter((l) => !fresh.length || words(l));
      // Chỗ tự vẽ thì cú bấm chỉ đổi hình: so chữ trong hình trước và sau. Chữ như cũ mà hình khác, như một dòng vừa được tô, thì cũng nói.
      if (!out.dialog && !fresh.length && !lost.length && begin && begin.sights && drawn(cur)) {
        const d = differ(begin.sights, await sights(cur)); fresh.push(...d.fresh); lost.push(...d.lost); if (!fresh.length && !lost.length && begin.sum !== cur.sum) fresh.push("(the picture changed, its text did not)");
      }
      // Ứng dụng đang bận thì cửa sổ đổi chậm hơn lệnh trả về: chưa thấy gì đổi thì nhìn thêm một lần nữa rồi mới nói là không đổi.
      const reading = /\bProtected View\b/.test(win.title);
      if (!again && !out.dialog && !out.opened && !fresh.length && (!lost.length || reading)) {
        // Bấm Enable Editing thì Office mất vài giây mới thay cửa sổ chỉ xem bằng cửa sổ sửa được, và cửa sổ đang đóng thì các nút mất dần.
        const id = win.w; let more, left = reading ? 10 : 1;
        do more = await look({ rest: out.selected || "on" in out ? 150 : 400 }).catch((e) => { if (/^GONE:/.test(msg(e))) return null; throw e; }); while (more && win.w === id && --left);
        if (!more) return { ...out, closed: true }; if (win.w !== id) out.window = more.title; take(more); was = begin; floor = past; return outcome(out, true);
      }
      if (lost.length && lost.length <= 4) out.removed = lost.map((l) => short(l, 200));
      if (fresh.length || !out.dialog && !out.removed) out.changes = fresh.slice(0, 8).map((l) => short(l, 200)).concat(fresh.length > 8 ? ["…+" + (fresh.length - 8)] : []);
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
      found = []; const text = await base.form(query && String(query)), v = cur, d = dialogOf(v);
      if (d && v.nodes.some(fileField)) return ['Dialog "' + d.title + '" of ' + short(v.title) + " | " + v.app, "File name = " + JSON.stringify(v.nodes.find(fileField).v || ""), "Buttons: " + d.buttons.join(" | "), "Files here: " + v.nodes.filter((n) => n.t === "item" && shows(n)).slice(0, 30).map((n) => clean(n.n)).join(" | "), "Answer with w.choose('D:/path/name.ext')"].join("\n");
      const lines = text.split("\n").filter((l) => !/^(Links: |Not all: )/.test(l));
      lines[0] = (d ? 'Dialog "' + d.title + '" of ' : "") + short(v.title) + " | " + v.app;
      if (!query) {
        const text = word && !d && (await texts(v, 3000)).join("\n");
        if (text) return [...lines, ...sections(v, rows), "Document" + (text.length >= 3000 ? ", its first 3000 characters, w.read() returns all" : "") + ". Change it with w.edit([{old,new}]):", text.slice(0, 3000)].join("\n");
        const page = excel && !d && await sheetOf({ max: 200 });
        if (page) return [...lines, ...sections(v, rows, true), ...sheetLines(page, rows)].join("\n");
        const seen = inRows(await sights(v)).map((r) => "  " + rowSeen(r)).join("\n");
        return [...lines, ...sections(v, rows), ...(seen ? ["Drawn by the app, read from its picture (accents and letters may be wrong, w.click('right text') finds them):\n" + (seen.length > 1500 ? seen.slice(0, 1500) + "…" : seen)]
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
        const keys = Object.keys(values || {}), any = keys.find((k) => /^(noi dung|tin nhan|message|text)$/.test(fold(k))), all = any === undefined ? [] : controlsOf(await fresh()).filter((c) => c.node.f), rich = all.filter((c) => c.contentEditable);
        if (rich.length === 1 && !all.some((c) => bare(c.name) === bare(any))) values = Object.fromEntries(keys.map((k) => [k === any ? rich[0].name : k, values[k]]));
        return await base.fill(values, options);
      } catch (e) {
        const label = (/không thấy "([^"]+)"/.exec(msg(e)) || [])[1]; if (!label || !cur || !seek(await sights(cur), label).length) throw e;
        throw new Error(msg(e) + " Chữ ấy nằm trong hình ứng dụng tự vẽ: w.click('" + label + "') rồi w.type('...').");
      } finally { filling = false; over = {}; hints = []; }
    };

    /** 'Tệp > Lưu', 'Ván > HDF': mở từng nấc rồi bấm nấc cuối. */
    const walk = async (parts, options) => {
      const label = parts.join(" > ");
      if (!options.double && !options.right) { await fresh(); if ((await press({ op: "menu", value: label })).done) return outcome({ clicked: label }); was = null; dirty = false; }
      const begin = await fresh(); let up = null;
      for (let k = 0; k < parts.length - 1; k++) {
        const find = () => { const all = cur.nodes.filter((n) => /^(menuitem|treeitem|tab|button|splitbutton)$/.test(n.t) && bare(n.n) === bare(parts[k]) && (!up || treeOf(cur).ups(n).some((p) => bare(p.n) === bare(up)) || n.t === "menuitem")); return all.find(shows) || all[0]; };
        let n = find(); for (let i = 0; !n && i < 4; i++) { await pause(400); await fresh(); n = find(); }
        if (!n) throw new Error('không thấy "' + parts[k] + '" của "' + label + '". Đang có: ' + (cur.nodes.filter((x) => /^(menuitem|treeitem)$/.test(x.t) && shows(x)).map((x) => short(pathOf(cur, x), 50)).slice(0, 40).join(" | ") || "(không có menu hay cây nào)") + ".");
        if (!n.open) await onto(find, (at) => act({ op: "click", ...at, ...(/e/.test(n.can || "") ? { how: "open" } : {}), after: true }));
        up = parts[k];
      }
      was = begin; floor = []; how = { inside: true }; const r = await base.click(parts.at(-1), { ...(options.waitText ? { waitText: options.waitText, ms: options.ms } : {}) }).finally(() => { how = {}; });
      return outcome({ clicked: label, ...(r.saw ? { saw: r.saw } : {}), ...(gone ? {} : state(parts.at(-1))) });
    };
    /** Điểm trên ảnh vừa chụp thành điểm trên màn hình. */
    const onPicture = ({ x, y }) => {
      if (!picture) throw new Error("chụp bằng w.shot() trước, rồi dùng tọa độ trên ảnh đó.");
      return { x: Math.round(picture.left + x / picture.scale), y: Math.round(picture.top + y / picture.scale) };
    };
    /** Bấm vào một điểm trên ảnh vừa chụp. Chỗ đó không có tên thì AI phải ghi nó là gì, để cổng chặn thanh toán đọc được. */
    const point = async (dot, { label, double, right } = {}) => {
      const { x: px, y: py } = onPicture(dot), v = await fresh(); await sights(v);
      const under = controlsOf(v).filter((c) => shows(c.node) && c.role !== "dialog" && px >= c.bounds.x && px < c.bounds.x + c.bounds.width && py >= c.bounds.y && py < c.bounds.y + c.bounds.height).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)[0];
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
    const state = (label) => { const n = (controlsOf(cur).find((c) => bare(c.name) === bare(label)) || {}).node; return n ? { ...(n.sel ? { selected: true } : {}), ...("on" in n ? { on: !!n.on } : {}), ...("open" in n ? { open: !!n.open } : {}) } : {}; };
    const click = async (label, options = {}) => {
      if (label && typeof label === "object") return point(label, options);
      const text = String(label), parts = text.split(/\s*>\s*/).map(clean).filter(Boolean), v = await fresh();
      const direct = controlsOf(v).filter((c) => bare(c.name) === bare(text) || bare(c.text) === bare(text));
      if (excel && SPOT.test(text) && !direct.length && !v.modal) { const r = await act({ op: "select", value: text }); return { selected: r.selected }; }
      if (parts.length > 1 && !direct.length) return walk(parts, options);
      // Mục menu còn nằm trong menu chưa mở: đi từ menu ngoài cùng.
      if (direct.length && direct.every((c) => c.node.t === "menuitem" && !shows(c.node))) return walk(pathOf(v, direct[0].node).split(" > "), options);
      how = { ...(options.double ? { how: "double" } : options.right ? { how: "right" } : {}), ...(options.asked ? { own: true } : {}) };
      // Hộp thoại đang mở thì nút không có trong đó cũng sẽ không hiện thêm: khỏi chờ lâu. Cửa sổ có chỗ tự vẽ thì tìm chữ ấy trong hình trước khi chờ tiếp.
      const eyes = !v.modal && !direct.length && drawn(v), run = async (within) => { const r = await base.click(text, { ...(within ? { within } : {}), ...(options.waitText ? { waitText: options.waitText } : {}), ...(options.ms ? { ms: options.ms } : {}) }); return outcome({ clicked: r.clicked, ...(r.saw ? { saw: r.saw } : {}), ...(gone ? {} : state(r.clicked)) }); };
      try {
        if (eyes && few(v)) { const done = await spot(text, options); if (done) return done; }
        try { return await run(v.modal ? 1000 : eyes ? 500 : 0); }
        catch (e) { if (!eyes || !/^không thấy "/.test(msg(e))) throw e; }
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
      const yes = controlsOf(cur).filter((c) => c.tag === "button" && shows(c.node) && !c.disabled && (d ? d.buttons : asks).includes(c.name) && YES.test(fold(c.name)));
      if (!d && !yes.length) return out;
      if (!fits || yes.length !== 1) return { ...out, confirmed: false };
      await press({ op: "click", ...node(yes[0].selectorId) });
      return outcome({ ...(out.clicked ? { clicked: out.clicked } : { keys: out.keys }), confirmed: short(asks.filter((s) => s !== yes[0].name).join(": "), 200) });
    };
    const keys = async (value, { waitText: want, ms } = {}) => { await fresh(); const { saved } = await press({ op: "keys", value: String(value) }); if (want) await waitText(want, ms); return outcome({ keys: String(value), ...(saved === undefined ? {} : { saved }) }); };
    const type = async (text) => { await fresh(); await press({ op: "type", value: String(text) }); return outcome({ typed: String(text).length }); };

    /** Chữ của những ô, văn bản dài hơn phần đã đọc cùng cửa sổ. */
    const texts = async (v, max) => {
      const list = []; for (const n of v.nodes) if (shows(n) && !n.pwd && (n.vl || n.t === "document" && /x/.test(n.can || "") && (n.f || !n.web))) { const r = await callTool("desktop_look", { op: "text", w: win.w, id: v.id, i: n.i, max: Math.max(1000, max) }); list.push(String(r.text ?? "").replace(/\r\n?|[\v\f\u0007]/g, "\n")); }
      return list;
    };
    const read = async (max = 20000) => {
      const v = await fresh(), page = excel && !v.modal && await sheetOf({ max: 5000 }); if (page) return sheetLines(page, Infinity).join("\n").slice(0, max);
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
        eyes = drawn(v); const drew = asks && eyes && await search(v, (list) => [text].flat().some((x) => saw(list, x)));
        if (away ? v.hit && !drew : v.hit || drew) return v; if (drew) await pause(400);
        if (Date.now() >= end) throw new Error("Chờ " + ms + " ms " + (away ? "vẫn còn: " : "không thấy: ") + [text].flat().join(" | ") + ". Cửa sổ đang có: " + short(linesOf(v, true).join(" | "), 300));
      }
    };
    const waitText = async (text, ms = 15000) => linesOf(await until(text, ms, false), true).join("\n");
    const waitGone = async (text, ms = 15000) => { await until(text, ms, true); return true; };

    const firstOnly = (rows) => "only the first " + rows + " rows, w.table({rows:" + rows * 5 + "}) reads on";
    /**
     * Mọi dòng của một danh sách. Ứng dụng hay chỉ dựng những dòng gần chỗ đang xem, nên đi từ đầu, mỗi lần chưa tới một trang để hai lần đọc có
     * dòng chung, nối ở đúng chỗ chung ấy, xong thì trả danh sách về chỗ cũ. Dừng khi chưa hết, hay nối không chắc, thì nói ra trong missing:
     * thiếu dòng mà không báo thì AI đếm sai, cộng sai mà không ai biết.
     */
    const whole = async (v, box, read, most) => {
      const all = read(v, box), low = (n) => n.r[1] + n.r[3], rolls = (n) => /c/.test(n.can || "") && shows(n), end = Date.now() + 60000;
      const twins = () => cur.nodes.filter((b) => isBox(b) && b.t === box.t && (b.id || "") === (box.id || "") && b.r[0] === box.r[0] && !inBox(cur, b)), nth = twins().indexOf(box), again = () => twins()[nth];
      // Trang web hay để cả danh sách nằm dài trong một khung cuộn khác. WinForms, Win32 thì kể đủ mọi dòng, khỏi cuộn.
      const own = (b) => [b, ...treeOf(cur).under(b)].find(rolls), frame = (b) => treeOf(cur).ups(b).find((n) => rolls(n) && (b.r[1] < n.r[1] - 2 || low(b) > low(n) + 2)), roller = () => { const b = again(); return b && (own(b) || frame(b)); };
      const [head, tail] = all.length ? [all[0].n, all[all.length - 1].n] : [], gap = all.reduce((low, x) => Math.min(low, x.n.r[3] / 2), 8), top = Math.max(box.r[1], ...treeOf(v).under(box).filter((n) => /^header/.test(n.t) && shows(n)).map(low));
      // Dòng đầu chạm đỉnh, dòng cuối chạm đáy của cả danh sách nằm dài ấy: trang đã có đủ dòng.
      const full = () => head.r[1] - top < gap && low(box) - low(tail) < gap;
      if (box.all || !head || !own(box) && (!frame(box) || full())) return { rows: all, missing: [], still: true };
      const move = (to, more) => onto(roller, (at) => act({ op: "scroll", ...at, to, ...more(again()) })), same = (a, b) => a.length > 0 && a.every((x, k) => x.key === (b[k] || {}).key);
      /** Cuộn tới chỗ ấy (phần trăm quãng cuộn, số âm là đứng yên), rồi đọc những dòng đang hiện. */
      const go = async (to) => { const r = await move(to, (b) => ({ box: b.i })) || {}, part = r.part && asRead(r.part); return { at: r.percent, page: r.page, rows: part ? read(part, part.nodes[0]).filter((x) => shows(x.n)) : [] }; };
      /** Có ứng dụng báo đã cuộn xong mà dòng thì vài chục ms sau mới đổi: đọc lại tới khi hai lần liền như nhau. */
      const steady = async (page) => { for (let k = 0; k < 5; k++) { const now = await go(-1), still = now.at === page.at && now.rows.length === page.rows.length && same(now.rows, page.rows); page = now; if (still) break; } return page; };
      const here = await move(-1, () => ({})), missing = []; if (!here || here.percent === undefined || !(here.page < 99.9)) return { rows: all, missing, still: true };
      const back = async () => { if (!gone) await move(Math.min(100, here.percent + 1e-6), () => ({ after: true })); }, seen = all.filter((x) => shows(x.n));
      let last = { at: here.percent, page: here.page, rows: seen }; for (let k = 0; k < 4 && !(last.at <= 0.1 && last.rows.length); k++) last = await steady(await go(0));
      if (!last.rows.length) return { rows: all, missing: ["the list could not be scrolled"] };
      /** Quãng vừa cuộn, tính ra số dòng. */
      const moved = (page) => (page.at - last.at) / 100 * (100 / last.page - 1) * last.rows.length;
      // Cây có gần đủ số dòng mà thanh cuộn cho biết, và bắt đầu đúng từ dòng đầu: nhảy tới cuối, thấy đúng những dòng cuối của nó, cách đầu đúng bằng quãng vừa cuộn, thì nó đã có sẵn cả.
      if (all.length > 0.7 * 100 / here.page * seen.length && same(last.rows, all)) {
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
        if (Date.now() > end) { missing.push("stopped at row " + rows.length + " after 60 s"); break; }
        let page = await go(Math.min(100, last.at + 100 * Math.max(0.5, 1 - 2.5 / last.rows.length) * wide * less / (100 / last.page - 1))), { j, sure, near } = fit(page);
        // Vẫn y nguyên những dòng của lần trước: ứng dụng chưa kịp vẽ, hoặc danh sách lặp đi lặp lại mấy dòng giống nhau.
        const twin = () => moved(page) > 1 && page.rows.length === last.rows.length && same(page.rows, last.rows);
        if (page.at >= 99.9 || !near || j + page.rows.length <= rows.length || twin()) { page = await steady(page); ({ j, sure } = fit(page)); if (twin()) sure = false; }
        if (page.at === undefined) { missing.push("the list was lost after row " + rows.length); break; }
        const stuck = page.at <= last.at; if ((stuck || j < 0) && tries < 3) { tries++; if (stuck) wide *= 1.5; else less /= 2; continue; }
        if (!sure && !stuck) missing.push("rows may be missing or repeated after row " + (j < 0 ? rows.length : j));
        first = j < 0 ? rows.length : j; rows.push(...page.rows.slice(j < 0 ? 0 : Math.max(0, rows.length - j)));
        // Trang web làm tròn quãng cuộn nên chỗ cuối cùng có khi chỉ là 99%.
        if (stuck) { if (page.at < 98) missing.push("the list stopped scrolling after row " + rows.length); break; }
        last = page; less = 1; tries = 0;
      }
      await back(); return { rows, missing: missing.slice(0, 3) };
    };
    /** Bảng đọc hết cả những dòng đang khuất. */
    const table = async (name, more = {}) => {
      if (name && typeof name === "object") [name, more] = [undefined, name]; const rows = Math.max(1, Math.floor(Number((more || {}).rows)) || 200);
      const page = excel && await sheetOf({ max: Math.min(20000, rows), ...(name ? { find: String(name) } : {}) });
      if (page) return { sheet: page.sheet, columns: ["#", ...page.cells[0].map((_, c) => colName(page.at[1] + c))], rows: sheetRows(page), total: page.rows, ...(Object.keys(page.formulas).length ? { formulas: page.formulas } : {}) };
      const v = take(await look({ full: true, max: rows })), all = outer(v), want = bare(name);
      // Bảng không tên thì gọi bằng loại của nó, đúng như câu báo lỗi dưới đây kể ra: list, list#2.
      const nameOf = (b) => { const k = all.filter((x) => x.t === b.t && !(x.l || x.n)).indexOf(b); return b.l || b.n || b.t + (k > 0 ? "#" + (k + 1) : ""); };
      const called = all.filter((b) => [b.l, b.n].some((x) => bare(x).includes(want))), box = (want ? called.length ? called : all.filter((b) => bare(nameOf(b)) === want) : all.filter((b) => b.t !== "tree"))
        .map((b) => ({ b, t: tableOf(v, b), size: treeOf(v).under(b).length })).sort((a, b) => !!b.t - !!a.t || b.size - a.size)[0];
      if (!box) throw new Error("không thấy bảng hay danh sách nào" + (want ? ' tên "' + name + '"' : "") + ". Đang có: " + (all.map(nameOf).join(" | ") || "(không có)") + ".");
      const columns = box.t ? box.t.columns : [], got = await whole(v, box.b, (v, b) => {
        const t = tableOf(v, b); if (t) return t.rows.map((r) => ({ n: r.node, key: columns.map((c) => r.cells[c] ?? "").join("\u0001"), is: Object.fromEntries(columns.filter((c) => c in r.cells).map((c) => [c, r.cells[c]])) }));
        return itemsOf(v, b).map((n) => { const text = clean(n.n) || clean(n.v) || inner(v, n); return { n, key: text, is: text }; });
      }, rows);
      // Danh sách Win32, WinForms tự nói có bao nhiêu dòng. Không cuộn mà cửa sổ bị đọc cắt: hoặc đã đủ số dòng cần lấy, hoặc nó quá chậm.
      if (v.cut) dirty = true; // mới đọc những dòng đầu, chưa chắc là những dòng đang hiện
      const n = got.rows.length, total = Math.max(n, box.b.count || 0), cut = v.cut && got.still && !(n >= rows && box.b.count) && (n >= rows ? firstOnly(rows) : n < total || !box.b.count ? "the window is too slow to be read in full" : "");
      const missing = [cut, ...got.missing].filter(Boolean).join("; ");
      return { columns, rows: got.rows.slice(0, rows).map((r) => r.is), ...(missing ? { incomplete: missing } : {}), ...(!missing || box.b.count ? { total } : {}) };
    };
    const scroll = async (dy = 800, { at: spot } = {}) => {
      const v = await fresh(), can = (n) => /c/.test(n.can || ""), dot = spot && typeof spot === "object" ? onPicture(spot) : null, by = { op: "scroll", dy: Number(dy) || 0 };
      const find = () => { const inn = spot && controlsOf(cur).find((c) => bare(c.name).includes(bare(spot))); return inn ? [inn.node, ...treeOf(cur).ups(inn.node)].find(can) : cur.nodes.filter((x) => can(x) && shows(x)).sort((a, b) => b.r[2] * b.r[3] - a.r[2] * a.r[3])[0]; };
      was = v; const r = dot ? await press({ ...by, ...dot }) : await onto(find, (at) => press({ ...by, ...at })) || await press(by); return outcome(r.percent === undefined ? {} : { percent: Math.round(r.percent) });
    };
    const shot = async ({ grid = 0, crop, max = 1280 } = {}) => { const r = await callTool("desktop_look", { op: "shot", w: win.w, max, grid: grid === true ? 100 : Number(grid) || 0, ...(crop ? { crop } : {}) }); picture = r; const seen = inRows(await sights(await fresh())).slice(0, 60).map((row) => row.map((run) => { const { x, y } = middle(run); return phrase(run) + " @" + Math.round((x - r.left) * r.scale) + "," + Math.round((y - r.top) * r.scale); }).join(" | ")); return { width: r.width, height: r.height, ...(seen.length ? { text: seen.join("\n"), tip: "w.click('words in the picture') finds and presses them, also where this reading is off: no need to open the image" } : {}) }; };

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
    const blockedBy = (e) => {
      const d = cur && !gone && cur.modal && /không thấy|^DISABLED:/.test(msg(e)) ? dialogOf(cur) : null; if (!d) return e;
      const out = new Error(msg(e).replace(/[\s.]+$/, "") + '. Hộp thoại "' + d.title + '" đang mở, trả lời nó trước: ' + short(d.text, 200) + (d.buttons.length ? " [" + d.buttons.join(" | ") + "]" : "")); if (e && e.touched) out.touched = true; return out;
    };
    // Quên await một lệnh rồi gọi lệnh sau là hai lệnh chen nhau trên cùng cửa sổ: lệnh sau phải từ chối.
    let busy = "";
    const only = (name, run) => async (...args) => {
      if (busy) throw new Error("w." + name + " được gọi khi w." + busy + " chưa xong. Viết await trước từng lệnh của w.");
      busy = name; try { return await run(...args); } catch (e) { throw say(blockedBy(e)); } finally { busy = ""; }
    };
    const all = { form, read, fill, edit, click: agreeing(click), keys: agreeing(keys), type, waitText, waitGone, table, scroll, shot, choose, close };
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
  /** Cửa sổ đang mở, theo vài chữ trong tiêu đề hoặc tên ứng dụng, hoặc theo mã trong apps(). */
  const useApp = async (query, options = {}) => {
    const all = await windows(), want = fold(query).split(" ").filter(Boolean), text = (x) => fold(x.title + " " + x.app);
    const hit = all.some((x) => String(x.w) === String(query)) ? all.filter((x) => String(x.w) === String(query)) : all.filter((x) => want.length && want.every((p) => text(x).includes(p))), exact = hit.filter((x) => fold(x.title) === fold(query) || fold(x.app) === fold(query)), list = exact.length ? exact : hit;
    // Hộp thoại đi cùng cửa sổ chính của nó.
    let main = list.filter((x) => !x.owner || !list.some((y) => y.w === x.owner)); const twin = twins(all), show = (l) => l.slice(0, 20).map((x) => '"' + short(x.title, 60) + '" (' + x.app + (twin(x) ? ", id " + x.w : "") + ")").join(", ");
    // Nhiều cửa sổ khớp mà có cái việc này tự mở: là cái mở sau cùng.
    const own = main.length > 1 ? main.filter((x) => x.mine).sort((a, b) => b.mine - a.mine) : [];
    if (own.length) { console.log("useApp: " + main.length + ' cửa sổ khớp "' + query + '", lấy cửa sổ việc này mở sau cùng: ' + show([own[0]]) + ". Cái khác: " + show(main.filter((x) => x !== own[0]))); main = [own[0]]; }
    if (main.length !== 1) throw new Error(main.length ? "có " + main.length + ' cửa sổ khớp "' + query + '": ' + show(main) + ". Ghi rõ hơn" + (main.some(twin) ? ", hoặc useApp(id)" : "") + "." : 'không có cửa sổ nào khớp "' + query + '". Đang mở: ' + (show(all) || "(không có)") + ". Mở bằng openApp().");
    if (main[0].blocked) throw new Error("APP_BLOCKED: " + main[0].app + " " + main[0].blocked + ".");
    return ready(make({ ...main[0], existing: true }), options);
  };
  return { openApp, useApp, apps };
})`;
