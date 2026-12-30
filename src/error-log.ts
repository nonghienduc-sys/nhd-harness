// 0.45.0: sổ lỗi chung của Harness. Ngày 31/12/2026 anh Đức dặn: sổ này phải nằm trong Harness để AI nào đang làm việc cũng ghi được,
// và trước khi sửa Harness thì phải xem. Tệp chữ là bản gốc duy nhất, chỉ nối thêm; ở đây chỉ đọc nó ra thành từng lỗi còn mở.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { foldText } from "./brain-rank.js";
import { redact } from "./security.js";
import { hideSecrets } from "./memory-text.js";

export const errorLogPath = (config: { errorLogPath?: string; dataDir: string }): string => config.errorLogPath?.trim() || join(config.dataDir, "SO_LOI_HARNESS.md");

export type LoggedError = { ma: string; luc: string; cong_cu: string; loi: string; cach_tam?: string; /** Đã ghi là sửa ở đâu. */ da_sua?: string };
const two = (n: number) => String(n).padStart(2, "0");
const stamp = (at: Date) => `${two(at.getDate())}/${two(at.getMonth() + 1)}/${at.getFullYear()} ${two(at.getHours())}:${two(at.getMinutes())}`;
/** Một dòng, không có dấu ngăn cột, không có khóa bí mật. */
const cell = (text: string | undefined, max: number) => {
  const plain = redact(hideSecrets(String(text ?? ""))).replace(/\s+/g, " ").replace(/\s*\|\s*/g, " / ").replace(/#L(?=[0-9a-f]{6}\b)/g, "# L").trim();
  return plain.length <= max ? plain : plain.slice(0, max - 1).trimEnd() + "…";
};
const codeOf = (text: string) => createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 6);

const DAY = /(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?!\d)|(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/;
/** Mốc "đã rà": mọi lỗi ghi trước dòng này coi như đã xem. */
const REVIEWED = /\|\s*ĐÃ RÀ SỔ\s*\|/, FIXED = /\|\s*ĐÃ SỬA((?:[\s,]*#L[0-9a-f]{6})+)\s*(?:\||$)/;

/**
 * Mỗi lỗi là một dòng "- ngày giờ | công cụ | lỗi | …" hoặc một mục mở bằng "## ngày giờ". AI vẫn quen nối tay bằng fs_append nên hai kiểu cũ đều được đọc.
 * Mã của dòng ghi tay tính từ chính chữ của nó: sổ chỉ nối thêm nên mã ấy không đổi.
 */
export function readErrors(text: string): LoggedError[] {
  const lines = text.normalize("NFC").split(/\r?\n/);
  let from = 0;
  lines.forEach((line, i) => { if (REVIEWED.test(line)) from = i + 1; });
  const found: LoggedError[] = [], fixed = new Map<string, string>();
  let section: LoggedError | undefined;
  for (const line of lines.slice(from)) {
    const done = FIXED.exec(line);
    if (done) { for (const m of done[1].matchAll(/#L([0-9a-f]{6})/g)) fixed.set("L" + m[1], line.slice(done.index + done[0].length).trim() || "đã sửa"); section = undefined; continue; }
    const heading = /^#{2,3}\s+/.test(line), body = line.replace(/^(?:#{2,3}|[-*|])\s*/, "").trim(), day = DAY.exec(body);
    const starts = day && day.index < 30 && (heading || /^[-*|]\s|^\d/.test(line) && body.includes("|"));
    if (!starts) {
      // Mục viết thành nhiều dòng: dòng đầu có chữ là nội dung lỗi.
      if (section && body && !section.loi) section.loi = cell(body, 300);
      continue;
    }
    const own = /#(L[0-9a-f]{6})\s*$/.exec(body), cells = body.replace(/\s*\|?\s*#L[0-9a-f]{6}\s*$/, "").split("|").map(x => x.trim());
    if (/đã sửa/i.test(cells[0]) && heading) { section = undefined; continue; }
    const error: LoggedError = { ma: own?.[1] ?? "L" + codeOf(line), luc: cells[0].slice(0, 40), cong_cu: "", loi: "" };
    if (heading) { error.luc = body.slice(day.index, day.index + 17).replace(/[^\d/: -]+.*$/, "").trim(); error.cong_cu = cell(body.slice(day.index + error.luc.length).replace(/^[\s|·–—:-]+/, ""), 120); section = error; }
    else {
      error.cong_cu = cell(cells[1], 120); error.loi = cell(cells[2] ?? "", 300); section = undefined;
      const way = cells.slice(3).find(x => /^(?:cách tạm|xử lý tạm|tạm)\b/i.test(x));
      if (way) error.cach_tam = cell(way.replace(/^(?:cách tạm|xử lý tạm|tạm)\s*:?\s*/i, ""), 300);
    }
    found.push(error);
  }
  for (const error of found) if (fixed.has(error.ma)) error.da_sua = fixed.get(error.ma);
  return found;
}

const words = (text: string) => new Set(foldText(text).split(/[^a-z0-9_]+/).filter(x => x.length > 2));
/** Cùng một lỗi: cùng công cụ và hơn nửa số chữ của câu ngắn hơn có trong câu kia. */
function same(a: Pick<LoggedError, "cong_cu" | "loi">, b: Pick<LoggedError, "cong_cu" | "loi">): boolean {
  const name = (x: string) => new Set(x.toLowerCase().match(/[a-z][a-z0-9]*(?:_[a-z0-9]+)+/g) ?? [x.toLowerCase().trim()]);
  const left = name(a.cong_cu), tools = [...name(b.cong_cu)].some(x => left.has(x));
  const p = words(a.loi), q = words(b.loi), small = Math.min(p.size, q.size);
  return tools && small > 0 && [...p].filter(x => q.has(x)).length / small > 0.5;
}

export type ErrorNote = { cong_cu: string; loi: string; boi_canh?: string; cach_tam?: string; ai?: string };
export function errorLine(note: ErrorNote, version: string, now = new Date()): { ma: string; line: string } {
  const cells = [stamp(now), cell(note.cong_cu, 120), cell(note.loi, 600), ...(note.boi_canh ? [cell(note.boi_canh, 400)] : []),
    ...(note.cach_tam ? ["Tạm: " + cell(note.cach_tam, 400)] : []), `${cell(note.ai, 40) || "AI"}, bản ${version}`];
  const line = "- " + cells.join(" | "), ma = "L" + codeOf(line + now.getTime());
  return { ma, line: `${line} | #${ma}` };
}
export const fixedLine = (codes: string[], how: string, version: string, now = new Date()) => `- ${stamp(now)} | ĐÃ SỬA ${codes.map(x => "#" + x).join(", ")} | ${cell(how, 600)}, ghi lúc chạy bản ${version}`;

export const readErrorLog = (path: string): LoggedError[] => existsSync(path) ? readErrors(readFileSync(path, "utf8")) : [];

/** Lỗi giống lỗi vừa gặp: lần gần nhất có cách tạm, và nó đã được ghi là sửa chưa. */
export function seenBefore(errors: LoggedError[], note: ErrorNote) {
  const alike = errors.filter(x => same(x, note)), last = alike.at(-1);
  if (!last) return undefined;
  const way = [...alike].reverse().find(x => x.cach_tam)?.cach_tam;
  return { so_lan_truoc: alike.length, lan_gan_nhat: last.luc, ...(way ? { cach_tam: way } : {}), ...(last.da_sua ? { tung_sua: last.da_sua } : {}) };
}

/** Lỗi còn mở, gộp những lần giống nhau, lỗi lặp nhiều đứng trước. */
export function openErrors(errors: LoggedError[], query = "") {
  const want = [...words(query)], groups: { errors: LoggedError[] }[] = [];
  for (const error of errors) {
    if (error.da_sua) continue;
    const text = foldText(`${error.cong_cu} ${error.loi}`);
    if (want.some(x => !text.includes(x))) continue;
    const group = groups.find(g => same(g.errors[0], error));
    if (group) group.errors.push(error); else groups.push({ errors: [error] });
  }
  return groups.map(({ errors: all }) => { const last = all.at(-1)!, way = [...all].reverse().find(x => x.cach_tam)?.cach_tam;
    return { so_lan: all.length, cong_cu: last.cong_cu, loi: last.loi, lan_cuoi: last.luc, ...(way ? { cach_tam: way } : {}), ma: all.map(x => x.ma) }; })
    .sort((a, b) => b.so_lan - a.so_lan);
}
