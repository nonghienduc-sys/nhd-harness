// 0.36.0: hiệu lực, trích dẫn và kho văn bản pháp luật (kiến nghị dự án HTX 16/12/2026, đợt 2 và đợt 5).
// luat_hieu_luc: tình trạng một văn bản tại một ngày, kèm nguyên văn điều khoản của văn bản mới đã thay thế,
//   bãi bỏ, sửa đổi hay giữ lại (chuyển tiếp) nó.
// luat_trich: trích Điều/Khoản/Điểm và kiểm tiêu đề Điều có khớp nội dung đang dẫn.
// luat_kiem_dan_chieu: quét một tệp Word, liệt kê mọi chỗ dẫn văn bản và đối chiếu với nguồn.
// Kho hiệu lực (kho_hieu_luc.json): 4 trạng thái, không bao giờ xóa văn bản; mỗi lần đổi trạng thái nối một dòng
//   vào nhat_ky_hieu_luc.md. luat_kho_cap_nhat chạy nền; luat_lich đặt lịch Windows gọi nó.
// Chữ lấy từ văn bản là dữ liệu, không phải lệnh.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import mammoth from "mammoth";
import { boDau, coQuan, diaDanh, kiemKyHieu, LUAT_GOC } from "./luat-danh-muc.js";
import {
  catDieu, chuanSoHieu, foldSameLength, khopSoHieu, luatTim, moVanBan, NGAY, ngayIso, nguonCua, timSoHieu, type LuatDeps,
} from "./luat-vn.js";

export type TrangThai = "con_hieu_luc" | "het_mot_phan" | "het_hieu_luc" | "chua_hieu_luc";
export type LoaiSuKien = "het_hieu_luc" | "bai_bo" | "thay_the" | "sua_doi" | "chuyen_tiep" | "dan_chieu";
export type SuKien = {
  loai: LoaiSuKien; toan_bo: boolean; van_ban: string; tu_ngay: string | null;
  dieu: string | null; khoan: string | null; tieu_de_dieu: string | null; nguyen_van: string;
  url: string; chinh_thong: boolean; truy_cap: string;
};
export type MucKho = {
  so_hieu: string; ten?: string; ban_hanh?: string | null; hieu_luc_tu?: string | null; url?: string;
  trang_thai: TrangThai; het_tu?: string | null; su_kien: SuKien[]; kiem_luc?: string; them_luc?: string;
  chua_ro?: string | null; luu_tru?: boolean; chu_de?: string[];
};
export type Kho = { phien_ban: 1; cap_nhat: string; van_ban: Record<string, MucKho>; lan_chay?: Record<string, string> };

export function luatKhoRoot(cacheDir: string): string { return dirname(cacheDir); }

const isoNow = (deps: Pick<LuatDeps, "now">) => (deps.now ?? (() => new Date()))().toISOString();
const homNay = (deps: Pick<LuatDeps, "now">) => isoNow(deps).slice(0, 10);
const LOAI_HET: LoaiSuKien[] = ["het_hieu_luc", "bai_bo", "thay_the"];

export function ngayChuan(v?: string | null): string | null {
  if (!v) return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (d) return `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
  const m = NGAY.exec(s.startsWith("ngày") ? s : `ngày ${s}`);
  return ngayIso(m);
}

// ---------- Đọc văn bản mới: nó nói gì về văn bản cũ ----------

const DATE_IN = /(\d{1,2})\s*(?:tháng|\/)\s*(\d{1,2})\s*(?:năm|\/)\s*(\d{4})/u;
function ngayTrong(s: string): string | null {
  const m = DATE_IN.exec(s);
  return m ? ngayIso(["", m[1], m[2], m[3]] as unknown as RegExpExecArray) : null;
}

/** Ngày ký ở phần đầu văn bản ("Hà Nội, ngày 31 tháng 12 năm 2025"). */
export function ngayBanHanhTrongVanBan(text: string): string | null {
  return ngayIso(NGAY.exec(text.slice(0, 2500)));
}

/** Ngày có hiệu lực theo Điều "Hiệu lực thi hành"; "từ ngày ký" thì là ngày ban hành. */
export function ngayHieuLucTrongVanBan(text: string): string | null {
  const heads = [...text.matchAll(/^[ \t]*Điều\s+(\d+[a-zđ]?)\s*[.:]([^\n]*)/gmu)];
  const hit = [...heads].reverse().find(h => /hiệu\s+lực/iu.test(h[2]));
  const scope = hit ? text.slice(hit.index!, hit.index! + 3000) : text.slice(-6000);
  const m = /có\s+hiệu\s+lực(?:\s+thi\s+hành)?(?:\s+kể)?\s+từ\s+ngày\s+(\d{1,2}\s*(?:tháng|\/)\s*\d{1,2}\s*(?:năm|\/)\s*\d{4})/iu.exec(scope);
  if (m) return ngayTrong(m[1]);
  if (/có\s+hiệu\s+lực(?:\s+thi\s+hành)?(?:\s+kể)?\s+từ\s+ngày\s+ký/iu.test(scope)) return ngayBanHanhTrongVanBan(text);
  return null;
}

function canSo(soHieu: string): string {
  // "27/2022/NĐ-CP" -> "27/2022/nd-cp" để tìm trên bản đã bỏ dấu.
  return foldSameLength(String(soHieu).normalize("NFC").trim());
}

/**
 * Mọi chỗ văn bản mới nhắc tới văn bản cũ, mỗi khoản một mục, kèm nguyên văn khoản đó và loại tác động.
 * moi: số hiệu, url, chinh_thong, hiệu lực của văn bản mới.
 */
export function phanTichNhac(text: string, soHieuCu: string, moi: { so_hieu: string; url: string; chinh_thong: boolean; hieu_luc: string | null; truy_cap: string }): SuKien[] {
  const hay = foldSameLength(text);
  const needle = canSo(soHieuCu);
  if (!needle) return [];
  const heads = [...text.matchAll(/^[ \t]*Điều\s+(\d+[a-zđ]?)\s*[.:][^\n]*/gmu)].map(m => ({ at: m.index!, so: m[1], tieu_de: m[0].trim() }));
  const out: SuKien[] = [];
  const seen = new Set<string>();
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
    // "27/2022" không được khớp vào "127/2022" hay "27/2022x".
    const before = hay[at - 1] ?? " ", after = hay[at + needle.length] ?? " ";
    if (/\d/.test(before) || (needle.split("/").length === 2 ? /[\d/]/.test(after) : /[a-z0-9]/.test(after))) continue;
    const head = heads.filter(h => h.at <= at).at(-1) ?? null;
    let khoan: string | null = null, doan: string;
    if (head) {
      const body = text.slice(head.at, at);
      const km = [...body.matchAll(/^[ \t]*(\d+)\.\s/gmu)].at(-1);
      khoan = km ? km[1] : null;
      const trich = catDieu(text, head.so, khoan ?? undefined) as any;
      doan = String(trich?.nguyen_van ?? "");
      if (!doan || !foldSameLength(doan).includes(needle)) {
        // Điều trùng số (văn bản sửa đổi trích lại): lấy đoạn quanh chỗ nhắc.
        doan = text.slice(Math.max(head.at, at - 600), Math.min(text.length, at + 900));
      }
    } else doan = text.slice(Math.max(0, at - 400), Math.min(text.length, at + 600));
    const key = `${head?.so ?? "-"}/${khoan ?? "-"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lineStart = text.lastIndexOf("\n", at) + 1, lineEnd = (() => { const e = text.indexOf("\n", at); return e < 0 ? text.length : e; })();
    // Điểm liệt kê ("a) Nghị định số ...") mang động từ ở câu dẫn phía trên ("2. Bãi bỏ các quy định sau đây:").
    let dan = "";
    if (/^\s*(?:[a-zđ]\)|[-–+•])/u.test(text.slice(lineStart, at))) {
      let e = lineStart - 1;
      for (let i = 0; i < 20 && e > (head?.at ?? 0); i++) {
        const s0 = text.lastIndexOf("\n", e - 1) + 1;
        const dong = text.slice(s0, e).trim();
        if (/:$/.test(dong)) { dan = foldSameLength(dong); break; }
        e = s0 - 1;
      }
    }
    const cau = (dan ? `${dan} ` : "") + hay.slice(lineStart, lineEnd);
    const tieuDe = head ? foldSameLength(head.tieu_de) : "";
    const truoc = (dan ? `${dan} ` : "") + hay.slice(Math.max(lineStart, at - 160), at);
    const truocMotPhan = hay.slice(Math.max(lineStart, at - 160), at);
    let loai: LoaiSuKien;
    const het = /het hieu luc/.test(cau), bai = /bai bo/.test(cau), thay = /thay the/.test(cau);
    // Chuyển tiếp chỉ khi câu nói rõ "tiếp tục thực hiện/áp dụng", "chuyển tiếp", hoặc nằm trong Điều chuyển tiếp;
    // "thực hiện theo quy định tại ..." ở điều thường chỉ là dẫn chiếu.
    const tiepRo = /tiep tuc (?:thuc hien|ap dung|duoc ap dung|su dung|duoc thuc hien)|chuyen tiep/.test(cau);
    const tiepMem = /duoc ap dung theo|thuc hien theo quy dinh (?:tai|cua)|ap dung theo quy dinh (?:tai|cua)/.test(cau);
    const dieuChuyenTiep = /chuyen tiep/.test(tieuDe);
    const tiep = tiepRo || (dieuChuyenTiep && tiepMem);
    // Từ khóa tác động phải đứng gần chỗ nhắc (cùng câu, trước tối đa ~140 ký tự hoặc sau ~120 ký tự).
    const gan = (re: RegExp) => new RegExp(`${re.source}[^.;]{0,140}$`).test(truoc) || new RegExp(`^[^.;]{0,120}${re.source}`).test(hay.slice(at + needle.length, lineEnd));
    const suaGan = /sua doi(?:,? bo sung)?|bo sung/.test(truoc) && /(?:sua doi|bo sung)[^.;]{0,140}$/.test(truoc);
    if (tiep && !(het && gan(/het hieu luc/)) && !(bai && gan(/bai bo/)) && !(thay && gan(/thay the/))) loai = "chuyen_tiep";
    else if (het && gan(/het hieu luc/)) loai = "het_hieu_luc";
    else if (bai && gan(/bai bo/)) loai = "bai_bo";
    else if (thay && gan(/thay the/)) loai = "thay_the";
    else if (het) loai = "het_hieu_luc";
    else if (bai) loai = "bai_bo";
    else if (thay) loai = "thay_the";
    else if (suaGan) loai = "sua_doi";
    else loai = dieuChuyenTiep && tiepMem ? "chuyen_tiep" : "dan_chieu";
    // Chỉ một phần: "Điều 5 của Nghị định số ...", "khoản 2 Điều 3 Thông tư ...".
    const motPhan = /mot so (?:dieu|quy dinh|noi dung|khoan|diem)[^;.]{0,60}(?:cua|tai)\s*(?:bo luat|luat|nghi dinh|thong tu(?: lien tich)?|quyet dinh|nghi quyet|chi thi)?\s*(?:so\s*)?$/.test(truocMotPhan) || /(?:dieu|khoan|diem|chuong|muc|phu luc)\s+[\da-z]+[^;.]{0,110}(?:cua|tai)?\s*(?:bo luat|luat|nghi dinh|thong tu(?: lien tich)?|quyet dinh|nghi quyet|chi thi)?\s*(?:so\s*)?$/.test(truocMotPhan);
    let tu = moi.hieu_luc;
    const sau = text.slice(at, lineEnd);
    const tuNgay = /(?:hết hiệu lực|bãi bỏ|thay thế)[^.;]{0,80}?(?:kể\s+)?từ\s+ngày\s+(\d{1,2}\s*(?:tháng|\/)\s*\d{1,2}\s*(?:năm|\/)\s*\d{4})/iu.exec(sau)
      ?? /(?:kể\s+)?từ\s+ngày\s+(\d{1,2}\s*(?:tháng|\/)\s*\d{1,2}\s*(?:năm|\/)\s*\d{4})[^.;]{0,40}?(?:hết hiệu lực|bãi bỏ)/iu.exec(text.slice(lineStart, lineEnd));
    if (tuNgay && LOAI_HET.includes(loai)) tu = ngayTrong(tuNgay[1]) ?? tu;
    out.push({
      loai, toan_bo: LOAI_HET.includes(loai) ? !motPhan : false, van_ban: moi.so_hieu, tu_ngay: tu,
      dieu: head?.so ?? null, khoan, tieu_de_dieu: head?.tieu_de.slice(0, 200) ?? null,
      nguyen_van: doan.trim().slice(0, 3000), url: moi.url, chinh_thong: moi.chinh_thong, truy_cap: moi.truy_cap,
    });
  }
  return out;
}

/** Trạng thái của một văn bản tại một ngày, từ các sự kiện đã có nguyên văn. */
export function trangThaiTai(muc: Pick<MucKho, "hieu_luc_tu" | "su_kien">, ngay: string): { trang_thai: TrangThai; het_tu: string | null; can_cu: SuKien[] } {
  if (muc.hieu_luc_tu && ngay < muc.hieu_luc_tu) return { trang_thai: "chua_hieu_luc", het_tu: null, can_cu: [] };
  const da = (k: SuKien) => !k.tu_ngay || k.tu_ngay <= ngay;
  const het = muc.su_kien.filter(k => LOAI_HET.includes(k.loai) && k.toan_bo && da(k)).sort((a, b) => String(a.tu_ngay).localeCompare(String(b.tu_ngay)));
  if (het.length) return { trang_thai: "het_hieu_luc", het_tu: het[0].tu_ngay, can_cu: het };
  const motPhan = muc.su_kien.filter(k => (k.loai === "sua_doi" || (LOAI_HET.includes(k.loai) && !k.toan_bo)) && da(k));
  if (motPhan.length) return { trang_thai: "het_mot_phan", het_tu: null, can_cu: motPhan };
  return { trang_thai: "con_hieu_luc", het_tu: null, can_cu: [] };
}

// ---------- Kho ----------

const KHO_FILE = "kho_hieu_luc.json", NHAT_KY = "nhat_ky_hieu_luc.md";
export async function docKho(root: string): Promise<Kho> {
  const raw = await readFile(join(root, KHO_FILE), "utf8").catch(() => "");
  if (!raw) return { phien_ban: 1, cap_nhat: "", van_ban: {} };
  const kho = JSON.parse(raw) as Kho;
  kho.van_ban ??= {};
  return kho;
}
export async function ghiKho(root: string, kho: Kho, deps: Pick<LuatDeps, "now">) {
  await mkdir(root, { recursive: true });
  kho.cap_nhat = isoNow(deps);
  const tmp = join(root, `${KHO_FILE}.${randomBytes(4).toString("hex")}.tmp`);
  await writeFile(tmp, JSON.stringify(kho, null, 1), "utf8");
  await rename(tmp, join(root, KHO_FILE));
}
async function ghiNhatKy(root: string, dong: string) {
  await mkdir(root, { recursive: true });
  const p = join(root, NHAT_KY);
  if (!existsSync(p)) await writeFile(p, "# Nhật ký thay đổi hiệu lực (chỉ nối thêm, không xóa dòng cũ)\n\n| Ngày | Văn bản | Trạng thái cũ → mới | Văn bản làm thay đổi | Điều khoản | Nguồn |\n|---|---|---|---|---|---|\n", "utf8");
  await appendFile(p, dong.endsWith("\n") ? dong : `${dong}\n`, "utf8");
}
const khoKey = (so: string) => chuanSoHieu(so);
const veBang = (s: string) => String(s ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 160);

/**
 * Đưa kết quả kiểm vào kho. Chỉ đổi trạng thái khi có nguyên văn điều khoản làm thay đổi; không bao giờ tự
 * đưa văn bản đã hết hiệu lực về còn hiệu lực; trang nguồn chính thống nói khác thì ghi chua_ro, không đổi.
 */
export async function hopNhatKho(root: string, vao: { so_hieu: string; ten?: string; ban_hanh?: string | null; hieu_luc_tu?: string | null; url?: string; su_kien: SuKien[]; tinh_trang_nguon?: string | null; chu_de?: string[]; doc_lai?: string[] }, deps: Pick<LuatDeps, "now">, kho?: Kho) {
  const own = !kho;
  kho ??= await docKho(root);
  const key = khoKey(vao.so_hieu);
  const cu = kho.van_ban[key];
  const now = isoNow(deps), today = now.slice(0, 10);
  const muc: MucKho = cu ? { ...cu, su_kien: [...cu.su_kien] } : { so_hieu: vao.so_hieu, trang_thai: "con_hieu_luc", su_kien: [], them_luc: now };
  if (vao.ten && !muc.ten) muc.ten = vao.ten;
  if (vao.ban_hanh) muc.ban_hanh = vao.ban_hanh;
  if (vao.hieu_luc_tu) muc.hieu_luc_tu = vao.hieu_luc_tu;
  if (vao.url && !muc.url) muc.url = vao.url;
  if (vao.chu_de?.length) muc.chu_de = [...new Set([...(muc.chu_de ?? []), ...vao.chu_de])];
  // Văn bản vừa đọc lại thì nhận định mới về nó thay hẳn nhận định cũ (sửa cả nhận định sai của lần trước).
  const docLai = [...(vao.doc_lai ?? []), ...vao.su_kien.map(k => k.van_ban)];
  const canCuCu = cu && cu.trang_thai === "het_hieu_luc" ? trangThaiTai(cu, today).can_cu.map(k => k.van_ban) : [];
  if (vao.doc_lai?.length) muc.su_kien = muc.su_kien.filter(x => !vao.doc_lai!.some(v => khopSoHieu(x.van_ban, v) || khopSoHieu(v, x.van_ban)));
  for (const k of vao.su_kien) {
    if (k.loai === "dan_chieu") continue;
    const i = muc.su_kien.findIndex(x => khopSoHieu(x.van_ban, k.van_ban) && x.dieu === k.dieu && x.khoan === k.khoan && x.loai === k.loai);
    if (i >= 0) muc.su_kien[i] = k; else muc.su_kien.push(k);
  }
  muc.kiem_luc = now;
  const truoc = cu?.trang_thai ?? null;
  const tinh = trangThaiTai(muc, today);
  let doi: null | { tu: TrangThai | null; thanh: TrangThai; can_cu: SuKien[] } = null;
  const nguonNoi = String(vao.tinh_trang_nguon ?? "");
  const nguonConHL = /còn hiệu lực/iu.test(nguonNoi) && !/hết|một phần/iu.test(nguonNoi);
  const suaNhanDinh = truoc === "het_hieu_luc" && tinh.trang_thai !== "het_hieu_luc" && canCuCu.length > 0
    && canCuCu.every(v => docLai.some(d => khopSoHieu(d, v) || khopSoHieu(v, d)));
  if (truoc === "het_hieu_luc" && tinh.trang_thai !== "het_hieu_luc" && !suaNhanDinh) {
    muc.chua_ro = `Lần kiểm ${today} không thấy lại căn cứ hết hiệu lực; giữ het_hieu_luc.`;
  } else if (tinh.trang_thai === "het_hieu_luc" && nguonConHL) {
    muc.chua_ro = `Nguồn chính thống ghi "${nguonNoi}" nhưng có điều khoản ${tinh.can_cu.map(k => `Đ${k.dieu} ${k.van_ban}`).join(", ")} nói hết hiệu lực: CHƯA RÕ, chưa đổi trạng thái.`;
  } else {
    if (truoc !== tinh.trang_thai) doi = { tu: truoc, thanh: tinh.trang_thai, can_cu: tinh.can_cu };
    muc.trang_thai = tinh.trang_thai;
    muc.het_tu = tinh.het_tu;
    muc.chua_ro = null;
  }
  kho.van_ban[key] = muc;
  if (own) await ghiKho(root, kho, deps);
  if (doi && (truoc !== null || doi.thanh !== "con_hieu_luc")) {
    const k = doi.can_cu[0];
    await ghiNhatKy(root, `| ${today} | ${veBang(muc.so_hieu)} | ${doi.tu ?? "(mới)"} → ${doi.thanh} | ${veBang(k?.van_ban ?? "")} | ${k ? veBang(`Điều ${k.dieu ?? "?"}${k.khoan ? ` khoản ${k.khoan}` : ""}`) : ""} | ${veBang(k?.url ?? muc.url ?? "")} |`);
  }
  return { muc, doi };
}

// ---------- luat_hieu_luc ----------

export type HieuLucInput = { so_hieu: string; ngay_ap_dung?: string; dia_ban?: string; van_ban_moi?: string[]; lam_moi?: boolean; toi_da_doc?: number };

function phanLoai3() { return { "ĐÃ CHỐT": [] as string[], "CHƯA CHỐT": [] as string[], "CHƯA RÕ": [] as string[] }; }
const moTa = (k: SuKien) => `${k.dieu ? `Điều ${k.dieu}` : "phần mở đầu"}${k.khoan ? ` khoản ${k.khoan}` : ""} ${k.van_ban}`;

/** Văn bản của HĐND, UBND (số hiệu có NQ-HĐND, QĐ-UBND...). */
export const capDiaPhuong = (soHieu: string) => /h[đd]nd|ubnd/.test(canSo(soHieu));

const LOAI_VB = "(?:BỘ LUẬT|LUẬT|NGHỊ ĐỊNH|THÔNG TƯ LIÊN TỊCH|THÔNG TƯ|QUYẾT ĐỊNH|NGHỊ QUYẾT|CHỈ THỊ|PHÁP LỆNH)";
/** Tên (trích yếu) của văn bản, vd "Nghị định quy định cơ chế quản lý, tổ chức thực hiện các chương trình mục tiêu quốc gia". */
export function tenVanBan(text: string, tieuDe: string | null | undefined, soHieu: string): string | null {
  const dau = text.slice(0, 4000);
  const m = new RegExp(`^[ \\t]*(${LOAI_VB})[ \\t]*\\n+([\\s\\S]{10,400}?)\\n[ \\t]*(?:Căn cứ|_{3,}|-{3,}|\\*)`, "mu").exec(dau);
  const loaiChu = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
  let ten: string | null = null;
  if (m) {
    const than = m[2].replace(/\s+/g, " ").trim();
    if (than.length >= 10 && !/^(?:số|so)\b/iu.test(than)) ten = `${loaiChu(m[1])} ${than.charAt(0).toLowerCase()}${than.slice(1).toLowerCase()}`;
  }
  if (!ten && tieuDe) {
    let t = tieuDe.replace(/\s+/g, " ").trim();
    const so = soHieu.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`\\s*(?:số\\s*)?${so}`, "iu"), "").replace(/\s+ngày\s+\d{1,2}\s*(?:tháng|\/)\s*\d{1,2}\s*(?:năm|\/)\s*\d{4}/iu, "")
      .replace(/\s+của\s+(?:Chính phủ|Thủ tướng[^,]*|Bộ [^,]+|Quốc hội|Ủy ban[^,]*|UBND[^,]*)\s*/iu, " ").replace(/\s*[|–-]\s*[^|–-]*$/u, "").trim();
    if (t.length >= 15) ten = t;
  }
  return ten ? ten.slice(0, 160) : null;
}

export async function luatHieuLuc(input: HieuLucInput, deps: LuatDeps, root = luatKhoRoot(deps.cacheDir)) {
  const so = String(input.so_hieu ?? "").trim();
  if (!timSoHieu(so)) throw new Error("so_hieu phải đủ dạng số/năm/ký hiệu, vd 27/2022/NĐ-CP.");
  const ngay = ngayChuan(input.ngay_ap_dung) ?? homNay(deps);
  const kho = await docKho(root);
  const cu = kho.van_ban[khoKey(so)];
  const ghiChu: string[] = [], daDoc: Array<{ so_hieu: string; url?: string; loi?: string; so_cho_nhac?: number }> = [];
  // 1. Văn bản đang xét.
  let goc: Awaited<ReturnType<typeof moVanBan>> | null = null;
  try { goc = await moVanBan({ so_hieu: so, lam_moi: input.lam_moi }, deps); daDoc.push({ so_hieu: so, url: goc.meta.url }); }
  catch (e) { daDoc.push({ so_hieu: so, loi: e instanceof Error ? e.message : String(e) }); }
  const hieuLucTu = goc ? (goc.meta.hieu_luc ?? ngayHieuLucTrongVanBan(goc.text)) : cu?.hieu_luc_tu ?? null;
  const banHanh = goc ? (goc.meta.ban_hanh ?? ngayBanHanhTrongVanBan(goc.text)) : cu?.ban_hanh ?? null;
  // 2. Văn bản có thể đã thay thế, bãi bỏ, sửa đổi hay giữ lại nó.
  const ung = new Map<string, { so_hieu: string; url?: string; diem: number }>();
  const them = (so_hieu: string, url?: string, diem = 0) => {
    if (!so_hieu || khopSoHieu(so, so_hieu) || khopSoHieu(so_hieu, so)) return;
    const k = khoKey(so_hieu), had = ung.get(k);
    if (!had || had.diem < diem) ung.set(k, { so_hieu, url: url ?? had?.url, diem: Math.max(diem, had?.diem ?? 0) });
  };
  for (const v of input.van_ban_moi ?? []) them(v, undefined, 100);
  for (const k of cu?.su_kien ?? []) them(k.van_ban, k.url, 50);
  const namGoc = Number(/\/(\d{4})\//.exec(so)?.[1] ?? 0);
  const soNgan = so.split("/").slice(0, 2).join("/");
  const queries = [`thay thế ${so}`, `${so} hết hiệu lực`, `bãi bỏ ${so}`];
  if (input.dia_ban) queries.push(`bãi bỏ ${so} ${input.dia_ban}`);
  // Văn bản thay thế thường không nhắc số cũ trong tiêu đề mà mang lại đúng tên: tìm theo tên, năm sau năm gốc.
  const ten = goc ? tenVanBan(goc.text, goc.meta.tieu_de, so) : null;
  const kieu = so.split("/").slice(2).join("/");
  const namNay = Number(ngay.slice(0, 4));
  const truyVanTen = new Set<string>();
  if (ten) {
    truyVanTen.add(ten);
    for (const n of [namNay - 1, namNay]) if (n > namGoc) truyVanTen.add(`${ten} ${n}`);
    queries.push(...truyVanTen);
  }
  for (const q of queries) {
    try {
      const r = await luatTim({ query: q, max_results: 10 }, deps);
      for (const h of r.ket_qua) {
        if (!h.so_hieu) continue;
        const nam = Number(/\/(\d{4})\//.exec(h.so_hieu)?.[1] ?? 0);
        if (nam && namGoc && nam < namGoc) continue;
        // "27/2022/TT-BTC" khi đang xét "27/2022/NĐ-CP": trùng số và năm nhưng là văn bản khác, chỉ khớp vì chính số của nó.
        if (canSo(h.so_hieu.split("/").slice(0, 2).join("/")) === canSo(soNgan)) continue;
        const nhac = foldSameLength(`${h.tieu_de} ${h.trich_doan}`).includes(canSo(soNgan));
        let diem = (nhac ? 20 : 0) + (h.chinh_thong ? 5 : 0) + (/thay thế|bãi bỏ|hết hiệu lực|sửa đổi/iu.test(`${h.tieu_de} ${h.trich_doan}`) ? 5 : 0);
        if (truyVanTen.has(q) && ten) {
          // Cùng loại văn bản (vd NĐ-CP), mới hơn, tên gần giống: rất có thể là văn bản thay thế.
          const cungKieu = kieu && canSo(h.so_hieu.split("/").slice(2).join("/")) === canSo(kieu);
          const giong = doKhop(ten, h.tieu_de).ty_le;
          diem += (cungKieu ? 10 : 0) + (nam > namGoc ? 5 : 0) + Math.round(giong * 20);
        }
        them(h.so_hieu, h.url, diem);
      }
    } catch (e) { ghiChu.push(`Tìm "${q}" lỗi: ${e instanceof Error ? e.message : e}`); }
  }
  const toiDa = Math.min(8, Math.max(1, input.toi_da_doc ?? 4));
  const chon = [...ung.values()].sort((a, b) => b.diem - a.diem).slice(0, toiDa);
  const suKien: SuKien[] = [];
  for (const c of chon) {
    try {
      const dk = { ...deps, ocrBudgetMs: deps.ocrBudgetMs ?? 60_000 };
            let r: Awaited<ReturnType<typeof moVanBan>>;
      // Cả cổng tỉnh (.gov.vn) cũng hay chỉ có PDF scan, nên luôn lấy theo số hiệu trước (Công báo DOCX, phapluat.gov.vn).
      try { r = await moVanBan({ so_hieu: c.so_hieu }, dk); }
      catch (e) { if (!c.url) throw e; r = await moVanBan({ url: c.url }, dk); }
      const n = nguonCua(r.meta.url);
      const soMoi = r.meta.so_hieu && khopSoHieu(c.so_hieu, r.meta.so_hieu) ? r.meta.so_hieu : c.so_hieu;
      let sk = phanTichNhac(r.text, so, { so_hieu: soMoi, url: r.meta.url, chinh_thong: n.chinh_thong, hieu_luc: r.meta.hieu_luc ?? ngayHieuLucTrongVanBan(r.text), truy_cap: r.meta.truy_cap });
      // Văn bản cấp dưới (HĐND, UBND) không sửa, bãi bỏ hay thay thế được văn bản cấp trên: mọi chỗ nhắc chỉ là dẫn chiếu.
      if (capDiaPhuong(soMoi) && !capDiaPhuong(so)) sk = sk.map(k => ({ ...k, loai: "dan_chieu" as LoaiSuKien, toan_bo: false }));
      daDoc.push({ so_hieu: soMoi, url: r.meta.url, so_cho_nhac: sk.length, ...(r.meta.complete ? {} : { loi: "PDF scan chưa OCR hết: gọi lại để đọc tiếp" }) });
      suKien.push(...sk);
    } catch (e) { daDoc.push({ so_hieu: c.so_hieu, loi: e instanceof Error ? e.message : String(e) }); }
  }
  // 3. Kết luận tại ngày áp dụng, rồi cập nhật kho.
  const daDocLai = daDoc.filter(d => !d.loi && d.so_cho_nhac !== undefined).map(d => d.so_hieu);
  const muc = { hieu_luc_tu: hieuLucTu, su_kien: [...(cu?.su_kien ?? []).filter(k => !daDocLai.some(v => khopSoHieu(v, k.van_ban) || khopSoHieu(k.van_ban, v)) && !suKien.some(x => khopSoHieu(x.van_ban, k.van_ban) && x.dieu === k.dieu && x.khoan === k.khoan)), ...suKien] };
  const tai = trangThaiTai(muc, ngay);
  const { muc: luu, doi } = await hopNhatKho(root, { so_hieu: goc?.meta.so_hieu ?? so, ten: goc?.meta.tieu_de, ban_hanh: banHanh, hieu_luc_tu: hieuLucTu, url: goc?.meta.url, su_kien: suKien, tinh_trang_nguon: goc?.meta.tinh_trang, doc_lai: daDoc.filter(d => !d.loi && d.so_cho_nhac !== undefined).map(d => d.so_hieu) }, deps);
  const pl = phanLoai3();
  const theoLoai = (l: LoaiSuKien[]) => muc.su_kien.filter(k => l.includes(k.loai));
  const thayThe = theoLoai(LOAI_HET), suaDoi = theoLoai(["sua_doi"]), chuyenTiep = theoLoai(["chuyen_tiep"]);
  const coNguyenVan = (k: SuKien) => k.chinh_thong && k.nguyen_van.length > 20;
  if (tai.trang_thai === "het_hieu_luc") {
    const k = tai.can_cu[0];
    (coNguyenVan(k) ? pl["ĐÃ CHỐT"] : pl["CHƯA CHỐT"]).push(`${so} hết hiệu lực từ ${k.tu_ngay ?? "?"} theo ${moTa(k)}${coNguyenVan(k) ? "" : " (nguồn phụ hoặc thiếu nguyên văn: đọc lại từ nguồn chính thống)"}.`);
  } else if (tai.trang_thai === "chua_hieu_luc") pl["ĐÃ CHỐT"].push(`${so} chưa có hiệu lực tại ${ngay} (hiệu lực từ ${hieuLucTu}).`);
  else if (tai.trang_thai === "het_mot_phan") pl["CHƯA CHỐT"].push(`${so} còn hiệu lực nhưng đã bị sửa/bãi bỏ một phần: ${tai.can_cu.map(moTa).join("; ")}. Điều sắp dẫn phải kiểm còn nguyên không; dùng văn bản hợp nhất mới nhất nếu có.`);
  else if (/còn hiệu lực/iu.test(goc?.meta.tinh_trang ?? "") && goc && nguonCua(goc.meta.url).chinh_thong) pl["ĐÃ CHỐT"].push(`${so} còn hiệu lực theo ${nguonCua(goc.meta.url).ten} ("${goc.meta.tinh_trang}") và không thấy văn bản thay thế.`);
  else pl["CHƯA RÕ"].push(`Không thấy văn bản nào thay thế, bãi bỏ hay sửa đổi ${so} trong ${chon.length} văn bản đã đọc: coi là còn hiệu lực nhưng CHƯA CHỐT. Nếu biết văn bản mới, gọi lại với van_ban_moi.`);
  for (const k of chuyenTiep) pl["CHƯA CHỐT"].push(`Chuyển tiếp: ${moTa(k)} vẫn cho áp ${so} trong trường hợp nêu tại nguyên văn; kiểm việc đang xét có thuộc trường hợp đó không.`);
  if (luu.chua_ro) pl["CHƯA RÕ"].push(luu.chua_ro);
  for (const d of daDoc.filter(d => d.loi)) pl["CHƯA RÕ"].push(`Chưa đọc được ${d.so_hieu}: ${d.loi}`);
  const out: Record<string, unknown> = {
    so_hieu: goc?.meta.so_hieu ?? so, ten: goc?.meta.tieu_de ?? cu?.ten ?? null, ngay_ap_dung: ngay,
    trang_thai: tai.trang_thai, hieu_luc_tu: hieuLucTu, ban_hanh: banHanh, het_tu: tai.het_tu,
    ...(goc?.meta.tinh_trang ? { tinh_trang_nguon: goc.meta.tinh_trang } : {}), url: goc?.meta.url ?? cu?.url ?? null,
    thay_the_bai_bo: thayThe.map(gon), sua_doi: suaDoi.map(gon), chuyen_tiep: chuyenTiep.map(gon),
    phan_loai: pl, da_doc: daDoc, ...(doi ? { kho: `đổi ${doi.tu ?? "(mới)"} → ${doi.thanh}` } : { kho: `trạng thái kho: ${luu.trang_thai}` }),
    ...(ghiChu.length ? { ghi_chu: ghiChu } : {}),
    nhac: "Trích dẫn trong văn bản phải lấy nguyên văn ở đây hoặc qua luat_trich. ĐÃ CHỐT chỉ khi có nguyên văn + URL nguồn chính thống.",
  };
  if (input.dia_ban) {
    out.dia_ban = diaDanh({ ten: input.dia_ban, ngay }, root);
    if (/HĐND|HDND|UBND/iu.test(so)) (out.ghi_chu as string[] | undefined ?? (out.ghi_chu = []) as string[]).push("Văn bản địa phương: nếu tỉnh cũ đã sáp nhập, kiểm văn bản của tỉnh mới đã thay hay bãi bỏ chưa (luat_tim 'bãi bỏ <số hiệu>' kèm tên tỉnh mới).");
  }
  return out;
}
const gon = (k: SuKien) => ({ loai: k.loai, toan_bo: k.toan_bo, van_ban: k.van_ban, tu_ngay: k.tu_ngay, dieu: k.dieu, khoan: k.khoan, tieu_de_dieu: k.tieu_de_dieu, nguyen_van: k.nguyen_van.slice(0, 1500), url: k.url, chinh_thong: k.chinh_thong });

// ---------- luat_trich ----------

const DUNG = new Set("cua theo quy dinh nay cac nhung duoc voi cho trong tai khoan dieu diem nghi dinh thong tu luat so ngay thang nam ve va la mot co khi doi neu thi da se bi phai can cu viec tu den nhu tren duoi sau truoc ban hanh van ban".split(" "));
function cumTu(s: string): string[] {
  const am = boDau(s).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w && !/^\d+$/.test(w));
  const out: string[] = [];
  for (let i = 0; i + 1 < am.length; i++) if (!(DUNG.has(am[i]) && DUNG.has(am[i + 1]))) out.push(`${am[i]} ${am[i + 1]}`);
  return [...new Set(out)];
}
/** Phần cụm hai âm tiết của câu dẫn có mặt trong Điều được dẫn (0..1), cùng các cụm khớp. */
export function doKhop(noiDung: string, dieuText: string): { ty_le: number; cum_khop: string[]; cum_thieu: string[] } {
  const cum = cumTu(noiDung);
  if (!cum.length) return { ty_le: 1, cum_khop: [], cum_thieu: [] };
  const hay = ` ${boDau(dieuText).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ")} `;
  const khop = cum.filter(c => hay.includes(` ${c} `));
  return { ty_le: Math.round((khop.length / cum.length) * 100) / 100, cum_khop: khop.slice(0, 12), cum_thieu: cum.filter(c => !khop.includes(c)).slice(0, 12) };
}

/** Điều có nội dung khớp nhất với câu dẫn (bỏ các Điều được trích lại trùng số). */
export function dieuKhopNhat(text: string, cau: string): { dieu: string; tieu_de: string; ty_le: number } | null {
  const heads = [...text.matchAll(/^[ \t]*Điều\s+(\d+[a-zđ]?)\s*[.:][^\n]*/gmu)].slice(0, 400);
  let best: { dieu: string; tieu_de: string; ty_le: number } | null = null;
  const seen = new Set<string>();
  for (const h of heads) {
    if (seen.has(h[1])) continue;
    seen.add(h[1]);
    const d = catDieu(text, h[1]) as any;
    if (!d) continue;
    const k = doKhop(cau, d.nguyen_van);
    if (!best || k.ty_le > best.ty_le) best = { dieu: h[1], tieu_de: d.tieu_de, ty_le: k.ty_le };
  }
  return best;
}

export async function luatTrich(input: { so_hieu?: string; url?: string; dieu: string | number; khoan?: string | number; diem?: string; noi_dung?: string; lam_moi?: boolean }, deps: LuatDeps) {
  if (input.dieu == null) throw new Error("Cần dieu.");
  const { text, head } = await moVanBan(input, deps);
  const trich = catDieu(text, input.dieu, input.khoan, input.diem) as any;
  if (!trich) return { ...head, loi: `Không có Điều ${input.dieu} trong văn bản này: số điều đang dẫn có thể sai.`, phan_loai: { "ĐÃ CHỐT": [`${head.so_hieu ?? input.so_hieu} không có Điều ${input.dieu}.`], "CHƯA CHỐT": [], "CHƯA RÕ": [] } };
  const out: Record<string, unknown> = { so_hieu: head.so_hieu, url: head.url, nguon: head.nguon, chinh_thong: head.chinh_thong, truy_cap: head.truy_cap, trich };
  if (input.noi_dung) {
    const toanDieu = (catDieu(text, input.dieu) as any)?.nguyen_van ?? "";
    const k = doKhop(input.noi_dung, toanDieu);
    const muc = k.ty_le >= 0.5 ? "khop" : k.ty_le >= 0.25 ? "can_xem" : "khong_khop";
    out.kiem = { ket_qua: muc, ...k, tieu_de: trich.tieu_de,
      ghi_chu: muc === "khop" ? "Nội dung đang dẫn có trong Điều này." : muc === "can_xem" ? "Khớp một phần: đọc tiêu đề và nguyên văn để quyết." : "Nội dung đang dẫn gần như không có trong Điều này: nhiều khả năng dẫn sai số điều; tìm đúng điều bằng luat_doc tim." };
  }
  if (trich.loi) out.loi = trich.loi;
  return out;
}

// ---------- luat_kiem_dan_chieu ----------

export type ChoDan = { vi_tri: number; doan: string; so_hieu: string; day_du: boolean; dieu: string | null; khoan: string | null; diem: string | null; ngay_ghi: string | null; loai_vb: string | null; ngu_canh: string };
const RE_DAN = /(?:(?:điểm\s+([a-zđ])\s*,?\s*)?(?:khoản\s+(\d+)\s*,?\s*)?Điều\s+(\d+[a-zđ]?)\s*,?\s+(?:của\s+|tại\s+)?)?((?:Bộ\s+luật|Luật|Pháp\s+lệnh|Nghị\s+quyết|Nghị\s+định|Thông\s+tư(?:\s+liên\s+tịch)?|Quyết\s+định|Chỉ\s+thị|NĐ|TT|QĐ|NQ)\s+(?:số\s+)?)?(\d{1,4}\/\d{4}(?:\/[A-ZĐ][A-ZĐ0-9]*(?:-[A-ZĐ0-9]+)*)?)(?:\s*(?:,\s*)?(?:ngày|ký ngày|kí ngày)\s+(\d{1,2}\s*(?:tháng|\/)\s*\d{1,2}\s*(?:năm|\/)\s*\d{4}))?/gu;

export function timChoDan(text: string): ChoDan[] {
  const out: ChoDan[] = [];
  for (const m of text.matchAll(RE_DAN)) {
    const so = m[5];
    const day_du = so.split("/").length >= 3;
    // Số dạng "12/2025" đứng trơ (không có loại văn bản phía trước) thường là ngày tháng, bỏ.
    if (!day_du && !m[4]) continue;
    const at = m.index!;
    const ls = text.lastIndexOf("\n", at) + 1, le = (() => { const e = text.indexOf("\n", at); return e < 0 ? text.length : e; })();
    out.push({
      vi_tri: at, doan: text.slice(ls, le).trim().slice(0, 300), so_hieu: so, day_du, dieu: m[3] ?? null, khoan: m[2] ?? null, diem: m[1] ?? null,
      ngay_ghi: m[6] ? ngayTrong(m[6]) : null, loai_vb: m[4]?.trim().replace(/\s+số$/u, "") ?? null, ngu_canh: text.slice(Math.max(ls, at), Math.min(le, at + 260)),
    });
  }
  return out;
}

async function docChu(path: string): Promise<string> {
  const ext = extname(path).toLowerCase();
  if (ext === ".docx") return String((await mammoth.extractRawText({ path })).value ?? "").normalize("NFC").replace(/\r\n?/g, "\n");
  if ([".txt", ".md"].includes(ext)) return (await readFile(path, "utf8")).normalize("NFC");
  throw new Error("Chỉ đọc .docx, .txt, .md.");
}

export type KiemDanChieuInput = { path: string; ngay_ky?: string; doi_chieu_nguon?: boolean; kiem_hieu_luc?: boolean; toi_da?: number };
type Loi = { loai: string; muc: "ĐÃ CHỐT" | "CHƯA CHỐT" | "CHƯA RÕ"; so_hieu?: string; doan?: string; noi_dung: string; de_xuat?: string; nguon?: string };

export async function luatKiemDanChieu(input: KiemDanChieuInput, deps: LuatDeps, root = luatKhoRoot(deps.cacheDir)) {
  const text = await docChu(input.path);
  const ngayKy = ngayChuan(input.ngay_ky) ?? ngayIso(NGAY.exec(text.slice(0, 3000))) ?? null;
  const cho = timChoDan(text);
  const loi: Loi[] = [];
  const kho = await docKho(root);
  // Luật gốc hay ghi sai tên/ngày.
  for (const g of LUAT_GOC) {
    for (const m of text.matchAll(new RegExp(g.khop.source, "giu"))) {
      const at = m.index!;
      const sau = text.slice(at, at + 220);
      const doan = sau.split("\n")[0].slice(0, 200);
      if (g.so_hieu === "91/2015/QH13" && !/^bộ/iu.test(m[0])) loi.push({ loai: "sai_ten_luat", muc: "ĐÃ CHỐT", doan, noi_dung: `Ghi "${m[0]}"; tên đúng là Bộ luật Dân sự (${g.so_hieu}).`, de_xuat: `Bộ luật Dân sự số ${g.so_hieu} ngày 24 tháng 11 năm 2015` });
      const dm = /^[^\n;]{0,120}?(?:ngày|kí ngày|ký ngày|thông qua ngày)\s+(\d{1,2}\s*(?:tháng|\/)\s*\d{1,2}\s*(?:năm|\/)\s*\d{4})/iu.exec(sau);
      const ghi = dm ? ngayTrong(dm[1]) : null;
      const soTrong = timSoHieu(doan);
      if (ghi && ghi !== g.ngay_thong_qua && (!soTrong || khopSoHieu(g.so_hieu, soTrong))) {
        loi.push({ loai: "sai_ngay_ban_hanh", muc: "ĐÃ CHỐT", so_hieu: g.so_hieu, doan, noi_dung: `${g.ten} ${g.so_hieu} thông qua ngày ${g.ngay_thong_qua}, văn bản ghi ${ghi}.`, de_xuat: `${g.ten} số ${g.so_hieu} ngày ${g.ngay_thong_qua.split("-").reverse().join("/")}` });
      }
      if (soTrong && !khopSoHieu(g.so_hieu, soTrong) && /\/QH\d+$/.test(soTrong)) {
        loi.push({ loai: "dan_luat_cu", muc: "CHƯA CHỐT", so_hieu: soTrong, doan, noi_dung: `${g.ten} hiện hành là ${g.so_hieu}; văn bản dẫn ${soTrong}.`, de_xuat: "Kiểm bằng luat_hieu_luc; nếu đã bị thay thì đổi sang luật hiện hành." });
      }
      if (g.ghi_chu && g.so_hieu === "36/2005/QH11" && /CCCD|CMND|căn cước|chứng minh nhân dân/iu.test(text)) {
        loi.push({ loai: "kiem_chu_the", muc: "CHƯA CHỐT", doan, noi_dung: `Văn bản dẫn Luật Thương mại và có bên là cá nhân (CCCD). ${g.ghi_chu}`, de_xuat: "Hỏi: bên cá nhân có đăng ký kinh doanh không? Nếu không, bỏ Luật Thương mại." });
      }
    }
  }
  // Từng chỗ dẫn văn bản có số hiệu.
  const theoSo = new Map<string, ChoDan[]>();
  for (const c of cho) {
    const k = khoKey(c.so_hieu);
    theoSo.set(k, [...(theoSo.get(k) ?? []), c]);
    if (!c.day_du) loi.push({ loai: "so_hieu_thieu", muc: "CHƯA CHỐT", so_hieu: c.so_hieu, doan: c.doan, noi_dung: `Ghi "${c.loai_vb ?? ""} ${c.so_hieu}" thiếu ký hiệu cơ quan.`, de_xuat: "Ghi đủ số/năm/ký hiệu (tra luat_tim)." });
    const kh = c.day_du ? kiemKyHieu(c.so_hieu, root) : null;
    if (kh) loi.push({ loai: "ky_hieu_co_quan", muc: kh.chac ? "ĐÃ CHỐT" : "CHƯA CHỐT", so_hieu: c.so_hieu, doan: c.doan, noi_dung: `Ký hiệu ${kh.ky_hieu} (${kh.ten_cu}) không còn dùng từ ${kh.doi_tu}${kh.chac ? "" : "; văn bản cùng năm đổi tên, có thể ký trước ngày đổi"}.`, de_xuat: kh.ky_hieu_moi ? `Kiểm lại số hiệu: có thể là ${c.so_hieu.replace(new RegExp(`${kh.ky_hieu}$`, "u"), kh.ky_hieu_moi)}` : undefined, nguon: kh.can_cu });
    const muc = kho.van_ban[k];
    if (muc && ngayKy) {
      const t = trangThaiTai(muc, ngayKy);
      if (t.trang_thai === "het_hieu_luc") {
        const ct = muc.su_kien.filter(x => x.loai === "chuyen_tiep");
        loi.push({ loai: "het_hieu_luc_tai_ngay_ky", muc: ct.length ? "CHƯA CHỐT" : "ĐÃ CHỐT", so_hieu: c.so_hieu, doan: c.doan,
          noi_dung: `${c.so_hieu} hết hiệu lực từ ${t.het_tu} (theo ${t.can_cu.map(moTa).join(", ")}), văn bản ký ${ngayKy}.${ct.length ? ` Có chuyển tiếp: ${ct.map(moTa).join(", ")} - kiểm việc này có thuộc trường hợp chuyển tiếp không.` : ""}`,
          de_xuat: `Đổi căn cứ sang ${t.can_cu[0]?.van_ban ?? "văn bản thay thế"}${ct.length ? " hoặc ghi rõ căn cứ chuyển tiếp" : ""}.`, nguon: t.can_cu[0]?.url });
      } else if (t.trang_thai === "chua_hieu_luc") loi.push({ loai: "chua_hieu_luc_tai_ngay_ky", muc: "ĐÃ CHỐT", so_hieu: c.so_hieu, doan: c.doan, noi_dung: `${c.so_hieu} hiệu lực từ ${muc.hieu_luc_tu}, văn bản ký ${ngayKy}.` });
    }
  }
  // Đối chiếu nguồn: ngày ban hành, số điều, hiệu lực.
  const nguon: Array<Record<string, unknown>> = [];
  if (input.doi_chieu_nguon !== false) {
    const ds = [...theoSo.entries()].filter(([, cs]) => cs[0].day_du).slice(0, Math.min(20, Math.max(1, input.toi_da ?? 10)));
    let hl = 0;
    for (const [k, cs] of ds) {
      const so = cs[0].so_hieu;
      try {
        const r = await moVanBan({ so_hieu: so }, { ...deps, ocrBudgetMs: deps.ocrBudgetMs ?? 40_000 });
        if (!khopSoHieu(so, r.meta.so_hieu)) { loi.push({ loai: "khong_tim_thay", muc: "CHƯA RÕ", so_hieu: so, noi_dung: `Nguồn tìm được mang số ${r.meta.so_hieu ?? "?"}, không khớp ${so}: số hiệu có thể sai.`, nguon: r.meta.url }); continue; }
        const banHanh = r.meta.ban_hanh ?? ngayBanHanhTrongVanBan(r.text);
        nguon.push({ so_hieu: so, ten: r.meta.tieu_de, ban_hanh: banHanh, url: r.meta.url, chinh_thong: nguonCua(r.meta.url).chinh_thong });
        for (const c of cs) {
          if (c.ngay_ghi && banHanh && c.ngay_ghi !== banHanh) loi.push({ loai: "sai_ngay_ban_hanh", muc: nguonCua(r.meta.url).chinh_thong ? "ĐÃ CHỐT" : "CHƯA CHỐT", so_hieu: so, doan: c.doan, noi_dung: `${so} ban hành ${banHanh}, văn bản ghi ${c.ngay_ghi}.`, nguon: r.meta.url });
          if (c.dieu) {
            const d = catDieu(r.text, c.dieu) as any;
            if (!d) { loi.push({ loai: "khong_co_dieu", muc: "ĐÃ CHỐT", so_hieu: so, doan: c.doan, noi_dung: `${so} không có Điều ${c.dieu}.`, nguon: r.meta.url }); continue; }
            const cau = c.doan.replace(c.so_hieu, " ");
            const k2 = doKhop(cau, d.nguyen_van);
            const tot = dieuKhopNhat(r.text, cau);
            nguon.push({ so_hieu: so, dieu: c.dieu, tieu_de: d.tieu_de, ty_le_khop: k2.ty_le, ...(tot && tot.dieu !== String(c.dieu) ? { dieu_khop_nhat: tot.dieu, ty_le_dieu_khop_nhat: tot.ty_le } : {}) });
            const xa = tot && tot.dieu !== String(c.dieu) && tot.ty_le - k2.ty_le >= 0.15;
            if (cumTu(cau).length >= 3 && (k2.ty_le < 0.25 || xa)) loi.push({ loai: "nghi_sai_dieu", muc: "CHƯA CHỐT", so_hieu: so, doan: c.doan,
              noi_dung: `Câu dẫn Điều ${c.dieu} ("${d.tieu_de}", khớp ${k2.ty_le})${xa ? ` nhưng nội dung câu khớp hơn với "${tot!.tieu_de}" (khớp ${tot!.ty_le})` : " nhưng nội dung câu gần như không có trong điều này"}.`,
              de_xuat: xa ? `Kiểm lại: có thể phải là Điều ${tot!.dieu}. Trích nguyên văn bằng luat_trich trước khi sửa.` : "Đọc lại: luat_doc tim:'<cụm chính của câu>' để thấy đúng điều.", nguon: r.meta.url });
            if (c.khoan && !(catDieu(r.text, c.dieu, c.khoan) as any)?.nguyen_van) loi.push({ loai: "khong_co_khoan", muc: "ĐÃ CHỐT", so_hieu: so, doan: c.doan, noi_dung: `Điều ${c.dieu} ${so} không có khoản ${c.khoan}.`, nguon: r.meta.url });
          }
        }
        if (input.kiem_hieu_luc && ngayKy && hl < 6) {
          hl++;
          const h: any = await luatHieuLuc({ so_hieu: so, ngay_ap_dung: ngayKy, toi_da_doc: 3 }, deps, root);
          if (h.trang_thai === "het_hieu_luc" && !loi.some(l => l.loai === "het_hieu_luc_tai_ngay_ky" && l.so_hieu === so)) {
            const ct = (h.chuyen_tiep ?? []) as SuKien[];
            loi.push({ loai: "het_hieu_luc_tai_ngay_ky", muc: ct.length ? "CHƯA CHỐT" : (h.phan_loai["ĐÃ CHỐT"].length ? "ĐÃ CHỐT" : "CHƯA CHỐT"), so_hieu: so, doan: cs[0].doan, noi_dung: `${so} hết hiệu lực từ ${h.het_tu} (văn bản ký ${ngayKy}).${ct.length ? ` Có chuyển tiếp: ${ct.map(moTa).join(", ")}.` : ""}`, nguon: h.thay_the_bai_bo?.[0]?.url });
          }
        }
      } catch (e) { loi.push({ loai: "khong_doc_duoc", muc: "CHƯA RÕ", so_hieu: so, noi_dung: `Không đọc được ${so}: ${e instanceof Error ? e.message : e}` }); }
    }
  }
  // Cùng một đoạn dẫn một văn bản hai lần (vd "NĐ 27 ...; NĐ 38 sửa đổi NĐ 27"): chỉ báo một lần.
  const daBao = new Set<string>();
  for (let i = loi.length - 1; i >= 0; i--) {
    const k = `${loi[i].loai}|${khoKey(loi[i].so_hieu ?? "")}|${loi[i].doan ?? ""}|${loi[i].noi_dung}`;
    if (daBao.has(k)) loi.splice(i, 1); else daBao.add(k);
  }
  const pl = phanLoai3();
  for (const l of loi) pl[l.muc].push(`[${l.loai}] ${l.noi_dung}`);
  return {
    path: input.path, ngay_ky: ngayKy, ...(ngayKy ? {} : { canh_bao: "Không tìm được ngày ký: truyền ngay_ky để kiểm hiệu lực tại ngày ký." }),
    so_cho_dan: cho.length, van_ban: [...theoSo.values()].map(cs => ({ so_hieu: cs[0].so_hieu, so_lan: cs.length, dieu: [...new Set(cs.map(c => c.dieu).filter(Boolean))] })),
    loi, phan_loai: pl, ...(nguon.length ? { doi_chieu: nguon } : {}),
    nhac: "Mỗi điều sẽ giữ trong văn bản phải trích nguyên văn bằng luat_trich. Không tự sửa tệp: đề xuất sửa bằng docx_doi_chieu.",
  };
}

// ---------- Kho: cập nhật, trạng thái, ảnh hưởng, lịch ----------

export const CHU_DE_MAC_DINH = [
  "hợp tác xã", "chương trình mục tiêu quốc gia dân tộc thiểu số", "giảm nghèo bền vững", "nông thôn mới", "nông nghiệp chăn nuôi ong",
  "thuế giá trị gia tăng", "thuế thu nhập doanh nghiệp", "thuế thu nhập cá nhân", "hóa đơn điện tử", "an toàn thực phẩm", "OCOP",
  "đất đai", "xây dựng", "bảo hiểm xã hội", "tín dụng chính sách", "Bắc Ninh",
];
export type CauHinhRaSoat = { chu_de: string[]; thu_muc_htx: string[]; toi_da_moi: number; toi_da_kiem: number };
export async function docCauHinh(root: string): Promise<CauHinhRaSoat> {
  const p = join(root, "chu_de.json");
  let v: any = null;
  if (existsSync(p)) v = JSON.parse(await readFile(p, "utf8"));
  else {
    await mkdir(root, { recursive: true });
    v = { chu_de: CHU_DE_MAC_DINH, thu_muc_htx: [], toi_da_moi: 15, toi_da_kiem: 12, ghi_chu: "Đức thêm/bớt chủ đề và thư mục hồ sơ HTX (để quét tệp Word dẫn văn bản hết hiệu lực) ở đây." };
    await writeFile(p, JSON.stringify(v, null, 1), "utf8");
  }
  return { chu_de: Array.isArray(v?.chu_de) && v.chu_de.length ? v.chu_de : CHU_DE_MAC_DINH, thu_muc_htx: Array.isArray(v?.thu_muc_htx) ? v.thu_muc_htx : [], toi_da_moi: Number(v?.toi_da_moi) || 15, toi_da_kiem: Number(v?.toi_da_kiem) || 12 };
}

type Job = { id: string; che_do: string; bat_dau: string; xong?: string; trang_thai: "dang_chay" | "xong" | "loi"; buoc: string; ket_qua?: any; loi?: string };
const JOBS = new Map<string, Job>();
let dangChay: string | null = null;

export type CapNhatInput = { che_do?: "moi" | "hieu_luc" | "anh_huong" | "day_du"; tu_ngay?: string; chu_de?: string[]; toi_da?: number; cho?: boolean };

/** Chạy nền một lượt rà; trả job_id ngay (cho:true thì chờ xong, dùng trong thử nghiệm). */
export async function luatKhoCapNhat(input: CapNhatInput, deps: LuatDeps, root = luatKhoRoot(deps.cacheDir), extra?: { soLoi?: (dong: string) => Promise<void>; nghiMs?: number }) {
  if (dangChay && JOBS.get(dangChay)?.trang_thai === "dang_chay") return { job_id: dangChay, da_co: true, note: "Đang có một lượt rà chạy; xem bằng luat_kho_trang_thai({job_id})." };
  const che_do = input.che_do ?? "moi";
  const job: Job = { id: `ra-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`, che_do, bat_dau: isoNow(deps), trang_thai: "dang_chay", buoc: "bắt đầu" };
  JOBS.set(job.id, job); dangChay = job.id;
  const run = raSoat(job, input, deps, root, extra).then(r => { job.ket_qua = r; job.trang_thai = "xong"; }, e => { job.loi = e instanceof Error ? e.message : String(e); job.trang_thai = "loi"; })
    .finally(() => { job.xong = isoNow(deps); if (dangChay === job.id) dangChay = null; });
  if (input.cho) { await run; return { job_id: job.id, trang_thai: job.trang_thai, ...(job.loi ? { loi: job.loi } : {}), ket_qua: job.ket_qua }; }
  return { job_id: job.id, trang_thai: job.trang_thai, note: "Chạy nền; xem bằng luat_kho_trang_thai({job_id})." };
}

async function raSoat(job: Job, input: CapNhatInput, deps: LuatDeps, root: string, extra?: { soLoi?: (dong: string) => Promise<void>; nghiMs?: number }) {
  const cfg = await docCauHinh(root);
  const che = job.che_do;
  const today = homNay(deps);
  const nghi = (ms = extra?.nghiMs ?? 5000) => new Promise(r => setTimeout(r, ms));
  const loiChay: string[] = [];
  const ghiLoi = async (s: string) => { loiChay.push(s); await extra?.soLoi?.(`- ${isoNow(deps)} | luat_kho_cap_nhat (${che}) | ${s}`).catch(() => undefined); };
  const moi: Array<{ so_hieu: string; ten?: string; hieu_luc_tu?: string | null; chu_de: string }> = [];
  const doiTrangThai: Array<{ so_hieu: string; tu: string | null; thanh: string; can_cu?: string; url?: string; chuyen_tiep?: string[] }> = [];
  const sapHet: Array<{ so_hieu: string; het_tu: string }> = [];
  let kho = await docKho(root);
  // 1. Văn bản mới theo chủ đề.
  if (che === "moi" || che === "day_du") {
    const tuNam = Number((ngayChuan(input.tu_ngay) ?? kho.lan_chay?.moi ?? today).slice(0, 4));
    const toiDa = Math.max(1, input.toi_da ?? cfg.toi_da_moi);
    for (const cd of input.chu_de ?? cfg.chu_de) {
      if (moi.length >= toiDa) break;
      job.buoc = `tìm văn bản mới: ${cd}`;
      let kq: Awaited<ReturnType<typeof luatTim>>;
      try { kq = await luatTim({ query: `${cd} văn bản mới ban hành ${tuNam}`, max_results: 10 }, deps); }
      catch (e) { await ghiLoi(`tìm "${cd}": ${e instanceof Error ? e.message : e}`); if (/robot|captcha/iu.test(String(e))) break; continue; }
      for (const h of kq.ket_qua) {
        if (moi.length >= toiDa || !h.so_hieu || !h.chinh_thong) continue;
        const nam = Number(/\/(\d{4})\//.exec(h.so_hieu)?.[1] ?? 0);
        if (nam < tuNam || kho.van_ban[khoKey(h.so_hieu)] || moi.some(x => khopSoHieu(x.so_hieu, h.so_hieu!))) continue;
        await nghi();
        try {
          const r = await moVanBan({ url: h.url }, { ...deps, ocrBudgetMs: 60_000 });
          const so = r.meta.so_hieu && khopSoHieu(h.so_hieu, r.meta.so_hieu) ? r.meta.so_hieu : h.so_hieu;
          const hl = r.meta.hieu_luc ?? ngayHieuLucTrongVanBan(r.text);
          await hopNhatKho(root, { so_hieu: so, ten: r.meta.tieu_de || h.tieu_de, ban_hanh: r.meta.ban_hanh ?? ngayBanHanhTrongVanBan(r.text), hieu_luc_tu: hl, url: r.meta.url, su_kien: [], chu_de: [cd] }, deps);
          moi.push({ so_hieu: so, ten: r.meta.tieu_de || h.tieu_de, hieu_luc_tu: hl, chu_de: cd });
          // Văn bản mới nhắc văn bản cũ nào: cập nhật văn bản cũ đó.
          const nhac = new Set([...r.text.matchAll(/\d{1,4}\/\d{4}\/[A-ZĐ][A-ZĐ0-9]*(?:-[A-ZĐ0-9]+)*/gu)].map(m => m[0]).filter(s => !khopSoHieu(so, s)));
          for (const cuSo of nhac) {
            const sk = phanTichNhac(r.text, cuSo, { so_hieu: so, url: r.meta.url, chinh_thong: nguonCua(r.meta.url).chinh_thong, hieu_luc: hl, truy_cap: r.meta.truy_cap }).filter(k => k.loai !== "dan_chieu");
            if (!sk.length) continue;
            const { muc, doi } = await hopNhatKho(root, { so_hieu: cuSo, su_kien: sk }, deps);
            if (doi && doi.tu !== doi.thanh) doiTrangThai.push({ so_hieu: muc.so_hieu, tu: doi.tu, thanh: doi.thanh, can_cu: doi.can_cu[0] ? moTa(doi.can_cu[0]) : undefined, url: doi.can_cu[0]?.url, chuyen_tiep: muc.su_kien.filter(k => k.loai === "chuyen_tiep").map(moTa) });
          }
        } catch (e) { await ghiLoi(`đọc ${h.so_hieu}: ${e instanceof Error ? e.message : e}`); }
      }
    }
    kho = await docKho(root);
    kho.lan_chay = { ...(kho.lan_chay ?? {}), moi: today };
    await ghiKho(root, kho, deps);
  }
  // 2. Kiểm lại hiệu lực các văn bản trong kho.
  if (che === "hieu_luc" || che === "day_du") {
    kho = await docKho(root);
    const tuoi = (iso?: string) => iso ? (Date.parse(today) - Date.parse(iso.slice(0, 10))) / 86_400_000 : 9e9;
    const can = Object.values(kho.van_ban).filter(m => !m.luu_tru && m.trang_thai !== "het_hieu_luc" && (che === "day_du" || tuoi(m.kiem_luc) >= 6))
      .sort((a, b) => tuoi(b.kiem_luc) - tuoi(a.kiem_luc)).slice(0, Math.max(1, input.toi_da ?? cfg.toi_da_kiem));
    for (const m of can) {
      job.buoc = `kiểm hiệu lực ${m.so_hieu}`;
      await nghi();
      const truoc = m.trang_thai;
      try {
        const h: any = await luatHieuLuc({ so_hieu: m.so_hieu, toi_da_doc: 3 }, deps, root);
        if (h.trang_thai !== truoc) doiTrangThai.push({ so_hieu: m.so_hieu, tu: truoc, thanh: h.trang_thai, can_cu: h.thay_the_bai_bo?.[0] ? `${h.thay_the_bai_bo[0].van_ban} Điều ${h.thay_the_bai_bo[0].dieu}` : undefined, url: h.thay_the_bai_bo?.[0]?.url, chuyen_tiep: (h.chuyen_tiep ?? []).map((k: SuKien) => moTa(k)) });
      } catch (e) { await ghiLoi(`kiểm ${m.so_hieu}: ${e instanceof Error ? e.message : e}`); if (/robot|captcha/iu.test(String(e))) break; }
    }
    kho = await docKho(root);
    for (const m of Object.values(kho.van_ban)) {
      const sap = m.su_kien.filter(k => LOAI_HET.includes(k.loai) && k.toan_bo && k.tu_ngay && k.tu_ngay > today && tuoi(k.tu_ngay) >= -60);
      if (sap.length) sapHet.push({ so_hieu: m.so_hieu, het_tu: sap[0].tu_ngay! });
    }
    // Hết hiệu lực quá 5 năm, không còn văn bản nào giữ lại bằng chuyển tiếp: chuyển lưu trữ (vẫn tra được).
    const giu = new Set(Object.values(kho.van_ban).flatMap(m => m.su_kien.filter(k => k.loai === "chuyen_tiep").map(() => khoKey(m.so_hieu))));
    for (const m of Object.values(kho.van_ban)) if (m.trang_thai === "het_hieu_luc" && m.het_tu && tuoi(m.het_tu) > 5 * 365 && !giu.has(khoKey(m.so_hieu))) m.luu_tru = true;
    kho.lan_chay = { ...(kho.lan_chay ?? {}), hieu_luc: today };
    await ghiKho(root, kho, deps);
  }
  // 3. Tệp Word của HTX dẫn văn bản đã hết hiệu lực.
  let anhHuong: any = null;
  if ((che === "anh_huong" || che === "day_du" || doiTrangThai.length) && cfg.thu_muc_htx.length) {
    job.buoc = "quét tệp Word bị ảnh hưởng";
    anhHuong = await luatKhoAnhHuong({ thu_muc: cfg.thu_muc_htx, ...(che === "anh_huong" || che === "day_du" ? {} : { so_hieu: doiTrangThai.map(d => d.so_hieu) }) }, deps, root).catch(async e => { await ghiLoi(`quét tệp: ${e instanceof Error ? e.message : e}`); return null; });
  }
  // 4. Báo cáo, chỉ khi có thay đổi.
  const coThayDoi = moi.length || doiTrangThai.length || sapHet.length || anhHuong?.tep?.length;
  let bao_cao: string | null = null;
  if (coThayDoi) {
    const pl = phanLoai3();
    for (const d of doiTrangThai) pl[d.url && /\.gov\.vn|vbpl\.vn/.test(d.url) ? "ĐÃ CHỐT" : "CHƯA CHỐT"].push(`${d.so_hieu}: ${d.tu ?? "(mới)"} → ${d.thanh}${d.can_cu ? ` theo ${d.can_cu}` : ""}.`);
    for (const m of moi) pl["CHƯA CHỐT"].push(`Văn bản mới ${m.so_hieu} (chủ đề ${m.chu_de}): đọc để xem ảnh hưởng tới HTX.`);
    for (const l of loiChay) pl["CHƯA RÕ"].push(`Lỗi khi chạy: ${l}`);
    const dong = [
      `# Rà soát kho văn bản ${today} (${che})`, "",
      "## 1. Văn bản mới liên quan HTX", ...(moi.length ? moi.map(m => `- ${m.so_hieu}: ${m.ten ?? ""}${m.hieu_luc_tu ? ` - hiệu lực từ ${m.hieu_luc_tu}` : ""} (chủ đề: ${m.chu_de})`) : ["- Không có."]), "",
      "## 2. Văn bản hết hiệu lực / sắp hết", ...(doiTrangThai.length || sapHet.length ? [
        ...doiTrangThai.map(d => `- ${d.so_hieu}: ${d.tu ?? "(mới)"} → ${d.thanh}${d.can_cu ? ` theo ${d.can_cu}` : ""}${d.url ? ` (${d.url})` : ""}${d.chuyen_tiep?.length ? `. Chuyển tiếp còn giữ: ${d.chuyen_tiep.join("; ")}` : ""}`),
        ...sapHet.map(s => `- ${s.so_hieu}: sẽ hết hiệu lực từ ${s.het_tu}`)] : ["- Không có."]), "",
      "## 3. Văn bản HTX cần sửa", ...(anhHuong?.tep?.length ? anhHuong.tep.map((t: any) => `- ${t.tep}: dẫn ${t.van_ban.map((v: any) => `${v.so_hieu} (${v.trang_thai}${v.het_tu ? ` từ ${v.het_tu}` : ""})`).join(", ")}`) : ["- Không có (hoặc chưa khai báo thư mục hồ sơ HTX trong chu_de.json)."]),
      "", "AI không tự sửa tệp của HTX: chỉ đề xuất, Đức duyệt rồi mới sửa theo kiểu đối chiếu (docx_doi_chieu).", "",
      "## Phân loại kết luận", ...(["ĐÃ CHỐT", "CHƯA CHỐT", "CHƯA RÕ"] as const).flatMap(k => [`### ${k}`, ...(pl[k].length ? pl[k].map(x => `- ${x}`) : ["- (không có)"])]),
    ];
    const dir = join(root, "bao_cao");
    await mkdir(dir, { recursive: true });
    bao_cao = join(dir, `RA_SOAT_${today}${che === "moi" ? "" : `_${che}`}.md`);
    await writeFile(bao_cao, dong.join("\n") + "\n", "utf8");
  }
  return { che_do: che, van_ban_moi: moi, doi_trang_thai: doiTrangThai, sap_het: sapHet, anh_huong: anhHuong?.tep ?? [], loi: loiChay, bao_cao };
}

export async function luatKhoTrangThai(input: { so_hieu?: string; job_id?: string; ngay?: string }, deps: Pick<LuatDeps, "now">, root: string) {
  if (input.job_id) {
    const j = JOBS.get(input.job_id);
    if (!j) return { job_id: input.job_id, trang_thai: "khong_thay", note: "Không có lượt này (harness đã khởi động lại?). Xem báo cáo trong thư mục bao_cao." };
    return { ...j };
  }
  const kho = await docKho(root);
  const today = ngayChuan(input.ngay) ?? homNay(deps);
  if (input.so_hieu) {
    const m = kho.van_ban[khoKey(input.so_hieu)] ?? Object.values(kho.van_ban).find(x => khopSoHieu(input.so_hieu!, x.so_hieu));
    if (!m) return { so_hieu: input.so_hieu, trong_kho: false, note: "Chưa có trong kho: gọi luat_hieu_luc để kiểm và đưa vào kho." };
    const nk = (await readFile(join(root, NHAT_KY), "utf8").catch(() => "")).split("\n").filter(l => l.includes(`| ${m.so_hieu} |`));
    return { ...m, trong_kho: true, tai_ngay: { ngay: today, ...trangThaiTai(m, today), can_cu: undefined }, lich_su: nk, su_kien: m.su_kien.map(gon) };
  }
  const all = Object.values(kho.van_ban);
  const dem: Record<string, number> = {};
  for (const m of all) { const k = m.luu_tru ? "luu_tru" : m.trang_thai; dem[k] = (dem[k] ?? 0) + 1; }
  const cu = all.filter(m => !m.luu_tru && (!m.kiem_luc || (Date.parse(today) - Date.parse(m.kiem_luc.slice(0, 10))) / 86_400_000 > 30)).map(m => m.so_hieu);
  return { thu_muc: root, so_van_ban: all.length, theo_trang_thai: dem, cap_nhat: kho.cap_nhat || null, lan_chay: kho.lan_chay ?? {},
    ...(cu.length ? { canh_bao_qua_30_ngay: cu.slice(0, 50), so_qua_30_ngay: cu.length } : {}), dang_chay: dangChay,
    van_ban: all.filter(m => !m.luu_tru).slice(0, 200).map(m => ({ so_hieu: m.so_hieu, trang_thai: m.trang_thai, het_tu: m.het_tu ?? null, kiem_luc: m.kiem_luc?.slice(0, 10) ?? null, ...(m.chua_ro ? { chua_ro: m.chua_ro } : {}) })) };
}

async function* tepWord(dir: string, sau = 0): AsyncGenerator<string> {
  if (sau > 6) return;
  let list: import("node:fs").Dirent[] = [];
  try { list = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const d of list) {
    const p = join(dir, d.name);
    if (d.isDirectory()) { if (!/^(?:node_modules|\.git|\$recycle\.bin|_tmp|cache|temp)$/i.test(d.name)) yield* tepWord(p, sau + 1); }
    else if (d.isFile() && /\.docx$/i.test(d.name) && !d.name.startsWith("~$")) yield p;
  }
}

export async function luatKhoAnhHuong(input: { thu_muc: string | string[]; so_hieu?: string[]; ngay?: string; toi_da_tep?: number }, deps: Pick<LuatDeps, "now">, root: string) {
  const kho = await docKho(root);
  const today = ngayChuan(input.ngay) ?? homNay(deps);
  const dirs = Array.isArray(input.thu_muc) ? input.thu_muc : [input.thu_muc];
  const loc = input.so_hieu?.length ? new Set(input.so_hieu.map(khoKey)) : null;
  const max = Math.min(2000, Math.max(1, input.toi_da_tep ?? 500));
  const tep: Array<{ tep: string; ngay_ky: string | null; van_ban: Array<{ so_hieu: string; trang_thai: string; het_tu: string | null; thay_the_boi: string[]; chuyen_tiep: string[] }> }> = [];
  let doc = 0, loi = 0;
  for (const d of dirs) {
    for await (const p of tepWord(d)) {
      if (doc >= max) break;
      doc++;
      let text = "";
      try { text = await docChu(p); } catch { loi++; continue; }
      const ngayKy = ngayIso(NGAY.exec(text.slice(0, 3000)));
      const hit = new Map<string, any>();
      for (const c of timChoDan(text)) {
        const k = khoKey(c.so_hieu);
        if (hit.has(k) || (loc && !loc.has(k))) continue;
        const m = kho.van_ban[k];
        if (!m) continue;
        const t = trangThaiTai(m, today);
        if (t.trang_thai !== "het_hieu_luc" && t.trang_thai !== "het_mot_phan" && !loc) continue;
        hit.set(k, { so_hieu: m.so_hieu, trang_thai: t.trang_thai, het_tu: t.het_tu, thay_the_boi: [...new Set(t.can_cu.map(x => x.van_ban))], chuyen_tiep: m.su_kien.filter(x => x.loai === "chuyen_tiep").map(moTa) });
      }
      if (hit.size) tep.push({ tep: p, ngay_ky: ngayKy, van_ban: [...hit.values()] });
    }
  }
  return { ngay: today, so_tep_da_doc: doc, so_tep_loi: loi, ...(doc >= max ? { canh_bao: `Dừng ở ${max} tệp: thu hẹp thư mục hoặc tăng toi_da_tep.` } : {}), tep,
    nhac: "Chỉ liệt kê. Không tự sửa tệp: đề xuất bằng docx_doi_chieu, Đức duyệt mới sửa." };
}

// ---------- Lịch Windows ----------

export const LICH = {
  ngay: { ten: "NHD Luat - ra soat hang ngay", che_do: "moi", sc: ["/sc", "DAILY", "/st", "06:00"] },
  tuan: { ten: "NHD Luat - kiem hieu luc hang tuan", che_do: "hieu_luc", sc: ["/sc", "WEEKLY", "/d", "MON", "/st", "06:30"] },
  thang: { ten: "NHD Luat - quet ho so HTX hang thang", che_do: "anh_huong", sc: ["/sc", "MONTHLY", "/d", "1", "/st", "07:00"] },
  moc: { ten: "NHD Luat - ra soat day du 01-01 va 01-07", che_do: "day_du", sc: ["/sc", "MONTHLY", "/m", "JAN,JUL", "/d", "1", "/st", "07:30"] },
} as const;

export const RUNNER = `// Tạo bởi luat_lich (harness NHD). Gọi luat_kho_cap_nhat trên harness đang chạy rồi chờ xong. Không sửa tay.
import { appendFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const che = process.argv[2] || "moi";
const log = (s) => appendFileSync(join(dirname(fileURLToPath(import.meta.url)), "lich_chay.log"), new Date().toISOString() + " " + che + " " + s + "\\n");
async function call(name, args) {
  const r = await fetch("http://127.0.0.1:39104/mcp", { method: "POST", signal: AbortSignal.timeout(120000),
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const b = await r.json();
  if (b.error || b.result?.isError) throw new Error(JSON.stringify(b.error ?? b.result.content).slice(0, 500));
  return b.result.structuredContent ?? JSON.parse(b.result.content?.[0]?.text ?? "{}");
}
try {
  const s = await call("luat_kho_cap_nhat", { che_do: che });
  log("bat dau " + s.job_id);
  for (let i = 0; i < 240; i++) {
    await new Promise(r => setTimeout(r, 30000));
    const t = await call("luat_kho_trang_thai", { job_id: s.job_id });
    if (t.trang_thai !== "dang_chay") { log(t.trang_thai + " " + JSON.stringify({ bao_cao: t.ket_qua?.bao_cao ?? null, loi: t.loi ?? t.ket_qua?.loi ?? [] })); process.exit(t.trang_thai === "xong" ? 0 : 1); }
  }
  log("qua 2 gio chua xong");
} catch (e) { log("LOI " + (e?.message || e)); process.exit(1); }
`;

function schtasks(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise(done => execFile("schtasks.exe", args, { windowsHide: true, timeout: 30_000 }, (err, stdout, stderr) =>
    done({ code: err ? Number((err as any).code ?? 1) || 1 : 0, out: `${stdout ?? ""}${stderr ?? ""}`.trim() })));
}

export async function luatLich(input: { tan_suat: "ngay" | "tuan" | "thang" | "moc" | "tat_ca" | "xem" | "xoa"; gio?: string }, root: string, run = schtasks) {
  if (process.platform !== "win32" && run === schtasks) throw new Error("Đặt lịch chỉ chạy trên Windows.");
  const runner = join(root, "luat_ra_soat.mjs");
  const keys = input.tan_suat === "tat_ca" || input.tan_suat === "xem" || input.tan_suat === "xoa" ? (Object.keys(LICH) as Array<keyof typeof LICH>) : [input.tan_suat];
  const out: Array<{ lich: string; ten: string; ket_qua: string }> = [];
  if (input.tan_suat === "xem" || input.tan_suat === "xoa") {
    for (const k of keys) {
      const r = await run(input.tan_suat === "xem" ? ["/query", "/tn", LICH[k].ten, "/fo", "LIST"] : ["/delete", "/tn", LICH[k].ten, "/f"]);
      out.push({ lich: k, ten: LICH[k].ten, ket_qua: r.code === 0 ? (input.tan_suat === "xem" ? r.out.split("\n").filter(l => /Next Run|Status|Lần chạy|Trạng thái/i.test(l)).join("; ") || "có" : "đã xóa") : "không có" });
    }
    return { lich: out };
  }
  await mkdir(root, { recursive: true });
  await writeFile(runner, RUNNER, "utf8");
  if (input.gio && !/^\d{2}:\d{2}$/.test(input.gio)) throw new Error("gio dạng HH:MM.");
  for (const k of keys) {
    const sc = [...LICH[k].sc] as string[];
    if (input.gio && keys.length === 1) sc[sc.indexOf("/st") + 1] = input.gio;
    const tr = `"${process.execPath}" "${runner}" ${LICH[k].che_do}`;
    const r = await run(["/create", "/tn", LICH[k].ten, "/tr", tr, ...sc, "/f"]);
    out.push({ lich: k, ten: LICH[k].ten, ket_qua: r.code === 0 ? `đã đặt (${sc.join(" ")})` : `lỗi: ${r.out.slice(0, 300)}` });
  }
  return { runner, lich: out, note: "Chạy nền bằng Task Scheduler, không cần mở Claude; cần harness đang chạy. Nhật ký: lich_chay.log; báo cáo: bao_cao\\RA_SOAT_<ngày>.md (chỉ tạo khi có thay đổi)." };
}

