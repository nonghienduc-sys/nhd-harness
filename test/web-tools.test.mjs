import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { SERVER_INSTRUCTIONS_FOR } from "../dist/server-instructions.js";
import { extractPage, isPublicAddress, webRead } from "../dist/web-read.js";
import { parseGoogle, SEARCH_TOOLS, TAVILY_KEY_FILE, webSearch } from "../dist/web-search.js";

const local = { isAllowed: address => address === "127.0.0.1" };
const ARTICLE = `<html><head><title>Tủ bếp gỗ</title></head><body><nav><a href="/a">Trang chủ</a></nav><article><h1>Tủ bếp gỗ</h1>${
  Array.from({ length: 8 }, (_, i) => `<p>Đoạn ${i}: gỗ sồi cần sơn kỹ ở cạnh, vì hơi nước làm cạnh ván phồng lên sau vài mùa mưa.</p>`).join("")
}<ul><li>Bản lề</li><li>Ray trượt</li></ul></article><script>var bimat = 1</script></body></html>`;

async function site(t, routes) {
  const hits = [];
  const server = createServer((req, res) => { hits.push(req); routes[req.url]?.(req, res) ?? (res.statusCode = 404, res.end()); });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { base: `http://127.0.0.1:${server.address().port}`, hits };
}
const html = (body, headers = {}) => (_req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers }); res.end(body); return true; };

test("only public addresses may be read", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "localhost"])
    assert.equal(isPublicAddress(a), false, a);
  for (const a of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPublicAddress(a), true, a);
});

test("web_read refuses local addresses, other schemes and embedded logins", async () => {
  for (const url of ["http://127.0.0.1/", "http://localhost/", "http://2130706433/", "http://[::1]/", "http://[::ffff:127.0.0.1]/"])
    await assert.rejects(webRead(url), /Địa chỉ nội bộ/, url);
  await assert.rejects(webRead("file:///C:/Windows/win.ini"), /http hoặc https/);
  await assert.rejects(webRead("https://a:b@example.com/"), /tên đăng nhập/);
});

test("web_read returns the main text with line breaks, without menus or scripts", async t => {
  const { base, hits } = await site(t, { "/bai": html(gzipSync(ARTICLE), { "content-encoding": "gzip" }) });
  const r = await webRead(`${base}/bai`, 100_000, local);
  assert.equal(r.title, "Tủ bếp gỗ");
  assert.match(r.text, /Đoạn 0: .*\n+Đoạn 1: /);
  assert.match(r.text, /- Bản lề\n+- Ray trượt/);
  assert.doesNotMatch(r.text, /bimat|Trang chủ/);
  assert.equal(r.truncated, false);
  assert.equal(hits[0].headers.cookie, undefined);
  const short = await webRead(`${base}/bai`, 200, local);
  assert.ok(short.text.length <= 201 && short.truncated && short.chars > 200);
});

test("web_read checks every redirect hop", async t => {
  const go = location => (_req, res) => { res.writeHead(302, { location }); res.end(); return true; };
  const { base } = await site(t, { "/ok": go("/bai"), "/bai": html(ARTICLE), "/vao": go("http://192.168.1.1/"), "/tep": go("file:///C:/x"), "/vong": go("/vong") });
  assert.equal((await webRead(`${base}/ok`, undefined, local)).url, `${base}/bai`);
  await assert.rejects(webRead(`${base}/vao`, undefined, local), /Địa chỉ nội bộ/);
  await assert.rejects(webRead(`${base}/tep`, undefined, local), /http hoặc https/);
  await assert.rejects(webRead(`${base}/vong`, undefined, local), /quá nhiều lần/);
});

test("web_read explains blocked, binary, slow and empty pages", async t => {
  const { base } = await site(t, {
    "/cam": (_q, res) => { res.statusCode = 403; res.end(); return true; },
    "/pdf": (_q, res) => { res.writeHead(200, { "content-type": "application/pdf" }); res.end("%PDF"); return true; },
    "/cham": () => true,
    "/js": html("<html><body><div id=app></div><script>render()</script></body></html>"),
  });
  await assert.rejects(webRead(`${base}/cam`, undefined, local), /HTTP 403.*withTab/);
  await assert.rejects(webRead(`${base}/pdf`, undefined, local), /pdf_document/);
  await assert.rejects(webRead(`${base}/cham`, undefined, { ...local, timeoutMs: 300 }), /không trả lời xong/);
  assert.ok((await webRead(`${base}/js`, undefined, local)).note);
  assert.equal(typeof extractPage("").text, "string");
});

const PAGE = ["Kết quả được tài trợ", "Tủ bếp giá rẻ", "Quảng Cáo", "Mua ngay hôm nay", "Kết quả trên web",
  "Xu hướng tủ bếp 2027", "Báo Gỗ", "https://bao.example › tu-bep", "Màu gỗ sáng và tay nắm âm được chọn nhiều.", "Mọi người cũng hỏi",
  "Mẫu tủ bếp chữ L", "Nội Thất A", "Phù hợp bếp nhỏ."].join("\n");
const CONTROLS = [
  { text: "Tủ bếp giá rẻ Quảng Cáo", href: "https://ads.example/x" },
  { text: "Xu hướng tủ bếp 2027 Báo Gỗ https://bao.example › tu-bep", href: "https://www.google.com/url?q=https%3A%2F%2Fbao.example%2Ftu-bep%23muc&sa=U" },
  { text: "Mẫu tủ bếp chữ L Nội Thất A", href: "https://a.example/chu-l" },
  { text: "Hình ảnh", href: "https://www.google.com/search?udm=2" },
];

test("parseGoogle keeps organic results, unwraps links and skips ads", () => {
  assert.deepEqual(parseGoogle(PAGE, CONTROLS, 10), [
    { title: "Xu hướng tủ bếp 2027", url: "https://bao.example/tu-bep", snippet: "Màu gỗ sáng và tay nắm âm được chọn nhiều." },
    { title: "Mẫu tủ bếp chữ L", url: "https://a.example/chu-l", snippet: "Phù hợp bếp nhỏ." },
  ]);
  assert.equal(parseGoogle(PAGE, CONTROLS, 1).length, 1);
  assert.deepEqual(parseGoogle("", [], 5), []);
});

function chrome({ text = PAGE.padEnd(700, " ."), url = "https://www.google.com/search?q=x", controls = CONTROLS } = {}) {
  const calls = [];
  const out = structuredContent => ({ structuredContent, content: [] });
  return { calls, callTool: async (name, args) => {
    calls.push({ name, args });
    if (name === "coc_coc_browsers") return out({ browsers: [{ browserId: "b", browser: "chrome", userAgent: "Chrome/1.0.0.0" }] });
    if (name === "coc_coc_tab") return out(args.action === "open" ? { tab_id: 7, da_noi: true } : args.action === "list" ? { tabs: [] } : { ok: true });
    if (args.op === "page") return out({ url });
    return out(args.op === "snapshot" ? { text } : { controls });
  } };
}
const dir = key => { const d = mkdtempSync(join(tmpdir(), "web-search-")); if (key) writeFileSync(join(d, TAVILY_KEY_FILE), key); return d; };
test.before(() => { process.env.NHD_CHROME_BROWSER_ID = "b"; });
test.after(() => { delete process.env.NHD_CHROME_BROWSER_ID; });

test("without a key web_search reads Google in a background tab and closes it", async () => {
  const c = chrome();
  const r = await webSearch("xu hướng & tủ bếp", 5, { dataDir: dir(), callTool: c.callTool });
  assert.equal(r.source, "google_chrome");
  assert.equal(r.results.length, 2);
  const open = c.calls.find(x => x.args.action === "open").args;
  assert.equal(new URL(open.url).searchParams.get("q"), "xu hướng & tủ bếp");
  assert.equal(open.active, false);
  assert.equal(open.agent_window, true);
  assert.ok(c.calls.some(x => x.args.action === "close" && x.args.tab_id === 7));
  assert.ok(c.calls.every(x => SEARCH_TOOLS.includes(x.name)));
  assert.equal(c.calls.find(x => x.args.op === "inspect").args.detail, "full", "compact rows cut links at 120 characters");
});

test("web_search stops at a robot check and still closes the tab", async () => {
  const c = chrome({ url: "https://www.google.com/sorry/index?x=1", text: "x" });
  await assert.rejects(webSearch("abc", 5, { dataDir: dir(), callTool: c.callTool }), /kiểm tra robot/);
  assert.ok(c.calls.some(x => x.args.action === "close"));
});

test("with a key web_search uses Tavily, and falls back without showing the key", async () => {
  const c = chrome(), sent = [];
  const good = async (url, init) => { sent.push({ url, init }); return Response.json({ results: [{ title: "A", url: "https://a.example/", content: "chữ" }] }); };
  const r = await webSearch("abc", 5, { dataDir: dir("\uFEFFkhoa-gia\r\n"), callTool: c.callTool, fetcher: good });
  assert.deepEqual(r, { source: "tavily", results: [{ title: "A", url: "https://a.example/", snippet: "chữ" }] });
  assert.equal(sent[0].init.headers.authorization, "Bearer khoa-gia");
  assert.equal(c.calls.length, 0);
  const back = await webSearch("abc", 5, { dataDir: dir("khoa-gia"), callTool: c.callTool, fetcher: async () => new Response("khoa-gia", { status: 432 }) });
  assert.equal(back.source, "google_chrome");
  assert.match(back.note, /HTTP 432/);
  assert.doesNotMatch(JSON.stringify(back), /khoa-gia/);
});

test("the instructions name both tools inside the first 2,048 characters, with the secrets rule still complete", () => {
  for (const codeOnly of [false, true]) {
    const seen = SERVER_INSTRUCTIONS_FOR({ accessMode: { mode: "open", credentialGuard: true } }, codeOnly).slice(0, 2048);
    assert.match(seen, /web_search, then web_read/);
    assert.match(seen, /Never send real secrets to workers\./);
  }
});
