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
