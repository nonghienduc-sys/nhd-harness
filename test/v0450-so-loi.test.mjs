import test from 'node:test';
import assert from 'node:assert/strict';
import { errorLine, fixedLine, openErrors, readErrors, seenBefore } from '../dist/error-log.js';
import { hintFor } from '../dist/code-run-hints.js';
import { isAppendOnlyLog } from '../dist/housekeeping.js';

const OLD = `# Sổ lỗi
## 14/12 12:47 — Chrome nhảy lên trước (ĐÃ SỬA, tiện ích 0.5.27)
- Hiện tượng: x
- 17/12/2026 9:43 | scripts.doc_thong_bao_fb | "Chưa thấy thông báo" | tìm khách | tạm: withTab rồi t.read()
- 30/12/2026 23:59 | ĐÃ RÀ SỔ | mọi mục phía trên đã đối chiếu
- 31/12/2026 06:00 | scripts.doc_thong_bao_fb | lỗi "Chưa thấy thông báo" | tìm khách | cách tạm: withTab trang notifications

## 31/12/2026 18:12 - code_run (lang py) - Claude, lượt tìm khách
- Lỗi: rule_id=fin.action chặn nhầm chuỗi base64
- Xử lý tạm: device_commit_files
31/12/2026 19:00 | t.upload | tệp không lên | bài ảnh
một dòng chữ thường 31/12 không phải lỗi
`;
test('sổ ghi tay kiểu cũ vẫn đọc được, chỉ tính phần sau lần rà gần nhất', () => {
  const e = readErrors(OLD);
  assert.deepEqual(e.map(x => x.cong_cu.slice(0, 24)), ['scripts.doc_thong_bao_fb', 'code_run (lang py) - Clau', 't.upload'].map(x => x.slice(0, 24)));
  assert.match(e[1].loi, /fin\.action/); assert.equal(e[0].cach_tam, 'withTab trang notifications');
  assert.deepEqual(readErrors(OLD).map(x => x.ma), e.map(x => x.ma));
});
test('ghi, gặp lại, đánh dấu đã sửa', () => {
  const at = new Date(2026, 11, 31, 8, 5), note = { cong_cu: 'doc_thong_bao_fb', loi: 'báo "Chưa thấy thông báo" | dù có\nthông báo', cach_tam: 'đọc tay', ai: 'Antigravity' };
  const before = seenBefore(readErrors(OLD), note);
  assert.equal(before.so_lan_truoc, 1); assert.equal(before.cach_tam, 'withTab trang notifications');
  const { ma, line } = errorLine(note, '0.45.0', at);
  assert.equal(line.split('\n').length, 1);
  const text = OLD + line + '\n', open = openErrors(readErrors(text));
  assert.equal(open[0].so_lan, 2); assert.ok(open[0].ma.includes(ma)); assert.equal(open[0].cach_tam, 'đọc tay');
  const closed = readErrors(text + fixedLine(open[0].ma, 'bỏ mốc 500 điểm ảnh', '0.45.0', at) + '\n');
  assert.equal(openErrors(closed).length, 2);
  assert.match(seenBefore(closed, note).tung_sua, /500 điểm ảnh/);
  assert.equal(openErrors(readErrors(text), 'upload').length, 1);
  assert.equal(seenBefore(readErrors(text), { cong_cu: 'office_read', loi: 'Chưa thấy thông báo' }), undefined);
});
test('khóa bí mật không vào sổ; tệp sổ chỉ được nối thêm', () => {
  const { line } = errorLine({ cong_cu: 'x', loi: 'Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz123456' }, '0.45.0');
  assert.doesNotMatch(line, /abcdefghijklmnop/);
  assert.equal(isAppendOnlyLog('C:/ProgramData/X/SO_LOI_HARNESS.md'), true);
});
test('chỉ nhắc ghi sổ khi công cụ hỏng, một lần cho một chat', () => {
  const run = error => ({ ok: false, error, calls: [{ name: 'coc_coc_click', status: 'err' }], callCount: 1, logs: [] });
  assert.equal(hintFor('sl', { code: 'x' }, run('Path is not a file')), null);
  assert.match(hintFor('sl', { code: 'x' }, run('page_slow: no answer')), /coc_coc_click.*so_loi/);
  assert.equal(hintFor('sl', { code: 'x' }, run('page_slow: no answer')), null);
});
