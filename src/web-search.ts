// Tìm web: có khóa Tavily thì gọi Tavily, không có hoặc hết lượt thì tìm Google trong cửa sổ làm việc của Chrome.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { runCodeScript, type CodeRunDeps } from "./code-run.js";

export type WebHit = { title: string; url: string; snippet: string };
export type WebSearchResult = { source: "tavily" | "google_chrome"; results: WebHit[]; note?: string };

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

async function searchChrome(query: string, limit: number, callTool: CodeRunDeps["callTool"], signal?: AbortSignal): Promise<{ hits: WebHit[]; leftover?: number[] }> {
  const url = `https://www.google.com/search?${new URLSearchParams({ q: query, hl: "vi", gl: "vn", pws: "0" })}`;
  let full: unknown;
  // Chạy bằng withTab của code_run: cùng cách mở, đóng tab và cùng cổng chặn thanh toán.
  const run = await runCodeScript({ code: CHROME_SCRIPT(url), timeoutMs: 40_000, maxResultChars: 50_000, signal }, {
    checkTool: async name => SEARCH_TOOLS.includes(name) ? null : "web_search chỉ mở và đọc trang tìm kiếm.",
    callTool,
    // Trang dài hơn trần kết quả: giữ giá trị đầy đủ ở đây thay vì ghi ra tệp.
    onEvent: event => { if (event.type === "finish") full = event.value; },
  });
  if (!run.ok) throw new Error(`Không tìm được qua Google Chrome: ${run.error}`);
  const page = full as { url: string; text: string; controls: any[] };
  if (/\/sorry\//.test(page.url) || /unusual traffic|lưu lượng truy cập bất thường/i.test(page.text)) {
    throw new Error("Google đang đòi kiểm tra robot. Đã dừng, không vượt qua. Chờ một lúc hoặc để người dùng tự xử lý trong Chrome.");
  }
  return { hits: parseGoogle(page.text, page.controls, limit), leftover: run.leftoverTabs };
}

export async function webSearch(query: string, limit: number, deps: { dataDir: string; callTool: CodeRunDeps["callTool"]; signal?: AbortSignal; fetcher?: typeof fetch }): Promise<WebSearchResult> {
  const key = (await readFile(join(deps.dataDir, TAVILY_KEY_FILE), "utf8").catch(() => "")).replace(/^﻿/, "").trim();
  let note: string | undefined;
  if (key) {
    try { return { source: "tavily", results: await searchTavily(key, query, limit, deps.fetcher ?? fetch) }; }
    catch (error) { note = `Tavily lỗi (${error instanceof Error ? error.message : "không rõ"}), đã tìm qua Google.`; }
  }
  const { hits: results, leftover } = await searchChrome(query, limit, deps.callTool, deps.signal);
  if (!results.length) note = [note, "Không đọc được kết quả nào; đổi câu tìm hoặc mở bằng withTab."].filter(Boolean).join(" ");
  if (leftover?.length) note = [note, `Chưa đóng được tab tìm kiếm: ${leftover.join(", ")}.`].filter(Boolean).join(" ");
  return { source: "google_chrome", results, ...(note ? { note } : {}) };
}
