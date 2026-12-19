import test from 'node:test';
import assert from 'node:assert/strict';
import { isPaymentAction, paymentActionMatch, assertPaymentTool } from '../dist/payment-policy.js';
import { paymentControlMetaMatch, openControlMetaDenial, controlKind, openControlDenial } from '../dist/access-mode.js';

// 0.39.4 (19/12): a Canva text box holding "Alipay" could not be edited. Payment is blocked by what
// a control does, not by the words on the page or in a design.
test('0.39.4: words in a design, a text box or a composer are not a payment', () => {
  const content = [
    { tag: 'div', role: 'group', name: 'Alipay', text: 'Alipay WeChat Pay' },
    { tag: 'div', role: 'group', name: 'Thanh toán', text: 'Thanh toán khi nhận hàng' },
    { tag: 'div', role: 'textbox', name: 'Bạn đang nghĩ gì?', text: 'Thanh toán qua Alipay, MoMo, chuyển khoản', contentEditable: true },
    { tag: 'textarea', role: 'textbox', name: 'Ghi chú', text: 'Alipay' },
    { tag: 'img', role: 'img', name: 'Logo Alipay', text: '' },
    { tag: 'button', role: 'button', name: 'Alipay', text: 'Alipay' },
    { tag: 'button', role: 'button', name: 'WeChat Pay', text: '' },
    { tag: 'p', role: 'paragraph', name: '', text: 'Pay now' }
  ];
  for (const meta of content) {
    assert.equal(paymentControlMetaMatch(meta), null, JSON.stringify(meta));
    assert.equal(openControlMetaDenial(meta, true), null, JSON.stringify(meta));
  }
  assert.equal(controlKind(content[0]), 'content');
  assert.equal(openControlDenial('Alipay', false, true), null);
  assert.equal(isPaymentAction('Alipay', 'control'), false);
  assert.doesNotThrow(() => assertPaymentTool('coc_coc_click', { selectorId: 'cocsel-1', label: 'Alipay' }));
});

test('0.39.4: paying, ordering, transferring and card fields stay blocked', () => {
  const blocked = [
    [{ tag: 'button', role: 'button', name: 'Thanh toán', text: '' }, 'fin.action'],
    [{ tag: 'button', role: 'button', name: 'Pay with Alipay', text: '' }, 'fin.action'],
    [{ tag: 'div', role: '', name: '', text: 'Đặt hàng' }, 'fin.action'],
    [{ tag: 'a', role: 'link', name: 'Mở', text: '', href: 'https://www.paypal.com/' }, 'fin.gateway'],
    [{ tag: 'button', role: 'button', name: 'Xác nhận giao dịch', text: '' }, 'fin.confirm'],
    [{ tag: 'input', role: 'textbox', type: 'text', name: 'Card number', text: '' }, 'fin.card-or-account-field'],
    [{ tag: 'input', role: 'textbox', type: 'text', name: 'Số thẻ', text: '' }, 'fin.card-or-account-field'],
    [{ tag: 'input', role: 'textbox', type: 'text', name: 'CVV', text: '' }, 'fin.card-or-account-field'],
    [{ tag: 'input', role: 'textbox', type: 'text', name: 'Số tiền chuyển', text: '' }, 'fin.transfer-field'],
    [{ tag: 'input', type: 'submit', name: 'Buy now', text: '' }, 'fin.action']
  ];
  for (const [meta, rule] of blocked) {
    assert.equal(paymentControlMetaMatch(meta)?.rule_id, rule, JSON.stringify(meta));
    assert.equal(openControlMetaDenial(meta, true), 'payment', JSON.stringify(meta));
  }
  assert.equal(openControlMetaDenial({ tag: 'input', type: 'password', name: 'x' }, true), 'credentials');
  assert.equal(openControlMetaDenial({ tag: 'input', role: 'textbox', type: 'text', name: 'Mã OTP' }, true), 'credentials');
  assert.equal(openControlMetaDenial({ tag: 'div', role: 'group', name: '', text: 'Nhập mật khẩu' }, true), null);
  assert.throws(() => assertPaymentTool('coc_coc_click', { label: 'Thanh toán' }), /PAYMENT_BLOCKED/);
  assert.equal(isPaymentAction('Alipay'), true, 'an address or action naming a gateway is still checked');
});

test('0.39.4: a gateway name in a command blocks only when the command reaches it', () => {
  for (const cmd of ['findstr /s /i alipay src\\*.ts', 'Select-String -Pattern "wechat pay|alipay" x.txt', 'echo MoMo'])
    assert.equal(paymentActionMatch(cmd, 'command'), null, cmd);
  for (const cmd of ['curl https://intlmapi.alipay.com/gateway.do', 'Start-Process https://www.alipay.com', '& "D:\\x\\alipay.exe"', 'Invoke-WebRequest momo.vn'])
    assert.equal(paymentActionMatch(cmd, 'command')?.rule_id?.startsWith('fin.'), true, cmd);
});
