import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { So, tinhBieuThuc, docSoTuDo, phanBo, vat, lai, khauHao, tachCsv, thongKeBang } from '../dist/tinh-toan.js';

const kq = (dong, opts) => tinhBieuThuc(Array.isArray(dong) ? dong : [dong], opts).ket_qua.map(k => k.loi ? 'LOI:' + k.loi : k.ket_qua);
const S = So.parse;

test('v0.37.0 tinh_toan: số thập phân chính xác, không lệch dấu phẩy động', () => {
  assert.deepEqual(kq(['0.1+0.2', '1.1*1.1', '1 - 0.9', '100000 * 1.1']), ['0.3', '1.21', '0.1', '110000']);
  let tong = S('0'); for (let i = 0; i < 10000; i++) tong = tong.cong(S('0.01'));
  assert.equal(tong.toString(), '100');
});

test('v0.37.0 tinh_toan: biểu thức, biến, %, mũ, hàm, làm tròn', () => {
  assert.deepEqual(kq(['a = 1250000*12', 'a*8%', 'kq1 + kq2', '-2^2', '2^-2', '(1+0.5%)^2']), ['15000000', '1200000', '16200000', '-4', '0.25', '1.010025']);
  assert.deepEqual(kq(['lam_tron(2.5)', 'lam_tron(-2.5)', 'lam_tron_chan(2.5)', 'lam_tron(1234567, -3)', 'lam_tron_len(1.001, 2)', 'lam_tron_xuong(-1.001, 2)', 'cat(9.99)']), ['3', '-3', '2', '1235000', '1.01', '-1.01', '9']);
  assert.deepEqual(kq(['tong(1,2,3.5)', 'tb(2,4)', 'max(3,-1,7)', 'phan_tram(3,8)', 'tang_giam(200,150)', 'can(144)']), ['6.5', '3', '7', '37.5', '-25', '12']);
  const r = tinhBieuThuc(['10/3'], { chu_so: 2 }).ket_qua[0];
  assert.equal(r.ket_qua, '3.33'); assert.equal(r.gan_dung, true); assert.equal(r.hien_thi, '3,33');
  assert.equal(tinhBieuThuc(['gia*2'], { bien: { gia: '1.234.567,5' } }).ket_qua[0].hien_thi, '2.469.135');
});

test('v0.37.0 tinh_toan: lỗi nói rõ, dòng sau vẫn chạy', () => {
  const r = tinhBieuThuc(['1/0', 'x+1', '100 × 1,1', 'foo(2)', '2+2']);
  assert.equal(r.so_loi, 4);
  assert.match(r.ket_qua[0].loi, /Chia cho 0/);
  assert.match(r.ket_qua[1].loi, /Chưa có biến "x"/);
  assert.match(r.ket_qua[2].loi, /dấu chấm/);
  assert.match(r.ket_qua[3].loi, /Không có hàm/);
  assert.equal(r.ket_qua[4].ket_qua, '4');
});

test('v0.37.0 tinh_toan: đọc số kiểu Việt Nam và tiếng Anh', () => {
  const d = (x, k) => docSoTuDo(x, k).so?.toString() ?? null;
  assert.equal(d('1.234.567'), '1234567');
  assert.equal(d('1.234,5'), '1234.5');
  assert.equal(d('1,234,567.25'), '1234567.25');
  assert.equal(d('2,5'), '2.5');
  assert.equal(d('(500.000) đ'), '-500000');
  assert.equal(d('8%'), '0.08');
  assert.equal(d('abc'), null);
  assert.equal(docSoTuDo('1.500').mo_ho, true);
  assert.equal(d('1.500', 'en'), '1.5');
});

test('v0.37.0 tinh_toan: phân bổ khớp tổng, VAT', () => {
  const p = phanBo(S('100000'), [{ ten: 'A', ty_le: S('1') }, { ten: 'B', ty_le: S('1') }, { ten: 'C', ty_le: S('1') }]);
  assert.deepEqual(p.phan.map(x => x.so), ['33334', '33333', '33333']);
  assert.equal(p.tong.so, '100000');
  const v = vat(S('1080000'), S('8'), 'da_thue');
  assert.equal(v.chua_thue.so, '1000000'); assert.equal(v.tien_thue.so, '80000');
  assert.equal(vat(S('1234567'), S('10'), 'chua_thue').tong.so, '1358024');
});

test('v0.37.0 tinh_toan: lãi vay trả góp đều và dư nợ giảm dần trả hết gốc', () => {
  const g = lai({ goc: S('100000000'), lai_suat_nam_pt: S('12'), so_thang: 12, cach: 'tra_gop_deu' });
  assert.equal(g.tra_moi_thang.so, '8884879');
  assert.equal(g.lich.at(-1).du_no, '0');
  const d = lai({ goc: S('120000000'), lai_suat_nam_pt: S('12'), so_thang: 12, cach: 'du_no_giam_dan' });
  assert.equal(d.tong_lai.so, '7800000');
  assert.equal(lai({ goc: S('100000000'), lai_suat_nam_pt: S('6'), so_thang: 12, cach: 'kep' }).tong_lai.so, '6167781');
});

test('v0.37.0 tinh_toan: khấu hao đường thẳng và số dư giảm dần TT45', () => {
  const t = khauHao({ nguyen_gia: S('100000000'), so_nam: 3, cach: 'duong_thang', theo: 'thang', bat_dau: '2026-11' });
  assert.equal(t.lich.length, 36); assert.equal(t.khop, true);
  assert.equal(t.lich[0].ky, '11/2026'); assert.equal(t.lich.at(-1).ky, '10/2029'); assert.equal(t.lich.at(-1).con_lai, '0');
  const g = khauHao({ nguyen_gia: S('50000000'), so_nam: 5, cach: 'so_du_giam_dan' });
  assert.equal(g.he_so, '2');
  assert.deepEqual(g.lich.map(x => x.khau_hao), ['20000000', '12000000', '7200000', '5400000', '5400000']);
});

test('v0.37.0 tinh_toan: cột CSV theo tiêu đề có dấu, bỏ qua ô chữ', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-tt-'));
  const p = join(dir, 'a.csv'); writeFileSync(p, '\uFEFFNgày;Thành tiền;Ghi chú\n01/12;"1.234.567";a\n02/12;2.000,5;b\n03/12;chưa có;c\n');
  const [c] = thongKeBang(tachCsv('\uFEFFNgày;Thành tiền;Ghi chú\n01/12;"1.234.567";a\n02/12;2.000,5;b\n03/12;chưa có;c\n'), ['thanh tien']);
  assert.equal(c.cot, 'B'); assert.equal(c.dem, 2); assert.equal(c.tong.so, '1236567.5'); assert.equal(c.bo_qua, 1);
  const [x] = thongKeBang([['', ''], [1, 0.1], [2, 0.2]], ['B']);
  assert.equal(x.tong.so, '0.3');
});
