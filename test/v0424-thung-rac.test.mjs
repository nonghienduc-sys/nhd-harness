// 0.42.4: đưa nhiều mục vào Thùng rác trong một lệnh, và báo đúng mục nào đã đi, mục nào còn. 0.42.5: nêu tên tệp và chương trình đang giữ nó.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { moveToRecycleBin } from "../dist/housekeeping.js";

test("xem lại trên đĩa: mục đã đi tính là được, dù lệnh bị cắt giữa chừng", async t => {
  const dir = mkdtempSync(join(tmpdir(), "code-mode-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [a, b, c, gone] = ["a", "b", "c", "mất"].map(name => join(dir, name));
  for (const path of [a, b, c]) { mkdirSync(path); writeFileSync(join(path, "x.txt"), "1"); }
  const asked = [];
  const cut = async paths => { asked.push(...paths); rmSync(a, { recursive: true }); return new Map([[b, "đang có chương trình mở"]]); };
  assert.deepEqual(await moveToRecycleBin([a, b, gone, c], cut), { ok: [a], failed: [{ path: b, error: "đang có chương trình mở" }, { path: gone, error: "không còn" }, { path: c, error: "chưa chuyển được trong 15 phút, gọi lại cho phần còn lại" }] });
  assert.deepEqual(asked, [a, b, c], "mục đã mất từ trước thì không hỏi Windows");
  assert.deepEqual(await moveToRecycleBin([gone], () => assert.fail("không có gì để chuyển")), { ok: [], failed: [{ path: gone, error: "không còn" }] });
  assert.deepEqual(await moveToRecycleBin([]), { ok: [], failed: [] });
});

test("Windows thật: cả nhóm vào Thùng rác, mục đang mở ở lại kèm lý do", { skip: process.platform !== "win32" && "chỉ trên Windows" }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "code-mode-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = Array.from({ length: 24 }, (_, i) => join(dir, `mục ${i}`));
  for (const [i, path] of paths.entries()) if (i % 2) writeFileSync(path, "1"); else { mkdirSync(path); writeFileSync(join(path, "x.txt"), "1"); }
  const inside = join(paths[10], "x.txt"), held = openSync(inside, "r+");
  const { ok, failed } = await moveToRecycleBin(paths);
  closeSync(held);
  // Node mở tệp kèm quyền cho người khác xóa, nên mục đang mở có thể vẫn đi được: chỉ đòi báo đúng với đĩa.
  assert.deepEqual(ok, paths.filter(path => !existsSync(path)));
  assert.deepEqual(failed.map(f => f.path), paths.filter(path => existsSync(path)));
  assert.ok(ok.length >= 23, JSON.stringify(failed));
});

test("Windows thật: thư mục không đi được thì nói đúng tệp nào đang mở, chương trình nào mở", { skip: process.platform !== "win32" && "chỉ trên Windows" }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "code-mode-")), folder = join(dir, "ứng dụng"), held = join(folder, "trong", "kho 1.dat"), free = join(dir, "tệp thường.txt");
  mkdirSync(join(folder, "trong"), { recursive: true });
  for (const path of [held, join(folder, "a.txt"), free]) writeFileSync(path, "1");
  const script = `$f = [IO.File]::Open('${held}', 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('mo'); [void][Console]::In.ReadLine(); $f.Close()`;
  const holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  t.after(() => { holder.kill(); rmSync(dir, { recursive: true, force: true }); });
  await once(holder.stdout, "data");
  const first = await moveToRecycleBin([folder, free]);
  assert.deepEqual(first.ok, [free]);
  assert.equal(first.failed[0].path, folder);
  assert.match(first.failed[0].error, /^đang có chương trình mở \([^)]*PowerShell[^)]*\), mục đang mở là trong\\kho 1\.dat\. Nhờ người dùng đóng/i);
  holder.stdin.end("\n");
  await once(holder, "exit");
  assert.deepEqual(await moveToRecycleBin([folder]), { ok: [folder], failed: [] });
});
