import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { browserSaveAs, parseSaveDialog, saveDialogScript } from '../dist/save-dialog.js';

const b = s => Buffer.from(s, 'utf8').toString('base64');
function box(names, onSave = file => writeFileSync(file, 'x')) {
  let open = names.map((name, i) => ({ hwnd: 100 + i, name, title: 'Save As', page: 'Drive - Google Chrome', app: 'chrome' })); const calls = [];
  const drive = async r => { calls.push(r); if (r.op === 'list') return { dialogs: open }; open = open.filter(d => d.hwnd !== r.hwnd); if (r.op === 'save') onSave(r.text); return { dialogs: [], done: true }; };
  return { drive, calls, open: () => open.map(d => d.name) };
}
const dir = t => { const d = mkdtempSync(join(tmpdir(), 'luu-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const id = x => x;

test('lưu đúng hộp có tên được nêu, để nguyên hộp khác', async t => {
  const d = dir(t), f = box(['VID_1.mp4', 'hop dong.docx']), to = join(d, 'cảnh 1.mp4');
  const r = await browserSaveAs({ name: 'vid_1', path: to }, id, f.drive, 300);
  assert.deepEqual([r.state, r.path], ['xong', to]); assert.deepEqual(f.open(), ['hop dong.docx']);
});
test('không nêu tên, tên khớp hai hộp, không hộp nào: chưa bấm gì', async t => {
  const d = dir(t), f = box(['a.mp4', 'a (1).mp4']), path = join(d, 'x.mp4');
  await assert.rejects(browserSaveAs({ op: 'save', path }, id, f.drive), /Cần name/);
  await assert.rejects(browserSaveAs({ op: 'cancel' }, id, f.drive), /Cần name/);
  await assert.rejects(browserSaveAs({ name: 'a', path }, id, f.drive), /Có 2 hộp/);
  await assert.rejects(browserSaveAs({ name: 'zz', path, wait_ms: 0 }, id, f.drive), /Không thấy hộp.*a\.mp4/s);
  assert.equal(f.calls.some(c => c.op !== 'list'), false);
});
test('không ghi đè, không lưu vào thư mục chưa có, không ra ngoài vùng cho phép', async t => {
  const d = dir(t), f = box(['a.mp4']); writeFileSync(join(d, 'cu.mp4'), 'cũ');
  await assert.rejects(browserSaveAs({ name: 'a', path: join(d, 'cu.mp4') }, id, f.drive), /không ghi đè/);
  await assert.rejects(browserSaveAs({ name: 'a', path: join(d, 'khong', 'a.mp4') }, id, f.drive), /Chưa có thư mục/);
  await assert.rejects(browserSaveAs({ name: 'a', path: '/x' }, () => { throw new Error('Path is outside configured roots.'); }, f.drive), /outside/);
  assert.deepEqual(f.calls, []);
});
test('hộp đóng mà không thấy tệp ở đó thì báo lỗi; đang tải thì nói đang tải', async t => {
  const d = dir(t);
  await assert.rejects(browserSaveAs({ name: 'a', path: join(d, 'a.mp4') }, id, box(['a.mp4'], () => {}).drive, 100), /chưa thấy/);
  const r = await browserSaveAs({ name: 'a', path: join(d, 'a.mp4') }, id, box(['a.mp4'], f => writeFileSync(f + '.crdownload', 'x')).drive, 100);
  assert.equal(r.state, 'dang_tai'); assert.equal(existsSync(join(d, basename('a.mp4'))), false);
});
test('hủy đúng hộp; đọc kết quả của PowerShell; đường dẫn không lọt vào câu lệnh', async () => {
  const f = box(['a.mp4']); assert.deepEqual(await browserSaveAs({ op: 'cancel', name: 'a' }, id, f.drive), { ok: true, da_huy: 'a.mp4' }); assert.deepEqual(f.open(), []);
  assert.deepEqual(parseSaveDialog('list', `\r\n12|${b('phim mới.mp4')}|${b('Lưu Thành')}|${b('Drive')}|${b('chrome')}\r\n`).dialogs, [{ hwnd: 12, name: 'phim mới.mp4', title: 'Lưu Thành', page: 'Drive', app: 'chrome' }]);
  assert.match(parseSaveDialog('save', `STILL|${b('Đã có tệp này')}`).problem, /Đã có tệp này/); assert.equal(parseSaveDialog('save', 'OK').done, true);
  const s = saveDialogScript({ op: 'save', hwnd: 5, text: "D:/a'); calc" }); assert.equal(s.includes('calc'), false);
  assert.ok(Buffer.from(s, 'utf16le').toString('base64').length < 30000);
});
