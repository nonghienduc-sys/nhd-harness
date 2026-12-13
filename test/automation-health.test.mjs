import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { readAutomation } from "../dist/automation-health.js";

const at = (h, m = 0, day = 5) => new Date(2026, 0, day, h, m).getTime();
const local = ms => {
  const d = new Date(ms), p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
};
const ids = r => r.alerts.map(a => a.id);
async function log(rows) {
  const path = join(await mkdtemp(join(tmpdir(), "beat-")), "beat.jsonl");
  await writeFile(path, rows.map(([ms, more]) => JSON.stringify({ gio: local(ms), ...more })).join("\n") + "\n{broken");
  return path;
}

test("nothing configured gives no alerts", async () => {
  const r = await readAutomation({}, at(12));
  assert.deepEqual([r.configured, r.alerts, r.gatekeeper, r.backup], [false, [], null, null]);
});

test("gatekeeper silence matters only in working hours and paid runs are counted", async () => {
  const gatekeeperBeatPath = await log([
    [at(9, 0, 1), { token: 50 }], [at(8), { token: 0 }], [at(9), { token: 700 }], [at(9, 10), { token: 300 }]]);
  const run = now => readAutomation({ gatekeeperBeatPath }, now);
  assert.deepEqual(ids(await run(at(10, 10))), []);
  assert.deepEqual(ids(await run(at(10, 11))), ["gatekeeper"]);
  assert.deepEqual(ids(await run(at(22))), []);
  assert.deepEqual(ids(await run(at(8, 29, 6))), []);
  assert.deepEqual(ids(await run(at(8, 30, 6))), ["gatekeeper"]);
  const { gatekeeper } = await run(at(10));
  assert.deepEqual(gatekeeper.day, { runs: 3, paidRuns: 2, tokens: 1000 });
  assert.deepEqual(gatekeeper.week, { runs: 4, paidRuns: 3, tokens: 1050 });
  assert.deepEqual(ids(await readAutomation({ gatekeeperBeatPath: gatekeeperBeatPath + "x" }, at(12))), ["gatekeeper"]);
});

test("backup alerts when failed, old or missing", async () => {
  const run = async (rows, now) => ids(await readAutomation({ backupBeatPath: await log(rows) }, now));
  assert.deepEqual(await run([[at(21, 45), { ok: true }]], at(9, 44, 7)), []);
  assert.deepEqual(await run([[at(21, 45), { ok: true }]], at(9, 46, 7)), ["backup"]);
  assert.deepEqual(await run([[at(20), { ok: true }], [at(21), { ok: false }]], at(22)), ["backup"]);
  assert.deepEqual(await run([], at(22)), ["backup"]);
});

test("video queue alerts only with unfinished work untouched for two hours", async () => {
  const root = await mkdtemp(join(tmpdir(), "video-beat-")), q = join(root, "_hang_doi");
  await mkdir(q);
  const put = async (phim, trang_thai, ms) => {
    const path = join(q, phim + ".json");
    await writeFile(path, JSON.stringify({ phim, trang_thai, so_khung: 10 }));
    await utimes(path, new Date(ms), new Date(ms));
  };
  const run = async now => ids(await readAutomation({ videoQueueDir: root }, now));
  await put("a", "xong", at(8));
  assert.deepEqual(await run(at(20)), []);
  await put("b", "cho", at(8));
  assert.deepEqual(await run(at(10)), []);
  assert.deepEqual(await run(at(10, 1)), ["video"]);
  await put("a", "xong", at(9));
  assert.deepEqual(await run(at(10, 1)), []);
});

test("banner uses plain text, hides when clear and reports a failed check", async () => {
  class Element {
    children = []; hidden = true;
    appendChild(el) { this.children.push(el); }
    replaceChildren() { this.children = []; }
    set innerHTML(_) { assert.fail("unsafe insertion"); }
  }
  const nodes = {}, unsafe = "<img src=x>";
  const period = { runs: 5, paidRuns: 1, tokens: 1000 };
  let tick, response = { ok: true, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ alerts: [{ id: "x", text: unsafe }], gatekeeper: { day: period, week: period } }) };
  vm.runInNewContext(await readFile("dashboard/automation-panel.js", "utf8"), {
    AbortSignal, setInterval: cb => { tick = cb; }, fetch: async () => response,
    document: { getElementById: id => nodes[id] ??= new Element(), createElement: () => new Element(), addEventListener() {} }
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  const banner = nodes.automationAlerts;
  assert.equal(banner.children[0].textContent, unsafe);
  assert.equal(banner.hidden, false);
  assert.match(nodes.crGatekeeper.children[0].textContent, /5 lượt, 1 lượt có gọi Claude, 1\.000 token/);
  response = { ok: true, headers: new Headers({ "content-type": "application/json" }), json: async () => ({ alerts: [], gatekeeper: null }) };
  await tick(); await settle();
  assert.equal(banner.hidden, true);
  response = { ok: false, status: 503 };
  await tick(); await settle();
  assert.match(banner.children[0].textContent, /Không kiểm được/);
});
