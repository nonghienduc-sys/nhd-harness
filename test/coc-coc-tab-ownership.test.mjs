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

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('phim go lien tay cua mot viec khong bi viec khac chen giua', async () => {
  const lanes = new InputLanes(3000, undefined, 150, 5000);
  const order = [];
  const key = k => lanes.run('chrome', 'viec "A"', async () => { order.push(k); }, 'viec:A', true);
  await key('3');
  const other = lanes.run('chrome', 'viec "B"', async () => { order.push('B bam'); await sleep(300); }, 'viec:B');
  const third = lanes.run('chrome', 'viec "C"', async () => { order.push('C bam'); }, 'viec:C');
  for (const k of ['0', 'TAB', '1']) { await sleep(40); await key(k); }
  await Promise.all([other, third]);
  assert.deepEqual(order, ['3', '0', 'TAB', '1', 'B bam', 'C bam']);
});

test('chuoi phim dai van nhuong luot sau maxBurstMs, bam chuot thi khong giu cho', async () => {
  const lanes = new InputLanes(3000, undefined, 150, 200);
  const order = [];
  const key = () => lanes.run('chrome', 'viec "A"', async () => { order.push('A'); }, 'viec:A', true);
  await key();
  const other = lanes.run('chrome', 'viec "B"', async () => { order.push('B'); }, 'viec:B');
  for (let i = 0; i < 20; i++) { await sleep(30); await key(); }
  await other;
  const at = order.indexOf('B');
  assert.ok(at > 2 && at < order.length - 3, order.join(''));

  await lanes.run('coccoc', 'viec "A"', async () => {}, 'viec:A');
  const t0 = Date.now();
  await lanes.run('coccoc', 'viec "B"', async () => {}, 'viec:B');
  assert.ok(Date.now() - t0 < 100, 'bam chuot khong duoc giu cho');
});

test('cung mot viec thi lenh sau khong phai cho het khoang giu cho', async () => {
  const lanes = new InputLanes(3000, undefined, 1000, 5000);
  await lanes.run('chrome', 'viec "A"', async () => {}, 'viec:A', true);
  const t0 = Date.now();
  await lanes.run('chrome', 'viec "A" (tab_open)', async () => {}, 'viec:A');
  await lanes.run('chrome', 'viec "B"', async () => {}, 'viec:B');
  assert.ok(Date.now() - t0 < 200);
});

test('coc_coc_action giu luot cho phim, khong giu cho cu bam, va biet viec nao dang go', async t => {
  const f = fixture(t);
  const seen = [];
  f.bridge.inputLanes.run = async (key, label, fn, who, typing) => { seen.push([who, typing]); return { ok: true }; };
  const id = f.bridge.listTabs().find(x => x.title === 'Tab cua Duc').tabId;
  await f.as('Viec A', () => f.bridge.action({ action: 'press', key: 'DIGIT_3', tabId: id }));
  await f.as('Viec A', () => f.bridge.action({ action: 'type', value: '30', tabId: id }));
  await f.bridge.action({ action: 'press', key: 'TAB', real: true, tabId: id });
  await f.as('Viec B', () => f.bridge.action({ action: 'click', selectorId: 'cocsel-' + '0'.repeat(24), tabId: id }));
  assert.deepEqual(seen, [['viec:Viec A', true], ['viec:Viec A', true], ['tab ' + id, true], ['viec:Viec B', false]]);
});

test('viec khac dong tab cua no thi lenh chup, mo, liet ke dang muon duong tab do van xong', async t => {
  const f = fixture(t);
  delete f.bridge.issue;
  const browser = { browserId: 'b-testbrowser01', browser: 'chrome', extensionVersion: '0.5.49' };
  const tab = (tabId, active) => ({ tabId, url: f.url + tabId, title: 'Tab ' + tabId, active });
  const sync = tabs => f.bridge.syncTabs({ ...browser, tabs });
  sync([tab(1, true), tab(2, false)]);
  const id = title => f.bridge.listTabs().find(x => x.title === title).tabId;
  const shot = f.bridge.screenshot(id('Tab 2')), list = f.bridge.tabAction({ action: 'list' });
  const read = assert.rejects(f.bridge.snapshot(id('Tab 1')), /tab closed before/);
  const { commands } = await f.bridge.nextCommands({ ...browser, timeoutMs: 0 });
  assert.deepEqual(commands.map(c => c.tabId), [1, 1, 1], 'ca ba lenh di qua tab 1');
  sync([tab(2, true)]);
  await read;
  const answer = (type, result) => f.bridge.resolveResult({ ...browser, id: commands.find(c => c.type === type).id, ok: true, result });
  answer('screenshot', { dataUrl: 'data:image/png;base64,AAAA' });
  answer('browser_command', { tabs: [tab(2, true)] });
  assert.equal((await shot).data, 'AAAA');
  assert.deepEqual((await list).tabs.map(x => x.title), ['Tab 2']);

  const gone = assert.rejects(f.bridge.screenshot(id('Tab 2')), /tab closed before/);
  sync([]);
  await gone;
});
