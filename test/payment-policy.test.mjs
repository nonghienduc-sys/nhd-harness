import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPaymentAction, paymentActionMatch, assertPaymentAction, assertPaymentTool } from '../dist/payment-policy.js';
import { Store } from '../dist/db.js';
import { FileService } from '../dist/files.js';
import { TerminalService } from '../dist/terminal.js';

test('Unicode, tokens, camelCase, snake_case, URL and non-payment checkout exceptions', () => {
  for (const s of ['Thanh toán','THANH TOAN','chuyển khoản','CHUYEN_TIEN','nạp tiền','đặt hàng','giao dịch tài chính','ＰＡＹＭＥＮＴ','payNow','place-order','wireTransfer','https://momo.vn','https://example.test/%74hanh%20toan','VNPay','ZaloPay','Stripe']) {
    assert.throws(() => assertPaymentAction(s), /PAYMENT_BLOCKED/, s);
  }
  for (const s of ['momentum','striped','checkoutable','git checkout main','actions/checkout@v4','npm test']) {
    assert.equal(isPaymentAction(s, 'command'), false, s);
  }
  assert.throws(() => assertPaymentAction('git checkout main; pay now', 'command'), /PAYMENT_BLOCKED/);
});
test('only action metadata is checked, never document content or prompt', () => {
  assert.doesNotThrow(() => assertPaymentTool('fs_preview_write', {path:'test.md',content:'Hồ sơ thanh toán'}));
  assert.doesNotThrow(() => assertPaymentTool('receipt_write', {receipt:{task:'payment',checks:[{cmd:'payment'}]}}));
  assert.doesNotThrow(() => assertPaymentTool('office_preview_edit', {operation:'replace', text:'thanh toán'}));
  assert.doesNotThrow(() => assertPaymentTool('code_run',{code:'return "payment"'}));
  assert.throws(() => assertPaymentTool('bank_payment',{}), /PAYMENT_BLOCKED/);
  assert.throws(() => assertPaymentTool('isolated_browser_act',{op:'navigate',url:'https://paypal.com'}), /PAYMENT_BLOCKED/);
  assert.throws(() => assertPaymentTool('browser_batch',{steps:[{action:'click',selectorId:'payNow'}]}), /PAYMENT_BLOCKED/);
  assert.throws(() => assertPaymentTool('terminal_preview',{command:'pay now',task_run_id:'approved',confirmation_token:'approved'}), /PAYMENT_BLOCKED/);
});
test('terminal preview and execute block directly invoked scripts, including changes after preview', async () => {
  const dir=await mkdtemp(join(tmpdir(),'nhd-policy-'));
  const backupDir=join(dir,'backups'); await mkdir(backupDir);
  const config={instanceId:'test',roots:[dir],dataDir:dir,backupDir,writeEnabled:true,terminalEnabled:true,emergencyStop:false};
  const store=new Store(join(dir,'test.sqlite'));
  const files=new FileService(config,store);
  const terminal=new TerminalService(config,store,files,{spawnProcess:()=>{throw new Error('must never spawn');}});
  assert.throws(()=>terminal.preview('pay now',dir,10,{},'approved'),/PAYMENT_BLOCKED/);
  const script=join(dir,'test.ps1');
  const cmd="& '"+script+"'";
  await writeFile(script,"Write-Output 'thanh toán'",'utf8');
  assert.throws(()=>terminal.preview(cmd,dir,10),/PAYMENT_BLOCKED/);
  await writeFile(script,"Write-Output 'ok'",'utf8');
  const p=terminal.preview(cmd,dir,10);
  await writeFile(script,"Write-Output 'chuyển khoản'",'utf8');
  await assert.rejects(terminal.execute(p.actionId,p.commandHash,p.confirmationToken,p.criticalConfirmation),/PAYMENT_BLOCKED/);
});

test('A2: literal data paths and git global options are not payment actions', () => {
  const allowed = [
    'python -I x.py "D:\\Ho so\\Đề nghị thanh toán.docx"',
    'Set-Location "D:\\a\\quyen_thanh_toan"',
    'Get-Content D:\\x\\billing.csv',
    'python wise.py',
    'git -C D:\\x checkout main',
    'git -C "D:\\x\\quyen_thanh_toan" checkout main',
    'git -c k=v checkout main',
    'git -C D:\\x -c k=v checkout main',
    'git add src/payment-policy.ts',
    'npm test',
    'cd "D:\\a\\quyen_thanh_toan"',
    'tool --cwd "D:\\a\\quyen_thanh_toan"',
    "Get-Content 'D:\\Ho so\\Đề nghị thanh toán.docx'"
  ];
  for (const cmd of allowed) assert.equal(isPaymentAction(cmd, 'command'), false, cmd);
});
test('0.25.6: a bank or payment name inside a file or folder path is data, not an action', () => {
  const allowed = [
    '$w=New-Object -ComObject Word.Application; $d=$w.Documents.Open("D:\\Ho so\\PVcomBank\\Hop dong vay.docx"); $d.Save()',
    'Copy-Item "D:\\Ngân hàng\\Vietcombank\\sao kê" "D:\\Lưu trữ\\Vietcombank"',
    'Get-ChildItem -Path D:\\NHD\\Thanh toán\\2026',
    "$f = 'C:\\Users\\x\\Documents\\Techcombank'; Test-Path $f",
    'python -I fix.py "$d\\MB Bank\\HĐ.docx"',
    'Remove-Item .\\tmp\\chuyen_khoan_cu'
  ];
  for (const cmd of allowed) assert.equal(isPaymentAction(cmd, 'command'), false, cmd);
  const blocked = [
    'Start-Process https://vcbdigibank.vietcombank.com.vn/',
    '& "D:\\Tools\\vietcombank.exe"',
    'python "D:\\x\\chuyen_tien.py"',
    'Get-Item "D:\\a\\b.docx"; chuyển tiền',
    'echo "$(pay now)\\x.docx"',
    'Invoke-WebRequest https://ebanking.pvcombank.com.vn/thanh-toan'
  ];
  for (const cmd of blocked) assert.equal(isPaymentAction(cmd, 'command'), true, cmd);
});
test('A2: non-data tokens, actual payment commands and URL domains remain blocked', () => {
  const blocked = [
    'echo payment','pay now','curl https://api.stripe.com/v1/charges',
    'python payment.py','D:\\x\\paypal.exe','npm run payment',
    'Start-Process https://vnpay.vn','git checkout main; pay now',
    'git -C D:\\x checkout main; pay now','git -c payment=1 checkout main',
    'payment.ts','echo --payment','echo payment --cwd D:\\x',
    'curl https://example.test/payment.json','python "D:\\x\\payment.ps1"',
    'echo "$(pay now).docx"', 'cd https://paypal.com'
  ];
  for (const cmd of blocked) assert.throws(() => assertPaymentAction(cmd, 'command'), /PAYMENT_BLOCKED/, cmd);
  for (const [word,domain] of [['wise','wise.com'],['vib','vib.com.vn'],['ocb','ocb.com.vn'],['acb','acb.com.vn'],['msb','msb.com.vn'],['shb','shb.com.vn']]) {
    assert.equal(isPaymentAction(word), false, word);
    assert.equal(isPaymentAction('python '+word+'.py','command'), false, word);
    // A bank's public page opens; wise.com only moves money.
    assert.equal(isPaymentAction('https://'+domain+'/'),word==='wise',domain);
    assert.throws(()=>assertPaymentAction('https://online.'+domain+'/'),/PAYMENT_BLOCKED/);
    assert.throws(()=>assertPaymentAction('curl https://api.'+domain+'/','command'),/PAYMENT_BLOCKED/);
  }
});

test('commands quoting the policy\'s own identifiers are not payment actions; real payments in them still are', () => {
  const allowed = [
    'node -e "if (out.includes(\'PAYMENT_BLOCKED\')) process.exit(1)"',
    'node -e "import(\'./dist/payment-policy.js\').then(m=>console.log(m.isPaymentAction(x)))"',
    'grep -rn "assertPaymentTool\|assertPaymentAction" src',
    'node --test test/payment-policy.test.mjs',
    'node -e "throw new Error(\'payment action is platform-hard-denied\')"',
    'node -e "const n=normalizePaymentText(s)"'
  ];
  for (const s of allowed) assert.equal(isPaymentAction(s, 'command'), false, s);
  const blocked = [
    'node -e "fetch(\'https://api.example.test/v1/payments\',{method:\'POST\'})"',
    'curl https://api.stripe.com/v1/charges',
    'node -e "isPaymentAction(x); fetch(\'/checkout\')"',
    'echo PAYMENT_BLOCKED && node pay-now.js',
    'node -e "PAYMENT_BLOCKEDpay()"',
    'curl https://vib.com.vn/ # PAYMENT_BLOCKED',
    'node -e "chuyen_khoan(isPaymentAction)"'
  ];
  for (const s of blocked) assert.equal(isPaymentAction(s, 'command'), true, s);
  // Action context (UI labels, URLs) is unchanged.
  assert.equal(isPaymentAction('PAYMENT_BLOCKED pay now'), true);
});

test('0.28.1: the name of a bank is not a payment', () => {
  const commands = [
    'python -I "D:\\Hồ sơ\\Ngân hàng\\PVcomBank\\sua_word.py"',
    'python -I "D:\\Hồ sơ\\Agribank\\sua_word.py"',
    'SKIP = {"AGRIBANK", "PVCOMBANK"}\nfor d in root.iterdir():\n    if d.name in SKIP: continue',
    'Add-Content -Path "D:\\x\\NHAT_KY.md" -Value "Gặp Agribank, ngân hàng hỏi vốn góp vốn của thành viên" -Encoding utf8',
    'Start-Process "https://techcombank.com/khach-hang-doanh-nghiep/huong-dan-mo-tai-khoan"',
    'Start-Process https://www.vietcombank.com.vn/'
  ];
  for (const s of commands) assert.equal(paymentActionMatch(s, 'command'), null, s);
  for (const s of ['Đăng ký tài khoản https://pvconnect-biz.pvcombank.com.vn/register', 'button Đăng ký tài khoản ngân hàng', 'link Agribank', 'https://www.agribank.com.vn/vn/ngan-hang-so/internet-banking'])
    assert.equal(paymentActionMatch(s), null, s);
  assert.doesNotThrow(() => assertPaymentTool('coc_coc_tab', { action: 'open', url: 'https://techcombank.com/thong-tin/huong-dan' }));
});
test('0.28.1: payment actions stay blocked and name their rule', () => {
  const expected = [
    ['button Chuyển tiền', 'action', 'fin.action', 'chuyen tien'],
    ['button Xác nhận giao dịch', 'action', 'fin.confirm', 'xac nhan giao dich'],
    ['text Số tiền cần chuyển', 'action', 'fin.transfer-field', 'so tien can chuyen'],
    ['text Số tài khoản nhận', 'action', 'fin.transfer-field', 'so tai khoan nhan'],
    ['text Tài khoản thụ hưởng', 'action', 'fin.transfer-field', 'tai khoan thu huong'],
    ['https://paypal.com', 'action', 'fin.gateway', 'paypal'],
    ['https://vcbdigibank.vietcombank.com.vn/', 'action', 'fin.online-banking', 'vcbdigibank.vietcombank.com.vn'],
    ['requests.post("https://api.techcombank.com.vn/v1/x")', 'command', 'fin.bank-request', 'api.techcombank.com.vn'],
    ['curl vietcombank.com.vn', 'command', 'fin.bank-request', 'vietcombank.com.vn'],
    ['Start-Process "D:\\Tools\\Vietcombank.exe"', 'command', 'fin.bank-app', 'Vietcombank.exe'],
    ['Start-Process vietcombank://home', 'command', 'fin.bank-app', 'vietcombank'],
    ['Add-Content x.txt Agribank; pay now', 'command', 'fin.action', 'pay now']
  ];
  for (const [text, context, rule_id, matched] of expected) {
    assert.deepEqual(paymentActionMatch(text, context), { rule_id, matched }, text);
    assert.throws(() => assertPaymentAction(text, context), error => error.message.startsWith('PAYMENT_BLOCKED: ') && error.message.includes('rule_id=' + rule_id) && error.message.includes('matched="' + matched + '"'), text);
  }
});
