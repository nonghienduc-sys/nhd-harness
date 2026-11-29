import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { ProjectRagService } from "../dist/project-rag.js";
import { capabilityPermission, capabilityRisk, capabilityIsMutation } from "../dist/capability-registry.js";

// Bản clone mới chưa có runtime/semantic-memory-venv: bỏ qua test cần Python thật.
const RAG_PY_SKIP = existsSync(join(process.cwd(), "runtime", "semantic-memory-venv", "Scripts", "python.exe")) ? false : "chưa có runtime/semantic-memory-venv";

test("project-isolated hybrid retrieval, provenance, token limits, stale detection and source guards", { timeout: 240000, skip: RAG_PY_SKIP }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "nhd-project-rag-"));
  const a = join(dir, "HTX"), b = join(dir, "TRADING");
  mkdirSync(a); mkdirSync(b);
  const docA = join(a, "ho-tro.txt"), docB = join(b, "bot.txt");
  writeFileSync(docA, "# Kinh phí hỗ trợ dự án\n\nDự án cộng đồng Tiến Thắng được ghi nhận kinh phí 661 triệu đồng.", "utf8");
  writeFileSync(docB, "# Quản trị rủi ro\n\nBot SOLUSDT giao dịch ký quỹ với chế độ isolated, thời gian nến 1 giờ.", "utf8");
  const files = { resolvePath: p => resolve(p) };
  const config = { projectWorkspaceRoot: dir };
  const pdf = { read: async () => { throw Error("mock PDF not expected"); } };
  const rag = new ProjectRagService(config, files, pdf);
  try {
    const empty = await rag.status(a);
    assert.equal(empty.indexed, false, "read-only status must not create a DB");
    await assert.rejects(() => rag.index(a, docB), /Cross-project/);
    await assert.rejects(() => rag.index(dir, docA), /concrete project/);
    writeFileSync(join(a, ".env"), "private=secret", "utf8");
    await assert.rejects(() => rag.index(a, join(a, ".env")), /denied/);
    const ingA = await rag.index(a, docA);
    const ingB = await rag.index(b, docB);
    assert.equal(ingA.ok, true); assert.equal(ingB.ok, true);
    assert.equal(ingA.unchanged, false);
    assert.equal((await rag.index(a, docA)).unchanged, true, "idempotent ingest avoids duplicate chunks");
    const statusA = await rag.status(a);
    assert.ok(statusA.chunks >= 1);
    assert.equal(statusA.chunks, statusA.fts_chunks);
    assert.equal(statusA.sources, 1);
    const foundA = await rag.query(a, "Kinh phí dự án cộng đồng Tiến Thắng bao nhiêu?", 6, 1800);
    assert.equal(foundA.indexed, true);
    assert.ok(foundA.results.length >= 1);
    assert.ok(foundA.results.every(hit => hit.source === docA));
    assert.ok(foundA.results.some(hit => hit.text.includes("661 triệu")));
    assert.ok(foundA.results.every(hit => hit.citation.locator && hit.untrustedSource === true));
    assert.ok(foundA.returnedChars <= 1800);
    const foundB = await rag.query(b, "SOLUSDT chế độ margin", 5, 1400);
    assert.ok(foundB.results.length >= 1);
    assert.ok(foundB.results.every(hit => hit.source === docB), "no cross-project leakage");
    writeFileSync(docA, "# Kinh phí thay đổi\n\nNội dung đã cập nhật.", "utf8");
    const stale = await rag.query(a, "Tiến Thắng", 5, 1000);
    assert.equal(stale.results.length, 0, "stale evidence is discarded until reindex");
    const updated = await rag.index(a, docA);
    assert.equal(updated.unchanged, false);
    const refreshed = await rag.query(a, "Kinh phí thay đổi", 5, 1000);
    assert.ok(refreshed.results.some(hit => hit.text.includes("đã cập nhật")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("PDF page locators, safe scanned-PDF failure, and independent project index", { timeout: 240000, skip: RAG_PY_SKIP }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "nhd-project-rag-pdf-"));
  const p = join(dir, "RESEARCH");
  mkdirSync(p);
  const source = join(p, "article.pdf");
  writeFileSync(source, "%PDF-TEST-FIXTURE", "utf8");
  let scanned = false;
  const files = { resolvePath: v => resolve(v) };
  const pdf = { read: async () => ({
    totalPages: 2, truncated: false, pages: [
      { page: 1, scanned: false, text: "Nghiên cứu về nguồn phấn hoa cho ong nội Apis cerana." },
      { page: 2, scanned, text: "Cây dược liệu hỗ trợ quần thể ong và nguồn mật." },
    ],
  }) };
  const rag = new ProjectRagService({ projectWorkspaceRoot: dir }, files, pdf);
  try {
    scanned = true;
    await assert.rejects(() => rag.index(p, source), /requires OCR/);
    scanned = false;
    const indexed = await rag.index(p, source);
    assert.equal(indexed.chunks, 2);
    const hits = await rag.query(p, "Cây dược liệu nguồn mật ong", 4, 2000);
    assert.ok(hits.results.length);
    assert.ok(hits.results.some(x => x.citation.page === 2 && x.citation.locator.includes("#page=2")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("RAG ingestion is governed as an explicit write mutation", () => {
  assert.equal(capabilityPermission("project_rag_ingest"), "write");
  assert.equal(capabilityIsMutation("project_rag_ingest"), true);
  assert.equal(capabilityRisk("project_rag_ingest", { readOnlyHint: false, destructiveHint: false }), "mutation");
  assert.equal(capabilityPermission("project_rag_query"), "read");
  assert.equal(capabilityPermission("project_rag_status"), "read");
});

const ragPython = join(process.cwd(), "runtime", "semantic-memory-venv", "Scripts", "python.exe");
const runPython = (code, args = []) => {
  const result = spawnSync(ragPython, ["-X", "utf8", "-c", code, ...args], { encoding: "utf8", windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

test("indexedSources trả đủ manifest lớn hơn 250000 ký tự", { timeout: 60000, skip: RAG_PY_SKIP }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "nhd-large-manifest-"));
  const root = join(dir, "project");
  const db = join(root, ".nhd", "rag", "semantic.db");
  mkdirSync(join(root, ".nhd", "rag"), { recursive: true });
  try {
    runPython(
      "import sqlite3,sys\n" +
      "con=sqlite3.connect(sys.argv[1])\n" +
      "con.execute('CREATE TABLE indexed_sources (source TEXT PRIMARY KEY, sha256 TEXT, size_bytes INTEGER, modified_ms REAL, chunks INTEGER, indexed_at TEXT)')\n" +
      "con.executemany('INSERT INTO indexed_sources VALUES (?,?,?,?,?,?)', [(sys.argv[2] + '/' + 'fixture_' + 'x'*190 + str(i) + '.md', 'a'*64, i, 1700000000000+i, 1, 'fixed') for i in range(3000)])\n" +
      "con.commit(); con.close()\n", [db, root]);
    const rag = new ProjectRagService({ projectWorkspaceRoot: dir }, { resolvePath: p => resolve(p) }, {});
    const manifest = await rag.indexedSources(root);
    assert.equal(manifest.length, 3000);
    assert.equal(new Set(manifest.map(row => row.source)).size, 3000);
    assert.ok(JSON.stringify(manifest).length > 600000);
    assert.ok(manifest.some(row => row.size_bytes === 2999 && row.source.endsWith("2999.md")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("ingest unchanged cập nhật modified_ms nhưng giữ indexed_at", { timeout: 60000, skip: RAG_PY_SKIP }, () => {
  const dir = mkdtempSync(join(tmpdir(), "nhd-unchanged-"));
  const db = join(dir, "semantic.db");
  const source = join(dir, "fixture.md");
  const worker = join(process.cwd(), "skills", "local-semantic-search", "scripts", "project_rag.py");
  try {
    runPython([
      "import importlib.util, json, sqlite3, sys, types",
      "db, source, script = sys.argv[1:]",
      "con = sqlite3.connect(db)",
      "con.execute('CREATE TABLE indexed_sources (source TEXT PRIMARY KEY, sha256 TEXT NOT NULL, size_bytes INTEGER NOT NULL, modified_ms REAL NOT NULL, chunks INTEGER NOT NULL, indexed_at TEXT NOT NULL)')",
      "con.execute('CREATE TABLE chunks (id INTEGER PRIMARY KEY, source TEXT, metadata_json TEXT)')",
      "con.execute('INSERT INTO indexed_sources VALUES (?,?,?,?,?,?)', (source, 'same-hash', 10, 1000, 1, 'original-time'))",
      "con.execute('INSERT INTO chunks VALUES (?,?,?)', (7, source, json.dumps({'source_sha256':'same-hash','size_bytes':10,'modified_ms':1000})))",
      "con.commit(); con.close()",
      "class FakeModel:",
      "    def embed(self, *args): raise AssertionError('unchanged source must not be embedded')",
      "base = types.ModuleType('semantic_store')",
      "base.DEFAULT_MODEL = 'fake'",
      "base.TextEmbedding = FakeModel",
      "base.open_db = lambda *args: (sqlite3.connect(db), FakeModel(), 1)",
      "sys.modules['semantic_store'] = base",
      "sys.modules['sqlite_vec'] = types.ModuleType('sqlite_vec')",
      "spec = importlib.util.spec_from_file_location('project_rag', script)",
      "mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)",
      "result = mod.add_source(db, {'source':source,'sha256':'same-hash','size_bytes':11,'modified_ms':2000,'chunks':[{'text':'fixture'}]})",
      "assert result['ok'] and result['unchanged'] and result['chunks'] == 1, result",
      "with sqlite3.connect(db) as con:",
      "    assert con.execute('SELECT size_bytes,modified_ms,chunks,indexed_at FROM indexed_sources WHERE source=?',(source,)).fetchone() == (11,2000,1,'original-time')",
      "    row = con.execute('SELECT id,metadata_json FROM chunks WHERE source=?',(source,)).fetchone()",
      "    assert row[0] == 7 and json.loads(row[1]) == {'source_sha256':'same-hash','size_bytes':11,'modified_ms':2000}",
      "    assert con.execute('SELECT COUNT(*) FROM chunks').fetchone()[0] == 1",
    ].join("\n"), [db, source, worker]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
