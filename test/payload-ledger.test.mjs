import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { payloadRecord, writePayloadLedger, makeChannelProbe, writeChannelProbeLog } from "../dist/payload-ledger.js";

const keys = ["v", "ts", "tool", "ok", "ms", "client", "client_version", "task_run_id",
  "text_chars", "structured_chars", "text_blocks", "image_blocks", "header_chars", "dup_chars",
  "structured_only", "gateway_spilled", "est_tokens"];
const ts = "2026-12-01T12:00:00.000Z";
const call = (more = {}) => ({ ts, tool: "fs_read", ms: 2.56, client: { name: "tester", version: "1" },
  args: { task_run_id: "  sample  " }, ...more });
const data = { example: "a\u00E9" };
const output = { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
function inTemp(fn, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "payload-ledger-test-"));
  const env = { NHD_PAYLOAD_LEDGER: "1", NHD_PAYLOAD_LEDGER_DIR: dir,
    NHD_PAYLOAD_LEDGER_MAX_BYTES: "20000000", NHD_PAYLOAD_LEDGER_RETENTION_DAYS: "30",
    NHD_CHANNEL_PROBE_LOG: join(dir, "probe.jsonl"), ...overrides };
  const prev = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  try { return fn(dir); } finally {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(dir, { recursive: true, force: true });
  }
}
const lines = p => readFileSync(p, "utf8").trim().split("\n").map(JSON.parse);

test("ledger records the exact 17 metadata keys", () => inTemp(dir => {
  const header = "NHD context header";
  const result = { ...output, content: [{ type: "text", text: header }, ...output.content, { type: "image", data: "fake" }] };
  writePayloadLedger(dir, call(), result);
  const row = lines(join(dir, "payload-2026-12-01.jsonl"))[0];
  assert.deepEqual(Object.keys(row), keys);
  assert.equal(row.ts, ts);
  assert.equal(row.ok, true);
  assert.equal(row.ms, 2.6);
  assert.equal(row.task_run_id, "sample");
  assert.equal(row.text_blocks, 2);
  assert.equal(row.image_blocks, 1);
  assert.equal(row.header_chars, header.length);
  assert.equal(row.dup_chars, JSON.stringify(data).length);
  assert.equal(row.est_tokens, Math.ceil((row.text_chars + row.structured_chars) / 4));
  assert.equal(row.structured_only, false);
  assert.equal(payloadRecord(call({ threw: true }), output).text_chars, 0);
  assert.equal(payloadRecord(call(), { isError: true }).ok, false);
}));

test("ledger rotates by UTF-8 bytes and appends to the highest index", () => inTemp(dir => {
  for (let i = 0; i < 12; i++) writePayloadLedger(dir, call(), output);
  const files = readdirSync(dir);
  assert.ok(files.includes("payload-2026-12-01.1.jsonl"));
  assert.equal(files.reduce((n, f) => n + lines(join(dir, f)).length, 0), 12);
  for (const f of files) assert.ok(readFileSync(join(dir, f)).length <= 1000);
  const newest = join(dir, "payload-2026-12-01.99.jsonl");
  writeFileSync(newest, "");
  writePayloadLedger(dir, call(), output);
  assert.equal(lines(newest).length, 1);
}, { NHD_PAYLOAD_LEDGER_MAX_BYTES: "1000" }));

test("retention removes only matching old files", () => inTemp(dir => {
  for (const f of ["payload-2026-10-01.jsonl","payload-2026-10-01.1.jsonl","payload-2026-11-01.jsonl","x-payload-2026-10-01.jsonl","keep-me.txt"]) writeFileSync(join(dir, f), "old");
  writePayloadLedger(dir, call(), output);
  assert.equal(existsSync(join(dir, "payload-2026-10-01.jsonl")), false);
  assert.equal(existsSync(join(dir, "payload-2026-10-01.1.jsonl")), false);
  assert.ok(existsSync(join(dir, "payload-2026-11-01.jsonl")));
  assert.ok(existsSync(join(dir, "x-payload-2026-10-01.jsonl")));
  assert.ok(existsSync(join(dir, "keep-me.txt")));
}));

test("disabled ledger creates no files or directories", () => inTemp(dir => {
  process.env.NHD_PAYLOAD_LEDGER_DIR = join(dir, "missing");
  writePayloadLedger(dir, call(), output);
  assert.equal(existsSync(join(dir, "missing")), false);
}, { NHD_PAYLOAD_LEDGER: '0' }));

test("channel_probe separates channels and logs hashes only even with the ledger disabled", () => inTemp(dir => {
  const probe = makeChannelProbe("example");
  const other = makeChannelProbe();
  const s = probe.structuredContent.structured_code;
  const t = probe.content[0].text.split("text_code=")[1];
  assert.match(s, /^S-[a-f0-9]{32}$/);
  assert.match(t, /^T-[a-f0-9]{32}$/);
  assert.notEqual(s, other.structuredContent.structured_code);
  assert.equal(probe.content.length, 1);
  assert.equal(probe.content[0].text.includes(s), false);
  assert.equal(JSON.stringify(probe.structuredContent).includes(t), false);
  writeChannelProbeLog(dir, call({ tool: "channel_probe" }), probe);
  const row = lines(join(dir, "probe.jsonl"))[0];
  assert.equal(Object.keys(row).length, 8);
  assert.equal(row.s_sha256, createHash("sha256").update(s).digest("hex"));
  assert.equal(row.t_sha256, createHash("sha256").update(t).digest("hex"));
  assert.equal(JSON.stringify(row).includes("example"), false);
}, { NHD_PAYLOAD_LEDGER: '0' }));

function cli(script, args, dir) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: {
    ...process.env, WORKSTATION_MCP_DATA_DIR: dir } });
}

test("payload-report aggregates and counts malformed input before filtering", () => inTemp(dir => {
  writePayloadLedger(dir, call({ ms: 1 }), output);
  writePayloadLedger(dir, call({ ms: 9 }), output);
  writeFileSync(join(dir, "payload-2026-12-01.5.jsonl"), "bad\n{}\n");
  const r = cli("scripts/payload-report.mjs", ["--dir", dir, "--since", "2026-12-01", "--task-run", "sample", "--json"], dir);
  assert.equal(r.status, 0, r.stderr);
  const obj = JSON.parse(r.stdout);
  assert.equal(Object.keys(obj).length, 11);
  assert.equal(obj.lines, 2);
  assert.equal(obj.bad_lines, 2);
  assert.equal(obj.total.p50_ms, 1);
  assert.equal(obj.total.p95_ms, 9);
  assert.equal(obj.by_tool.fs_read.calls, 2);
  assert.equal(obj.by_client.tester.calls, 2);
}));

test("structured-only-clients preserves unrelated fields and byte-exact BOM backup", () => inTemp(dir => {
  const config = join(dir, "config.json");
  const raw = Buffer.from("\uFEFF" + JSON.stringify({ companionSecret: "fake-value-for-test", other: { a: true } }), "utf8");
  writeFileSync(config, raw);
  const run = (...args) => cli("scripts/structured-only-clients.mjs", ["--config", config, ...args], dir);
  assert.equal(run("--list").stdout.trim(), "[]");
  assert.deepEqual(readFileSync(config), raw);
  const add = run("--add", "tester");
  assert.equal(add.status, 0, add.stderr);
  assert.equal(add.stdout.trim(), '["tester"]');
  const backups = readdirSync(dir).filter(x => x.startsWith("config.json.bak-"));
  assert.equal(backups.length, 1);
  assert.deepEqual(readFileSync(join(dir, backups[0])), raw);
  assert.equal(run("--add", "tester").stdout.trim(), '["tester"]');
  assert.equal(readdirSync(dir).filter(x => x.startsWith("config.json.bak-")).length, 1);
  assert.equal(run("--remove", "tester").stdout.trim(), "[]");
  assert.deepEqual(JSON.parse(readFileSync(config, "utf8")).other, { a: true });
  const bad = run("--unexpected");
  assert.notEqual(bad.status, 0);
  assert.equal(bad.stdout.includes("fake-value-for-test") || bad.stderr.includes("fake-value-for-test"), false);
}));
