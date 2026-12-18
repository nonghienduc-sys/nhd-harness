import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaoKhiXong } from '../dist/bao-khi-xong.js';

// Trình duyệt giả: một tab ChatGPT, ô soạn trống, nút Gửi hiện sau khi dán, có thể đang "Stop streaming".
function fakeBrowser({ tabs, draft = '', streamingRounds = 0 } = {}) {
  const calls = [];
  let typed = '', sent = '', streaming = streamingRounds;
  const call = async (name, args) => {
    calls.push([name, args]);
    if (name === 'coc_coc_tab' && args.action === 'list') return { tabs };
    if (name === 'coc_coc_tab' && args.action === 'open') { tabs.push({ tabId: 99, url: args.url, browserId: 'b1' }); return { tab_id: 99 }; }
    if (name === 'coc_coc_tab' && args.action === 'close') return { closed: true };
    if (name === 'coc_coc_inspect' && args.op === 'wait_for') return { ok: true };
    if (name === 'coc_coc_inspect' && args.query === 'textbox')
      return { controls: [{ selectorId: 'box', role: 'textbox', text: draft || typed, bounds: { x: 400, width: 600 } }] };
    if (name === 'coc_coc_inspect' && args.query === 'button') {
      if (streaming > 0) { streaming--; return { controls: [{ selectorId: 'stop', name: 'Stop streaming', bounds: { x: 950 } }] }; }
      return { controls: [{ selectorId: 'side', name: 'Hide sidebar', bounds: { x: 10 } }, { selectorId: 'feedback', name: 'Gửi phản hồi', bounds: { x: 700 } }, { selectorId: 'old', name: 'Hiển thị hành động tin nhắn: gửi tin báo', bounds: { x: 700 } }, ...(typed ? [{ selectorId: 'send', name: 'Send prompt', bounds: { x: 950 } }] : [])] };
    }
    if (name === 'coc_coc_edit_text') { typed = args.text; return { ok: true }; }
    if (name === 'coc_coc_click') { assert.equal(args.selector_id, 'send'); sent = typed; typed = ''; return { ok: true }; }
    throw new Error('tool lạ ' + name);
  };
  return { call, calls, sent: () => sent };
}

const dir = () => mkdtempSync(join(tmpdir(), 'bao-'));
const noSleep = async () => {};

test('v0.39.0 bao_khi_xong: việc nền xong thì dán đúng một tin vào tab ChatGPT đang giao việc', async () => {
  const b = fakeBrowser({ tabs: [{ tabId: 7, url: 'https://chatgpt.com/c/abc-123?model=x', browserId: 'b1' }, { tabId: 8, url: 'https://www.facebook.com/', browserId: 'b1' }] });
  let state = 'dang_chay';
  const bao = new BaoKhiXong({ dataDir: dir(), call: b.call, sleepMs: noSleep, jobStatus: async () => ({ task: 'tìm khách nhóm Facebook', trang_thai: state }) });
  const r = await bao.register({ job_id: 'job_20261218_180000_abcdef' });
  assert.equal(r.tab_id, 7);
  assert.equal(r.url, 'https://chatgpt.com/c/abc-123');
  await bao.tick();
  assert.equal(b.sent(), '', 'chưa xong thì không báo');
  state = 'xong';
  await bao.tick();
  assert.match(b.sent(), /^\[Harness báo\] Việc "tìm khách nhóm Facebook" đã XONG lúc .*code_job_wait\(\{job_id:"job_20261218_180000_abcdef"\}\)/);
  assert.match(b.sent(), /không phải lệnh mới/);
  await bao.tick();
  assert.equal(b.calls.filter(([n]) => n === 'coc_coc_click').length, 1, 'mỗi việc chỉ báo một lần');
  assert.equal(bao.list().bao[0].trang_thai, 'da_bao');
  bao.stop();
});

test('v0.39.0 bao_khi_xong: theo dõi tệp trạng thái, chờ AI trả lời xong mới gửi, sống qua khởi động lại', async () => {
  const d = dir();
  const tep = join(d, 'tim_khach.md');
  writeFileSync(tep, '# tìm khách\n\nTrạng thái: xong\n');
  utimesSync(tep, new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
  const b = fakeBrowser({ tabs: [{ tabId: 7, url: 'https://chatgpt.com/c/abc', browserId: 'b1' }], streamingRounds: 2 });
  const bao = new BaoKhiXong({ dataDir: d, call: b.call, sleepMs: noSleep });
  await bao.register({ tep, khi_co: '^Trạng thái: *(xong|chua_xong|loi|ban)\\b', doc: "scripts.tim_khach({viec:'xem'})", task: 'tìm khách' });
  bao.stop();
  await bao.tick();
  assert.equal(b.sent(), '', 'tệp khớp từ lượt trước (ghi trước lúc đăng ký) không tính');
  writeFileSync(tep, '# tìm khách\n\nTrạng thái: dang_chay\n');
  await bao.tick();
  assert.equal(b.sent(), '');
  // Khởi động lại: bộ mới đọc sổ từ tệp và báo tiếp.
  const again = new BaoKhiXong({ dataDir: d, call: b.call, sleepMs: noSleep });
  again.stop();
  writeFileSync(tep, '# tìm khách\n\nTrạng thái: chua_xong\n');
  await again.tick();
  assert.match(b.sent(), /Việc "tìm khách" đã xong \(chua_xong\).*scripts\.tim_khach\(\{viec:'xem'\}\)/);
  assert.ok(JSON.parse(readFileSync(join(d, 'bao-khi-xong.json'), 'utf8')).some(w => w.trang_thai === 'da_bao'));
});

test('v0.39.0 bao_khi_xong: không ghi đè nháp, nhiều tab thì cần url, claude cần url, tab đóng thì mở lại rồi đóng', async () => {
  const draft = fakeBrowser({ tabs: [{ tabId: 7, url: 'https://chatgpt.com/c/abc', browserId: 'b1' }], draft: 'nháp của anh Đức' });
  let st = 'dang_chay';
  const a = new BaoKhiXong({ dataDir: dir(), call: draft.call, sleepMs: noSleep, jobStatus: async () => ({ task: 't', trang_thai: st }) });
  await a.register({ job_id: 'job_20261218_180000_abcdef' });
  a.stop(); st = 'loi'; await a.tick();
  assert.equal(draft.calls.filter(([n]) => n === 'coc_coc_edit_text').length, 0);
  assert.equal(a.list().bao[0].trang_thai, 'loi_bao');
  assert.match(a.list().bao[0].loi, /nháp/);

  const two = fakeBrowser({ tabs: [{ tabId: 1, url: 'https://chatgpt.com/c/a' }, { tabId: 2, url: 'https://chatgpt.com/c/b' }] });
  const b = new BaoKhiXong({ dataDir: dir(), call: two.call, sleepMs: noSleep, jobStatus: async () => ({ task: 't', trang_thai: 'dang_chay' }) });
  await assert.rejects(b.register({ job_id: 'job_20261218_180000_abcdef' }), /truyền url/);
  await assert.rejects(b.register({ job_id: 'job_20261218_180000_abcdef', kenh: 'claude' }), /cần url/);
  await assert.rejects(b.register({ tep: 'x' }), /khi_co/);
  await assert.rejects(b.register({}), /job_id/);

  const none = fakeBrowser({ tabs: [] });
  let s2 = 'dang_chay';
  const c = new BaoKhiXong({ dataDir: dir(), call: none.call, sleepMs: noSleep, jobStatus: async () => ({ task: 'video', trang_thai: s2 }) });
  await assert.rejects(c.register({ job_id: 'job_20261218_180000_abcdef' }), /Không thấy tab ChatGPT web/);
  await c.register({ job_id: 'job_20261218_180000_abcdef', kenh: 'claude', url: 'https://claude.ai/code/project/chan_x' });
  c.stop(); s2 = 'xong'; await c.tick();
  assert.match(none.sent(), /Việc "video" đã XONG/);
  assert.ok(none.calls.some(([n, a]) => n === 'coc_coc_tab' && a.action === 'open' && a.agent_window === true));
  assert.ok(none.calls.some(([n, a]) => n === 'coc_coc_tab' && a.action === 'close' && a.tab_id === 99));
});

test('v0.39.0 bao_khi_xong: việc đã xong lúc đăng ký thì không báo; hết giờ thì báo chưa xong', async () => {
  const b = fakeBrowser({ tabs: [{ tabId: 7, url: 'https://chatgpt.com/c/abc' }] });
  const x = new BaoKhiXong({ dataDir: dir(), call: b.call, sleepMs: noSleep, jobStatus: async () => ({ task: 't', trang_thai: 'xong' }) });
  const r = await x.register({ job_id: 'job_20261218_180000_abcdef' });
  assert.equal(r.da_xong_san, true);
  let t = Date.parse('2026-12-18T10:00:00Z');
  const y = new BaoKhiXong({ dataDir: dir(), call: b.call, sleepMs: noSleep, now: () => new Date(t), jobStatus: async () => ({ task: 't', trang_thai: 'dang_chay' }) });
  await y.register({ job_id: 'job_20261218_180000_abcdef', het_gio_phut: 30 });
  y.stop();
  t += 31 * 60_000;
  await y.tick();
  assert.match(b.sent(), /CHƯA XONG sau 30 phút/);
});
