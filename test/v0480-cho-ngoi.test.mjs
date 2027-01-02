// 0.48.0: biết người dùng đang ngồi ở máy nào, và hiện cho họ xem ở đúng máy đó.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { connect, createServer } from "node:net";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Store } from "../dist/db.js";
import { DocTools } from "../dist/doc-tools.js";
import { FileService } from "../dist/files.js";
import { createWorkstationMcp } from "../dist/mcp.js";
import { PeerLink, PeerUnreachable, resolvePeer, shownPeer } from "../dist/peer-link.js";
import { mountPeerRoutes } from "../dist/peer-routes.js";
import { effectOf } from "../dist/run-witness.js";
import { SERVER_INSTRUCTIONS_FOR } from "../dist/server-instructions.js";
import { keepsHere, pythonShows, showsOnScreen } from "../dist/show-command.js";
import { UserScreen, linkedBrowser, webAddress } from "../dist/user-screen.js";
import { UserSeat, howLong, seatOf } from "../dist/user-seat.js";
import { createWorkstationRuntime } from "../dist/workstation-runtime.js";
import "./helpers/mcp-legacy.mjs";

const SECOND = 1_000, MINUTE = 60_000, HOUR = 60 * MINUTE, SECRET = "khoa-chung-cua-hai-may-dai-hon-32-ky-tu";
const folder = () => mkdtempSync(join(tmpdir(), "cho-ngoi-"));

test("suy ra chỗ ngồi từ hai lần chạm cuối", () => {
  const now = 1e12, at = (ago, locked = false) => ({ at: now - ago, locked });
  const cases = [
    ["họ ngồi máy kia, máy này bỏ không gần ba tiếng", at(166 * MINUTE), at(30), "there", true],
    ["họ ngồi máy này", at(2 * SECOND), at(3 * HOUR), "here", true],
    ["vừa dùng cả hai", at(20 * SECOND), at(70 * SECOND), "both", false],
    ["vừa sang máy kia ba phút", at(3 * MINUTE), at(SECOND), "there", true],
    ["hai máy chênh nhau dưới một phút thì không đủ chắc để chặn", at(3 * MINUTE), at(2.5 * MINUTE), "there", false],
    ["không máy nào có người hơn một tiếng", at(2 * HOUR), at(3 * HOUR), "away", false],
    ["máy này khóa màn hình dù vừa chạm", at(SECOND, true), at(20 * MINUTE), "there", true],
    ["máy kia khóa màn hình dù vừa chạm", at(20 * MINUTE), at(SECOND, true), "here", true],
    ["cả hai khóa màn hình", at(SECOND, true), at(SECOND, true), "away", false],
    ["không hỏi được máy kia, máy này vừa chạm", at(MINUTE), null, "here", true],
    ["không hỏi được máy kia, máy này bỏ không", at(HOUR), null, "unknown", false],
    ["máy này không đo được, máy kia vừa chạm", null, at(MINUTE), "there", false],
    ["không đo được gì", null, null, "unknown", false],
  ];
  for (const [name, mine, theirs, place, sure] of cases) assert.deepEqual(seatOf(mine, theirs, now), { place, sure }, name);
  assert.deepEqual([400, 12 * SECOND, 5 * MINUTE, 166 * MINUTE, 2 * HOUR, 75 * HOUR].map(howLong), ["1 giây", "12 giây", "5 phút", "2 giờ 46 phút", "2 giờ", "3 ngày"]);
});

test("cấu hình máy kia: thiếu địa chỉ hay khóa ngắn thì coi như không có, khóa không bao giờ hiện ra", () => {
  const good = { url: "https://may-ban.example.com/mcp", connector: "May ban", secret: SECRET, name: "máy bàn", drop: "\\\\10.0.0.1\\Chung" };
  assert.deepEqual(resolvePeer(good), { ...good, url: "https://may-ban.example.com" });
  for (const bad of [undefined, null, [], "x", {}, { ...good, url: "" }, { ...good, url: "http://may-ban.example.com" }, { ...good, url: "ftp://a.b" }, { ...good, secret: "ngan" }, { ...good, secret: undefined }]) assert.equal(resolvePeer(bad), undefined, JSON.stringify(bad));
  assert.equal(resolvePeer({ ...good, url: "http://127.0.0.1:5000" }).url, "http://127.0.0.1:5000");
  const old = resolvePeer(good);
  assert.deepEqual(resolvePeer({ guard: false }, old), { ...old, guard: false }, "đổi một mục thì giữ các mục khác, kể cả khóa");
  assert.equal(resolvePeer({ guard: true }, { ...old, guard: false }).guard, undefined);
  assert.equal(JSON.stringify(shownPeer(old)).includes(SECRET), false);
  assert.equal(shownPeer(old).paired, true);
  assert.equal(shownPeer(undefined), undefined);
});

/** Một máy: đồng hồ chung, có người chạm hay không do bài thử đặt. */
async function computer(t, { kind, name, secret = SECRET, closed = null }) {
  const dir = folder(), clock = { now: Date.now() }, touch = { idle: 0, locked: false }, opened = [], audits = [];
  const config = { machine: { kind, note: "" }, dataDir: dir, tempDir: join(dir, "tmp"), writeEnabled: true, terminalEnabled: true, emergencyStop: false, accessMode: { mode: "open", credentialGuard: true } };
  const calls = [], at = { fetch: (...args) => { calls.push(args[0]); return fetch(...args); } };
  const link = new PeerLink(() => config.peer, { fetch: (...args) => at.fetch(...args), now: () => clock.now });
  const seat = new UserSeat(config, link, { measure: async () => touch.idle === null ? null : { idle: touch.idle / SECOND, locked: touch.locked }, now: () => clock.now, audit: (...entry) => audits.push(entry) });
  const carried = [], carry = async (from, to, move) => { carried.push([from, to, move]); if (machine.noDrop || !existsSync(from)) return false; await mkdir(to, { recursive: true }); await copyFile(from, join(to, basename(from))); if (move) await rm(from); return true; };
  const screen = new UserScreen({ seat, peer: () => config.peer, tempDir: () => config.tempDir, browser: asked => linkedBrowser({ listBrowsers: () => machine.browsers }, asked), open: async what => { opened.push(what); return machine.blind ? "" : "Cửa sổ vừa mở"; }, carry });
  const app = express();
  mountPeerRoutes(app, { seat, screen, closed: () => machine.closed, audit: (...entry) => audits.push(entry) });
  const server = await new Promise(done => { const s = app.listen(0, "127.0.0.1", () => done(s)); });
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(done); }));
  const machine = { dir, clock, touch, opened, audits, calls, at, config, link, seat, screen, carried, closed, browsers: [{ browserId: `b-${kind}`, browser: "chrome", label: "Chrome – Xưởng", preferred: true, profile: { dir: "Profile 2" } }, { browserId: `c-${kind}`, browser: "chrome", label: "Chrome – Nhà", profile: { dir: "Default" } }], blind: false, noDrop: false, name, url: `http://127.0.0.1:${server.address().port}`,
    docs: new DocTools(config, { resolvePath: path => path }, { userSeat: seat }), secret };
  // Cùng một UserScreen cho cả hai chiều, để bài thử thấy thứ đã mở.
  Object.defineProperty(machine.docs, "screen", { value: screen });
  return machine;
}
async function twoComputers(t, more = {}) {
  const laptop = await computer(t, { kind: "laptop", name: "laptop", ...more.laptop }), desk = await computer(t, { kind: "desktop", name: "máy bàn (PC)", ...more.desk });
  laptop.config.peer = resolvePeer({ url: desk.url, connector: "May ban MCP", secret: laptop.secret, name: desk.name });
  desk.config.peer = resolvePeer({ url: laptop.url, connector: "Laptop MCP", secret: desk.secret, name: laptop.name });
  // Hai đồng hồ trong bài thử chạy cùng nhau.
  const pass = ms => { laptop.clock.now += ms; desk.clock.now += ms; laptop.touch.idle += ms; desk.touch.idle += ms; };
  return { laptop, desk, pass };
}

test("hai Harness hỏi nhau qua HTTP thật: nói đúng họ ngồi đâu, và đổi máy thì biết ngay", async t => {
  const { laptop, desk, pass } = await twoComputers(t);
  laptop.touch.idle = 166 * MINUTE; desk.touch.idle = 400;
  const fromLaptop = await laptop.seat.brief();
  assert.match(fromLaptop, /^Người dùng đang ngồi ở máy bàn \(PC\) \S+ \(chạm 1 giây trước\), KHÔNG ngồi ở laptop này \(2 giờ 46 phút không ai chạm\)\. /);
  assert.match(fromLaptop, /office_open_for_user\(\{path\}\).*qua connector "May ban MCP"/);
  assert.match(await desk.seat.brief(), /^Người dùng đang ngồi ở máy bàn \(PC\) này \(chạm 1 giây trước\), không ở laptop \S+ \(2 giờ 46 phút không ai chạm\)\. /);

  pass(20 * MINUTE); laptop.touch.idle = 2 * SECOND;
  assert.match(await laptop.seat.brief(), /^Người dùng đang ngồi ở laptop này \(chạm 2 giây trước\), không ở máy bàn \(PC\) \S+ \(20 phút không ai chạm\)\./);
  assert.match(await desk.seat.brief(), /^Người dùng đang ngồi ở laptop \S+ \(chạm 2 giây trước\), KHÔNG ngồi ở máy bàn \(PC\) này \(20 phút không ai chạm\)/);

  pass(30 * MINUTE);
  assert.match(await laptop.seat.brief(), /Lâu rồi họ chưa chạm máy.*mã QR/);
  pass(2 * HOUR);
  assert.match(await laptop.seat.brief(), /^Không có ai ngồi ở máy nào .*Đừng mở gì cho họ/);
  pass(MINUTE); laptop.touch.idle = SECOND; desk.touch.idle = SECOND;
  assert.match(await laptop.seat.brief(), /^Người dùng đang dùng cả hai máy: laptop này chạm 1 giây trước/);
});

test("máy kia không trả lời: nói là chưa hỏi được, và vẫn dùng lần chạm đã biết", async t => {
  const { laptop, desk, pass } = await twoComputers(t), live = laptop.at.fetch;
  laptop.touch.idle = 3 * HOUR; desk.touch.idle = 5 * SECOND;
  laptop.at.fetch = async () => { throw new TypeError("fetch failed"); };
  assert.match(await laptop.seat.brief(), /^Chưa biết người dùng ngồi ở đâu \(chưa chạm: laptop này 3 giờ\); chưa hỏi được máy bàn \(PC\): không nối được tới máy ấy\. Đừng mở gì/);
  pass(MINUTE); laptop.at.fetch = live; desk.touch.idle = SECOND;
  assert.equal((await laptop.seat.find()).place, "there");
  // Mạng đứt lần nữa: sáu phút trước họ còn ở máy bàn, laptop thì từ đó tới nay không ai chạm.
  pass(6 * MINUTE); laptop.at.fetch = async () => { throw new TypeError("fetch failed"); };
  assert.match(await laptop.seat.brief(), /^Người dùng đang ngồi ở máy bàn \(PC\) \S+ \(chạm 6 phút trước, theo lần hỏi được gần nhất\), KHÔNG ngồi ở laptop này/);
  await assert.rejects(laptop.seat.assertHere({ kind: "page", what: "mở trang https://a.vn" }), /WRONG_SCREEN/);
  // Họ sang laptop: lần chạm cũ không đủ để nói máy bàn đang bỏ không.
  laptop.touch.idle = SECOND; pass(5 * SECOND);
  assert.match(await laptop.seat.brief(), /^Người dùng đang ngồi ở laptop này \(chạm 6 giây trước\)\. Chưa hỏi được máy bàn/);
  pass(3 * HOUR);
  assert.equal((await laptop.seat.find()).place, "unknown");
  const gone = new PeerLink(() => laptop.config.peer, { fetch: async () => { throw Object.assign(new Error("x"), { name: "TimeoutError" }); } });
  await assert.rejects(gone.ask("/peer/presence", { timeoutMs: 4_000 }), error => error instanceof PeerUnreachable && /không trả lời trong 4 giây/.test(error.message));
});

test("mạng rơi gói: câu hỏi kẹt thì hỏi thêm qua kết nối khác, lời đáp nào về trước thì dùng", async t => {
  const { laptop, desk, pass } = await twoComputers(t), live = laptop.at.fetch, { port } = new URL(desk.url);
  // Kết nối đầu tiên được nhận rồi im luôn, như khi gói tin rơi dọc đường. Những kết nối sau tới được máy bàn.
  const held = [], lossy = createServer(socket => { held.push(socket.on("error", () => {})); if (held.length > 1) socket.pipe(connect(Number(port), "127.0.0.1").on("error", () => {})).pipe(socket); });
  await new Promise(done => lossy.listen(0, "127.0.0.1", done));
  t.after(() => new Promise(done => { for (const socket of held) socket.destroy(); lossy.close(done); }));
  laptop.config.peer = { ...laptop.config.peer, url: `http://127.0.0.1:${lossy.address().port}` };
  laptop.touch.idle = 3 * HOUR; desk.touch.idle = SECOND;
  let began = Date.now();
  assert.equal((await laptop.seat.find()).place, "there", "một kết nối kẹt không làm mất dấu họ");
  assert.ok(Date.now() - began < 3_000, `phải chờ ${Date.now() - began} ms`);
  assert.equal(held.length, 2, "chỉ hỏi thêm khi cần");
  assert.match(await laptop.seat.brief(), /^Người dùng đang ngồi ở máy bàn \(PC\) \S+ \(chạm 1 giây trước\), KHÔNG ngồi ở laptop này/);

  const asked = [], stuck = (_url, { signal }) => new Promise((_, fail) => { asked.push(signal); signal.addEventListener("abort", () => fail(signal.reason), { once: true }); });
  // Mạng tốt thì vẫn đúng một câu.
  let calls = 0; laptop.at.fetch = (...args) => { calls++; return live(...args); };
  laptop.config.peer = { ...laptop.config.peer, url: desk.url }; pass(MINUTE);
  assert.equal((await laptop.seat.find()).place, "there"); assert.equal(calls, 1);
  // Câu đầu kẹt, đường hầm trả lời câu sau là phía sau nó không còn máy nào: biết ngay, và bỏ câu đang kẹt.
  laptop.at.fetch = (...args) => asked.length ? Promise.resolve(new Response("error code: 1033", { status: 530 })) : stuck(...args);
  pass(MINUTE); began = Date.now();
  assert.match(await laptop.seat.brief(), /laptop này 3 giờ.*máy ấy đang tắt, ngủ hoặc mất mạng/);
  assert.ok(Date.now() - began < 3_000); assert.equal(asked[0].aborted, true);
  // Kẹt hết thì dừng đúng hạn, không hỏi mãi.
  asked.length = 0; laptop.at.fetch = stuck; began = Date.now();
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 500 }), error => error instanceof PeerUnreachable && !error.off && /không trả lời trong 0\.5 giây/.test(error.message));
  assert.ok(Date.now() - began < 2_000); assert.equal(asked.length, 3);
  // Câu làm hiện một thứ ở máy kia thì không bao giờ gửi hai lần, kẻo họ thấy hai cửa sổ.
  asked.length = 0;
  await assert.rejects(laptop.link.ask("/peer/show?m=e30", { body: Buffer.alloc(0), timeoutMs: 500 }), /không trả lời trong 0\.5 giây/);
  assert.equal(asked.length, 1);
});

test("laptop gập lại là chuyện thường ngày: không ai ngồi đó nữa, việc theo lịch ở máy bàn vẫn chạy", async t => {
  const { laptop, desk, pass } = await twoComputers(t), page = { kind: "page", what: "mở trang https://a.vn" }, live = desk.at.fetch;
  desk.touch.idle = 30 * MINUTE; laptop.touch.idle = SECOND;
  assert.equal((await desk.seat.find()).place, "there");
  await assert.rejects(desk.seat.assertHere(page), /WRONG_SCREEN/);
  // Họ gập laptop. Vừa chạm nó một phút trước, nhưng không ai ngồi trước một máy đã tắt.
  pass(MINUTE); desk.at.fetch = async () => new Response("error code: 1033", { status: 530 });
  await desk.seat.assertHere(page);
  assert.match(await desk.seat.brief(), /^Người dùng đang ngồi ở máy bàn \(PC\) này \(chạm 31 phút trước\)\. Chưa hỏi được laptop \S+: máy ấy đang tắt, ngủ hoặc mất mạng\. .*Lâu rồi họ chưa chạm máy/);
  // Nửa đêm, không ai ở nhà: không chặn gì, và dặn AI đừng mở gì cho họ nhìn.
  pass(5 * HOUR);
  await desk.seat.assertHere(page);
  assert.match(await desk.seat.brief(), /^Không có ai ngồi ở máy nào \(chưa chạm: máy bàn \(PC\) này 5 giờ 31 phút; laptop \S+: máy ấy đang tắt, ngủ hoặc mất mạng\)\. Đừng mở gì cho họ/);
  assert.match((await desk.docs.openForUser({ path: "https://a.vn" })).warnings[0], /^Không có ai ngồi ở máy nào .*Họ chỉ thấy khi về tới máy này/);
  desk.touch.idle = null; pass(MINUTE); desk.touch.idle = null;
  assert.equal((await desk.seat.find()).place, "unknown", "máy này không đo được thì không đoán");
  // Mở laptop ra lại: nhận ra ngay.
  pass(MINUTE); desk.at.fetch = live; laptop.touch.idle = SECOND; desk.touch.idle = 6 * HOUR;
  assert.equal((await desk.seat.find()).place, "there");
});

const raw = (url, { method = "GET", headers = {}, body } = {}) => new Promise((done, fail) => {
  const call = httpRequest(url, { method, headers }, reply => { let text = ""; reply.on("data", part => { text += part; }).on("end", () => done({ status: reply.statusCode, text, headers: reply.headers })); });
  call.on("error", fail); call.end(body);
});

test("người lạ gõ cửa chỉ thấy 404: không chữ ký, sai khóa, gửi lại, sai giờ, đổi đường dẫn, câu trả lời giả", async t => {
  const { laptop, desk } = await twoComputers(t), { url } = desk;
  const sent = []; const live = laptop.at.fetch;
  laptop.at.fetch = (address, init) => { sent.push([address, init]); return live(address, init); };
  assert.equal((await laptop.link.ask("/peer/presence", { timeoutMs: 4_000 })).idle_s, 0);
  const [[, { headers }]] = sent;
  assert.equal((await raw(`${url}/peer/presence`)).status, 404);
  assert.equal((await raw(`${url}/peer/presence`, { headers })).status, 404, "câu đã dùng một lần");
  assert.equal((await raw(`${url}/peer/show?m=x`, { method: "POST", body: "x" })).status, 404);
  // Chữ ký đủ số chữ nhưng có chữ lạ: vẫn 404 trống, không lộ dòng lỗi nào.
  for (const mark of ["\u00e9", "\u00ff"]) for (const [method, path] of [["GET", "/peer/presence"], ["POST", "/peer/show?m=x"]]) {
    const odd = await raw(url + path, { method, headers: { "x-nhd-peer": [Date.now(), "a".repeat(32), "c".repeat(63) + mark].join("."), "x-nhd-body": "b".repeat(64) } });
    assert.deepEqual([odd.status, odd.text], [404, ""], path);
  }

  // Ký cho đường này rồi gửi sang đường khác.
  let taken; laptop.at.fetch = async (_address, init) => { taken = init.headers; throw new Error("giữ lại"); };
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 1_000 }), PeerUnreachable);
  assert.equal((await raw(`${url}/peer/presence?x=1`, { headers: taken })).status, 404);
  assert.equal((await raw(`${url}/peer/presence`, { headers: taken })).status, 200, "chính câu ấy, đúng chỗ, lần đầu");

  laptop.at.fetch = live;
  laptop.clock.now += 6 * MINUTE;
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 4_000 }), /chưa ghép với máy này, hoặc giờ hai máy lệch nhau/);
  laptop.clock.now -= 6 * MINUTE;
  const secret = laptop.config.peer.secret;
  laptop.config.peer.secret = "x".repeat(40);
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 4_000 }), /chưa ghép với máy này/);
  laptop.config.peer.secret = secret;
  // Ai đó đứng giữa trả lời thay.
  laptop.at.fetch = async () => new Response(JSON.stringify({ idle_s: 0, locked: false, machine: "giả" }), { status: 200 });
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 4_000 }), /câu trả lời lạ \(HTTP 200\)/);
  laptop.at.fetch = async () => new Response("error code: 1033", { status: 530 });
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 4_000 }), /đang tắt, ngủ hoặc mất mạng/);
  desk.config.peer = undefined; laptop.at.fetch = live;
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 4_000 }), /chưa ghép/);
  // Đúng khóa mà bên trong hỏng: cũng không in lỗi ra ngoài.
  desk.config.peer = resolvePeer({ url: laptop.url, connector: "Laptop MCP", secret: SECRET });
  desk.seat.presence = async () => { throw new Error("C:/Users/ai-do/bi-mat"); };
  const inside = []; laptop.at.fetch = async (address, init) => { const reply = await live(address, init); inside.push(reply.status, await reply.clone().text()); return reply; };
  await assert.rejects(laptop.link.ask("/peer/presence", { timeoutMs: 4_000 }), PeerUnreachable);
  assert.deepEqual(inside, [404, ""]);
});

test("tệp đổi dọc đường thì không mở", async t => {
  const { laptop, desk } = await twoComputers(t), live = laptop.at.fetch;
  laptop.at.fetch = (address, init) => live(address, init.body ? { ...init, body: Buffer.from("nội dung khác") } : init);
  const reply = await laptop.link.ask(`/peer/show?m=${Buffer.from(JSON.stringify({ name: "a.pdf" })).toString("base64url")}`, { body: Buffer.from("nội dung thật"), timeoutMs: 4_000 });
  assert.deepEqual(reply, { ok: false, error: "tệp tới nơi không nguyên vẹn" });
  assert.deepEqual(desk.opened, []);
});

test("lệnh mở nhầm máy bị dừng trước khi chạy, kèm đường đi đúng", async t => {
  const { laptop, desk, pass } = await twoComputers(t), page = showsOnScreen("Start-Process chrome.exe 'https://a.vn/dang-nhap'");
  laptop.touch.idle = 2 * HOUR; desk.touch.idle = SECOND;
  await assert.rejects(laptop.seat.assertHere(page), error => {
    assert.match(error.message, /^WRONG_SCREEN: chưa mở trang https:\/\/a\.vn\/dang-nhap\. Người dùng đang ngồi ở máy bàn \(PC\)/);
    assert.match(error.message, /office_open_for_user\(\{path:'https:\/\/…', browser:.*\}\).*connector "May ban MCP".*HIEN O MAY NAY: lý do/);
    return true;
  });
  await assert.rejects(laptop.seat.assertHere({ kind: "file", what: "mở tệp D:\\a.pdf" }), /tự mở tệp ở máy họ ngồi/);
  await assert.rejects(laptop.seat.assertHere({ kind: "window", what: "đưa cửa sổ ra trước" }), /đọc rồi trả lời trong chat/);
  await assert.rejects(laptop.seat.assertHere({ kind: "page", what: "mở trang http://localhost:3000" }), error => !/office_open_for_user/.test(error.message));
  assert.deepEqual(laptop.audits.map(([what, { kind }]) => [what, kind]), [["refused", "page"], ["refused", "file"], ["refused", "window"], ["refused", "page"]]);

  // Những lúc không chặn.
  await laptop.seat.assertHere(null);
  await laptop.seat.assertHere(page, "Start-Process … # HIEN O MAY NAY: họ bảo mở sẵn ở laptop");
  await desk.seat.assertHere(page);
  laptop.config.peer.guard = false; await laptop.seat.assertHere(page); delete laptop.config.peer.guard;
  pass(3 * MINUTE); laptop.touch.idle = desk.touch.idle = SECOND; await laptop.seat.assertHere(page);
  pass(3 * HOUR); await laptop.seat.assertHere(page);
  laptop.config.peer = undefined; laptop.touch.idle = null; await laptop.seat.assertHere(page);
});

test("chưa ghép máy kia thì không đo, không hỏi, không nói gì", async () => {
  let measured = 0;
  const seat = new UserSeat({ machine: { kind: "laptop" } }, new PeerLink(() => undefined), { measure: async () => { measured++; return { idle: 0, locked: false }; } });
  seat.warm();
  assert.equal(await seat.brief(), "");
  assert.equal(seat.notice("chat"), null);
  await seat.assertHere({ kind: "page", what: "mở trang" });
  assert.deepEqual(await seat.screen(), { there: false });
  assert.equal(measured, 0);
});

test("báo giữa chừng đúng một lần khi họ đổi máy", async t => {
  const { laptop, desk, pass } = await twoComputers(t), { seat } = laptop;
  laptop.touch.idle = SECOND; desk.touch.idle = HOUR;
  assert.equal(seat.notice("a"), null, "chưa hỏi lần nào");
  await seat.find();
  assert.equal(seat.notice("a"), null, "ngồi ngay ở đây thì không cần nói");
  pass(20 * MINUTE); desk.touch.idle = SECOND; await seat.find();
  assert.match(seat.notice("a"), /^Người dùng đang ngồi ở máy bàn .*office_open_for_user/);
  assert.equal(seat.notice("a"), null);
  assert.match(seat.notice("b"), /máy bàn/, "chat khác chưa được báo");
  seat.heard("c"); assert.equal(seat.notice("c"), null, "brain_start đã nói rồi");
  pass(20 * MINUTE); laptop.touch.idle = SECOND; await seat.find();
  assert.match(seat.notice("a"), /^Người dùng đã sang ngồi ở laptop này/);
  pass(3 * MINUTE); desk.touch.idle = SECOND;
  assert.equal(seat.notice("a"), null, "tin cũ hơn hai phút thì không nói");
});

test("mở cho xem: trang và tệp tự sang máy họ ngồi, tệp là bản chép chỉ đọc", async t => {
  const { laptop, desk, pass } = await twoComputers(t), file = join(laptop.dir, "Báo giá tủ bếp.pdf");
  writeFileSync(file, "nội dung");
  laptop.touch.idle = 2 * HOUR; desk.touch.idle = SECOND;
  const page = await laptop.docs.openForUser({ path: "https://a.vn/x?a=1&b='2'" });
  assert.deepEqual(desk.opened.splice(0), [{ url: "https://a.vn/x?a=1&b=%272%27", browser: { exe: "chrome.exe", profile: "Profile 2", label: "Chrome – Xưởng" } }]);
  assert.equal(page.browser, "Chrome – Xưởng");
  // Gọi đúng hồ sơ: theo tên, hay theo mã của máy này. Không có hồ sơ ấy thì báo, không mở nhầm.
  for (const browser of ["Chrome – Nhà", "c-laptop"]) assert.equal((await laptop.docs.openForUser({ path: "https://a.vn", browser })).browser, "Chrome – Nhà");
  assert.deepEqual(desk.opened.splice(0).map(({ browser }) => browser.profile), ["Default", "Default"]);
  await assert.rejects(laptop.docs.openForUser({ path: "https://a.vn", browser: "Chrome – Lạ" }), /Không thấy trình duyệt "Chrome – Lạ". Đang nối: "Chrome – Xưởng", "Chrome – Nhà"/);
  desk.audits.length = 1;
  assert.match(page.opened_on, /^máy bàn \(PC\) /);
  assert.match(page.ghi_chu, /^Đã hiện ở máy bàn \(PC\) .*Làm tiếp trên trang này thì qua connector "May ban MCP"/);

  const sent = await laptop.docs.openForUser({ path: file, app: "foxit" });
  const [{ file: copy, app }] = desk.opened.splice(0);
  assert.equal(app, "foxit");
  assert.equal(basename(copy), "Báo giá tủ bếp.pdf");
  assert.equal(readFileSync(copy, "utf8"), "nội dung");
  assert.equal(statSync(copy).mode & 0o222, 0);
  assert.ok(copy.startsWith(desk.config.tempDir));
  assert.equal(sent.read_only_copy, true);
  assert.match(sent.ghi_chu, /bản chép chỉ đọc, bản chính vẫn ở máy này/);
  assert.deepEqual(laptop.opened, []);
  assert.deepEqual(desk.audits.map(([what, { kind }]) => [what, kind]), [["shown", "page"], ["shown", "file"]]);

  desk.blind = true;
  const unseen = await laptop.docs.openForUser({ path: "https://a.vn" });
  assert.match(unseen.ghi_chu, /^Đã gọi mở ở/); assert.match(unseen.warnings[0], /chưa thấy cửa sổ trình duyệt mới/);
  desk.blind = false; desk.opened.length = 0;

  // Họ về laptop: mở ngay tại đây, như trước 0.48.0.
  pass(10 * MINUTE); laptop.touch.idle = SECOND;
  const here = await laptop.docs.openForUser({ path: file });
  assert.deepEqual([here.path, here.opened_path, here.unblocked_copy, here.window, here.opened_on], [file, file, false, "Cửa sổ vừa mở", undefined]);
  assert.deepEqual(laptop.opened, [{ file, app: undefined }]); assert.deepEqual(desk.opened, []);
  // Không có ai: vẫn mở ở đây nhưng nói là họ chưa thấy.
  pass(3 * HOUR);
  assert.match((await laptop.docs.openForUser({ path: file })).warnings[0], /^Không có ai ngồi ở máy nào .*Họ chỉ thấy khi về tới máy này/);
});

test("đang đổi qua đổi lại thì mở ở máy vừa chạm sau cùng", async t => {
  const { laptop, desk, pass } = await twoComputers(t);
  laptop.touch.idle = 50 * SECOND; desk.touch.idle = SECOND;
  await laptop.docs.openForUser({ path: "https://a.vn" }); assert.equal(desk.opened.length, 1);
  pass(20 * SECOND); laptop.touch.idle = SECOND;
  await laptop.docs.openForUser({ path: "https://a.vn" }); assert.equal(laptop.opened.length, 1);
});

test("tệp đi qua thư mục chung khi có, hỏng thì gửi thẳng, quá lớn thì báo", async t => {
  const { laptop, desk } = await twoComputers(t), drop = join(folder(), "chung"), file = join(laptop.dir, "phim.mp4");
  writeFileSync(file, "phim"); laptop.touch.idle = 2 * HOUR;
  laptop.config.peer.drop = desk.config.peer.drop = drop;
  assert.equal((await laptop.docs.openForUser({ path: file })).window, "Cửa sổ vừa mở");
  assert.equal(laptop.carried.length, 1); assert.equal(desk.carried.length, 1); assert.equal(desk.carried[0][2], true);
  assert.equal(readFileSync(desk.opened[0].file, "utf8"), "phim");
  assert.ok(laptop.calls.at(-1).length < 400, "chỉ gửi tên ngăn, không gửi tệp");
  // Máy bàn không lấy được từ thư mục chung.
  desk.noDrop = true;
  assert.equal((await laptop.docs.openForUser({ path: file })).window, "Cửa sổ vừa mở");
  assert.equal(desk.opened.length, 2);
  // Laptop không tới được thư mục chung, và tệp quá lớn để đi qua mạng.
  laptop.noDrop = true;
  const big = join(laptop.dir, "dai.mp4"); writeFileSync(big, Buffer.alloc(25 * 1024 * 1024 + 1));
  await assert.rejects(laptop.docs.openForUser({ path: big }), error => error.code === "TOO_BIG" && /Chưa mở/.test(error.message));
  assert.equal(desk.opened.length, 2);
});

test("máy kia từ chối thứ không an toàn, và nói rõ khi đang khóa", async t => {
  const { laptop, desk } = await twoComputers(t), order = (what, body = "x") => laptop.link.ask(`/peer/show?m=${Buffer.from(JSON.stringify(what)).toString("base64url")}`, { body: Buffer.from(body), timeoutMs: 4_000 });
  for (const name of ["a.exe", "a.docm", "a.lnk", "..\\a.pdf", "../a.pdf", "C:\\a.pdf", "a.pdf:x.pdf", " .pdf", "", undefined]) assert.deepEqual(await order({ name }), { ok: false, error: "loại tệp này không mở theo cách đó được" }, String(name));
  for (const url of ["javascript:alert(1)", "file:///c:/x.exe", "ms-settings:"]) assert.equal((await order({ url })).ok, false, url);
  assert.equal((await order({ name: "a.pdf", slot: "../../x" })).noDrop, true);
  assert.equal((await laptop.link.ask("/peer/show?m=%7B", { body: Buffer.from("x"), timeoutMs: 4_000 })).error, "yêu cầu đọc không được");
  assert.deepEqual(desk.opened, []);
  laptop.touch.idle = 2 * HOUR; desk.closed = "Harness ở máy ấy đang khóa quyền mở chương trình";
  await assert.rejects(laptop.docs.openForUser({ path: "https://a.vn" }), error => error.code === "OPEN_THERE_FAILED" && /Chưa mở được ở máy bàn \(PC\).*đang khóa quyền.*connector "May ban MCP"/.test(error.message));
  await assert.rejects(laptop.docs.openForUser({ path: "http://localhost:3000/x" }), error => error.code === "ONLY_HERE");
  await assert.rejects(laptop.docs.openForUser({ path: "https://" }), error => error.code === "BAD_URL");
});

test("bản chép để xem cũ hơn một tuần thì dọn", async t => {
  const { laptop, desk } = await twoComputers(t), file = join(laptop.dir, "a.pdf"), root = join(desk.config.tempDir, "tu_may_khac");
  writeFileSync(file, "x"); laptop.touch.idle = 2 * HOUR;
  await laptop.docs.openForUser({ path: file });
  const [old] = readdirSync(root), past = new Date(Date.now() - 8 * 24 * HOUR);
  utimesSync(join(root, old), past, past);
  await laptop.docs.openForUser({ path: file });
  for (let i = 0; i < 40 && existsSync(join(root, old)); i++) await new Promise(done => setTimeout(done, 50));
  assert.equal(existsSync(join(root, old)), false);
  assert.equal(readdirSync(root).length, 1);
});

test("hồ sơ trình duyệt Harness đang nối, và địa chỉ web an toàn cho dòng lệnh", () => {
  const list = (...items) => linkedBrowser({ listBrowsers: () => items }), two = [{ browserId: "b1", browser: "chrome", label: "Chrome – Xưởng", preferred: true, profile: { dir: "P1", name: "duc" } }, { browserId: "b2", browser: "coccoc", label: "Cốc Cốc", profile: { dir: "P2", alias: "Nhà" } }];
  for (const [asked, profile] of [[undefined, "P1"], ["", "P1"], ["chrome – xuong", "P1"], ["DUC", "P1"], ["b2", "P2"], ["nhà", "P2"], ["coccoc", "P2"]]) assert.equal(linkedBrowser({ listBrowsers: () => two }, asked).profile, profile, String(asked));
  assert.deepEqual(linkedBrowser({ listBrowsers: () => [] }, "chrome"), { exe: "chrome.exe" });
  assert.throws(() => linkedBrowser({ listBrowsers: () => two }, "khác"), error => error.code === "BROWSER_NOT_FOUND");
  assert.deepEqual(list({ browser: "coccoc", profile: { dir: "Default" } }, { browser: "chrome", profile: { dir: "Profile 2" }, default: true }), { exe: "chrome.exe", profile: "Profile 2" });
  assert.deepEqual(list({ browser: "chrome", profile: { dir: "A" }, default: true }, { browser: "chrome", profile: { dir: "B" }, preferred: true }), { exe: "chrome.exe", profile: "B" });
  assert.equal(list({ browser: "chrome", profile: null }), null); assert.equal(linkedBrowser(undefined), null);
  assert.equal(webAddress("https://a.vn/\"; calc`'"), "https://a.vn/%22;%20calc%60%27");
  assert.equal(webAddress("D:\\a.pdf"), null); assert.equal(webAddress(undefined), null);
  assert.equal(effectOf("office_open_for_user", { path: "https://a.vn/vao?token=bi-mat#x" }, {}), "mở cho xem trang https://a.vn/vao");
  assert.equal(effectOf("office_open_for_user", { path: "D:/HS/a.pdf" }, {}), "mở cho xem D:\\HS\\a.pdf");
});

test("nhận ra lệnh làm hiện một thứ lên màn hình", () => {
  const shows = [
    [`Start-Process chrome.exe -ArgumentList '--profile-directory=Default','https://a.vn/'`, "page"],
    [`Start-Process "chrome.exe" -ArgumentList "--profile-directory=\`"Default\`" https://a.vn/x"`, "page"],
    [`$u = 'https://a.vn/x?a=1&b=2'; Start-Process $u`, "page"], [`$url="https://a.vn"\nstart $url`, "page"], [`start https://a.vn`, "page"],
    [`& "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" https://a.vn`, "page"],
    [`$chrome = "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe"; & $chrome --new-window "https://a.vn"`, "page"],
    [`Start-Process (Join-Path $env:ProgramFiles 'Google\\Chrome\\Application\\chrome.exe') 'https://a.vn'`, "page"],
    [`[System.Diagnostics.Process]::Start("https://a.vn")`, "page"], [`cmd /c start "" "https://a.vn"`, "page"], [`cmd.exe /c "start https://a.vn"`, "page"],
    [`Start-Process chrome -ArgumentList @(\n '--new-window',\n 'https://a.vn'\n)`, "page"], [`Start-Process chrome -ArgumentList '--app=https://a.vn'`, "page"],
    [`if (Test-Path x) { Start-Process 'https://a.vn' }`, "page"], [`Start-Process msedge $link`, "page"],
    [`powershell -NoProfile -Command "Start-Process 'https://a.vn'"`, "page"], [`explorer https://a.vn`, "page"], [`python -m webbrowser "https://a.vn"`, "page"], [`rundll32 url.dll,FileProtocolHandler https://a.vn`, "page"],
    [`Invoke-Item 'D:\\HS\\01. Hồ sơ'`, "folder"], [`explorer.exe "D:\\HS"`, "folder"], [`explorer /select,"D:\\HS\\a.pdf"`, "folder"], [`Start-Process explorer.exe -ArgumentList '"D:\\HS\\Ho so"'`, "folder"],
    [`ii "D:\\HS\\a b.pdf"`, "file"], [`Invoke-Item -LiteralPath $f`, "file"], [`Start-Process 'D:\\HS\\bao gia.docx'`, "file"], [`Start-Process winword.exe -ArgumentList '"D:\\a b.docx"'`, "file"],
    [`Start-Process chrome 'file:///D:/x/bao-cao.html'`, "file"], [`Start-Process msedge.exe -ArgumentList '"D:\\x\\bao cao.pdf"'`, "file"],
    [`$p = Start-Process notepad.exe 'D:\\a.txt' -PassThru; $p.Id`, "file"], [`Get-ChildItem D:\\x | ForEach-Object { Invoke-Item $_.FullName }`, "file"],
    [`Start-Process 'ms-settings:printers'`, "window"], [`[System.Windows.Forms.MessageBox]::Show('Xong')`, "window"],
    [`[void][Win]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x53)`, "window"], [`Start-Process powershell -Verb RunAs -ArgumentList '-File x.ps1'`, "admin"],
  ];
  for (const [script, kind] of shows) assert.equal(showsOnScreen(script)?.kind, kind, script);
  // Đánh thức trình duyệt để làm ngầm, chạy chương trình, hay chỉ nhắc tới lệnh ấy trong một chuỗi: không được chặn.
  const quiet = [
    `Start-Process chrome.exe -ArgumentList '--profile-directory="Profile 6"','--no-startup-window'`, `Start-Process chrome.exe -WindowStyle Minimized -ArgumentList '--profile-directory="Profile 6"','about:blank'`,
    `Start-Process chrome.exe -ArgumentList '--profile-directory=Default' -WindowStyle Hidden`, `Start-Process chrome`, `Start-Process "C:\\x\\chrome.exe" '--headless=new --screenshot=D:\\a.png https://a.vn'`,
    `Start-Process -FilePath 'D:\\tools\\app.exe' -ArgumentList '--url https://a.vn'`, `Start-Process python -ArgumentList 'x.py https://a.vn' -WindowStyle Hidden`, `Start-Process python 'x.py'`, `python D:\\x\\a.py https://a.vn`, `python -c "print('https://a.vn')"`,
    `Stop-Process -Name explorer -Force; Start-Process explorer`, `Get-Process explorer,chrome | Stop-Process`, `Set-Content a.ps1 @'\nStart-Process https://a.vn\n'@`, `Add-Content log.txt "Start-Process https://a.vn"`,
    `# Start-Process https://a.vn\nGet-Date`, `Invoke-WebRequest "https://a.vn/x.pdf" -OutFile x.pdf`, `Invoke-WebRequest ("https://a.vn/x.pdf") -OutFile "D:\\x.pdf"`, `Start-Sleep 2; Restart-Service x`,
    `Get-Content 'D:\\a.txt'`, `"D:\\a.pdf"`, `$f = 'D:\\a.pdf'; Test-Path $f`, `Start-Process 'D:\\a.pdf' -Verb Print`, `Start-Process winword -WindowStyle Hidden 'D:\\a.docx'`, `cmd /c start /min "" app.exe https://a.vn`,
    `cmd /c dir D:\\`, `cmd /c start "" "D:\\phan mem\\app.exe"`, `Start-Job { Start-Sleep 3 }`, `Start-BitsTransfer https://a.vn/x.zip D:\\x.zip`, `$r = Invoke-RestMethod 'https://a.vn'; $r.start`,
    `(Get-Item 'D:\\a.pdf').Length`, `git -C D:\\x log --oneline`, `Start-Process git -ArgumentList 'clone','https://a.vn/b.git' -Wait -NoNewWindow`, `Start-Process git -ArgumentList 'clone','https://a.vn/b.git' -Wait`,
    `Get-Process | ? { $_.Name -match 'chrome|msedge' }`, `taskkill /im explorer.exe /f`, `Start-Process 'D:\\x\\setup.exe' '/S'`, `Start-Process explorer.exe "\`"$exe\`""`, `explorer.exe 'C:\\App\\harness.exe'`, `Invoke-Item 'C:\\App\\chay.lnk'`, `[void][Win]::SetWindowPos($h, [IntPtr](1), 0, 0, 0, 0, 0x13)`, "",
  ];
  for (const script of quiet) assert.equal(showsOnScreen(script), null, script);
  for (const code of [`import os\nos.startfile(r'D:\\a.pdf')`, `import webbrowser; webbrowser.open('https://a.vn')`, `subprocess.run(['explorer', 'D:\\\\x'])`, `subprocess.Popen(r'explorer /select,"D:\\a"')`, `subprocess.run(['powershell','-Command','Start-Process https://a.vn'])`]) assert.ok(pythonShows(code), code);
  for (const code of [`os.startfile(p, "print")`, `# os.startfile(x)\nprint(1)`, `subprocess.run(['powershell','Start-Process chrome --no-startup-window https://a'])`, `print('explorer')`, `open('explorer.txt')`, `subprocess.Popen(['explorer.exe', r'C:\\App\\harness.exe'])`]) assert.equal(pythonShows(code), null, code);
  assert.deepEqual(["// HIEN O MAY NAY: chỉ có ở đây", "# Hiện ở máy này: họ bảo", "// HIEN O MAY NAY:", "x"].map(keepsHere), [true, true, false, false]);
});

/** Harness thật cho một AI, với máy kia là một Harness khác. */
async function harness(t, seat, { client: name = "claude-code", ...more } = {}) {
  const dir = folder(), at = part => join(dir, part), ran = [];
  for (const part of ["backups", "scripts", "tri_thuc"]) mkdirSync(at(part));
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [dir], intakeRoots: [], dataDir: dir, backupDir: at("backups"), writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST",
    accessMode: { mode: "open", credentialGuard: true }, codeScriptsDir: at("scripts"), knowledgeLocalDir: at("tri_thuc"), ...more };
  const store = new Store(at("test.sqlite")), d = {};
  const terminal = { preview: command => ({ actionId: "a", commandHash: "h", confirmationToken: "t", command }), execute: async () => { ran.push("chạy"); return { code: 0, stdout: "đã chạy", stderr: "" }; }, listRunning: () => [], warmShellStatus: () => ({}) };
  const runtime = { ...Object.fromEntries("office skills screen projects documents desktop intake pdf desktopIntake browser".split(" ").map(part => [part, d])), config, store, files: new FileService(config, store), terminal, ...(seat ? { userSeat: seat } : {}) };
  const server = createWorkstationMcp(createWorkstationRuntime(runtime), { agent: name }), [a, b] = InMemoryTransport.createLinkedPair(), client = new Client({ name, version: "1.0.0" });
  await server.connect(b); await client.connect(a);
  t.after(async () => { await client.close(); await server.close(); store.db.close(); });
  const call = async (tool, args) => { const r = await client.callTool({ name: tool, arguments: args }); return { failed: r.isError === true, text: r.content.map(c => c.text).join("\n") }; };
  return { ran, call, run: (code, task = "Nộp hồ sơ", lang) => call("code_run", { code, task, ...(lang ? { lang } : {}) }), described: async () => (await client.listTools()).tools.find(x => x.name === "code_run").description };
}

test("qua Harness thật: đúng ca mã QR mở nhầm máy, từ lúc nhận việc tới lúc mở đúng chỗ", async t => {
  const { laptop, desk, pass } = await twoComputers(t);
  laptop.touch.idle = 150 * MINUTE; desk.touch.idle = 2 * SECOND;
  const { run, ran } = await harness(t, laptop.seat, { machine: laptop.config.machine, peer: laptop.config.peer });
  const open = `await tools.terminal_execute({ command: "Start-Process chrome.exe -ArgumentList '--profile-directory=Default','https://dang-ky.example.vn/'" });`;
  // Một script vừa nhận việc vừa mở trang luôn, như lần xảy ra thật: lời nhắc thì tới muộn, cửa chặn thì kịp.
  const first = await run(`const b = await tools.brain_start({ yeu_cau: 'nộp hồ sơ giúp anh' });\n${open}\nreturn b;`);
  assert.equal(first.failed, true);
  assert.match(first.text, /WRONG_SCREEN: chưa mở trang https:\/\/dang-ky\.example\.vn\//);
  assert.deepEqual(ran, []);
  const told = await run("return await tools.brain_start({ yeu_cau: 'nộp hồ sơ giúp anh' })");
  assert.match(told.text, /^MÁY: [^\n]*\n+CHỖ NGỒI: Người dùng đang ngồi ở máy bàn \(PC\)/m);
  assert.doesNotMatch(told.text, /\[chỗ ngồi\]/, "đã nói trong brain_start thì không nói hai lần");
  const shown = await run("return await tools.office_open_for_user({ path: 'https://dang-ky.example.vn/' })");
  assert.equal(shown.failed, false, shown.text);
  assert.match(shown.text, /Đã hiện ở máy bàn \(PC\)/);
  assert.equal(desk.opened[0].url, "https://dang-ky.example.vn/");
  // Họ bảo cứ mở ở laptop, hay lệnh chỉ đánh thức trình duyệt: chạy bình thường.
  assert.equal((await run(`// HIEN O MAY NAY: anh bảo mở sẵn ở laptop\n${open}\nreturn 1`)).failed, false);
  assert.equal((await run(`await tools.terminal_execute({ command: "Start-Process chrome.exe -ArgumentList '--profile-directory=Default','--no-startup-window'" }); return 1`)).failed, false);
  assert.equal(ran.length, 2);
  assert.match((await run("Start-Process 'https://a.vn'", "Nộp hồ sơ", "ps")).text, /WRONG_SCREEN/);
  assert.match((await run("import os\nos.startfile(r'D:\\a.pdf')", "Nộp hồ sơ", "py")).text, /WRONG_SCREEN/);
  // Họ sang laptop giữa chừng: script kế tiếp báo một lần.
  pass(5 * MINUTE); laptop.touch.idle = SECOND; await laptop.seat.find();
  assert.match((await run("return 1")).text, /\[chỗ ngồi\] Người dùng đã sang ngồi ở laptop này/);
  assert.doesNotMatch((await run("return 2")).text, /\[chỗ ngồi\]/);
  assert.equal((await run(`${open}\nreturn 1`)).failed, false);
});

test("chat chưa gọi brain_start vẫn được báo một dòng; chưa ghép thì mọi câu trả lời như trước", async t => {
  const { laptop, desk } = await twoComputers(t);
  laptop.touch.idle = 150 * MINUTE; desk.touch.idle = 2 * SECOND;
  const paired = await harness(t, laptop.seat, { machine: laptop.config.machine, peer: laptop.config.peer });
  await laptop.seat.find();
  assert.match((await paired.run("return 1")).text, /\n\[chỗ ngồi\] Người dùng đang ngồi ở máy bàn \(PC\)/);
  const alone = await harness(t, new UserSeat({ machine: laptop.config.machine }, new PeerLink(() => undefined)), { machine: laptop.config.machine }), before = await harness(t, undefined, { machine: laptop.config.machine });
  for (const code of ["return 1", "return await tools.brain_start({ yeu_cau: 'xem giúp' })"]) assert.equal((await alone.run(code)).text, (await before.run(code)).text);
  assert.equal((await alone.run(`await tools.terminal_execute({ command: "Start-Process 'https://a.vn'" }); return 1`)).failed, false);
});

test("mô tả code_run nói đây là máy nào ở cả hai kiểu, và còn dưới mức cắt khi đã ghép", async t => {
  const peer = { url: "https://may-ban.example.com", connector: "May ban MCP", secret: SECRET };
  for (const [kind, codeOnly] of [["desktop", undefined], ["laptop", { enabled: true }]]) {
    const config = { machine: { kind, note: kind === "laptop" ? "Máy in ở máy bàn: dùng connector May ban MCP (Harness PC)." : "" }, peer, codeOnly, longMemory: { enabled: true, brain: true, sources: ["x.md"] } };
    const made = await harness(t, undefined, config);
    for (let i = 0; i < 30; i++) writeFileSync(join(folder(), `x${i}`), "");
    const text = await made.described();
    assert.ok(text.length <= 2_048, `${kind} ${text.length}`);
    assert.match(text, kind === "laptop" ? /^Only way to the user's laptop / : /^Runs on the user's desktop PC /);
    assert.match(text, /\(rules, which computer they sit at, notes\)/);
    const guide = SERVER_INSTRUCTIONS_FOR({ accessMode: { mode: "open", credentialGuard: true }, scratchRoot: "D:\\Mot_Thu_Muc_Kha_Dai_Tren_May\\_tmp\\viec", ...config }, Boolean(codeOnly));
    assert.match(guide.split("\n")[0], /Their other computer: connector "May ban MCP"\. brain_start says where they sit now\./);
    // Tên máy Windows dài tối đa 15 ký tự.
    if (codeOnly) { assert.match(guide, /TRƯỚC khi ghi, gửi, đăng hay mở gì cho họ xem\./); assert.ok(guide.length - hostname().length + 15 <= 4_096, String(guide.length)); }
  }
  assert.doesNotMatch(await (await harness(t, undefined)).described(), /Runs on the user's|which computer/);
});
