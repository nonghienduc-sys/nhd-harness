import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodeRunMonitor } from "../dist/code-run-monitor.js";

test("recent code_run audit restores valid rows once, bounded by id, without displacing live runs", async () => {
  const root = mkdtempSync(join(tmpdir(), "restore-runs-"));
  process.env.WORKSTATION_MCP_DATA_DIR = root;
  const { Store } = await import("../dist/db.js");
  const store = new Store(join(root, "audit.sqlite"));
  const monitor = new CodeRunMonitor();
  const load = () => monitor.restore(store.recentCodeRuns());
  const endedAt = Date.now() - 10000;
  const at = new Date(endedAt).toISOString();
  const detail = { ok: true, code: "// Việc: Báo cáo\nconst token='PRIVATE_CODE'", elapsedMs: 12,
    calls: ["read:ok", "list:err", "get:unfinished", "wait:not_started"], callCount: 54 };
  try {
    const insert = store.db.prepare("INSERT INTO audit(id,at,action,status,detail) VALUES(?,?,?,?,?)");
    const add = (id, data = detail, status = "ok", time = at) =>
      insert.run(id, time, "code_run", status, typeof data === "string" ? data : JSON.stringify(data));
    add(1);
    add(2);
    insert.run(50001, at, "other", "ok", "{}");
    load();
    assert.deepEqual(monitor.list().map(r => r.id), ["audit-2"]);
    const restored = monitor.get("audit-2");
    assert.equal(restored.restored, true);
    assert.equal(monitor.list()[0].restored, true);
    assert.equal(restored.startedAt, endedAt - 12);
    assert.equal(restored.endedAt, endedAt);
    assert.equal(restored.callCount, 54);
    assert.equal(restored.task, "Báo cáo");
    assert.equal(restored.taskSource, "comment");
    assert.equal(restored.returnedChars, null);
    assert.deepEqual(restored.calls.map(c => c.status), ["ok", "err", "unfinished", "not_started"]);
    assert.ok(restored.calls.every(c => c.ms === null && !c.argsPreview));
    assert.doesNotMatch(JSON.stringify(restored), /PRIVATE_CODE/);
    for (let i = 0; i < 35; i++) add(50002 + i);
    add(50037, { ...detail, ok:false, code:"return 1", error:"Script execution timed out password=PRIVATE_ERROR",
      session:"PRIVATE_ID", resultPreview:"PRIVATE_RESULT", logs:["PRIVATE_LOG"] }, "error");
    add(50038, { ...detail, ok:false, error:"Quá thời gian 1000 ms, đã dừng tiến trình mã." }, "error");
    add(50039, "{");
    add(50040, { ...detail, elapsedMs:-1 });
    add(50041, detail, "ok", "broken");
    add(50042, { ...detail, calls:["a:bad"] });
    add(50043, "null");
    const changes = () => store.db.prepare("SELECT total_changes() AS n").get().n;
    const before = changes();
    load();
    assert.equal(monitor.list().length, 30);
    assert.equal(monitor.list()[0].id, "audit-50038");
    assert.equal(monitor.list().at(-1).id, "audit-50009");
    for (const row of monitor.list().slice(0, 2)) assert.equal(row.status, "timeout");
    assert.equal(monitor.get("audit-50037").task, null);
    assert.doesNotMatch(JSON.stringify(monitor.get("audit-50037")), /PRIVATE_/);
    const begin = () => {
      const feed = monitor.begin();
      feed({type:"start", code:"return 2", codeSha256:"abc", startedAt:Date.now()});
      return feed;
    };
    begin()({type:"finish", ok:true, elapsedMs:1});
    begin();
    const ids = () => monitor.list().map(r => r.id);
    const expected = ids();
    load(); load();
    assert.deepEqual(ids(), expected);
    assert.equal(new Set(ids()).size, 30);
    assert.equal(monitor.list()[0].status, "running");
    assert.equal(monitor.list()[1].status, "ok");
    assert.equal(changes(), before);
  } finally { store.db.close(); }
  const ids = monitor.list().map(r => r.id);
  assert.doesNotThrow(load);
  assert.deepEqual(monitor.list().map(r => r.id), ids);
});

test("Store indexes active pending actions on legacy open without changing any rows", async () => {
  const root = mkdtempSync(join(tmpdir(), "pending-index-"));
  process.env.WORKSTATION_MCP_DATA_DIR = root;
  const { Store } = await import("../dist/db.js");
  const path = join(root, "legacy.sqlite");
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE pending(
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL,
    expected_hash TEXT, token_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  )`);
  const now = new Date().toISOString();
  const insert = old.prepare("INSERT INTO pending VALUES (?, 'test', '{}', NULL, 'fake', ?, ?, ?)");
  const future = "2999-01-01T00:00:00.000Z";
  insert.run("used", future, 1, now);
  insert.run("expired", "2000-01-01T00:00:00.000Z", 0, now);
  insert.run("expires-now", now, 0, now);
  insert.run("active", future, 0, now);
  const rows = db => db.prepare("SELECT * FROM pending ORDER BY id").all();
  const original = rows(old);
  old.close();
  const sql = "SELECT COUNT(*) AS count FROM pending WHERE used=0 AND expires_at>?";
  for (let i = 0; i < 2; i++) {
    const store = new Store(path);
    try {
      const plan = store.db.prepare("EXPLAIN QUERY PLAN " + sql).all(now).map(r => r.detail).join(" ");
      assert.match(plan, /SEARCH pending USING (?:COVERING )?INDEX idx_pending_active/i);
      assert.doesNotMatch(plan, /\bSCAN\b/i);
      assert.equal(store.db.prepare(sql).get(now).count, 1);
      assert.equal(store.stats().pendingActions, 1);
      assert.deepEqual(rows(store.db), original);
    } finally { store.db.close(); }
  }
});
