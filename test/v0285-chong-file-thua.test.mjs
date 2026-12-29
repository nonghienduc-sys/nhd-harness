import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHarnessTempName, appendOnlyViolation, terminalFileRuleViolation, Housekeeping, deleteMany } from '../dist/housekeeping.js';

test('v0.28.5 nhận đúng thư mục tạm của harness', () => {
  for (const n of ['nhd-task-runtime-0JJK4M', 'workstation-mcp-080T4W', 'usage-0H3IOt', 'code-mode-01CojW', 'puppeteer_dev_chrome_profile-2dpfYc', 'nhd-recycle-a1b2c3']) assert.equal(isHarnessTempName(n), true, n);
  for (const n of ['usage', 'claude-85e3-cwd', '06dfac5f-5227-488e-86cf-71a39956780a.tmp', 'DESKTOP-BMLD2RT-20261215-1007.log', 'my-project', 'nhd-test.log']) assert.equal(isHarnessTempName(n), false, n);
});

test('v0.28.5 nhật ký chỉ được nối thêm', () => {
  assert.equal(appendOnlyViolation('D:\\x\\NHAT_KY_DU_AN.md', 'a\r\nb\r\n', 'a\nb\nc\n'), null);
  assert.match(appendOnlyViolation('D:\\x\\NHAT_KY_DU_AN.md', 'a\nb\n', 'b\nc\n'), /NHAT_KY_CHI_NOI_THEM/);
  assert.match(appendOnlyViolation('D:\\x\\SO_LOI_HARNESS.md', 'cu', 'moi'), /NHAT_KY_CHI_NOI_THEM/);
  assert.equal(appendOnlyViolation('D:\\x\\ghi_chu.md', 'cu', 'moi'), null);
  // v0.43.1: trang quy trình dạy cách ghi nhật ký thì sửa được như trang khác.
  assert.equal(appendOnlyViolation('D:\\tri_thuc\\quy_trinh\\ghi_nhat_ky_chung.md', 'cu', 'moi'), null);
  assert.match(appendOnlyViolation('D:\\x\\quy_trinh\\cu\\NHAT_KY_DU_AN.md', 'cu', 'moi'), /NHAT_KY_CHI_NOI_THEM/);
  assert.equal(appendOnlyViolation('D:\\x\\NHAT_KY_DU_AN.md', null, 'moi'), null);
});

test('v0.28.5 terminal chặn xóa hàng loạt và ghi đè nhật ký', () => {
  const bad = ['Get-ChildItem D:\\Godot -Recurse | Remove-Item', 'Remove-Item D:\\a\\*.tmp', '$d=\'D:\\video\'; Remove-Item $d -Recurse -Force', 'Get-ChildItem D:\\x | ForEach-Object { Remove-Item $_.FullName }', "Set-Content D:\\x\\NHAT_KY_DU_AN.md 'x'", "'x' > D:\\x\\SO_LOI_HARNESS.md"];
  for (const c of bad) assert.ok(terminalFileRuleViolation(c), c);
  const ok = ['Remove-Item D:\\a\\b.txt', "Remove-Item 'D:\\danger-test' -Recurse -Force", 'Remove-Item D:\\_nhd_tmp\\nhd-x\\* -Force', 'Remove-Item D:\\Godot\\* -WhatIf', "Add-Content D:\\x\\NHAT_KY_DU_AN.md 'x'", "'x' >> D:\\x\\NHAT_KY_DU_AN.md", 'npm run build', 'git log --format=%H -5', 'Get-ChildItem D:\\x | % { $_.Name }', 'Remove-Item "$env:TEMP\\nhd-*" -Recurse'];
  for (const c of ok) assert.equal(terminalFileRuleViolation(c), null, c);
  const inScratch = 'Get-ChildItem D:\\work\\viec\\abc | Remove-Item';
  assert.equal(terminalFileRuleViolation(inScratch, ['D:\\work\\viec']), null);
  assert.ok(terminalFileRuleViolation(inScratch));
});

test('v0.28.5 Housekeeping dọn đúng chỗ, không đụng thứ khác', async () => {
  const base = mkdtempSync(join(tmpdir(), 'nhd-hk-test-'));
  try {
    const old = new Date(Date.now() - 20 * 86400000);
    const mk = (dir, file, isOld) => { mkdirSync(dir, { recursive: true }); const f = join(dir, file); writeFileSync(f, 'x'.repeat(100)); if (isOld) { utimesSync(f, old, old); utimesSync(dir, old, old); } };
    const temp = join(base, 'temp'), backups = join(base, 'backups'), scratch = join(base, 'viec');
    mk(join(temp, 'nhd-old-run-AbC123'), 'a.txt', true);
    mk(join(temp, 'nhd-new-run-XyZ789'), 'a.txt', false);
    mk(join(temp, 'my-stuff'), 'a.txt', true);
    mkdirSync(backups, { recursive: true });
    writeFileSync(join(backups, 'old.bak'), 'x'); utimesSync(join(backups, 'old.bak'), old, old);
    writeFileSync(join(backups, 'new.bak'), 'x');
    mk(join(scratch, 'viec-cu'), 'a.txt', true);
    mk(join(scratch, 'viec-moi'), 'a.txt', false);
    const recycled = [];
    const hk = new Housekeeping({ backupDir: backups, dataDir: join(base, 'data'), tempDir: temp, scratchRoot: scratch, recycle: (p) => { recycled.push(...p); return { ok: p, failed: [] }; } });
    const r = await hk.run();
    assert.equal(r.temp_xoa, 1);
    assert.equal(existsSync(join(temp, 'nhd-old-run-AbC123')), false);
    assert.equal(existsSync(join(temp, 'nhd-new-run-XyZ789')), true);
    assert.equal(existsSync(join(temp, 'my-stuff')), true);
    assert.deepEqual(recycled.map(p => p.split(/[\\/]/).pop()).sort(), ['old.bak', 'viec-cu']);
    assert.deepEqual(r.viec_thung_rac, ['viec-cu']);
    assert.ok(existsSync(join(base, 'data', 'housekeeping', 'last.json')));
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('v0.28.5 fs_delete_many: xem trước, xoa bằng mã, bỏ qua nhật ký', async () => {
  const base = mkdtempSync(join(tmpdir(), 'nhd-dm-test-'));
  try {
    for (const n of ['a.tmp', 'b.tmp', 'NHAT_KY_DU_AN.md']) writeFileSync(join(base, n), 'x');
    const files = { resolvePath: p => p, find: async () => ({ entries: [] }) };
    const recycled = [];
    const fake = (p) => { recycled.push(...p); return { ok: p, failed: [] }; };
    const view = await deleteMany(files, { op: 'xem', paths: ['a.tmp', 'b.tmp', 'NHAT_KY_DU_AN.md'].map(n => join(base, n)) }, fake);
    assert.equal(view.so_luong, 2);
    assert.match(view.bo_qua.join(' '), /nhật ký/);
    assert.equal(recycled.length, 0);
    const done = await deleteMany(files, { op: 'xoa', ma: view.ma }, fake);
    assert.equal(done.da_cho_vao_thung_rac, 2);
    await assert.rejects(deleteMany(files, { op: 'xoa', ma: view.ma }, fake), /Không có danh sách/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
