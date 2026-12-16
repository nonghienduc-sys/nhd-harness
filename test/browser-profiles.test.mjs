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
  assert.deepEqual(readProfileSettings(path.join(base, 'none.json')), { aliases: {}, defaultKey: '' });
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
