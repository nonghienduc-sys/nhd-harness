import test from 'node:test';
import assert from 'node:assert/strict';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';
import { classifyComposerText, composerHasDraftMessage, isComposerLikeControl, isGuardedComposerUrl, isOwnComposerText, resolveComposerDraftGuard, squashComposerText, DEFAULT_COMPOSER_DRAFT_GUARD } from '../dist/composer-draft-guard.js';

const DRAFT = 'kiểm hộp thư và gửi cho khách giúp anh';
const REQUEST = 'Phiếu việc: soạn giấy ủy quyền theo mẫu.\nBáo lại khi xong.';

test('guard defaults keep the legacy behaviour', () => {
  assert.equal(DEFAULT_COMPOSER_DRAFT_GUARD.mode, 'off');
  assert.equal(resolveComposerDraftGuard(undefined).mode, 'off');
  assert.equal(resolveComposerDraftGuard({ mode: 'nonsense' }).mode, 'off');
  assert.equal(resolveComposerDraftGuard({ mode: 'block' }).sendCheck, true);
  assert.deepEqual(resolveComposerDraftGuard({ mode: 'block', hosts: ['*.Example.com', 'bad host', ''] }).hosts, ['example.com']);
  assert.equal(isGuardedComposerUrl('https://chatgpt.com/c/1', resolveComposerDraftGuard(undefined)), false);
});

test('only chat hosts are guarded; marketing hosts are not', () => {
  const on = resolveComposerDraftGuard({ mode: 'block' });
  assert.equal(isGuardedComposerUrl('https://chatgpt.com/c/abc', on), true);
  assert.equal(isGuardedComposerUrl('https://claude.ai/new', on), true);
  for (const url of ['https://business.facebook.com/latest/composer', 'https://www.facebook.com/', 'https://www.canva.com/design/x', 'https://chat.zalo.me/', 'https://notchatgpt.com/', 'not a url'])
    assert.equal(isGuardedComposerUrl(url, on), false, url);
});

test('text classification: empty, own (also by 500-char preview), foreign', () => {
  assert.equal(squashComposerText(' a \n\n b​ '), 'a b');
  assert.equal(classifyComposerText('\n ​', null), 'empty');
  assert.equal(classifyComposerText(DRAFT, null), 'foreign');
  const own = { text: REQUEST, preview: '' };
  assert.equal(classifyComposerText('Phiếu việc: soạn giấy ủy quyền theo mẫu. Báo lại khi xong.', own), 'own');
  assert.equal(classifyComposerText(DRAFT + ' ' + REQUEST, own), 'foreign');
  assert.equal(classifyComposerText(REQUEST + ' ' + DRAFT, own), 'foreign');
  const long = 'x'.repeat(900);
  assert.equal(isOwnComposerText(long.slice(0, 500), { text: long, preview: '' }), true);
  assert.equal(isOwnComposerText('y' + long.slice(0, 499), { text: long, preview: '' }), false);
  assert.equal(isOwnComposerText('rendered differently', { text: 'raw **markdown**', preview: 'rendered differently' }), true);
  assert.equal(isComposerLikeControl({ tag: 'div', contentEditable: true }), true);
  assert.equal(isComposerLikeControl({ tag: 'textarea' }), true);
  assert.equal(isComposerLikeControl({ tag: 'input', role: 'textbox' }), false);
  assert.match(composerHasDraftMessage(DRAFT), /^composer_has_draft: .*kiểm hộp thư/);
});

// ---- bridge integration with a scripted DOM bridge ------------------------------------------
function makeStore(audits) {
  return { audit(action, status, detail) { audits.push({ action, status, detail }); }, db: { prepare(sql) { return { get: (id) => sql.includes('FROM agent_runs') ? { id, objective: 'Gửi phiếu việc cho ChatGPT', state: 'running' } : undefined, all: () => [] }; } } };
}
const authorizer = { allows: () => true, active: (runId) => ({ id: 'grant-test', runId, maxRiskLevel: 'high', expiresAt: '2099-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', active: true }) };

/** A fake page: one chat box and one Send button; the "extension" answers bridge commands from this state. */
function harness({ url = 'https://chatgpt.com/c/test', guard = { mode: 'block' }, box = '' } = {}) {
  const audits = [], sent = [], issued = [];
  const page = { box };
  const service = new CocCocBridgeService(makeStore(audits), authorizer);
  let settings = guard;
  service.composerDraftGuardSettings = () => settings;
  const squash = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  const controls = () => [
    { selectorId: 'cocsel-box', tag: 'div', role: 'textbox', name: 'Ask anything', text: squash(page.box), type: '', href: '', value: '', disabled: false, formAssociated: false, download: false, contentEditable: true, bounds: { x: 10, y: 500, width: 600, height: 40 } },
    { selectorId: 'cocsel-send', tag: 'button', role: 'button', name: 'Send prompt', text: '', type: 'button', href: '', value: '', disabled: false, formAssociated: false, download: false, contentEditable: false, bounds: { x: 620, y: 500, width: 32, height: 32 } },
  ];
  const answer = (command) => {
    issued.push(command.type);
    const p = command.payload;
    if (command.type === 'inspect') {
      const q = String(p.query || '').toLowerCase();
      const list = controls().filter((c) => !q || `${c.tag} ${c.role} ${c.name} ${c.text} ${c.type} ${c.href}`.toLowerCase().includes(q));
      return { ok: true, result: { page: { title: 'Chat', url }, controls: list, total: list.length, truncated: false } };
    }
    if (command.type === 'edit_text') {
      const clear = p.mode === 'paste' ? p.clear_first !== false : true;
      page.box = (clear ? '' : page.box) + p.text;
      return { ok: true, result: { ok: true, selectorId: p.selectorId, characters: p.text.length, semantic: true, verified: true, expected: page.box, actual: page.box, strategy: p.mode === 'paste' ? 'contenteditable-paste-v1' : 'contenteditable-semantic-v2' } };
    }
    if (command.type === 'click') { sent.push(page.box); page.box = ''; return { ok: true, result: { ok: true } }; }
    if (command.type === 'press') { sent.push(page.box); page.box = ''; return { ok: true, result: { ok: true } }; }
    return { ok: false, error: 'Unsupported Cốc Cốc bridge command: ' + command.type };
  };
  const beat = () => service.pulse({ tabId: 7, windowId: 2, url, title: 'Chat', active: true, focused: true, visible: true, bridgeVersion: '0.4.1' });
  /** Run a bridge call to completion while playing the extension side. */
  async function run(call) {
    let settled = false, outcome;
    const pending = Promise.resolve().then(call).then((value) => { settled = true; outcome = { value }; }, (error) => { settled = true; outcome = { error }; });
    for (let i = 0; i < 400 && !settled; i += 1) {
      for (const command of beat().commands ?? []) service.resolveResult({ id: command.id, ...answer(command) });
      await new Promise((resolve) => setImmediate(resolve));
    }
    await pending;
    if (outcome.error) throw outcome.error;
    return outcome.value;
  }
  beat();
  return { service, page, audits, sent, issued, run, set: (next) => { settings = next; }, inspect: () => run(() => service.inspect('', 20, 7)) };
}

test('incident replay: a user draft in the chat box blocks the fill, nothing is cleared or sent', async () => {
  const h = harness({ box: DRAFT });
  await h.inspect();
  await assert.rejects(() => h.run(() => h.service.editText('cocsel-box', REQUEST, 'task-1', 'paste')), /composer_has_draft: .*kiểm hộp thư/);
  assert.equal(h.page.box, DRAFT, 'the draft is untouched');
  assert.equal(h.issued.includes('edit_text'), false, 'no edit command reached the page');
  assert.deepEqual(h.sent, []);
  assert.ok(h.audits.some((a) => a.action === 'composer_draft_guard' && a.status === 'blocked_fill'));
  // The same holds for coc_coc_fill and for append mode.
  await assert.rejects(() => h.run(() => h.service.fill('cocsel-box', REQUEST, 'task-1', 'paste', false)), /composer_has_draft/);
  assert.equal(h.page.box, DRAFT);
});

test('a draft typed after inspect is still caught by the live read', async () => {
  const h = harness({ box: '' });
  await h.inspect();
  h.page.box = DRAFT;
  await assert.rejects(() => h.run(() => h.service.editText('cocsel-box', REQUEST, 'task-1', 'paste')), /composer_has_draft/);
  assert.equal(h.page.box, DRAFT);
});

test('empty chat box: fill then Send works as before', async () => {
  const h = harness();
  await h.inspect();
  const filled = await h.run(() => h.service.editText('cocsel-box', REQUEST, 'task-1', 'paste'));
  assert.equal(filled.verified, true);
  await h.inspect();
  await h.run(() => h.service.click('cocsel-send', 'task-1'));
  assert.deepEqual(h.sent, [REQUEST]);
});

test('the harness may replace or extend its own text', async () => {
  const h = harness();
  await h.inspect();
  await h.run(() => h.service.editText('cocsel-box', 'bản 1', 'task-1', 'paste'));
  await h.inspect();
  await h.run(() => h.service.editText('cocsel-box', 'bản 2', 'task-1', 'paste'));
  await h.inspect();
  await h.run(() => h.service.editText('cocsel-box', ' thêm', 'task-1', 'paste', false));
  assert.equal(h.page.box, 'bản 2 thêm');
  await h.inspect();
  await h.run(() => h.service.click('cocsel-send', 'task-1'));
  assert.deepEqual(h.sent, ['bản 2 thêm']);
});

test('text typed by the user between fill and Send blocks the Send click and Enter', async () => {
  const h = harness();
  await h.inspect();
  await h.run(() => h.service.editText('cocsel-box', REQUEST, 'task-1', 'paste'));
  h.page.box = DRAFT + '\n' + REQUEST;
  await h.inspect();
  await assert.rejects(() => h.run(() => h.service.click('cocsel-send', 'task-1')), /composer_changed_before_send: .*kiểm hộp thư/);
  await assert.rejects(() => h.run(() => h.service.action({ action: 'press', key: 'ENTER', selectorId: 'cocsel-box', taskRunId: 'task-1' })), /composer_changed_before_send/);
  assert.deepEqual(h.sent, []);
  assert.equal(h.page.box, DRAFT + '\n' + REQUEST, 'nothing was cleared');
  assert.ok(h.audits.some((a) => a.action === 'composer_draft_guard' && a.status === 'blocked_send'));
});

test('Send on a draft the harness never filled is blocked', async () => {
  const h = harness({ box: DRAFT });
  await h.inspect();
  await assert.rejects(() => h.run(() => h.service.click('cocsel-send', 'task-1')), /composer_changed_before_send: .*user's own draft/);
  assert.deepEqual(h.sent, []);
});

test('switch off: legacy behaviour, and the switch is read live', async () => {
  const h = harness({ box: DRAFT, guard: { mode: 'off' } });
  await h.inspect();
  await h.run(() => h.service.editText('cocsel-box', REQUEST, 'task-1', 'paste'));
  assert.equal(h.page.box, REQUEST, 'legacy paste clears first');
  assert.deepEqual(h.issued.filter((t) => t === 'inspect').length, 1, 'no extra reads when off');
  h.page.box = DRAFT;
  h.set({ mode: 'block' });
  await h.inspect();
  await assert.rejects(() => h.run(() => h.service.editText('cocsel-box', REQUEST, 'task-1', 'paste')), /composer_has_draft/);
});

test('marketing hosts are untouched even with the guard on', async () => {
  const h = harness({ url: 'https://business.facebook.com/latest/composer', box: 'chú thích cũ' });
  await h.inspect();
  await h.run(() => h.service.editText('cocsel-box', 'chú thích mới', 'task-1', 'paste'));
  assert.equal(h.page.box, 'chú thích mới');
  await h.inspect();
  await h.run(() => h.service.editText('cocsel-box', ' #noithat', 'task-1', 'paste', false));
  assert.equal(h.page.box, 'chú thích mới #noithat');
  assert.deepEqual(h.issued.filter((t) => t === 'inspect').length, 2, 'no extra reads on unguarded hosts');
  h.page.box = 'người dùng sửa';
  await h.inspect();
  await h.run(() => h.service.click('cocsel-send', 'task-1'));
  assert.deepEqual(h.sent, ['người dùng sửa']);
});
