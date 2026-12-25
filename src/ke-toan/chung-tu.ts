// 0.31.0: Đọc chứng từ kế toán thành một bảng chuẩn: hóa đơn điện tử XML (TT 78/2021, QĐ 1450),
// hóa đơn PDF (ưu tiên XML đính kèm), sao kê ngân hàng (Excel, CSV, PDF), ảnh phiếu thu/chi (OCR nếu có).
// Chỉ đọc. Mọi số liệu ngoài XML gốc đều gắn nghi_ngo để người hoặc AI soát lại.
import { readFile } from "node:fs/promises";
import { extname, basename } from "node:path";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { loadPdfJs } from "../pdf-js.js";

export type DongChuan = {
  ngay: string | null; so_ct: string | null; ky_hieu: string | null;
  mst_ban: string | null; ten_ban: string | null; mst_mua: string | null; ten_mua: string | null;
  dien_giai: string | null; tien_truoc_thue: number | null; thue_suat: string | null; tien_thue: number | null; tong_tien: number | null;
  thu: number | null; chi: number | null; so_du: number | null; ma_cqt: string | null;
  nghi_ngo: boolean; ly_do: string[];
};
export type DongHang = { stt: number | null; tinh_chat: string | null; ten: string; dvt: string | null; so_luong: number | null; don_gia: number | null; thanh_tien: number | null; thue_suat: string | null };
export type HoaDon = {
  mau_so: string | null; ky_hieu: string | null; so: string | null; ngay: string | null; tien_te: string | null;
  ben_ban: { ten: string | null; mst: string | null; dia_chi: string | null };
  ben_mua: { ten: string | null; mst: string | null; dia_chi: string | null };
  dong: DongHang[];
  thue_theo_suat: Array<{ thue_suat: string | null; tien_truoc_thue: number | null; tien_thue: number | null }>;
  tien_truoc_thue: number | null; tien_thue: number | null; tong_tien: number | null; tong_tien_chu: string | null; ma_cqt: string | null;
  co_chu_ky: boolean;
};
export type KetQuaChungTu = {
  tep: string; sha256: string; loai: "hoa_don" | "sao_ke" | "phieu" | "khong_ro";
  nguon: "xml" | "pdf_xml_dinh_kem" | "pdf_chu" | "excel" | "csv" | "ocr" | "khong";
  trang_thai: "ok" | "nghi_ngo" | "can_nhap_tay" | "loi";
  nghi_ngo: boolean; ly_do: string[]; bang: DongChuan[]; hoa_don?: HoaDon;
  tom_tat?: Record<string, unknown>;
};
export type DocChungTuDeps = {
  /** Chữ thật của PDF (đã qua kiểm đường dẫn). scanned=true khi trang gần như không có chữ. */
  pdfText?: (path: string) => Promise<{ text: string; scanned: boolean }>;
  /** OCR ảnh hay PDF quét; ném lỗi khi máy không có OCR. */
  ocr?: (path: string) => Promise<string>;
};

export const DUOI_HO_TRO = [".xml", ".pdf", ".xlsx", ".xlsm", ".csv", ".txt", ".png", ".jpg", ".jpeg", ".bmp", ".webp"];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();
const empty = (): DongChuan => ({ ngay: null, so_ct: null, ky_hieu: null, mst_ban: null, ten_ban: null, mst_mua: null, ten_mua: null, dien_giai: null,
  tien_truoc_thue: null, thue_suat: null, tien_thue: null, tong_tien: null, thu: null, chi: null, so_du: null, ma_cqt: null, nghi_ngo: false, ly_do: [] });

// ---------- Số và ngày ----------

/** Số kiểu XML (dấu chấm thập phân). */
function soXml(s: string | undefined): number | null {
  if (s == null || !s.trim()) return null;
  const n = Number(s.trim().replace(/\s/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Số viết kiểu Việt Nam hay quốc tế: 1.234.567 | 1,234,567 | 1234567,5 | (1.000) | -1.000. */
export function soVn(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value == null) return null;
  let s = String(value).trim().replace(/\s|VND|đ|₫/gi, "");
  if (!s || s === "-") return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { neg = true; s = s.slice(1); }
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s)) return null;
  let n: number;
  // Tiền VNĐ không có phần lẻ: nhóm 3 chữ số sau dấu chấm/phẩy là phân cách nghìn.
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) n = Number(s.replace(/[.,]/g, ""));
  else if (/^\d+(?:[.,]\d{3})*[.,]\d{1,2}$/.test(s)) {
    const at = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
    n = Number(s.slice(0, at).replace(/[.,]/g, "") + "." + s.slice(at + 1));
  } else n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Ngày về dạng YYYY-MM-DD; nhận Date, số ngày Excel, dd/mm/yyyy, yyyy-mm-dd (kèm giờ). */
export function ngayChuan(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return ngayChuan(d);
  }
  const s = String(value).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return hopLe(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s);
  if (m) return hopLe(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  return null;
}
function hopLe(y: number, mo: number, d: number): string | null {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
}

// ---------- Hóa đơn XML ----------

const unescapeXml = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
const tagRe = (name: string, flags = "i") => new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, flags);
function tag(src: string | undefined, name: string): string | undefined {
  if (!src) return undefined;
  const m = tagRe(name).exec(src);
  if (!m) return undefined;
  const v = unescapeXml(m[1]).trim();
  return v === "" ? undefined : v;
}
function block(src: string | undefined, name: string): string | undefined {
  if (!src) return undefined;
  const m = tagRe(name).exec(src);
  return m ? m[1] : undefined;
}
function blocks(src: string | undefined, name: string): string[] {
  if (!src) return [];
  return [...src.matchAll(tagRe(name, "gi"))].map(m => m[1]);
}

const MST_RE = /^(\d{10}(-\d{3})?|\d{12})$/;
const KY_HIEU_RE = /^[CK]\d{2}[TDLMNBGHX][A-Z0-9]{2}$/;

export function laHoaDonXml(text: string): boolean {
  return /<(?:[\w-]+:)?(HDon|DLHDon)[\s>]/i.test(text);
}

export function docHoaDonXml(text: string): { hoa_don: HoaDon; ly_do: string[] } {
  const ly_do: string[] = [];
  const dl = block(text, "DLHDon") ?? text;
  const tt = block(dl, "TTChung") ?? dl;
  const nd = block(dl, "NDHDon") ?? dl;
  const nban = block(nd, "NBan"), nmua = block(nd, "NMua");
  const ttoan = block(nd, "TToan");
  const dong: DongHang[] = blocks(block(nd, "DSHHDVu"), "HHDVu").map(h => ({
    stt: soXml(tag(h, "STT")), tinh_chat: tag(h, "TChat") ?? null, ten: tag(h, "THHDVu") ?? "",
    dvt: tag(h, "DVTinh") ?? null, so_luong: soXml(tag(h, "SLuong")), don_gia: soXml(tag(h, "DGia")),
    thanh_tien: soXml(tag(h, "ThTien")), thue_suat: tag(h, "TSuat") ?? null,
  }));
  const thue_theo_suat = blocks(block(ttoan, "THTTLTSuat"), "LTSuat").map(l => ({ thue_suat: tag(l, "TSuat") ?? null, tien_truoc_thue: soXml(tag(l, "ThTien")), tien_thue: soXml(tag(l, "TThue")) }));
  const hoa_don: HoaDon = {
    mau_so: tag(tt, "KHMSHDon") ?? null, ky_hieu: tag(tt, "KHHDon") ?? null, so: tag(tt, "SHDon") ?? null,
    ngay: ngayChuan(tag(tt, "NLap")), tien_te: tag(tt, "DVTTe") ?? null,
    ben_ban: { ten: tag(nban, "Ten") ?? null, mst: tag(nban, "MST") ?? null, dia_chi: tag(nban, "DChi") ?? null },
    ben_mua: { ten: tag(nmua, "Ten") ?? tag(nmua, "HVTNMHang") ?? null, mst: tag(nmua, "MST") ?? null, dia_chi: tag(nmua, "DChi") ?? null },
    dong, thue_theo_suat,
    tien_truoc_thue: soXml(tag(ttoan, "TgTCThue")), tien_thue: soXml(tag(ttoan, "TgTThue")), tong_tien: soXml(tag(ttoan, "TgTTTBSo")),
    tong_tien_chu: tag(ttoan, "TgTTTBChu") ?? null,
    ma_cqt: tag(text, "MCCQT") ?? null,
    co_chu_ky: /<(?:[\w-]+:)?Signature[\s>]/i.test(text),
  };
  // Kiểm tra số học và định dạng.
  if (!hoa_don.so) ly_do.push("thiếu số hóa đơn (SHDon)");
  if (!hoa_don.ky_hieu) ly_do.push("thiếu ký hiệu (KHHDon)");
  else if (!KY_HIEU_RE.test(hoa_don.ky_hieu)) ly_do.push(`ký hiệu ${hoa_don.ky_hieu} không đúng mẫu 6 ký tự của TT 78`);
  if (!hoa_don.ngay) ly_do.push("thiếu hoặc sai ngày lập (NLap)");
  if (!hoa_don.ben_ban.mst) ly_do.push("thiếu MST người bán");
  else if (!MST_RE.test(hoa_don.ben_ban.mst)) ly_do.push(`MST người bán ${hoa_don.ben_ban.mst} sai định dạng`);
  if (hoa_don.ben_mua.mst && !MST_RE.test(hoa_don.ben_mua.mst)) ly_do.push(`MST người mua ${hoa_don.ben_mua.mst} sai định dạng`);
  if (hoa_don.tong_tien == null) ly_do.push("thiếu tổng tiền thanh toán (TgTTTBSo)");
  const coMa = hoa_don.ky_hieu?.startsWith("C");
  if (coMa && !hoa_don.ma_cqt) ly_do.push("hóa đơn có mã (ký hiệu bắt đầu C) nhưng chưa có mã của cơ quan thuế (MCCQT)");
  if (hoa_don.tien_te && hoa_don.tien_te !== "VND") ly_do.push(`tiền tệ ${hoa_don.tien_te}, không phải VND`);
  const tongDong = dong.reduce((n, d) => {
    if (d.thanh_tien == null) return n;
    return d.tinh_chat === "3" ? n - d.thanh_tien : d.tinh_chat === "4" ? n : n + d.thanh_tien; // 3 = chiết khấu thương mại, 4 = ghi chú
  }, 0);
  if (dong.length && hoa_don.tien_truoc_thue != null && Math.abs(tongDong - hoa_don.tien_truoc_thue) > Math.max(1, dong.length)) {
    ly_do.push(`cộng tiền các dòng hàng ${tongDong} khác tiền trước thuế ${hoa_don.tien_truoc_thue}`);
  }
  if (hoa_don.tien_truoc_thue != null && hoa_don.tong_tien != null && Math.abs(hoa_don.tien_truoc_thue + (hoa_don.tien_thue ?? 0) - hoa_don.tong_tien) > 1) {
    ly_do.push(`tiền trước thuế + tiền thuế (${hoa_don.tien_truoc_thue + (hoa_don.tien_thue ?? 0)}) khác tổng thanh toán ${hoa_don.tong_tien}`);
  }
  if (thue_theo_suat.length && hoa_don.tien_thue != null) {
    const t = thue_theo_suat.reduce((n, l) => n + (l.tien_thue ?? 0), 0);
    if (Math.abs(t - hoa_don.tien_thue) > 1) ly_do.push(`cộng thuế theo từng thuế suất ${t} khác tổng tiền thuế ${hoa_don.tien_thue}`);
  }
  return { hoa_don, ly_do };
}

function dongTuHoaDon(h: HoaDon, ly_do: string[], ghiChu = ""): DongChuan {
  const suat = [...new Set([...h.thue_theo_suat.map(l => l.thue_suat), ...h.dong.map(d => d.thue_suat)].filter(Boolean))];
  return { ...empty(), ngay: h.ngay, so_ct: h.so, ky_hieu: h.ky_hieu, mst_ban: h.ben_ban.mst, ten_ban: h.ben_ban.ten, mst_mua: h.ben_mua.mst, ten_mua: h.ben_mua.ten,
    dien_giai: (h.dong.map(d => d.ten).filter(Boolean).slice(0, 3).join("; ") || null) && (h.dong.map(d => d.ten).filter(Boolean).slice(0, 3).join("; ") + ghiChu),
    tien_truoc_thue: h.tien_truoc_thue, thue_suat: suat.join(", ") || null, tien_thue: h.tien_thue, tong_tien: h.tong_tien, ma_cqt: h.ma_cqt,
    nghi_ngo: ly_do.length > 0, ly_do };
}

// ---------- Hóa đơn từ chữ (PDF không có XML, ảnh OCR) ----------

export function docHoaDonChu(text: string): { hoa_don: HoaDon; ly_do: string[] } {
  const ly_do: string[] = ["đọc từ chữ in trên hóa đơn, không phải XML gốc: soát lại số liệu"];
  const one = (re: RegExp) => { const m = re.exec(text); return m ? m[1].trim() : null; };
  const msts = [...text.matchAll(/M[ãa]\s*s[ốo]\s*thu[ếe][^:\n]{0,20}:\s*([\d][\d\s-]{8,16}\d)/gi)].map(m => m[1].replace(/\s/g, ""));
  const ngayM = /Ng[àa]y\s*(?:\(Date\)\s*)?(\d{1,2})\s*th[áa]ng\s*(?:\(month\)\s*)?(\d{1,2})\s*n[ăa]m\s*(?:\(year\)\s*)?(\d{4})/i.exec(text);
  const hoa_don: HoaDon = {
    mau_so: one(/M[ẫa]u\s*s[ốo][^:\n]{0,15}:\s*([0-9A-Z/]{1,12})/i),
    ky_hieu: one(/K[ýy]\s*hi[ệe]u[^:\n]{0,15}:\s*([0-9][A-Z0-9]{5,7}|[CK]\d{2}[A-Z]{3})/i),
    so: one(/S[ốo]\s*(?:h[óo]a\s*đ[ơo]n\s*)?(?:\(\s*No\.?\s*\)\s*)?[:.]\s*0*(\d{1,8})\b/i),
    ngay: ngayM ? hopLe(+ngayM[3], +ngayM[2], +ngayM[1]) : null, tien_te: "VND",
    ben_ban: { ten: null, mst: msts[0] ?? null, dia_chi: null },
    ben_mua: { ten: null, mst: msts[1] ?? null, dia_chi: null },
    dong: [], thue_theo_suat: [],
    tien_truoc_thue: soVn(one(/C[ộo]ng\s*ti[ềe]n\s*h[àa]ng[^:\d\n]{0,40}:?\s*([\d.,]+)/i)),
    tien_thue: soVn(one(/Ti[ềe]n\s*thu[ếe]\s*(?:GTGT)?[^:\d\n]{0,40}:?\s*([\d.,]+)/i)),
    tong_tien: soVn(one(/T[ổo]ng\s*(?:c[ộo]ng\s*)?ti[ềe]n\s*thanh\s*to[áa]n[^:\d\n]{0,40}:?\s*([\d.,]+)/i)),
    tong_tien_chu: one(/(?:vi[ếe]t\s*b[ằa]ng\s*ch[ữu])[^:\n]{0,30}:\s*([^\n]{5,200})/i),
    ma_cqt: one(/M[ãa]\s*(?:c[ủu]a\s*)?(?:c[ơo]\s*quan\s*thu[ếe]|CQT)[^:\n]{0,20}:\s*([0-9A-Z]{20,40})/i),
    co_chu_ky: false,
  };
  if (!hoa_don.so) ly_do.push("không tìm thấy số hóa đơn");
  if (!hoa_don.ky_hieu) ly_do.push("không tìm thấy ký hiệu");
  if (!hoa_don.ngay) ly_do.push("không tìm thấy ngày lập");
  if (!hoa_don.ben_ban.mst) ly_do.push("không tìm thấy MST người bán");
  if (hoa_don.tong_tien == null) ly_do.push("không tìm thấy tổng tiền thanh toán");
  if (hoa_don.tien_truoc_thue != null && hoa_don.tong_tien != null && Math.abs(hoa_don.tien_truoc_thue + (hoa_don.tien_thue ?? 0) - hoa_don.tong_tien) > 1) ly_do.push("tiền hàng + thuế khác tổng thanh toán");
  return { hoa_don, ly_do };
}

// ---------- Sao kê ngân hàng ----------

type Cot = "ngay" | "dien_giai" | "thu" | "chi" | "so_du" | "so_tien" | "tham_chieu";
const COT_RE: Array<[Cot, RegExp]> = [
  ["ngay", /^(ngay( giao dich| gd| hach toan| ghi so)?|transaction date|trans(action)? date|date|ngay gio( giao dich)?|thoi gian( giao dich)?|posting date|ngay hieu luc|value date)\b/],
  ["dien_giai", /(dien giai|noi dung|mo ta|description|chi tiet giao dich|transaction detail|details|remark|narrative)/],
  ["thu", /(ghi co|so tien ghi co|phat sinh co|tien vao|so tien vao|credit|^co$|^thu$|tien gui vao|nop vao)/],
  ["chi", /(ghi no|so tien ghi no|phat sinh no|tien ra|so tien ra|debit|^no$|^chi$|rut ra)/],
  ["so_du", /(so du|balance)/],
  ["tham_chieu", /(so tham chieu|so ct|so chung tu|ma giao dich|ma gd|reference|ref\.? ?no|so but toan)/],
  ["so_tien", /^(so tien|amount|so tien giao dich)$/],
];

function timCot(row: unknown[]): Partial<Record<Cot, number>> | null {
  const map: Partial<Record<Cot, number>> = {};
  row.forEach((cell, i) => {
    const f = fold(String(cell ?? ""));
    if (!f || f.length > 60) return;
    for (const [cot, re] of COT_RE) if (map[cot] === undefined && re.test(f)) { map[cot] = i; break; }
  });
  return map.ngay !== undefined && ((map.thu !== undefined && map.chi !== undefined) || map.so_tien !== undefined) ? map : null;
}

/** Bảng sao kê dạng hàng × cột: tìm hàng tiêu đề trong 40 hàng đầu rồi đọc giao dịch. */
export function docSaoKeBang(rows: unknown[][]): { bang: DongChuan[]; ly_do: string[]; tom_tat: Record<string, unknown> } {
  const ly_do: string[] = [];
  let header = -1, cot: Partial<Record<Cot, number>> | null = null;
  for (let i = 0; i < Math.min(rows.length, 40); i++) { const c = timCot(rows[i]); if (c) { header = i; cot = c; break; } }
  if (!cot) return { bang: [], ly_do: ["không thấy hàng tiêu đề có cột ngày và cột tiền vào/ra (hoặc số tiền)"], tom_tat: {} };
  const bang: DongChuan[] = [];
  for (const row of rows.slice(header + 1)) {
    const ngay = ngayChuan(row[cot.ngay!]);
    if (!ngay) continue;
    const r = empty();
    r.ngay = ngay;
    r.dien_giai = cot.dien_giai !== undefined ? String(row[cot.dien_giai] ?? "").trim() || null : null;
    r.so_ct = cot.tham_chieu !== undefined ? String(row[cot.tham_chieu] ?? "").trim() || null : null;
    if (cot.thu !== undefined || cot.chi !== undefined) {
      r.thu = cot.thu !== undefined ? soVn(row[cot.thu]) : null;
      r.chi = cot.chi !== undefined ? soVn(row[cot.chi]) : null;
      if (r.thu != null && r.thu < 0 && r.chi == null) { r.chi = -r.thu; r.thu = null; }
      if (r.chi != null && r.chi < 0) r.chi = -r.chi;
    } else {
      const n = soVn(row[cot.so_tien!]);
      if (n != null) { if (n >= 0) r.thu = n; else r.chi = -n; }
    }
    if (r.thu === 0) r.thu = null;
    if (r.chi === 0) r.chi = null;
    r.so_du = cot.so_du !== undefined ? soVn(row[cot.so_du]) : null;
    if (r.thu == null && r.chi == null) continue;
    if (r.thu != null && r.chi != null) { r.nghi_ngo = true; r.ly_do.push("một dòng có cả tiền vào và tiền ra"); }
    bang.push(r);
  }
  kiemSoDu(bang, ly_do);
  return { bang, ly_do, tom_tat: tomTatSaoKe(bang) };
}

/** Số dư liền nhau phải khớp: dư trước + vào - ra = dư sau. Thử cả thứ tự ngược (ngân hàng xếp mới nhất trước). */
function kiemSoDu(bang: DongChuan[], ly_do: string[]) {
  const sai = (list: DongChuan[]) => {
    const out: number[] = [];
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1].so_du, b = list[i].so_du;
      if (a == null || b == null) continue;
      if (Math.abs(a + (list[i].thu ?? 0) - (list[i].chi ?? 0) - b) > 1) out.push(i);
    }
    return out;
  };
  const xuoi = sai(bang);
  if (!xuoi.length) return;
  const nguoc = sai([...bang].reverse());
  if (nguoc.length < xuoi.length) {
    bang.reverse();
    ly_do.push("sao kê xếp mới nhất trước: đã đảo lại theo thời gian");
    for (const i of nguoc) { bang[i].nghi_ngo = true; bang[i].ly_do.push("số dư không khớp với dòng trước"); }
  } else for (const i of xuoi) { bang[i].nghi_ngo = true; bang[i].ly_do.push("số dư không khớp với dòng trước"); }
  ly_do.push(`${Math.min(xuoi.length, nguoc.length)} dòng có số dư không khớp`);
}

function tomTatSaoKe(bang: DongChuan[]) {
  const thu = bang.reduce((n, r) => n + (r.thu ?? 0), 0), chi = bang.reduce((n, r) => n + (r.chi ?? 0), 0);
  const first = bang[0], last = bang.at(-1);
  const dauKy = first?.so_du != null ? first.so_du - (first.thu ?? 0) + (first.chi ?? 0) : null;
  return { so_giao_dich: bang.length, tu_ngay: first?.ngay ?? null, den_ngay: last?.ngay ?? null, tong_thu: thu, tong_chi: chi, so_du_dau: dauKy, so_du_cuoi: last?.so_du ?? null };
}

/** Sao kê dạng chữ (PDF): mỗi dòng bắt đầu bằng ngày, số cuối là số dư, số kề trước là số tiền. */
export function docSaoKeChu(text: string): { bang: DongChuan[]; ly_do: string[]; tom_tat: Record<string, unknown> } {
  const ly_do: string[] = ["đọc sao kê từ chữ PDF: chiều tiền vào/ra suy từ số dư, soát lại"];
  const bang: DongChuan[] = [];
  const AMOUNT = /-?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|-?\d{4,}/g;
  let prev: number | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?\s+(.*)$/.exec(line);
    if (!m) continue;
    const ngay = ngayChuan(m[1]);
    if (!ngay) continue;
    const nums = [...m[2].matchAll(AMOUNT)].map(x => ({ v: soVn(x[0]), at: x.index ?? 0 })).filter(x => x.v != null) as Array<{ v: number; at: number }>;
    if (nums.length < 2) continue;
    const r = empty();
    r.ngay = ngay;
    const bal = nums[nums.length - 1].v, amt = Math.abs(nums[nums.length - 2].v);
    r.so_du = bal;
    r.dien_giai = m[2].slice(0, nums[nums.length - 2].at).trim() || null;
    if (prev != null && Math.abs(Math.abs(bal - prev) - amt) <= 1) { if (bal >= prev) r.thu = amt; else r.chi = amt; }
    else { r.thu = null; r.chi = null; r.nghi_ngo = true; r.ly_do.push(`không suy được chiều tiền (số tiền ${amt})`); r.tong_tien = amt; }
    prev = bal;
    bang.push(r);
  }
  if (!bang.length) ly_do.push("không thấy dòng giao dịch nào bắt đầu bằng ngày");
  return { bang, ly_do, tom_tat: tomTatSaoKe(bang) };
}

// ---------- Phiếu thu, phiếu chi, biên lai (OCR) ----------

export function docPhieuChu(text: string): DongChuan {
  const r = empty();
  const f = fold(text);
  const ngayM = /ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})/.exec(f) ?? null;
  r.ngay = ngayM ? hopLe(+ngayM[3], +ngayM[2], +ngayM[1]) : ngayChuan((/(\d{1,2}[/.-]\d{1,2}[/.-]\d{4})/.exec(text) ?? [])[1]);
  r.so_ct = (/S[ốo]\s*(?:phi[ếe]u)?\s*[:.]\s*([A-Z0-9/-]{1,20})/i.exec(text) ?? [])[1] ?? null;
  const tien = (/(?:S[ốo]\s*ti[ềe]n|T[ổo]ng\s*(?:c[ộo]ng|ti[ềe]n)?)[^:\d\n]{0,25}:?\s*([\d.,]{4,})/i.exec(text) ?? [])[1];
  r.tong_tien = soVn(tien);
  const laThu = /phieu thu|bien lai thu/.test(f), laChi = /phieu chi/.test(f);
  if (r.tong_tien != null) { if (laThu) r.thu = r.tong_tien; else if (laChi) r.chi = r.tong_tien; }
  r.dien_giai = (/(?:L[ýy]\s*do|N[ộo]i\s*dung|Di[ễe]n\s*gi[ảa]i)[^:\n]{0,15}:\s*([^\n]{3,200})/i.exec(text) ?? [])[1]?.trim() ?? null;
  r.nghi_ngo = true;
  r.ly_do.push("đọc bằng OCR: soát lại từng số");
  if (!r.ngay) r.ly_do.push("không đọc được ngày");
  if (r.tong_tien == null) r.ly_do.push("không đọc được số tiền");
  if (!laThu && !laChi) r.ly_do.push("không rõ phiếu thu hay phiếu chi");
  return r;
}

// ---------- Đọc bảng Excel / CSV ----------

export function tachCsv(text: string): unknown[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = [";", "\t", ","].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function bangExcel(path: string): Promise<unknown[][][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  return wb.worksheets.map(ws => {
    const out: unknown[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: unknown[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        let v: any = cell.value;
        if (v && typeof v === "object" && !(v instanceof Date)) v = v.result ?? v.text ?? (Array.isArray(v.richText) ? v.richText.map((t: any) => t.text).join("") : String(v));
        vals[col - 1] = v;
      });
      out.push(vals);
    });
    return out;
  });
}

// ---------- PDF đính kèm ----------

async function xmlDinhKemPdf(buf: Buffer): Promise<{ ten: string; text: string } | null> {
  try {
    const pdfjs: any = await loadPdfJs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
    try {
      const att = await doc.getAttachments();
      for (const [ten, v] of Object.entries<any>(att ?? {})) {
        const name = String(v?.filename ?? ten);
        if (!/\.xml$/i.test(name) || !v?.content) continue;
        const text = Buffer.from(v.content).toString("utf8");
        if (laHoaDonXml(text)) return { ten: name, text };
      }
    } finally { await doc.destroy?.(); }
  } catch { /* PDF không mở được: để bước đọc chữ báo lỗi. */ }
  return null;
}

// ---------- Điểm vào ----------

export async function docChungTu(path: string, deps: DocChungTuDeps = {}, loaiGoiY?: "hoa_don" | "sao_ke" | "phieu"): Promise<KetQuaChungTu> {
  const buf = await readFile(path);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const ext = extname(path).toLowerCase();
  const base = { tep: path, sha256 };
  const xong = (k: Omit<KetQuaChungTu, "tep" | "sha256" | "trang_thai" | "nghi_ngo"> & { trang_thai?: KetQuaChungTu["trang_thai"] }): KetQuaChungTu => {
    const nghi = k.ly_do.length > 0 || k.bang.some(r => r.nghi_ngo);
    return { ...base, ...k, trang_thai: k.trang_thai ?? (nghi ? "nghi_ngo" : "ok"), nghi_ngo: k.trang_thai === "can_nhap_tay" || k.trang_thai === "loi" ? true : nghi };
  };

  if (ext === ".xml") {
    const text = buf.toString("utf8").replace(/^﻿/, "");
    if (!laHoaDonXml(text)) return xong({ loai: "khong_ro", nguon: "xml", ly_do: ["XML không phải hóa đơn điện tử (không có thẻ HDon/DLHDon)"], bang: [], trang_thai: "loi" });
    const { hoa_don, ly_do } = docHoaDonXml(text);
    return xong({ loai: "hoa_don", nguon: "xml", ly_do, bang: [dongTuHoaDon(hoa_don, ly_do)], hoa_don });
  }

  if (ext === ".pdf") {
    const dk = await xmlDinhKemPdf(buf);
    if (dk) {
      const { hoa_don, ly_do } = docHoaDonXml(dk.text);
      return xong({ loai: "hoa_don", nguon: "pdf_xml_dinh_kem", ly_do, bang: [dongTuHoaDon(hoa_don, ly_do, ` (XML đính kèm ${dk.ten})`)], hoa_don });
    }
    let text = "", scanned = false;
    if (deps.pdfText) ({ text, scanned } = await deps.pdfText(path));
    let nguon: KetQuaChungTu["nguon"] = "pdf_chu";
    if ((!text.trim() || scanned) && deps.ocr) {
      try { text = await deps.ocr(path); nguon = "ocr"; } catch { /* không có OCR */ }
    }
    if (!text.trim()) return xong({ loai: loaiGoiY ?? "khong_ro", nguon: "khong", ly_do: ["PDF là bản quét và máy chưa OCR được: nhập tay"], bang: [], trang_thai: "can_nhap_tay" });
    const f = fold(text);
    const laSaoKe = loaiGoiY === "sao_ke" || (loaiGoiY !== "hoa_don" && /(sao ke|so phu|statement|lich su giao dich)/.test(f));
    if (laSaoKe) {
      const s = docSaoKeChu(text);
      if (nguon === "ocr") s.ly_do.push("đọc bằng OCR");
      return xong({ loai: "sao_ke", nguon, ly_do: s.ly_do, bang: s.bang, tom_tat: s.tom_tat });
    }
    if (loaiGoiY === "phieu" || (!/hoa don|invoice/.test(f) && /phieu (thu|chi)|bien lai/.test(f))) {
      const r = docPhieuChu(text);
      return xong({ loai: "phieu", nguon, ly_do: [], bang: [r] });
    }
    const { hoa_don, ly_do } = docHoaDonChu(text);
    if (nguon === "ocr") ly_do.push("đọc bằng OCR");
    return xong({ loai: "hoa_don", nguon, ly_do, bang: [dongTuHoaDon(hoa_don, ly_do)], hoa_don });
  }

  if (ext === ".xlsx" || ext === ".xlsm" || ext === ".csv" || ext === ".txt") {
    const sheets = ext === ".csv" || ext === ".txt" ? [tachCsv(buf.toString("utf8").replace(/^﻿/, ""))] : await bangExcel(path);
    const loi: string[] = [];
    for (const rows of sheets) {
      const s = docSaoKeBang(rows);
      if (s.bang.length) return xong({ loai: "sao_ke", nguon: ext === ".xlsx" || ext === ".xlsm" ? "excel" : "csv", ly_do: s.ly_do, bang: s.bang, tom_tat: s.tom_tat });
      loi.push(...s.ly_do);
    }
    return xong({ loai: "khong_ro", nguon: ext === ".csv" ? "csv" : "excel", ly_do: [...new Set(loi)], bang: [], trang_thai: "loi" });
  }

  if (ext === ".xls") return xong({ loai: "khong_ro", nguon: "khong", ly_do: ["tệp .xls đời cũ: mở bằng Excel rồi lưu thành .xlsx"], bang: [], trang_thai: "loi" });

  if ([".png", ".jpg", ".jpeg", ".bmp", ".webp"].includes(ext)) {
    let text = "";
    if (deps.ocr) { try { text = await deps.ocr(path); } catch { text = ""; } }
    if (!text.trim()) return xong({ loai: loaiGoiY ?? "phieu", nguon: "khong", ly_do: ["máy chưa OCR được ảnh này: nhập tay số liệu"], bang: [], trang_thai: "can_nhap_tay" });
    const f = fold(text);
    if (loaiGoiY === "hoa_don" || (loaiGoiY !== "phieu" && /hoa don|invoice/.test(f))) {
      const { hoa_don, ly_do } = docHoaDonChu(text);
      ly_do.push("đọc bằng OCR");
      return xong({ loai: "hoa_don", nguon: "ocr", ly_do, bang: [dongTuHoaDon(hoa_don, ly_do)], hoa_don });
    }
    return xong({ loai: "phieu", nguon: "ocr", ly_do: [], bang: [docPhieuChu(text)] });
  }

  return xong({ loai: "khong_ro", nguon: "khong", ly_do: [`chưa đọc được loại tệp ${ext || basename(path)}`], bang: [], trang_thai: "loi" });
}
