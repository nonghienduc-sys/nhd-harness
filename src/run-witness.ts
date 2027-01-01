// 0.44.0: trong một lượt code_run, Harness đã làm xong những gì cho người dùng.
//
// Câu "đã đăng chưa, tệp để đâu" chỉ trả lời chắc được khi có ai thấy tận mắt. Lệnh ghi tệp, xuất, in, tải, chuyển và cú bấm nút đều đi
// qua Harness, và nó biết lệnh nào báo thành công. Ở đây ghi lại đúng những lệnh ấy, không lấy lời AI viết trong script.
import { AsyncLocalStorage } from "node:async_hooks";
import { foldText } from "./brain-rank.js";

type Row = Record<string, unknown>;
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
/** "D:/a/b" và "D:\\a\\b" thành một cách viết. */
export const winPath = (value: unknown) => text(value).replace(/\\\\|\//g, "\\");
export const fileName = (path: string) => path.slice(path.lastIndexOf("\\") + 1);
/** Nhật ký chung thì việc nào cũng nối vào. Bản cất đi trước khi sửa ("99_BAN_CU", "_BAN_GOC_truoc_doi_ngay", "_sao_luu") thì không ai cần tìm lại. */
const LOGS = /(?:nhat_?ky|so_loi)[^\\]*$/, COPIES = /\\(?:backups?|_?archive|[^\\]*(?:ban[ _-]?cu(?![a-z])|sao[ _-]?luu|khong[ _-]?dung)[^\\]*|_[^\\]*(?:truoc|du[ _-]?phong|cu[ _-])[^\\]*)\\/;
/** Chỗ làm dở: tệp tạm, bản xuất ra chỉ để soi, thư viện, thư mục của máy. */
const SCRATCH = /\\(?:[^\\]*tmp[^\\]*|_?temp[^\\]*|appdata|scratchpad|node_modules|\.[^\\]+|_[^\\]*build|_(?:kiem|thu|chay[ _-]?thu|nhap|clips|internal|ocr)(?:[ _-][^\\]*)?)\\/;
const plain = (path: string) => foldText(path).replace(/\//g, "\\");
export const isScratch = (path: string) => SCRATCH.test(plain(path));
/** Không phải thứ người dùng cần tìm lại. */
export const isPassing = (path: string) => { const p = plain(path); return SCRATCH.test(p) || COPIES.test(p) || LOGS.test(p); };

const VERBS: Record<string, string> = {
  fs_apply_write: "ghi", doc_from_template: "ghi", fs_append: "ghi thêm", fs_edit: "sửa", fs_apply_move: "chuyển", fs_inbox_take: "chuyển", fs_apply_delete: "xóa",
  office_word_job: "xuất", office_apply_export_pdf: "xuất", office_admin_release_apply: "xuất", docx_mail_merge: "xuất", fs_fetch_url: "tải về", coc_coc_save_image: "tải về", coc_coc_save_as: "tải về",
  coc_coc_upload_file: "tải lên", office_open_for_user: "mở cho xem", document_edit_apply: "sửa", office_apply_edit: "sửa", office_live_apply_edit: "sửa", office_live_transaction: "sửa",
  office_live_insert_at_cursor: "sửa", office_fix_runts: "sửa", docx_replace: "sửa", docx_doi_chieu: "sửa", docx_fill_signature: "sửa", docx_keep_together: "sửa", docx_fit_pages: "sửa",
};
const valueOf = (output: any): Row => {
  const value = output?.structuredContent ?? output?.content?.find((block: any) => block?.type === "text")?.text;
  if (typeof value !== "string") return value && typeof value === "object" ? value : {};
  try { const parsed = JSON.parse(value); return parsed && typeof parsed === "object" ? parsed : {}; } catch { return {}; }
};
/** Lệnh vừa báo thành công đã đổi điều gì. Lệnh chỉ đọc, chạy thử, hay chỉ đụng tới chỗ để tạm thì rỗng. */
export function effectOf(name: string, args: Row, output: unknown): string {
  if (name === "fs_delete_many") return args.op === "xoa" ? `xóa ${Number(valueOf(output).da_cho_vao_thung_rac) || "nhiều"} tệp` : "";
  if (name === "print_pass") return `in lượt ${args.pass}`;
  if (name === "video_queue") return args.op === "them" ? `đưa phim ${text(args.ten)} vào hàng đợi xuất` : "";
  if (name === "tri_thuc") return args.op === "write_memory" ? `lưu ghi nhớ ${text(args.id)}` : "";
  if (name === "ke_toan_so") return /^(?:ghi|dieu_chinh|ket_chuyen|khoa_ky|xuat_excel)$/.test(text(args.op)) ? `sổ kế toán: ${text(args.op)}` : "";
  // Địa chỉ trang, không kèm phần sau dấu hỏi: ở đó có khi là mã phiên đăng nhập.
  if (name === "office_open_for_user" && /^https?:\/\//i.test(text(args.path))) return `mở cho xem trang ${text(args.path).split(/[?#]/)[0].slice(0, 200)}`;
  const verb = VERBS[name];
  if (!verb || args.dry_run === true || args.check_only === true) return "";
  const made = winPath(args.out ?? args.output ?? args.destination ?? args.dest ?? args.out_dir ?? args.out_ban_sach), from = winPath(args.path ?? args.input ?? args.template ?? args.name);
  const value = made || from ? undefined : valueOf(output), path = made || from || winPath(value?.output ?? value?.path);
  if (!path || isPassing(path)) return "";
  if (verb === "tải lên") return `tải lên ${fileName(path)}`;
  if (verb === "chuyển") return `chuyển ${fileName(from)} tới ${path}`;
  return `${verb === "sửa" && made && made !== from ? "ghi" : verb} ${path}`;
}

/** Nút làm thay đổi thật ở bên kia. "Đăng nhập", "Đang tải", "In đậm" thì không. */
const COMMIT = /^(?:(?:dang(?! (?:nhap|xuat)\b)|gui|len lich|dat lich|luu|nop|xoa|huy|xac nhan|hoan tat|ky so|phat hanh|cap nhat|xuat ban|publish|post|send|save|submit|schedule|delete|confirm|update)(?: .{1,30})?|in|print)$/;
export const commits = (label: string) => !/^\s*đang(?!\p{L})/iu.test(label.normalize("NFC")) && COMMIT.test(foldText(label).replace(/[^a-z0-9]+/g, " ").trim());

export class Witness {
  /** Nguyên văn script của lượt chạy, để lệnh bên trong đọc được dòng ghi chú của AI. */
  constructor(readonly script = "") {}
  /** Việc đã làm xong và số lần, theo thứ tự. */
  readonly did = new Map<string, number>();
  /** Lời AI tự báo qua điểm lưu của dự án hay của task. */
  readonly said: string[] = [];
  called(name: string, args: Row, output: any): void {
    if (output?.isError) return;
    if (name === "context_checkpoint" ? args.kind !== "operational" : name === "task_run_checkpoint") {
      const said = [text(args.summary), text(args.next_action) && `Còn: ${text(args.next_action)}`].filter(Boolean).join(" ");
      if (said) this.said.push(said);
    } else { const effect = effectOf(name, args, output); if (effect) this.note(effect); }
  }
  note(effect: string): void { this.did.set(effect, (this.did.get(effect) ?? 0) + 1); }
}

const watching = new AsyncLocalStorage<Witness>();
export const watched = <T>(witness: Witness | undefined, fn: () => T): T => witness ? watching.run(witness, fn) : fn();
/** Người đang ghi cho lượt chạy này, để mã Python gọi ngược vào Harness cũng được thấy. */
export const witness = (): Witness | undefined => watching.getStore();
/** Dịch vụ bên trong báo điều nó vừa làm xong mà tham số của lệnh không nói lên. */
export const noticed = (effect: string): void => watching.getStore()?.note(effect);
/** Một nút vừa được bấm. Chỉ giữ nút làm thay đổi thật. */
export function pressed(label: string, where = ""): void {
  const name = label.replace(/\s+/g, " ").trim();
  if (name && name.length <= 40 && commits(name)) noticed(`bấm "${name}"${where ? ` trong ${where}` : ""}`);
}
