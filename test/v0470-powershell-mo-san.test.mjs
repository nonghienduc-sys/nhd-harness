import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../dist/db.js';
import { FileService } from '../dist/files.js';
import { TerminalService } from '../dist/terminal.js';
import { fitsWarmShell, resolveWarmShell, WarmPowerShellPool } from '../dist/warm-powershell.js';

const tick = () => new Promise(done => setImmediate(done));
let nextPid = 5000;
/** A PowerShell stand-in; `answer(line, child)` runs when Harness closes its input. */
function fakeShell(answer = () => {}) {
  const child = new EventEmitter();
  Object.assign(child, { pid: ++nextPid, exitCode: null, signalCode: null, killed: false });
  child.stdout = Object.assign(new EventEmitter(), { destroy() {} });
  child.stderr = Object.assign(new EventEmitter(), { destroy() {} });
  child.stdin = Object.assign(new EventEmitter(), { end(line) { child.line = line; setImmediate(() => answer(line, child)); } });
  child.kill = () => { child.killed = true; child.done(null); return true; };
  child.done = (code) => { child.exitCode = code; child.emit('exit', code, null); child.emit('close', code, null); };
  return child;
}
const decode = (line) => { const [mark, cwd, command] = line.trim().split(' '); return { mark, cwd: Buffer.from(cwd, 'base64').toString(), command: Buffer.from(command, 'base64').toString() }; };

function pool(spare, extra = {}) {
  const started = [];
  const settings = { spare };
  const it = new WarmPowerShellPool({ settings: () => settings, env: () => ({}), cwd: '.', spawnProcess: () => { const child = fakeShell(); started.push(child); return child; }, freeMemory: () => 8e9, ...extra });
  return { it, started, settings };
}

test('the setting is a small whole number, one by default', () => {
  assert.deepEqual([undefined, {}, { spare: 0 }, { spare: 2.7 }, { spare: 99 }, { spare: 'x' }, { spare: -1 }].map(v => resolveWarmShell(v).spare), [1, 1, 0, 2, 3, 1, 0]);
});

test('every process is used for one command and replaced', async () => {
  const { it, started } = pool(1);
  it.fill();
  const first = it.run('Write-Output "Tiếng Việt"\n# hết', 'D:\\Xưởng');
  assert.equal(first.child, started[0]);
  assert.deepEqual(decode(started[0].line), { mark: first.mark, cwd: 'D:\\Xưởng', command: 'Write-Output "Tiếng Việt"\n# hết' });
  assert.equal(it.run('second', '.'), null, 'no process is waiting yet');
  await tick(); await tick();
  assert.equal(started.length, 2);
  assert.equal(it.run('third', '.').child, started[1]);
});

test('off, low memory and stop keep no process', async () => {
  const low = pool(1, { freeMemory: () => 1e8 }); low.it.fill(); assert.equal(low.started.length, 0);
  const { it, started, settings } = pool(2);
  it.fill(); assert.equal(started.length, 2);
  settings.spare = 0; it.fill();
  assert.ok(started.every(child => child.killed)); assert.equal(it.run('x', '.'), null);
  const last = pool(1); last.it.fill(); last.it.stop();
  assert.ok(last.started[0].killed); assert.equal(last.it.run('x', '.'), null);
});

test('a waiting process that dies is not handed over', async () => {
  const { it, started } = pool(1);
  it.fill(); started[0].done(1);
  assert.equal(it.run('x', '.'), null);
});

test('only a trailing backtick needs a new process', () => {
  assert.deepEqual(['a', 'a `\nb', 'a # x', 'a `', 'a `\n '].map(fitsWarmShell), [true, true, true, false, false]);
});

async function terminalWith(answer) {
  const dir = await mkdtemp(join(tmpdir(), 'warm-shell-'));
  const backupDir = join(dir, 'backups'); await mkdir(backupDir);
  const config = { roots: [dir], intakeRoots: [], dataDir: dir, backupDir, writeEnabled: true, terminalEnabled: true, disabledSkills: [], emergencyStop: false };
  const store = new Store(join(dir, 'test.sqlite'));
  const cold = [];
  const terminal = new TerminalService(config, store, new FileService(config, store), {
    drainGraceMs: 10, isProcessAlive: () => true,
    spawnProcess: (_file, args) => { const child = fakeShell(); cold.push(args.at(-1)); setImmediate(() => { child.stdout.emit('data', Buffer.from('cold')); child.done(0); }); return child; },
  });
  const shells = pool(1, { spawnProcess: () => fakeShell(answer) });
  terminal.warmShells = shells.it; shells.it.fill();
  const run = async (command) => { const p = terminal.preview(command, dir); return terminal.execute(p.actionId, p.commandHash, p.confirmationToken); };
  return { terminal, cold, run };
}

test('the mark is removed, even split over two chunks, and the exit code is kept', async () => {
  const { run, cold } = await terminalWith((line, child) => {
    const { mark } = decode(line);
    child.stdout.emit('data', Buffer.from(mark.slice(0, 9)));
    child.stdout.emit('data', Buffer.from(mark.slice(9) + 'xong'));
    child.done(1);
  });
  const result = await run('Write-Output xong');
  assert.equal(result.stdout, 'xong'); assert.equal(result.code, 1); assert.equal(result.warm, true);
  assert.ok(!('begun' in result)); assert.equal(cold.length, 0);
});

test('a command that never began runs once in a new process; one that began never runs again', async () => {
  const never = await terminalWith((_line, child) => child.done(90));
  assert.equal((await never.run('Write-Output 1')).stdout, 'cold'); assert.equal(never.cold.length, 1);
  const died = await terminalWith((line, child) => { child.stdout.emit('data', Buffer.from(decode(line).mark)); child.done(-1); });
  assert.equal((await died.run('Write-Output 1')).code, -1); assert.equal(died.cold.length, 0);
});

test('a command cancelled before it began stays cancelled', async () => {
  let started;
  const { terminal, run, cold } = await terminalWith((_line, child) => { started = child; });
  const pending = run('Write-Output 1');
  while (!started) await tick();
  terminal.cancelledRuns.add(terminal.listRunning()[0].runId);
  started.done(1);
  await pending;
  assert.equal(cold.length, 0);
});
