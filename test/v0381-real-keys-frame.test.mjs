// 0.38.1 / extension 0.5.37: real keys and real clicks reach controls inside frames.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const extension = new URL('../browser-extension/chat-health/', import.meta.url);
const dom = readFileSync(new URL('dom-bridge.js', extension), 'utf8');
const bg = readFileSync(new URL('background.js', extension), 'utf8');

test('frame selectors are planned by the frame, not refused', () => {
  assert.doesNotMatch(dom, /real_keys_frame_unsupported: this control is inside a frame/);
  assert.match(dom, /async function realPrepareRemote\(/);
  assert.match(dom, /type:'real_target',payload:\{\.\.\.payload,frameMode:true\}/);
  assert.match(dom, /result=await realTarget\(command\.payload\)/);
});

test('frame position comes from the parents and a direct child is re-measured', () => {
  assert.match(dom, /__nhdRealOffsetReq/);
  assert.match(dom, /e\.source===window\.parent/);
  assert.match(dom, /frame_position_spoofed/);
  // The offset listener must be installed before frames stop at the IS_TOP early return.
  assert.ok(dom.indexOf("window.addEventListener('message'") < dom.indexOf('if (!IS_TOP) {'));
});

test('the iframe under the point is found through open shadow roots', () => {
  assert.match(dom, /function deepElementFromPoint\(/);
  assert.match(dom, /deepElementFromPoint\(document,p\.x,p\.y\)!==plan\.iframe/);
});

test('the pointer must land on the planned control inside a frame', () => {
  assert.match(dom, /pointer_landed_elsewhere/);
  assert.match(dom, /if \(e\.isTrusted\) realLastMove/);
});

test('background reads the result from the frame and clicks to focus when focus() is refused', () => {
  const run = bg.slice(bg.indexOf('async function executeRealKeys('), bg.indexOf('// Page facts that tell'));
  assert.match(run, /phase:'after'/);
  assert.match(run, /lastGuard\?\.needsClick===true/);
  assert.match(run, /guard\('focus_point',cp\)/);
  assert.match(run, /native_text_frame_unsupported/);
  assert.doesNotMatch(run, /chrome\.(?:tabs|windows)\.update\s*\(/);
});

test('top-frame plan ids keep the shape the server checks', () => {
  // realPrepareRemote makes its plan id in the top frame (prefix cocsel-, 24 hex).
  const fn = dom.slice(dom.indexOf('async function realPrepareRemote('), dom.indexOf('async function realRemotePhase('));
  assert.match(fn, /const planId=randomSelectorId\(\)/);
  assert.match(fn, /url:location\.href/);
});
