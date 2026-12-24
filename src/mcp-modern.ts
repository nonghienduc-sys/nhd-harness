// 0.41.1: bản giao thức MCP 2026-07-28, đúng phần Harness cần.
// Ở bản cũ, script chạy quá 50 giây chỉ trả được job_id, rồi AI phải gọi code_job_wait nhiều lượt để hỏi, mỗi lượt đọc lại
// cả cuộc trò chuyện. Bản mới cho trả về một "task": client tự hỏi thăm, không tốn lượt nào của AI, xong thì đưa kết quả.
// https://modelcontextprotocol.io/specification/2026-07-28 và https://modelcontextprotocol.io/extensions/tasks/overview
import type { IncomingHttpHeaders } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { LATEST_PROTOCOL_VERSION, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import type { ClientProfileSettings } from "./client-profile.js";
import { cancelCodeJob, jobTask, type JobTask } from "./code-job.js";
import { VERSION } from "./version.js";

export const MODERN_VERSION = "2026-07-28";
const KEY = "io.modelcontextprotocol/", TASKS = `${KEY}tasks`;
/** Kết quả giữ bảy ngày, bằng thời gian Claude Code còn theo dõi một task. */
export const TASK_KEEP_MS = 7 * 86_400_000;
const POLL_MS = 5_000, CACHE_MS = 5 * 60_000;
const CODE = { invalid: -32602, unknownMethod: -32601, headers: -32020, needsCapability: -32021, version: -32022 } as const;

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);

export type ModernClaim = { version: string; client: { name: string; version: string } | null; tasks: boolean; valid: boolean };
export type ModernReply = { status: number; body?: Row };
type Request = { id?: unknown; method: string; params: Row };

/** Yêu cầu của bản mới tự mang phiên bản, tên và khả năng của client trong _meta, không có bước initialize. */
export function modernClaim(body: unknown, headers: IncomingHttpHeaders = {}): ModernClaim | null {
  const meta = isRow(body) && isRow(body.params) && isRow(body.params._meta) ? body.params._meta : {};
  if (!(`${KEY}protocolVersion` in meta)) return headers["mcp-protocol-version"] === MODERN_VERSION ? { version: MODERN_VERSION, client: null, tasks: false, valid: false } : null;
  const version = meta[`${KEY}protocolVersion`], able = meta[`${KEY}clientCapabilities`], who = meta[`${KEY}clientInfo`];
  return { version: String(version).slice(0, 40), valid: typeof version === "string" && isRow(able),
    client: isRow(who) && typeof who.name === "string" ? { name: who.name.slice(0, 96), version: String(who.version ?? "").slice(0, 40) } : null,
    tasks: isRow(able) && isRow(able.extensions) && TASKS in able.extensions };
}

type Seen = { client: string; protocol: string; method: string; tasks: boolean; served: boolean; count: number; lastAt: string };
const seen = new Map<string, Seen>();

/** Client nào đã nói bản mới với Harness, để biết bật clientProfile.tasks có tác dụng không. Trả true ở lần đầu gặp một kiểu. */
export function noteModern({ client, version, tasks }: ModernClaim, asked: unknown, served: boolean): boolean {
  const method = String(asked).slice(0, 40), name = client ? `${client.name} ${client.version}` : "?";
  const key = [name, version, method, tasks, served].join("|"), known = seen.get(key);
  if (!known && seen.size >= 200) return false;
  seen.set(key, { client: name, protocol: version, method, tasks, served, count: (known?.count ?? 0) + 1, lastAt: new Date().toISOString() });
  return !known;
}
export const modernSeen = () => [...seen.values()];

/**
 * clientProfile.tasks: true là bật. Chưa đặt thì Harness trả lời y như bản 0.41.0: từ chối, và client tự quay về kiểu cũ.
 * false là vừa tắt sau khi đã bật: không nhận thêm ai, nhưng cuộc trò chuyện đang dùng bản mới vẫn gọi được tới lúc xong.
 */
export function servesModern(settings: ClientProfileSettings | undefined, method: unknown): boolean {
  return settings?.tasks === true || (settings?.tasks === false && method !== "server/discover");
}

const METHODS = new Set(["server/discover", "tools/list", "tools/call", "tasks/get", "tasks/cancel", "tasks/update"]);
/** Phần thân mà đầu đề Mcp-Name phải nhắc lại. */
const NAMED_BY: Record<string, string> = { "tools/call": "name", "tasks/get": "taskId", "tasks/cancel": "taskId", "tasks/update": "taskId" };

function decoded(value: string): string {
  const packed = /^=\?base64\?(.*)\?=$/.exec(value.trim());
  return packed ? Buffer.from(packed[1], "base64").toString("utf8") : value.trim();
}

/** Đầu đề nói khác phần thân thì từ chối. Thiếu đầu đề vẫn nhận: nơi chuyển tiếp nằm giữa có thể bỏ đầu đề lạ, còn Harness chỉ dựa vào phần thân. */
function headerMismatch(headers: IncomingHttpHeaders, { method, params }: Request, version: string): string | null {
  for (const [header, value] of [["mcp-protocol-version", version], ["mcp-method", method], ["mcp-name", params[NAMED_BY[method] ?? ""]]] as const) {
    const sent = headers[header];
    if (typeof sent === "string" && typeof value === "string" && decoded(sent) !== value) return `Header mismatch: ${header} header value '${sent}' does not match body value '${value}'`;
  }
  return null;
}

/** Một câu hỏi, một câu trả lời với máy chủ MCP của lượt gọi này. */
function ask(server: McpServer, method: string, params: Row, headers: IncomingHttpHeaders): Promise<{ result: Row } | { error: Row }> {
  return new Promise((resolve, reject) => {
    const transport: Transport = {
      start: async () => {}, close: async () => {},
      send: async message => { if ("result" in message) resolve({ result: message.result as Row }); else if ("error" in message) resolve({ error: message.error as Row }); },
    };
    server.connect(transport).then(() => transport.onmessage!({ jsonrpc: "2.0", id: 1, method, params } as JSONRPCMessage, { requestInfo: { headers } }), reject);
  });
}

/** Khóa _meta của riêng giao thức mới và tham số task của bản 2025 thì bỏ; phần client gửi thêm (mã cuộc trò chuyện) giữ lại. */
function plainParams({ _meta, task: _old, ...params }: Row): Row {
  const kept = Object.entries(isRow(_meta) ? _meta : {}).filter(([key]) => !key.startsWith(KEY));
  return kept.length ? { ...params, _meta: Object.fromEntries(kept) } : params;
}

const taskFrame = (taskId: string) => ({ taskId, ttlMs: TASK_KEEP_MS, pollIntervalMs: POLL_MS });

export type ModernHost = {
  headers: IncomingHttpHeaders;
  dataDir: string;
  /** Mở máy chủ MCP cho lượt gọi này. onTask chỉ có khi client nhận task: script quá giờ báo mã việc nền qua đó. */
  open: (onTask?: (jobId: string) => void) => McpServer;
};

export async function answerModern(body: Row, claim: ModernClaim, host: ModernHost): Promise<ModernReply> {
  // Bản mới không có thông báo nào từ client qua HTTP; nhận rồi bỏ.
  if (body.id === undefined) return { status: 202 };
  const request: Request = { id: body.id, method: String(body.method), params: isRow(body.params) ? body.params : {} };
  const ok = (result: Row): ModernReply => ({ status: 200, body: { jsonrpc: "2.0", id: request.id, result: { resultType: "complete", ...result } } });
  const no = (status: number, code: number, message: string, data?: Row): ModernReply => ({ status, body: { jsonrpc: "2.0", id: request.id, error: { code, message, ...(data ? { data } : {}) } } });

  if (!claim.valid) return no(400, CODE.invalid, `Invalid _meta envelope for protocol revision ${MODERN_VERSION}`);
  const mismatch = headerMismatch(host.headers, request, claim.version);
  if (mismatch) return no(400, CODE.headers, mismatch);
  if (claim.version !== MODERN_VERSION) return no(400, CODE.version, `Unsupported protocol version: ${claim.version}`, { supported: [MODERN_VERSION], requested: claim.version });

  if (!METHODS.has(request.method)) return no(404, CODE.unknownMethod, "Method not found");
  if (request.method.startsWith("tasks/")) {
    if (!claim.tasks) return no(400, CODE.needsCapability, `Client did not declare ${TASKS}`, { requiredCapabilities: { extensions: { [TASKS]: {} } } });
    const taskId = String(request.params.taskId ?? "");
    let task: JobTask;
    try { task = await jobTask(host.dataDir, taskId); } catch { return no(200, CODE.invalid, `Unknown task: ${taskId.slice(0, 80)}`); }
    if (request.method === "tasks/cancel") void cancelCodeJob(host.dataDir, taskId).catch(() => undefined);
    // Harness không hỏi lại client giữa chừng, nên tasks/update chỉ cần nhận.
    return ok(request.method === "tasks/get" ? { ...taskFrame(taskId), ...task, ...(task.status === "completed" ? { result: { resultType: "complete", ...task.result } } : {}) } : {});
  }

  let taskId: string | undefined;
  const server = host.open(claim.tasks ? id => { taskId = id; } : undefined);
  try {
    if (request.method === "server/discover") {
      const hello = await ask(server, "initialize", { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "server/discover", version: VERSION } }, host.headers);
      if ("error" in hello) return no(500, Number(hello.error.code), String(hello.error.message));
      const { serverInfo, instructions } = hello.result;
      return ok({ supportedVersions: [MODERN_VERSION], capabilities: { tools: {}, extensions: { [TASKS]: {} } }, ...(instructions ? { instructions } : {}),
        _meta: { [`${KEY}serverInfo`]: serverInfo }, ttlMs: CACHE_MS, cacheScope: "private" });
    }
    const reply = await ask(server, request.method, plainParams(request.params), host.headers);
    if ("error" in reply) return { status: 200, body: { jsonrpc: "2.0", id: request.id, error: reply.error } };
    if (request.method === "tools/list") return ok({ ...reply.result, tools: (reply.result.tools as Row[]).map(({ execution: _old, ...tool }) => tool), ttlMs: CACHE_MS, cacheScope: "private" });
    if (!taskId) return ok(reply.result);
    const { createdAt, lastUpdatedAt, statusMessage } = await jobTask(host.dataDir, taskId);
    return ok({ resultType: "task", ...taskFrame(taskId), status: "working", createdAt, lastUpdatedAt, ...(statusMessage ? { statusMessage } : {}) });
  } finally { void server.close(); }
}
