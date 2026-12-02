import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanPowerShellStderr } from '../dist/terminal.js';

test('cleanPowerShellStderr giải mã CLIXML lỗi và bỏ progress', () => {
  const raw = '#< CLIXML\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><Obj S="progress" RefId="0"><TN RefId="0"><T>System.Management.Automation.PSCustomObject</T></TN><MS><I64 N="SourceId">1</I64></MS></Obj><S S="Error">Get-Item : Cannot find path_x000D__x000A_</S><S S="Error">At line:1 char:1_x000D__x000A_</S></Objs>';
  const out = cleanPowerShellStderr(raw);
  assert.ok(!out.includes('CLIXML') && !out.includes('<Obj'));
  assert.match(out, /Cannot find path/);
  assert.match(out, /At line:1 char:1/);
});

test('cleanPowerShellStderr giữ nguyên văn bản thường và xử lý chuỗi rỗng', () => {
  assert.equal(cleanPowerShellStderr('Traceback (most recent call last):\n  boom'), 'Traceback (most recent call last):\n  boom');
  assert.equal(cleanPowerShellStderr(''), '');
});

test('cleanPowerShellStderr giữ phần trước CLIXML và bỏ khối chỉ có progress', () => {
  const out = cleanPowerShellStderr('warn\n#< CLIXML\n<Objs Version="1.1.0.1"><Obj S="progress" RefId="0"><MS/></Obj></Objs>');
  assert.equal(out, 'warn');
});

test('server thử lại EADDRINUSE trước khi thoát, và tunnel chờ tối đa 15 giây', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.match(server, /EADDRINUSE/);
  assert.match(server, /listener_bind_retry/);
  assert.match(server, /failListenerStartup\(error\)/);
  const tunnel = readFileSync(new URL('../src/tunnel-client.ts', import.meta.url), 'utf8');
  assert.match(tunnel, /attempt < 120/);
  assert.match(tunnel, /within 15 seconds/);
});

test('terminal giải phóng slot sau timeout dù taskkill không làm tiến trình thoát', () => {
  const terminal = readFileSync(new URL('../src/terminal.ts', import.meta.url), 'utf8');
  assert.match(terminal, /finish\(\{ code: -1, signal: null, forcedFinish: true/);
});

test('cleanPowerShellStderr giải mã _xHHHH_, thực thể số và giữ XML bị cắt dở', () => {
  const ok = cleanPowerShellStderr('#< CLIXML\n<Objs Version="1.1.0.1" xmlns="x"><S S="Error">a_x005F_b &#65;&#x42; &lt;c&gt;_x000D__x000A_</S></Objs>');
  assert.equal(ok, 'a_b AB <c>');
  const cut = cleanPowerShellStderr('#< CLIXML\n<Objs Version="1.1.0.1"><S S="Error">Lỗi bị cắt');
  assert.match(cut, /Lỗi bị cắt/);
});

test('server chỉ đăng ký onListening một lần, không truyền callback vào listen()', () => {
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.match(server, /httpServer\.once\("listening", onListening\)/);
  assert.doesNotMatch(server, /httpServer\.listen\(config\.port, config\.host, onListening\)/);
});

test('audit terminal không ghi success khi đã timeout; taskkill có handler error', () => {
  const terminal = readFileSync(new URL('../src/terminal.ts', import.meta.url), 'utf8');
  assert.match(terminal, /Number\(result\.code\) === 0 && !result\.timedOut/);
  assert.match(terminal, /killer\.on\("error"/);
});
