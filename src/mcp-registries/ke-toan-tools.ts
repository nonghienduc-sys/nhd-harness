// 0.31.0: Kế toán HTX (Thông tư 71/2024/TT-BTC) và tool_search.
// ke_toan_doc_chung_tu: đọc hóa đơn XML/PDF, sao kê Excel/CSV/PDF, ảnh → một bảng JSON chuẩn + cờ nghi_ngo.
// ke_toan_so: sổ SQLite chỉ ghi thêm; cổng kiem_tra bắt buộc trước khi khóa kỳ hay xuất báo cáo "đạt".
// AI chỉ lập nháp: không ký số, không nộp tờ khai, không chuyển tiền.
import { z } from "zod";
import { extname, join, resolve } from "node:path";
import { docChungTu, DUOI_HO_TRO, type DocChungTuDeps } from "../ke-toan/chung-tu.js";
import { SoKeToan } from "../ke-toan/so-cai.js";
import { isReleaseProtectedPath, isSystemProtectedPath } from "../files.js";
import { searchTools } from "../tool-search.js";
import { listSavedScripts } from "../code-run-scripts.js";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { So, tinhBieuThuc, phanBo, vat, lai, khauHao, tachCsv, thongKeBang, docSoTuDo, CHE_DO_LAM_TRON } from "../tinh-toan.js";
import { failure, readOnly, destructive, result, type ToolRegistryContext } from "./shared.js";

const OPS_GHI = new Set(["tao_so", "danh_muc_them", "ghi", "dieu_chinh", "ket_chuyen_ghi", "khoa_ky", "mo_lai_ky", "kiem_tra", "xuat_excel"]);

// Lược đồ gọn để danh sách công cụ nhẹ; SoKeToan kiểm từng trường và báo lỗi rõ.
const obj = z.record(z.string(), z.any());

export function registerKeToanTools(ctx: ToolRegistryContext) {
  const { server, runtime } = ctx;
  const { config, files, pdf } = runtime as any;
  const macDinh = () => join(config.dataDir ?? ".", "ke-toan", "so_htx.sqlite");

  const deps: DocChungTuDeps = {
    pdfText: async (path) => {
      const r = await pdf.read(path, 1, undefined, 200_000);
      return { text: r.pages.map((p: any) => p.text).join("\n\f\n"), scanned: r.pages.length > 0 && r.pages.every((p: any) => p.scanned) };
    },
    ocr: async (path) => {
      const r = await pdf.ocr(path, [], "vie+eng", "auto", { maxSeconds: 40 });
      return (r.pages ?? []).map((p: any) => p.text).join("\n");
    },
  };

  /** Đường dẫn sổ: mặc định nằm trong thư mục dữ liệu Harness (ngoài git); tệp người dùng chỉ định phải trong roots. */
  const duongDanSo = (db?: string) => {
    if (!db) return macDinh();
    const p = files.resolvePath(db);
    if (!/\.(sqlite|db)$/i.test(p)) throw new Error("Tệp sổ phải có đuôi .sqlite hoặc .db");
    const trongKeToan = resolve(p).toLowerCase().startsWith(resolve(join(config.dataDir ?? ".", "ke-toan")).toLowerCase());
    if (!trongKeToan && (isSystemProtectedPath(p) || isReleaseProtectedPath(p))) throw new Error("Không đặt sổ trong thư mục hệ thống hay thư mục phát hành.");
    return p;
  };
  const tepRa = (tep: string) => {
    const p = files.resolvePath(tep);
    if (extname(p).toLowerCase() !== ".xlsx") throw new Error("Tệp xuất phải là .xlsx");
    if (isSystemProtectedPath(p) || isReleaseProtectedPath(p)) throw new Error("Không ghi vào thư mục hệ thống hay thư mục phát hành.");
    return p;
  };

  server.registerTool("ke_toan_doc_chung_tu", {
    description: "Read an accounting source document into one standard JSON table: e-invoice XML (TT78), invoice PDF (embedded XML first), bank statement xlsx/csv/pdf, receipt/payment slip, image via OCR. Returns loai, trang_thai (ok|nghi_ngo|can_nhap_tay|loi), nghi_ngo + ly_do, bang rows, hoa_don, tom_tat, sha256. Never posts anything.",
    inputSchema: { path: z.string(), loai: z.enum(["hoa_don", "sao_ke", "phieu"]).optional() },
    annotations: readOnly,
  }, async ({ path, loai }) => {
    try {
      const p = files.resolvePath(path);
      if (!DUOI_HO_TRO.includes(extname(p).toLowerCase()) && extname(p).toLowerCase() !== ".xls") throw new Error(`Chưa đọc được đuôi ${extname(p)}. Hỗ trợ: ${DUOI_HO_TRO.join(" ")}`);
      return result(await docChungTu(p, deps, loai));
    } catch (e) { return failure(e); }
  });

  server.registerTool("ke_toan_so", {
    description: "HTX accounting ledger (SQLite, chart of accounts TT 71/2024/TT-BTC), append-only. op: tao_so, thong_tin, he_thong_tk, danh_muc, ghi, dieu_chinh (reverse/adjust with ly_do), tra_cuu (nhat ky chung), so_cai (tk 111 = so quy, 112 = so TGNH), so_du, can_doi_phat_sinh, cong_no, ton_kho, ket_chuyen, kiem_tra (mandatory check gate), khoa_ky, mo_lai_ky, xuat_excel. Refuses unbalanced entries, accounts outside the chart, duplicate invoices, posting into a locked period, entries without a source document.",
    inputSchema: {
      op: z.enum(["tao_so", "thong_tin", "he_thong_tk", "danh_muc", "ghi", "dieu_chinh", "tra_cuu", "so_cai", "so_du", "can_doi_phat_sinh", "cong_no", "ton_kho", "ket_chuyen", "kiem_tra", "khoa_ky", "mo_lai_ky", "xuat_excel"]),
      db: z.string().optional(),
      ten_don_vi: z.string().optional(), mst: z.string().optional(), nam_bat_dau: z.number().int().min(2000).max(2100).optional(),
      but_toan: obj.optional(),
      tham_chieu: z.number().int().positive().optional(), dao: z.boolean().optional(), ly_do: z.string().optional(), dong: z.array(obj).max(200).optional(),
      chung_tu: obj.optional(), ngay: z.string().optional(), dien_giai: z.string().optional(),
      them_tai_khoan: z.array(obj).max(200).optional(),
      them_doi_tuong: z.array(obj).max(500).optional(),
      them_vat_tu: z.array(obj).max(500).optional(),
      xem: z.enum(["doi_tuong", "vat_tu"]).optional(),
      tu: z.string().optional(), den: z.string().optional(), ky: z.string().optional(), tk: z.string().optional(), doi_tuong: z.string().optional(), vat_tu: z.string().optional(),
      so_ct: z.string().optional(), tim: z.string().optional(), id: z.number().int().optional(), gioi_han: z.number().int().min(1).max(2000).optional(), cap: z.number().int().min(0).max(2).optional(), loc: z.string().optional(),
      xem_truoc: z.boolean().optional(),
      kiem_ke_quy: z.number().int().optional(), sao_ke_so_du: z.number().int().optional(), sao_ke_tep: z.string().optional(), tk_ngan_hang: z.string().optional(),
      tep: z.string().optional(),
    },
    annotations: destructive,
  }, async (input: any) => {
    let so: SoKeToan | null = null;
    try {
      const { op } = input;
      const ghi = OPS_GHI.has(op) || (op === "danh_muc" && (input.them_tai_khoan || input.them_doi_tuong || input.them_vat_tu)) || (op === "ket_chuyen" && input.xem_truoc === false);
      if (ghi && (!config.writeEnabled || config.emergencyStop)) throw new Error("Ghi sổ đang tắt (writeEnabled=false hoặc dừng khẩn).");
      const path = duongDanSo(input.db);
      so = new SoKeToan(path, { taoMoi: op === "tao_so" });
      const tacGia = "AI qua Harness";
      const saoKe = async () => {
        if (!input.sao_ke_tep) return null;
        const r = await docChungTu(files.resolvePath(input.sao_ke_tep), deps, "sao_ke");
        if (r.trang_thai === "loi" || r.trang_thai === "can_nhap_tay") throw new Error(`Không đọc được sao kê: ${r.ly_do.join("; ")}`);
        return r;
      };
      const kiem = async () => ({ kiem_ke_quy: input.kiem_ke_quy, sao_ke_so_du: input.sao_ke_so_du, sao_ke: await saoKe(), tk_ngan_hang: input.tk_ngan_hang });
      switch (op) {
        case "tao_so": return result(so.taoSo({ ten_don_vi: input.ten_don_vi, mst: input.mst, nam_bat_dau: input.nam_bat_dau }));
        case "thong_tin": return result(so.thongTin());
        case "he_thong_tk": return result(so.heThongTk(input.loc));
        case "danh_muc": return result(so.danhMuc(input));
        case "ghi": if (!input.but_toan) throw new Error("op ghi cần but_toan {ngay, dien_giai, chung_tu, dong}"); return result(so.ghi({ ...input.but_toan, tao_boi: tacGia }));
        case "dieu_chinh": return result(so.dieuChinh({ tham_chieu: input.tham_chieu, ly_do: input.ly_do, dao: input.dao, ngay: input.ngay, dien_giai: input.dien_giai, dong: input.dong, chung_tu: input.chung_tu, tao_boi: tacGia }));
        case "tra_cuu": return result(so.traCuu(input));
        case "so_cai": if (!input.tk || !input.tu || !input.den) throw new Error("so_cai cần tk, tu, den"); return result(so.soCai(input));
        case "so_du": return result(so.soDu(input));
        case "can_doi_phat_sinh": if (!input.tu || !input.den) throw new Error("cần tu, den"); return result(so.canDoiPhatSinh(input));
        case "cong_no": return result(so.congNo(input));
        case "ton_kho": return result(so.tonKho(input));
        case "ket_chuyen": if (!input.tu || !input.den) throw new Error("cần tu, den"); return result(so.ketChuyen({ ...input, tao_boi: tacGia }));
        case "kiem_tra": if (!input.tu || !input.den) throw new Error("cần tu, den"); return result(so.kiemTra({ tu: input.tu, den: input.den, ...(await kiem()) }));
        case "khoa_ky": if (!input.ky) throw new Error("cần ky (YYYY-MM)"); return result(so.khoaKy({ ky: input.ky, boi: tacGia, ...(await kiem()) }));
        case "mo_lai_ky": return result(so.moLaiKy({ ky: input.ky, ly_do: input.ly_do, boi: tacGia }));
        case "xuat_excel": if (!input.tep || !input.tu || !input.den) throw new Error("cần tep (.xlsx), tu, den"); return result(await so.xuatExcel({ tep: tepRa(input.tep), tu: input.tu, den: input.den }));
      }
      throw new Error(`op không hỗ trợ: ${op}`);
    } catch (e) { return failure(e); } finally { so?.close(); }
  });

  // 0.37.0: máy tính số thập phân chính xác; AI không phải tự viết mã hay tính nhẩm (sai số dấu phẩy động).
  const num = z.union([z.number(), z.string()]);
  const soBat = (v: unknown, ten: string) => { const r = docSoTuDo(v as any); if (!r.so) throw new Error(`Thiếu hoặc sai ${ten}`); return r.so; };
  server.registerTool("tinh_toan", {
    description: "Exact decimal calculator (BigInt, no float error) for money/VND. op bieu_thuc (default): bieu_thuc string or lines ['a = 1250000*12', 'a*8%', 'lam_tron(a/7, -3)'], + - * / ^ % ( ), functions lam_tron(x,n) lam_tron_len lam_tron_xuong cat lam_tron_chan abs min max tong tb can phan_tram(a,b) tang_giam(cu,moi); bien {ten: '1.234.567,5'}; chu_so, lam_tron mode. op phan_bo (tong, ty_le {ten:ty_le}) splits so parts sum exactly. op vat (so_tien, thue_suat %, loai chua_thue|da_thue). op lai (goc, lai_suat_nam %, so_thang, cach don|kep|tra_gop_deu|du_no_giam_dan) with schedule. op khau_hao (nguyen_gia, so_nam, cach duong_thang|so_du_giam_dan TT45, theo nam|thang, bat_dau YYYY-MM). op cot (path .xlsx/.csv, cot letter or header, sheet, dong_tieu_de, hang_tu, hang_den): count, sum, avg, min, max, skipped cells. Results: ket_qua plain string + hien_thi 1.234.567,5.",
    inputSchema: {
      op: z.enum(["bieu_thuc", "phan_bo", "vat", "lai", "khau_hao", "cot"]).optional(),
      bieu_thuc: z.union([z.string().max(2000), z.array(z.string().max(2000)).max(200)]).optional(),
      bien: z.record(z.string(), num).optional(),
      chu_so: z.number().int().min(-9).max(20).optional(),
      lam_tron: z.enum(CHE_DO_LAM_TRON as [string, ...string[]]).optional(),
      kieu_so: z.enum(["tu_dong", "vn", "en"]).optional(),
      tong: num.optional(), ty_le: z.union([z.record(z.string(), num), z.array(num).max(1000)]).optional(),
      so_tien: num.optional(), thue_suat: num.optional(), loai: z.enum(["chua_thue", "da_thue"]).optional(),
      goc: num.optional(), lai_suat_nam: num.optional(), so_thang: z.number().int().optional(), cach: z.string().optional(), ghep_lai_moi_thang: z.number().int().optional(), lich: z.boolean().optional(),
      nguyen_gia: num.optional(), so_nam: z.number().int().optional(), gia_tri_thu_hoi: num.optional(), theo: z.enum(["nam", "thang"]).optional(), bat_dau: z.string().optional(), he_so: num.optional(),
      path: z.string().optional(), cot: z.union([z.string(), z.array(z.string()).max(30)]).optional(), sheet: z.union([z.string(), z.number().int()]).optional(),
      dong_tieu_de: z.number().int().min(0).optional(), hang_tu: z.number().int().min(1).optional(), hang_den: z.number().int().min(1).optional(),
    },
    annotations: readOnly,
  }, async (a: any) => {
    try {
      const op = a.op ?? (a.path ? "cot" : "bieu_thuc");
      switch (op) {
        case "bieu_thuc": {
          if (!a.bieu_thuc) throw new Error("Cần bieu_thuc: một chuỗi hoặc mảng dòng");
          const dong = Array.isArray(a.bieu_thuc) ? a.bieu_thuc : String(a.bieu_thuc).split(/\r?\n/);
          return result(tinhBieuThuc(dong, { bien: a.bien, chu_so: a.chu_so, lam_tron: a.lam_tron, kieu_so: a.kieu_so }));
        }
        case "phan_bo": {
          if (a.ty_le === undefined) throw new Error("Cần ty_le: {ten: ty_le} hoặc mảng");
          const ds = Array.isArray(a.ty_le) ? a.ty_le.map((v: unknown, i: number) => ({ ten: String(i + 1), ty_le: soBat(v, `ty_le[${i}]`) }))
            : Object.entries(a.ty_le).map(([ten, v]) => ({ ten, ty_le: soBat(v, `ty_le.${ten}`) }));
          return result(phanBo(soBat(a.tong, "tong"), ds, a.chu_so ?? 0));
        }
        case "vat": return result(vat(soBat(a.so_tien, "so_tien"), soBat(a.thue_suat, "thue_suat (%)"), a.loai ?? "chua_thue", a.chu_so ?? 0));
        case "lai": {
          const cach = a.cach ?? "don";
          if (!["don", "kep", "tra_gop_deu", "du_no_giam_dan"].includes(cach)) throw new Error("cach lãi: don | kep | tra_gop_deu | du_no_giam_dan");
          return result(lai({ goc: soBat(a.goc, "goc"), lai_suat_nam_pt: soBat(a.lai_suat_nam, "lai_suat_nam (%/năm)"), so_thang: a.so_thang, cach, ghep_lai_moi_thang: a.ghep_lai_moi_thang, chu_so: a.chu_so, lich: a.lich }));
        }
        case "khau_hao": {
          const cach = a.cach ?? "duong_thang";
          if (!["duong_thang", "so_du_giam_dan"].includes(cach)) throw new Error("cach khấu hao: duong_thang | so_du_giam_dan");
          return result(khauHao({ nguyen_gia: soBat(a.nguyen_gia, "nguyen_gia"), so_nam: a.so_nam, cach, gia_tri_thu_hoi: a.gia_tri_thu_hoi === undefined ? undefined : soBat(a.gia_tri_thu_hoi, "gia_tri_thu_hoi"), theo: a.theo, bat_dau: a.bat_dau, he_so: a.he_so === undefined ? undefined : soBat(a.he_so, "he_so"), chu_so: a.chu_so }));
        }
        case "cot": {
          if (!a.path || !a.cot) throw new Error("op cot cần path (.xlsx/.csv) và cot (chữ cột hoặc tiêu đề)");
          const p = files.resolvePath(a.path);
          const duoi = extname(p).toLowerCase();
          let rows: unknown[][]; let sheet: string | undefined;
          if (duoi === ".csv" || duoi === ".txt" || duoi === ".tsv") rows = tachCsv(await readFile(p, "utf8"));
          else if (duoi === ".xlsx" || duoi === ".xlsm") {
            const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(p);
            const ws = a.sheet === undefined ? wb.worksheets[0] : typeof a.sheet === "number" ? wb.worksheets[a.sheet - 1] : wb.getWorksheet(String(a.sheet));
            if (!ws) throw new Error(`Không thấy sheet "${a.sheet}". Có: ${wb.worksheets.map(w => w.name).join(", ")}`);
            sheet = ws.name; rows = [];
            const soHang = Math.min(ws.rowCount, 200_000), soCot = Math.min(ws.columnCount, 200);
            for (let r = 1; r <= soHang; r++) {
              const row = ws.getRow(r); const vals: unknown[] = [];
              for (let c = 1; c <= soCot; c++) {
                let v: any = row.getCell(c).value;
                if (v && typeof v === "object" && !(v instanceof Date)) v = "result" in v ? v.result : "formula" in v || "sharedFormula" in v ? `=${v.formula ?? v.sharedFormula} (công thức chưa có kết quả lưu: mở Excel, lưu lại)` : "richText" in v ? v.richText.map((t: any) => t.text).join("") : "text" in v ? v.text : String(v);
                if (v instanceof Date) v = v.toISOString().slice(0, 10);
                vals.push(v);
              }
              rows.push(vals);
            }
          } else throw new Error(`op cot đọc .xlsx, .xlsm, .csv, .tsv; tệp này là ${duoi || "không đuôi"} (.xls cũ: lưu lại thành .xlsx)`);
          const cots = Array.isArray(a.cot) ? a.cot : [a.cot];
          return result({ tep: p, ...(sheet ? { sheet } : {}), so_hang: rows.length, cot: thongKeBang(rows, cots, { dong_tieu_de: a.dong_tieu_de, hang_tu: a.hang_tu, hang_den: a.hang_den, kieu_so: a.kieu_so, chu_so: a.chu_so }) });
        }
      }
      throw new Error(`op không hỗ trợ: ${op}`);
    } catch (e) { return failure(e); }
  });
  void So;

  server.registerTool("tool_search", {
    description: "Find the right tool or saved script for a job, in Vietnamese (accents optional) or English. Returns the top matches with a one-line description and a short call example. Use when brain_start gives no workflow.",
    inputSchema: { query: z.string().min(1).max(300), limit: z.number().int().min(1).max(20).optional() },
    annotations: readOnly,
  }, async ({ query, limit }) => {
    try {
      const reg = (server as any)._registeredTools ?? {};
      const tools = Object.entries(reg).filter(([, t]: any) => t?.enabled !== false).map(([name, t]: any) => ({ name, description: t.description ?? "", inputSchema: schemaOf(t) }));
      const dir = config.codeScriptsDir || join(config.dataDir ?? "", "code-scripts");
      let scripts: Array<{ name: string; notes: string }> = [];
      try { scripts = await listSavedScripts(dir, ""); } catch { /* chưa có kho script */ }
      return result({ query, ket_qua: searchTools(query, tools, scripts, limit ?? 5) });
    } catch (e) { return failure(e); }
  });
}

/** Lấy danh sách tham số từ schema zod đã đăng ký (đủ cho ví dụ gọi; không cần JSON Schema đầy đủ). */
function schemaOf(tool: any): any {
  try {
    const shape = tool?.inputSchema?.shape ?? tool?.inputSchema?._def?.shape?.();
    if (!shape) return undefined;
    const properties: Record<string, any> = {}, required: string[] = [];
    for (const [k, v] of Object.entries<any>(shape)) {
      let t = v, optional = false;
      while (t?._def?.innerType) { if (t._def.typeName === "ZodOptional" || t._def.typeName === "ZodDefault") optional = true; t = t._def.innerType; }
      const tn = t?._def?.typeName;
      properties[k] = tn === "ZodEnum" ? { enum: t._def.values } : { type: tn === "ZodNumber" ? "number" : tn === "ZodBoolean" ? "boolean" : tn === "ZodArray" ? "array" : tn === "ZodObject" ? "object" : "string" };
      if (!optional) required.push(k);
    }
    return { properties, required };
  } catch { return undefined; }
}
