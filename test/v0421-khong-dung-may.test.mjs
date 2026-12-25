// 0.42.1: hai việc nền từng giữ luồng chính của Harness nhiều giây: xóa thư mục tạm và băm mã nguồn cho từng kết nối.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Housekeeping } from "../dist/housekeeping.js";
import { RuntimeIdentityService } from "../dist/runtime-identity.js";

test("housekeeping never holds the main thread while it reads and deletes, a junction is left alone", async () => {
  const base = mkdtempSync(join(tmpdir(), "nhd-hk-nen-")), old = new Date(Date.now() - 20 * 86_400_000), temp = join(base, "temp"), scratch = join(base, "viec"), backups = join(base, "sao-luu"), kept = join(base, "du-lieu-that");
  try {
    for (const dir of [temp, scratch, backups, kept]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(kept, "quan-trong.txt"), "x");
    for (let i = 0; i < 40; i++) { const dir = join(temp, "nhd-old-run-" + String(i).padStart(6, "0")); mkdirSync(dir); for (let k = 0; k < 60; k++) { writeFileSync(join(dir, k + ".txt"), "x"); utimesSync(join(dir, k + ".txt"), old, old); } utimesSync(dir, old, old); }
    let linked = true; try { symlinkSync(kept, join(scratch, "noi"), "junction"); } catch { linked = false; }
    let last = performance.now(), worst = 0, ticks = 0, on = true; const beat = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; ticks++; if (on) setImmediate(beat); }; setImmediate(beat);
    const recycled = [], report = await new Housekeeping({ backupDir: backups, dataDir: join(base, "data"), tempDir: temp, scratchRoot: scratch, now: () => Date.now() + 10 * 86_400_000, recycle: (paths) => { recycled.push(...paths); return { ok: paths, failed: [] }; } }).run(); on = false;
    assert.equal(report.temp_xoa, 40); assert.deepEqual(report.loi, []); assert.equal(existsSync(join(temp, "nhd-old-run-000000")), false);
    assert.ok(ticks > 200, "luồng chính vẫn chạy việc khác trong lúc dọn: " + ticks + " nhịp, nhịp dài nhất " + Math.round(worst) + " ms");
    if (linked) { assert.deepEqual(recycled, [], "lối nối sang thư mục thật không bị cho vào Thùng rác"); assert.ok(existsSync(join(kept, "quan-trong.txt"))); }
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("connections share one hash of the running build, a changed file is hashed again", () => {
  const root = mkdtempSync(join(tmpdir(), "nhd-identity-")), file = join(root, "dist", "server.js"), at = new Date(Date.now() - 60_000), env = ["NHD_SOURCE_ROOT", "NHD_SOURCE_HASH", "NHD_DEPLOYMENT_HASH"].map((name) => [name, process.env[name]]);
  try {
    for (const [name] of env) delete process.env[name];
    mkdirSync(join(root, "dist")); mkdirSync(join(root, "src")); writeFileSync(join(root, "package.json"), '{"version":"1.0.0"}'); writeFileSync(join(root, "src", "a.ts"), "export {};");
    const write = (text, time) => { writeFileSync(file, text); utimesSync(file, time, time); }, hashes = () => { const { deploymentHash, sourceHash } = new RuntimeIdentityService(root).identity(); return { deploymentHash, sourceHash }; };
    write("mot", at); const first = hashes(); assert.match(first.deploymentHash, /^[0-9a-f]{64}$/); assert.match(first.sourceHash, /^[0-9a-f]{64}$/); assert.notEqual(first.deploymentHash, first.sourceHash);
    write("hai", at); assert.deepEqual(hashes(), first, "cùng cỡ, cùng giờ sửa thì không đọc lại tệp");
    write("hai", new Date()); const next = hashes(); assert.notEqual(next.deploymentHash, first.deploymentHash); assert.equal(next.sourceHash, first.sourceHash);
  } finally { for (const [name, value] of env) if (value === undefined) delete process.env[name]; else process.env[name] = value; rmSync(root, { recursive: true, force: true }); }
});
