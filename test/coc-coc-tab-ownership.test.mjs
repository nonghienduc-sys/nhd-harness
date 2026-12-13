import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../dist/db.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';
import { InputLanes, TabOwnership, runWithTabOwner, tabOwnerLabel } from '../dist/tab-ownership.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'nhd-tab-owner-'));
  const store = new Store(join(root, 'locks.sqlite'));
  t.after(() => { store.db.close(); rmSync(root, { recursive: true, force: true }); });
  const bridge = new CocCocBridgeService(store);
  bridge.accessModeSettings = () => ({ mode: 'open' });
  const url = 'https://example.test/page';
  const tabs = [{ tabId: 1, url, title: 'Tab cua Duc', active: true }];
  const calls = [];
  let nextId = 100;
  bridge.syncTabs({ tabs, browserId: 'b-testbrowser01', browser: 'chrome', extensionVersion: '0.5.30' });
  bridge.issue = async (tabId, type, payload) => {
    calls.push({ tabId, type, payload });
    if (type === 'browser_command' && payload.action === 'create_tab') {
      const tab = { tabId: nextId++, url: payload.url, title: 'Tab viec', active: false, agentWindow: payload.agentWindow === true };
      tabs.push(tab); bridge.syncTabs({ tabs, browserId: 'b-testbrowser01', browser: 'chrome', extensionVersion: '0.5.30' });
      return { ok: true, result: { tab } };
    }
    if (type === 'browser_command' && payload.action === 'close_tab') {
      const i = tabs.findIndex(x => x.tabId === payload.tabId); if (i >= 0) tabs.splice(i, 1); bridge.syncTabs({ tabs, browserId: 'b-testbrowser01', browser: 'chrome', extensionVersion: '0.5.30' });
      return { ok: true, result: { ok: true, closed: true } };
    }
    if (type === 'browser_command' && payload.action === 'navigate_tab') return { ok: true, result: { tab: { tabId: payload.tabId, url: payload.url } } };
    if (type === 'browser_command' && payload.action === 'list_tabs') return { ok: true, result: { tabs: tabs.map(x => ({ ...x })) } };
    throw new Error('Unexpected fake transport request: ' + type + ' ' + payload?.action);
  };
  const as = (task, fn) => runWithTabOwner(tabOwnerLabel(undefined, task), fn);
  return { bridge, calls, url, as, tabs };
}

test('viec khac khong dong, khong chuyen trang duoc tab cua viec da mo no', async t => {
  const f = fixture(t);
  const opened = await f.as('Quan tri Fanpage', () => f.bridge.tabAction({ action: 'open', url: f.url, agentWindow: true }));
  const id = opened.tab_id;
  const before = f.calls.length;
  await assert.rejects(f.as('Tim khach group', () => f.bridge.tabAction({ action: 'close', tabId: id })), /tab_cua_viec_khac: .*Quan tri Fanpage/);
  await assert.rejects(f.as('Tim khach group', () => f.bridge.tabAction({ action: 'navigate', tabId: id, url: f.url })), /tab_cua_viec_khac/);
  await assert.rejects(f.bridge.tabAction({ action: 'close', tabId: id }), /tab_cua_viec_khac/);
  assert.equal(f.calls.length, before);
  const listed = await f.as('Tim khach group', () => f.bridge.tabAction({ action: 'list' }));
  const row = listed.tabs.find(x => x.tabId === id);
  assert.match(row.chu, /Quan tri Fanpage/);
  assert.equal(row.cua_minh, false);
  const closed = await f.as('Quan tri Fanpage', () => f.bridge.tabAction({ action: 'close', tabId: id }));
  assert.equal(closed.ok, true);
});

test('khong dong tab nguoi dung neu khong ghi ro allow_user_tab', async t => {
  const f = fixture(t);
  const userTab = [...(await f.bridge.tabAction({ action: 'list' })).tabs].find(x => x.title === 'Tab cua Duc').tabId;
  const before = f.calls.length;
  await assert.rejects(f.as('Viec A', () => f.bridge.tabAction({ action: 'close', tabId: userTab })), /tab_cua_nguoi_dung/);
  assert.equal(f.calls.length, before);
  const r = await f.as('Viec A', () => f.bridge.tabAction({ action: 'close', tabId: userTab, allowUserTab: true }));
  assert.equal(r.ok, true);
});

test('tab cua viec im lang qua lau thi viec khac don duoc', async t => {
  let now = 1_000_000;
  const owners = new TabOwnership(60_000, () => now);
  owners.claim(5, 'viec:A');
  assert.throws(() => owners.assertUsable(5, 'viec:B', 'close'), /tab_cua_viec_khac/);
  owners.assertUsable(5, 'viec:A', 'close');
  now += 61_000;
  owners.assertUsable(5, 'viec:B', 'close');
  owners.alive = o => o !== 'task:x';
  owners.claim(6, 'task:x');
  owners.assertUsable(6, 'viec:B', 'close');
});

test('thao tac that xep hang theo trinh duyet, het gio thi bao ro va khong chay', async () => {
  const lanes = new InputLanes(200);
  const order = [];
  let release;
  const first = lanes.run('chrome', 'viec "A" (type, tab 7)', () => new Promise(r => { order.push('A start'); release = () => { order.push('A end'); r('A'); }; }));
  const second = lanes.run('chrome', 'viec "B"', async () => { order.push('B'); return 'B'; });
  const other = await lanes.run('coccoc', 'viec "C"', async () => 'C');
  assert.equal(other, 'C');
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(order, ['A start']);
  release();
  assert.equal(await first, 'A');
  assert.equal(await second, 'B');
  assert.deepEqual(order, ['A start', 'A end', 'B']);
  let hold;
  const busy = lanes.run('chrome', 'viec "A" (type, tab 7)', () => new Promise(r => { hold = r; }));
  await assert.rejects(lanes.run('chrome', 'viec "B"', async () => { throw new Error('khong duoc chay'); }), /ban_phim_that_dang_ban: viec "A" \(type, tab 7\)/);
  const third = lanes.run('chrome', 'viec "D"', async () => 'D');
  hold('x'); await busy;
  assert.equal(await third, 'D');
});

test('mo tab trong cua so lam viec cho luot go phim that', async t => {
  const f = fixture(t);
  f.bridge.inputLanes.waitMs = 100;
  let hold;
  const busy = f.bridge.inputLanes.run('b-testbrowser01', 'viec "A" (type, tab 1)', () => new Promise(r => { hold = r; }));
  await assert.rejects(f.as('Viec B', () => f.bridge.tabAction({ action: 'open', url: f.url, agentWindow: true })), /ban_phim_that_dang_ban/);
  assert.equal(f.calls.length, 0);
  hold(); await busy;
  const ok = await f.as('Viec B', () => f.bridge.tabAction({ action: 'open', url: f.url, agentWindow: true }));
  assert.equal(typeof ok.tab_id, 'number');
});
