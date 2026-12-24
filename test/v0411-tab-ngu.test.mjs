import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

// Chrome 132+ đóng băng tab nền: trang còn đó nhưng không chạy gì, nên mọi lệnh gửi vào trang chỉ treo tới hết hạn.
const bgSource = readFileSync(new URL('../browser-extension/chat-health/background.js', import.meta.url), 'utf8');
const event = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); }, removeListener() {} });

function extension({ tab, agentWindow = false }) {
  const calls = [], responses = [], debug = [];
  const local = agentWindow ? { nhdAgentWindowId: tab.windowId } : {}, session = agentWindow ? { nhdAgentWindowId: tab.windowId, nhdAgentTabIds: [tab.id] } : {};
  const chrome = {
    storage: { local: { get: async () => ({ ...local }), set: async v => { Object.assign(local, v); } }, session: { get: async () => ({ ...session }), set: async v => { Object.assign(session, v); } } },
    runtime: { onMessage: event(), onStartup: event(), onInstalled: event() },
    tabs: {
      onRemoved: event(), onUpdated: event(), onActivated: event(), onCreated: event(),
      query: async () => [{ ...tab }], get: async () => ({ ...tab }),
      update: async (_id, changes) => { calls.push('update'); Object.assign(tab, changes); return { ...tab }; },
      sendMessage: async (_id, message) => { calls.push('sendMessage'); return tab.frozen ? new Promise(() => {}) : { id: message.command.id, ok: true, result: { text: 'đọc được' } }; },
    },
    windows: { get: async id => ({ id, type: 'normal', incognito: false }) },
    scripting: { executeScript: async () => { calls.push('executeScript'); return tab.frozen ? new Promise(() => {}) : [{ result: null }]; } },
    alarms: { onAlarm: event(), get: async () => undefined, create: async () => {}, clear: async () => true },
    debugger: { onDetach: event(), onEvent: event(), attach: async () => { debug.push('attach'); }, detach: async () => {}, sendCommand: async (_t, method, args) => { debug.push(method); if (method === 'Page.setWebLifecycleState' && args.state === 'active') tab.frozen = false; return {}; } },
  };
  const fetch = async (url, opts) => {
    const path = new URL(url).pathname, body = JSON.parse(opts.body || '{}');
    if (path.endsWith('/next')) return new Promise(() => {});
    if (/\/(image-)?result$/.test(path)) responses.push(body);
    if (path.endsWith('/sync-tabs')) calls.push(['sync', body.tabs]);
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const ctx = vm.createContext({ chrome, fetch, setTimeout, clearTimeout, console, Date, crypto: webcrypto, navigator: { userAgent: 'Chrome/159.0' } });
  vm.runInContext(bgSource, ctx);
  // Lúc khởi động tiện ích tự nối lại các tab đang mở; chỉ tính những gì xảy ra sau đó.
  let started = false;
  const send = async cmd => { await vm.runInContext('syncPending', ctx); if (!started) { started = true; await new Promise(r => setImmediate(r)); calls.length = 0; debug.length = 0; } ctx.cmd = cmd; await vm.runInContext('dispatchCommand(cmd)', ctx); return responses.at(-1); };
  return { calls, debug, send, tab };
}
const frozenTab = extra => ({ id: 41, windowId: 1, url: 'https://example.test/tim', title: 'Tìm', active: false, status: 'complete', discarded: false, frozen: true, autoDiscardable: true, ...extra });
const command = (type, payload = {}) => ({ id: 'coc-' + type, tabId: 41, type, payload, expiresAt: Date.now() + 3000 });

test('tab của người dùng bị đóng băng: báo ngay, không gửi lệnh vào trang', async () => {
  const f = extension({ tab: frozenTab() });
  for (const type of ['snapshot', 'inspect', 'click']) {
    const t0 = Date.now(), r = await f.send(command(type));
    assert.equal(r.ok, false); assert.match(r.error, /^tab_sleeping: .*withTab/); assert.ok(Date.now() - t0 < 500);
  }
  assert.ok(!f.calls.includes('sendMessage') && !f.calls.includes('executeScript'), 'không được chạm vào trang đang ngủ');
  assert.deepEqual(f.debug, [], 'không gắn trình gỡ lỗi vào tab của người dùng');
});

test('hỏi trang đang mở gì thì vẫn trả lời được, kèm frozen', async () => {
  const f = extension({ tab: frozenTab() }), r = await f.send(command('page_info'));
  assert.equal(r.ok, true); assert.equal(r.result.title, 'Tìm'); assert.equal(r.result.url, 'https://example.test/tim'); assert.equal(r.result.frozen, true);
});

test('lưu ảnh từ tab đóng băng báo tab_frozen ngay', async () => {
  const f = extension({ tab: frozenTab() });
  const r = await f.send({ id: 'coc-anh', tabId: 41, type: 'browser_command', payload: { action: 'save_image', tabId: 41, expectedUrl: 'https://example.test/tim', altContains: 'x' }, expiresAt: Date.now() + 3000 });
  assert.equal(r.ok, true); assert.equal(r.result.ok, false); assert.equal(r.result.reason, 'tab_frozen');
});

test('tab của cửa sổ làm việc được đánh thức rồi đọc bình thường', async () => {
  const f = extension({ tab: frozenTab(), agentWindow: true }), r = await f.send(command('snapshot'));
  assert.equal(r.ok, true, r.error); assert.equal(r.result.text, 'đọc được');
  assert.ok(f.debug.includes('Page.setWebLifecycleState'));
});

test('danh sách tab chỉ ghi frozen khi tab đang ngủ', async () => {
  const ngu = extension({ tab: frozenTab() }), thuc = extension({ tab: frozenTab({ frozen: false }) });
  const list = async f => (await f.send({ id: 'coc-ds', tabId: 41, type: 'browser_command', payload: { action: 'list_tabs' }, expiresAt: Date.now() + 3000 })).result.tabs[0];
  assert.equal((await list(ngu)).frozen, true); assert.ok(!('frozen' in await list(thuc)));
});

test('máy chủ giữ frozen từ lần đồng bộ và báo tab_sleeping khi hết hạn', async () => {
  const service = new CocCocBridgeService({ audit() {} });
  const sync = tab => service.syncTabs({ browserId: 'b-0123456789abcdef', browser: 'Chrome', tabs: [tab] });
  sync({ tabId: 7, url: 'https://example.test/a', title: 'A', frozen: true });
  assert.equal(service.listTabs()[0].frozen, true);
  await assert.rejects(service.pageInfo(service.listTabs()[0].tabId, 'b-0123456789abcdef'), /^Error: tab_sleeping:/);
  sync({ tabId: 7, url: 'https://example.test/a', title: 'A' });
  assert.ok(!('frozen' in service.listTabs()[0]));
});

test('tab không phải trang web thì nói rõ lý do', async () => {
  const service = new CocCocBridgeService({ audit() {} });
  service.syncTabs({ browserId: 'b-0123456789abcdef', browser: 'Chrome', tabs: [{ tabId: 7, url: 'https://example.test/a', title: 'A' }] });
  const [{ tabId }] = service.listTabs();
  await assert.rejects(service.pageInfo(tabId + 1, 'b-0123456789abcdef'), /bridge_missing: .*not connected.*about:blank/);
});
