import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compactInspectResult, enforceBootstrapBudget, resolveContextDiet, DEFAULT_CONTEXT_DIET } from '../dist/context-diet.js';
import { configureMcpClientIdentityStore, rememberMcpClient, getMcpClient } from '../dist/mcp-client-identity.js';

const control = (i, extra = {}) => ({
  selectorId: 'sel-' + i, tag: 'a', role: '', name: 'Nút ' + i, text: 'Nút ' + i, type: '',
  href: 'https://example.com/p/' + i + '?track=' + 'x'.repeat(900), value: '', disabled: false,
  formAssociated: false, download: false, contentEditable: false, bounds: { x: 10.4, y: 20.6, width: 100, height: 32 }, ...extra,
});

test('context diet defaults keep the legacy behaviour', () => {
  assert.equal(DEFAULT_CONTEXT_DIET.browserReads, 'full');
  assert.equal(DEFAULT_CONTEXT_DIET.bootstrapHardCap, false);
  assert.deepEqual(resolveContextDiet(undefined), { browserReads: 'full', inspectBudgetChars: 12000, snapshotDefaultMaxChars: 15000, bootstrapHardCap: false });
  assert.equal(resolveContextDiet({ browserReads: 'compact', inspectBudgetChars: 5 }).inspectBudgetChars, 2000);
  assert.equal(resolveContextDiet({ browserReads: 'nonsense' }).browserReads, 'full');
});

test('compact inspect keeps every selector, drops empty fields and clips long ones', () => {
  const raw = { page: { title: 't', url: 'u' }, controls: [control(1), control(2, { contentEditable: true, value: 'v'.repeat(300), text: 'khác' })], total: 2, truncated: false };
  const compact = compactInspectResult(raw);
  assert.equal(compact.detail, 'compact');
  assert.deepEqual(compact.controls.map((c) => c.selectorId), ['sel-1', 'sel-2']);
  assert.equal('role' in compact.controls[0], false);
  assert.equal('text' in compact.controls[0], false, 'text equal to name is not repeated');
  assert.equal(compact.controls[1].text, 'khác');
  assert.equal(compact.controls[1].contentEditable, true);
  assert.equal('disabled' in compact.controls[1], false);
  assert.ok(compact.controls[0].href.length <= 120);
  assert.ok(compact.controls[1].value.length <= 80);
  assert.deepEqual(compact.controls[0].box, [10, 21, 100, 32]);
  assert.equal(compact.truncated, false);
  assert.equal('hint' in compact, false);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(raw).length / 3);
});

test('compact inspect stops at the budget and says so', () => {
  const raw = { page: {}, controls: Array.from({ length: 300 }, (_, i) => control(i)), total: 300, truncated: false };
  const compact = compactInspectResult(raw, 4000);
  assert.ok(compact.controls.length >= 8 && compact.controls.length < 300);
  assert.equal(compact.omittedByBudget, 300 - compact.controls.length);
  assert.equal(compact.truncated, true);
  assert.match(compact.hint, /detail=full/);
  assert.ok(JSON.stringify(compact.controls).length <= 4200);
  assert.equal(compactInspectResult({ noControls: true }).noControls, true);
});

test('bootstrap budget trims bulk, never the resume core, and reports it', () => {
  const boot = {
    available: true,
    resumeState: { status: 'active', nextAction: 'n'.repeat(1500) },
    activeProject: { root: 'D:/x', name: 'X' },
    checkpoint: { sequence: 7, summary: 's'.repeat(3000) },
    workingState: { 'working.last_status': 'ok' },
    resumePrompt: 'p'.repeat(800),
    facts: Array.from({ length: 80 }, (_, i) => ({ key: 'k' + i, value: 'v'.repeat(600) })),
    decisions: Array.from({ length: 24 }, (_, i) => ({ id: i, value: 'd'.repeat(900) })),
    taskRuns: Array.from({ length: 12 }, (_, i) => ({ id: 't' + i, objective: 'o'.repeat(2000) })),
    memory: 'm'.repeat(20000),
  };
  const original = JSON.stringify(boot).length;
  const capped = enforceBootstrapBudget(boot, 12000);
  assert.ok(JSON.stringify(capped).length <= 12000, 'whole result fits the requested budget');
  assert.deepEqual(capped.resumeState, boot.resumeState);
  assert.deepEqual(capped.checkpoint, boot.checkpoint);
  assert.deepEqual(capped.workingState, boot.workingState);
  assert.equal(capped.budget.enforced, true);
  assert.equal(capped.budget.originalChars, original);
  assert.equal(capped.budget.complete, false);
  assert.ok(Object.keys(capped.budget.trimmed).length >= 2);
  if (capped.decisions.length) assert.equal(capped.decisions.at(-1).id, 23, 'newest decision survives');
  if (capped.facts.length) assert.equal(capped.facts[0].key, 'k0', 'newest fact survives');
  assert.equal(boot.facts.length, 80, 'input is not mutated');
  const small = { available: true, facts: [1] };
  assert.equal(enforceBootstrapBudget(small, 4000), small);
  const unavailable = { available: false, reason: 'x'.repeat(9000) };
  assert.equal(enforceBootstrapBudget(unavailable, 2000), unavailable);
});

test('client identity survives a restart through hashed-key persistence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-identity-'));
  const file = join(dir, 'mcp-client-identity.json');
  try {
    assert.equal(configureMcpClientIdentityStore(file), 0);
    rememberMcpClient('bearer:0123456789abcdef', { name: 'openai-mcp', version: '1.0.0' });
    rememberMcpClient('http|raw header text', { name: 'local', version: '1' });
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(saved.entries.map((e) => e.key), ['bearer:0123456789abcdef'], 'only hashed keys are written');
    assert.equal(getMcpClient('bearer:0123456789abcdef').name, 'openai-mcp');
    writeFileSync(file, JSON.stringify({ v: 1, entries: [
      { key: 'bearer:fedcba9876543210', name: 'openai-mcp', version: '2', at: Date.now() - 3 * 60 * 60 * 1000 },
      { key: 'bearer:aaaaaaaaaaaaaaaa', name: 'old', version: '1', at: Date.now() - 8 * 24 * 60 * 60 * 1000 },
      { key: 'not-a-hash', name: 'bad', version: '1', at: Date.now() },
    ] }));
    assert.equal(configureMcpClientIdentityStore(file), 1);
    assert.equal(getMcpClient('bearer:fedcba9876543210').name, 'openai-mcp', 'identity older than two hours is still known');
    assert.equal(getMcpClient('bearer:aaaaaaaaaaaaaaaa'), null);
    assert.equal(getMcpClient('not-a-hash'), null);
  } finally {
    configureMcpClientIdentityStore(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('root-less bootstrap falls back when the active project lost its state', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { WorkspaceContextService } = await import('../dist/workspace-memory.js');
  const dataDir = await mkdtemp(join(tmpdir(), 'nhd-bootstrap-fallback-'));
  const good = join(dataDir, 'good');
  const gone = join(dataDir, 'gone');
  const alive = new Set([good, gone]);
  const guard = (input) => { if (!alive.has(input)) throw new Error('Project has not been initialized.'); };
  const projects = {
    status(input) { guard(input); return { projectId: input === good ? 'p-good' : 'p-gone', name: input === good ? 'Good' : 'Gone', root: input, type: 'software', stateDir: input + '.nhd', updatedAt: '2026-01-01T00:00:00.000Z', documents: 0, decisions: [], unresolved: 0, currentEdit: null, lastQa: null }; },
    readMemory(input) { guard(input); return { section: 'memory', text: '# memory' }; },
    listDecisions() { return []; },
  };
  const service = new WorkspaceContextService({ dataDir }, projects, undefined, { maxFactHistory: 20 });
  service.checkpoint(good, { summary: 'Good project checkpoint.' });
  service.checkpoint(gone, { summary: 'Gone project checkpoint.' });
  alive.delete(gone);
  const boot = service.bootstrap(undefined, { activate: false });
  assert.equal(boot.available, true);
  assert.equal(boot.activeProject.root, good);
  assert.equal(boot.bindingResolution.source, 'global_active_fallback');
  assert.throws(() => service.bootstrap(gone), /not been initialized/, 'an explicit root stays strict');
  alive.delete(good);
  assert.equal(service.bootstrap(undefined, { activate: false }).available, false);
});

test('bootstrap carries a bounded handoff card that survives the hard cap', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { WorkspaceContextService } = await import('../dist/workspace-memory.js');
  const dataDir = await mkdtemp(join(tmpdir(), 'nhd-handoff-card-'));
  const root = join(dataDir, 'xuong-noi-that');
  const projects = {
    status(input) { if (input !== root) throw new Error('Project has not been initialized.'); return { projectId: 'p-1', name: 'Marketing xưởng nội thất', root, type: 'mixed', stateDir: root + '.nhd', updatedAt: '2026-01-01T00:00:00.000Z', documents: 0, decisions: [], unresolved: 0, currentEdit: null, lastQa: null }; },
    readMemory() { return { section: 'memory', text: '# memory\n' + 'x'.repeat(6000) }; },
    listDecisions() { return []; },
  };
  const service = new WorkspaceContextService({ dataDir }, projects, undefined, { maxFactHistory: 20 });
  service.checkpoint(root, {
    summary: 'Đã soạn xong bài "Gỗ sáng hay tối", chờ lên lịch.',
    nextAction: 'Lên lịch bài lúc 19:30 rồi kiểm tra ở danh sách bài đã lên lịch.',
    objective: 'Đăng bài tuần 2 tháng 12',
    facts: Array.from({ length: 30 }, (_, i) => ({ key: 'note.' + i, value: 'v'.repeat(500), category: 'working_state' })),
  });
  const boot = service.bootstrap(undefined, { activate: false });
  assert.match(boot.handoff.text, /^GÓI BÀN GIAO/);
  assert.match(boot.handoff.text, /Marketing xưởng nội thất/);
  assert.match(boot.handoff.text, /Bước kế tiếp: Lên lịch bài lúc 19:30/);
  assert.match(boot.handoff.text, /Mốc gần nhất #1/);
  assert.ok(boot.handoff.text.length <= 2000);
  assert.equal(boot.handoff.basis.semanticCheckpointSequence, 1);
  const capped = enforceBootstrapBudget(boot, 6000);
  assert.ok(JSON.stringify(capped).length <= 6000);
  assert.match(capped.handoff.text, /Bước kế tiếp: Lên lịch bài lúc 19:30/, 'the card outlives bulk collections');
  assert.equal(capped.facts.length < boot.facts.length, true);
});
