import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { codeOnlyActive, codeOnlyExposed, codeOnlyIndex } from "../dist/code-only.js";
import { Store } from "../dist/db.js";
import { FileService } from "../dist/files.js";
import { SERVER_INSTRUCTIONS_FOR } from "../dist/server-instructions.js";
import { TerminalService } from "../dist/terminal.js";
import { createWorkstationMcp } from "./helpers/mcp-legacy.mjs";

const OPEN = { mode: "open", credentialGuard: true };
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function fixture(codeOnly, clientName = "claude-code", accessMode = OPEN) {
  const dir = mkdtempSync(join(tmpdir(), "code-only-"));
  const backupDir = join(dir, "backups"), root = join(dir, "work");
  mkdirSync(backupDir); mkdirSync(root);
  const config = { instanceId: "test", host: "127.0.0.1", port: 39100, officePort: 39999, screenPort: 39998, roots: [root], intakeRoots: [], dataDir: dir, backupDir, writeEnabled: true, terminalEnabled: true, skillsEnabled: true, screenEnabled: true, emergencyStop: false, pairingCode: "TEST", companionSecret: "TEST", accessMode, codeOnly };
  const store = new Store(join(dir, "test.sqlite"));
  const files = new FileService(config, store);
  const terminal = new TerminalService(config, store, files);
  const dummy = {};
  const server = createWorkstationMcp(config, store, files, terminal, dummy, dummy, dummy, dummy, dummy, dummy, dummy, dummy, dummy, dummy);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: "1.0.0" });
  await server.connect(b); await client.connect(a);
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    return { failed: r.isError === true, text: JSON.stringify(r), raw: r };
  };
  return { config, root, server, client, call, close: async () => { await client.close(); await server.close(); } };
}

test("active only when enabled, in open access, for clients that are not exempt", () => {
  const on = { accessMode: OPEN, codeOnly: { enabled: true } };
  assert.equal(codeOnlyActive(on, "claude-code"), true);
  assert.equal(codeOnlyActive(on, undefined), true);
  assert.equal(codeOnlyActive(on, "NHD-Code-Mode/1.0"), false);
  assert.equal(codeOnlyActive(on, "x nhd-code-mode"), true);
  assert.equal(codeOnlyActive({ ...on, accessMode: undefined }, "claude-code"), false);
  assert.equal(codeOnlyActive({ accessMode: OPEN }, "claude-code"), false);
  assert.equal(codeOnlyActive({ accessMode: OPEN, codeOnly: { enabled: "true" } }, "claude-code"), false);
  assert.equal(codeOnlyActive({ accessMode: OPEN, codeOnly: { enabled: true, exemptClients: ["", 5] } }, "claude-code"), true);
});

test("code_run and tool_describe cannot be configured away", () => {
  const exposed = codeOnlyExposed({ exposedTools: [] });
  assert.deepEqual([...exposed], ["code_run", "tool_describe"]);
});

test("index groups names and stays within its limit", () => {
  assert.equal(codeOnlyIndex(["zeta", "fs_read", "coc_coc_tab", "fs_list"]), "coc_coc_tab; fs_{read,list}; zeta");
  assert.ok(codeOnlyIndex(Array.from({ length: 900 }, (_, i) => `g${i}_tool`), 500).length <= 500);
});

test("client sees only code_run and one-step reads; direct calls are refused, script calls work", async () => {
  const f = await fixture({ enabled: true });
  try {
    const tools = (await f.client.listTools()).tools;
    assert.deepEqual(tools.map(t => t.name).sort(), ["code_run", "runtime_identity", "tool_describe", "workstation_health"]);
    const describe = tools.find(t => t.name === "tool_describe").description;
    assert.match(describe, /fs_\{[^}]*read/);
    assert.ok(tools.every(t => t.description.length <= 2048));

    const path = join(f.root, "a.txt");
    const denied = await f.call("fs_apply_write", { path, content: "x" });
    assert.equal(denied.failed, true);
    assert.match(denied.text, /CODE_ONLY/);
    assert.equal(existsSync(path), false);
    assert.equal((await f.call("terminal_execute", { command: "Write-Output hi", cwd: f.root })).failed, true);

    const ran = await f.call("code_run", { code: `await tools.fs_apply_write({path:${JSON.stringify(path)},content:"xin chào"}); return (await tools.fs_read({path:${JSON.stringify(path)}})).text` });
    assert.equal(ran.failed, false, ran.text);
    assert.match(ran.text, /xin chào/);
    assert.equal(readFileSync(path, "utf8"), "xin chào");

    const schema = await f.call("tool_describe", { names: ["fs_apply_write"] });
    assert.match(schema.text, /fs_apply_write\(path/);
  } finally { await f.close(); }
});

test("payment commands stay blocked outside and inside scripts", async () => {
  const f = await fixture({ enabled: true });
  try {
    const command = "Start-Process https://vnpay.vn";
    const direct = await f.call("terminal_execute", { command, cwd: f.root });
    assert.equal(direct.failed, true);
    const inner = await f.call("code_run", { code: `return await tools.terminal_execute({command:${JSON.stringify(command)},cwd:${JSON.stringify(f.root)}})` });
    assert.equal(inner.failed, true, inner.text);
    for (const r of [direct, inner]) assert.match(r.text, /PAYMENT|thanh toán/i);
  } finally { await f.close(); }
});

test("switch applies without reconnecting; exempt client and guarded mode keep the full list", async () => {
  const f = await fixture({ enabled: false });
  try {
    const full = (await f.client.listTools()).tools.length;
    assert.ok(full > 50);
    f.config.codeOnly = { enabled: true };
    assert.equal((await f.client.listTools()).tools.length, 4);
    f.config.accessMode = undefined;
    assert.equal((await f.client.listTools()).tools.length, full);
  } finally { await f.close(); }
  const script = await fixture({ enabled: true }, "nhd-code-mode");
  try {
    assert.ok((await script.client.listTools()).tools.length > 50);
    assert.equal((await script.call("fs_list", { path: script.root })).failed, false);
  } finally { await script.close(); }
});

test("images from a script are returned only when asked, newest eight kept", async () => {
  const f = await fixture({ enabled: true });
  try {
    f.server.registerTool("fake_shot", { description: "x", inputSchema: {} }, async () => ({ structuredContent: { ok: true }, content: [{ type: "text", text: "{}" }, { type: "image", data: PNG, mimeType: "image/png" }] }));
    const code = "for (let i=0;i<10;i++) await callTool('fake_shot',{}); return 1";
    const without = await f.call("code_run", { code });
    assert.equal(without.failed, false, without.text);
    assert.equal(without.raw.content.filter(b => b.type === "image").length, 0);
    const withImages = await f.call("code_run", { code, images: true });
    assert.equal(withImages.raw.content.filter(b => b.type === "image").length, 8);
    assert.match(withImages.text, /2 earlier images dropped/);
  } finally { await f.close(); }
});

test("instructions put the code-only rules inside the first 2,048 characters", () => {
  const text = SERVER_INSTRUCTIONS_FOR({ accessMode: OPEN }, true), lines = text.split("\n");
  const visible = text.slice(0, 2048);
  for (const prefix of ["CODE ONLY:", "START:", "CODE MODE:", "SAFETY:"])
    assert.ok(visible.includes(lines.find(line => line.startsWith(prefix))), prefix);
  assert.match(text, /tools\.brain_start/);
  assert.doesNotMatch(text, /call the tool directly/);
  assert.doesNotMatch(SERVER_INSTRUCTIONS_FOR({ accessMode: OPEN }), /CODE ONLY:/);
  assert.doesNotMatch(SERVER_INSTRUCTIONS_FOR({}, true), /CODE ONLY:/);
});
