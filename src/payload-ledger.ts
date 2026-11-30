import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";

type ClientInfo = { name?: string; version?: string } | null | undefined;
type CallInfo = { ts: string; tool: string; ms: number; client: ClientInfo; args: unknown; threw?: boolean };
const ledgerName = /^payload-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.jsonl$/;
const cleanedDays = new Map<string, string>();

export function normalizedTaskRunId(args: unknown): string | null {
  if (!args || typeof args !== "object") return null;
  const input = args as Record<string, unknown>;
  const raw = typeof input.task_run_id === "string" && input.task_run_id.trim()
    ? input.task_run_id : typeof input.taskRunId === "string" ? input.taskRunId : "";
  return raw.trim().slice(0, 128) || null;
}

function integerSetting(raw: string | undefined, fallback: number, min: number): number {
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.floor(n)) : fallback;
}

export function payloadRecord(info: CallInfo, output: unknown) {
  const obj = !info.threw && output && typeof output === "object" ? output as any : null;
  const structured = obj?.structuredContent;
  const serialized = structured === undefined ? undefined : JSON.stringify(structured);
  const blocks = Array.isArray(obj?.content) ? obj.content : [];
  const texts: string[] = blocks.filter((b: any) => b?.type === "text" && typeof b.text === "string").map((b: any) => b.text);
  const text_chars = texts.reduce((n, t) => n + t.length, 0);
  const structured_chars = serialized?.length ?? 0;
  const header_chars = blocks[0]?.type === "text" && typeof blocks[0].text === "string" &&
    blocks[0].text.startsWith("NHD context") ? blocks[0].text.length : 0;
  return {
    v: 1,
    ts: info.ts,
    tool: info.tool,
    ok: !info.threw && obj?.isError !== true,
    ms: Math.round(info.ms * 10) / 10,
    client: info.client?.name ?? null,
    client_version: info.client?.version ?? null,
    task_run_id: normalizedTaskRunId(info.args),
    text_chars,
    structured_chars,
    text_blocks: texts.length,
    image_blocks: blocks.filter((b: any) => b?.type === "image").length,
    header_chars,
    dup_chars: texts.reduce((n, t) => n + (t === serialized ? t.length : 0), 0),
    structured_only: (texts.find(t => !t.startsWith("NHD context")) ?? "").startsWith("Tool: " + info.tool + "; ok; keys: "),
    gateway_spilled: structured?._nhdPayloadGateway?.compacted === true,
    est_tokens: Math.ceil((text_chars + structured_chars) / 4),
  };
}

export function writePayloadLedger(dataDir: string, info: CallInfo, output: unknown): void {
  if (process.env.NHD_PAYLOAD_LEDGER === "0") return;
  try {
    const dir = resolve(process.env.NHD_PAYLOAD_LEDGER_DIR || join(dataDir, "telemetry", "payload-ledger"));
    const max = integerSetting(process.env.NHD_PAYLOAD_LEDGER_MAX_BYTES, 20_000_000, 1000);
    const retention = integerSetting(process.env.NHD_PAYLOAD_LEDGER_RETENTION_DAYS, 30, 0);
    const day = info.ts.slice(0, 10);
    mkdirSync(dir, { recursive: true });
    let entries = readdirSync(dir, { withFileTypes: true });
    if (cleanedDays.get(dir) !== day) {
      const cutoff = new Date(Date.parse(day + "T00:00:00Z") - retention * 86_400_000).toISOString().slice(0, 10);
      for (const entry of entries) {
        const m = ledgerName.exec(entry.name);
        if (entry.isFile() && m && m[1] < cutoff) unlinkSync(join(dir, entry.name));
      }
      cleanedDays.set(dir, day);
      entries = readdirSync(dir, { withFileTypes: true });
    }
    const line = JSON.stringify(payloadRecord(info, output)) + "\n";
    const size = Buffer.byteLength(line, "utf8");
    let highest = 0;
    let file = join(dir, "payload-" + day + ".jsonl");
    let found = false;
    for (const entry of entries) {
      const m = ledgerName.exec(entry.name);
      if (!entry.isFile() || !m || m[1] !== day) continue;
      const index = Number(m[2] ?? 0);
      if (!Number.isSafeInteger(index)) continue;
      if (!found || index > highest) { highest = index; file = join(dir, entry.name); found = true; }
    }
    const current = found ? statSync(file).size : 0;
    if (current > 0 && current + size > max) {
      file = join(dir, "payload-" + day + "." + (highest + 1) + ".jsonl");
    }
    appendFileSync(file, line, "utf8");
  } catch { /* Telemetry must never disrupt a call. */ }
}

export function makeChannelProbe(label?: string) {
  const probe_id = "P-" + randomBytes(8).toString("hex");
  const structured_code = "S-" + randomBytes(16).toString("hex");
  const text_code = "T-" + randomBytes(16).toString("hex");
  return {
    structuredContent: { probe: "nhd-channel-probe-v1", probe_id, label: label ?? null, structured_code,
      instruction: "Copy both structured_code and text_code exactly as observed." },
    content: [{ type: "text" as const, text: "NHD channel probe " + probe_id + ": text_code=" + text_code }],
  };
}

export function writeChannelProbeLog(dataDir: string, info: CallInfo, output: ReturnType<typeof makeChannelProbe>): void {
  try {
    const path = resolve(process.env.NHD_CHANNEL_PROBE_LOG || join(dataDir, "telemetry", "channel-probe.jsonl"));
    const hash = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
    const { probe_id, structured_code } = output.structuredContent;
    const text_code = output.content[0].text.split("text_code=")[1];
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, JSON.stringify({
      v: 1, ts: info.ts, probe_id, client: info.client?.name ?? null, client_version: info.client?.version ?? null,
      task_run_id: normalizedTaskRunId(info.args), s_sha256: hash(structured_code), t_sha256: hash(text_code),
    }) + "\n", "utf8");
  } catch { /* A diagnostic log failure must not stop a probe. */ }
}
