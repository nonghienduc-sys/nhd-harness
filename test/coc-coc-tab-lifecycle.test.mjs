import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const bg = readFileSync(new URL('../browser-extension/chat-health/background.js', import.meta.url), 'utf8');
const source = bg.slice(bg.indexOf('async function tabHasUnsentText('), bg.indexOf('const POLL_ALARM'));
const plain = value => JSON.parse(JSON.stringify(value));

// Fake Chrome: a tab whose page may raise beforeunload when it is closed.
function browser({ unsent = false, dialog = null, capture = 'AA==', probeHangs = false } = {}) {
  const calls = [], listeners = new Set();
  let open = true;
  const chrome = {
    scripting: { executeScript: async () => probeHangs ? new Promise(() => {}) : [{ result: unsent }] },
    tabs: {
      remove: async () => {
        calls.push(['remove']);
        if (dialog) {
          for (const fn of listeners) fn({ tabId: 7 }, 'Page.javascriptDialogOpening', { type: dialog });
          return new Promise(() => {});
        }
        open = false;
      },
    },
    debugger: {
      onEvent: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) },
      sendCommand: async (_target, method, params) => { calls.push([method, plain(params ?? {})]); return method === 'Page.captureScreenshot' ? { data: capture } : {}; },
    },
  };
  const context = vm.createContext({ chrome, visibilityHolds: new Set(), protectTab: async () => async () => calls.push(['release']),
    attachDialogDebugger: async () => { calls.push(['attach']); return true; }, sharedDebuggerAttach: async () => { calls.push(['attach']); return true; },
    sharedDebuggerDetach: async () => calls.push(['detach']), sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 20))) });
  return { calls, listeners, isOpen: () => open, api: vm.runInContext(source + '\n({closeTabGuarded,captureBackgroundTab})', context) };
}

test('close without unsent text closes directly and never attaches a debugger', async () => {
  const b = browser();
  assert.deepEqual(plain(await b.api.closeTabGuarded(7)), { ok: true, tabId: 7, closed: true, da_dong: true });
  assert.deepEqual(b.calls, [['remove']]);
});

test('close with unsent text answers "stay", keeps the tab and reports unsaved_changes', async () => {
  const b = browser({ unsent: true, dialog: 'beforeunload' });
  await assert.rejects(b.api.closeTabGuarded(7), /^Error: unsaved_changes:.*accept_dialog=true/);
  assert.equal(b.isOpen(), true);
  assert.deepEqual(b.calls.filter(c => c[0] === 'Page.handleJavaScriptDialog'), [['Page.handleJavaScriptDialog', { accept: false }]]);
  assert.equal(b.calls.filter(c => c[0] === 'remove').length, 1);
  assert.equal(b.calls.at(-1)[0], 'detach');
  assert.equal(b.listeners.size, 0);
});

test('close never answers another kind of dialog and never hangs', async () => {
  const other = browser({ unsent: true, dialog: 'confirm' });
  await assert.rejects(other.api.closeTabGuarded(7), /close_not_confirmed/);
  assert.equal(other.calls.some(c => c[0] === 'Page.handleJavaScriptDialog'), false);
  const hidden = browser({ probeHangs: true, dialog: 'beforeunload' });
  await assert.rejects(hidden.api.closeTabGuarded(7), /close_not_confirmed/);
});

test('background capture goes through the debugger, releases everything and rejects an empty image', async () => {
  const b = browser();
  assert.equal(await b.api.captureBackgroundTab({ id: 7 }), 'data:image/jpeg;base64,AA==');
  assert.deepEqual(b.calls.map(c => c[0]), ['attach', 'Emulation.setFocusEmulationEnabled', 'Page.captureScreenshot', 'Emulation.setFocusEmulationEnabled', 'detach', 'release']);
  const empty = browser({ capture: '' });
  await assert.rejects(empty.api.captureBackgroundTab({ id: 7 }), /empty capture/);
  assert.equal(empty.calls.at(-1)[0], 'release');
});

const url = 'https://example.test/page';
function service(issueTransport) {
  const audits = [];
  const bridge = new CocCocBridgeService({ audit: (...x) => audits.push(x), getTaskRun: () => null });
  const tab = id => ({ tabId: id, windowId: 1, url, title: 'T', active: id === 1, status: 'complete' });
  const sync = ids => bridge.syncTabs({ tabs: ids.map(tab) });
  sync([1, 2]);
  bridge.openConnectWaitMs = 300;
  bridge.accessModeSettings = () => ({ mode: 'open', credentialGuard: true });
  bridge.issueTransport = (type, payload) => issueTransport(payload, sync);
  return { bridge, sync };
}

test('open answers only once the new tab is connected', async () => {
  const { bridge } = service(async (payload, sync) => { setTimeout(() => sync([1, 2, 9]), 120); return { ok: true, result: { ok: true, tab: { tabId: 9, url } } }; });
  const r = await bridge.tabAction({ action: 'open', url });
  assert.equal(r.da_noi, true);
  assert.equal(r.tab_id, r.tab.tabId);
  assert.ok(bridge.targetTab(r.tab_id));
});

test('open reports da_noi=false with the tab id when the tab never connects', async () => {
  const { bridge } = service(async () => ({ ok: true, result: { ok: true, tab: { tabId: 9, url } } }));
  const r = await bridge.tabAction({ action: 'open', url });
  assert.equal(r.da_noi, false);
  assert.equal(r.tab_id, r.tab.tabId);
  assert.match(r.note, /do not open it again/);
});

for (const [name, left, outcome] of [['gone', [1], 'closed'], ['still open', [1, 2], 'open'], ['unknown', null, 'unknown']]) {
  test(`close whose answer was lost rechecks the real list: ${name}`, async () => {
    const sent = [];
    const { bridge } = service(async payload => {
      sent.push(payload.action);
      if (payload.action === 'close_tab') throw new Error('bridge_missing: Cốc Cốc tab closed before the DOM command completed.');
      if (!left) throw new Error('list failed');
      return { ok: true, result: { ok: true, tabs: left.map(tabId => ({ tabId, url, title: 'T' })) } };
    });
    const closing = bridge.tabAction({ action: 'close', tabId: 2, allowUserTab: true });
    if (outcome === 'closed') assert.equal((await closing).da_dong, true);
    else await assert.rejects(closing, outcome === 'open' ? /da_dong=false/ : /da_dong=khong_ro/);
    assert.equal(sent.filter(a => a === 'close_tab').length, 1);
  });
}

test('unsaved_changes is passed through without a recheck', async () => {
  const sent = [];
  const { bridge } = service(async payload => { sent.push(payload.action); return { ok: false, error: 'unsaved_changes: kept open' }; });
  await assert.rejects(bridge.tabAction({ action: 'close', tabId: 2, allowUserTab: true }), /^Error: unsaved_changes:/);
  assert.deepEqual(sent, ['close_tab']);
});

test('a tab raised by its own dialog hands the view back to the tab the user had open', async () => {
  const keepSource = bg.slice(bg.indexOf('async function keepingActiveTab('), bg.indexOf('// Text typed into the page'));
  const setup = (active) => {
    const listeners = new Set(), updates = [];
    const state = { active };
    const activate = id => { state.active = id; for (const fn of listeners) fn({ tabId: id, windowId: 1 }); };
    const chrome = { tabs: {
      get: async id => ({ id, windowId: 1, active: state.active === id }),
      query: async () => [{ id: state.active, windowId: 1 }],
      update: async (id, options) => { updates.push([id, plain(options)]); activate(id); },
      onActivated: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) },
    } };
    return { state, updates, listeners, activate, keep: vm.runInNewContext(keepSource + '\nkeepingActiveTab', { chrome }) };
  };
  const refused = setup(3);
  await assert.rejects(refused.keep(7, async () => { refused.activate(7); throw new Error('unsaved_changes: kept'); }), /unsaved_changes/);
  assert.deepEqual(refused.updates, [[3, { active: true }]]);
  assert.equal(refused.listeners.size, 0);
  // After the raised tab closes Chrome shows a neighbour; the view returns without waiting for run() to end.
  const closed = setup(3);
  await closed.keep(7, async () => { closed.activate(7); closed.activate(9); await new Promise(r => setTimeout(r, 5)); assert.equal(closed.state.active, 3); });
  assert.equal(closed.state.active, 3);
  // A user switching tabs on their own is never undone.
  const user = setup(3);
  await user.keep(7, async () => user.activate(5));
  assert.equal(user.state.active, 5);
  assert.deepEqual(user.updates, []);
  // A tab the user is already viewing has nothing to hand back.
  const own = setup(7);
  await own.keep(7, async () => own.activate(9));
  assert.deepEqual(own.updates, []);
});
