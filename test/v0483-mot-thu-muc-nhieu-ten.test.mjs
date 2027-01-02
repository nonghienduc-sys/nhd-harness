// 0.48.3: một thư mục có khi mang nhiều tên (lối tắt, nơi thật sau khi dời, khác chữ hoa). Hỏi bằng tên nào cũng phải ra đúng tệp.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RecentFiles } from '../dist/recent-files.js';
import { validateSaveImagePath } from '../dist/coc-coc-bridge.js';

const link = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');

test('0.48.3: fs_recent hỏi bằng tên nào của thư mục cũng ra, nêu tệp dưới đúng tên đã hỏi', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-nhieu-ten-')), home = join(dir, 'home'), disk = join(dir, 'o-khac'), nas = join(dir, 'nas');
  const old = join(home, 'Downloads'), real = join(disk, 'Du lieu', 'Downloads'), paper = 'hop-dong.pdf';
  for (const folder of [join(home, 'Desktop'), join(real, 'Khách'), join(nas, 'Ho so', 'To trinh'), join(dir, 'ngoai')]) mkdirSync(folder, { recursive: true });
  link(real, old);                                // Downloads đã dời
  link(join(nas, 'Ho so'), join(disk, 'Ho so'));      // lối tắt người dùng tự tạo, trỏ sang ổ khác cũng đang theo dõi
  for (const folder of [join(home, 'Desktop'), join(real, 'Khách'), join(disk, 'Du lieu'), join(nas, 'Ho so', 'To trinh'), join(dir, 'ngoai')]) writeFileSync(join(folder, paper), 'x');
  const recent = new RecentFiles(join(dir, 'recent.sqlite'), [join(home, 'Desktop'), old, disk, nas]);
  try {
    for (const root of recent.roots) await recent.scan(root, true);
    const ask = root => recent.find({ query: 'hop dong', root }).hits.map(hit => hit.path).sort();
    const under = (...folders) => folders.map(folder => join(folder, paper)).sort();
    assert.deepEqual(ask(old), under(join(old, 'Khách')), 'chỗ cũ');
    assert.deepEqual(ask(real), under(join(real, 'Khách')), 'nơi thật');
    assert.deepEqual(ask(join(real, 'Khách')), under(join(real, 'Khách')), 'thư mục con ở nơi thật');
    assert.deepEqual(ask(join(disk, 'Ho so')), under(join(disk, 'Ho so', 'To trinh')), 'lối tắt tự tạo');
    assert.deepEqual(ask(join(disk, 'Ho so', 'To trinh')), under(join(disk, 'Ho so', 'To trinh')), 'thư mục con qua lối tắt');
    assert.deepEqual(ask(disk), under(join(disk, 'Du lieu'), join(real, 'Khách')), 'ổ chứa nơi thật');
    assert.deepEqual(ask(home), under(join(home, 'Desktop'), join(old, 'Khách')), 'thư mục nhà');
    assert.equal(recent.find({ query: 'hop dong' }).hits.length, 4, 'không hỏi thư mục nào: mỗi tệp một lần');
    if (process.platform === 'win32') for (const root of [real, old, disk]) assert.equal(ask(root.toUpperCase()).length, ask(root).length, 'khác chữ hoa');
    const outside = recent.find({ query: 'hop dong', root: join(dir, 'ngoai') });
    assert.deepEqual(outside.hits, []);
    assert.match(outside.note, /không nằm trong các nơi được theo dõi/);
    assert.deepEqual(ask(join(old, 'khong-co')), []);
  } finally { recent.stop(); recent.db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('0.48.3: lưu ảnh vào thư mục đã dời thì nêu đúng chỗ AI đã gọi', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-nhieu-ten-')), old = join(dir, 'home', 'Downloads'), real = join(dir, 'o-khac', 'Downloads'), videos = join(dir, 'home', 'Videos');
  for (const folder of [join(dir, 'home'), real, videos]) mkdirSync(folder, { recursive: true });
  link(real, old);
  const before = process.env.NHD_UPLOAD_ALLOWED_ROOTS;
  process.env.NHD_UPLOAD_ALLOWED_ROOTS = [old, videos].join(';');
  try {
    for (const folder of [old, real, videos]) {
      const saved = await validateSaveImagePath(join(folder, 'khach', 'phong.png'));
      assert.equal(saved.ok, true);
      assert.equal(saved.shown, folder === old ? join(old, 'khach', 'phong.png') : saved.canonical);
    }
  } finally {
    if (before === undefined) delete process.env.NHD_UPLOAD_ALLOWED_ROOTS; else process.env.NHD_UPLOAD_ALLOWED_ROOTS = before;
    rmSync(dir, { recursive: true, force: true });
  }
});
