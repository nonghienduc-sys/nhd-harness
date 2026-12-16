import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { docChungTu } from '../dist/ke-toan/chung-tu.js';
import { SoKeToan } from '../dist/ke-toan/so-cai.js';
import { HE_THONG_TK_TT71 } from '../dist/ke-toan/he-thong-tk.js';
import { searchTools } from '../dist/tool-search.js';
import { runCodeScript } from '../dist/code-run.js';

// Dữ liệu mẫu hoàn toàn giả: MST, tên, số tiền đều bịa.
const XML = `<?xml version="1.0" encoding="UTF-8"?><HDon><DLHDon><TTChung><KHMSHDon>1</KHMSHDon><KHHDon>C26TAA</KHHDon><SHDon>123</SHDon><NLap>2026-11-05</NLap><DVTTe>VND</DVTTe></TTChung>
<NDHDon><NBan><Ten>Cong ty Mau Vat Tu</Ten><MST>0100000001</MST></NBan><NMua><Ten>HTX Mau</Ten><MST>0100000002</MST></NMua>
<DSHHDVu><HHDVu><STT>1</STT><THHDVu>Phan bon</THHDVu><DVTinh>bao</DVTinh><SLuong>10</SLuong><DGia>100000</DGia><ThTien>1000000</ThTien><TSuat>10%</TSuat></HHDVu></DSHHDVu>
<TToan><THTTLTSuat><LTSuat><TSuat>10%</TSuat><ThTien>1000000</ThTien><TThue>100000</TThue></LTSuat></THTTLTSuat><TgTCThue>1000000</TgTCThue><TgTThue>100000</TgTThue><TgTTTBSo>1100000</TgTTTBSo></TToan></NDHDon></DLHDon><MCCQT>M1-26-ABCDE-00000000001</MCCQT></HDon>`;

function soMau() {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-ketoan-'));
  const so = new SoKeToan(join(dir, 'so.sqlite'), { taoMoi: true });
  so.taoSo({ ten_don_vi: 'HTX Mau', mst: '0100000002', nam_bat_dau: 2026 });
  so.danhMuc({ them_doi_tuong: [{ ma: 'NCC1', ten: 'Cong ty Mau Vat Tu', loai: 'nha_cung_cap' }], them_vat_tu: [{ ma: 'PB', ten: 'Phan bon', dvt: 'bao', loai: 'vat_tu' }] });
  return { dir, so };
}
const butToanHoaDon = (so = '123') => ({
  ngay: '2026-11-05', dien_giai: 'Mua phân bón', chung_tu: { loai: 'hoa_don_vao', so, ky_hieu: 'C26TAA', mst_ban: '0100000001' },
  dong: [{ tk: '152', no: 1000000, vat_tu: 'PB', so_luong: 10 }, { tk: '1331', no: 100000 }, { tk: '331', co: 1100000, doi_tuong: 'NCC1' }],
});

test('v0.31.0 hệ thống tài khoản TT71 có 111, 112, 131, 331, 511, 911', () => {
  const so = new Set(HE_THONG_TK_TT71.map(t => t.so));
  for (const tk of ['111', '112', '131', '152', '331', '511', '911']) assert.ok(so.has(tk), tk);
});

test('v0.31.0 ke_toan_doc_chung_tu đọc hóa đơn XML về bảng chuẩn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-ct-'));
  const p = join(dir, 'hd.xml'); writeFileSync(p, XML);
  const r = await docChungTu(p, {});
  assert.equal(r.loai, 'hoa_don');
  assert.equal(r.hoa_don.so, '123');
  assert.equal(r.hoa_don.ben_ban.mst, '0100000001');
  assert.equal(r.hoa_don.tong_tien, 1100000);
  assert.equal(r.bang.length, 1);
  assert.match(r.sha256, /^[0-9a-f]{64}$/);
  assert.notEqual(r.trang_thai, 'loi');
});

test('v0.31.0 sao kê CSV đọc được, tiền dạng 1.000.000', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-ct-'));
  const p = join(dir, 'saoke.csv');
  writeFileSync(p, 'Ngày giao dịch,Diễn giải,Ghi nợ,Ghi có,Số dư\n06/11/2026,Chuyen tien NCC1,"1.100.000",,"3.900.000"\n');
  const r = await docChungTu(p, {}, 'sao_ke');
  assert.equal(r.loai, 'sao_ke');
  assert.equal(r.bang[0].chi, 1100000);
  assert.equal(r.bang[0].ngay, '2026-11-06');
});

test('v0.31.0 ảnh không có OCR → can_nhap_tay', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-ct-'));
  const p = join(dir, 'phieu.jpg'); writeFileSync(p, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
  const r = await docChungTu(p, {});
  assert.equal(r.trang_thai, 'can_nhap_tay');
});

test('v0.31.0 sổ: ghi đúng, từ chối lệch Nợ/Có, TK ngoài hệ thống, thiếu chứng từ, hóa đơn trùng', () => {
  const { so } = soMau();
  try {
    const bt = so.ghi(butToanHoaDon());
    assert.equal(bt.tong, 1100000);
    assert.throws(() => so.ghi(butToanHoaDon()), /TRUNG_HOA_DON/);
    assert.throws(() => so.ghi({ ...butToanHoaDon('124'), dong: [{ tk: '152', no: 1000000, vat_tu: 'PB', so_luong: 1 }, { tk: '331', co: 900000, doi_tuong: 'NCC1' }] }), /KHONG_CAN|lệch|BUT_TOAN_SAI/);
    assert.throws(() => so.ghi({ ...butToanHoaDon('125'), dong: [{ tk: '999', no: 5 }, { tk: '111', co: 5 }] }), /BUT_TOAN_SAI/);
    assert.throws(() => so.ghi({ ...butToanHoaDon('126'), chung_tu: undefined }), /THIEU_CHUNG_TU/);
    assert.throws(() => so.ghi({ ...butToanHoaDon('127'), dong: [{ tk: '331', no: 5 }, { tk: '111', co: 5 }] }), /doi_tuong|đối tượng/i);
  } finally { so.close(); }
});

test('v0.31.0 sổ chỉ ghi thêm: không sửa/xóa được, sửa sai bằng bút toán đảo', () => {
  const { so } = soMau();
  try {
    const bt = so.ghi(butToanHoaDon());
    const db = so._db ?? so.db;
    assert.throws(() => db.prepare('UPDATE but_toan SET dien_giai = ? WHERE id = ?').run('x', bt.id), /CHI_GHI_THEM/);
    assert.throws(() => db.prepare('DELETE FROM dong').run(), /CHI_GHI_THEM/);
    assert.throws(() => so.dieuChinh({ tham_chieu: bt.id, dao: true, ly_do: 'x' }), /ly_do/);
    const dao = so.dieuChinh({ tham_chieu: bt.id, dao: true, ly_do: 'Nhập nhầm số lượng hóa đơn' });
    assert.equal(dao.loai, 'dao');
    assert.throws(() => so.dieuChinh({ tham_chieu: bt.id, dao: true, ly_do: 'Đảo lần thứ hai' }));
    // Sau khi đảo, ghi lại cùng hóa đơn được phép.
    so.ghi(butToanHoaDon());
    const cn = so.congNo({ tk: '331' }).cong_no;
    assert.ok(cn.length >= 1);
  } finally { so.close(); }
});

test('v0.31.0 cổng kiểm tra: thiếu bằng chứng thì không đạt, không khóa kỳ; đủ thì đạt và khóa chặn ghi', () => {
  const { so } = soMau();
  try {
    so.ghi(butToanHoaDon());
    so.ghi({ ngay: '2026-11-06', dien_giai: 'Trả tiền NCC1', chung_tu: { loai: 'giay_bao_no', so: 'GBN01' }, dong: [{ tk: '331', no: 1100000, doi_tuong: 'NCC1' }, { tk: '1121', co: 1100000 }] });
    const thieu = so.kiemTra({ tu: '2026-11-01', den: '2026-11-30' });
    assert.equal(thieu.dat, false);
    assert.ok(thieu.khac_biet.length > 0);
    const khoaThieu = so.khoaKy({ ky: '2026-11' });
    assert.equal(khoaThieu.khoa, false);
    const sai = so.kiemTra({ tu: '2026-11-01', den: '2026-11-30', sao_ke_so_du: -1000000 });
    assert.equal(sai.dat, false, 'số dư sao kê lệch phải báo khác biệt');
    const du = so.kiemTra({ tu: '2026-11-01', den: '2026-11-30', sao_ke_so_du: -1100000 });
    assert.equal(du.dat, true, JSON.stringify(du.khac_biet));
    const khoa = so.khoaKy({ ky: '2026-11', sao_ke_so_du: -1100000 });
    assert.equal(khoa.khoa, true, JSON.stringify(khoa));
    assert.throws(() => so.ghi({ ...butToanHoaDon('200') }), /KY_DA_KHOA/);
    assert.throws(() => so.moLaiKy({ ky: '2026-11', ly_do: 'ngắn' }), /ly_do/);
    assert.equal(so.moLaiKy({ ky: '2026-11', ly_do: 'Bổ sung hóa đơn nhận muộn từ nhà cung cấp' }).mo, true);
  } finally { so.close(); }
});

test('v0.31.0 xuất Excel ghi nhãn NHÁP khi chưa đạt kiểm tra', async () => {
  const { dir, so } = soMau();
  try {
    so.ghi(butToanHoaDon());
    const r = await so.xuatExcel({ tep: join(dir, 'bc.xlsx'), tu: '2026-11-01', den: '2026-11-30' });
    assert.equal(r.dat_kiem_tra, false);
    assert.match(r.nhan, /NHÁP/);
    assert.ok(existsSync(join(dir, 'bc.xlsx')));
    assert.ok(r.sheet.includes('Kiem tra'));
  } finally { so.close(); }
});

test('v0.31.0 sổ chưa tạo thì báo rõ, không tự tạo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhd-ketoan-'));
  assert.throws(() => new SoKeToan(join(dir, 'khong_co.sqlite')), /CHUA_CO_SO/);
  assert.equal(existsSync(join(dir, 'khong_co.sqlite')), false);
});

const CATALOG = [
  { name: 'ke_toan_doc_chung_tu', description: 'Read an accounting source document: e-invoice XML, bank statement', inputSchema: { properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'ke_toan_so', description: 'HTX accounting ledger, append-only', inputSchema: { properties: { op: { enum: ['ghi', 'kiem_tra'] } }, required: ['op'] } },
  { name: 'fs_recent', description: 'Find files the user saved recently, without scanning a drive', inputSchema: { properties: { query: { type: 'string' } } } },
  { name: 'fs_read', description: 'Read a text file', inputSchema: { properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'pdf_read', description: 'Read PDF text', inputSchema: { properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'web_search', description: 'Search the web', inputSchema: { properties: { query: { type: 'string' } }, required: ['query'] } },
];

test('v0.31.0 tool_search tìm đúng công cụ bằng tiếng Việt có dấu, không dấu và tiếng Anh', () => {
  const top = q => searchTools(q, CATALOG, [], 5)[0]?.ten;
  assert.equal(top('đọc hóa đơn'), 'ke_toan_doc_chung_tu');
  assert.equal(top('doc hoa don'), 'ke_toan_doc_chung_tu');
  assert.equal(top('ghi sổ'), 'ke_toan_so');
  assert.equal(top('tìm tệp vừa lưu'), 'fs_recent');
  assert.equal(top('read invoice'), 'ke_toan_doc_chung_tu');
  const hit = searchTools('ghi sổ', CATALOG, [], 5)[0];
  assert.match(hit.goi, /tools\.ke_toan_so\(/);
  assert.ok(hit.mo_ta.length > 0 && !hit.mo_ta.includes('\n'));
  assert.ok(searchTools('đọc hóa đơn', CATALOG, [], 5).length <= 5);
});

test('v0.31.0 tool_search gợi ý cả script đã lưu', () => {
  const r = searchTools('đối chiếu sao kê', CATALOG, [{ name: 'doi_chieu_sao_ke', notes: 'Đối chiếu sao kê ngân hàng với sổ 112' }], 5);
  assert.ok(r.some(h => h.loai === 'script' && h.ten === 'doi_chieu_sao_ke' && /scripts\.doi_chieu_sao_ke/.test(h.goi)));
});

test('v0.31.0 code_run: Object.keys(tools) liệt kê danh mục công cụ', async () => {
  const deps = {
    checkTool: async () => null,
    callTool: async () => ({ structuredContent: {}, content: [] }),
    toolNames: async () => ['fs_read', 'ke_toan_so', 'tool_search'],
  };
  const r = await runCodeScript({ code: 'return { keys: Object.keys(tools), co: "ke_toan_so" in tools, ham: typeof tools.fs_read };' }, deps);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value.keys, ['fs_read', 'ke_toan_so', 'tool_search']);
  assert.equal(r.value.co, true);
  assert.equal(r.value.ham, 'function');
});
