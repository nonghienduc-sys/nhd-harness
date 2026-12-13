import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, stat, utimes, readdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { readVideoQueue } from "../dist/video-queue.js";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "video-test-"));
  const q = join(root, "_hang_doi");
  await mkdir(q);
  async function put(phim, trang_thai, more = {}) {
    const path = join(q, phim + ".json");
    await writeFile(path, "\uFEFF" + JSON.stringify({ phim, trang_thai, so_khung: 120, ...more }));
    return path;
  }
  async function source(film, body) {
    const dir = join(root, film, "src");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "dung.py"), body);
  }
  return { root, q, put, source };
}

test("optional queue and idle runner", async () => {
  const { root, put, source } = await fixture();
  assert.deepEqual(await readVideoQueue(), { configured: false });
  assert.deepEqual(await readVideoQueue(join(root, "missing")), { configured: false });
  assert.deepEqual((await readVideoQueue(root)).videos, []);
  await put("a", "cho");
  const idle = await readVideoQueue(root);
  assert.equal(idle.waitingForRunner, true);
  assert.equal(idle.videos[0].eta, null);
  await put("b", "dang_ghep");
  assert.equal((await readVideoQueue(root)).waitingForRunner, false);
  await put("c", "dang_xuat", { bat_dau: "2020-01-01T00:00:00" });
  await source("c", "start({W},{H},4)");
  const c = (await readVideoQueue(root)).videos.find(v => v.phim === "c");
  assert.equal(c.samples, null);
  assert.equal(c.eta, null);
});

test("BOM, samples, progress, cumulative estimates, redaction, unchanged inputs", async () => {
  const { root, q, put, source } = await fixture();
  const path = await put("run", "dang_xuat", { khung: 60, ms_khung: 900, bat_dau: "2099-01-01T00:00:00" });
  await source("run", "start({W},{H},4)");
  await source("z", "start({W},{H},{os.environ.get('NSUB','8')})");
  await put("a", "cho", { them_luc: "2026-01-02T00:00:00" });
  await put("z", "cho", { them_luc: "2026-01-01T00:00:00" });
  await put("done", "xong", { tep: "C:\\out\\done.mp4" });
  await put("bad", "loi", { loi: "token=hidden " + "x".repeat(400) });
  await put("cancel", "huy");
  await put("escape", "cho", { phim: "../escape" });
  await writeFile(join(q, "broken.json"), "{");
  await writeFile(join(q, "large.json"), " ".repeat(65537));
  const t = Date.UTC(2026, 0, 1);
  await utimes(path, new Date(t), new Date(t));
  async function snapshot() {
    return Promise.all((await readdir(root, { recursive: true })).sort().map(async name => {
      const file = join(root, name), info = await stat(file);
      return [name, info.mtimeMs, info.isFile() && await readFile(file)];
    }));
  }
  const before = await snapshot();
  const data = await readVideoQueue(root, t + 1200001);
  assert.deepEqual(await snapshot(), before);
  assert.equal(data.skipped, 3);
  assert.equal(data.stalled, true);
  assert.equal(data.videos.length, 6);
  const get = name => data.videos.find(v => v.phim === name);
  assert.equal(get("run").percent, 50);
  assert.equal(get("run").samples, 4);
  assert.equal(get("z").samples, 8);
  assert.equal(get("z").sampleDefault, true);
  assert.equal(get("a").samples, null);
  assert.equal(get("done").tep, "done.mp4");
  assert.equal(get("bad").loi.length, 300);
  assert.ok(!get("bad").loi.includes("hidden"));
  assert.deepEqual(["run","z","a"].map(n => Date.parse(get(n).eta) - t), [54000,162000,270000]);
});

test("video kind comes from the job, otherwise from the folder name", async () => {
  const { root, put } = await fixture();
  await put("ngu_phap_01", "cho");
  await put("phong_ngu_3d", "cho");
  await put("TOEIC_thu", "cho", { loai: "xuong" });
  await put("ban_le", "cho", { loai: "<b>" });
  const kinds = Object.fromEntries((await readVideoQueue(root)).videos.map(v => [v.phim, v.loai]));
  assert.deepEqual(kinds, { ngu_phap_01: "khac", phong_ngu_3d: "xuong", TOEIC_thu: "xuong", ban_le: "xuong" });
});

test("directory links cannot supply samples", async () => {
  const { root, put } = await fixture();
  const outside = await fixture();
  await outside.source("film", "start({W},{H},9)");
  await symlink(join(outside.root, "film"), join(root, "film"), "junction");
  await put("film", "cho");
  assert.equal((await readVideoQueue(root)).videos[0].samples, null);
});

test("panel uses plain text, pauses when hidden and retains progress on failure", async () => {
  class Element {
    children = [];
    appendChild(el) { this.children.push(el); }
    replaceChildren() { this.children = []; }
    setAttribute(key,value) { this[key] = value; }
    set innerHTML(_) { assert.fail("unsafe insertion"); }
    classList = { contains: () => true };
  }
  const later = new Date(Date.now() + 26 * 3600_000 + 30_000);
  const nodes = {}, unsafe = "<img src=x onerror=alert(1)>";
  let tick, visibility, calls = 0;
  const document = {
    getElementById: id => nodes[id] ??= new Element(),
    createElement: () => new Element(),
    addEventListener: (_, cb) => visibility = cb
  };
  vm.runInNewContext(await readFile("dashboard/video-queue-panel.js","utf8"), {
    document, AbortSignal, MutationObserver: class { observe() {} },
    setInterval(cb, delay) { assert.equal(delay,5000); tick = cb; },
    clearInterval() { tick = null; },
    fetch: async () => {
      if (++calls > 1) throw Error();
      return { ok: true, json: async () => ({ configured: true, videos: [
        { phim: unsafe, loai: "khac", trang_thai: "dang_xuat", khung: 1234, so_khung: 3911, ms_khung: 1342, percent: 32, eta: later.toISOString() },
        { phim: "failed", trang_thai: "loi", loi: unsafe, updatedAt: new Date().toISOString() }
      ] }) };
    }
  });
  await tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  const card = nodes.videoList.children[0];
  assert.equal(card.children[0].textContent, unsafe);
  assert.equal(card.children[0].children[0].textContent, "Video khác");
  assert.equal(card.children[1].value, 1234);
  assert.match(card.children[2].textContent, /1\.234\/3\.911 khung · 32%/);
  assert.equal(card.children[3].textContent, "1,3 giây/khung");
  assert.ok(card.children[4].textContent.startsWith("còn khoảng 26 giờ 1 phút · dự kiến xong "));
  assert.ok(card.children[4].textContent.endsWith(" ngày " + later.getDate() + "/" + (later.getMonth() + 1)));
  assert.equal(nodes.videoList.children.at(-1).children.at(-1).textContent, unsafe);
  await tick();
  assert.equal(nodes.videoList.children[0], card);
  assert.match(nodes.videoNotice.textContent, /Không thể/);
  document.hidden = true;
  visibility();
  assert.equal(tick, null);
});
