import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

// Trang treo giữa lệnh thì không bao giờ trả lời. Trước 0.5.48 hàng đợi của tab đó kẹt mãi: không đóng được tab,
// và Tiện ích tưởng mình đang bận nên không tự nạp bản mới. Gặp thật ngày 24/12/2026, tab kẹt từ 11:41 tới đêm.
const source = readFileSync(new URL('../browser-extension/chat-health/background.js', import.meta.url), 'utf8');
const event = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {} });

function extension(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const tab = { id: 41, windowId: 1, url: 'https://example.test/tim', title: 'Tìm', active: false, status: 'complete', discarded: false, autoDiscardable: true };
  const other = { ...tab, id: 42, url: 'https://example.test/khac' };
  const answers = new Map(), sent = [], removed = []; let hung = true, reloads = 0;
  const chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} }, session: { get: async () => ({}), set: async () => {} } },
    runtime: { onMessage: event(), onStartup: event(), onInstalled: event(), getURL: path => 'http://disk.test/' + path, getManifest: () => ({ version: '1' }), reload: () => { reloads++; } },
    tabs: {
      onRemoved: event(), onUpdated: event(), onActivated: event(), onCreated: event(),
      query: async query => query.active ? [other] : [tab, other], get: async id => ({ ...(id === 42 ? other : tab) }), update: async () => tab,
      sendMessage: async (id, message) => { sent.push([id, message.command.id]); return hung && id === 41 ? new Promise(() => {}) : { id: message.command.id, ok: true, result: { text: 'đọc được' } }; },
      remove: async id => { removed.push(id); }, create: async ({ url }) => ({ ...other, id: 43, url }),
    },
    windows: { get: async id => ({ id, type: 'normal', incognito: false }) },
    scripting: { executeScript: async () => hung ? new Promise(() => {}) : [{ result: false }] },
    alarms: { onAlarm: event(), get: async () => undefined, create: async () => {}, clear: async () => true },
  };
  const fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    if (path === '/manifest.json') return { ok: true, json: async () => ({ version: '2' }) };
    if (path.endsWith('/next')) return new Promise(() => {});
    if (path.endsWith('/result')) { const body = JSON.parse(opts.body); answers.set(body.id, body); }
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const ctx = vm.createContext({ chrome, fetch, setTimeout: (...a) => setTimeout(...a), clearTimeout: id => clearTimeout(id), console, Date, crypto: webcrypto, navigator: { userAgent: 'Chrome/159.0' } });
  vm.runInContext(source, ctx);
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(done => setImmediate(done)); };
  return {
    answers, sent, removed, settle, wake: () => { hung = false; }, reloads: () => reloads,
    pass: async ms => { t.mock.timers.tick(ms); await settle(); },
    queue: async (id, type, payload = {}, tabId = 41, timeoutMs = 5000) => { ctx.cmd = { id, tabId, type, payload, expiresAt: Date.now() + timeoutMs }; vm.runInContext('void queueCommand(cmd)', ctx); await settle(); },
    alarm: async () => { chrome.alarms.onAlarm.listeners[0]({ name: vm.runInContext('POLL_ALARM', ctx) }); await settle(); },
  };
}

test('đóng được tab treo ngay khi lệnh trước đã hết hạn', async t => {
  const f = extension(t);
  await f.queue('doc', 'snapshot');
  await f.queue('dong', 'browser_command', { action: 'close_tab', tabId: 41 }, 41, 20000);
  await f.pass(4000); assert.deepEqual(f.removed, [], 'lệnh trước còn hạn thì chưa được đóng');
  await f.pass(1000); await f.pass(1500);
  assert.deepEqual(f.removed, [41]); assert.equal(f.answers.get('dong').ok, true);
});

test('lệnh thường chờ thêm 30 giây sau hạn của lệnh treo, để không chen vào lệnh có thể còn đang gõ', async t => {
  const f = extension(t);
  await f.queue('go', 'edit_text'); await f.queue('go-lai', 'edit_text', {}, 41, 60000);
  await f.pass(34000); assert.deepEqual(f.sent.map(([, id]) => id), ['go']);
  f.wake(); await f.pass(1000);
  assert.deepEqual(f.sent.map(([, id]) => id), ['go', 'go-lai']); assert.equal(f.answers.get('go-lai').ok, true);
});

test('tab treo không giữ tab khác lại', async t => {
  const f = extension(t);
  await f.queue('doc', 'snapshot'); await f.queue('doc-khac', 'snapshot', {}, 42);
  assert.equal(f.answers.get('doc-khac').ok, true);
});

test('mở tab và liệt kê tab không xếp sau lệnh đang chạy của tab được mượn làm đường đi', async t => {
  const f = extension(t);
  await f.queue('doc', 'snapshot');
  await f.queue('mo', 'browser_command', { action: 'create_tab', url: 'https://example.test/moi' });
  await f.queue('liet-ke', 'browser_command', { action: 'list_tabs' });
  assert.equal(f.answers.get('mo')?.ok, true); assert.equal(f.answers.get('liet-ke')?.ok, true);
});

test('Tiện ích tự nạp bản mới sau khi lệnh treo hết thời gian, không nạp giữa chừng', async t => {
  const f = extension(t);
  await f.queue('go', 'edit_text');
  await f.alarm(); await f.pass(20000); await f.alarm(); assert.equal(f.reloads(), 0, 'còn lệnh đang chạy thì chưa nạp');
  await f.pass(15000); await f.alarm(); assert.equal(f.reloads(), 1);
});

test('lệnh đọc hết hạn thì lệnh sau được chạy ngay, không chờ thêm 30 giây', async t => {
  const f = extension(t);
  await f.queue('doc', 'snapshot'); await f.queue('doc-lai', 'inspect', {}, 41, 60000);
  await f.pass(4000); assert.deepEqual(f.sent.map(([, id]) => id), ['doc']);
  await f.pass(1000); await f.pass(100); assert.deepEqual(f.sent.map(([, id]) => id), ['doc', 'doc-lai']);
});
