// Đọc phần chữ chính của một trang công khai qua HTTP: không mở trình duyệt, không cookie.
// Địa chỉ được kiểm ngay trong lookup của kết nối, nên địa chỉ đã kiểm cũng là địa chỉ được nối.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

export const WEB_READ_LIMITS = { maxChars: { def: 8_000, min: 200, max: 200_000 }, timeoutMs: 20_000, maxBytes: 3_000_000, maxRedirects: 5 } as const;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; compatible; NHD-WebRead/1.0)";
/** Ít chữ hơn mức này thì trang nhiều khả năng dựng bằng JavaScript hoặc đòi đăng nhập. */
const THIN_TEXT = 200;

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(net, bits, "ipv4");
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
// Dải IPv6 bọc một địa chỉ IPv4 hoặc chỉ dùng làm tài liệu.
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) blocked.addSubnet(net, bits, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  return family === 6 && publicV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

const privateError = (host: string) => new Error(`Địa chỉ nội bộ, không đọc: ${host}`);

export type WebReadDeps = { isAllowed?: (address: string) => boolean; timeoutMs?: number };
type Page = { url: string; status: number; type: string; body: Buffer; cut: boolean };

function parseUrl(value: string, base?: string): URL {
  let url: URL;
  try { url = new URL(value, base); } catch { throw new Error("URL không hợp lệ."); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Chỉ đọc http hoặc https.");
  if (url.username || url.password) throw new Error("Không đọc URL kèm tên đăng nhập.");
  return url;
}

function open(url: URL, signal: AbortSignal, allowed: (address: string) => boolean, encoding: string): Promise<IncomingMessage> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !allowed(host)) throw privateError(host);
  const lookup = (name: string, options: any, done: any) => dnsLookup(name, { ...options, all: true }, (error, found) => {
    if (error) return done(error);
    const list = found as unknown as LookupAddress[];
    if (!list.length || list.some(item => !allowed(item.address))) return done(privateError(name));
    if (options?.all) done(null, list); else done(null, list[0].address, list[0].family);
  });
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
      lookup, signal, agent: false,
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5", "accept-language": "vi,en;q=0.8", "accept-encoding": encoding },
    }, resolve);
    request.on("error", reject);
    request.end();
  });
}

/** Every hop is checked again, so a public page cannot redirect to an address inside the network. */
export async function openPublicUrl(address: string, signal: AbortSignal, allowed: (address: string) => boolean = isPublicAddress, encoding = "gzip, deflate, br"): Promise<{ response: IncomingMessage; url: URL }> {
  let url = parseUrl(address);
  for (let hop = 0; ; hop++) {
    const response = await open(url, signal, allowed, encoding);
    const status = response.statusCode ?? 0, next = response.headers.location;
    if (status < 300 || status >= 400 || !next) return { response, url };
    response.destroy();
    if (hop >= WEB_READ_LIMITS.maxRedirects) throw new Error("Trang chuyển hướng quá nhiều lần.");
    url = parseUrl(next, url.href);
  }
}

async function readBody(response: IncomingMessage): Promise<{ body: Buffer; cut: boolean }> {
  const encoding = String(response.headers["content-encoding"] ?? "").trim().toLowerCase();
  const decoder = encoding === "gzip" || encoding === "x-gzip" ? createGunzip() : encoding === "br" ? createBrotliDecompress() : encoding === "deflate" ? createInflate() : null;
  if (decoder) response.on("error", error => decoder.destroy(error));
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of decoder ? response.pipe(decoder) : response) {
      chunks.push(chunk as Buffer);
      size += (chunk as Buffer).length;
      if (size >= WEB_READ_LIMITS.maxBytes) return { body: Buffer.concat(chunks).subarray(0, WEB_READ_LIMITS.maxBytes), cut: true };
    }
    return { body: Buffer.concat(chunks), cut: false };
  } finally { response.destroy(); }
}

async function fetchPage(address: string, deps: WebReadDeps): Promise<Page> {
  const timeoutMs = deps.timeoutMs ?? WEB_READ_LIMITS.timeoutMs;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const { response, url } = await openPublicUrl(address, signal, deps.isAllowed);
    const status = response.statusCode ?? 0, type = String(response.headers["content-type"] ?? "").toLowerCase();
    if (status >= 400) {
      response.destroy();
      throw new Error(`Trang trả HTTP ${status}.${[401, 403, 429, 503].includes(status) ? " Trang chặn đọc tự động hoặc đòi đăng nhập: mở bằng withTab." : ""}`);
    }
    if (type && !/^(?:text\/|application\/(?:xhtml\+xml|xml|json|ld\+json|rss\+xml|atom\+xml))/.test(type)) {
      response.destroy();
      throw new Error(`Không phải trang chữ (${type.split(";")[0]}).${type.includes("pdf") ? " Tải về bằng fs_fetch_url rồi dùng pdf_document." : ""}`);
    }
    return { url: url.href, status, type, ...await readBody(response) };
  } catch (error) {
    if (signal.aborted) throw new Error(`Trang không trả lời xong trong ${Math.round(timeoutMs / 1000)} giây.`);
    throw error;
  }
}

function decode(body: Buffer, type: string): string {
  const name = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString("latin1"))?.[1] ?? "utf-8";
  try { return new TextDecoder(name).decode(body); } catch { return new TextDecoder().decode(body); }
}

const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "IFRAME", "HEAD", "BUTTON", "SELECT"]);
const BLOCK = new Set(["P", "DIV", "SECTION", "ARTICLE", "MAIN", "HEADER", "FOOTER", "ASIDE", "NAV", "UL", "OL", "LI", "TABLE", "TR", "BLOCKQUOTE", "PRE", "FIGURE", "FIGCAPTION", "H1", "H2", "H3", "H4", "H5", "H6", "DT", "DD", "HR", "FORM"]);

/** textContent dính các đoạn vào nhau; hàm này giữ xuống dòng, gạch đầu dòng và cột bảng. */
function blockText(root: any): string {
  const out: string[] = [];
  const walk = (node: any) => {
    if (node.nodeType === 3) { out.push(String(node.nodeValue ?? "").replace(/\s+/g, " ")); return; }
    if (node.nodeType !== 1) return;
    const tag = String(node.tagName).toUpperCase();
    if (SKIP.has(tag)) return;
    if (tag === "BR") { out.push("\n"); return; }
    if (BLOCK.has(tag)) out.push("\n");
    if (tag === "LI") out.push("- ");
    if (/^H[1-6]$/.test(tag)) out.push("#".repeat(Number(tag[1])) + " ");
    for (const child of node.childNodes) walk(child);
    if (tag === "TD" || tag === "TH") out.push(" | ");
    if (BLOCK.has(tag)) out.push("\n");
  };
  walk(root);
  return out.join("").split("\n").map(line => line.replace(/\s+/g, " ").trim().replace(/(?: ?\|)+$/, ""))
    .filter(line => line && !/^(?:-|#+)$/.test(line)).join("\n");
}

export function extractPage(html: string): { title: string; text: string } {
  const { document } = parseHTML(/<html[\s>]/i.test(html) ? html : `<!doctype html><html><body>${html}</body></html>`) as any;
  const title = String(document.querySelector("title")?.textContent ?? "").replace(/\s+/g, " ").trim();
  // Readability sửa thẳng vào cây, nên lấy chữ toàn trang trước.
  const whole = document.body ? blockText(document.body) : "";
  let article: any = null;
  try { article = new Readability<any>(document, { serializer: node => node }).parse(); } catch { /* dùng chữ toàn trang */ }
  const main = article?.content ? blockText(article.content) : "";
  return { title: String(article?.title || title).trim(), text: main.length >= THIN_TEXT ? main : whole };
}

/** HTML (hoặc chữ) của một trang công khai, chưa bóc phần chính: cho công cụ cần tìm link tệp trong trang. */
export async function readPublicHtml(address: string, deps: WebReadDeps = {}): Promise<{ url: string; type: string; html: string; cut: boolean }> {
  const page = await fetchPage(address, deps);
  return { url: page.url, type: page.type, html: decode(page.body, page.type), cut: page.cut };
}

/** from (0.35.0): đọc tiếp từ ký tự thứ from, next_from là chỗ đọc tiếp khi còn chữ. */
export async function webRead(address: string, maxChars: number = WEB_READ_LIMITS.maxChars.def, deps: WebReadDeps = {}, from = 0) {
  const page = await fetchPage(address, deps);
  const raw = decode(page.body, page.type);
  const html = !page.type || /html/.test(page.type);
  const { title, text } = html ? extractPage(raw) : { title: "", text: raw.trim() };
  const start = Math.max(0, Math.min(Math.floor(from) || 0, text.length));
  const end = Math.min(text.length, start + maxChars);
  return {
    title, url: page.url, text: text.slice(start, end), chars: text.length,
    truncated: page.cut || end < text.length,
    ...(start ? { from: start } : {}),
    ...(end < text.length ? { next_from: end } : {}),
    ...(html && text.length < THIN_TEXT ? { note: "Trang gần như không có chữ: có thể cần JavaScript hoặc đăng nhập. Mở bằng withTab." } : {}),
  };
}
