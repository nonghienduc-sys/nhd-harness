import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findBrowserProfile, readProfileSettings } from '../dist/browser-profiles.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

function fakeRoot(base, vendor, profiles) {
  const dir = path.join(base, vendor);
  const info = {};
  for (const [profileDir, p] of Object.entries(profiles)) {
    info[profileDir] = { name: p.name, user_name: p.account || '', gaia_name: p.gaia || '' };
    if (p.browserId) {
      const ext = path.join(dir, profileDir, 'Local Extension Settings', 'abcdefghijklmnop');
      mkdirSync(ext, { recursive: true });
      writeFileSync(path.join(ext, '000003.log'), Buffer.concat([Buffer.from([1, 2, 3]), Buffer.from(`browserId"${p.browserId}"`), Buffer.from([0])]));
    } else mkdirSync(path.join(dir, profileDir), { recursive: true });
  }
  writeFileSync(path.join(dir, 'Local State'), JSON.stringify({ profile: { info_cache: info } }));
  return { vendor, dir };
}

test('finds browser and profile for a browserId on disk, with alias and macDinh', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'nhd-prof-'));
  const roots = [
    fakeRoot(base, 'chrome', { Default: { name: 'Ca nhan', account: 'a@example.test', browserId: 'b-aaaaaaaaaaaa' }, 'Profile 6': { name: 'xuong', account: 'w@example.test', browserId: 'b-bbbbbbbbbbbb' }, 'Profile 7': { name: 'Chua cai' } }),
    fakeRoot(base, 'coccoc', { Default: { name: 'Công việc', browserId: 'b-cccccccccccc' } }),
  ];
  const aliasFile = path.join(base, 'aliases.json');
  writeFileSync(aliasFile, JSON.stringify({ aliases: { 'chrome:Profile 6': 'Chrome – Xưởng' }, macDinh: 'chrome:Profile 6' }));
  const work = await findBrowserProfile('b-bbbbbbbbbbbb', { roots, aliasFile });
  assert.equal(work.vendor, 'chrome'); assert.equal(work.profileDir, 'Profile 6'); assert.equal(work.account, 'w@example.test');
  assert.equal(work.alias, 'Chrome – Xưởng'); assert.equal(work.preferred, true);
  const coc = await findBrowserProfile('b-cccccccccccc', { roots, aliasFile });
  assert.equal(coc.vendor, 'coccoc'); assert.equal(coc.name, 'Công việc'); assert.equal(coc.preferred, false);
  assert.equal(await findBrowserProfile('b-zzzzzzzzzzzz', { roots }), null);
  assert.equal(await findBrowserProfile('../bad', { roots }), null);
  assert.deepEqual(readProfileSettings(path.join(base, 'none.json')), { aliases: {}, defaultKey: '', duAn: [] });
});

test('bridge labels profiles, fixes Cốc Cốc claiming Chrome, picks by profile and preferred', async () => {
  const bridge = new CocCocBridgeService({ audit() {} });
  const profiles = {
    'b-aaaaaaaaaaaa': { vendor: 'chrome', userDataDir: 'x', profileDir: 'Default', name: 'Ca nhan', account: 'a@example.test', gaiaName: '', alias: '', preferred: false },
    'b-bbbbbbbbbbbb': { vendor: 'chrome', userDataDir: 'x', profileDir: 'Profile 6', name: 'xuong', account: 'w@example.test', gaiaName: '', alias: 'Chrome – Xưởng', preferred: true },
    'b-cccccccccccc': { vendor: 'coccoc', userDataDir: 'y', profileDir: 'Default', name: 'Công việc', account: '', gaiaName: '', alias: '', preferred: false },
  };
  bridge.setProfileResolver(async id => profiles[id] ?? null);
  for (const id of Object.keys(profiles)) bridge.syncTabs({ browserId: id, browser: 'chrome', browserLabel: '', userAgent: 'Chrome/158', tabs: [{ tabId: 7, title: 't', url: 'https://example.test/' }] });
  const list = await bridge.listBrowsersResolved();
  const by = Object.fromEntries(list.map(b => [b.browserId, b]));
  assert.equal(by['b-cccccccccccc'].browser, 'coccoc');
  assert.equal(by['b-cccccccccccc'].brandFromExtension, 'chrome');
  assert.equal(by['b-cccccccccccc'].label, 'Cốc Cốc – Công việc');
  assert.equal(by['b-aaaaaaaaaaaa'].label, 'Chrome – Ca nhan');
  assert.equal(by['b-bbbbbbbbbbbb'].label, 'Chrome – Xưởng');
  assert.equal(by['b-bbbbbbbbbbbb'].preferred, true);
  assert.equal(by['b-bbbbbbbbbbbb'].profile.account, 'w@example.test');
  assert.equal(bridge.findBrowser('xưởng').browserId, 'b-bbbbbbbbbbbb');
  assert.equal(bridge.findBrowser('a@example.test').browserId, 'b-aaaaaaaaaaaa');
  assert.equal(bridge.findBrowser('chrome:Profile 6').browserId, 'b-bbbbbbbbbbbb');
  assert.equal(bridge.findBrowser('coccoc').browserId, 'b-cccccccccccc');
  assert.throws(() => bridge.findBrowser('chrome'), /browser_ambiguous/);
  // No browser given: the preferred profile wins instead of browser_ambiguous.
  assert.equal(bridge.listTabs().every(t => typeof t.tabId === 'number'), true);
  // An explicit extension label that is a real name still wins.
  bridge.syncTabs({ browserId: 'b-aaaaaaaaaaaa', browser: 'chrome', browserLabel: 'Máy riêng', userAgent: 'Chrome/158', tabs: [] });
  assert.equal(bridge.listBrowsers().find(b => b.browserId === 'b-aaaaaaaaaaaa').label, 'Máy riêng');
});

test('v0.32.0: a project rule locks a task to its profile', async () => {
  const { runWithTabOwner } = await import('../dist/tab-ownership.js');
  const { ruleForTask, readProfileSettings } = await import('../dist/browser-profiles.js');
  const base = mkdtempSync(path.join(tmpdir(), 'nhd-rule-'));
  const file = path.join(base, 'p.json');
  writeFileSync(file, JSON.stringify({ duAn: [{ ten: 'Proj A', hoSo: 'chrome:Default', tuKhoa: ['Proj A', 'Hợp tác xã'] }, { ten: 'Shop', hoSo: 'chrome:Profile 6', tuKhoa: ['Fanpage'] }] }));
  const rules = readProfileSettings(file).duAn;
  assert.equal(rules[0].hoSo, 'chrome:default');
  assert.equal(ruleForTask('Ghi sổ hợp tác xã tháng 11', rules).ten, 'Proj A');
  assert.equal(ruleForTask('Kiểm Fanpage', rules).ten, 'Shop');
  assert.equal(ruleForTask('Việc khác', rules), null);

  const bridge = new CocCocBridgeService({ audit() {} });
  const profiles = {
    'b-aaaaaaaaaaaa': { vendor: 'chrome', userDataDir: 'x', profileDir: 'Default', name: 'Ca nhan', account: '', gaiaName: '', alias: '', preferred: false },
    'b-bbbbbbbbbbbb': { vendor: 'chrome', userDataDir: 'x', profileDir: 'Profile 6', name: 'xuong', account: '', gaiaName: '', alias: 'Chrome – Shop', preferred: true },
    'b-cccccccccccc': { vendor: 'coccoc', userDataDir: 'y', profileDir: 'Default', name: 'Work', account: '', gaiaName: '', alias: '', preferred: false },
  };
  bridge.setProfileResolver(async id => profiles[id] ?? null);
  bridge.projectRules = () => rules;
  for (const id of Object.keys(profiles)) bridge.syncTabs({ browserId: id, browser: 'chrome', browserLabel: '', userAgent: 'Chrome/158', tabs: [{ tabId: 7, title: 't', url: 'https://example.test/' }] });
  await bridge.listBrowsersResolved();
  const shopTab = bridge.listTabs('b-bbbbbbbbbbbb')[0].tabId;
  runWithTabOwner('viec:Ghi sổ Proj A tháng 11', () => {
    assert.equal(bridge.findBrowser('chrome').browserId, 'b-aaaaaaaaaaaa');
    assert.throws(() => bridge.findBrowser('shop'), /browser_sai_du_an/);
    assert.throws(() => bridge.findBrowser('coccoc'), /browser_sai_du_an/);
    const list = bridge.listBrowsers();
    assert.equal(list.find(b => b.browserId === 'b-aaaaaaaaaaaa').preferred, true);
    assert.equal(list.find(b => b.browserId === 'b-bbbbbbbbbbbb').preferred, false);
    assert.ok(bridge.listTabs().length === 1 && bridge.listTabs()[0].browserId === 'b-aaaaaaaaaaaa');
    assert.throws(() => bridge.targetTab(shopTab), /browser_sai_du_an/);
  });
  runWithTabOwner('viec:Kiểm Fanpage', () => {
    assert.throws(() => bridge.findBrowser('coccoc'), /browser_sai_du_an/);
    assert.equal(bridge.findBrowser('chrome').browserId, 'b-bbbbbbbbbbbb');
  });
  // A task of no project keeps the old behaviour.
  runWithTabOwner('viec:Việc khác', () => assert.equal(bridge.findBrowser('coccoc').browserId, 'b-cccccccccccc'));
  assert.equal(bridge.findBrowser('coccoc').browserId, 'b-cccccccccccc');
});

test('v0.34.0: a profile with no web tab still gets background commands', async () => {
  const bridge = new CocCocBridgeService({ audit() {} });
  const id = 'b-dddddddddddd';
  bridge.syncTabs({ browserId: id, browser: 'chrome', browserLabel: '', userAgent: 'Chrome/158', tabs: [{ tabId: 5, title: 'blank', url: 'about:blank' }] });
  assert.equal(bridge.listTabs(id).length, 0);
  const pending = bridge.browserTabs(id);
  const { commands } = await bridge.nextCommands({ browserId: id, timeoutMs: 0 });
  assert.equal(commands.length, 1);
  assert.equal(commands[0].type, 'browser_command');
  assert.equal(commands[0].payload.action, 'list_tabs');
  bridge.resolveResult({ browserId: id, id: commands[0].id, ok: true, result: { tabs: [] } });
  const listed = await pending;
  assert.ok(Array.isArray(listed.tabs));
  // Page commands still need a tab and say how to open one.
  await assert.rejects(async () => bridge.inspect('', 10, undefined, id), /withTab/);
});
