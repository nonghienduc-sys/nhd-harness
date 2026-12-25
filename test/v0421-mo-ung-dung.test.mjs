// 0.42.1: cửa sổ đang dùng đã đóng (màn chờ, cửa sổ đăng nhập) thì lỗi kể luôn ứng dụng ấy nay còn cửa sổ nào.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DesktopAppService } from "../dist/desktop-apps.js";

const OPEN = { accessMode: { mode: "open", credentialGuard: true }, desktopEnabled: true, screenEnabled: true, emergencyStop: false };

/** Ứng dụng có màn đăng nhập: bấm xong thì cửa sổ 1 đóng, còn lại những cửa sổ trong after. */
function loginApp(after) {
  let closed = false;
  const request = async (payload) => {
    if (payload.op === "windows") return { windows: closed ? after : [{ w: 1, app: "SoSach", title: "Đăng nhập", pid: 42 }] };
    if (closed) throw new Error("GONE: cửa sổ này đã đóng.");
    if (payload.op === "look") return { id: 5, w: 1, app: "SoSach", title: "Đăng nhập", tops: [], nodes: [{ i: 0, t: "window", w: 1, r: [0, 0, 400, 300] }] };
    return { how: "ok" };
  };
  const service = new DesktopAppService(OPEN, { audit() {} }, { worker: { status: () => ({}), stop() {}, request } });
  return { service, close: () => { closed = true; } };
}

test("reading or acting on a closed window names the windows its app still has", async () => {
  const after = [
    { w: 2, app: "SoSach", title: "Sổ bán hàng 2026", pid: 42 },
    { w: 3, app: "SoSach", title: "Nhắc việc", pid: 42, owner: 2 },
    { w: 4, app: "Excel", title: "Bảng lương", pid: 77 },
  ];
  for (const run of [(s) => s.look({ op: "look", w: 1 }), (s) => s.look({ op: "shot", w: 1 }), (s) => s.act({ op: "keys", w: 1, value: "TAB" })]) {
    const { service, close } = loginApp(after);
    await service.look({ op: "look", w: 1 });
    close();
    await assert.rejects(run(service), (error) => {
      assert.match(error.message, /^GONE: cửa sổ này đã đóng\. SoSach đang có: "Sổ bán hàng 2026"\. Dùng tiếp bằng useApp/);
      assert.doesNotMatch(error.message, /Nhắc việc|Bảng lương/, "không kể hộp thoại hay ứng dụng khác");
      return true;
    });
  }
});

test("an app without any window left is said to have none", async () => {
  const { service, close } = loginApp([]);
  await service.look({ op: "look", w: 1 });
  close();
  await assert.rejects(service.look({ op: "look", w: 1 }), /^Error: GONE: cửa sổ này đã đóng\. SoSach không còn cửa sổ nào\.$/);
});
