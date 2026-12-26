import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCodeScript } from "../dist/code-run.js";
import { listSavedScripts, readSavedScript, savedScriptNames } from "../dist/code-run-scripts.js";

async function store(t, files) {
  const dir = await mkdtemp(join(tmpdir(), "code-scripts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  const calls = [];
  const run = (code, extra = {}) => runCodeScript({ code, timeoutMs: 20_000 }, {
    checkTool: async name => name === "cam" ? "bị cấm" : null,
    callTool: async (name, args) => { calls.push(name); return { structuredContent: { args }, content: [] }; },
    readScript: name => readSavedScript(dir, name), listScripts: query => listSavedScripts(dir, query), ...extra,
  });
  return { dir, run, calls };
}

test("a saved script runs by name with arguments, tools and shared parts", async t => {
  const { run, calls } = await store(t, {
    "_chung.js": "return { doi: x => x * 2 }",
    "cong.js": "// Cộng hai số\nconst { doi } = await scripts._chung();\nawait tools.fs_read({ path: 'a' });\nreturn doi(args.a + (args.b ?? 1)) // cuối",
  });
  const r = await run("return [await scripts.cong({a: 2, b: 3}), await scripts.cong({a: 1})]");
  assert.deepEqual(r.value, [10, 4], JSON.stringify(r));
  assert.deepEqual(calls, ["fs_read", "fs_read"]);
});

test("a saved script has no more power than the calling code", async t => {
  const { run, calls } = await store(t, {
    "thoat.js": "return [typeof process, typeof require, typeof ask, (async () => {}).constructor('return typeof process') ? await (async () => {}).constructor('return typeof process')() : '']",
    "goi_cam.js": "return await tools.cam({})",
  });
  assert.deepEqual((await run("return await scripts.thoat()")).value, ["undefined", "undefined", "undefined", "undefined"]);
  const denied = await run("return await scripts.goi_cam()");
  assert.equal(denied.ok, false);
  assert.match(denied.error, /bị cấm/);
  assert.deepEqual(calls, []);
});

test("only plain names inside the store can be read", async t => {
  const { run, dir } = await store(t, { "co.js": "return 1" });
  await mkdir(join(dir, "thu_muc.js"));
  for (const name of ["../co", "khong_co", "CO", "a/b", "thu_muc", ""]) await assert.rejects(readSavedScript(dir, name), /Không có script .*Đang có: co/, name);
  const r = await run("return await scripts.khong_co()");
  assert.match(r.error, /Đang có: co/);
  assert.deepEqual(savedScriptNames(join(dir, "khong_co")), []);
  assert.deepEqual(await listSavedScripts(join(dir, "khong_co")), []);
});

test("list shows notes, hides shared parts and matches without accents", async t => {
  const { run } = await store(t, { "ra_khach.js": "// Rà khách Fanpage\n// Tham số: gio\nreturn 1\n// không phải chú thích", "lich_dang.js": "// Kiểm lịch đăng\nreturn 2", "_chung.js": "// ẩn", "ghi-chu.txt": "x" });
  const r = await run("return { hit: await scripts.list('khach fanpage'), all: await scripts.list('không khớp gì') }");
  assert.deepEqual(r.value.hit, [{ name: "ra_khach", notes: "Rà khách Fanpage Tham số: gio" }]);
  assert.deepEqual(r.value.all.map(s => s.name), ["lich_dang", "ra_khach"]);
});

test("a broken script reports its own name", async t => {
  const { run } = await store(t, { "hong.js": "const = 1" });
  const r = await run("return await scripts.hong()");
  assert.equal(r.ok, false);
  assert.match(r.error, /Unexpected token|hong/);
});

test("without a store the call fails clearly", async () => {
  const r = await runCodeScript({ code: "return await scripts.gi()", timeoutMs: 20_000 }, { checkTool: async () => null, callTool: async () => ({}) });
  assert.match(r.error, /Kho script không có/);
});

test("a saved script gets the wider call limit, an explicit limit still holds", async t => {
  const { run, dir } = await store(t, { "nhieu.js": "for (let i = 0; i < 60; i++) await tools.doc({}); return 'xong'" });
  assert.equal((await run("return await scripts.nhieu()")).value, "xong");
  const r = await runCodeScript({ code: "return await scripts.nhieu()", timeoutMs: 20_000, maxCalls: 5 },
    { checkTool: async () => null, callTool: async () => ({}), readScript: name => readSavedScript(dir, name) });
  assert.match(r.error, /Vượt trần 5 lệnh/);
});

test("0.42.5: a saved script called with an old generous limit is not cut off half way", async t => {
  const { dir } = await store(t, { "hen_bai.js": "for (let i = 0; i < 241; i++) await tools.doc({}); await tools.bam({}); return 'đã ghi sổ'" });
  const deps = { checkTool: async () => null, callTool: async () => ({}), readScript: name => readSavedScript(dir, name) };
  assert.equal((await runCodeScript({ code: "return await scripts.hen_bai()", timeoutMs: 20_000, maxCalls: 200 }, deps)).value, "đã ghi sổ");
  const own = await runCodeScript({ code: "for (let i = 0; i < 241; i++) await tools.doc({}); return 1", timeoutMs: 20_000, maxCalls: 200 }, deps);
  assert.match(own.error, /Vượt trần 200 lệnh/, "script AI tự viết thì trần vẫn đúng như đã đặt");
});
