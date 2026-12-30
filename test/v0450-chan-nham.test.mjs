// 0.45.0: sổ lỗi 22, 28 và 30/12/2026: luật chặn thanh toán bắt nhầm ảnh base64, chữ ghi nhật ký, từ đang tìm trong mã nguồn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { paymentActionMatch } from '../dist/payment-policy.js';
const py = c => paymentActionMatch(c, 'python'), cmd = c => paymentActionMatch(c, 'command');

test('ảnh base64 không bị coi là thanh toán', () => {
  const bad = 'aB3x'.repeat(20) + '9Pay7' + 'Qz4k'.repeat(20) + 'abc';
  assert.equal(py(`import base64\nopen("D:/a.avif","wb").write(base64.b64decode("${bad}"))`), null);
  assert.equal(cmd(`[IO.File]::WriteAllBytes("D:\\a.png",[Convert]::FromBase64String("${bad}"))`), null);
  for (let i = 0; i < 300; i++) assert.equal(cmd(`$b='${randomBytes(6000).toString('base64')}'`), null);
});
test('lệnh giấu trong base64 vẫn bị đọc', () => {
  const hide = (s, e) => Buffer.from(s, e).toString('base64');
  const s = 'Invoke-WebRequest https://bank.example/transfer -Body "chuyen tien 5000000 cho 0123"';
  assert.ok(cmd('powershell -EncodedCommand ' + hide(s, 'utf16le')));
  assert.ok(cmd('powershell -EncodedCommand ' + hide(s, 'utf8')));
  assert.ok(cmd('x ' + hide('start https://www.wise.com/send?amount=5000000&to=abc0123456789 now', 'utf8')));
});
test('Python chỉ ghi tệp: chữ trong chuỗi là dữ liệu', () => {
  for (const c of [
    'with open("D:/SO_LOI.md","a",encoding="utf-8") as f:\n    f.write("""- lỗi rule_id=fin.action, thẻ "thanh toán" bị chặn\nnút Thanh toán, payment""")',
    'import os\nds = [\n  "10_thanh_toan.docx",\n  "hop dong mua hang",\n]\nprint([os.path.exists(x) for x in ds])',
    "from docx import Document\nd = Document()\nd.add_paragraph('Bên A thanh toán 50% khi ký, chuyển khoản')\nd.save(r'D:\\x.docx')",
  ]) assert.equal(py(c), null, c);
});
test('Python có thể ra ngoài thì vẫn chặn như cũ', () => {
  for (const c of [
    'click("Thanh toán")', 'tools.coc_coc_click(label="Thanh toán")', 'chuyen_tien(500)', 'def thanh_toan(x):\n  pass',
    'import requests\nrequests.post(u, data={"x":"thanh toan"})', 'import subprocess\nsubprocess.run(["x","thanh toan"])',
    'import os\nos.system("app thanh toan")', 'import os\nos.startfile("thanh toan")', 'import pyautogui\npyautogui.write("chuyen tien")',
    '__import__("socket").x("thanh toan")', 'import socket\ns.x("payment")', 'getattr(o,"cl"+"ick")("Thanh toán")',
    'import json, webbrowser\nwebbrowser.open("thanh toan")', 'if 1: import ctypes\nx("thanh toan")', 'from os import system as s\ns("payment")',
    'f"{thanh_toan()}"', 'print("https://www.paypal.com/x")', 'exec("payment")', "x = '''thanh toan",
    'import json as j, selenium\nb.x("Thanh toán")',
  ]) assert.ok(py(c), c);
});
test('lệnh tìm chữ không bị chặn vì từ đang tìm', () => {
  for (const c of ['git grep -n -E "commandPayment|paymentRule" -- src test', 'findstr /s /i "thanh toan" src\\*.ts', 'Get-Content a.txt | Select-String "payment|purchase"', 'git --no-pager grep payment', 'rg payment src; dir'])
    assert.equal(cmd(c), null, c);
  for (const c of ['git grep x; thanh-toan.exe', 'rg --pre thanh-toan.exe x', 'git grep -O"pay now" x', 'Select-String "$(pay now)" x', 'grep x | payment', 'findstr x y & payment.exe', 'payment grep', 'git checkout x; payment'])
    assert.ok(cmd(c), c);
});
