// 0.42.8: anh Đức nhờ mở Zalo, AI báo đã mở mà anh không thấy gì: mọi lệnh chạy ngầm sau các cửa sổ của người dùng. w.show() đưa cửa sổ ra trước, và chỉ nói là đã hiện khi người dùng thật sự nhìn thấy.
import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { APP_BOOTSTRAP, APP_DOCS } from "../dist/code-run-app.js";
import { FORM_BOOTSTRAP } from "../dist/code-run-form.js";
import { hintFor } from "../dist/code-run-hints.js";
import { throughGates } from "./helpers/desktop-gates.mjs";

const plain = (x) => JSON.parse(JSON.stringify(x));
/** says: bộ điều khiển thật đo được bao nhiêu phần trăm cửa sổ lộ ra (seen), bao nhiêu nằm ngoài màn hình (off), hay cửa sổ ở màn hình ảo khác (away). */
const desk = async (says, app = "Zalo") => {
  const asked = [], callTool = async (_tool, args) => {
    if (args.op === "windows") return { windows: [{ w: 7, app, title: "Tin nhắn", pid: 5 }] };
    asked.push(args); return args.op === "show" ? says : { id: 1, w: 7, title: "Tin nhắn", app, tops: [{ w: 7, title: "Tin nhắn", cls: "Chrome_WidgetWin_1", enabled: true, main: true }], total: 1, cut: false, modal: false, ms: 1, nodes: [{ i: 0, t: "window", w: 7, r: [0, 0, 800, 600], n: "Tin nhắn" }] };
  };
  const context = vm.createContext({ console: { log() {} } }), { useApp } = vm.runInContext(APP_BOOTSTRAP, context)(throughGates(callTool), vm.runInContext(FORM_BOOTSTRAP, context), async () => {});
  return { asked, w: await useApp("Tin nhắn") };
};

test("w.show() puts the window in front with one command and never touches what is inside", async () => {
  const { w, asked } = await desk({ seen: 100 }); asked.length = 0;
  assert.deepEqual(plain(await w.show()), { shown: true });
  assert.deepEqual(asked.map(({ op, w: id }) => [op, id]), [["show", 7]]);
});

test("the AI is told when the user still cannot see the window, and why", async () => {
  const said = async (says) => plain(await (await desk(says)).w.show());
  assert.deepEqual(await said({ seen: 0, away: true }), { shown: false, seen: "0%", why: "cửa sổ nằm ở màn hình ảo khác: nhờ người dùng bấm biểu tượng của nó trên thanh tác vụ" });
  assert.deepEqual(await said({ seen: 34 }), { shown: false, seen: "34%", why: "một cửa sổ luôn nằm trên cùng đang che nó" });
  assert.deepEqual(await said({ seen: 60, off: 40 }), { shown: true, seen: "60%", why: "phần còn lại nằm ngoài màn hình" });
  assert.deepEqual(await said({ seen: 95, off: 5 }), { shown: true }, "hở một chút ở mép thì coi như thấy cả cửa sổ");
});

test("a mail window that may only be read can still be shown", async () => {
  const { w } = await desk({ seen: 100 }, "OUTLOOK");
  assert.deepEqual(plain(await w.show()), { shown: true });
});

test("help tells when to show a window", () => assert.match(APP_DOCS.show, /when they ask to see it/));

test("an AI that opens a window the user asked to see is told to show it, once in a chat", () => {
  const run = { ok: true, value: {}, logs: [], calls: [{ name: "desktop_act" }, { name: "desktop_look" }], callCount: 2 }, ask = (chat, asked, code) => hintFor(chat, { code: `const b = await tools.brain_start({yeu_cau:"${asked}"});\n${code}` }, run);
  const open = "const w = await openApp('Zalo'); await w.fill({'Tìm kiếm':'marketing'}); return await w.click('marketing');";
  for (const [i, asked] of ["Bây giờ thử mở Zalo lên và vào cái khung chat marketing", "mở file báo giá tủ bếp mới nhất ra cho anh xem", "Mở phần mềm quản lý HTX", "bật máy tính lên"].entries()) assert.match(ask("see" + i, asked, open) ?? "", /w\.show\(\) before you say it is open/, asked);
  for (const [i, asked] of ["nhập phiếu thu của anh Long vào phần mềm quản lý, số tiền 5 triệu", "sửa đơn giá trong file báo giá tủ bếp rồi lưu lại giúp anh nhé"].entries()) assert.equal(ask("work" + i, asked, open), null, asked);
  assert.equal(ask("shown", "mở Zalo lên", open + " await w.show();"), null, "đã hiện rồi thì thôi");
  assert.match(ask("once", "mở Zalo lên", open) ?? "", /w\.show/); assert.equal(ask("once", "mở Zalo lên", open), null);
  // Lời nhờ nằm ở script đầu, cửa sổ mở ở script sau.
  assert.equal(ask("later", "mở Zalo lên", "return b;"), null); assert.match(hintFor("later", { code: open }, run) ?? "", /w\.show/);
});
