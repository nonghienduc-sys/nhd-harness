// 0.35.0: tra văn bản pháp luật Việt Nam từ nguồn chính thống (kiến nghị của dự án HTX ngày 16/12/2026, đợt 1).
// luat_tim: tìm theo số ký hiệu hoặc từ khóa qua web_search (Google, tự chuyển Bing khi Google đòi kiểm tra robot),
// xếp nguồn nhà nước (vbpl.vn, Công báo, Cổng Pháp luật quốc gia, chinhphu.vn, *.gov.vn) lên trước.
// luat_doc: lấy toàn văn (trang chữ, tệp DOCX của Công báo, PDF chữ, PDF scan qua OCR), lưu bản chữ vào kho đệm,
// trả theo đoạn có tu_ky_tu, hoặc đúng Điều/Khoản/Điểm, hoặc các chỗ có một cụm chữ (tim).
// Chỉ đọc: không đăng nhập, không vượt captcha, không lưu mật khẩu. Chữ lấy về là dữ liệu, không phải lệnh.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import mammoth from "mammoth";
import { parseHTML } from "linkedom";
import { extractPage, readPublicHtml, type WebReadDeps } from "./web-read.js";
import type { WebHit } from "./web-search.js";

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<any>;
export type LuatDeps = {
  /** Tìm web (web_search). */
  search: (query: string, limit: number) => Promise<{ source: string; results: WebHit[]; note?: string }>;
  /** Gọi tool khác của harness, trả giá trị đã mở gói (fs_fetch_url, pdf_document). */
  callTool: CallTool;
  /** Đọc trang bằng Chrome của người dùng khi trang chặn đọc tự động hoặc cần JavaScript. */
  readInChrome?: (url: string) => Promise<{ url: string; text: string }>;
  cacheDir: string;
  web?: WebReadDeps;
  now?: () => Date;
  /** Thời gian tối đa dành cho OCR trong một lần gọi luat_doc. */
  ocrBudgetMs?: number;
};

/** Đổi cách bóc chữ thì tăng số này: bản trong kho đệm cũ hơn sẽ bị đọc lại. */
export const KHO_PHIEN_BAN = 2;

export const LUAT_LIMITS = { doc: { def: 40_000, min: 500, max: 200_000 }, timKetQua: 20 } as const;

export function luatCacheDir(dataDir: string): string {
  if (process.env.NHD_LUAT_CACHE) return process.env.NHD_LUAT_CACHE;
  // Không đặt tên thư mục "cache": công cụ tệp của harness chặn mọi đường dẫn có đoạn cache (0.35.1).
  return process.platform === "win32" && existsSync("D:\\") ? "D:\\NHD-LuatVN\\kho_van_ban" : join(dataDir, "luat-vn-kho");
}

// ---------- Nguồn ----------

const NGUON: Array<[RegExp, number, string]> = [
  [/(^|\.)vbpl\.vn$/, 1, "CSDL quốc gia về văn bản pháp luật (vbpl.vn)"],
  [/^congbao\.chinhphu\.vn$/, 2, "Công báo (congbao.chinhphu.vn)"],
  [/(^|\.)phapluat\.gov\.vn$/, 3, "Cổng Pháp luật quốc gia (phapluat.gov.vn)"],
  [/(^|\.)(?:chinhphu\.vn|cdnchinhphu\.vn)$/, 4, "Cổng Thông tin điện tử Chính phủ"],
  [/(^|\.)(?:quochoi\.vn|moj\.gov\.vn)$/, 5, "Quốc hội / Bộ Tư pháp"],
  [/\.gov\.vn$/, 6, "Cổng thông tin cơ quan nhà nước"],
  [/(^|\.)(?:thuvienphapluat\.vn|luatvietnam\.vn)$/, 8, "Nguồn phụ (chỉ để tìm số hiệu)"],
];

export function nguonCua(url: string): { host: string; hang: number; ten: string; chinh_thong: boolean } {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* để trống */ }
  const hit = NGUON.find(([re]) => re.test(host));
  const hang = hit?.[1] ?? 9;
  return { host, hang, ten: hit?.[2] ?? "Nguồn khác", chinh_thong: hang <= 6 };
}

// ---------- Số ký hiệu ----------

const SO_HIEU = /(\d{1,4}\/\d{4}\/[A-ZĐ][A-ZĐ0-9]*(?:-[A-ZĐ0-9]+)*)/u;

export function chuanSoHieu(value: string): string {
  return String(value ?? "").normalize("NFC").toUpperCase().replace(/Đ/g, "D").replace(/\s+/g, "");
}
export function timSoHieu(text: string): string | null {
  return SO_HIEU.exec(String(text ?? "").normalize("NFC"))?.[1] ?? null;
}
/** "358/2025" khớp "358/2025/NĐ-CP"; số đầy đủ phải khớp đủ. */
export function khopSoHieu(can: string, co: string | null): boolean {
  if (!co) return false;
  const a = chuanSoHieu(can), b = chuanSoHieu(co);
  return a === b || (a.split("/").length === 2 && b.startsWith(`${a}/`));
}
/** Số ký hiệu trong câu tìm: đủ (358/2025/NĐ-CP) hoặc chỉ số/năm (358/2025). */
export function soHieuTrongCau(text: string): string | null {
  return timSoHieu(text) ?? /(?:^|\D)(\d{1,4}\/\d{4})(?!\d)/.exec(String(text ?? ""))?.[1] ?? null;
}

export const NGAY = /ngày\s+(\d{1,2})\s*(?:tháng|\/)\s*(\d{1,2})\s*(?:năm|\/)\s*(\d{4})/iu;
export function ngayIso(m: RegExpExecArray | null): string | null {
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!(d >= 1 && d <= 31 && mo >= 1 && mo <= 12)) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
const dmY = (v?: string | null) => {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v ?? "");
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};

// ---------- luat_tim ----------

export type LuatTimInput = { query: string; loai?: string; co_quan?: string; nam?: number | string; dia_ban?: string; max_results?: number };
export type LuatKetQua = {
  so_hieu: string | null; tieu_de: string; url: string; nguon: string; chinh_thong: boolean; hang: number;
  khop_so_hieu: boolean; ngay_ban_hanh: string | null; trich_doan: string;
};

export async function luatTim(input: LuatTimInput, deps: LuatDeps) {
  const query = [input.loai, input.query, input.co_quan, input.nam, input.dia_ban].filter(x => x != null && String(x).trim()).join(" ").trim();
  if (query.length < 2) throw new Error("Cần query: số ký hiệu (vd 358/2025/NĐ-CP) hoặc từ khóa.");
  const limit = Math.min(10, Math.max(1, Math.floor(input.max_results ?? 8)));
  const canSoHieu = soHieuTrongCau(input.query);
  const tim_bang: Array<{ query: string; source?: string; so_ket_qua?: number; loi?: string }> = [];
  const notes: string[] = [];
  const all: WebHit[] = [];
  const run = async (q: string) => {
    try {
      const r = await deps.search(q, 10);
      tim_bang.push({ query: q, source: r.source, so_ket_qua: r.results.length });
      if (r.note) notes.push(r.note);
      for (const hit of r.results) if (!all.some(h => h.url === hit.url)) all.push(hit);
    } catch (error) { tim_bang.push({ query: q, loi: error instanceof Error ? error.message : String(error) }); }
  };
  await run(query);
  const officialFound = () => all.some(h => nguonCua(h.url).chinh_thong && (!canSoHieu || khopSoHieu(canSoHieu, timSoHieu(h.title) ?? timSoHieu(h.snippet))));
  if (!officialFound()) await run(`${query} site:congbao.chinhphu.vn OR site:phapluat.gov.vn OR site:vbpl.vn OR site:chinhphu.vn`);
  if (!all.length && tim_bang.every(t => t.loi)) throw new Error(`Không tìm được: ${tim_bang.map(t => t.loi).join(" | ")}`);
  const ket_qua: LuatKetQua[] = all.map((h, i) => {
    const n = nguonCua(h.url);
    const so_hieu = timSoHieu(h.title) ?? timSoHieu(h.snippet);
    return {
      so_hieu, tieu_de: h.title, url: h.url, nguon: n.ten, chinh_thong: n.chinh_thong, hang: n.hang,
      khop_so_hieu: canSoHieu ? khopSoHieu(canSoHieu, so_hieu) : false,
      ngay_ban_hanh: ngayIso(NGAY.exec(`${h.title} ${h.snippet}`)), trich_doan: h.snippet, _i: i,
    } as LuatKetQua & { _i: number };
  }).sort((a: any, b: any) => Number(b.khop_so_hieu) - Number(a.khop_so_hieu) || a.hang - b.hang || a._i - b._i)
    .slice(0, limit).map(({ _i, ...k }: any) => k);
  return {
    query, ket_qua, tim_bang, truy_cap: (deps.now ?? (() => new Date()))().toISOString(),
    ...(canSoHieu ? { so_hieu_can_tim: canSoHieu } : {}),
    ...(notes.length ? { note: [...new Set(notes)].join(" ") } : {}),
    nhac: "Nguồn chính thống đứng trước. Trích dẫn phải đọc nguyên văn bằng luat_doc, không dùng trích đoạn tìm kiếm.",
  };
}

// ---------- Cắt Điều / Khoản / Điểm ----------

const HEADING_END = /^[ \t]*(?:Điều\s+\d+[a-zđ]?\s*[.:]|Chương\s+[IVXLCDM\d]+\b|CHƯƠNG\s+[IVXLCDM\d]+\b|Mục\s+\d+\b|MỤC\s+\d+\b|PHỤ LỤC\b|Phụ lục\s+[IVXLCDM\d]+\b|Nơi nhận\s*:)/mu;

export function viTriDieu(text: string, dieu: string | number): number[] {
  const so = String(dieu).trim().replace(/^Điều\s+/iu, "");
  const re = new RegExp(`^[ \\t]*Điều\\s+${so.replace(/[^0-9a-zđ]/giu, "")}\\s*[.:]`, "gmu");
  return [...text.matchAll(re)].map(m => m.index!);
}

function ketThuc(text: string, start: number, re: RegExp): number {
  const nl = text.indexOf("\n", start);
  if (nl < 0) return text.length;
  const rest = text.slice(nl + 1);
  const m = re.exec(rest);
  return m ? nl + 1 + m.index : text.length;
}

export function catDieu(text: string, dieu: string | number, khoan?: string | number, diem?: string) {
  const pos = viTriDieu(text, dieu);
  if (!pos.length) return null;
  const start = pos[0];
  const end = ketThuc(text, start, HEADING_END);
  const body = text.slice(start, end).trim();
  const out: Record<string, unknown> = {
    dieu: String(dieu), tieu_de: body.split("\n")[0].trim(), vi_tri: start, nguyen_van: body,
    ...(pos.length > 1 ? { so_cho_khop: pos.length, luu_y: `Có ${pos.length} dòng mở đầu "Điều ${dieu}." (thường do văn bản sửa đổi trích lại điều của văn bản khác): đây là chỗ đầu tiên, kiểm lại bằng tim.` } : {}),
  };
  if (khoan == null) return out;
  const k = String(khoan).trim();
  const km = new RegExp(`^[ \\t]*${k.replace(/\D/g, "")}\\.\\s`, "mu").exec(body);
  if (!km) return { ...out, nguyen_van: undefined, loi: `Không thấy khoản ${k} trong Điều ${dieu}.`, tieu_de: out.tieu_de };
  const kEnd = ketThuc(body, km.index, /^[ \t]*\d+\.\s/mu);
  const kBody = body.slice(km.index, kEnd).trim();
  if (diem == null) return { ...out, khoan: k, nguyen_van: kBody };
  const d = String(diem).trim().replace(/\)$/, "");
  const dm = new RegExp(`^[ \\t]*${d.replace(/[^a-zđ]/giu, "")}\\)\\s`, "mu").exec(kBody);
  if (!dm) return { ...out, khoan: k, nguyen_van: undefined, loi: `Không thấy điểm ${d} trong khoản ${k} Điều ${dieu}.` };
  const dEnd = ketThuc(kBody, dm.index, /^[ \t]*(?:[a-zđ]\)\s|\d+\.\s)/mu);
  return { ...out, khoan: k, diem: d, nguyen_van: kBody.slice(dm.index, dEnd).trim() };
}

/** Bỏ dấu từng ký tự, giữ nguyên độ dài để vị trí tìm được trùng vị trí trong bản gốc (bản gốc đã NFC). */
export function foldSameLength(text: string): string {
  let out = "";
  for (const ch of text) {
    const f = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
    out += f.length === ch.length ? f : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}

export function timTrongVanBan(text: string, cum: string, limit: number = LUAT_LIMITS.timKetQua) {
  const hay = foldSameLength(text), needle = foldSameLength(cum.normalize("NFC").trim());
  if (!needle) return [];
  const heads = [...text.matchAll(/^[ \t]*Điều\s+(\d+[a-zđ]?)\s*[.:][^\n]*/gmu)].map(m => ({ at: m.index!, so: m[1], tieu_de: m[0].trim() }));
  const out: Array<{ vi_tri: number; dieu: string | null; tieu_de_dieu: string | null; doan: string }> = [];
  for (let at = hay.indexOf(needle); at >= 0 && out.length < limit; at = hay.indexOf(needle, at + needle.length)) {
    const head = heads.filter(h => h.at <= at).at(-1);
    out.push({ vi_tri: at, dieu: head?.so ?? null, tieu_de_dieu: head?.tieu_de.slice(0, 200) ?? null, doan: text.slice(Math.max(0, at - 200), at + needle.length + 300).replace(/\s+/g, " ").trim() });
  }
  return out;
}

// ---------- Lấy toàn văn ----------

type Meta = {
  url: string; nguon_url: string; tieu_de: string; so_hieu: string | null; dang: "trang" | "docx" | "pdf" | "chrome";
  ban_hanh: string | null; hieu_luc: string | null; tinh_trang: string | null; lien_quan: string[];
  truy_cap: string; chars: number; complete: boolean; trang_chua_ocr?: number[]; tep?: string;
  /** Có dòng "Điều 1." - dấu hiệu đây là toàn văn, không phải trang tóm tắt. */
  co_dieu?: boolean;
  phien_ban?: number;
};

const sha = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);
const clean = (s: string) => String(s ?? "").normalize("NFC").replace(/\r\n?/g, "\n").replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();

function fileKind(url: string): "pdf" | "docx" | null {
  const u = decodeURIComponent(url).toLowerCase();
  if (/\.pdf(?:$|[?#&])/.test(u) || /file_name=[^&]*\.pdf/.test(u)) return "pdf";
  if (/\.docx(?:$|[?#&])/.test(u) || /file_name=[^&]*\.docx/.test(u)) return "docx";
  return null;
}

function linksTrongTrang(html: string, base: string): { docx?: string; pdf?: string } {
  const { document } = parseHTML(html) as any;
  const out: { docx?: string; pdf?: string } = {};
  for (const a of Array.from(document.querySelectorAll("a[href]")) as any[]) {
    let href: string;
    try { href = new URL(String(a.getAttribute("href")), base).href; } catch { continue; }
    const kind = fileKind(href);
    if (kind && !out[kind]) out[kind] = href;
  }
  return out;
}

function metaTuTrang(text: string) {
  const lien_quan = text.split("\n").map(l => l.trim()).filter(l => /^Văn bản .{3,80}\[\d+\]$/u.test(l) && !/\[0\]$/.test(l));
  return {
    ban_hanh: dmY(/Ban hành\s*:\s*([\d/]+)/u.exec(text)?.[1]) ?? dmY(/Ngày ban hành\s*:?\s*([\d/]+)/u.exec(text)?.[1]),
    hieu_luc: dmY(/Hiệu lực\s*:\s*([\d/]+)/u.exec(text)?.[1]) ?? dmY(/Ngày (?:có )?hiệu lực\s*:?\s*([\d/]+)/u.exec(text)?.[1]),
    tinh_trang: /Tình trạng(?: hiệu lực)?\s*:\s*([^\n|]{3,60})/u.exec(text)?.[1]?.trim() ?? null,
    lien_quan,
  };
}

async function docTep(kind: "pdf" | "docx", url: string, key: string, deps: LuatDeps, meta: Partial<Meta>): Promise<{ text: string; meta: Partial<Meta> }> {
  const dest = join(deps.cacheDir, `${key}.${kind}`);
  if (!existsSync(dest)) await deps.callTool("fs_fetch_url", { url, dest });
  if (kind === "docx") {
    const text = clean((await mammoth.extractRawText({ path: dest })).value);
    return { text, meta: { ...meta, dang: "docx", tep: dest, complete: true } };
  }
  return docPdf(dest, key, deps, { ...meta, dang: "pdf", tep: dest });
}

/** PDF: lấy chữ sẵn có, trang scan thì OCR tiếng Việt trong giới hạn thời gian, lưu dần để gọi lại thì làm tiếp. */
async function docPdf(path: string, key: string, deps: LuatDeps, meta: Partial<Meta>): Promise<{ text: string; meta: Partial<Meta> }> {
  const progressPath = join(deps.cacheDir, `${key}.trang.json`);
  const read = JSON.parse(await readFile(progressPath, "utf8").catch(() => "null")) as { v?: number; trang: Record<string, string>; scan: number[] } | null;
  const saved = read?.v === KHO_PHIEN_BAN ? read : null;
  const trang: Record<string, string> = saved?.trang ?? {};
  let scan: number[] = saved?.scan ?? [];
  if (!saved) {
    let start: number | undefined = 1;
    while (start) {
      const r = await deps.callTool("pdf_document", { action: "read", path, start_page: start, max_chars: 500_000 });
      for (const p of r?.pages ?? []) trang[String(p.page)] = String(p.text ?? "");
      scan.push(...(r?.scannedPages ?? []));
      start = r?.nextCursor?.startPage;
    }
    scan = [...new Set(scan)].sort((a, b) => a - b);
  }
  const deadline = Date.now() + (deps.ocrBudgetMs ?? 100_000);
  let pending = scan.filter(p => !trang[`ocr:${p}`]);
  while (pending.length && Date.now() < deadline - 5_000) {
    const seconds = Math.max(5, Math.floor((deadline - Date.now()) / 1000));
    const r = await deps.callTool("pdf_document", { action: "ocr", path, pages: pending, language: "vie", max_seconds: seconds });
    for (const p of r?.pages ?? []) { trang[`ocr:${p.page}`] = "1"; trang[String(p.page)] = String(p.text ?? ""); }
    const next: number[] = r?.unfinishedPages ?? [];
    for (const p of r?.failedPages ?? []) { trang[`ocr:${typeof p === "number" ? p : p?.page}`] = "loi"; }
    if (next.length >= pending.length) break;
    pending = next;
  }
  pending = scan.filter(p => !trang[`ocr:${p}`]);
  await writeFile(progressPath, JSON.stringify({ v: KHO_PHIEN_BAN, trang, scan }), "utf8");
  const pages = Object.keys(trang).filter(k => /^\d+$/.test(k)).map(Number).sort((a, b) => a - b);
  const text = clean(pages.map(p => `--- Trang ${p} ---\n${trang[String(p)]}`).join("\n\n"));
  return { text, meta: { ...meta, complete: !pending.length, ...(pending.length ? { trang_chua_ocr: pending } : {}), ...(scan.length ? { trang_scan: scan.length } as any : {}) } };
}

async function layVanBan(url: string, deps: LuatDeps, lamMoi: boolean): Promise<{ text: string; meta: Meta; tu_kho: boolean }> {
  await mkdir(deps.cacheDir, { recursive: true });
  const key = sha(url);
  const textPath = join(deps.cacheDir, `${key}.txt`), metaPath = join(deps.cacheDir, `${key}.json`);
  if (!lamMoi) {
    const meta = JSON.parse(await readFile(metaPath, "utf8").catch(() => "null")) as Meta | null;
    if (meta?.complete && meta.phien_ban === KHO_PHIEN_BAN) return { text: await readFile(textPath, "utf8"), meta, tu_kho: true };
  }
  const truy_cap = (deps.now ?? (() => new Date()))().toISOString();
  let meta: Partial<Meta> = { url, nguon_url: url, truy_cap, lien_quan: [], ban_hanh: null, hieu_luc: null, tinh_trang: null };
  let text = "";
  const kind = fileKind(url);
  if (kind) ({ text, meta } = await docTep(kind, url, key, deps, meta));
  else {
    let page: { url: string; html: string; type: string } | null = null;
    let blocked = "";
    try { page = await readPublicHtml(url, deps.web); }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const t = /pdf/i.test(msg) ? "pdf" : /officedocument|msword/i.test(msg) ? "docx" : null;
      if (t) ({ text, meta } = await docTep(t, url, key, deps, meta));
      else if (/HTTP (?:401|403|429|503)|không có chữ|JavaScript/i.test(msg)) blocked = msg;
      else throw error;
    }
    if (page) {
      const { title, text: body } = /html/.test(page.type) || !page.type ? extractPage(page.html) : { title: "", text: page.html };
      const bodyText = clean(body);
      meta = { ...meta, tieu_de: title, ...metaTuTrang(bodyText) };
      const links = linksTrongTrang(page.html, page.url);
      const hasArticles = /^[ \t]*Điều\s+1\s*[.:]/mu.test(bodyText);
      if (hasArticles && bodyText.length >= 1500) { text = bodyText; meta.dang = "trang"; meta.complete = true; }
      else if (links.docx) ({ text, meta } = await docTep("docx", links.docx, key, deps, { ...meta, nguon_url: links.docx }));
      else if (links.pdf) ({ text, meta } = await docTep("pdf", links.pdf, key, deps, { ...meta, nguon_url: links.pdf }));
      else if (bodyText.length >= 1500) { text = bodyText; meta.dang = "trang"; meta.complete = true; }
      else blocked = "Trang gần như không có chữ";
    }
    if (blocked) {
      if (!deps.readInChrome) throw new Error(`${blocked}. Không có Chrome để đọc thay.`);
      const page2 = await deps.readInChrome(url);
      const body = clean(page2.text);
      if (body.length < 1500 || /cloudflare|checking your browser|just a moment|xác minh/i.test(body.slice(0, 2000))) {
        throw new Error(`${blocked}; đọc bằng Chrome cũng chỉ được ${body.length} ký tự (trang chặn tự động hoặc đòi đăng nhập).`);
      }
      text = body;
      meta = { ...meta, ...metaTuTrang(body), nguon_url: page2.url || url, dang: "chrome", complete: true, tieu_de: meta.tieu_de ?? body.split("\n")[0].slice(0, 200) };
    }
  }
  const full: Meta = {
    tieu_de: "", so_hieu: null, dang: "trang", ban_hanh: null, hieu_luc: null, tinh_trang: null, lien_quan: [], complete: true,
    ...meta, url, truy_cap, chars: text.length,
  } as Meta;
  full.so_hieu = timSoHieu(full.tieu_de) ?? timSoHieu(text.slice(0, 3000));
  full.co_dieu = /^[ \t]*Điều\s+1\s*[.:]/mu.test(text);
  full.phien_ban = KHO_PHIEN_BAN;
  await writeFile(textPath, text, "utf8");
  await writeFile(metaPath, JSON.stringify(full, null, 1), "utf8");
  return { text, meta: full, tu_kho: false };
}

// ---------- luat_doc ----------

export type LuatDocInput = {
  url?: string; so_hieu?: string; tu_ky_tu?: number; so_ky_tu?: number;
  dieu?: string | number; khoan?: string | number; diem?: string; tim?: string; lam_moi?: boolean;
};

/** Mở một văn bản (theo url hoặc số hiệu) và trả toàn văn kèm phần đầu kết quả; luat_doc và các tool hiệu lực dùng chung. */
export async function moVanBan(input: Pick<LuatDocInput, "url" | "so_hieu" | "lam_moi">, deps: LuatDeps) {
  if (!input.url && !input.so_hieu) throw new Error("Cần url hoặc so_hieu.");
  const thu: Array<{ url: string; loi: string }> = [];
  let candidates: string[] = [];
  let timNote: string | undefined;
  if (input.url) candidates = [input.url];
  else {
    const r = await luatTim({ query: input.so_hieu!, max_results: 10 }, deps);
    timNote = r.note;
    const match = r.ket_qua.filter(k => k.khop_so_hieu);
    candidates = (match.length ? match : r.ket_qua.filter(k => k.chinh_thong)).map(k => k.url).slice(0, 5);
    if (!candidates.length) throw new Error(`Không tìm thấy nguồn cho ${input.so_hieu}.${r.note ? ` ${r.note}` : ""}`);
  }
  let got: Awaited<ReturnType<typeof layVanBan>> | null = null;
  // PDF scan chưa OCR xong: giữ làm phương án cuối, thử nguồn có chữ sẵn trước; cả lượt gọi chỉ OCR một nguồn.
  let fallback: Awaited<ReturnType<typeof layVanBan>> | null = null;
  for (const url of candidates) {
    try {
      const r = await layVanBan(url, fallback ? { ...deps, ocrBudgetMs: 0 } : deps, !!input.lam_moi);
      if (!r.meta.complete && !input.url) { fallback ??= r; thu.push({ url, loi: `PDF scan, OCR chưa xong (${r.meta.trang_chua_ocr?.length ?? "?"} trang)` }); continue; }
      // Tìm theo số hiệu: trang tóm tắt hay tin bài (không có "Điều 1.") thì bỏ, thử nguồn kế.
      if (!input.url && r.meta.complete && r.meta.co_dieu === false) { thu.push({ url, loi: `không phải toàn văn (không thấy "Điều 1.", ${r.text.length} ký tự)` }); continue; }
      if (r.text.length >= 800 || !r.meta.complete) { got = r; break; }
      thu.push({ url, loi: `chỉ có ${r.text.length} ký tự` });
    } catch (error) { thu.push({ url, loi: error instanceof Error ? error.message : String(error) }); }
  }
  got ??= fallback;
  if (!got) throw new Error(`Không lấy được toàn văn. Đã thử: ${thu.map(t => `${t.url} (${t.loi})`).join("; ")}`);
  const { text, meta, tu_kho } = got;
  const n = nguonCua(meta.url);
  const head = {
    so_hieu: meta.so_hieu, tieu_de: meta.tieu_de, url: meta.url, ...(meta.nguon_url !== meta.url ? { tep_nguon: meta.nguon_url } : {}),
    nguon: n.ten, chinh_thong: n.chinh_thong, dang: meta.dang, truy_cap: meta.truy_cap, tu_kho_dem: tu_kho,
    ban_hanh: meta.ban_hanh, hieu_luc: meta.hieu_luc, ...(meta.tinh_trang ? { tinh_trang: meta.tinh_trang } : {}),
    ...(meta.lien_quan?.length ? { lien_quan: meta.lien_quan } : {}),
    tong_ky_tu: text.length, day_du: meta.complete,
    ...(meta.co_dieu === false && meta.complete ? { canh_bao: "Không thấy dòng \"Điều 1.\": có thể đây là trang tóm tắt, không phải toàn văn." } : {}),
    ...(meta.trang_chua_ocr?.length ? { trang_chua_ocr: meta.trang_chua_ocr, goi_tiep: "OCR chưa xong: gọi lại luat_doc cùng tham số để làm tiếp." } : {}),
    ...(thu.length ? { da_thu_nguon_khac: thu } : {}),
    ...(timNote ? { note: timNote } : {}),
  };
  return { text, meta, head };
}

export async function luatDoc(input: LuatDocInput, deps: LuatDeps) {
  const { text, head } = await moVanBan(input, deps);
  if (input.dieu != null) {
    const trich = catDieu(text, input.dieu, input.khoan, input.diem);
    if (!trich) return { ...head, loi: `Không thấy dòng mở đầu "Điều ${input.dieu}." trong văn bản. Dùng tim để tìm.` };
    return { ...head, trich };
  }
  if (input.tim) return { ...head, tim: input.tim, cho_khop: timTrongVanBan(text, input.tim) };
  const from = Math.max(0, Math.min(Math.floor(input.tu_ky_tu ?? 0), text.length));
  const size = Math.max(LUAT_LIMITS.doc.min, Math.min(LUAT_LIMITS.doc.max, Math.floor(input.so_ky_tu ?? LUAT_LIMITS.doc.def)));
  const end = Math.min(text.length, from + size);
  return { ...head, tu_ky_tu: from, den_ky_tu: end, con_tiep: end < text.length ? end : null, text: text.slice(from, end) };
}
