import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const url = 'https://www.canva.com/design/x/edit';
const target = (o = {}) => ({ tag: 'div', role: '', name: '', text: '', type: '', href: '', value: '', disabled: false, formAssociated: false, download: false, contentEditable: false, autocomplete: '', ...o });

test('coc_coc_point schema: shot needs no shot_id, actions do; drag needs to_x,to_y', async () => {
  let registered, call;
  registerBrowserTools({ server: { registerTool(name, config, fn) { if (name === 'coc_coc_point') registered = { config, fn }; } }, runtime: { cocCocBridge: { point(input) { call = input; return { meta: { ok: true }, image: 'QUJD' }; } } } });
  const s = registered.config.inputSchema;
  assert.equal(s.safeParse({ op: 'shot', tab_id: 3, grid: 100 }).success, true);
  assert.equal(s.safeParse({ op: 'click', tab_id: 3, x: 1, y: 2 }).success, false);
  assert.equal(s.safeParse({ op: 'click', tab_id: 3, x: 1, y: 2, shot_id: 'shot-1' }).success, true);
  assert.equal(s.safeParse({ op: 'drag', tab_id: 3, x: 1, y: 2, shot_id: 'shot-1' }).success, false);
  assert.equal(s.safeParse({ op: 'type', tab_id: 3, shot_id: 'shot-1' }).success, false);
  const out = await registered.fn({ op: 'drag', tab_id: 3, shot_id: 'shot-1', x: 1, y: 2, to_x: 30, to_y: 40, wait_ms: 300 });
  assert.equal(call.toX, 30); assert.equal(call.waitMs, 300);
  assert.equal(out.content[1].type, 'image'); assert.equal(out.content[1].mimeType, 'image/jpeg');
});

function fixture({ targets, vw = 1280, vh = 720, probeVw } = {}) {
  const sent = [];
  const service = new CocCocBridgeService({ audit() {} });
  service.pulse({ tabId: 7, url, title: 'Canva', active: true, visible: true, focused: true, bridgeVersion: '0.4.1' });
  service.guardTabMutation = () => ({ releaseEphemeral() {} });
  service.issue = async (id, type, payload) => {
    sent.push(payload);
    if (payload.op === 'shot') return { ok: true, result: { ok: true, vw, vh, dpr: 1.25, data: 'SU1H' } };
    if (payload.op === 'probe') return { ok: true, result: { ok: true, vw: probeVw ?? vw, vh, url, targets: targets ?? payload.points.map(() => target()) } };
    return { ok: true, result: { ok: true, da_gui: true, url, vw, vh, so_sanh: { doi: true, thay_doi_pct: 1.2, vung: { x: 1, y: 1, w: 5, h: 5 }, gan_diem: [true] }, data: 'QUZU' } };
  };
  return { service, sent };
}

test('shot then click: probe first, act with the approved targets and the shot viewport', async () => {
  const { service, sent } = fixture();
  const shot = await service.point({ op: 'shot', tabId: 7, grid: 100 });
  assert.match(shot.meta.shot_id, /^shot-[0-9a-f]{12}$/); assert.equal(shot.meta.rong, 1280); assert.equal(shot.image, 'SU1H');
  assert.equal(sent[0].grid, 100); assert.equal(sent[0].action, 'point_input');
  const r = await service.point({ op: 'double_click', tabId: 7, shotId: shot.meta.shot_id, x: 640.26, y: 300 });
  assert.deepEqual(sent.map(p => p.op), ['shot', 'probe', 'double_click']);
  assert.deepEqual(sent[2].points, [{ x: 640.3, y: 300 }]); assert.equal(sent[2].vw, 1280); assert.deepEqual(sent[2].targets, [target()]);
  assert.equal(r.meta.da_gui, true); assert.notEqual(r.meta.shot_id, shot.meta.shot_id); assert.equal(r.image, 'QUZU');
  // the new shot_id is usable, the old one too (same viewport)
  await service.point({ op: 'key', tabId: 7, shotId: r.meta.shot_id, key: 'ctrl+z' });
  assert.equal(sent.at(-1).key, 'CTRL+Z'); assert.deepEqual(sent.at(-1).points, []);
});

test('refuses before any input: no shot, point outside image, changed viewport, bad key', async () => {
  const a = fixture();
  await assert.rejects(a.service.point({ op: 'click', tabId: 7, x: 1, y: 1 }), /point_requires_shot_id/);
  await assert.rejects(a.service.point({ op: 'click', tabId: 7, shotId: 'shot-000000000000', x: 1, y: 1 }), /point_shot_unknown/);
  const s = (await a.service.point({ op: 'shot', tabId: 7 })).meta.shot_id;
  await assert.rejects(a.service.point({ op: 'click', tabId: 7, shotId: s, x: 1280, y: 1 }), /point_out_of_image/);
  await assert.rejects(a.service.point({ op: 'key', tabId: 7, shotId: s, key: 'CTRL+ALT+DELETEX' }), /point_key_invalid/);
  assert.deepEqual(a.sent.map(p => p.op), ['shot']);
  const b = fixture({ probeVw: 1100 });
  const s2 = (await b.service.point({ op: 'shot', tabId: 7 })).meta.shot_id;
  await assert.rejects(b.service.point({ op: 'click', tabId: 7, shotId: s2, x: 5, y: 5 }), /point_shot_stale/);
  assert.deepEqual(b.sent.map(p => p.op), ['shot', 'probe']);
});

test('payment and password targets are refused after the probe, nothing is sent', async () => {
  const pay = fixture({ targets: [target({ tag: 'button', role: 'button', text: 'Pay now' })] });
  const s = (await pay.service.point({ op: 'shot', tabId: 7 })).meta.shot_id;
  await assert.rejects(pay.service.point({ op: 'click', tabId: 7, shotId: s, x: 5, y: 5 }), /PAYMENT_BLOCKED/);
  assert.deepEqual(pay.sent.map(p => p.op), ['shot', 'probe']);
  const pw = fixture({ targets: [target({ tag: 'input', type: 'password', name: 'Password' })] });
  const s2 = (await pw.service.point({ op: 'shot', tabId: 7 })).meta.shot_id;
  await assert.rejects(pw.service.point({ op: 'type', tabId: 7, shotId: s2, x: 5, y: 5, text: 'abc' }), /blocked|CREDENTIAL|Sensitive/i);
  await assert.rejects(pw.service.point({ op: 'click', tabId: 7, shotId: s2, x: 5, y: 5 }), /blocked|CREDENTIAL|Sensitive/i);
  assert.deepEqual(pw.sent.map(p => p.op), ['shot', 'probe', 'probe']);
});

const bg = readFileSync(new URL('../browser-extension/chat-health/background.js', import.meta.url), 'utf8');
const src = bg.slice(bg.indexOf('const REAL_KEY_MAP ='), bg.indexOf('async function executeBackgroundCommand('));

test('extension: key combos, image diff near the point, and the background route', async () => {
  assert.ok(bg.includes("if (action === 'point_input') return executePointInput(command, tabId);"));
  class FakeCanvas { constructor(w, h) { this.w = w; this.h = h; } getContext() { const c = this; return { drawImage(bmp) { c.bmp = bmp; }, getImageData(_x, _y, w, h) { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = c.bmp.px(x / w, y / h); d.set([v, v, v, 255], (y * w + x) * 4); } return { data: d }; } }; } }
  const context = vm.createContext({ chrome: {}, sleep: async () => {}, OffscreenCanvas: FakeCanvas });
  vm.runInContext(src, context);
  const keys = vm.runInContext('pointKeyEvents', context);
  const z = keys('CTRL+Z');
  assert.equal(z[0].modifiers, 2); assert.equal(z[0].windowsVirtualKeyCode, 90); assert.deepEqual([...z[0].commands], ['undo']); assert.equal(z[0].text, undefined);
  assert.equal(keys('SHIFT+ARROW_RIGHT')[0].modifiers, 8);
  assert.equal(keys('a')[0].text, 'a'); assert.equal(keys('DELETE')[0].type, 'rawKeyDown');
  assert.throws(() => keys('HYPER+A'), /point_key_invalid/);
  const diff = vm.runInContext('pointDiff', context);
  const plain = { vw: 800, vh: 400, bmp: { px: () => 200 } };
  const changed = { vw: 800, vh: 400, bmp: { px: (fx, fy) => fx > 0.5 && fx < 0.6 && fy > 0.5 && fy < 0.6 ? 20 : 200 } };
  const same = diff(plain, plain, [{ x: 440, y: 220 }]);
  assert.equal(same.doi, false); assert.equal(same.vung, null);
  const d = diff(plain, changed, [{ x: 440, y: 220 }, { x: 50, y: 50 }]);
  assert.equal(d.doi, true); assert.deepEqual([...d.gan_diem], [true, false]);
  assert.ok(d.vung.x >= 395 && d.vung.x <= 410 && d.vung.w <= 90, JSON.stringify(d.vung));
});
