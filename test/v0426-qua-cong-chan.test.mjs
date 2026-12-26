// 0.42.6: Antigravity làm việc thật trên một phần mềm quản lý thử (26/12/2026) thì vấp bốn chỗ mà bài thử trước đó không thấy: ô kiểu số làm lớp cổng chặn hỏng,
// mở phần mềm viết bằng Python thì chỉ được bảo "dùng terminal_execute", cửa sổ vừa mở bằng lệnh thì useApp chưa thấy, và cuộn trang bị kể nhầm là có chữ vừa mất.
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { APP_BOOTSTRAP } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { hintFor } from "../dist/code-run-hints.js";
import { DesktopAppService } from "../dist/desktop-apps.js";
import { OPEN, throughGates } from "./helpers/desktop-gates.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x));
const start = (callTool, sleep) => { const context = vm.createContext({ console: { log() {} } }); return vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context), sleep); };

test("number boxes and sliders are filled: Windows gives their value as a number, not as text", async () => {
  const state = { people: "", volume: 5, looks: 0 };
  const look = () => ({ id: ++state.looks, w: 1, title: "Tờ khai", app: "ToKhai", tops: [{ w: 1, title: "Tờ khai", cls: "WindowsForms10", enabled: true, main: true }], total: 3, cut: false, modal: false, ms: 1, nodes: [
    { i: 0, t: "window", w: 1, r: [0, 0, 800, 600], n: "Tờ khai" },
    { i: 1, p: 0, t: "spinner", w: 1, r: [200, 100, 120, 30], l: "Số nhân khẩu", v: state.people === "" ? 0 : state.people, can: "vr", f: true },
    { i: 2, p: 0, t: "slider", w: 1, r: [200, 160, 300, 30], l: "Âm lượng", v: state.volume, can: "r", f: true }] });
  const { useApp } = start(async (tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 1, app: "ToKhai", title: "Tờ khai", pid: 5 }] }; if (args.op === "words") return { words: [] }; if (tool === "desktop_look") return look();
    if (args.op === "set") { if (args.i === 1) state.people = args.value; else state.volume = Number(args.value); return { how: "value", now: args.i === 1 ? state.people : state.volume, ...(args.after ? { look: look() } : {}) }; }
    return { done: false, ...(args.after ? { look: look() } : {}) };
  });
  const w = await useApp("Tờ khai"); assert.match(await w.form(), /Âm lượng \[[^\]]*\] = "?5"?/);
  await w.fill({ "Số nhân khẩu": 4, "Âm lượng": 30 }); assert.deepEqual([state.people, state.volume], ["4", 30]);
});

test("words the page draws in an empty composer are not a draft; a draft that only looks empty is still protected", async () => {
  // Thẻ nhắc tên đứng một mình trông y như lời nhắc vẽ bằng CSS, và ô nằm dưới khung nhìn có khi chưa đọc được chữ: chỉ bộ điều khiển mới biết chắc.
  const inside = { 1: "", 2: "@Người Nhận", 3: "hẹn thứ bảy" }, state = { text: {}, asked: [], looks: 0 };
  const box = (i, l, more) => ({ i, p: 0, t: "group", w: 1, r: [20, 60 * i, 500, 40], ...(l ? { l } : {}), web: true, rich: true, f: true, can: "x", ...(state.text[i] ? { v: state.text[i] } : more) });
  const look = () => ({ id: ++state.looks, w: 1, title: "Sổ kho", app: "SoKho", tops: [{ w: 1, title: "Sổ kho", cls: "WindowsForms10", enabled: true, main: true }], total: 5, cut: false, modal: false, ms: 1, nodes: [
    { i: 0, t: "window", w: 1, r: [0, 0, 800, 600], n: "Sổ kho" }, box(1, "", { ph: "Ghi chú cho kho…" }), box(2, "Người nhận", { ph: "@Người Nhận" }), box(3, "Dặn thêm", { off: true, far: true }), box(4, "Nội dung", {})] });
  const { useApp } = start(async (tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 1, app: "SoKho", title: "Sổ kho", pid: 5 }] }; if (args.op === "words") return { words: [] }; if (tool === "desktop_look") return look();
    if (args.op === "held") { state.asked.push(args.i); return { held: inside[args.i] }; }
    if (args.op === "set") state.text[args.i] = args.value;
    return { done: false, ...(args.op === "set" ? { how: "type", now: args.value } : {}), ...(args.after ? { look: look() } : {}) };
  });
  const w = await useApp("Sổ kho"), form = await w.form(); assert.match(form, /^Ghi chú cho kho… \[rich text\] = ""$/m); assert.match(form, /^Người nhận \[rich text, hint "@Người Nhận"\] = ""$/m);
  await w.fill({ "Ghi chú cho kho…": "Giao trước 30/12", "Nội dung": "đủ hàng" }); assert.deepEqual(state.asked, [1], "ô trống hẳn thì khỏi hỏi");
  await assert.rejects(w.fill({ "Người nhận": "kho 2" }), /DRAFT: .*@Người Nhận/); await assert.rejects(w.fill({ "Dặn thêm": "gọi trước" }), /DRAFT: .*hẹn thứ bảy/);
  assert.deepEqual(state.text, { 1: "Giao trước 30/12", 4: "đủ hàng" }); await w.fill({ "Người nhận": "kho 2" }, { replace: true }); assert.equal(state.text[2], "kho 2"); assert.deepEqual(state.asked, [1, 2, 3]);
});

test("a script host is still refused, with the exact command that starts it and the way to its window", async () => {
  const open = (plan) => new DesktopAppService(OPEN, { audit() {} }, { worker: { status: () => ({}), stop() {}, request: async ({ op }) => { assert.equal(op, "which", "chưa được mở gì"); return { args: "", dir: "", ...plan }; } } }).act({ op: "open", file: plan.file, args: plan.args ?? "" }).then(() => assert.fail("phải bị chặn"), (e) => e.message);
  const command = (text) => JSON.parse(/terminal_execute\(\{command:("(?:[^"\\]|\\.)*")\}\)/.exec(text)[1]);
  const python = await open({ file: "C:\\Py\\pythonw.exe", args: "\"D:\\kho của An\\app.py\" --ten 'a b'", dir: "D:\\kho của An" });
  assert.match(python, /^APP_BLOCKED: "C:\\Py\\pythonw\.exe" chạy lệnh hoặc mã.*Chưa mở\..*useApp\('chữ trên tiêu đề', \{ms:15000\}\)/);
  assert.equal(command(python), "Start-Process -FilePath 'C:\\Py\\pythonw.exe' -ArgumentList '\"D:\\kho của An\\app.py\" --ten ''a b''' -WorkingDirectory 'D:\\kho của An'");
  assert.equal(command(await open({ file: "D:\\kho\\Mo phan mem.bat" })), "Start-Process -FilePath 'D:\\kho\\Mo phan mem.bat'");
  assert.equal(command(await open({ file: "D:\\kho\\sokho.exe", cui: true })), "Start-Process -FilePath 'D:\\kho\\sokho.exe'");
  for (const plan of [{ file: "C:\\Windows\\System32\\cmd.exe", cui: true }, { file: "powershell.exe", args: "-Command ls" }, { file: "D:\\a.vbs" }, { file: "C:\\Windows\\System32\\mshta.exe" }]) assert.match(await open(plan), /dùng terminal_execute\. Chưa mở\.$/);
});

test("useApp waits for a window that is still starting, only when asked to", async () => {
  let asked = 0, slept = 0; const from = (n) => async (tool, { op }) => { assert.equal(op, "windows"); return { windows: ++asked >= n ? [{ w: 3, app: "pythonw", title: "Sổ thu", pid: 5 }] : [{ w: 9, app: "Zalo", title: "Zalo", pid: 6 }] }; };
  assert.equal((await start(from(3), async (ms) => { slept += ms; }).useApp("sổ thu", { ms: 15000 })).id, 3); assert.deepEqual([asked, slept], [3, 500]);
  asked = 0; await assert.rejects(start(from(3), () => assert.fail("không được chờ")).useApp("sổ thu"), /^Error: không có cửa sổ nào khớp "sổ thu"\. Đang mở/); assert.equal(asked, 1);
  asked = 0; await assert.rejects(start(from(1e9), (ms) => new Promise((done) => setTimeout(done, ms))).useApp("sổ thu", { ms: 600 }), /không có cửa sổ nào khớp "sổ thu" sau 1 giây chờ/); assert.ok(asked >= 3 && asked <= 4, String(asked));
});

/** Trang cao gấp đôi cửa sổ. Phần phụ nằm ở cuối trang và đang gập: xa thì cây giao diện nói là cuộn tới sẽ thấy, tới gần mới nói là đang giấu. */
const longPage = () => {
  const state = { top: 0, open: false, looks: 0, done: 0 };
  const look = () => {
    const nodes = [{ i: 0, t: "window", w: 1, r: [0, 0, 900, 640], n: "Kê khai" }, { i: 1, p: 0, t: "document", w: 1, r: [0, 40, 900, 600], web: true }];
    const put = (t, n, y, hidden) => { const at = 40 + y - state.top, seen = at + 30 > 40 && at < 640; nodes.push({ i: nodes.length, p: 1, t, w: 1, r: [20, at, 200, 30], n, web: true, ...(t === "button" ? { b: true, can: "i" } : {}), ...(seen ? hidden ? { off: true } : {} : { off: true, far: true }) }); };
    put("button", "Lên đầu", 10); put("button", "Xã Đông Hải", 1000); if (state.done) put("text", "Đã chọn " + state.done, 1040); put("button", state.open ? "Thu gọn" : "Mở phần phụ", 1080); put("text", "Người lập biểu ký tên", 1120, !state.open); put("button", "Ký thử", 1160, !state.open);
    return { id: ++state.looks, w: 1, title: "Kê khai", app: "KeKhai", tops: [{ w: 1, title: "Kê khai", cls: "WindowsForms10", enabled: true, main: true }], nodes, total: nodes.length, cut: false, modal: false, ms: 1 };
  };
  let last; const seen = () => (last = look()), callTool = async (tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 1, app: "KeKhai", title: "Kê khai", pid: 5 }] }; if (args.op === "words") return { words: [] }; if (tool === "desktop_look") return seen(); if (args.op !== "click") return { done: false, ...(args.after ? { look: seen() } : {}) };
    const name = last.nodes[args.i].n; state.top = name === "Lên đầu" ? 0 : 700; if (/^Xã/.test(name)) state.done++; if (/^(Mở phần phụ|Thu gọn)$/.test(name)) state.open = !state.open;
    return { how: "invoke", ...(args.after ? { look: seen() } : {}) };
  };
  return start(callTool).useApp("Kê khai");
};

test("scrolling past a folded part is not reported as text that went away or came back", async () => {
  const w = await longPage(), down = plain(await w.click("Xã Đông Hải")); assert.deepEqual(down, { clicked: "Xã Đông Hải", changes: ["Đã chọn 1"] });
  assert.deepEqual(plain(await w.click("Lên đầu")), { clicked: "Lên đầu", changes: [] });
});

test("a part that really opens or folds is still reported", async () => {
  const w = await longPage(); await w.click("Xã Đông Hải");
  assert.deepEqual(plain(await w.click("Mở phần phụ")).changes, ["Thu gọn", "Người lập biểu ký tên", "Ký thử"]);
  assert.deepEqual(plain(await w.click("Thu gọn")).removed, ["Thu gọn", "Người lập biểu ký tên", "Ký thử"]);
});

test("a program started with cmd /c start gets a tip once it has cost the whole time limit", () => {
  const run = (ms) => ({ ok: true, value: "", logs: [], callCount: 1, calls: [{ name: "terminal_execute", status: "ok", ok: true, ms }] }), code = "const r = await tools.terminal_execute({command:'cmd /c start \"\" \"C:/Py/pythonw.exe\" app.py'}); return r.code;";
  assert.equal(hintFor("chat-start-nhanh", { code }, run(900)), null); assert.match(hintFor("chat-start", { code }, run(120_500)), /Start-Process.*useApp\('title',\{ms:15000\}\)/); assert.equal(hintFor("chat-start", { code }, run(120_500)), null);
});
