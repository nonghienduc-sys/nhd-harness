import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

const harnessId = String(process.env.NHD_MCP_HARNESS_ID || "local-stdio").trim().slice(0, 120) || "local-stdio";
const connectionId = String(process.env.NHD_MCP_CONNECTION_ID || `stdio-${process.pid}-${randomUUID()}`).trim().slice(0, 160);
const localPort = Number(process.env.WORKSTATION_MCP_LOCAL_PORT || process.env.NHD_MCP_LOCAL_PORT || 39104);
/** How long the app waits for one call. Set it next to the app's own timeout so the two cannot drift apart; without it the harness answers within the safe default. */
const timeoutSeconds = Number(process.env.NHD_MCP_TIMEOUT_S) || 0;
const target = String(process.env.NHD_MCP_LOCAL_URL || `http://127.0.0.1:${localPort}/mcp`).trim();

function emit(value: unknown) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function rpcError(id: unknown, message: string) {
  if (id === undefined) return;
  emit({ jsonrpc: "2.0", id: id ?? null, error: { code: -32000, message } });
}

/** 413, or an SDK/parser message about size, means the request never ran. */
function httpFailure(status: number, body: string): string {
  const detail = body.trim().slice(0, 500);
  const code = status === 413 || /too large|payload.{0,20}large/i.test(detail) ? "BRIDGE_PAYLOAD_TOO_LARGE"
    : status >= 502 && status <= 504 ? "SERVER_DOWN"
    : /encoding|charset|parse error|unexpected token|invalid json/i.test(detail) ? "BRIDGE_ENCODING" : "BRIDGE_HTTP_ERROR";
  return `${code}: NHD local MCP returned HTTP ${status}${detail ? `: ${detail}` : ""}`;
}

function parseSse(text: string): unknown[] {
  const result: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    try { result.push(JSON.parse(raw)); } catch {}
  }
  return result;
}

async function forward(rawLine: string) {
  const line = rawLine.trim();
  if (!line) return;
  let message: any;
  try { message = JSON.parse(line); }
  catch (error) { process.stderr.write(`[nhd-stdio] invalid JSON input: ${error instanceof Error ? error.message : String(error)}\n`); return; }
  try {
    const response = await fetch(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept": "application/json, text/event-stream",
        "x-nhd-harness-id": harnessId,
        "x-nhd-connection-id": connectionId,
        "x-nhd-transport": "stdio-proxy",
        ...(timeoutSeconds > 0 ? { "x-nhd-timeout-s": String(timeoutSeconds) } : {}),
        "user-agent": `nhd-mcp-stdio/${process.version}`,
      },
      body: line,
    });
    const body = await response.text();
    if (!response.ok) {
      rpcError(message?.id, httpFailure(response.status, body));
      return;
    }
    if (!body.trim()) return;
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("text/event-stream")) {
      for (const item of parseSse(body)) emit(item);
      return;
    }
    try { emit(JSON.parse(body)); }
    catch { rpcError(message?.id, "BRIDGE_ENCODING: NHD local MCP returned a non-JSON response."); }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[nhd-stdio] local MCP unavailable at ${target}: ${detail}\n`);
    rpcError(message?.id, `SERVER_DOWN: NHD local MCP unavailable: ${detail}. Open the Harness NHD app again; check calls before repeating a write.`);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
rl.on("line", (line) => { void forward(line); });
rl.on("close", () => { process.exitCode = 0; });
process.on("SIGINT", () => rl.close());
process.on("SIGTERM", () => rl.close());
