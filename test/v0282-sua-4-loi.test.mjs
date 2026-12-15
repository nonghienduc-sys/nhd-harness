import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../dist/db.js';
import { FileService, findNamePattern } from '../dist/files.js';
import { TerminalService, unwrapNestedPowerShell } from '../dist/terminal.js';
import { paymentActionMatch, assertPaymentTool } from '../dist/payment-policy.js';
import { withTimeLeft, scanHint } from '../dist/code-run.js';

test('v0.28.2: nested powershell -Command keeps $_', async () => {
  const inner = "Get-ChildItem D:\\ -Recurse | Where-Object { $_.FullName -notmatch 'x' } | Select-Object -First 3 -ExpandProperty FullName";
  assert.equal(unwrapNestedPowerShell('powershell -NoProfile -Command "' + inner + '"'), inner);
  assert.equal(unwrapNestedPowerShell('powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Write-Output \x60"a\x60" $env:USERNAME"'), 'Write-Output "a" $env:USERNAME');
  assert.equal(unwrapNestedPowerShell('Get-ChildItem | % { $_.Name }'), null);
  assert.equal(unwrapNestedPowerShell('powershell -Command "Get-Date"'), null);
  assert.equal(unwrapNestedPowerShell('powershell -Command "a" ; "b $x"'), null);
  assert.equal(unwrapNestedPowerShell("powershell -Command 'Get-ChildItem | % { $_.Name }'"), null);
  const dir = await mkdtemp(join(tmpdir(), 'nhd-0282-'));
  const config = { instanceId: 'test', roots: [dir], dataDir: dir, backupDir: join(dir, 'b'), writeEnabled: true, terminalEnabled: true, emergencyStop: false };
  const store = new Store(join(dir, 'test.sqlite'));
  const files = new FileService(config, store);
  const terminal = new TerminalService(config, store, files, { spawnProcess: () => { throw new Error('must never spawn'); } });
  const p = terminal.preview('powershell -NoProfile -Command "Get-ChildItem | Where-Object { $_.Length -gt 0 }"', dir, 10);
  assert.equal(store.getPending(p.actionId).payload.command, 'Get-ChildItem | Where-Object { $_.Length -gt 0 }');
});

test('v0.28.2: search words do not block a search results page', () => {
  const q = 'https://www.google.com/search?' + new URLSearchParams({ q: 'hỗ trợ thanh niên vay vốn ưu đãi Ngân hàng chính sách, thanh toán, chuyển khoản', hl: 'vi' });
  assert.equal(paymentActionMatch(q), null);
  assert.doesNotThrow(() => assertPaymentTool('coc_coc_tab', { action: 'open', url: q, agent_window: true }));
  assert.equal(paymentActionMatch('https://www.bing.com/search?q=thanh+to%C3%A1n'), null);
  assert.ok(paymentActionMatch('https://example.vn/thanh-toan?x=1'));
  assert.ok(paymentActionMatch('https://www.google.com/search?q=a https://momo.vn'));
  assert.ok(paymentActionMatch('https://www.google.com/thanh-toan?q=a'));
});

test('v0.28.2: fs_list name search stops in time and keeps what it found', async () => {
  assert.equal(withTimeLeft('fs_list', { path: 'D:\\', name: '*x*', recursive: true }, 60_000).max_s, 40);
  assert.equal(withTimeLeft('fs_list', { name: 'x', max_s: 300 }, 20_000).max_s, 17);
  assert.equal(withTimeLeft('fs_list', { path: 'D:\\' }, 20_000).max_s, undefined);
  assert.match(scanHint('terminal_execute'), /recursive:true/);
  assert.equal(scanHint('wait(5000)'), '');
  assert.ok(findNamePattern('*GDPX*').test('03_CONG_NGHE_gdpx_IOT'));
  assert.ok(!findNamePattern('*.pdf').test('a.pdf.txt'));
  assert.ok(findNamePattern('Kế hoạch').test('Ke_ Kế hoạch 2027.docx'));
  const dir = await mkdtemp(join(tmpdir(), 'nhd-0282f-'));
  await mkdir(join(dir, 'a', 'GDPX_Khuyen'), { recursive: true });
  await mkdir(join(dir, 'node_modules', 'GDPX_lib'), { recursive: true });
  await writeFile(join(dir, 'a', 'GDPX_Khuyen', 'bao_cao_gdpx.txt'), 'x');
  const config = { instanceId: 'test', roots: [dir], dataDir: dir, backupDir: join(dir, 'b'), writeEnabled: true, terminalEnabled: true, emergencyStop: false };
  const files = new FileService(config, new Store(join(dir, 'test.sqlite')));
  const all = await files.find(dir, '*gdpx*', { recursive: true });
  assert.deepEqual(all.entries.map(e => e.name).sort(), ['GDPX_Khuyen', 'bao_cao_gdpx.txt']);
  assert.equal(all.timed_out, false);
  const top = await files.find(dir, 'gdpx', { recursive: false });
  assert.equal(top.entries.length, 0);
  const one = await files.find(dir, '*gdpx*', { recursive: true, limit: 1 });
  assert.equal(one.entries.length, 1);
  assert.match(one.note, /limit/);
});
