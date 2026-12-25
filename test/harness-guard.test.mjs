import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoCommit, fileHeld, inWindow, readLock, releaseLock, restartBlockers, scanDiff, scanLine, statusText, takeLock, testBlockers, writeStatusPage } from '../scripts/harness-guard.mjs';

const NIGHT = new Date(2026, 0, 5, 23, 0), DAY = new Date(2026, 0, 5, 14, 0);
function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@example.com'); git('config', 'commit.gpgsign', 'false');
  const put = (name, text) => writeFileSync(join(root, name), text);
  put('.gitignore', '/runtime/\n/video/\n'); put('package.json', '{"version":"1.0.0"}\n'); put('a.txt', 'one\n');
  git('add', '-A'); git('commit', '-qm', 'first');
  mkdirSync(join(root, 'runtime')); mkdirSync(join(root, 'video', '_hang_doi'), { recursive: true });
  const config = { privatePatterns: ['secretco'], videoQueueDir: join(root, 'video'), statusPage: join(root, 'runtime', 'page.md') };
  put('runtime/harness-guard.json', JSON.stringify(config));
  return { root, git, put, count: () => Number(git('rev-list', '--count', 'HEAD')) };
}

test('edit lock admits one AI and only its owner releases it', t => {
  const { root, put } = workspace(t);
  takeLock(root, 'A', 'fix x');
  assert.throws(() => takeLock(root, 'B', 'fix y'), /A đang sửa harness/);
  assert.throws(() => takeLock(root, 'B', 'fix y', { takeStale: true }), /Đừng sửa/);
  assert.throws(() => releaseLock(root, 'B'), /của A/);
  assert.equal(releaseLock(root, 'A').viec, 'fix x');
  assert.equal(readLock(root), null);
  put('runtime/harness-edit-lock.json', JSON.stringify({ ai: 'A', viec: 'old', luc: new Date(Date.now() - 7 * 3_600_000).toISOString() }));
  assert.throws(() => takeLock(root, 'B', 'fix y'), /thay_khoa_cu/);
  assert.equal(takeLock(root, 'B', 'fix y', { takeStale: true }).ai, 'B');
});

test('the full test run waits while a film is being exported, not for one that waits or died', t => {
  const { root, put } = workspace(t);
  const film = (trang_thai, khung = 840) => put('video/_hang_doi/x.json', JSON.stringify({ phim: 'x', trang_thai, khung, so_khung: 3966 }));
  assert.deepEqual(testBlockers(root), []);
  for (const state of ['cho', 'xong', 'loi']) { film(state); assert.deepEqual(testBlockers(root), [], state); }
  film('dang_xuat');
  assert.match(testBlockers(root)[0], /Đang xuất phim x \(840\/3966 khung\)/);
  assert.deepEqual(testBlockers(root, Date.now() + 26 * 60_000), []);
  const ask = env => execFileSync(process.execPath, [join(import.meta.dirname, '..', 'scripts', 'harness-guard.mjs'), 'duoc_thu', '--root', root], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, NHD_TEST_KHI_XUAT_PHIM: '', ...env } });
  assert.throws(() => ask({}), error => error.status === 1 && /Đang xuất phim x/.test(error.stderr));
  assert.equal(ask({ NHD_TEST_KHI_XUAT_PHIM: '1' }), '');
  put('runtime/harness-guard.json', '{}');
  assert.equal(ask({}), '');
});

test('auto-commit needs a version change and leaves the index alone when a scan fails', t => {
  const { root, git, put, count } = workspace(t);
  put('a.txt', 'two\n');
  assert.equal(autoCommit(root).committed, false);
  put('package.json', '{"version":"1.0.1"}\n'); put('CHANGELOG.md', '## 1.0.1\n\n- Adds a thing. More.\n');
  put('b.txt', 'made by SecretCo\n');
  assert.throws(() => autoCommit(root), /b\.txt:1: tên riêng/);
  assert.equal(count(), 1);
  assert.equal(git('diff', '--cached', '--name-only'), '');
  put('b.txt', 'clean\n');
  takeLock(root, 'A', 'busy');
  assert.throws(() => autoCommit(root, { ai: 'B' }), /cuốn theo/);
  assert.throws(() => autoCommit(root, { expectedSourceHash: 'other' }), /đã đổi/);
  assert.equal(autoCommit(root, { ai: 'A' }).message, 'v1.0.1: Adds a thing.');
  assert.equal(count(), 2);
  assert.equal(git('status', '--porcelain'), '');
});

test('scan flags secrets and personal data but not placeholders', () => {
  const phone = '09' + '12345678', key = 'sk-' + 'a1B2'.repeat(8), mail = 'someone' + '@' + 'gmail.com', home = 'C:\\Users\\' + 'Somebody\\x';
  for (const text of [phone, key, mail, home]) assert.equal(scanLine(text).length, 1, text);
  for (const text of ['user@example.com', 'C:\\Users\\<name>\\x', 'const apiKey = process.env.API_KEY', 'id 60912345678901', 'noreply@anthropic.com']) assert.deepEqual(scanLine(text), [], text);
  assert.deepEqual(scanDiff(`diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,1 +5,2 @@\n-${phone}\n+ok\n+++ ${phone}\n`), ['x:6: số điện thoại']);
  assert.equal(scanDiff('diff --git a/p.png b/p.png\nBinary files /dev/null and b/p.png differ\n').length, 1);
});

test('restart needs the night window, an idle queue, a commit and a free lock', t => {
  const { root, put } = workspace(t);
  assert.deepEqual(restartBlockers(root, { now: NIGHT }), []);
  assert.match(restartBlockers(root, { now: DAY }).join(), /khung giờ/);
  put('video/_hang_doi/x.json', JSON.stringify({ phim: 'x', trang_thai: 'cho' }));
  assert.match(restartBlockers(root, { now: NIGHT }).join(), /1 phim/);
  assert.deepEqual(restartBlockers(root, { now: DAY, emergency: 'owner asked' }), []);
  put('a.txt', 'two\n'); takeLock(root, 'A', 'busy');
  assert.equal(restartBlockers(root, { now: DAY, emergency: 'owner asked', ai: 'B' }).length, 2);
  assert.equal(restartBlockers(root, { now: DAY, emergency: 'owner asked', ai: 'A' }).length, 1);
  assert.ok(inWindow(new Date(2026, 0, 5, 6, 29)) && !inWindow(new Date(2026, 0, 5, 6, 30)));
});

test('a Python msvcrt lock on an empty file is seen as held', { skip: process.platform !== 'win32' }, async t => {
  const { root } = workspace(t), path = join(root, 'runtime', 'k.lock');
  const child = spawn('python', ['-c', 'import msvcrt,sys;f=open(sys.argv[1],"a+b");f.seek(0);msvcrt.locking(f.fileno(),2,1);print("on",flush=True);sys.stdin.read()', path], { windowsHide: true });
  const [chunk] = await Promise.race([once(child.stdout, 'data'), once(child, 'error').then(() => [''])]);
  if (!String(chunk).startsWith('on')) return t.skip('python is not available');
  assert.equal(fileHeld(path), true);
  child.stdin.end(); await once(child, 'close');
  assert.equal(fileHeld(path), false);
});

test('status page keeps hand-written notes and warns about a stalled queue', t => {
  const { root, put } = workspace(t), path = join(root, 'runtime', 'page.md');
  writeStatusPage(root, NIGHT);
  writeFileSync(path, readFileSync(path, 'utf8') + '- my note\n');
  takeLock(root, 'A', 'busy'); writeStatusPage(root, NIGHT);
  const page = readFileSync(path, 'utf8');
  assert.match(page, /- my note/); assert.match(page, /\*\*A\*\*/);
  put('video/_hang_doi/x.json', JSON.stringify({ phim: 'x', trang_thai: 'cho' }));
  assert.match(statusText(root, new Date(Date.now() + 3 * 3_600_000)), /đứng yên/);
  writeFileSync(path, 'someone else wrote this');
  assert.throws(() => writeStatusPage(root), /không ghi đè/);
});
