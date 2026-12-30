// 0.31.0: tool_search tìm công cụ theo câu tiếng Việt (có hoặc không dấu) hay tiếng Anh.
// Nguồn: tên + mô tả các công cụ đã đăng ký (kể cả công cụ ẩn sau mặt tiền), gợi ý tiếng Việt viết tay
// cho các việc hay gặp, và kho script đã lưu. Chấm điểm bằng khớp từ sau khi bỏ dấu, không cần mạng.
import { foldVi } from "./recent-files.js";

export type ToolEntry = { name: string; description?: string };
export type ScriptEntry = { name: string; notes: string };
export type ToolHit = { loai: "tool" | "script"; ten: string; mo_ta: string; goi: string; diem: number };

/** Câu tiếng Việt người dùng hay nói cho từng công cụ. Viết có dấu; so khớp sau khi bỏ dấu. */
export const VI_HINTS: Record<string, string> = {
  ke_toan_doc_chung_tu: "đọc hóa đơn, hóa đơn điện tử xml, chứng từ kế toán, sao kê ngân hàng, phiếu thu, phiếu chi, ủy nhiệm chi, đọc chứng từ, invoice, receipt, bank statement",
  ke_toan_so: "ghi sổ, sổ kế toán, sổ cái, nhật ký chung, sổ quỹ, sổ tiền gửi, cân đối phát sinh, khóa sổ, công nợ, tồn kho, bút toán, kết chuyển, kiểm tra sổ, báo cáo tài chính HTX, ledger, bookkeeping, journal entry",
  fs_recent: "tìm tệp vừa lưu, tệp mới tải, file mới tải về, tệp mới sửa gần đây, recent files, downloaded file",
  coc_coc_save_as: "hộp Save As, Lưu thành, hỏi chỗ lưu khi tải, tải tệp Chrome, download prompt, save dialog",
  so_loi: "ghi lỗi harness, sổ lỗi, báo lỗi công cụ, lỗi còn mở, lỗi lặp lại, error log, report a bug",
  fs_read: "đọc tệp, đọc file, xem nội dung tệp",
  fs_list: "liệt kê thư mục, xem thư mục có gì",
  fs_search: "tìm chữ trong tệp, tìm nội dung file",
  fs_apply_write: "ghi tệp, lưu file, tạo tệp",
  pdf_read: "đọc pdf, lấy chữ pdf",
  pdf_ocr: "nhận dạng chữ ảnh, ocr ảnh chụp, pdf scan",
  office_read: "đọc word, đọc excel, đọc tài liệu văn phòng",
  luat_tim: "tra luật, tìm văn bản pháp luật, tìm nghị định, thông tư, quyết định, số hiệu văn bản, căn cứ pháp lý, rà căn cứ, công báo, vbpl",
  luat_doc: "đọc toàn văn luật, đọc nghị định, trích nguyên văn điều khoản, trích điều, hiệu lực văn bản, điều khoản chuyển tiếp, đọc văn bản pháp luật",
  luat_hieu_luc: "hiệu lực văn bản, còn hiệu lực không, hết hiệu lực, văn bản thay thế, bãi bỏ, điều khoản chuyển tiếp, tình trạng hiệu lực tại ngày ký",
  luat_trich: "trích nguyên văn điều, kiểm số điều, dẫn điều đúng chưa, trích khoản điểm",
  luat_kiem_dan_chieu: "rà căn cứ, kiểm căn cứ pháp lý trong văn bản word, kiểm dẫn chiếu, rà quyết định, rà hợp đồng, căn cứ hết hiệu lực",
  docx_doi_chieu: "sửa văn bản kiểu đối chiếu, gạch ngang chữ cũ, tô vàng chữ mới, sửa hợp đồng có lý do, bảng tổng hợp sửa đổi, bản sạch",
  dia_danh: "địa danh sau sáp nhập, tên tỉnh đúng theo ngày, tỉnh hay thành phố, xã mới, bỏ cấp huyện",
  co_quan: "tên cơ quan sau sắp xếp, ký hiệu bộ, ủy ban dân tộc đổi tên, bộ nông nghiệp và môi trường",
  luat_kho_cap_nhat: "rà soát kho văn bản luật, cập nhật văn bản mới, kiểm hiệu lực định kỳ, tự động rà luật",
  luat_kho_trang_thai: "trạng thái kho luật, lịch sử hiệu lực văn bản, tiến độ rà soát",
  luat_kho_anh_huong: "tệp word dẫn văn bản hết hiệu lực, hồ sơ htx cần sửa căn cứ",
  luat_lich: "đặt lịch rà soát luật, lịch tự động hằng ngày hằng tuần, task scheduler",
  web_search: "tìm trên mạng, tra google, tìm web",
  web_read: "đọc trang web, mở link đọc nội dung",
  terminal_execute: "chạy lệnh, chạy powershell, chạy script máy",
  brain_start: "bắt đầu việc, chọn quy trình, quy trình làm việc",
  context_recall: "nhớ lại, trí nhớ, tra nhật ký, lần trước, hôm trước đã làm gì, đã chốt giá nào, việc còn dở",
  coc_coc_browsers: "trình duyệt đã đăng nhập, chrome của người dùng",
  tool_search: "tìm công cụ, công cụ nào làm được",
  coc_coc_point: "bấm theo tọa độ, bấm theo ảnh chụp, tọa độ ảnh, canva, canvas, kéo thả, nháy đúp, nhấp đúp, chuột phải, gõ chữ vào thiết kế, sửa thiết kế canva, lưới tọa độ, so ảnh trước sau, click coordinates, drag and drop, double click",
  tinh_toan: "tính toán, máy tính, tính tiền, cộng trừ nhân chia, phần trăm, làm tròn, tính lãi, lãi vay, trả góp, khấu hao tài sản cố định, thuế gtgt, vat, tách thuế, phân bổ chi phí, chia tiền theo tỷ lệ, tổng cột excel, cộng cột, trung bình, calculator, calculate, sum column",
};

/** Từ điển Việt → Anh nhỏ để câu tiếng Việt khớp mô tả tiếng Anh của công cụ. Khóa đã bỏ dấu. */
const VI_EN: Record<string, string> = {
  doc: "read", ghi: "write", tim: "search find", tep: "file", file: "file", thu_muc: "folder directory",
  anh: "image screenshot", trang: "page", web: "web", lenh: "command terminal", chay: "run execute",
  gui: "send", xoa: "delete", sua: "edit", tao: "create", lich: "calendar schedule", video: "video",
  hoa_don: "invoice", so: "ledger book", ke_toan: "accounting", word: "word docx", excel: "excel xlsx spreadsheet",
  pdf: "pdf", tin_nhan: "message", bai: "post", trinh_duyet: "browser", tab: "tab", chup: "screenshot capture",
  vua: "recent", moi: "recent new", luu: "save saved", tai: "download",
};
const STOP = new Set(["va", "cua", "cho", "the", "a", "an", "of", "to", "toi", "minh", "giup", "hay", "nao", "la", "co", "khong", "mot", "cac", "nhung", "voi", "in", "on", "for", "and"]);

function tokens(text: string): string[] {
  return foldVi(text).replace(/[^a-z0-9_ ]+/g, " ").split(/\s+/).filter(t => t.length > 1 && !STOP.has(t));
}

/** Mở rộng truy vấn: thêm cặp từ ghép (ke toan → ke_toan) để tra từ điển, rồi thêm nghĩa tiếng Anh. */
function expand(query: string): { words: string[]; phrase: string } {
  const words = tokens(query);
  const extra: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const one = VI_EN[words[i]]; if (one) extra.push(...one.split(" "));
    if (i + 1 < words.length) { const two = VI_EN[`${words[i]}_${words[i + 1]}`]; if (two) extra.push(...two.split(" ")); }
  }
  return { words: [...new Set([...words, ...extra])], phrase: words.join(" ") };
}

function score(q: { words: string[]; phrase: string }, name: string, hint: string, desc: string): number {
  const fName = foldVi(name).replace(/_/g, " "), fHint = foldVi(hint), fDesc = foldVi(desc);
  let s = 0;
  if (q.phrase.length > 3 && fHint.includes(q.phrase)) s += 12;
  if (q.phrase.length > 3 && fDesc.includes(q.phrase)) s += 4;
  for (const w of q.words) {
    // Từ ngắn (so, tin, doc) phải khớp nguyên từ, nếu không "so" sẽ khớp "source", "tin" khớp "tinh".
    const re = new RegExp(`(^|[^a-z0-9])${w}${w.length <= 3 ? "(?![a-z0-9])" : ""}`);
    if (re.test(fName)) s += 3;
    if (re.test(fHint)) s += 2.5;
    if (re.test(fDesc)) s += 1;
  }
  // Truy vấn gần như trùng tên công cụ.
  if (foldVi(name) === q.words.join("_")) s += 20;
  return s;
}

function oneLine(desc: string): string {
  const first = (desc ?? "").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] ?? "";
  return first.length > 160 ? first.slice(0, 157) + "…" : first;
}

/** Ví dụ gọi ngắn từ schema: các tham số bắt buộc với giá trị mẫu. */
export function callExample(name: string, inputSchema: any, sample?: string): string {
  if (sample) return sample;
  const props = inputSchema?.properties ?? {};
  const req: string[] = Array.isArray(inputSchema?.required) ? inputSchema.required : [];
  const keys = (req.length ? req : Object.keys(props).slice(0, 1)).slice(0, 3);
  const parts = keys.map(k => {
    const p = props[k] ?? {};
    const v = Array.isArray(p.enum) ? JSON.stringify(p.enum[0]) : p.type === "number" || p.type === "integer" ? "1" : p.type === "boolean" ? "true" : p.type === "array" ? "[]" : p.type === "object" ? "{}" : JSON.stringify("…");
    return `${k}: ${v}`;
  });
  return `await tools.${name}({${parts.join(", ")}})`;
}

const SAMPLE_CALL: Record<string, string> = {
  ke_toan_doc_chung_tu: "await tools.ke_toan_doc_chung_tu({path: 'D:/HTX/2026-11/hd_001.xml'})",
  ke_toan_so: "await tools.ke_toan_so({op: 'ghi', db: 'D:/HTX/so_htx.sqlite', but_toan: {ngay, dien_giai, chung_tu, dong}})",
  fs_recent: "await tools.fs_recent({query: 'hoa don', days: 3})",
  tool_search: "await tools.tool_search({query: 'đọc hóa đơn'})",
  coc_coc_point: "await tools.coc_coc_point({op: 'shot', tab_id, browser, grid: 100})",
  tinh_toan: "await tools.tinh_toan({bieu_thuc: ['a = 1250000*12', 'a*8%']})",
};

export function searchTools(query: string, tools: Array<ToolEntry & { inputSchema?: any }>, scripts: ScriptEntry[] = [], limit = 5): ToolHit[] {
  const q = expand(query);
  if (!q.words.length) return [];
  const hits: ToolHit[] = [];
  for (const t of tools) {
    const s = score(q, t.name, VI_HINTS[t.name] ?? "", t.description ?? "");
    if (s > 0) hits.push({ loai: "tool", ten: t.name, mo_ta: oneLine(t.description ?? VI_HINTS[t.name] ?? ""), goi: callExample(t.name, t.inputSchema, SAMPLE_CALL[t.name]), diem: s });
  }
  for (const sc of scripts) {
    const s = score(q, sc.name, "", sc.notes) * 0.9;
    if (s > 0) hits.push({ loai: "script", ten: sc.name, mo_ta: oneLine(sc.notes), goi: `await scripts.${sc.name}({...})`, diem: s });
  }
  return hits.sort((a, b) => b.diem - a.diem || a.ten.localeCompare(b.ten)).slice(0, Math.max(1, Math.min(limit, 20)))
    .map(h => ({ ...h, diem: Math.round(h.diem * 10) / 10 }));
}
