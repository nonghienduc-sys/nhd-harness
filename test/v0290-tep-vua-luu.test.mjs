import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RecentFiles, foldVi } from '../dist/recent-files.js';

test('v0.29.0 foldVi bỏ dấu tiếng Việt', () => {
  assert.equal(foldVi('Báo giá Tủ bếp Đức.DOCX'), 'bao gia tu bep duc.docx');
});

test('v0.29.0 fs_recent: quét, tìm theo chữ không dấu, mới nhất trước, bỏ thư mục rác, theo dõi tệp mới', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nhd-recent-'));
  const db = join(mkdtempSync(join(tmpdir(), 'nhd-recent-db-')), 'r.sqlite');
  try {
    mkdirSync(join(root, 'Khách hàng'));
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'Khách hàng', 'Báo giá tủ bếp.docx'), 'a');
    writeFileSync(join(root, 'cu.pdf'), 'b');
    const old = new Date(Date.now() - 10 * 86400_000);
    utimesSync(join(root, 'cu.pdf'), old, old);
    writeFileSync(join(root, 'node_modules', 'bao gia.js'), 'x');
    writeFileSync(join(root, '~$Bao gia.docx'), 'x');
    const rf = new RecentFiles(db, [root]);
    const scanned = await rf.scan(root, true);
    assert.equal(scanned.files, 2);
    const byName = rf.find({ query: 'bao gia tu bep' });
    assert.deepEqual(byName.hits.map((h) => h.name), ['Báo giá tủ bếp.docx']);
    assert.equal(rf.find({ query: 'khach hang' }).hits.length, 1, 'tìm theo tên thư mục chứa');
    assert.equal(rf.find({ query: '*.pdf' }).hits.length, 1);
    assert.equal(rf.find({ ext: 'docx' }).hits.length, 1);
    rf.start();
    await new Promise((r) => setTimeout(r, 300));
    writeFileSync(join(root, 'Hop dong moi.xlsx'), 'c');
    let hit = [];
    for (let i = 0; i < 40 && !hit.length; i++) { await new Promise((r) => setTimeout(r, 250)); hit = rf.find({ query: 'hop dong' }).hits; }
    assert.equal(hit.length, 1, 'tệp mới lưu phải hiện ra sau vài giây');
    assert.equal(rf.find({}).hits[0].name, 'Hop dong moi.xlsx', 'không query: mới nhất trước');
    rf.stop();
    rf.db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
