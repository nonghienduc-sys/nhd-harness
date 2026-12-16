// 0.36.0: địa danh, tên cơ quan và luật gốc theo ngày (kiến nghị dự án HTX 16/12/2026, đợt 2).
// Bảng gắn sẵn chỉ gồm mốc lớn đã có văn bản: sáp nhập tỉnh từ 01/7/2025 (NQ 202/2025/QH15), bỏ cấp huyện
// từ 01/7/2025, sắp xếp bộ và sở từ 01/3/2025 (NQ 176/2025/QH15). Mốc nào chưa đối chiếu với văn bản gốc thì
// da_kiem:false và kết luận chỉ là CHƯA CHỐT. Người dùng thêm hay sửa mốc trong tệp dia_danh.json / co_quan.json
// ở thư mục kho luật (D:\NHD-LuatVN), tệp này đọc đè lên bảng gắn sẵn.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type MocDiaDanh = {
  ten: string; loai: string; tu?: string; den?: string; nhap_vao?: string; gom?: string[];
  can_cu: string; da_kiem: boolean; ghi_chu?: string;
};
export type MocCoQuan = {
  ten: string; ky_hieu: string[]; tu?: string; den?: string; thanh?: string; can_cu: string; da_kiem: boolean; ghi_chu?: string;
};

export function boDau(s: string): string {
  return String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/\s+/g, " ").trim();
}

const NQ202 = "Nghị quyết 202/2025/QH15 ngày 12/6/2025 về sắp xếp đơn vị hành chính cấp tỉnh, hiệu lực 01/7/2025";
const SAP_NHAP_2025: Array<[string, string[], string]> = [
  // [tên mới, các tỉnh nhập vào (gồm cả tỉnh giữ tên), loại sau sắp xếp]
  ["Tuyên Quang", ["Tuyên Quang", "Hà Giang"], "tỉnh"],
  ["Lào Cai", ["Lào Cai", "Yên Bái"], "tỉnh"],
  ["Thái Nguyên", ["Thái Nguyên", "Bắc Kạn"], "tỉnh"],
  ["Phú Thọ", ["Phú Thọ", "Vĩnh Phúc", "Hòa Bình"], "tỉnh"],
  ["Bắc Ninh", ["Bắc Ninh", "Bắc Giang"], "tỉnh"],
  ["Hưng Yên", ["Hưng Yên", "Thái Bình"], "tỉnh"],
  ["Hải Phòng", ["Hải Phòng", "Hải Dương"], "thành phố"],
  ["Ninh Bình", ["Ninh Bình", "Hà Nam", "Nam Định"], "tỉnh"],
  ["Quảng Trị", ["Quảng Trị", "Quảng Bình"], "tỉnh"],
  ["Đà Nẵng", ["Đà Nẵng", "Quảng Nam"], "thành phố"],
  ["Quảng Ngãi", ["Quảng Ngãi", "Kon Tum"], "tỉnh"],
  ["Gia Lai", ["Gia Lai", "Bình Định"], "tỉnh"],
  ["Khánh Hòa", ["Khánh Hòa", "Ninh Thuận"], "tỉnh"],
  ["Lâm Đồng", ["Lâm Đồng", "Đắk Nông", "Bình Thuận"], "tỉnh"],
  ["Đắk Lắk", ["Đắk Lắk", "Phú Yên"], "tỉnh"],
  ["Hồ Chí Minh", ["Hồ Chí Minh", "Bình Dương", "Bà Rịa - Vũng Tàu"], "thành phố"],
  ["Đồng Nai", ["Đồng Nai", "Bình Phước"], "tỉnh"],
  ["Tây Ninh", ["Tây Ninh", "Long An"], "tỉnh"],
  ["Cần Thơ", ["Cần Thơ", "Sóc Trăng", "Hậu Giang"], "thành phố"],
  ["Vĩnh Long", ["Vĩnh Long", "Bến Tre", "Trà Vinh"], "tỉnh"],
  ["Đồng Tháp", ["Đồng Tháp", "Tiền Giang"], "tỉnh"],
  ["Cà Mau", ["Cà Mau", "Bạc Liêu"], "tỉnh"],
  ["An Giang", ["An Giang", "Kiên Giang"], "tỉnh"],
];
const GIU_NGUYEN = ["Hà Nội", "Huế", "Lai Châu", "Điện Biên", "Sơn La", "Lạng Sơn", "Quảng Ninh", "Thanh Hóa", "Nghệ An", "Hà Tĩnh", "Cao Bằng"];
const THANH_PHO_CU = ["Hà Nội", "Hồ Chí Minh", "Hải Phòng", "Đà Nẵng", "Cần Thơ"];

function bangDiaDanhGanSan(): MocDiaDanh[] {
  const out: MocDiaDanh[] = [];
  for (const [moi, gom, loai] of SAP_NHAP_2025) {
    for (const cu of gom) {
      out.push({ ten: cu, loai: THANH_PHO_CU.includes(cu) ? "thành phố" : "tỉnh", den: "2025-06-30", ...(cu !== moi ? { nhap_vao: moi } : {}), can_cu: "Trước sắp xếp 2025", da_kiem: true });
    }
    out.push({ ten: moi, loai, tu: "2025-07-01", gom, can_cu: NQ202, da_kiem: true });
  }
  for (const ten of GIU_NGUYEN) {
    if (ten === "Huế") {
      out.push({ ten, loai: "tỉnh", den: "2024-12-31", can_cu: "Tỉnh Thừa Thiên Huế", da_kiem: true, ghi_chu: "Tên cũ: tỉnh Thừa Thiên Huế" });
      out.push({ ten, loai: "thành phố", tu: "2025-01-01", can_cu: "Nghị quyết 1314/NQ-UBTVQH15 ngày 30/11/2024 thành lập thành phố Huế trực thuộc trung ương", da_kiem: true });
    } else out.push({ ten, loai: THANH_PHO_CU.includes(ten) ? "thành phố" : "tỉnh", can_cu: `${NQ202} (không sắp xếp)`, da_kiem: true });
  }
  // Mốc do dự án HTX báo, chưa đối chiếu văn bản gốc: chỉ dùng làm CHƯA CHỐT cho tới khi kiểm bằng luat_tim/luat_doc.
  const bn = out.find(m => m.ten === "Bắc Ninh" && m.tu === "2025-07-01")!;
  bn.den = "2026-09-19";
  out.push({ ...bn, loai: "thành phố", tu: "2026-09-20", den: undefined, can_cu: "Theo kiến nghị dự án HTX 16/12/2026: Bắc Ninh là thành phố trực thuộc trung ương từ 20/9/2026", da_kiem: false, ghi_chu: "Chưa đối chiếu nghị quyết gốc: tra luat_tim trước khi xếp ĐÃ CHỐT, rồi sửa da_kiem trong dia_danh.json." });
  return out;
}

const NQ176 = "Nghị quyết 176/2025/QH15 ngày 18/2/2025 về cơ cấu tổ chức của Chính phủ, áp dụng từ 01/3/2025";
const SO_2025 = "Sắp xếp cơ quan chuyên môn cấp tỉnh từ 01/3/2025 (Nghị định 45/2025/NĐ-CP)";
function bangCoQuanGanSan(): MocCoQuan[] {
  const bo = (ten: string, ky: string[], thanh: string, thanhKy: string[]): MocCoQuan[] => [
    { ten, ky_hieu: ky, den: "2025-02-28", thanh, can_cu: NQ176, da_kiem: true },
    ...(ten === thanh ? [] : []),
    ...(thanhKy.length ? [{ ten: thanh, ky_hieu: thanhKy, tu: "2025-03-01", can_cu: NQ176, da_kiem: true }] : []),
  ];
  return [
    ...bo("Bộ Nông nghiệp và Phát triển nông thôn", ["BNNPTNT"], "Bộ Nông nghiệp và Môi trường", ["BNNMT"]),
    ...bo("Bộ Tài nguyên và Môi trường", ["BTNMT"], "Bộ Nông nghiệp và Môi trường", []),
    ...bo("Bộ Kế hoạch và Đầu tư", ["BKHĐT", "BKHDT"], "Bộ Tài chính", []),
    { ten: "Bộ Tài chính", ky_hieu: ["BTC"], can_cu: `${NQ176} (nhận thêm Bộ Kế hoạch và Đầu tư, ký hiệu giữ BTC)`, da_kiem: true },
    ...bo("Bộ Giao thông vận tải", ["BGTVT"], "Bộ Xây dựng", []),
    { ten: "Bộ Xây dựng", ky_hieu: ["BXD"], can_cu: `${NQ176} (nhận thêm Bộ Giao thông vận tải, ký hiệu giữ BXD)`, da_kiem: true },
    ...bo("Bộ Thông tin và Truyền thông", ["BTTTT"], "Bộ Khoa học và Công nghệ", []),
    { ten: "Bộ Khoa học và Công nghệ", ky_hieu: ["BKHCN"], can_cu: `${NQ176} (nhận thêm Bộ Thông tin và Truyền thông)`, da_kiem: true },
    ...bo("Bộ Lao động - Thương binh và Xã hội", ["BLĐTBXH", "BLDTBXH"], "Bộ Nội vụ", []),
    { ten: "Bộ Nội vụ", ky_hieu: ["BNV"], can_cu: `${NQ176} (nhận phần lớn Bộ Lao động - Thương binh và Xã hội)`, da_kiem: true },
    ...bo("Ủy ban Dân tộc", ["UBDT"], "Bộ Dân tộc và Tôn giáo", ["BDTTG"]),
    { ten: "Sở Nông nghiệp và Phát triển nông thôn", ky_hieu: ["SNNPTNT"], den: "2025-02-28", thanh: "Sở Nông nghiệp và Môi trường", can_cu: SO_2025, da_kiem: true },
    { ten: "Sở Tài nguyên và Môi trường", ky_hieu: ["STNMT"], den: "2025-02-28", thanh: "Sở Nông nghiệp và Môi trường", can_cu: SO_2025, da_kiem: true },
    { ten: "Sở Nông nghiệp và Môi trường", ky_hieu: ["SNNMT"], tu: "2025-03-01", can_cu: SO_2025, da_kiem: true },
    { ten: "Sở Kế hoạch và Đầu tư", ky_hieu: ["SKHĐT", "SKHDT"], den: "2025-02-28", thanh: "Sở Tài chính", can_cu: SO_2025, da_kiem: true },
    { ten: "Sở Giao thông vận tải", ky_hieu: ["SGTVT"], den: "2025-02-28", thanh: "Sở Xây dựng", can_cu: SO_2025, da_kiem: true },
    { ten: "Sở Thông tin và Truyền thông", ky_hieu: ["STTTT"], den: "2025-02-28", thanh: "Sở Khoa học và Công nghệ", can_cu: SO_2025, da_kiem: true },
    { ten: "Sở Lao động - Thương binh và Xã hội", ky_hieu: ["SLĐTBXH", "SLDTBXH"], den: "2025-02-28", thanh: "Sở Nội vụ", can_cu: SO_2025, da_kiem: true },
    { ten: "Ban Dân tộc", ky_hieu: ["BDT"], den: "2025-02-28", thanh: "Sở Dân tộc và Tôn giáo", can_cu: SO_2025, da_kiem: true },
  ];
}

function docDe<T>(dir: string | undefined, file: string): T[] {
  if (!dir) return [];
  const p = join(dir, file);
  if (!existsSync(p)) return [];
  try { const v = JSON.parse(readFileSync(p, "utf8")); return Array.isArray(v) ? v : Array.isArray(v?.moc) ? v.moc : []; }
  catch (e) { throw new Error(`${file} không phải JSON hợp lệ: ${e instanceof Error ? e.message : e}`); }
}

const ngayHopLe = (ngay: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ngay ?? "").trim()) ?? null;
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(ngay ?? "").trim());
  if (d) return `${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
  throw new Error("ngay phải dạng YYYY-MM-DD hoặc dd/mm/yyyy.");
};
const trongKhoang = (m: { tu?: string; den?: string }, ngay: string) => (!m.tu || m.tu <= ngay) && (!m.den || ngay <= m.den);
const tenGon = (ten: string) => boDau(ten).replace(/^(?:tinh|thanh pho|tp\.?|t\.p\.?)\s+/, "").replace(/^thua thien\s+/, "").replace(/\s*-\s*/g, " - ").replace(/^ho chi minh$|^tp ?hcm$|^hcm$|^sai gon$/, "ho chi minh");

function phanLoai(da_kiem: boolean) { return da_kiem ? "ĐÃ CHỐT" : "CHƯA CHỐT"; }

export function diaDanh(input: { ten: string; ngay: string }, khoDir?: string) {
  const ngay = ngayHopLe(input.ngay);
  const raw = String(input.ten ?? "").trim();
  if (!raw) throw new Error("Cần ten (vd 'Bắc Ninh', 'tỉnh Bắc Giang', 'huyện Yên Thế').");
  const capHuyen = /^(huyện|quận|thị xã)\s+/iu.exec(raw);
  if (capHuyen) {
    return ngay >= "2025-07-01"
      ? { ten: raw, ngay, ton_tai: false, ten_dung: null, phan_loai: "ĐÃ CHỐT", can_cu: "Luật Tổ chức chính quyền địa phương 2025: chính quyền địa phương 2 cấp (tỉnh, xã) từ 01/7/2025",
          ghi_chu: `Từ 01/7/2025 không còn cấp huyện: văn bản ghi ngày ${ngay} không ghi "${raw}" làm cấp hành chính; ghi xã mới và tỉnh. Xã cũ nhập vào xã nào: thêm vào dia_danh.json.` }
      : { ten: raw, ngay, ton_tai: true, ten_dung: raw, phan_loai: "CHƯA CHỐT", ghi_chu: "Trước 01/7/2025 còn cấp huyện; tên huyện cụ thể chưa có trong bảng." };
  }
  const bang = [...docDe<MocDiaDanh>(khoDir, "dia_danh.json"), ...bangDiaDanhGanSan()];
  const key = tenGon(raw);
  const moc = bang.filter(m => tenGon(m.ten) === key);
  if (!moc.length) return { ten: raw, ngay, ton_tai: null, ten_dung: null, phan_loai: "CHƯA RÕ", ghi_chu: "Chưa có trong bảng địa danh. Xã/phường: thêm mốc vào dia_danh.json trong thư mục kho luật, hoặc tra nghị quyết sắp xếp của UBTVQH bằng luat_tim." };
  const hit = moc.find(m => trongKhoang(m, ngay));
  if (!hit) {
    // Đã nhập vào đơn vị khác (vd tỉnh Hà Giang vào tỉnh Tuyên Quang từ 12/6/2025): trả tên đúng tại ngày đó.
    const vao = bang.filter(m => m.tu && m.tu <= ngay && trongKhoang(m, ngay) && (m.gom ?? []).some(g => tenGon(g) === key) && tenGon(m.ten) !== key)
      .sort((a, b) => b.tu!.localeCompare(a.tu!))[0];
    if (vao) return {
      ten: raw, ngay, ton_tai: false, ten_dung: `${vao.loai} ${vao.ten}`, loai: vao.loai, tu: vao.tu, can_cu: vao.can_cu, da_kiem: vao.da_kiem,
      phan_loai: phanLoai(vao.da_kiem), gom: vao.gom,
      ghi_chu: `Từ ${vao.tu} "${raw}" không còn là đơn vị hành chính riêng, đã nhập vào ${vao.loai} ${vao.ten}: văn bản ghi ngày ${ngay} ghi ${vao.loai} ${vao.ten}.`,
    };
    const truoc = moc.filter(m => m.tu && m.tu > ngay).sort((a, b) => a.tu!.localeCompare(b.tu!))[0];
    return { ten: raw, ngay, ton_tai: false, ten_dung: null, phan_loai: "CHƯA RÕ", ghi_chu: truoc ? `Trước ${truoc.tu} chưa có mốc cho "${raw}" trong bảng.` : "Không có mốc phủ ngày này." };
  }
  if (hit.nhap_vao && hit.den && ngay > hit.den) { /* không xảy ra vì đã lọc khoảng */ }
  const later = moc.filter(m => m !== hit && m.tu && m.tu > ngay).sort((a, b) => a.tu!.localeCompare(b.tu!))[0];
  const merged = bang.find(m => m.tu && m.tu <= ngay && (m.gom ?? []).some(g => tenGon(g) === key) && tenGon(m.ten) !== key);
  return {
    ten: raw, ngay, ton_tai: true, ten_dung: `${hit.loai} ${hit.ten}`, loai: hit.loai, tu: hit.tu ?? null, den: hit.den ?? null,
    can_cu: hit.can_cu, da_kiem: hit.da_kiem, phan_loai: phanLoai(hit.da_kiem),
    ...(hit.gom && hit.gom.length > 1 ? { gom: hit.gom } : {}),
    ...(hit.nhap_vao ? { sau_do: `Từ ${(hit.den ? nextDay(hit.den) : "?")} nhập vào ${hit.nhap_vao}` } : {}),
    ...(merged ? { sau_do: `Đã nhập vào ${merged.loai} ${merged.ten} từ ${merged.tu}` } : {}),
    ...(later ? { moc_sau: { tu: later.tu, ten_dung: `${later.loai} ${later.ten}`, can_cu: later.can_cu, da_kiem: later.da_kiem } } : {}),
    ...(hit.ghi_chu ? { ghi_chu: hit.ghi_chu } : {}),
  };
}
function nextDay(iso: string) { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }

export function coQuan(input: { ten: string; ngay: string }, khoDir?: string) {
  const ngay = ngayHopLe(input.ngay);
  const raw = String(input.ten ?? "").trim();
  if (!raw) throw new Error("Cần ten: tên cơ quan (vd 'Ủy ban Dân tộc') hoặc ký hiệu (vd 'UBDT').");
  const bang = [...docDe<MocCoQuan>(khoDir, "co_quan.json"), ...bangCoQuanGanSan()];
  const k = boDau(raw).replace(/^(?:tt|nd|qd|ct)-/, "");
  const moc = bang.filter(m => boDau(m.ten) === k || m.ky_hieu.some(x => boDau(x) === k));
  if (!moc.length) return { ten: raw, ngay, phan_loai: "CHƯA RÕ", ghi_chu: "Chưa có trong bảng cơ quan; thêm vào co_quan.json hoặc tra bằng luat_tim." };
  const hit = moc.find(m => trongKhoang(m, ngay));
  const cu = moc.find(m => m.den && m.den < ngay && m.thanh);
  if (cu && !hit) {
    const moi = bang.find(m => boDau(m.ten) === boDau(cu.thanh!) && trongKhoang(m, ngay));
    return {
      ten: raw, ngay, con_ton_tai: false, ten_dung: cu.thanh, ky_hieu_dung: moi?.ky_hieu[0] ?? null, ky_hieu_cu: cu.ky_hieu,
      tu: cu.den ? nextDay(cu.den) : null, can_cu: cu.can_cu, da_kiem: cu.da_kiem, phan_loai: phanLoai(cu.da_kiem),
      ghi_chu: `${cu.ten} không còn từ ${nextDay(cu.den!)}; văn bản ban hành sau ngày này mang ký hiệu ${moi?.ky_hieu[0] ?? "của " + cu.thanh}.`,
    };
  }
  if (!hit) return { ten: raw, ngay, phan_loai: "CHƯA RÕ", ghi_chu: "Có tên trong bảng nhưng không có mốc phủ ngày này." };
  return { ten: raw, ngay, con_ton_tai: true, ten_dung: hit.ten, ky_hieu_dung: hit.ky_hieu[0], tu: hit.tu ?? null, den: hit.den ?? null, can_cu: hit.can_cu, da_kiem: hit.da_kiem, phan_loai: phanLoai(hit.da_kiem),
    ...(hit.den && hit.thanh ? { sau_do: `Từ ${nextDay(hit.den)} thành ${hit.thanh}` } : {}) };
}

/** Ký hiệu cơ quan cũ trong số văn bản (vd TT-UBDT) mà năm văn bản đã sau ngày đổi tên. */
export function kiemKyHieu(soHieu: string, khoDir?: string): null | { ky_hieu: string; ten_cu: string; doi_tu: string; ky_hieu_moi: string | null; chac: boolean; can_cu: string } {
  const m = /^\d+[a-z]?\/(\d{4})\/(?:[A-ZĐ]+-)?([A-ZĐ0-9]+)$/u.exec(String(soHieu ?? "").normalize("NFC").toUpperCase());
  if (!m) return null;
  const nam = Number(m[1]), ky = m[2];
  const bang = [...docDe<MocCoQuan>(khoDir, "co_quan.json"), ...bangCoQuanGanSan()];
  const cu = bang.find(x => x.den && x.thanh && x.ky_hieu.some(k => boDau(k) === boDau(ky)));
  if (!cu || !cu.den) return null;
  const het = Number(cu.den.slice(0, 4));
  if (nam < het) return null;
  const moi = bang.find(x => boDau(x.ten) === boDau(cu.thanh!) && x.tu && x.tu > cu.den!);
  // Văn bản cùng năm đổi tên: có thể ký trước ngày đổi, nên chỉ là nghi vấn.
  return { ky_hieu: ky, ten_cu: cu.ten, doi_tu: nextDay(cu.den), ky_hieu_moi: moi?.ky_hieu[0] ?? null, chac: nam > het, can_cu: cu.can_cu };
}

// ---------- Luật gốc hay bị ghi sai tên, số, ngày ----------

export type LuatGoc = { ten: string; khop: RegExp; so_hieu: string; ngay_thong_qua: string; hieu_luc: string; ghi_chu?: string };
export const LUAT_GOC: LuatGoc[] = [
  { ten: "Bộ luật Dân sự", khop: /(?:bộ\s+)?luật\s+dân\s+sự/iu, so_hieu: "91/2015/QH13", ngay_thong_qua: "2015-11-24", hieu_luc: "2017-01-01", ghi_chu: "Tên đúng là \"Bộ luật Dân sự\", không phải \"Luật dân sự\"." },
  { ten: "Luật Thương mại", khop: /luật\s+thương\s+mại/iu, so_hieu: "36/2005/QH11", ngay_thong_qua: "2005-06-14", hieu_luc: "2006-01-01", ghi_chu: "Chỉ áp dụng khi ít nhất một bên là thương nhân (hoặc hoạt động sinh lợi bên kia chọn áp dụng); cá nhân không đăng ký kinh doanh thì dẫn Bộ luật Dân sự." },
  { ten: "Luật Hợp tác xã", khop: /luật\s+hợp\s+tác\s+xã/iu, so_hieu: "17/2023/QH15", ngay_thong_qua: "2023-06-20", hieu_luc: "2024-07-01" },
  { ten: "Luật Đất đai", khop: /luật\s+đất\s+đai/iu, so_hieu: "31/2024/QH15", ngay_thong_qua: "2024-01-18", hieu_luc: "2024-08-01" },
  { ten: "Luật Bảo hiểm xã hội", khop: /luật\s+bảo\s+hiểm\s+xã\s+hội/iu, so_hieu: "41/2024/QH15", ngay_thong_qua: "2024-06-29", hieu_luc: "2025-07-01" },
  { ten: "Luật Ban hành văn bản quy phạm pháp luật", khop: /luật\s+ban\s+hành\s+văn\s+bản\s+quy\s+phạm\s+pháp\s+luật/iu, so_hieu: "64/2025/QH15", ngay_thong_qua: "2025-02-19", hieu_luc: "2025-04-01" },
];
