// Tìm web: có khóa Tavily thì gọi Tavily, không có hoặc hết lượt thì tìm Google trong cửa sổ làm việc của Chrome.
// 0.35.0: Google đòi kiểm tra robot thì nghỉ Google 30 phút và tìm bằng Bing trong cùng Chrome; Bing trong Chrome
// không ra gì thì thử Bing qua HTTP, chỉ nhận khi kết quả khớp câu tìm (Bing trả kết quả rác cho máy gọi liên tục).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseHTML } from "linkedom";
import { runCodeScript, type CodeRunDeps } from "./code-run.js";

export type WebHit = { title: string; url: string; snippet: string };
export type WebSearchResult = { source: "tavily" | "google_chrome" | "bing_chrome" | "bing_http"; results: WebHit[]; note?: string };
export const GOOGLE_REST_MS = 30 * 60_000;
/** Theo thư mục dữ liệu: mỗi harness (và mỗi test) có đồng hồ nghỉ Google riêng. */
const googleRestUntil = new Map<string, number>();

/** Người dùng tự dán khóa vào tệp này trong dataDir; khóa không đi qua config.json, log hay kết quả tool. */
export const TAVILY_KEY_FILE = "tavily-key.txt";
export const SEARCH_TOOLS: readonly string[] = ["coc_coc_browsers", "coc_coc_tab", "coc_coc_inspect"];
const MAX_SNIPPET = 400;

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

async function searchTavily(key: string, query: string, limit: number, fetcher: typeof fetch): Promise<WebHit[]> {
  const response = await fetcher("https://api.tavily.com/search", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, max_results: limit, search_depth: "basic" }), signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json() as any;
  return (Array.isArray(data?.results) ? data.results : []).slice(0, limit)
    .map((r: any) => ({ title: clean(r.title), url: String(r.url ?? ""), snippet: clean(r.content).slice(0, MAX_SNIPPET) }));
}

const SPONSORED = /^(?:Sản phẩm được tài trợ|Kết quả được tài trợ|Được tài trợ|Sponsored|Sponsored (?:results|products))$/i;
const ORGANIC = /^(?:Kết quả trên web|Web results|Kết quả tìm kiếm|Search results)$/i;
/** Dòng của giao diện Google, không thuộc phần tóm tắt của kết quả nào. */
const CHROME_LINE = /^(?:Hình ảnh|Video|Video ngắn|Tin bài hàng đầu|Thông tin tổng quan do AI tạo|Mọi người cũng (?:hỏi|tìm kiếm).*|Mọi người thường tìm.*|Câu hỏi liên quan|Tìm kiếm liên quan|Điều hướng trang|Bản dịch tự động của Google.*|Xem tất cả|Hiện thêm.*|Địa điểm|Doanh nghiệp|Các câu hỏi thường gặp|Images|Videos|AI Overview|People also (?:ask|search for).*|Page navigation|Translated by Google.*|\d+:\d\d)$/i;

function targetUrl(href: string): string | null {
  try {
    let url = new URL(href);
    if (/(^|\.)google\.[a-z.]+$/.test(url.hostname) && url.pathname === "/url") url = new URL(url.searchParams.get("q") ?? url.searchParams.get("url") ?? "");
    if (!/^https?:$/.test(url.protocol) || /(^|\.)(?:google\.[a-z.]+|googleadservices\.com|googleusercontent\.com)$/.test(url.hostname)) return null;
    url.hash = "";
    return url.href;
  } catch { return null; }
}

/**
 * Trang Google không có mốc HTML ổn định. Mốc dùng ở đây: chữ của link kết quả bắt đầu bằng đúng một dòng
 * tiêu đề trên trang và chứa luôn dòng kế (tên trang nguồn). Link trong bài AI tóm tắt không có dạng đó.
 */
export function parseGoogle(text: string, controls: any[], limit: number): WebHit[] {
  const lines = text.split("\n").map(clean).filter(Boolean);
  const anchors = controls.map(c => ({ text: clean(c?.text), url: targetUrl(String(c?.href ?? "")) })).filter(a => a.text.length > 8 && a.url);
  const found: Array<WebHit & { at: number; body: number }> = [];
  const seen = new Set<string>();
  let sponsored = false;
  lines.forEach((line, at) => {
    if (SPONSORED.test(line)) sponsored = true;
    else if (ORGANIC.test(line)) sponsored = false;
    if (line.length < 4 || !lines[at + 1]) return;
    const hit = anchors.find(a => a.text.startsWith(`${line} ${lines[at + 1]}`));
    if (!hit || seen.has(hit.url!)) return;
    seen.add(hit.url!);
    let body = at + 1;
    while (body < lines.length && hit.text.includes(lines[body])) body++;
    if (!sponsored) found.push({ title: line, url: hit.url!, snippet: "", at, body });
  });
  const starts = new Set(found.map(hit => hit.at));
  return found.slice(0, limit).map(({ title, url, body }) => {
    const parts: string[] = [];
    for (let i = body; i < lines.length && parts.length < 3; i++) {
      if (starts.has(i) || CHROME_LINE.test(lines[i]) || ORGANIC.test(lines[i]) || SPONSORED.test(lines[i])) break;
      parts.push(lines[i]);
    }
    return { title, url, snippet: parts.join(" ").slice(0, MAX_SNIPPET) };
  });
}

const CHROME_SCRIPT = (url: string) => `return await withTab(${JSON.stringify(url)}, async t => {
  let page, text = "", before = -1;
  for (let i = 0; i < 12; i++) {
    page = await t.inspect({ op: "page" });
    text = await t.read(30000);
    if (/\\/sorry\\//.test(page.url || "") || (text.length > 600 && text.length === before)) break;
    before = text.length;
    await wait(400);
  }
  const controls = ((await t.inspect({ op: "inspect", limit: 500, detail: "full" })).controls || []).filter(c => c.href && c.text).map(c => ({ text: c.text, href: c.href }));
  return { url: page.url || "", text, controls };
});`;

/** Link kết quả Bing đi qua bing.com/ck/a?...&u=a1<base64url của địa chỉ thật>. */
export function bingTarget(href: string): string | null {
  try {
    let url = new URL(href);
    if (/(^|\.)bing\.com$/.test(url.hostname) && url.pathname.startsWith("/ck/")) {
      const u = url.searchParams.get("u") ?? "";
      if (!u.startsWith("a1")) return null;
      url = new URL(Buffer.from(u.slice(2).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    }
    if (!/^https?:$/.test(url.protocol) || /(^|\.)(?:bing\.com|bingj\.com|msn\.com|microsofttranslator\.com)$/.test(url.hostname)) return null;
    url.hash = "";
    return url.href;
  } catch { return null; }
}

const looksLikeUrl = (line: string) => /›|^https?:\/\/|^www\./i.test(line);

/** Trang Bing đọc trong Chrome: tiêu đề kết quả là chữ của link, đứng riêng một dòng; tóm tắt là các dòng ngay sau. */
export function parseBing(text: string, controls: any[], limit: number): WebHit[] {
  const lines = text.split("\n").map(clean).filter(Boolean);
  const anchors = controls.map(c => ({ title: clean(c?.text), url: bingTarget(String(c?.href ?? "")) }))
    .filter(a => a.url && a.title.length >= 8 && !looksLikeUrl(a.title));
  const titles = new Set(anchors.map(a => a.title));
  const seen = new Set<string>();
  const hits: WebHit[] = [];
  for (const a of anchors) {
    if (seen.has(a.url!)) continue;
    const at = lines.indexOf(a.title);
    if (at < 0) continue;
    seen.add(a.url!);
    const parts: string[] = [];
    for (let i = at + 1; i < lines.length && parts.length < 2; i++) {
      if (titles.has(lines[i])) break;
      if (looksLikeUrl(lines[i]) || lines[i].length < 25) continue;
      parts.push(lines[i]);
    }
    hits.push({ title: a.title, url: a.url!, snippet: parts.join(" ").slice(0, MAX_SNIPPET) });
    if (hits.length >= limit) break;
  }
  return hits;
}

/** HTML trang Bing tải thẳng qua HTTP. */
export function parseBingHtml(html: string, limit: number): WebHit[] {
  const { document } = parseHTML(html) as any;
  const hits: WebHit[] = [];
  for (const li of Array.from(document.querySelectorAll("li.b_algo")) as any[]) {
    const a = li.querySelector("h2 a");
    const url = a ? bingTarget(String(a.getAttribute("href") ?? "")) : null;
    if (!url || hits.some(h => h.url === url)) continue;
    const p = li.querySelector(".b_caption p") ?? li.querySelector("p");
    hits.push({ title: clean(a.textContent), url, snippet: clean(p?.textContent).slice(0, MAX_SNIPPET) });
    if (hits.length >= limit) break;
  }
  return hits;
}

const fold = (s: string) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
const STOP_WORDS = new Set(["va", "cua", "cho", "the", "nao", "la", "co", "khong", "mot", "cac", "nhung", "voi", "or", "and", "ve", "tai", "theo", "so"]);

/** Kết quả có thật sự nói về câu tìm không: Bing gọi thẳng hay trả trang không liên quan (Canva, Wiktionary...). */
export function relevantHits(query: string, hits: WebHit[]): WebHit[] {
  const words = [...new Set(fold(query).replace(/\bsite:\S+/g, " ").split(/[^a-z0-9\/]+/).filter(w => w.length >= 2 && !STOP_WORDS.has(w)))];
  if (!words.length) return hits;
  const need = Math.max(1, Math.ceil(words.length * 0.5));
  return hits.filter(h => {
    const t = fold(`${h.title} ${h.snippet} ${h.url}`);
    return words.filter(w => t.includes(w)).length >= need;
  });
}

async function searchBingHttp(query: string, limit: number, fetcher: typeof fetch): Promise<WebHit[]> {
  const response = await fetcher(`https://www.bing.com/search?${new URLSearchParams({ q: query, setlang: "vi", cc: "VN" })}`, {
    headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "accept-language": "vi,en;q=0.8" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const hits = parseBingHtml(await response.text(), 10);
  const good = relevantHits(query, hits);
  // Trang rác: phần lớn kết quả không chứa chữ của câu tìm.
  if (!good.length || good.length < Math.min(2, hits.length)) throw new Error("Bing trả kết quả không liên quan");
  return good.slice(0, limit);
}

const READ_SCRIPT = (url: string) => `return await withTab(${JSON.stringify(url)}, async t => {
  await wait(1200);
  const page = await t.inspect({ op: "page" });
  const text = await t.readAll();
  return { url: page.url || "", text };
});`;

/** Đọc cả trang bằng Chrome của người dùng (trang cần JavaScript hoặc chặn đọc tự động), tab nền mở rồi đóng. */
export async function readInChrome(url: string, callTool: CodeRunDeps["callTool"], signal?: AbortSignal): Promise<{ url: string; text: string }> {
  let full: unknown;
  const run = await runCodeScript({ code: READ_SCRIPT(url), timeoutMs: 60_000, maxResultChars: 50_000, signal }, {
    checkTool: async name => SEARCH_TOOLS.includes(name) ? null : "Chỉ mở và đọc trang.",
    callTool,
    onEvent: event => { if (event.type === "finish") full = event.value; },
  });
  if (!run.ok) throw new Error(`Không đọc được bằng Chrome: ${run.error}`);
  const page = full as { url: string; text: string };
  return { url: page?.url || url, text: String(page?.text ?? "") };
}

async function searchChrome(query: string, limit: number, callTool: CodeRunDeps["callTool"], signal?: AbortSignal, engine: "google" | "bing" = "google"): Promise<{ hits: WebHit[]; leftover?: number[] }> {
  const url = engine === "bing"
    ? `https://www.bing.com/search?${new URLSearchParams({ q: query, setlang: "vi", cc: "VN" })}`
    : `https://www.google.com/search?${new URLSearchParams({ q: query, hl: "vi", gl: "vn", pws: "0" })}`;
  let full: unknown;
  // Chạy bằng withTab của code_run: cùng cách mở, đóng tab và cùng cổng chặn thanh toán.
  const run = await runCodeScript({ code: CHROME_SCRIPT(url), timeoutMs: 40_000, maxResultChars: 50_000, signal }, {
    checkTool: async name => SEARCH_TOOLS.includes(name) ? null : "web_search chỉ mở và đọc trang tìm kiếm.",
    callTool,
    // Trang dài hơn trần kết quả: giữ giá trị đầy đủ ở đây thay vì ghi ra tệp.
    onEvent: event => { if (event.type === "finish") full = event.value; },
  });
  if (!run.ok) throw new Error(`Không tìm được qua ${engine === "bing" ? "Bing" : "Google"} Chrome: ${run.error}`);
  const page = full as { url: string; text: string; controls: any[] };
  if (engine === "bing") {
    if (/captcha|xác minh bạn là người|verify you are (?:a )?human/i.test(page.text) && page.text.length < 3000) throw new Error("Bing đang đòi kiểm tra robot. Đã dừng, không vượt qua.");
    return { hits: parseBing(page.text, page.controls, limit), leftover: run.leftoverTabs };
  }
  if (/\/sorry\//.test(page.url) || /unusual traffic|lưu lượng truy cập bất thường/i.test(page.text)) {
    throw new Error("Google đang đòi kiểm tra robot. Đã dừng, không vượt qua. Chờ một lúc hoặc để người dùng tự xử lý trong Chrome.");
  }
  return { hits: parseGoogle(page.text, page.controls, limit), leftover: run.leftoverTabs };
}

export type WebSearchDeps = { dataDir: string; callTool: CodeRunDeps["callTool"]; signal?: AbortSignal; fetcher?: typeof fetch; bingHttp?: boolean; now?: () => number };

export async function webSearch(query: string, limit: number, deps: WebSearchDeps): Promise<WebSearchResult> {
  const key = (await readFile(join(deps.dataDir, TAVILY_KEY_FILE), "utf8").catch(() => "")).replace(/^﻿/, "").trim();
  const notes: string[] = [];
  const done = (source: WebSearchResult["source"], results: WebHit[], leftover?: number[]): WebSearchResult => {
    if (!results.length) notes.push("Không đọc được kết quả nào; đổi câu tìm hoặc mở bằng withTab.");
    if (leftover?.length) notes.push(`Chưa đóng được tab tìm kiếm: ${leftover.join(", ")}.`);
    return { source, results, ...(notes.length ? { note: notes.join(" ") } : {}) };
  };
  const message = (error: unknown) => error instanceof Error ? error.message : "không rõ";
  if (key) {
    try { return { source: "tavily", results: await searchTavily(key, query, limit, deps.fetcher ?? fetch) }; }
    catch (error) { notes.push(`Tavily lỗi (${message(error)}), đã tìm qua Google.`); }
  }
  const now = (deps.now ?? Date.now)();
  let robot: Error | null = null;
  let googleEmpty: { leftover?: number[] } | null = null;
  if (now >= (googleRestUntil.get(deps.dataDir) ?? 0)) {
    try {
      const { hits, leftover } = await searchChrome(query, limit, deps.callTool, deps.signal);
      if (hits.length) return done("google_chrome", hits, leftover);
      googleEmpty = { leftover };
    } catch (error) {
      if (!/kiểm tra robot/.test(message(error))) throw error;
      robot = error as Error;
      googleRestUntil.set(deps.dataDir, now + GOOGLE_REST_MS);
      notes.push("Google đòi kiểm tra robot: đã chuyển sang Bing, nghỉ Google 30 phút.");
    }
  } else notes.push("Google đang nghỉ sau lần đòi kiểm tra robot: tìm bằng Bing.");
  let bingError = "";
  try {
    const { hits, leftover } = await searchChrome(query, limit, deps.callTool, deps.signal, "bing");
    if (hits.length) return done("bing_chrome", hits, leftover);
    bingError = "Bing trong Chrome không ra kết quả";
  } catch (error) { bingError = message(error); }
  if (deps.bingHttp) {
    try { return done("bing_http", await searchBingHttp(query, limit, deps.fetcher ?? fetch)); }
    catch (error) { bingError += `; Bing HTTP: ${message(error)}`; }
  }
  if (googleEmpty) return done("google_chrome", [], googleEmpty.leftover);
  throw new Error(`${robot ? robot.message : "Google đang nghỉ sau lần đòi kiểm tra robot."} Bing cũng không được (${bingError}).`);
}
