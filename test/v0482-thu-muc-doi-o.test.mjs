// 0.48.2: người dùng dời cả Downloads sang ổ khác và để lại lối tắt (junction) ở chỗ cũ. Harness phải làm việc như chưa hề dời.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { Store } from '../dist/db.js';
import { FileService } from '../dist/files.js';
import { RecentFiles } from '../dist/recent-files.js';
import { validateSaveImagePath, validateUploadPath } from '../dist/coc-coc-bridge.js';

const link = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
const wait = ms => new Promise(done => setTimeout(done, ms));
const blocked = { ok: false, error: 'path_not_allowed' };

/** Nhà của người dùng, Downloads là lối tắt sang một thư mục nằm chỗ khác. */
async function movedDownloads(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-doi-o-')), home = join(dir, 'home'), disk = join(dir, 'o-khac');
  const old = join(home, 'Downloads'), real = join(disk, 'Du lieu', 'Downloads'), beside = join(disk, 'Du lieu', 'Rieng');
  for (const folder of [home, real, beside]) mkdirSync(folder, { recursive: true });
  link(real, old);
  const before = process.env.NHD_UPLOAD_ALLOWED_ROOTS;
  process.env.NHD_UPLOAD_ALLOWED_ROOTS = [old, join(home, 'Videos')].join(';');
  try { return await fn({ dir, home, disk, old, real, beside }); }
  finally {
    if (before === undefined) delete process.env.NHD_UPLOAD_ALLOWED_ROOTS; else process.env.NHD_UPLOAD_ALLOWED_ROOTS = before;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('0.48.2: tải lên được từ Downloads đã dời, gọi theo chỗ cũ hay nơi thật đều được', () => movedDownloads(async ({ old, real, beside }) => {
  writeFileSync(join(real, 'anh.png'), 'x'); writeFileSync(join(beside, 'rieng.png'), 'x');
  const viaOld = await validateUploadPath(join(old, 'anh.png')), viaReal = await validateUploadPath(join(real, 'anh.png'));
  assert.equal(viaOld.ok, true); assert.equal(viaReal.ok, true);
  assert.equal(viaOld.canonical, viaReal.canonical);
  // Chỉ mở thêm đúng thư mục ấy: chỗ bên cạnh, và lối tắt nằm bên trong mà dẫn ra ngoài, vẫn bị chặn.
  link(beside, join(real, 'loi-tat'));
  for (const file of [join(beside, 'rieng.png'), join(old, 'loi-tat', 'rieng.png'), join(real, 'loi-tat', 'rieng.png')])
    assert.deepEqual(await validateUploadPath(file), blocked, file);
}));

test('0.48.2: lưu ảnh được vào Downloads đã dời', () => movedDownloads(async ({ home, old, real, beside }) => {
  const saved = await validateSaveImagePath(join(old, 'khach', 'phong.png'));
  assert.equal(saved.ok, true);
  assert.ok(existsSync(join(real, 'khach')), 'thư mục con được tạo ở nơi thật');
  assert.equal(saved.canonical, (await validateSaveImagePath(join(real, 'khach', 'phong.png'))).canonical);
  link(beside, join(real, 'loi-tat'));
  assert.deepEqual(await validateSaveImagePath(join(old, 'loi-tat', 'moi', 'a.png')), blocked);
  assert.equal(existsSync(join(beside, 'moi')), false, 'không tạo gì ở ngoài');
  assert.deepEqual(await validateSaveImagePath(join(home, 'Videos', 'a.png')), blocked);
  assert.equal(existsSync(join(home, 'Videos')), false, 'thư mục gốc chưa có thì không tự tạo');
}));

test('0.48.2: tệp trong thư mục đã dời chỉ hiện một lần, theo chỗ người dùng biết', () => movedDownloads(async ({ dir, disk, old, real }) => {
  writeFileSync(join(real, 'hop-dong.pdf'), 'x'); writeFileSync(join(disk, 'Du lieu', 'hop-dong-cu.pdf'), 'x');
  const recent = new RecentFiles(join(dir, 'recent.sqlite'), [old, disk, real]);
  try {
    assert.deepEqual(recent.roots, [old, disk]);
    for (const root of recent.roots) await recent.scan(root, true);
    const paths = query => recent.find({ query }).hits.map(hit => hit.path).sort();
    assert.deepEqual(paths('hop dong'), [join(old, 'hop-dong.pdf'), join(disk, 'Du lieu', 'hop-dong-cu.pdf')].sort());
    if (process.platform !== 'win32') return;
    recent.start();
    await wait(300);
    writeFileSync(join(real, 'bao-gia.pdf'), 'x');
    for (let i = 0; i < 40 && !paths('bao gia').length; i++) await wait(250);
    await wait(2000); // đủ cho người canh của ổ kia báo thêm, nếu nó có báo
    assert.deepEqual(paths('bao gia'), [join(old, 'bao-gia.pdf')]);
  } finally { recent.stop(); recent.db.close(); }
}));

test('0.48.2: fs_list thấy thư mục đã dời sang ổ khác và tìm được tệp trong đó', async (t) => {
  const other = parse(process.cwd()).root;
  if (process.platform !== 'win32' || other.toLowerCase() === parse(tmpdir()).root.toLowerCase()) return t.skip('cần hai ổ đĩa');
  const home = mkdtempSync(join(tmpdir(), 'nhd-doi-o-')), disk = mkdtempSync(join(other, 'nhd-doi-o-')), data = mkdtempSync(join(tmpdir(), 'nhd-doi-o-db-'));
  const store = new Store(join(data, 'test.sqlite'));
  const service = roots => new FileService({ instanceId: 'test', roots, dataDir: data, backupDir: join(data, 'b'), writeEnabled: true, terminalEnabled: true, emergencyStop: false }, store);
  try {
    for (const folder of [join(disk, 'Downloads'), join(home, 'Documents')]) mkdirSync(folder);
    writeFileSync(join(disk, 'Downloads', 'báo giá.pdf'), 'x'); writeFileSync(join(home, 'Documents', 'báo giá cũ.pdf'), 'x');
    link(join(disk, 'Downloads'), join(home, 'Downloads'));
    link(join(home, 'Documents'), join(home, 'My Documents')); // lối tắt cùng ổ, như của Windows: vẫn giấu
    link(home, join(disk, 'Downloads', 'vong')); // dẫn ngược về chỗ đang tìm: không được đi vòng
    const files = service([home, disk]);
    assert.deepEqual(files.list(home).map(entry => [entry.name, entry.type]), [['Documents', 'directory'], ['Downloads', 'directory']]);
    const pdf = [join(home, 'Documents', 'báo giá cũ.pdf'), join(home, 'Downloads', 'báo giá.pdf')];
    assert.deepEqual((await files.find(home, '*.pdf', { recursive: true, moved: true })).entries.map(entry => entry.path).sort(), pdf);
    assert.deepEqual((await files.find(home, 'downloads', { recursive: false, moved: true })).entries.map(entry => entry.type), ['directory']);
    // Chỗ gom tệp để xóa thì không đi theo lối tắt. Ổ kia nằm ngoài vùng cho phép thì thư mục ấy vẫn giấu.
    assert.deepEqual((await files.find(home, '*.pdf', { recursive: true })).entries.map(entry => entry.path), pdf.slice(0, 1));
    assert.deepEqual(service([home]).list(home).map(entry => entry.name), ['Documents']);
  } finally {
    store.db.close();
    for (const folder of [home, disk, data]) rmSync(folder, { recursive: true, force: true });
  }
});
