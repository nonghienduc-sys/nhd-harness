import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentActionMatch } from '../dist/payment-policy.js';

// 22/12: a python_run script that only read a .docx was blocked, because a string right after "(" was
// taken for a command head and the file name holds "thanh_toan".
test('a document name passed to a function is data, not a payment', () => {
  const allowed = [
    'import re,zipfile\nb="D:/Ho so/"\ndef t(f):\n  x=zipfile.ZipFile(b+f).read("word/document.xml").decode()\n  return re.sub("<[^>]+>","",x)\na=t("10_Giay_de_nghi_nghiem_thu_va_thanh_toan.docx");g=t("00_HO_SO.docx")\nprint(a in g)',
    'd=fitz.open("D:/Ho so/Đề nghị thanh toán.pdf")',
    'd=Document("D:\\\\Ho so\\\\thanh_toan.docx")',
    "text=open('chuyen_khoan.txt').read()",
    'df=pd.read_csv("billing.csv")'
  ];
  for (const code of allowed) assert.equal(paymentActionMatch(code, 'command'), null, code);
});

test('payments stay blocked when a document name is next to them', () => {
  const blocked = [
    // The function pays, whatever file it is given.
    'pay_now("hoa_don.pdf")', 'chuyen_tien("ds.xlsx")', 'thanh_toan("a.docx")',
    // The word is outside the file name.
    'open("thanh_toan.docx"); pay now', 'open("thanh_toan.docx")\nthanh toán', 'open("thanh_toan.docx", "chuyển tiền")',
    // A request or a driven browser.
    'import requests\nrequests.post("https://x.test/thanh_toan.json")',
    'import httpx\nc=httpx.Client(base_url=u)\nc.post("thanh_toan.json")',
    'from playwright.sync_api import sync_playwright\npage.click("thanh toan.pdf")',
    'client.post("/checkout.json")', 'client.post("//x/checkout.json")', 'open("https://x.test/thanh-toan.pdf")',
    // A script, a program, a web page, a name that is not a file.
    'run("thanh_toan.py")', 'run("chuyen_tien.ps1")', 'run("payment.mjs")', 'startfile("payment.exe")', 'show("checkout.html")',
    'click("Thanh toán")', 'click("Mua hàng")',
    // A command head and a subexpression.
    '& ("thanh_toan.docx")', '"thanh_toan.docx"', 'echo ("$(pay now).docx")'
  ];
  for (const code of blocked) assert.notEqual(paymentActionMatch(code, 'command'), null, code);
});

test('controls, fields and addresses are not touched by the exemption', () => {
  for (const context of ['action', 'control'])
    assert.notEqual(paymentActionMatch('open("thanh_toan.docx")', context), null, context);
  assert.equal(paymentActionMatch('Số tài khoản nhận', 'field')?.rule_id, 'fin.transfer-field');
  assert.equal(paymentActionMatch('Số tiền chuyển', 'field')?.rule_id, 'fin.transfer-field');
});
