import test from "node:test";
import assert from "node:assert/strict";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { kindOfChassis, machineBrief, machineLead, resolveMachine } from "../dist/machine.js";
import { codeOnlyTools } from "../dist/code-only.js";
import { SERVER_INSTRUCTIONS_FOR } from "../dist/server-instructions.js";
import { registerCodeRunTool } from "../dist/mcp-registries/code-run-tools.js";
import { registerBrainKitTools } from "../dist/mcp-registries/brain-kit-tools.js";
import { resolveLongMemory } from "../dist/long-memory.js";
import { renderValue } from "../dist/code-run-format.js";
import { DuplexPrinter } from "../dist/print-duplex.js";

const NOTE = "Máy in ở PC: dùng connector Harness PC.";
const laptop = { machine: { kind: "laptop", note: NOTE } };
const dir = mkdtempSync(join(tmpdir(), "nhd-may-"));

test("nhận loại máy từ vỏ máy, giá trị lạ thì để trống", () => {
  assert.equal(kindOfChassis([10]), "laptop");
  assert.equal(kindOfChassis([3]), "desktop");
  assert.equal(kindOfChassis([NaN]), "");
  assert.deepEqual(resolveMachine({ kind: "xe máy", note: 5 }), { kind: "", note: "" });
  assert.deepEqual(resolveMachine(undefined), { kind: "", note: "" });
});

test("mô tả code_run nói tên máy và vẫn dưới 2.048 ký tự; chưa khai máy thì y như cũ", () => {
  const scripts = join(dir, "lenh"); mkdirSync(scripts);
  for (let i = 0; i < 30; i++) writeFileSync(join(scripts, `ten_lenh_kha_dai_${i}.js`), "/** Lệnh */ return 1");
  const open = { accessMode: { mode: "open", credentialGuard: true }, codeOnly: { enabled: true }, longMemory: resolveLongMemory({ sources: [join(dir, "*.md")] }), dataDir: dir, codeScriptsDir: scripts, knowledgeLocalDir: join(dir, "tri_thuc") };
  const shown = config => {
    let tool; registerCodeRunTool({ server: { registerTool: (name, d) => { tool = { name, description: d.description }; } }, runtime: { config, store: {} } },
      { clientName: () => "claude-code", onTask: () => {}, listTools: async () => [], innerCall: async () => ({}) });
    return codeOnlyTools([tool], config.codeOnly, machineLead(config))[0].description;
  };
  for (const machine of [laptop.machine, { kind: "", note: "" }, { kind: "desktop", note: "x".repeat(60) }]) {
    const text = shown({ ...open, machine });
    assert.ok(text.length <= 2_048, String(text.length));
    assert.ok(text.startsWith("Only way to the user's ") && text.slice(0, 120).includes(hostname()));
  }
  assert.ok(shown({ ...open, ...laptop }).includes(NOTE));
  assert.match(shown(open), /^The only way to the user's Windows PC:/);
});

test("câu đầu hướng dẫn nêu máy ở cả ba kiểu, luật sau đó giữ nguyên", () => {
  for (const [config, codeOnly] of [[{}, false], [{ accessMode: { mode: "open" } }, false], [{ accessMode: { mode: "open" } }, true]]) {
    const [first, ...rest] = SERVER_INSTRUCTIONS_FOR({ ...config, ...laptop }, codeOnly).split("\n");
    assert.ok(first.includes(`laptop ${hostname()}`) && first.includes(NOTE));
    assert.deepEqual(rest, SERVER_INSTRUCTIONS_FOR(config, codeOnly).split("\n").slice(1));
  }
  const long = SERVER_INSTRUCTIONS_FOR({ accessMode: { mode: "open" }, longMemory: resolveLongMemory({ sources: ["x.md"] }), scratchRoot: "D:\\Mot_Thu_Muc_Kha_Dai_Tren_May\\_tmp\\viec", ...laptop }, true);
  // Tên máy Windows dài tối đa 15 ký tự.
  assert.ok(long.length - hostname().length + 15 <= 4_096, String(long.length));
});

test("brain_start trả tên máy ở dòng đầu", async () => {
  const run = async config => {
    let handler; registerBrainKitTools({ server: { registerTool: (name, _, fn) => { if (name === "brain_start") handler = fn; } }, runtime: { config: { ...config, dataDir: dir, knowledgeLocalDir: join(dir, "tri_thuc") }, files: {} } });
    return (await handler({ yeu_cau: "in giúp tôi" })).structuredContent;
  };
  const told = await run(laptop);
  assert.equal(told.may_nay, machineBrief(laptop));
  const text = renderValue(told).text;
  assert.ok(text.startsWith(`MÁY: Lệnh ở đây chạy trên laptop ${hostname()}`), text.slice(0, 200));
  assert.equal(text.split("Lệnh ở đây chạy trên").length, 2);
  assert.equal((await run({})).may_nay, undefined);
});

test("máy in vắng mặt thì nói vừa hỏi máy nào, lỗi khác giữ nguyên câu cũ", async () => {
  const say = (code, where) => new DuplexPrinter(dir, async () => ({ ok: false, error_code: code }), undefined, where).status().catch(e => e.message);
  assert.match(await say("PRINTER_OFFLINE", () => "laptop ABC"), /Vừa hỏi trên laptop ABC\..*Đừng cài lại driver/);
  assert.doesNotMatch(await say("PRINTER_OFFLINE"), /Vừa hỏi/);
  assert.doesNotMatch(await say("PRINTER_PAUSED", () => "laptop ABC"), /Vừa hỏi/);
});
