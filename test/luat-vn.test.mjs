import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Document, Packer, Paragraph } from "docx";
import { catDieu, chuanSoHieu, khopSoHieu, luatDoc, luatTim, nguonCua, soHieuTrongCau, timSoHieu, timTrongVanBan } from "../dist/luat-vn.js";
import { bingTarget, parseBing, parseBingHtml, relevantHits, webSearch } from "../dist/web-search.js";
import { webRead } from "../dist/web-read.js";

const local = { isAllowed: address => address === "127.0.0.1" };
const tmp = () => mkdtempSync(join(tmpdir(), "luat-vn-"));

const ND = [
  "CHÍNH PHỦ", "Số: 358/2025/NĐ-CP", "Hà Nội, ngày 31 tháng 12 năm 2025", "NGHỊ ĐỊNH", "Quy định cơ chế quản lý chương trình mục tiêu quốc gia",
  "Chương I", "QUY ĐỊNH CHUNG",
  "Điều 1. Phạm vi điều chỉnh", "Nghị định này quy định cơ chế quản lý, tổ chức thực hiện các chương trình mục tiêu quốc gia.",
  "Điều 22. Hỗ trợ phát triển sản xuất cộng đồng", "1. Dự án do cộng đồng đề xuất.", "a) Tổ nhóm cộng đồng;", "b) Hợp tác xã;", "2. Mức hỗ trợ theo quy định.",
  "“Điều 24. Hỗ trợ đặc thù (trích văn bản khác)", "Chương V", "ĐIỀU KHOẢN THI HÀNH",
  "Điều 57. Quy định chuyển tiếp", "1. Văn bản đã phê duyệt tiếp tục thực hiện.", "2. Đối với vốn năm 2021-2025 được kéo dài thì tiếp tục thực hiện theo Nghị định số 27/2022/NĐ-CP.",
  "a) Thủ tục thanh toán vốn;", "b) Thủ tục quyết toán.", "3. Các trường hợp khác.",
  "Điều 58. Hiệu lực thi hành", "Nghị định này có hiệu lực từ ngày ký.", "Nơi nhận:", "- Như trên;",
].join("\n") + "\n" + "Phần đệm cho đủ dài. ".repeat(80);

test("so hieu: read, normalise and match", () => {
  assert.equal(timSoHieu("Nghị định số 358/2025/NĐ-CP của Chính phủ"), "358/2025/NĐ-CP");
  assert.equal(timSoHieu("Thông tư 05/2025/TT-BDTTG ngày"), "05/2025/TT-BDTTG");
  assert.equal(chuanSoHieu("358/2025/nđ-cp"), "358/2025/ND-CP");
  assert.ok(khopSoHieu("358/2025/NĐ-CP", "358/2025/ND-CP"));
  assert.ok(khopSoHieu("358/2025", "358/2025/NĐ-CP"));
  assert.ok(!khopSoHieu("05/2025/TT-UBDT", "05/2025/TT-BDTTG"));
  assert.equal(soHieuTrongCau("nghị định 27/2022 điều 22"), "27/2022");
});

test("sources: official first, secondary flagged", () => {
  assert.equal(nguonCua("https://vbpl.vn/x").hang, 1);
  assert.equal(nguonCua("https://congbao.chinhphu.vn/van-ban/a.htm").hang, 2);
  assert.ok(nguonCua("https://bacninh.gov.vn/a").chinh_thong);
  const tvpl = nguonCua("https://thuvienphapluat.vn/van-ban/a");
  assert.equal(tvpl.chinh_thong, false);
  assert.equal(tvpl.hang, 8);
});

test("catDieu quotes an article, a clause and a point, and skips quoted articles of other texts", () => {
  const d = catDieu(ND, 57);
  assert.equal(d.tieu_de, "Điều 57. Quy định chuyển tiếp");
  assert.match(d.nguyen_van, /kéo dài thì tiếp tục thực hiện theo Nghị định số 27\/2022/);
  assert.doesNotMatch(d.nguyen_van, /Điều 58/);
  const k = catDieu(ND, 57, 2);
  assert.match(k.nguyen_van, /^2\. Đối với vốn/);
  assert.match(k.nguyen_van, /b\) Thủ tục quyết toán\.$/);
  assert.doesNotMatch(k.nguyen_van, /3\. Các trường hợp/);
  assert.equal(catDieu(ND, 57, 2, "a").nguyen_van, "a) Thủ tục thanh toán vốn;");
  assert.equal(catDieu(ND, 24), null, "an article quoted inside another text is not its heading");
  assert.doesNotMatch(catDieu(ND, 22).nguyen_van, /Chương V|Điều 57/);
  assert.match(catDieu(ND, 57, 9).loi, /Không thấy khoản 9/);
  assert.doesNotMatch(catDieu(ND, 58).nguyen_van, /Nơi nhận/);
});

test("timTrongVanBan finds a phrase without accents and names its article", () => {
  const hits = timTrongVanBan(ND, "chuyen tiep");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].dieu, "57");
  assert.equal(ND.slice(hits[0].vi_tri, hits[0].vi_tri + 11), "chuyển tiếp");
});

const hit = (title, url, snippet = "") => ({ title, url, snippet });

test("luat_tim ranks matching official sources first and adds a site search when none came back", async () => {
  const asked = [];
  const search = async q => {
    asked.push(q);
    if (q.includes("site:")) return { source: "google_chrome", results: [hit("Nghị định số 358/2025/NĐ-CP quy định cơ chế", "https://congbao.chinhphu.vn/van-ban/nd-358.htm", "ngày 31 tháng 12 năm 2025")] };
    return { source: "bing_chrome", results: [
      hit("Nghị định 358/2025/NĐ-CP cơ chế thực hiện", "https://thuvienphapluat.vn/van-ban/nd-358.aspx"),
      hit("Nghị định 154/2025/NĐ-CP tinh giản biên chế", "https://chinhphu.vn/nd-154"),
    ], note: "Google đòi kiểm tra robot: đã chuyển sang Bing, nghỉ Google 30 phút." };
  };
  const r = await luatTim({ query: "358/2025/NĐ-CP" }, { search, callTool: async () => ({}), cacheDir: tmp() });
  assert.equal(asked.length, 2);
  assert.deepEqual(r.ket_qua.map(k => k.url), ["https://congbao.chinhphu.vn/van-ban/nd-358.htm", "https://thuvienphapluat.vn/van-ban/nd-358.aspx", "https://chinhphu.vn/nd-154"]);
  assert.equal(r.ket_qua[0].khop_so_hieu, true);
  assert.equal(r.ket_qua[0].ngay_ban_hanh, "2025-12-31");
  assert.equal(r.ket_qua[1].chinh_thong, false);
  assert.match(r.note, /robot/);
  assert.ok(r.truy_cap);
});

async function site(t, routes) {
  const hits = [];
  const server = createServer((req, res) => { hits.push(req.url); const f = routes[req.url]; if (f) f(req, res); else { res.statusCode = 404; res.end(); } });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { base: `http://127.0.0.1:${server.address().port}`, hits };
}
const html = body => (_q, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(body); };
const page = text => `<html><head><title>Nghị định 358/2025/NĐ-CP</title></head><body><article>${text.split("\n").map(l => `<p>${l}</p>`).join("")}</article></body></html>`;

test("luat_doc reads a page, pages through it, quotes an article and serves the cache", async t => {
  const { base, hits } = await site(t, { "/vb": html(page(ND)) });
  const deps = { search: async () => ({ results: [] }), callTool: async () => { throw new Error("không gọi"); }, cacheDir: tmp(), web: local };
  const first = await luatDoc({ url: `${base}/vb`, so_ky_tu: 500 }, deps);
  assert.equal(first.dang, "trang");
  assert.equal(first.so_hieu, "358/2025/NĐ-CP");
  assert.equal(first.text.length, 500);
  assert.equal(first.con_tiep, 500);
  assert.equal(first.tu_kho_dem, false);
  const next = await luatDoc({ url: `${base}/vb`, tu_ky_tu: first.con_tiep, so_ky_tu: 500 }, deps);
  assert.equal(next.tu_kho_dem, true);
  assert.equal(next.tu_ky_tu, 500);
  assert.equal(hits.length, 1, "second call is served from the cache");
  const q = await luatDoc({ url: `${base}/vb`, dieu: 57, khoan: 2 }, deps);
  assert.match(q.trich.nguyen_van, /^2\. Đối với vốn/);
  const f = await luatDoc({ url: `${base}/vb`, tim: "chuyển tiếp" }, deps);
  assert.equal(f.cho_khop[0].dieu, "57");
});

test("luat_doc takes the Công báo DOCX when the page itself has no articles", async t => {
  const dir = tmp();
  const docx = join(dir, "mau.docx");
  writeFileSync(docx, await Packer.toBuffer(new Document({ sections: [{ children: ND.split("\n").map(l => new Paragraph(l)) }] })));
  const cb = `<html><head><title>Nghị định số 358/2025/NĐ-CP</title></head><body><div>Ban hành: 31/12/2025 - Hiệu lực: 31/12/2025</div>
    <div>Văn bản sửa đổi bổ sung/đính chính [1]</div><div>Văn bản dẫn chiếu [0]</div>
    <a href="https://cdn.example/stream?Url=x&amp;file_name=2026_24_358%2f2025%2fN%c4%90-CP.docx">Tải về</a></body></html>`;
  const { base } = await site(t, { "/cb": html(cb) });
  const fetched = [];
  const callTool = async (name, args) => { assert.equal(name, "fs_fetch_url"); fetched.push(args.url); copyFileSync(docx, args.dest); return { ok: true }; };
  const r = await luatDoc({ url: `${base}/cb`, dieu: 57 }, { search: async () => ({ results: [] }), callTool, cacheDir: join(dir, "kho"), web: local });
  assert.equal(r.dang, "docx");
  assert.match(fetched[0], /file_name=.*\.docx/);
  assert.equal(r.ban_hanh, "2025-12-31");
  assert.equal(r.hieu_luc, "2025-12-31");
  assert.deepEqual(r.lien_quan, ["Văn bản sửa đổi bổ sung/đính chính [1]"]);
  assert.equal(r.trich.tieu_de, "Điều 57. Quy định chuyển tiếp");
});

test("luat_doc by number tries the next source when one blocks, and reads blocked pages in Chrome", async t => {
  const { base } = await site(t, {
    "/cam": (_q, res) => { res.statusCode = 403; res.end(); },
    "/ok": html(page(ND)),
    "/tin": html(page("Tin: Chính phủ ban hành Nghị định 358/2025/NĐ-CP về chương trình mục tiêu quốc gia. ".repeat(40))),
  });
  const search = async () => ({ source: "google_chrome", results: [hit("Nghị định 358/2025/NĐ-CP", `${base}/cam`), hit("Nghị định 358/2025/NĐ-CP tin tóm tắt", `${base}/tin`), hit("Nghị định 358/2025/NĐ-CP bản khác", `${base}/ok`)] });
  const r = await luatDoc({ so_hieu: "358/2025/NĐ-CP", dieu: 1 }, { search, callTool: async () => ({}), cacheDir: tmp(), web: local });
  assert.equal(r.url, `${base}/ok`);
  assert.match(r.da_thu_nguon_khac[0].loi, /403/);
  assert.match(r.da_thu_nguon_khac[1].loi, /không phải toàn văn/);
  const viaChrome = await luatDoc({ url: `${base}/cam`, dieu: 22 }, { search, callTool: async () => ({}), cacheDir: tmp(), web: local, readInChrome: async url => ({ url, text: ND }) });
  assert.equal(viaChrome.dang, "chrome");
  assert.match(viaChrome.trich.nguyen_van, /Hợp tác xã/);
  await assert.rejects(luatDoc({ url: `${base}/cam` }, { search, callTool: async () => ({}), cacheDir: tmp(), web: local, readInChrome: async url => ({ url, text: "Just a moment..." }) }), /chặn tự động/);
});

test("web_read reads on from an offset", async t => {
  const { base } = await site(t, { "/vb": html(page(ND)) });
  const a = await webRead(`${base}/vb`, 300, local);
  assert.equal(a.next_from, 300);
  const b = await webRead(`${base}/vb`, 300, local, a.next_from);
  assert.equal(b.from, 300);
  assert.equal(a.text + b.text, (await webRead(`${base}/vb`, 600, local)).text);
});

const BING_TEXT = ["Khoảng 385.000 kết quả", "thuvienphapluat.vn", "https://thuvienphapluat.vn › van-ban", "Nghị định 358/2025/NĐ-CP cơ chế thực hiện các chương trình",
  "Nguyên tắc quản lý và tổ chức thực hiện các chương trình mục tiêu quốc gia được quy định chi tiết.", "congbao.chinhphu.vn", "Nghị định số 358/2025/NĐ-CP quy định cơ chế quản lý",
  "31 thg 12, 2025 · Nghị định số 358/2025/NĐ-CP của Chính phủ quy định cơ chế quản lý."].join("\n");
const b64 = u => "a1" + Buffer.from(u).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const BING_CONTROLS = [
  { text: "Nghị định 358/2025/NĐ-CP cơ chế thực hiện các chương trình", href: `https://www.bing.com/ck/a?!&&p=1&u=${b64("https://thuvienphapluat.vn/van-ban/nd-358.aspx")}&ntb=1` },
  { text: "https://thuvienphapluat.vn › van-ban", href: `https://www.bing.com/ck/a?!&&p=1&u=${b64("https://thuvienphapluat.vn/van-ban/nd-358.aspx")}&ntb=1` },
  { text: "Quảng cáo nội thất giá rẻ hôm nay", href: "https://www.bing.com/aclk?ld=x" },
  { text: "Nghị định số 358/2025/NĐ-CP quy định cơ chế quản lý", href: "https://congbao.chinhphu.vn/van-ban/nd-358.htm#a" },
];

test("parseBing reads Bing in Chrome, unwraps links and skips ads", () => {
  assert.equal(bingTarget(BING_CONTROLS[0].href), "https://thuvienphapluat.vn/van-ban/nd-358.aspx");
  assert.equal(bingTarget("https://www.bing.com/aclk?ld=x"), null);
  assert.deepEqual(parseBing(BING_TEXT, BING_CONTROLS, 10), [
    { title: "Nghị định 358/2025/NĐ-CP cơ chế thực hiện các chương trình", url: "https://thuvienphapluat.vn/van-ban/nd-358.aspx", snippet: "Nguyên tắc quản lý và tổ chức thực hiện các chương trình mục tiêu quốc gia được quy định chi tiết." },
    { title: "Nghị định số 358/2025/NĐ-CP quy định cơ chế quản lý", url: "https://congbao.chinhphu.vn/van-ban/nd-358.htm", snippet: "31 thg 12, 2025 · Nghị định số 358/2025/NĐ-CP của Chính phủ quy định cơ chế quản lý." },
  ]);
});

test("parseBingHtml and relevantHits drop the unrelated pages Bing gives to scripts", () => {
  const li = (url, title, p) => `<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;p=1&amp;u=${b64(url)}&amp;ntb=1">${title}</a></h2><div class="b_caption"><p>${p}</p></div></li>`;
  const hits = parseBingHtml(`<ol>${li("https://vi.wiktionary.org/wiki/th%C3%B4ng", "thông – Wiktionary", "chữ Hán")}${li("https://chinhphu.vn/tt-55", "Thông tư 55/2023/TT-BTC", "quy định quản lý vốn")}</ol>`, 10);
  assert.equal(hits.length, 2);
  assert.equal(hits[1].url, "https://chinhphu.vn/tt-55");
  assert.deepEqual(relevantHits("thông tư 55/2023/TT-BTC", hits).map(h => h.url), ["https://chinhphu.vn/tt-55"]);
});

function twoEngines({ google = "robot" } = {}) {
  const calls = [];
  let opened = "";
  const out = structuredContent => ({ structuredContent, content: [] });
  return { calls, callTool: async (name, args) => {
    calls.push({ name, args });
    if (name === "coc_coc_browsers") return out({ browsers: [{ browserId: "b", browser: "chrome", userAgent: "Chrome/1.0.0.0" }] });
    if (name === "coc_coc_tab") { if (args.action === "open") opened = args.url; return out(args.action === "open" ? { tab_id: 7, da_noi: true } : args.action === "list" ? { tabs: [] } : { ok: true }); }
    const bing = opened.includes("bing.com");
    if (args.op === "page") return out({ url: bing ? opened : google === "robot" ? "https://www.google.com/sorry/index" : opened });
    if (args.op === "snapshot") return out({ text: bing ? BING_TEXT.padEnd(700, " .") : "x" });
    return out({ controls: bing ? BING_CONTROLS : [] });
  } };
}

test("web_search moves to Bing when Google asks for a robot check, and rests Google for 30 minutes", async () => {
  process.env.NHD_CHROME_BROWSER_ID = "b";
  const dataDir = tmp();
  let now = 1_000_000;
  const c = twoEngines();
  const r = await webSearch("nghị định 358/2025", 5, { dataDir, callTool: c.callTool, now: () => now });
  assert.equal(r.source, "bing_chrome");
  assert.equal(r.results.length, 2);
  assert.match(r.note, /kiểm tra robot.*Bing/);
  const opens = () => c.calls.filter(x => x.args.action === "open").map(x => new URL(x.args.url).hostname);
  assert.deepEqual(opens(), ["www.google.com", "www.bing.com"]);
  now += 60_000;
  await webSearch("thông tư 55/2023", 5, { dataDir, callTool: c.callTool, now: () => now });
  assert.deepEqual(opens(), ["www.google.com", "www.bing.com", "www.bing.com"], "Google is resting");
  now += 31 * 60_000;
  await webSearch("thông tư 55/2023", 5, { dataDir, callTool: c.callTool, now: () => now });
  assert.equal(opens()[3], "www.google.com");
  assert.ok(c.calls.filter(x => x.args.action === "close").length >= 4, "every tab is closed");
  delete process.env.NHD_CHROME_BROWSER_ID;
});

test("pdfItemsToText joins Vietnamese glyph runs and keeps line starts", async () => {
  const { pdfItemsToText } = await import("../dist/pdf-text.js");
  const it = (str, x, y, width, extra = {}) => ({ str, transform: [12, 0, 0, 12, x, y], width, height: 12, ...extra });
  const items = [
    it("Lu", 0, 700, 12), it("ậ", 12, 700, 6), it("t", 18, 700, 4), it("s", 25, 700, 6), it("ố", 31, 700, 6), it("", 37, 700, 0, { hasEOL: true }),
    it("Điều 57. X", 0, 680, 60), it("ử", 60, 680, 7), it(" lý chuy", 67, 680, 40), it("ể", 107, 680, 6), it("n ti", 113, 680, 18), it("ế", 131, 680, 6), it("p", 137, 680, 6),
  ];
  assert.equal(pdfItemsToText(items), "Luật số\nĐiều 57. Xử lý chuyển tiếp");
});
