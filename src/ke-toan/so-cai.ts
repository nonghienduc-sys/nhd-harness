// 0.31.0: Sổ kế toán HTX trên SQLite theo Thông tư 71/2024/TT-BTC.
// Nguyên tắc: chỉ ghi thêm (append-only). Bút toán đã ghi không sửa, không xóa: sai thì ghi bút toán đảo
// hoặc điều chỉnh có tham chiếu. Kỳ đã khóa không nhận bút toán mới. Mỗi bút toán phải có chứng từ gốc.
// Luật được giữ ở hai tầng: kiểm trong code và trigger trong CSDL (kể cả khi ai đó mở tệp bằng công cụ khác).
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import ExcelJS from "exceljs";
import { HE_THONG_TK_TT71, NGUON_HE_THONG_TK } from "./he-thong-tk.js";
import type { KetQuaChungTu } from "./chung-tu.js";

export const SCHEMA_VERSION = 1;
const TK_CAN_DOI_TUONG = ["131", "331", "141", "132", "332", "136", "336", "138", "338", "334"];
const TK_CAN_VAT_TU = ["152", "156", "157", "151"];
const TK_CONG_NO_KIEM = ["131", "331", "141", "132", "332"];

export type DongVao = { tk: string; no?: number; co?: number; doi_tuong?: string; vat_tu?: string; so_luong?: number; dien_giai?: string };
export type ChungTuVao = { loai: string; so?: string; ky_hieu?: string; ngay?: string; mst_ban?: string; tep?: string; sha256?: string; mo_ta?: string; [k: string]: unknown };
export type GhiVao = { ngay: string; so_ct?: string; dien_giai: string; chung_tu: ChungTuVao; dong: DongVao[]; tao_boi?: string };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (khoa TEXT PRIMARY KEY, gia_tri TEXT);
CREATE TABLE IF NOT EXISTS tai_khoan (so TEXT PRIMARY KEY, ten TEXT NOT NULL, cap INTEGER NOT NULL, cha TEXT, tinh_chat TEXT NOT NULL, ngoai_bang INTEGER NOT NULL DEFAULT 0, chuan INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS doi_tuong (ma TEXT PRIMARY KEY, ten TEXT NOT NULL, loai TEXT NOT NULL, mst TEXT, ghi_chu TEXT);
CREATE TABLE IF NOT EXISTS vat_tu (ma TEXT PRIMARY KEY, ten TEXT NOT NULL, dvt TEXT NOT NULL, loai TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS but_toan (
  id INTEGER PRIMARY KEY AUTOINCREMENT, so_ct TEXT, ngay TEXT NOT NULL, ky TEXT NOT NULL, dien_giai TEXT NOT NULL,
  loai TEXT NOT NULL CHECK (loai IN ('thuong','dieu_chinh','dao','ket_chuyen')), tham_chieu_id INTEGER REFERENCES but_toan(id), ly_do TEXT,
  chung_tu_json TEXT NOT NULL, hd_mst_ban TEXT, hd_ky_hieu TEXT, hd_so TEXT, tao_luc TEXT NOT NULL, tao_boi TEXT);
CREATE INDEX IF NOT EXISTS but_toan_ngay ON but_toan(ngay);
CREATE INDEX IF NOT EXISTS but_toan_hd ON but_toan(hd_mst_ban, hd_ky_hieu, hd_so);
CREATE TABLE IF NOT EXISTS dong (
  id INTEGER PRIMARY KEY AUTOINCREMENT, but_toan_id INTEGER NOT NULL REFERENCES but_toan(id), tk TEXT NOT NULL REFERENCES tai_khoan(so),
  ben TEXT NOT NULL CHECK (ben IN ('N','C')), so_tien INTEGER NOT NULL CHECK (so_tien > 0),
  doi_tuong TEXT REFERENCES doi_tuong(ma), vat_tu TEXT REFERENCES vat_tu(ma), so_luong REAL, dien_giai TEXT);
CREATE INDEX IF NOT EXISTS dong_tk ON dong(tk);
CREATE INDEX IF NOT EXISTS dong_bt ON dong(but_toan_id);
CREATE TABLE IF NOT EXISTS nhat_ky_ky (id INTEGER PRIMARY KEY AUTOINCREMENT, ky TEXT NOT NULL, hanh_dong TEXT NOT NULL CHECK (hanh_dong IN ('khoa','mo')), ly_do TEXT, luc TEXT NOT NULL, boi TEXT);
CREATE TABLE IF NOT EXISTS kiem_tra_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tu TEXT NOT NULL, den TEXT NOT NULL, dat INTEGER NOT NULL, but_toan_cuoi INTEGER NOT NULL, ket_qua_json TEXT NOT NULL, luc TEXT NOT NULL);

CREATE TRIGGER IF NOT EXISTS bt_khong_sua BEFORE UPDATE ON but_toan BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: bút toán đã ghi không sửa được; dùng op dieu_chinh'); END;
CREATE TRIGGER IF NOT EXISTS bt_khong_xoa BEFORE DELETE ON but_toan BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: bút toán đã ghi không xóa được; dùng op dieu_chinh với dao=true'); END;
CREATE TRIGGER IF NOT EXISTS dong_khong_sua BEFORE UPDATE ON dong BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: dòng bút toán không sửa được'); END;
CREATE TRIGGER IF NOT EXISTS dong_khong_xoa BEFORE DELETE ON dong BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: dòng bút toán không xóa được'); END;
CREATE TRIGGER IF NOT EXISTS dong_chi_vao_bt_moi BEFORE INSERT ON dong WHEN NEW.but_toan_id <> (SELECT MAX(id) FROM but_toan)
  BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: chỉ thêm dòng vào bút toán vừa tạo'); END;
CREATE TRIGGER IF NOT EXISTS bt_ky_khoa BEFORE INSERT ON but_toan
  WHEN (SELECT hanh_dong FROM nhat_ky_ky WHERE ky = NEW.ky ORDER BY id DESC LIMIT 1) = 'khoa'
  BEGIN SELECT RAISE(ABORT, 'KY_DA_KHOA: kỳ này đã khóa sổ'); END;
CREATE TRIGGER IF NOT EXISTS bt_trung_hoa_don BEFORE INSERT ON but_toan
  WHEN NEW.hd_so IS NOT NULL AND EXISTS (SELECT 1 FROM but_toan b WHERE b.hd_mst_ban IS NEW.hd_mst_ban AND b.hd_ky_hieu IS NEW.hd_ky_hieu AND b.hd_so = NEW.hd_so
    AND NOT EXISTS (SELECT 1 FROM but_toan d WHERE d.loai = 'dao' AND d.tham_chieu_id = b.id))
  BEGIN SELECT RAISE(ABORT, 'TRUNG_HOA_DON: hóa đơn này đã ghi sổ'); END;
CREATE TRIGGER IF NOT EXISTS nkk_khong_sua BEFORE UPDATE ON nhat_ky_ky BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: nhật ký khóa kỳ không sửa được'); END;
CREATE TRIGGER IF NOT EXISTS nkk_khong_xoa BEFORE DELETE ON nhat_ky_ky BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: nhật ký khóa kỳ không xóa được'); END;
CREATE TRIGGER IF NOT EXISTS kt_khong_sua BEFORE UPDATE ON kiem_tra_log BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: nhật ký kiểm tra không sửa được'); END;
CREATE TRIGGER IF NOT EXISTS kt_khong_xoa BEFORE DELETE ON kiem_tra_log BEGIN SELECT RAISE(ABORT, 'CHI_GHI_THEM: nhật ký kiểm tra không xóa được'); END;
CREATE TRIGGER IF NOT EXISTS tk_khong_sua BEFORE UPDATE ON tai_khoan BEGIN SELECT RAISE(ABORT, 'Hệ thống tài khoản không sửa được'); END;
CREATE TRIGGER IF NOT EXISTS tk_khong_xoa BEFORE DELETE ON tai_khoan BEGIN SELECT RAISE(ABORT, 'Hệ thống tài khoản không xóa được'); END;
CREATE TRIGGER IF NOT EXISTS dt_khong_xoa BEFORE DELETE ON doi_tuong BEGIN SELECT RAISE(ABORT, 'Đối tượng không xóa được'); END;
CREATE TRIGGER IF NOT EXISTS vt_khong_xoa BEFORE DELETE ON vat_tu BEGIN SELECT RAISE(ABORT, 'Vật tư không xóa được'); END;
`;

const nowIso = () => new Date().toISOString();
const NGAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function kiemNgay(ngay: unknown, ten = "ngay"): string {
  const s = String(ngay ?? "");
  if (!NGAY_RE.test(s)) throw new Error(`${ten} phải dạng YYYY-MM-DD, nhận được "${s}"`);
  const d = new Date(s + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(`${ten} không có thật: ${s}`);
  return s;
}
const tien = (n: number) => n.toLocaleString("vi-VN");
const tachDu = (x: number) => ({ du_no: x > 0 ? x : 0, du_co: x < 0 ? -x : 0 });
function cuoiThang(ky: string) { const [y, m] = ky.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); }
function ngayCong(ngay: string, d: number) { return new Date(Date.parse(ngay + "T00:00:00Z") + d * 86400000).toISOString().slice(0, 10); }

export type KiemTraVao = { tu: string; den: string; kiem_ke_quy?: number; sao_ke_so_du?: number; sao_ke?: KetQuaChungTu | null; tk_ngan_hang?: string };
export type MucKiem = { ten: string; dat: boolean; chi_tiet: string; khac_biet?: unknown[] };

export class SoKeToan {
  readonly db: DatabaseSync;
  constructor(readonly path: string, opts: { taoMoi?: boolean } = {}) {
    if (!opts.taoMoi && !existsSync(path)) throw new Error(`CHUA_CO_SO: chưa có sổ ở ${path}. Gọi ke_toan_so op tao_so trước.`);
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
    const v = this.meta("schema");
    if (v && Number(v) > SCHEMA_VERSION) throw new Error(`Sổ dùng lược đồ ${v}, Harness này chỉ hiểu đến ${SCHEMA_VERSION}.`);
  }
  close() { try { this.db.close(); } catch { /* đã đóng */ } }

  private meta(khoa: string): string | null { return (this.db.prepare("SELECT gia_tri FROM meta WHERE khoa = ?").get(khoa) as any)?.gia_tri ?? null; }
  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const out = fn(); this.db.exec("COMMIT"); return out; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  // ---------- Khởi tạo và danh mục ----------

  taoSo(info: { ten_don_vi?: string; mst?: string; nam_bat_dau?: number }) {
    return this.tx(() => {
      const da = this.meta("schema");
      const ins = this.db.prepare("INSERT OR IGNORE INTO tai_khoan (so, ten, cap, cha, tinh_chat, ngoai_bang, chuan) VALUES (?, ?, ?, ?, ?, ?, 1)");
      for (const t of HE_THONG_TK_TT71) ins.run(t.so, t.ten, t.cap, t.cha ?? null, t.tinh_chat, t.ngoai_bang ? 1 : 0);
      const set = this.db.prepare("INSERT OR REPLACE INTO meta (khoa, gia_tri) VALUES (?, ?)");
      if (!da) {
        set.run("schema", String(SCHEMA_VERSION));
        set.run("che_do", NGUON_HE_THONG_TK.van_ban);
        set.run("tao_luc", nowIso());
      }
      if (info.ten_don_vi) set.run("ten_don_vi", info.ten_don_vi);
      if (info.mst) set.run("mst", info.mst);
      if (info.nam_bat_dau) set.run("nam_bat_dau", String(info.nam_bat_dau));
      return { duong_dan: this.path, da_co_truoc: Boolean(da), so_tai_khoan: (this.db.prepare("SELECT COUNT(*) n FROM tai_khoan").get() as any).n, che_do: NGUON_HE_THONG_TK.van_ban };
    });
  }

  thongTin() {
    const meta = Object.fromEntries((this.db.prepare("SELECT khoa, gia_tri FROM meta").all() as any[]).map(r => [r.khoa, r.gia_tri]));
    const bt = this.db.prepare("SELECT COUNT(*) n, MIN(ngay) tu, MAX(ngay) den FROM but_toan").get() as any;
    return { duong_dan: this.path, meta, but_toan: bt.n, tu_ngay: bt.tu, den_ngay: bt.den, ky_khoa: this.kyDangKhoa() };
  }

  heThongTk(loc?: string) {
    const all = this.db.prepare("SELECT so, ten, cap, cha, tinh_chat, ngoai_bang, chuan FROM tai_khoan ORDER BY so").all() as any[];
    const q = (loc ?? "").trim().toLowerCase();
    return { nguon: NGUON_HE_THONG_TK, tai_khoan: q ? all.filter(t => t.so.startsWith(q) || t.ten.toLowerCase().includes(q)) : all };
  }

  danhMuc(input: { them_tai_khoan?: Array<{ so: string; ten: string; cha: string }>; them_doi_tuong?: Array<{ ma: string; ten: string; loai: string; mst?: string; ghi_chu?: string }>; them_vat_tu?: Array<{ ma: string; ten: string; dvt: string; loai: string }>; xem?: "doi_tuong" | "vat_tu" }) {
    const out: Record<string, unknown> = {};
    if (input.them_tai_khoan?.length || input.them_doi_tuong?.length || input.them_vat_tu?.length) this.tx(() => {
      for (const t of input.them_tai_khoan ?? []) {
        const cha = this.db.prepare("SELECT * FROM tai_khoan WHERE so = ?").get(t.cha) as any;
        if (!cha) throw new Error(`TK cha ${t.cha} không có trong hệ thống tài khoản`);
        if (!/^\d{3,8}$/.test(t.so) || !t.so.startsWith(t.cha) || t.so.length <= t.cha.length) throw new Error(`TK chi tiết ${t.so} phải bắt đầu bằng TK cha ${t.cha} và dài hơn`);
        const daGhi = (this.db.prepare("SELECT COUNT(*) n FROM dong WHERE tk = ?").get(t.cha) as any).n;
        if (daGhi) throw new Error(`TK ${t.cha} đã có ${daGhi} dòng phát sinh: không mở thêm TK con được nữa`);
        this.db.prepare("INSERT INTO tai_khoan (so, ten, cap, cha, tinh_chat, ngoai_bang, chuan) VALUES (?, ?, ?, ?, ?, ?, 0)").run(t.so, t.ten, cha.cap + 1, t.cha, cha.tinh_chat, cha.ngoai_bang);
      }
      const LOAI_DT = ["thanh_vien", "khach_hang", "nha_cung_cap", "nhan_vien", "ngan_hang", "co_quan_nha_nuoc", "khac"];
      for (const d of input.them_doi_tuong ?? []) {
        if (!LOAI_DT.includes(d.loai)) throw new Error(`loai đối tượng phải là một trong ${LOAI_DT.join(", ")}`);
        this.db.prepare("INSERT INTO doi_tuong (ma, ten, loai, mst, ghi_chu) VALUES (?, ?, ?, ?, ?) ON CONFLICT(ma) DO UPDATE SET ten = excluded.ten, loai = excluded.loai, mst = excluded.mst, ghi_chu = excluded.ghi_chu")
          .run(d.ma, d.ten, d.loai, d.mst ?? null, d.ghi_chu ?? null);
      }
      const LOAI_VT = ["vat_tu", "cong_cu", "nong_san", "thanh_pham", "hang_hoa"];
      for (const v of input.them_vat_tu ?? []) {
        if (!LOAI_VT.includes(v.loai)) throw new Error(`loai vật tư phải là một trong ${LOAI_VT.join(", ")}`);
        this.db.prepare("INSERT INTO vat_tu (ma, ten, dvt, loai) VALUES (?, ?, ?, ?) ON CONFLICT(ma) DO UPDATE SET ten = excluded.ten, dvt = excluded.dvt, loai = excluded.loai").run(v.ma, v.ten, v.dvt, v.loai);
      }
      out.da_them = { tai_khoan: input.them_tai_khoan?.length ?? 0, doi_tuong: input.them_doi_tuong?.length ?? 0, vat_tu: input.them_vat_tu?.length ?? 0 };
    });
    if (input.xem === "doi_tuong") out.doi_tuong = this.db.prepare("SELECT * FROM doi_tuong ORDER BY ma").all();
    if (input.xem === "vat_tu") out.vat_tu = this.db.prepare("SELECT * FROM vat_tu ORDER BY ma").all();
    return out;
  }

  // ---------- Ghi sổ ----------

  private laTkLa(so: string) { return !(this.db.prepare("SELECT 1 FROM tai_khoan WHERE cha = ? LIMIT 1").get(so)); }

  /** Kiểm một bút toán; trả các dòng đã chuẩn hóa. Ném lỗi kèm danh sách mọi chỗ sai. */
  private kiemDong(dong: DongVao[]): Array<{ tk: string; ben: "N" | "C"; so_tien: number; doi_tuong: string | null; vat_tu: string | null; so_luong: number | null; dien_giai: string | null; ngoai_bang: boolean }> {
    if (!Array.isArray(dong) || dong.length < 2) throw new Error("Bút toán cần ít nhất 2 dòng (một Nợ, một Có).");
    const loi: string[] = [];
    const out = dong.map((d, i) => {
      const at = `dòng ${i + 1} (TK ${d?.tk ?? "?"})`;
      const tk = String(d?.tk ?? "").trim();
      const tkRow = this.db.prepare("SELECT * FROM tai_khoan WHERE so = ?").get(tk) as any;
      if (!tkRow) loi.push(`${at}: TK không có trong hệ thống tài khoản TT 71 của sổ`);
      else if (!this.laTkLa(tk)) loi.push(`${at}: TK ${tk} có TK con, phải ghi vào TK chi tiết (vd ${(this.db.prepare("SELECT so FROM tai_khoan WHERE cha = ? ORDER BY so").all(tk) as any[]).map(r => r.so).join(", ")})`);
      const coNo = d?.no != null, coCo = d?.co != null;
      if (coNo === coCo) loi.push(`${at}: ghi đúng một trong hai: no hoặc co`);
      const soTien = Number(coNo ? d.no : d.co);
      if (!Number.isInteger(soTien) || soTien <= 0) loi.push(`${at}: số tiền phải là số nguyên đồng dương, nhận ${coNo ? d.no : d.co}`);
      const cap1 = tk.slice(0, 3);
      const ngoaiBang = Boolean(tkRow?.ngoai_bang);
      if (TK_CAN_DOI_TUONG.includes(cap1)) {
        if (!d.doi_tuong) loi.push(`${at}: TK công nợ cần doi_tuong (mã thành viên, khách hàng, nhà cung cấp)`);
        else if (!this.db.prepare("SELECT 1 FROM doi_tuong WHERE ma = ?").get(d.doi_tuong)) loi.push(`${at}: đối tượng ${d.doi_tuong} chưa có: thêm bằng op danh_muc them_doi_tuong`);
      } else if (d.doi_tuong && !this.db.prepare("SELECT 1 FROM doi_tuong WHERE ma = ?").get(d.doi_tuong)) loi.push(`${at}: đối tượng ${d.doi_tuong} chưa có`);
      if (TK_CAN_VAT_TU.includes(cap1)) {
        if (!d.vat_tu) loi.push(`${at}: TK hàng tồn kho cần vat_tu và so_luong`);
        else if (!this.db.prepare("SELECT 1 FROM vat_tu WHERE ma = ?").get(d.vat_tu)) loi.push(`${at}: vật tư ${d.vat_tu} chưa có: thêm bằng op danh_muc them_vat_tu`);
        if (!(Number(d.so_luong) > 0)) loi.push(`${at}: so_luong phải > 0`);
      }
      return { tk, ben: (coNo ? "N" : "C") as "N" | "C", so_tien: soTien, doi_tuong: d.doi_tuong ?? null, vat_tu: d.vat_tu ?? null, so_luong: d.so_luong != null ? Number(d.so_luong) : null, dien_giai: d.dien_giai ?? null, ngoai_bang: ngoaiBang };
    });
    const trong = out.filter(d => !d.ngoai_bang);
    const no = trong.filter(d => d.ben === "N").reduce((n, d) => n + (d.so_tien || 0), 0);
    const co = trong.filter(d => d.ben === "C").reduce((n, d) => n + (d.so_tien || 0), 0);
    if (trong.length && no !== co) loi.push(`KHONG_CAN: tổng Nợ ${tien(no)} khác tổng Có ${tien(co)} (lệch ${tien(no - co)})`);
    if (trong.length && (!trong.some(d => d.ben === "N") || !trong.some(d => d.ben === "C"))) loi.push("Bút toán phải có cả bên Nợ và bên Có");
    if (loi.length) throw new Error("BUT_TOAN_SAI:\n- " + loi.join("\n- "));
    return out;
  }

  private kyDangKhoa(): string[] {
    return (this.db.prepare("SELECT ky FROM nhat_ky_ky n WHERE id = (SELECT MAX(id) FROM nhat_ky_ky WHERE ky = n.ky) AND hanh_dong = 'khoa' ORDER BY ky").all() as any[]).map(r => r.ky);
  }
  private kiemKyMo(ngay: string) {
    const ky = ngay.slice(0, 7);
    if (this.kyDangKhoa().includes(ky)) throw new Error(`KY_DA_KHOA: kỳ ${ky} đã khóa sổ. Ghi vào kỳ đang mở, hoặc mở lại kỳ bằng op mo_lai_ky kèm lý do.`);
    return ky;
  }

  private chen(bt: { so_ct?: string | null; ngay: string; dien_giai: string; loai: string; tham_chieu_id?: number | null; ly_do?: string | null; chung_tu: unknown; hd?: { mst_ban: string | null; ky_hieu: string | null; so: string } | null; tao_boi?: string | null }, dong: ReturnType<SoKeToan["kiemDong"]>) {
    const ky = this.kiemKyMo(bt.ngay);
    const r = this.db.prepare("INSERT INTO but_toan (so_ct, ngay, ky, dien_giai, loai, tham_chieu_id, ly_do, chung_tu_json, hd_mst_ban, hd_ky_hieu, hd_so, tao_luc, tao_boi) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(bt.so_ct ?? null, bt.ngay, ky, bt.dien_giai, bt.loai, bt.tham_chieu_id ?? null, bt.ly_do ?? null, JSON.stringify(bt.chung_tu), bt.hd?.mst_ban ?? null, bt.hd?.ky_hieu ?? null, bt.hd?.so ?? null, nowIso(), bt.tao_boi ?? null);
    const id = Number(r.lastInsertRowid);
    const ins = this.db.prepare("INSERT INTO dong (but_toan_id, tk, ben, so_tien, doi_tuong, vat_tu, so_luong, dien_giai) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const d of dong) ins.run(id, d.tk, d.ben, d.so_tien, d.doi_tuong, d.vat_tu, d.so_luong, d.dien_giai);
    return id;
  }

  private khoaHoaDon(ct: ChungTuVao): { mst_ban: string | null; ky_hieu: string | null; so: string } | null {
    if (!/hoa_don/i.test(String(ct.loai ?? "")) || !ct.so) return null;
    return { mst_ban: ct.mst_ban ? String(ct.mst_ban).trim() : null, ky_hieu: ct.ky_hieu ? String(ct.ky_hieu).trim().toUpperCase() : null, so: String(Number(ct.so) || ct.so).trim() };
  }

  ghi(input: GhiVao) {
    const ngay = kiemNgay(input.ngay);
    if (!input.dien_giai?.trim()) throw new Error("Thiếu dien_giai.");
    const ct = input.chung_tu;
    if (!ct || typeof ct !== "object" || !ct.loai || !(ct.so || ct.tep || ct.mo_ta)) throw new Error("THIEU_CHUNG_TU: mỗi bút toán cần chung_tu {loai, và so hoặc tep hoặc mo_ta}. Không có chứng từ thì không ghi sổ.");
    const dong = this.kiemDong(input.dong);
    const hd = this.khoaHoaDon(ct);
    return this.tx(() => {
      if (hd) {
        const cu = this.db.prepare(`SELECT b.id, b.ngay FROM but_toan b WHERE b.hd_mst_ban IS ? AND b.hd_ky_hieu IS ? AND b.hd_so = ?
          AND NOT EXISTS (SELECT 1 FROM but_toan d WHERE d.loai = 'dao' AND d.tham_chieu_id = b.id)`).get(hd.mst_ban, hd.ky_hieu, hd.so) as any;
        if (cu) throw new Error(`TRUNG_HOA_DON: hóa đơn ${hd.ky_hieu ?? ""} số ${hd.so} của MST ${hd.mst_ban ?? "?"} đã ghi ở bút toán #${cu.id} ngày ${cu.ngay}. Ghi sai thì đảo bút toán đó trước.`);
      }
      const id = this.chen({ so_ct: input.so_ct ?? ct.so ?? null, ngay, dien_giai: input.dien_giai.trim(), loai: "thuong", chung_tu: ct, hd, tao_boi: input.tao_boi }, dong);
      return { id, ngay, ky: ngay.slice(0, 7), so_dong: dong.length, tong: dong.filter(d => d.ben === "N" && !d.ngoai_bang).reduce((n, d) => n + d.so_tien, 0) };
    });
  }

  dieuChinh(input: { tham_chieu: number; ly_do: string; dao?: boolean; ngay?: string; dien_giai?: string; dong?: DongVao[]; chung_tu?: ChungTuVao; tao_boi?: string }) {
    if (!input.ly_do || input.ly_do.trim().length < 5) throw new Error("Điều chỉnh cần ly_do rõ ràng (ít nhất 5 ký tự).");
    const goc = this.db.prepare("SELECT * FROM but_toan WHERE id = ?").get(input.tham_chieu) as any;
    if (!goc) throw new Error(`Không có bút toán #${input.tham_chieu}`);
    const ngay = kiemNgay(input.ngay ?? goc.ngay);
    if (input.dao) {
      if (goc.loai === "dao") throw new Error(`Bút toán #${goc.id} là bút toán đảo: không đảo lại; ghi bút toán mới đúng.`);
      const daDao = this.db.prepare("SELECT id FROM but_toan WHERE loai = 'dao' AND tham_chieu_id = ?").get(goc.id) as any;
      if (daDao) throw new Error(`Bút toán #${goc.id} đã được đảo bởi #${daDao.id}.`);
      const dongGoc = this.db.prepare("SELECT * FROM dong WHERE but_toan_id = ? ORDER BY id").all(goc.id) as any[];
      const dong = this.kiemDong(dongGoc.map(d => ({ tk: d.tk, [d.ben === "N" ? "co" : "no"]: d.so_tien, doi_tuong: d.doi_tuong ?? undefined, vat_tu: d.vat_tu ?? undefined, so_luong: d.so_luong ?? undefined, dien_giai: d.dien_giai ?? undefined })));
      return this.tx(() => {
        const id = this.chen({ so_ct: goc.so_ct, ngay, dien_giai: input.dien_giai ?? `Đảo bút toán #${goc.id}: ${goc.dien_giai}`, loai: "dao", tham_chieu_id: goc.id, ly_do: input.ly_do.trim(), chung_tu: input.chung_tu ?? JSON.parse(goc.chung_tu_json), tao_boi: input.tao_boi }, dong);
        return { id, loai: "dao", tham_chieu: goc.id, ngay };
      });
    }
    if (!input.dong?.length) throw new Error("Điều chỉnh cần dao=true hoặc các dòng bổ sung (dong).");
    const dong = this.kiemDong(input.dong);
    return this.tx(() => {
      const id = this.chen({ so_ct: goc.so_ct, ngay, dien_giai: input.dien_giai ?? `Điều chỉnh bút toán #${goc.id}`, loai: "dieu_chinh", tham_chieu_id: goc.id, ly_do: input.ly_do.trim(), chung_tu: input.chung_tu ?? JSON.parse(goc.chung_tu_json), tao_boi: input.tao_boi }, dong);
      return { id, loai: "dieu_chinh", tham_chieu: goc.id, ngay };
    });
  }

  // ---------- Tra cứu và sổ sách ----------

  traCuu(q: { tu?: string; den?: string; tk?: string; doi_tuong?: string; so_ct?: string; tim?: string; id?: number; gioi_han?: number }) {
    const where: string[] = [], args: any[] = [];
    if (q.id != null) { where.push("b.id = ?"); args.push(q.id); }
    if (q.tu) { where.push("b.ngay >= ?"); args.push(kiemNgay(q.tu, "tu")); }
    if (q.den) { where.push("b.ngay <= ?"); args.push(kiemNgay(q.den, "den")); }
    if (q.so_ct) { where.push("b.so_ct = ?"); args.push(q.so_ct); }
    if (q.tim) { where.push("(b.dien_giai LIKE ? OR b.chung_tu_json LIKE ?)"); args.push(`%${q.tim}%`, `%${q.tim}%`); }
    if (q.tk) { where.push("EXISTS (SELECT 1 FROM dong x WHERE x.but_toan_id = b.id AND x.tk LIKE ?)"); args.push(q.tk + "%"); }
    if (q.doi_tuong) { where.push("EXISTS (SELECT 1 FROM dong x WHERE x.but_toan_id = b.id AND x.doi_tuong = ?)"); args.push(q.doi_tuong); }
    const lim = Math.min(Math.max(q.gioi_han ?? 200, 1), 2000);
    const bts = this.db.prepare(`SELECT * FROM but_toan b ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY b.ngay, b.id LIMIT ?`).all(...args, lim + 1) as any[];
    const lay = bts.slice(0, lim);
    const dongs = this.db.prepare("SELECT * FROM dong WHERE but_toan_id = ? ORDER BY id");
    return {
      so_but_toan: lay.length, con_nua: bts.length > lim,
      but_toan: lay.map(b => ({ id: b.id, ngay: b.ngay, so_ct: b.so_ct, dien_giai: b.dien_giai, loai: b.loai, tham_chieu: b.tham_chieu_id, ly_do: b.ly_do, chung_tu: JSON.parse(b.chung_tu_json),
        dong: (dongs.all(b.id) as any[]).map(d => ({ tk: d.tk, [d.ben === "N" ? "no" : "co"]: d.so_tien, ...(d.doi_tuong ? { doi_tuong: d.doi_tuong } : {}), ...(d.vat_tu ? { vat_tu: d.vat_tu, so_luong: d.so_luong } : {}), ...(d.dien_giai ? { dien_giai: d.dien_giai } : {}) })) })),
    };
  }

  /** Số dư Nợ-dương của các TK theo tiền tố đến hết một ngày (hoặc trước một ngày). */
  private du(tkPrefix: string, opts: { den?: string; truoc?: string; doi_tuong?: string } = {}): number {
    const w: string[] = ["d.tk LIKE ?"], a: any[] = [tkPrefix + "%"];
    if (opts.den) { w.push("b.ngay <= ?"); a.push(opts.den); }
    if (opts.truoc) { w.push("b.ngay < ?"); a.push(opts.truoc); }
    if (opts.doi_tuong !== undefined) { w.push("d.doi_tuong IS ?"); a.push(opts.doi_tuong); }
    const r = this.db.prepare(`SELECT COALESCE(SUM(CASE d.ben WHEN 'N' THEN d.so_tien ELSE -d.so_tien END), 0) x FROM dong d JOIN but_toan b ON b.id = d.but_toan_id WHERE ${w.join(" AND ")}`).get(...a) as any;
    return Number(r.x);
  }

  /** Sổ chi tiết một TK (sổ quỹ 111, sổ tiền gửi 112, sổ cái bất kỳ) có số dư lũy kế. */
  soCai(q: { tk: string; tu: string; den: string; doi_tuong?: string }) {
    const tu = kiemNgay(q.tu, "tu"), den = kiemNgay(q.den, "den");
    const tkRow = this.db.prepare("SELECT * FROM tai_khoan WHERE so = ?").get(q.tk.slice(0, 3)) as any;
    if (!tkRow) throw new Error(`TK ${q.tk} không có trong hệ thống tài khoản`);
    const dauKy = this.du(q.tk, { truoc: tu, doi_tuong: q.doi_tuong });
    const w = ["d.tk LIKE ?", "b.ngay >= ?", "b.ngay <= ?"], a: any[] = [q.tk + "%", tu, den];
    if (q.doi_tuong) { w.push("d.doi_tuong = ?"); a.push(q.doi_tuong); }
    const rows = this.db.prepare(`SELECT b.id, b.ngay, b.so_ct, b.dien_giai, b.loai, d.tk, d.ben, d.so_tien, d.doi_tuong,
      (SELECT GROUP_CONCAT(DISTINCT x.tk) FROM dong x WHERE x.but_toan_id = b.id AND x.ben <> d.ben) tk_doi_ung
      FROM dong d JOIN but_toan b ON b.id = d.but_toan_id WHERE ${w.join(" AND ")} ORDER BY b.ngay, b.id, d.id`).all(...a) as any[];
    let chay = dauKy, psNo = 0, psCo = 0;
    const dong = rows.map(r => {
      if (r.ben === "N") { chay += r.so_tien; psNo += r.so_tien; } else { chay -= r.so_tien; psCo += r.so_tien; }
      return { ngay: r.ngay, but_toan: r.id, so_ct: r.so_ct, dien_giai: r.dien_giai, tk: r.tk, tk_doi_ung: r.tk_doi_ung, no: r.ben === "N" ? r.so_tien : 0, co: r.ben === "C" ? r.so_tien : 0, so_du: chay, ...(r.doi_tuong ? { doi_tuong: r.doi_tuong } : {}) };
    });
    const tenSo = q.tk.startsWith("111") ? "Sổ quỹ tiền mặt" : q.tk.startsWith("112") ? "Sổ tiền gửi ngân hàng" : `Sổ cái TK ${q.tk}`;
    return { so: tenSo, tk: q.tk, ten_tk: tkRow.ten, tu, den, du_dau: dauKy, ps_no: psNo, ps_co: psCo, du_cuoi: chay, dong };
  }

  canDoiPhatSinh(q: { tu: string; den: string; cap?: 1 | 2 | 0 }) {
    const tu = kiemNgay(q.tu, "tu"), den = kiemNgay(q.den, "den");
    const rows = this.db.prepare(`SELECT d.tk,
        SUM(CASE WHEN b.ngay < ? THEN (CASE d.ben WHEN 'N' THEN d.so_tien ELSE -d.so_tien END) ELSE 0 END) dau,
        SUM(CASE WHEN b.ngay >= ? AND b.ngay <= ? AND d.ben = 'N' THEN d.so_tien ELSE 0 END) ps_no,
        SUM(CASE WHEN b.ngay >= ? AND b.ngay <= ? AND d.ben = 'C' THEN d.so_tien ELSE 0 END) ps_co
      FROM dong d JOIN but_toan b ON b.id = d.but_toan_id WHERE b.ngay <= ? GROUP BY d.tk ORDER BY d.tk`).all(tu, tu, den, tu, den, den) as any[];
    const tkInfo = new Map((this.db.prepare("SELECT so, ten, ngoai_bang FROM tai_khoan").all() as any[]).map(t => [t.so, t]));
    const gop = new Map<string, { dau: number; ps_no: number; ps_co: number }>();
    for (const r of rows) {
      const key = q.cap === 1 ? r.tk.slice(0, 3) : r.tk;
      const g = gop.get(key) ?? { dau: 0, ps_no: 0, ps_co: 0 };
      g.dau += Number(r.dau); g.ps_no += Number(r.ps_no); g.ps_co += Number(r.ps_co);
      gop.set(key, g);
    }
    const bang = [...gop.entries()].map(([tk, g]) => {
      const cuoi = g.dau + g.ps_no - g.ps_co;
      const d = tachDu(g.dau), c = tachDu(cuoi);
      return { tk, ten: tkInfo.get(tk)?.ten ?? tkInfo.get(tk.slice(0, 3))?.ten ?? "?", ngoai_bang: Boolean(tkInfo.get(tk.slice(0, 3))?.ngoai_bang), du_dau_no: d.du_no, du_dau_co: d.du_co, ps_no: g.ps_no, ps_co: g.ps_co, du_cuoi_no: c.du_no, du_cuoi_co: c.du_co };
    }).filter(r => r.du_dau_no || r.du_dau_co || r.ps_no || r.ps_co || r.du_cuoi_no || r.du_cuoi_co);
    const trong = bang.filter(r => !r.ngoai_bang);
    const cong = trong.reduce((s, r) => ({ du_dau_no: s.du_dau_no + r.du_dau_no, du_dau_co: s.du_dau_co + r.du_dau_co, ps_no: s.ps_no + r.ps_no, ps_co: s.ps_co + r.ps_co, du_cuoi_no: s.du_cuoi_no + r.du_cuoi_no, du_cuoi_co: s.du_cuoi_co + r.du_cuoi_co }), { du_dau_no: 0, du_dau_co: 0, ps_no: 0, ps_co: 0, du_cuoi_no: 0, du_cuoi_co: 0 });
    const can = cong.du_dau_no === cong.du_dau_co && cong.ps_no === cong.ps_co && cong.du_cuoi_no === cong.du_cuoi_co;
    return { tu, den, bang, cong, can_doi: can };
  }

  soDu(q: { den?: string; tk?: string }) {
    const den = q.den ? kiemNgay(q.den, "den") : "9999-12-31";
    const rows = this.db.prepare(`SELECT d.tk, SUM(CASE d.ben WHEN 'N' THEN d.so_tien ELSE -d.so_tien END) x FROM dong d JOIN but_toan b ON b.id = d.but_toan_id
      WHERE b.ngay <= ? ${q.tk ? "AND d.tk LIKE ?" : ""} GROUP BY d.tk HAVING x <> 0 ORDER BY d.tk`).all(...(q.tk ? [den, q.tk + "%"] : [den])) as any[];
    return { den: q.den ?? null, so_du: rows.map(r => ({ tk: r.tk, ...tachDu(Number(r.x)) })) };
  }

  congNo(q: { tk?: string; doi_tuong?: string; den?: string }) {
    const den = q.den ? kiemNgay(q.den, "den") : "9999-12-31";
    const tks = q.tk ? [q.tk] : TK_CONG_NO_KIEM;
    const out: any[] = [];
    for (const tk of tks) {
      const rows = this.db.prepare(`SELECT d.doi_tuong, o.ten, o.loai, SUM(CASE d.ben WHEN 'N' THEN d.so_tien ELSE -d.so_tien END) x,
          SUM(CASE d.ben WHEN 'N' THEN d.so_tien ELSE 0 END) no, SUM(CASE d.ben WHEN 'C' THEN d.so_tien ELSE 0 END) co
        FROM dong d JOIN but_toan b ON b.id = d.but_toan_id LEFT JOIN doi_tuong o ON o.ma = d.doi_tuong
        WHERE d.tk LIKE ? AND b.ngay <= ? ${q.doi_tuong ? "AND d.doi_tuong = ?" : ""} GROUP BY d.doi_tuong ORDER BY d.doi_tuong`).all(...(q.doi_tuong ? [tk + "%", den, q.doi_tuong] : [tk + "%", den])) as any[];
      if (!rows.length) continue;
      const chiTiet = rows.map(r => ({ doi_tuong: r.doi_tuong, ten: r.ten, loai: r.loai, ps_no: Number(r.no), ps_co: Number(r.co), ...tachDu(Number(r.x)) }));
      const tongCt = rows.reduce((n, r) => n + Number(r.x), 0);
      out.push({ tk, chi_tiet: chiTiet, tong_chi_tiet: tongCt, so_du_tk: q.doi_tuong ? null : this.du(tk, { den }) });
    }
    return { den: q.den ?? null, cong_no: out };
  }

  tonKho(q: { den?: string; vat_tu?: string; tu?: string }) {
    const den = q.den ? kiemNgay(q.den, "den") : "9999-12-31";
    const tu = q.tu ? kiemNgay(q.tu, "tu") : "0000-01-01";
    const rows = this.db.prepare(`SELECT d.vat_tu, v.ten, v.dvt, v.loai, substr(d.tk,1,3) tk,
        SUM(CASE WHEN b.ngay < ? THEN (CASE d.ben WHEN 'N' THEN d.so_luong ELSE -d.so_luong END) ELSE 0 END) sl_dau,
        SUM(CASE WHEN b.ngay < ? THEN (CASE d.ben WHEN 'N' THEN d.so_tien ELSE -d.so_tien END) ELSE 0 END) gt_dau,
        SUM(CASE WHEN b.ngay >= ? AND d.ben = 'N' THEN d.so_luong ELSE 0 END) sl_nhap, SUM(CASE WHEN b.ngay >= ? AND d.ben = 'N' THEN d.so_tien ELSE 0 END) gt_nhap,
        SUM(CASE WHEN b.ngay >= ? AND d.ben = 'C' THEN d.so_luong ELSE 0 END) sl_xuat, SUM(CASE WHEN b.ngay >= ? AND d.ben = 'C' THEN d.so_tien ELSE 0 END) gt_xuat
      FROM dong d JOIN but_toan b ON b.id = d.but_toan_id LEFT JOIN vat_tu v ON v.ma = d.vat_tu
      WHERE d.vat_tu IS NOT NULL AND b.ngay <= ? ${q.vat_tu ? "AND d.vat_tu = ?" : ""} GROUP BY d.vat_tu, substr(d.tk,1,3) ORDER BY d.vat_tu`)
      .all(tu, tu, tu, tu, tu, tu, den, ...(q.vat_tu ? [q.vat_tu] : [])) as any[];
    return {
      tu: q.tu ?? null, den: q.den ?? null,
      ton_kho: rows.map(r => {
        const sl = Number(r.sl_dau) + Number(r.sl_nhap) - Number(r.sl_xuat), gt = Number(r.gt_dau) + Number(r.gt_nhap) - Number(r.gt_xuat);
        return { vat_tu: r.vat_tu, ten: r.ten, dvt: r.dvt, loai: r.loai, tk: r.tk, sl_dau: Number(r.sl_dau), gt_dau: Number(r.gt_dau), sl_nhap: Number(r.sl_nhap), gt_nhap: Number(r.gt_nhap), sl_xuat: Number(r.sl_xuat), gt_xuat: Number(r.gt_xuat), sl_ton: Math.round(sl * 1000) / 1000, gt_ton: gt, am: sl < -1e-9 || gt < 0 };
      }),
    };
  }

  // ---------- Kết chuyển cuối kỳ ----------

  ketChuyen(q: { tu: string; den: string; xem_truoc?: boolean; ngay?: string; tk_giam_tru_vao?: string; tao_boi?: string }) {
    const tu = kiemNgay(q.tu, "tu"), den = kiemNgay(q.den, "den");
    const ngay = kiemNgay(q.ngay ?? den);
    const du = (tk: string) => this.db.prepare(`SELECT d.tk, SUM(CASE d.ben WHEN 'N' THEN d.so_tien ELSE -d.so_tien END) x FROM dong d JOIN but_toan b ON b.id = d.but_toan_id WHERE d.tk LIKE ? AND b.ngay <= ? GROUP BY d.tk HAVING x <> 0`).all(tk + "%", den) as any[];
    const lines: DongVao[] = [];
    const vao521 = q.tk_giam_tru_vao ?? "5111";
    // 1. Giảm trừ doanh thu: Nợ 511x / Có 521.
    for (const r of du("521")) { const x = Number(r.x); lines.push({ tk: vao521, no: x, dien_giai: "Kết chuyển giảm trừ doanh thu" }, { tk: r.tk, co: x }); }
    const tinh = (tk: string) => du(tk).reduce((n, r) => n + Number(r.x), 0);
    // Sau bước 1, số dư 5111 giảm theo 521.
    const giamTru = lines.filter(l => l.tk === vao521).reduce((n, l) => n + (l.no ?? 0), 0);
    const nhom: Array<[string, "9111" | "9112"]> = [["511", "9111"], ["558", "9111"], ["611", "9111"], ["642", "9111"], ["658", "9111"], ["659", "9111"], ["512", "9112"], ["612", "9112"]];
    let kq9111 = 0, kq9112 = 0, daTinhGiamTru = false;
    for (const [tk, ve] of nhom) {
      const rows = du(tk);
      if (giamTru && vao521.startsWith(tk) && !rows.some(r => r.tk === vao521)) rows.push({ tk: vao521, x: 0 });
      for (const r of rows) {
        let x = Number(r.x);
        if (r.tk === vao521 && !daTinhGiamTru) { x += giamTru; daTinhGiamTru = true; }
        if (!x) continue;
        // Doanh thu dư Có (x<0): Nợ 5xx / Có 911. Chi phí dư Nợ (x>0): Nợ 911 / Có 6xx.
        if (x < 0) lines.push({ tk: r.tk, no: -x, dien_giai: "Kết chuyển doanh thu, thu nhập" }, { tk: ve, co: -x });
        else lines.push({ tk: ve, no: x, dien_giai: "Kết chuyển chi phí" }, { tk: r.tk, co: x });
        if (ve === "9111") kq9111 += -x; else kq9112 += -x;
      }
    }
    // 911 sang lợi nhuận chưa phân phối: lãi (kq > 0) Nợ 911 / Có 421; lỗ ngược lại.
    const tru911 = (ve: string, kq: number, vao: string) => { const cu = tinh(ve); const tong = kq - cu; if (tong > 0) lines.push({ tk: ve, no: tong, dien_giai: "Kết chuyển lãi" }, { tk: vao, co: tong }); else if (tong < 0) lines.push({ tk: vao, no: -tong, dien_giai: "Kết chuyển lỗ" }, { tk: ve, co: -tong }); return tong; };
    // tinh("911x") là số dư 911 trước kết chuyển (bình thường bằng 0); kq tính theo dấu Có.
    const lai1 = tru911("9111", kq9111, "4211"), lai2 = tru911("9112", kq9112, "4212");
    const tomTat = { ket_qua_ben_ngoai: lai1, ket_qua_noi_bo: lai2, so_dong: lines.length };
    if (!lines.length) return { xem_truoc: q.xem_truoc !== false, ...tomTat, ghi_chu: "Không có số dư loại 5, 6 cần kết chuyển." };
    if (q.xem_truoc !== false) return { xem_truoc: true, ...tomTat, dong: lines, goi_y: "Xem kỹ rồi gọi lại với xem_truoc=false để ghi." };
    const dong = this.kiemDong(lines);
    return this.tx(() => {
      const id = this.chen({ ngay, dien_giai: `Kết chuyển xác định kết quả ${tu} đến ${den}`, loai: "ket_chuyen", chung_tu: { loai: "ket_chuyen", mo_ta: `Kết chuyển ${tu} – ${den}` }, tao_boi: q.tao_boi }, dong);
      return { xem_truoc: false, id, ...tomTat };
    });
  }

  // ---------- Cổng kiểm tra ----------

  kiemTra(q: KiemTraVao): { dat: boolean; tu: string; den: string; muc: MucKiem[]; khac_biet: string[]; log_id: number } {
    const tu = kiemNgay(q.tu, "tu"), den = kiemNgay(q.den, "den");
    const muc: MucKiem[] = [];
    // 1. Nợ = Có từng bút toán và cả kỳ.
    const lech = this.db.prepare(`SELECT b.id, b.ngay, SUM(CASE d.ben WHEN 'N' THEN d.so_tien ELSE 0 END) n, SUM(CASE d.ben WHEN 'C' THEN d.so_tien ELSE 0 END) c
      FROM but_toan b JOIN dong d ON d.but_toan_id = b.id JOIN tai_khoan t ON t.so = d.tk WHERE t.ngoai_bang = 0 AND b.ngay <= ? GROUP BY b.id HAVING n <> c`).all(den) as any[];
    const ky = this.db.prepare(`SELECT COALESCE(SUM(CASE d.ben WHEN 'N' THEN d.so_tien ELSE 0 END),0) n, COALESCE(SUM(CASE d.ben WHEN 'C' THEN d.so_tien ELSE 0 END),0) c
      FROM but_toan b JOIN dong d ON d.but_toan_id = b.id JOIN tai_khoan t ON t.so = d.tk WHERE t.ngoai_bang = 0 AND b.ngay >= ? AND b.ngay <= ?`).get(tu, den) as any;
    const khongDong = this.db.prepare("SELECT b.id FROM but_toan b WHERE b.ngay <= ? AND NOT EXISTS (SELECT 1 FROM dong d WHERE d.but_toan_id = b.id)").all(den) as any[];
    muc.push({ ten: "no_bang_co", dat: !lech.length && Number(ky.n) === Number(ky.c) && !khongDong.length,
      chi_tiet: `Phát sinh kỳ: Nợ ${tien(Number(ky.n))}, Có ${tien(Number(ky.c))}. Bút toán lệch: ${lech.length}. Bút toán không có dòng: ${khongDong.length}.`,
      khac_biet: [...lech.map(r => ({ but_toan: r.id, ngay: r.ngay, no: r.n, co: r.c })), ...khongDong.map(r => ({ but_toan: r.id, loi: "không có dòng" }))] });
    // 2. TK ngoài hệ thống hoặc ghi vào TK tổng hợp.
    const sai = this.db.prepare(`SELECT DISTINCT d.tk, CASE WHEN t.so IS NULL THEN 'ngoai_he_thong' ELSE 'tk_tong_hop' END loi FROM dong d JOIN but_toan b ON b.id = d.but_toan_id
      LEFT JOIN tai_khoan t ON t.so = d.tk WHERE b.ngay <= ? AND (t.so IS NULL OR EXISTS (SELECT 1 FROM tai_khoan c WHERE c.cha = d.tk))`).all(den) as any[];
    const chuanSai = this.db.prepare("SELECT so FROM tai_khoan t WHERE chuan = 0 AND NOT EXISTS (SELECT 1 FROM tai_khoan c WHERE c.so = t.cha)").all() as any[];
    muc.push({ ten: "tai_khoan_trong_he_thong", dat: !sai.length && !chuanSai.length, chi_tiet: sai.length || chuanSai.length ? `${sai.length + chuanSai.length} TK sai` : "Mọi TK đều thuộc hệ thống TT 71 và là TK chi tiết.", khac_biet: [...sai, ...chuanSai.map(r => ({ tk: r.so, loi: "tk_chi_tiet_mat_cha" }))] });
    // 3. Quỹ tiền mặt 111: không âm ngày nào và khớp kiểm kê.
    const quy = this.soCai({ tk: "111", tu, den });
    const ngayAm = quy.dong.filter(d => d.so_du < 0).map(d => ({ ngay: d.ngay, but_toan: d.but_toan, so_du: d.so_du }));
    const coQuy = quy.dong.length > 0 || quy.du_dau !== 0;
    let datQuy = !ngayAm.length, ctQuy = `Dư quỹ cuối ${tien(quy.du_cuoi)}.`;
    if (ngayAm.length) ctQuy += ` Quỹ âm ${ngayAm.length} lần.`;
    if (coQuy) {
      if (q.kiem_ke_quy == null) { datQuy = false; ctQuy += " THIẾU biên bản kiểm kê quỹ (kiem_ke_quy)."; }
      else if (Number(q.kiem_ke_quy) !== quy.du_cuoi) { datQuy = false; ctQuy += ` Kiểm kê ${tien(Number(q.kiem_ke_quy))} lệch sổ ${tien(Number(q.kiem_ke_quy) - quy.du_cuoi)}.`; }
      else ctQuy += " Khớp kiểm kê.";
    } else ctQuy = "Kỳ này không dùng tiền mặt.";
    muc.push({ ten: "quy_tien_mat_111", dat: datQuy, chi_tiet: ctQuy, khac_biet: ngayAm });
    // 4. Tiền gửi 112 khớp sao kê.
    const tkNh = q.tk_ngan_hang ?? "112";
    const nh = this.soCai({ tk: tkNh, tu, den });
    const coNh = nh.dong.length > 0 || nh.du_dau !== 0;
    let datNh = true, ctNh = `Dư ${tkNh} cuối kỳ theo sổ ${tien(nh.du_cuoi)}.`;
    const khacNh: unknown[] = [];
    if (coNh) {
      const sk = q.sao_ke;
      const duSk = q.sao_ke_so_du ?? (sk?.tom_tat as any)?.so_du_cuoi ?? null;
      if (duSk == null) { datNh = false; ctNh += " THIẾU sao kê ngân hàng (sao_ke_tep hoặc sao_ke_so_du)."; }
      else if (Number(duSk) !== nh.du_cuoi) { datNh = false; ctNh += ` Sao kê ${tien(Number(duSk))}, lệch ${tien(Number(duSk) - nh.du_cuoi)}.`; }
      else ctNh += " Khớp số dư sao kê.";
      if (sk?.bang?.length) {
        const giaoDich = sk.bang.filter(r => r.ngay && r.ngay >= tu && r.ngay <= den);
        const soSo = nh.dong.map(d => ({ ...d, khop: false }));
        for (const g of giaoDich) {
          const amt = g.thu ?? g.chi; const ben = g.thu != null ? "no" : "co";
          const hit = soSo.find(d => !d.khop && (d as any)[ben] === amt && Math.abs(Date.parse(d.ngay) - Date.parse(g.ngay!)) <= 3 * 86400000);
          if (hit) hit.khop = true; else khacNh.push({ nguon: "sao_ke", ngay: g.ngay, thu: g.thu, chi: g.chi, dien_giai: g.dien_giai, loi: "có trên sao kê, chưa có trong sổ" });
        }
        for (const d of soSo.filter(x => !x.khop)) khacNh.push({ nguon: "so", ngay: d.ngay, but_toan: d.but_toan, no: d.no, co: d.co, dien_giai: d.dien_giai, loi: "có trong sổ, không thấy trên sao kê (±3 ngày)" });
        if (khacNh.length) { datNh = false; ctNh += ` ${khacNh.length} giao dịch chưa khớp.`; }
        if (sk.nghi_ngo) ctNh += " Sao kê có dòng nghi ngờ: soát lại.";
      }
    } else ctNh = "Kỳ này không dùng tài khoản ngân hàng.";
    muc.push({ ten: "tien_gui_112", dat: datNh, chi_tiet: ctNh, khac_biet: khacNh });
    // 5. Công nợ: tổng chi tiết = TK tổng hợp, không dòng nào thiếu đối tượng.
    const cn = this.congNo({ den });
    const lechCn = cn.cong_no.filter(c => c.so_du_tk != null && c.tong_chi_tiet !== c.so_du_tk).map(c => ({ tk: c.tk, chi_tiet: c.tong_chi_tiet, tong_hop: c.so_du_tk }));
    const thieuDt = cn.cong_no.flatMap(c => c.chi_tiet.filter((x: any) => !x.doi_tuong).map(() => ({ tk: c.tk, loi: "dòng công nợ không có đối tượng" })));
    muc.push({ ten: "cong_no_chi_tiet_khop_tong_hop", dat: !lechCn.length && !thieuDt.length, chi_tiet: lechCn.length || thieuDt.length ? `${lechCn.length} TK lệch, ${thieuDt.length} nhóm thiếu đối tượng` : `Khớp ${cn.cong_no.length} TK công nợ.`, khac_biet: [...lechCn, ...thieuDt] });
    // 6. Tồn kho không âm, chi tiết khớp TK.
    const tk = this.tonKho({ den });
    const am = tk.ton_kho.filter(t => t.am).map(t => ({ vat_tu: t.vat_tu, tk: t.tk, sl_ton: t.sl_ton, gt_ton: t.gt_ton }));
    const lechKho: unknown[] = [];
    for (const tkk of TK_CAN_VAT_TU) {
      const ct = tk.ton_kho.filter(t => t.tk === tkk).reduce((n, t) => n + t.gt_ton, 0);
      const th = this.du(tkk, { den });
      if (ct !== th) lechKho.push({ tk: tkk, chi_tiet: ct, tong_hop: th });
    }
    muc.push({ ten: "ton_kho", dat: !am.length && !lechKho.length, chi_tiet: am.length || lechKho.length ? `${am.length} mặt hàng âm, ${lechKho.length} TK lệch chi tiết` : `${tk.ton_kho.length} mặt hàng, không âm, khớp TK.`, khac_biet: [...am, ...lechKho] });
    // 7. Chứng từ gốc.
    const thieuCt = this.db.prepare("SELECT id FROM but_toan WHERE ngay >= ? AND ngay <= ? AND (chung_tu_json IS NULL OR chung_tu_json IN ('', '{}', 'null'))").all(tu, den) as any[];
    muc.push({ ten: "co_chung_tu", dat: !thieuCt.length, chi_tiet: thieuCt.length ? `${thieuCt.length} bút toán thiếu chứng từ` : "Mọi bút toán có chứng từ.", khac_biet: thieuCt.map(r => ({ but_toan: r.id })) });

    const dat = muc.every(m => m.dat);
    const khac_biet = muc.filter(m => !m.dat).map(m => `${m.ten}: ${m.chi_tiet}`);
    const cuoi = Number((this.db.prepare("SELECT COALESCE(MAX(id), 0) m FROM but_toan").get() as any).m);
    const r = this.db.prepare("INSERT INTO kiem_tra_log (tu, den, dat, but_toan_cuoi, ket_qua_json, luc) VALUES (?, ?, ?, ?, ?, ?)").run(tu, den, dat ? 1 : 0, cuoi, JSON.stringify({ muc, khac_biet }), nowIso());
    return { dat, tu, den, muc, khac_biet, log_id: Number(r.lastInsertRowid) };
  }

  /** Lần kiểm gần nhất cho đúng kỳ còn hiệu lực (sau đó chưa ghi thêm bút toán nào). */
  kiemTraHieuLuc(tu: string, den: string): { dat: boolean; log_id: number | null; luc: string | null } {
    const r = this.db.prepare("SELECT id, dat, but_toan_cuoi, luc FROM kiem_tra_log WHERE tu = ? AND den = ? ORDER BY id DESC LIMIT 1").get(tu, den) as any;
    if (!r) return { dat: false, log_id: null, luc: null };
    const cuoi = Number((this.db.prepare("SELECT COALESCE(MAX(id), 0) m FROM but_toan").get() as any).m);
    return { dat: r.dat === 1 && Number(r.but_toan_cuoi) === cuoi, log_id: r.id, luc: r.luc };
  }

  // ---------- Khóa kỳ ----------

  khoaKy(q: { ky: string; boi?: string } & Omit<KiemTraVao, "tu" | "den">) {
    if (!/^\d{4}-\d{2}$/.test(q.ky)) throw new Error("ky phải dạng YYYY-MM");
    if (this.kyDangKhoa().includes(q.ky)) throw new Error(`Kỳ ${q.ky} đã khóa.`);
    const kt = this.kiemTra({ ...q, tu: q.ky + "-01", den: cuoiThang(q.ky) });
    if (!kt.dat) return { khoa: false, ky: q.ky, ly_do: "Cổng kiểm tra chưa đạt: sửa các khác biệt (bằng bút toán điều chỉnh) rồi khóa lại.", kiem_tra: kt };
    this.db.prepare("INSERT INTO nhat_ky_ky (ky, hanh_dong, ly_do, luc, boi) VALUES (?, 'khoa', ?, ?, ?)").run(q.ky, `kiểm tra #${kt.log_id} đạt`, nowIso(), q.boi ?? null);
    return { khoa: true, ky: q.ky, kiem_tra_log: kt.log_id };
  }

  moLaiKy(q: { ky: string; ly_do: string; boi?: string }) {
    if (!/^\d{4}-\d{2}$/.test(q.ky)) throw new Error("ky phải dạng YYYY-MM");
    if (!q.ly_do || q.ly_do.trim().length < 10) throw new Error("Mở lại kỳ cần ly_do cụ thể (ít nhất 10 ký tự).");
    if (!this.kyDangKhoa().includes(q.ky)) throw new Error(`Kỳ ${q.ky} đang mở.`);
    this.db.prepare("INSERT INTO nhat_ky_ky (ky, hanh_dong, ly_do, luc, boi) VALUES (?, 'mo', ?, ?, ?)").run(q.ky, q.ly_do.trim(), nowIso(), q.boi ?? null);
    return { mo: true, ky: q.ky, lich_su: this.db.prepare("SELECT hanh_dong, ly_do, luc, boi FROM nhat_ky_ky WHERE ky = ? ORDER BY id").all(q.ky) };
  }

  // ---------- Xuất Excel ----------

  async xuatExcel(q: { tep: string; tu: string; den: string }) {
    const tu = kiemNgay(q.tu, "tu"), den = kiemNgay(q.den, "den");
    const hl = this.kiemTraHieuLuc(tu, den);
    const nhan = hl.dat ? `ĐÃ ĐẠT KIỂM TRA (#${hl.log_id}, ${hl.luc})` : "NHÁP – CHƯA ĐẠT KIỂM TRA";
    const wb = new ExcelJS.Workbook();
    wb.creator = "NHD Harness ke_toan_so";
    const ten = this.meta("ten_don_vi") ?? "";
    const sheet = (name: string, title: string, header: string[], rows: unknown[][]) => {
      const ws = wb.addWorksheet(name);
      ws.addRow([title]).font = { bold: true, size: 13 };
      ws.addRow([`${ten}  Từ ${tu} đến ${den}  Chế độ: ${NGUON_HE_THONG_TK.van_ban}`]);
      const st = ws.addRow([nhan]); st.font = { bold: true, color: { argb: hl.dat ? "FF1B7F3B" : "FFC00000" } };
      const h = ws.addRow(header); h.font = { bold: true };
      for (const r of rows) ws.addRow(r);
      ws.columns.forEach(c => { c.width = 16; });
      return ws;
    };
    const nk = this.traCuu({ tu, den, gioi_han: 2000 });
    sheet("Nhat ky chung", "SỔ NHẬT KÝ CHUNG", ["Ngày", "Số CT", "Diễn giải", "TK", "Nợ", "Có", "Đối tượng", "Bút toán", "Loại"],
      nk.but_toan.flatMap(b => b.dong.map((d: any) => [b.ngay, b.so_ct, d.dien_giai ?? b.dien_giai, d.tk, d.no ?? null, d.co ?? null, d.doi_tuong ?? null, b.id, b.loai])));
    const sc = (tk: string) => { const s = this.soCai({ tk, tu, den }); return [["", "", "Số dư đầu kỳ", "", "", "", s.du_dau], ...s.dong.map(d => [d.ngay, d.so_ct, d.dien_giai, d.tk_doi_ung, d.no || null, d.co || null, d.so_du]), ["", "", "Cộng phát sinh", "", s.ps_no, s.ps_co, s.du_cuoi]]; };
    sheet("So quy", "SỔ QUỸ TIỀN MẶT (TK 111)", ["Ngày", "Số CT", "Diễn giải", "TK đối ứng", "Thu", "Chi", "Tồn"], sc("111"));
    sheet("So TGNH", "SỔ TIỀN GỬI NGÂN HÀNG (TK 112)", ["Ngày", "Số CT", "Diễn giải", "TK đối ứng", "Gửi vào", "Rút ra", "Còn lại"], sc("112"));
    const cd = this.canDoiPhatSinh({ tu, den });
    sheet("Can doi PS", "BẢNG CÂN ĐỐI SỐ PHÁT SINH", ["TK", "Tên", "Dư đầu Nợ", "Dư đầu Có", "PS Nợ", "PS Có", "Dư cuối Nợ", "Dư cuối Có"],
      [...cd.bang.map(r => [r.tk, r.ten, r.du_dau_no, r.du_dau_co, r.ps_no, r.ps_co, r.du_cuoi_no, r.du_cuoi_co]), ["", "Cộng", cd.cong.du_dau_no, cd.cong.du_dau_co, cd.cong.ps_no, cd.cong.ps_co, cd.cong.du_cuoi_no, cd.cong.du_cuoi_co]]);
    const so = wb.addWorksheet("So cai");
    so.addRow(["SỔ CÁI CÁC TÀI KHOẢN CÓ PHÁT SINH"]).font = { bold: true, size: 13 };
    so.addRow([nhan]).font = { bold: true };
    for (const r of cd.bang.filter(x => x.ps_no || x.ps_co)) {
      const s = this.soCai({ tk: r.tk, tu, den });
      so.addRow([]); so.addRow([`TK ${r.tk} – ${r.ten}`]).font = { bold: true };
      so.addRow(["Ngày", "Số CT", "Diễn giải", "TK đối ứng", "Nợ", "Có", "Số dư"]).font = { bold: true };
      so.addRow(["", "", "Số dư đầu kỳ", "", "", "", s.du_dau]);
      for (const d of s.dong) so.addRow([d.ngay, d.so_ct, d.dien_giai, d.tk_doi_ung, d.no || null, d.co || null, d.so_du]);
      so.addRow(["", "", "Cộng phát sinh", "", s.ps_no, s.ps_co, s.du_cuoi]);
    }
    so.columns.forEach(c => { c.width = 16; });
    const cn = this.congNo({ den });
    sheet("Cong no", "SỔ CHI TIẾT CÔNG NỢ", ["TK", "Mã đối tượng", "Tên", "Loại", "PS Nợ lũy kế", "PS Có lũy kế", "Dư Nợ", "Dư Có"],
      cn.cong_no.flatMap(c => c.chi_tiet.map((x: any) => [c.tk, x.doi_tuong, x.ten, x.loai, x.ps_no, x.ps_co, x.du_no, x.du_co])));
    const tk = this.tonKho({ tu, den });
    sheet("Ton kho", "SỔ CHI TIẾT VẬT TƯ, NÔNG SẢN, HÀNG HÓA", ["Mã", "Tên", "ĐVT", "TK", "SL đầu", "GT đầu", "SL nhập", "GT nhập", "SL xuất", "GT xuất", "SL tồn", "GT tồn"],
      tk.ton_kho.map(t => [t.vat_tu, t.ten, t.dvt, t.tk, t.sl_dau, t.gt_dau, t.sl_nhap, t.gt_nhap, t.sl_xuat, t.gt_xuat, t.sl_ton, t.gt_ton]));
    const log = this.db.prepare("SELECT ket_qua_json FROM kiem_tra_log WHERE tu = ? AND den = ? ORDER BY id DESC LIMIT 1").get(tu, den) as any;
    const kt = log ? JSON.parse(log.ket_qua_json) : null;
    sheet("Kiem tra", "KẾT QUẢ CỔNG KIỂM TRA", ["Mục", "Đạt", "Chi tiết"], kt ? kt.muc.map((m: MucKiem) => [m.ten, m.dat ? "Đạt" : "CHƯA ĐẠT", m.chi_tiet]) : [["Chưa chạy op kiem_tra cho kỳ này", "CHƯA ĐẠT", ""]]);
    mkdirSync(dirname(q.tep), { recursive: true });
    await wb.xlsx.writeFile(q.tep);
    return { tep: q.tep, nhan, dat_kiem_tra: hl.dat, sheet: wb.worksheets.map(w => w.name) };
  }
}

export const _noi_bo = { cuoiThang, ngayCong };
