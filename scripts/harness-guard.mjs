// Khóa "đang sửa", trang tình hình, tự commit và cổng khởi động lại.
// Đường dẫn riêng của máy và danh sách tên riêng nằm ở runtime/harness-guard.json (không vào git).
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from './atomic-release.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STALE_HOURS = 6;
export const WINDOW = { from: '22:30', to: '06:30' };
const BEGIN = '<!-- TU DONG: bat dau, dung sua tay -->', END = '<!-- TU DONG: het -->';

const json = path => JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
const lockPath = root => join(root, 'runtime', 'harness-edit-lock.json');
const pad = n => String(n).padStart(2, '0');
const stamp = d => `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);

export function loadConfig(root = ROOT) {
  const path = join(root, 'runtime', 'harness-guard.json');
  return existsSync(path) ? json(path) : {};
}
function log(root, event, data) {
  const path = join(root, 'runtime', 'harness-guard-log.jsonl');
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify({ at: new Date().toISOString(), event, ...data }) + '\n');
}

// ---- Khóa "đang sửa" ----
export function readLock(root = ROOT) {
  try { return json(lockPath(root)); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    return { ai: 'không rõ', viec: 'tệp khóa không đọc được', luc: statSync(lockPath(root)).mtime.toISOString() };
  }
}
const lockHours = (lock, now = Date.now()) => (now - Date.parse(lock.luc)) / 3_600_000;

export function takeLock(root, ai, viec, { takeStale = false } = {}) {
  ai = oneLine(ai); viec = oneLine(viec);
  if (!ai || !viec) throw new Error('Cần --ai và --viec.');
  const held = readLock(root);
  if (held) {
    const stale = !(lockHours(held) < STALE_HOURS);
    if (!(stale && takeStale)) throw new Error(`${held.ai} đang sửa harness từ ${stamp(new Date(held.luc))}: ${held.viec}.` +
      (stale ? ` Khóa đã quá ${STALE_HOURS} giờ. Kiểm git status và phiên kia, rồi thêm --thay_khoa_cu nếu phiên đó đã dừng.` : ' Đừng sửa. Làm việc khác hoặc chờ.'));
    log(root, 'thay_khoa_cu', { cu: held });
    renameSync(lockPath(root), `${lockPath(root)}.cu-${Date.now()}`);
  }
  mkdirSync(join(root, 'runtime'), { recursive: true });
  const lock = { ai, viec, luc: new Date().toISOString() };
  let fd;
  try { fd = openSync(lockPath(root), 'wx'); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('AI khác vừa giữ khóa trước.'); throw error; }
  try { writeFileSync(fd, JSON.stringify(lock, null, 2) + '\n'); } finally { closeSync(fd); }
  log(root, 'giu', lock);
  return lock;
}
export function releaseLock(root, ai) {
  const held = readLock(root);
  if (!held) return null;
  if (held.ai !== oneLine(ai)) throw new Error(`Khóa này của ${held.ai}, không phải của ${oneLine(ai) || '(thiếu --ai)'}.`);
  unlinkSync(lockPath(root));
  log(root, 'nha', held);
  return held;
}

// ---- Tự commit ----
const RULES = [
  ['khóa API hoặc token', /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{20,}|eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,})/],
  ['khóa riêng', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['mật khẩu hoặc token viết thẳng', /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|mat[_-]?khau)\b["']?\s*[:=]\s*["'][^"'\s$<{]{12,}["']/i],
  ['số điện thoại', /(?<![\d.\w-])(?:\+84|0)(?:3|5|7|8|9)\d{8}(?![\d\w])/],
  ['thư mục người dùng Windows', /\b[A-Z]:[\\/]+Users[\\/]+(?!(?:user|name|test|example|public|default|<|\$|%|\.))[A-Za-z0-9._-]+/i],
];
const EMAIL = /[A-Z0-9._%+-]+@((?:[A-Z0-9-]+\.)+[A-Z]{2,})/gi;
const SAFE_DOMAIN = /(?:^|\.)(?:example(?:\.(?:com|org|net))?|test|invalid|localhost|local|noreply\.github\.com|anthropic\.com)$/i;

export function scanLine(text, privatePatterns = []) {
  const found = RULES.filter(([, re]) => re.test(text)).map(([name]) => name);
  for (const match of text.matchAll(EMAIL)) if (!SAFE_DOMAIN.test(match[1])) { found.push('email'); break; }
  for (const word of privatePatterns) if (new RegExp(word, 'iu').test(text)) { found.push('tên riêng'); break; }
  return found;
}
export function scanDiff(diff, privatePatterns = []) {
  const problems = [];
  let file = '', line = 0, inHunk = false;
  for (const row of diff.split('\n')) {
    if (row.startsWith('diff --git ')) { inHunk = false; file = row.split(' b/').pop(); for (const kind of scanLine(file, privatePatterns)) problems.push(`${file}: ${kind} trong tên tệp`); }
    else if (row.startsWith('Binary files') && !row.endsWith('/dev/null differ')) problems.push(`${file}: tệp nhị phân, cần người xem rồi commit tay`);
    else if (row.startsWith('@@')) { inHunk = true; line = Number(/\+(\d+)/.exec(row)?.[1] ?? 0); }
    else if (inHunk && row.startsWith('+')) { for (const kind of scanLine(row.slice(1), privatePatterns)) problems.push(`${file}:${line}: ${kind}`); line++; }
  }
  return problems;
}

function git(root, args, env = {}) {
  const run = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...env } });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`git ${args[0]}: ${(run.stderr || run.stdout).trim().slice(0, 500)}`);
  return run.stdout;
}
export const dirtyFiles = root => git(root, ['status', '--porcelain']).split('\n').filter(Boolean);

function commitTitle(root, version) {
  try {
    const lines = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
    const at = lines.findIndex(l => l.trim() === `## ${version}`);
    const first = at < 0 ? null : lines.slice(at + 1).find(l => /^- |^## /.test(l));
    if (first?.startsWith('- ')) return `v${version}: ${first.slice(2).split(/(?<=\.)\s/)[0].slice(0, 100)}`;
  } catch {}
  return `v${version}`;
}

/** Commit tại chỗ khi phiên bản khác HEAD. Không bao giờ push. Có dấu hiệu lộ thông tin thì ném lỗi, không commit. */
export function autoCommit(root = ROOT, { title, trailer, force = false, expectedSourceHash, ai } = {}) {
  const lock = readLock(root);
  if (ai !== undefined && lock && lock.ai !== oneLine(ai)) throw new Error(`${lock.ai} đang sửa harness: ${lock.viec}. Commit lúc này sẽ cuốn theo việc dở của họ.`);
  if (!dirtyFiles(root).length) return { committed: false, reason: 'Không có thay đổi.' };
  const version = json(join(root, 'package.json')).version;
  const head = JSON.parse(git(root, ['show', 'HEAD:package.json'])).version;
  if (version === head && !force) return { committed: false, reason: `Phiên bản vẫn là ${version}. Tăng phiên bản, hoặc dùng --tieu_de cho thay đổi chỉ có script và tài liệu.` };
  if (expectedSourceHash && sourceHash(root) !== expectedSourceHash) throw new Error('Mã nguồn đã đổi sau khi dựng bản thử. Dựng và thử lại trước khi commit.');
  const { privatePatterns } = loadConfig(root);
  if (!privatePatterns?.length) throw new Error('runtime/harness-guard.json thiếu privatePatterns nên không quét được tên riêng.');
  const message = oneLine(title) || commitTitle(root, version);
  // Quét trên chỉ mục tạm để khi phát hiện vấn đề, chỉ mục thật vẫn nguyên.
  const temp = mkdtempSync(join(tmpdir(), 'harness-guard-'));
  try {
    const index = resolve(root, git(root, ['rev-parse', '--git-path', 'index']).trim());
    const env = { GIT_INDEX_FILE: join(temp, 'index') };
    if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE);
    git(root, ['add', '-A'], env);
    const tree = git(root, ['write-tree'], env).trim();
    const problems = scanDiff(git(root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', '-U0', 'HEAD'], env), privatePatterns);
    for (const kind of scanLine(`${message} ${oneLine(trailer)}`, privatePatterns)) problems.push(`tiêu đề commit: ${kind}`);
    if (problems.length) throw new Error(`Không commit vì kho này công khai:\n${problems.slice(0, 20).join('\n')}${problems.length > 20 ? `\n… và ${problems.length - 20} chỗ nữa` : ''}`);
    git(root, ['add', '-A']);
    if (git(root, ['write-tree']).trim() !== tree) throw new Error('Tệp vừa đổi trong lúc quét. Chạy lại.');
    git(root, ['commit', '-m', message, '-m', oneLine(trailer) || 'Auto-committed by harness-guard']);
  } finally { rmSync(temp, { recursive: true, force: true }); }
  const commit = git(root, ['rev-parse', '--short', 'HEAD']).trim();
  log(root, 'commit', { commit, message });
  return { committed: true, commit, message };
}

// ---- Điều kiện khởi động lại ----
const minutes = text => { const [h, m] = text.split(':').map(Number); return h * 60 + m; };
export function inWindow(date, { from, to } = WINDOW) {
  const now = date.getHours() * 60 + date.getMinutes(), a = minutes(from), b = minutes(to);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}
// msvcrt.locking của script Python chặn cả việc đọc byte đầu, nên đọc thử là biết khóa có người giữ.
export function fileHeld(path) {
  let fd;
  try { fd = openSync(path, 'r'); readSync(fd, Buffer.alloc(1), 0, 1, 0); return false; }
  catch (error) { if (error.code === 'ENOENT') return false; if (['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) return true; throw error; }
  finally { if (fd !== undefined) closeSync(fd); }
}
export function readVideos(dir) {
  const queue = join(dir, '_hang_doi');
  if (!existsSync(queue)) return [];
  return readdirSync(queue).filter(n => n.endsWith('.json')).map(name => {
    const path = join(queue, name);
    try { return { ...json(path), sua_luc: statSync(path).mtimeMs }; }
    catch { return { phim: name.slice(0, -5), trang_thai: 'khong_ro', sua_luc: 0 }; }
  });
}
const BUSY = new Set(['cho', 'dang_xuat', 'dang_ghep', 'khong_ro']);

export function restartBlockers(root = ROOT, { now = new Date(), emergency = '', ai = '' } = {}) {
  const config = loadConfig(root), blockers = [];
  const lock = readLock(root);
  if (lock && lock.ai !== oneLine(ai)) blockers.push(`${lock.ai} đang sửa harness: ${lock.viec}.`);
  const dirty = dirtyFiles(root);
  if (dirty.length) blockers.push(`Còn ${dirty.length} tệp chưa commit. Chạy lệnh luu trước.`);
  if (config.gatekeeperLock && fileHeld(config.gatekeeperLock)) blockers.push('Gác cổng Fanpage đang giữa lượt. Chờ khoảng một phút.');
  if (emergency) return blockers;
  if (!inWindow(now)) blockers.push(`Ngoài khung giờ ${WINDOW.from} đến ${WINDOW.to}.`);
  if (config.videoQueueDir) {
    const busy = readVideos(config.videoQueueDir).filter(v => BUSY.has(v.trang_thai));
    if (busy.length || fileHeld(join(config.videoQueueDir, '_hang_doi', 'runner.lock'))) blockers.push(`Hàng đợi video còn ${busy.length} phim.`);
  }
  return blockers;
}

/**
 * 25/12/2026: chạy bộ thử lúc đang xuất phim làm máy cạn bộ nhớ, phim đứng ở khung 840 trên 3.966 rồi phải xuất lại từ đầu.
 * Bộ xuất ghi sổ mỗi 60 khung và tự bỏ phim đứng 20 phút, nên sổ cũ hơn 25 phút là phim đã dừng.
 */
export function testBlockers(root = ROOT, now = Date.now()) {
  const { videoQueueDir } = loadConfig(root);
  const film = videoQueueDir ? readVideos(videoQueueDir).find(v => ['dang_xuat', 'dang_ghep'].includes(v.trang_thai) && now - v.sua_luc < 25 * 60_000) : undefined;
  return film ? [`Đang xuất phim ${film.phim} (${film.khung}/${film.so_khung} khung). Chạy đủ bộ thử lúc này làm máy cạn bộ nhớ và phim đứng giữa chừng. Chờ hàng đợi trống, hoặc chỉ chạy tệp cần thử bằng node --test.`] : [];
}

/** Lượt code_run đang chạy trên harness hiện tại. Không hỏi được (harness đang tắt) thì coi như không có. */
export async function runningCodeRuns(port = 39100) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/api/code-run/runs', { signal: AbortSignal.timeout(3000) });
    const body = await response.json();
    return (Array.isArray(body.runs) ? body.runs : []).filter(run => run.status === 'running').map(run => oneLine(run.task || run.id));
  } catch { return []; }
}

// ---- Thử sau khởi động ----
async function tool(name, args) {
  const response = await fetch('http://127.0.0.1:39104/mcp', { method: 'POST', signal: AbortSignal.timeout(60_000),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
  const body = await response.json();
  if (body.error || body.result?.isError) throw new Error(oneLine(JSON.stringify(body.error ?? body.result.content)));
  return body.result;
}
export async function smoke(root = ROOT) {
  const { videoQueueDir, python } = loadConfig(root);
  const checks = {
    doc_tab_chrome: async () => {
      const r = JSON.stringify(await tool('code_run', { task: 'Thử sau khởi động', code: CHROME_SAMPLE }));
      if (!/DOC_DUOC/.test(r)) throw new Error(oneLine(r));
    },
    code_mode: async () => {
      const r = JSON.stringify(await tool('code_run', { task: 'Thử sau khởi động', code: 'return "TONG_" + (20 + 22)' }));
      if (!r.includes('TONG_42')) throw new Error(oneLine(r));
    },
    // tu_kiem xếp phim giả vào hàng đợi trong thư mục tạm, không chạm hàng đợi thật.
    hang_doi_video: async () => {
      if (!videoQueueDir) throw new Error('Chưa cấu hình videoQueueDir');
      const run = spawnSync(python || 'python', ['-X', 'utf8', join(videoQueueDir, 'hang_doi_xuat.py'), 'tu_kiem'], { encoding: 'utf8', timeout: 300_000, windowsHide: true });
      if (run.status !== 0) throw new Error(oneLine(run.error?.message || run.stdout + run.stderr));
    },
  };
  const result = {};
  for (const [name, check] of Object.entries(checks)) {
    try { await (name === 'hang_doi_video' ? check() : retry(check, 90)); result[name] = 'đạt'; } catch (error) { result[name] = `HỎNG: ${oneLine(error.message)}`; }
  }
  result.ok = Object.values(result).every(v => v === 'đạt');
  log(root, 'thu', result);
  return result;
}
// Tiện ích trong Chrome cần vài chục giây để nối lại sau khi backend khởi động.
const CHROME_SAMPLE = `const tabs = ((await tools.coc_coc_tab({ action: "list" })).tabs || []).filter(t => t.browser === "chrome" && !t.discarded);
for (const t of tabs) { try { const s = await tools.coc_coc_inspect({ op: "snapshot", browser: t.browserId, tab_id: t.tabId, max_chars: 1000 }); if ((s.text || "").length > 20) return "DOC_DUOC"; } catch {} }
return "KHONG_DOC_DUOC, số tab Chrome: " + tabs.length;`;
const wait = ms => new Promise(done => setTimeout(done, ms));
async function retry(check, seconds) {
  for (const end = Date.now() + seconds * 1000; ;) {
    try { return await check(); } catch (error) { if (Date.now() >= end) throw error; await wait(5000); }
  }
}

// ---- Trang tình hình ----
function lastLine(path) {
  try { return JSON.parse(readFileSync(path, 'utf8').trimEnd().split('\n').pop()); } catch { return null; }
}
export function statusText(root = ROOT, now = new Date()) {
  const config = loadConfig(root), out = [];
  const version = path => { try { return json(path).version; } catch { return '?'; } };
  const state = (() => { try { return json(join(root, 'runtime', 'release-state.json')); } catch { return null; } })();
  const lock = readLock(root), dirty = dirtyFiles(root);
  out.push(`Cập nhật ${stamp(now)}.`, '', '## Đang sửa harness', '');
  out.push(lock ? `**${lock.ai}** từ ${stamp(new Date(lock.luc))}: ${lock.viec}${lockHours(lock, now) < STALE_HOURS ? '' : ` (quá ${STALE_HOURS} giờ, có thể phiên đã dừng)`}` : 'Không ai đang sửa.');
  out.push('', '## Harness', '', `- Đang chạy ${state?.current?.version ?? '?'}, mã nguồn ${version(join(root, 'package.json'))}, commit cuối: ${git(root, ['log', '-1', '--format=%h %s']).trim().slice(0, 110)}`);
  out.push(`- ${dirty.length ? `${dirty.length} tệp chưa commit` : 'Đã commit hết'}${state?.candidate ? `, bản chờ chuyển: ${state.candidate.version}` : ''}`);
  const blockers = restartBlockers(root, { now, ai: lock?.ai });
  out.push(`- Khởi động lại lúc này: ${blockers.length ? `chưa được. ${blockers.join(' ')}` : 'được.'}`);
  const warnings = [];
  if (config.videoQueueDir) {
    const videos = readVideos(config.videoQueueDir);
    const run = videos.find(v => ['dang_xuat', 'dang_ghep'].includes(v.trang_thai)), wait = videos.filter(v => v.trang_thai === 'cho'), bad = videos.filter(v => ['loi', 'khong_ro'].includes(v.trang_thai));
    out.push('', '## Xuất video', '', run ? `- Đang xuất ${run.phim}: ${run.khung}/${run.so_khung} khung, ${wait.length} phim chờ` : `- Không xuất, ${wait.length} phim chờ`);
    if (bad.length) out.push(`- Lỗi: ${bad.map(v => v.phim).join(', ')}`);
    const active = videos.filter(v => BUSY.has(v.trang_thai));
    const last = Math.max(0, ...videos.map(v => v.sua_luc));
    if (active.length && now - last > 2 * 3_600_000) warnings.push(`Hàng đợi video đứng yên từ ${stamp(new Date(last))}.`);
  }
  if (config.gatekeeperBeat) {
    const beat = lastLine(config.gatekeeperBeat), at = Date.parse(beat?.gio);
    out.push('', '## Gác cổng Fanpage', '', beat ? `- Lượt cuối ${stamp(new Date(at))}, ${beat.muc_moi ?? '?'} mục mới, ${beat.loi?.length ?? 0} lỗi` : '- Không đọc được nhịp tim');
    // Đầu giờ làm chờ đủ một giờ rồi mới báo, vì đêm gác cổng nghỉ.
    if (inWindow(now, { from: '08:30', to: '22:00' }) && !(now - at <= 3_600_000)) warnings.push(`Gác cổng im từ ${beat ? stamp(new Date(at)) : 'không rõ lúc nào'}.`);
  }
  out.push('', '## Cảnh báo', '', ...(warnings.length ? warnings.map(w => `- ${w}`) : ['Không có.']));
  return out.join('\n');
}
const PAGE = `# Tình hình

Đọc trang này đầu phiên thay cho cả nhật ký dài. Phần trên do script ghi. Phần "Việc dở" sửa tay.

${BEGIN}
${END}

## Việc dở

Mỗi việc một dòng: ngày, ai, việc, còn thiếu gì. Xong thì xóa dòng và ghi kết quả vào nhật ký. Không ghi tên, số điện thoại khách hay mật khẩu.

`;
export function writeStatusPage(root = ROOT, now = new Date()) {
  const path = loadConfig(root).statusPage;
  if (!path) return null;
  const text = existsSync(path) ? readFileSync(path, 'utf8') : PAGE;
  const a = text.indexOf(BEGIN), b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error(`${path} mất dấu TU DONG, không ghi đè.`);
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${text.slice(0, a)}${BEGIN}\n${statusText(root, now)}\n${text.slice(b)}`);
  renameSync(temp, path);
  return path;
}

const HELP = `node scripts/harness-guard.mjs <lệnh>
  xem                                   tình hình, gồm ai đang sửa
  giu --ai "Claude" --viec "sửa gì"     giữ khóa trước khi sửa harness (mã thoát 3: AI khác đang sửa)
  nha --ai "Claude"                     nhả khóa khi xong
  luu --ai "Claude" [--tieu_de ".."] [--ky "dòng cuối"]  quét rồi commit tại chỗ, không push
  khoi_dong [--ai ".."] [--khan "lý do"] [--cho 180] kiểm điều kiện khởi động lại, gồm lượt code_run đang chạy (mã thoát 1: chưa được)
  thu                                   thử 3 việc mẫu sau khởi động
  duoc_thu                              npm test hỏi trước khi chạy (mã thoát 1: đang xuất phim; NHD_TEST_KHI_XUAT_PHIM=1 để vẫn chạy)
  trang                                 ghi lại trang tình hình`;

async function cli() {
  const [command = 'xem', ...rest] = process.argv.slice(2), args = {};
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) throw new Error(`Không hiểu tham số ${rest[i]}`);
    args[rest[i].slice(2)] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  }
  const root = resolve(typeof args.root === 'string' ? args.root : ROOT), text = k => typeof args[k] === 'string' ? args[k] : '';
  const page = () => { try { writeStatusPage(root); } catch (error) { console.error(`Trang tình hình: ${error.message}`); } };
  if (command === 'xem') console.log(statusText(root));
  else if (command === 'giu') {
    try { takeLock(root, text('ai'), text('viec'), { takeStale: !!args.thay_khoa_cu }); } catch (error) { console.error(error.message); process.exitCode = 3; return; }
    page(); console.log('Đã giữ khóa.');
  } else if (command === 'nha') { console.log(releaseLock(root, text('ai')) ? 'Đã nhả khóa.' : 'Không có khóa.'); page(); }
  else if (command === 'luu') { console.log(JSON.stringify(autoCommit(root, { title: text('tieu_de'), trailer: text('ky'), force: !!text('tieu_de'), ai: text('ai') }))); page(); }
  else if (command === 'khoi_dong') {
    if (args.khan === true) throw new Error('--khan cần lý do.');
    // 15/12: khởi động lại giữa một lượt code_run làm lượt đó báo Bad Gateway và bỏ lại tab đã mở. --cho N: chờ tối đa N giây cho các lượt đang chạy xong.
    const waitS = Math.min(Math.max(Number(text('cho')) || 0, 0), 600);
    let blockers;
    for (const end = Date.now() + waitS * 1000; ;) {
      const busy = await runningCodeRuns();
      blockers = [...restartBlockers(root, { emergency: text('khan'), ai: text('ai') }), ...(busy.length ? ['Còn ' + busy.length + ' lượt code_run đang chạy: ' + busy.slice(0, 3).join(', ') + '.'] : [])];
      if (!blockers.length || Date.now() >= end) break;
      await wait(5000);
    }
    if (text('khan')) log(root, 'khoi_dong_khan', { ly_do: oneLine(args.khan), blockers });
    if (blockers.length) { console.error(blockers.join('\n')); process.exitCode = 1; } else console.log('Khởi động lại được.');
  } else if (command === 'thu') { const r = await smoke(root); console.log(JSON.stringify(r, null, 2)); if (!r.ok) process.exitCode = 1; }
  else if (command === 'duoc_thu') {
    const blockers = process.env.NHD_TEST_KHI_XUAT_PHIM === '1' ? [] : testBlockers(root);
    if (blockers.length) { console.error(blockers.join('\n')); process.exitCode = 1; }
  } else if (command === 'trang') console.log(writeStatusPage(root) ?? 'Chưa cấu hình statusPage.');
  else { console.log(HELP); if (command !== 'help') process.exitCode = 2; }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli().catch(error => { console.error(error.message); process.exitCode = 1; });
