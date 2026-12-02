import test from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_SLOT_BASE, CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const coc = { browserId: 'browser-coccoc-1', browser: 'coccoc', browserLabel: 'Cốc Cốc', userAgent: 'Coc_Coc_Browser/123' };
const chrome = { browserId: 'browser-chrome-1', browser: 'chrome', browserLabel: 'Chrome', userAgent: 'Chrome/123' };
const legacy = {};
const tab = (tabId = 7, title = 'Tab') => ({ tabId, title, active: true, url: 'https://example.test/' });
const make = () => new CocCocBridgeService({ audit() {} });
const sync = (bridge, identity, tabs = [tab(7, identity.browser || 'legacy')]) => bridge.syncTabs({ ...identity, tabs });
const next = async (bridge, identity) => (await bridge.nextCommands({ ...identity, timeoutMs: 0 })).commands;
const reply = (bridge, identity, cmd, result) => bridge.resolveResult({ ...identity, id: cmd.id, ok: true, result });

test('same native tab id from two browsers gets unique global IDs; merged and filtered list', () => {
  const bridge = make();
  sync(bridge, coc);
  sync(bridge, chrome);
  const all = bridge.listTabs();
  assert.equal(all.length, 2);
  assert.equal(new Set(all.map(t => t.tabId)).size, 2);
  const browsers = bridge.listBrowsers();
  for (const t of all) {
    assert.equal(t.nativeTabId, 7);
    const owner = browsers.find(b => b.browserId === t.browserId);
    assert.equal(t.tabId, owner.slot * BROWSER_SLOT_BASE + 7);
  }
  assert.deepEqual(bridge.listTabs('chrome'), [all.find(t => t.browser === 'chrome')]);
  assert.deepEqual(bridge.listTabs('Cốc Cốc'), [all.find(t => t.browser === 'coccoc')]);
  assert.equal(bridge.status().browsers.length, 2);
  assert.throws(() => bridge.listTabs('edge'), /browser_not_connected/);
});

test('explicit Chrome command is delivered only to Chrome and only that browser can complete it', async () => {
  const bridge = make();
  sync(bridge, coc); sync(bridge, chrome);
  const pending = bridge.snapshot(7, 1000, 'chrome');
  assert.deepEqual(await next(bridge, coc), []);
  const commands = await next(bridge, chrome);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].tabId, 7);
  assert.equal(commands[0].type, 'snapshot');
  assert.deepEqual(reply(bridge, coc, commands[0], { text: 'wrong' }), { ok: false, ignored: true });
  assert.deepEqual(reply(bridge, chrome, commands[0], { text: 'Chrome' }), { ok: true });
  assert.equal((await pending).text, 'Chrome');
  const chromeId = bridge.listTabs('chrome')[0].tabId;
  await assert.rejects(bridge.snapshot(chromeId, 1000, 'coccoc'), /browser_mismatch/);
  const byGlobal = bridge.snapshot(chromeId, 1000);
  assert.deepEqual(await next(bridge, coc), []);
  const [cmd] = await next(bridge, chrome);
  assert.equal(cmd.tabId, 7);
  reply(bridge, chrome, cmd, { text: 'global' });
  assert.equal((await byGlobal).text, 'global');
});

test('multiple connected browsers require target; setDefaultBrowser resolves ambiguity', async () => {
  const bridge = make();
  sync(bridge, coc);
  sync(bridge, chrome);
  await assert.rejects(bridge.snapshot(), /browser_ambiguous/);
  await assert.rejects(bridge.snapshot(7), /browser_ambiguous/);
  await assert.rejects(bridge.tabAction({ action: 'open', url: 'https://example.test/' }), /browser_ambiguous/);
  assert.equal(bridge.setDefaultBrowser('chrome').defaultBrowserId, chrome.browserId);
  assert.equal(bridge.listBrowsers().find(b => b.browserId === chrome.browserId).default, true);
  const pending = bridge.snapshot();
  assert.deepEqual(await next(bridge, coc), []);
  const [cmd] = await next(bridge, chrome);
  reply(bridge, chrome, cmd, { text: 'default Chrome' });
  assert.equal((await pending).text, 'default Chrome');
  bridge.setDefaultBrowser(null);
  await assert.rejects(bridge.snapshot(), /browser_ambiguous/);
});

test('expired browser stops counting as live; single remaining browser is selected', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const bridge = make();
  sync(bridge, coc); sync(bridge, chrome);
  t.mock.timers.tick(61_000);
  sync(bridge, chrome);
  assert.equal(bridge.listBrowsers().length, 1);
  const pending = bridge.snapshot();
  const [cmd] = await next(bridge, chrome);
  assert.equal(cmd.tabId, 7);
  reply(bridge, chrome, cmd, { text: 'only Chrome' });
  assert.equal((await pending).text, 'only Chrome');
});

test('legacy slot zero preserves native ID and result compatibility', async () => {
  const bridge = make();
  sync(bridge, legacy);
  assert.equal(bridge.listTabs()[0].tabId, 7);
  assert.equal(bridge.listBrowsers()[0].slot, 0);
  const pending = bridge.snapshot(7);
  const [cmd] = await next(bridge, legacy);
  assert.equal(cmd.tabId, 7);
  reply(bridge, legacy, cmd, { text: 'legacy' });
  assert.equal((await pending).text, 'legacy');
});

test('per-browser sync and close never evict another browser, including large native IDs', async () => {
  const bridge = make(), large = 1_284_465_530;
  sync(bridge, legacy, [tab(large)]);
  sync(bridge, coc, [tab(large)]);
  sync(bridge, chrome, [tab(large)]);
  assert.equal(new Set(bridge.listTabs().map(t => t.tabId)).size, 3);
  assert.equal(bridge.listTabs('legacy')[0].tabId, large);
  const target = bridge.listTabs('chrome')[0].tabId;
  const pending = bridge.snapshot(target, 1000);
  assert.deepEqual(await next(bridge, coc), []);
  const [cmd] = await next(bridge, chrome);
  assert.equal(cmd.tabId, large);
  reply(bridge, chrome, cmd, { text: 'large Chrome ID' });
  assert.equal((await pending).text, 'large Chrome ID');
  bridge.closeNativeTab(large, coc);
  assert.equal(bridge.listTabs('coccoc').length, 0);
  assert.equal(bridge.listTabs('chrome')[0].tabId, target);
  sync(bridge, chrome, []);
  assert.equal(bridge.listTabs().length, 1);
  assert.equal(bridge.listTabs()[0].tabId, large);
});

test('tabAction list returns both inventories with annotated IDs and sends native IDs to browser', async () => {
  const bridge = make();
  sync(bridge, coc); sync(bridge, chrome);
  const inventory = bridge.tabAction({ action: 'list' });
  const [c] = await next(bridge, coc);
  assert.equal(c.payload.action, 'list_tabs');
  reply(bridge, coc, c, { tabs: [tab(7)] });
  // Let browserTabs enqueue the second browser command.
  await new Promise(resolve => setImmediate(resolve));
  const [g] = await next(bridge, chrome);
  assert.equal(g.payload.action, 'list_tabs');
  reply(bridge, chrome, g, { tabs: [tab(7)] });
  const list = await inventory;
  assert.equal(list.tabs.length, 2);
  assert.equal(new Set(list.tabs.map(t => t.tabId)).size, 2);
  assert.equal(list.tabs.find(t => t.browser === 'chrome').tabId, bridge.listTabs('chrome')[0].tabId);
  const explicit = bridge.tabAction({ action: 'list', browser: 'chrome' });
  assert.deepEqual(await next(bridge, coc), []);
  const [one] = await next(bridge, chrome);
  reply(bridge, chrome, one, { tabs: [tab(7)] });
  assert.equal((await explicit).tabs.length, 1);
});

test('reported brand is authoritative over the UA; manual labels match case-insensitively', () => {
  const bridge = make();
  const first = { ...chrome, browserId: 'browser-profile-1', browser: 'chromium', browserLabel: 'Cốc Cốc Công Việc', userAgent: 'Chrome/156.0' };
  const second = { ...chrome, browserId: 'browser-profile-2', browserLabel: 'Chrome Cá Nhân', userAgent: 'Chrome/158.0' };
  sync(bridge, first);
  sync(bridge, second);
  assert.equal(bridge.listBrowsers().find(b => b.browserId === first.browserId).browser, 'chromium');
  assert.equal(bridge.findBrowser('cỐC CỐC cÔNG vIỆC').browserId, first.browserId);
  assert.equal(bridge.findBrowser('CHROME CÁ NHÂN').browserId, second.browserId);
  assert.equal(bridge.findBrowser('chrome').browserId, second.browserId);
  assert.equal(bridge.findBrowser('chromium').browserId, first.browserId);
  sync(bridge, { ...first, browserLabel: 'Hồ sơ mới' });
  assert.equal(bridge.findBrowser('HỒ SƠ MỚI').browserId, first.browserId);
  assert.throws(() => bridge.findBrowser('Cốc Cốc Công Việc'), /browser_not_connected/);
});

test('same-brand browser profiles need an exact browserId; invalid identities never impersonate legacy', async () => {
  const bridge = make();
  sync(bridge, chrome);
  sync(bridge, { ...chrome, browserId: 'browser-chrome-2', browserLabel: 'Chrome Công Việc' });
  assert.throws(() => bridge.listTabs('chrome'), /browser_ambiguous/);
  assert.throws(() => bridge.listTabs('GOOGLE CHROME'), /browser_ambiguous/);
  assert.equal(bridge.findBrowser('CHROME CÔNG VIỆC').browserId, 'browser-chrome-2');
  sync(bridge, { ...chrome, browserId: 'browser-chrome-2', browserLabel: 'Chrome' });
  assert.throws(() => bridge.listTabs('CHROME'), /browser_ambiguous/);
  assert.equal(bridge.listTabs(chrome.browserId).length, 1);
  assert.throws(() => sync(bridge, { browserId: 'bad' }), /Invalid browserId/);
  assert.equal(bridge.listBrowsers().length, 2);
});
