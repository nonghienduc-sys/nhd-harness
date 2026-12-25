/**
 * 0.41.0: mỗi nền tảng AI đọc kết quả một kiểu và cắt một lượt gọi ở một mốc khác nhau.
 * Tên client do chính nó khai, nên phần này chỉ để đỡ tốn token, không phải hàng rào an toàn.
 */
export type ClientFamily = "claude" | "openai" | "antigravity" | "ai";

export type ClientProfileSettings = {
  /** auto: AI đã biết tên nhận chữ thuần, riêng ChatGPT và Codex giữ JSON. json: mọi client nhận như bản 0.40. */
  output?: "auto" | "json";
  /** Tên (một phần cũng được) buộc nhận chữ thuần, hoặc buộc giữ JSON. */
  textClients?: string[];
  jsonClients?: string[];
  /** Trả lời một lượt code_run trong bao nhiêu mili giây; quá mốc này thì script chạy tiếp ở nền. */
  answerMs?: Partial<Record<ClientFamily, number>>;
  /** Nhóm nhận câu trả lời qua luồng SSE: phần đầu gửi ngay, có nhịp giữ đường truyền, nên chờ được lâu hơn. */
  stream?: ClientFamily[];
  /** 0.41.1: nói bản giao thức MCP 2026-07-28, nơi client tự nhận kết quả việc dài (xem mcp-modern.ts). Đã bật mà muốn tắt thì đặt false, đừng xóa. */
  tasks?: boolean;
};

const FAMILIES: readonly [ClientFamily, RegExp][] = [
  ["claude", /claude|anthropic/i],
  ["openai", /openai|chatgpt|codex/i],
  ["antigravity", /antigravity|gemini/i],
  ["ai", /cursor|windsurf|copilot|visual studio code|vscode|cline|roo[ -]?code|kilo|\bzed\b|goose|opencode|continue|jetbrains|junie|qwen|kimi|grok|mistral|deepseek|perplexity|librechat|cherry|warp|\btrae\b|manus|hermes|kiro|\bamp\b/i],
];

/** null: script trên máy (nhd-code-mode, node, Python-urllib) hoặc client lạ. Chúng giữ nguyên kiểu trả lời cũ. */
export function clientFamily(name?: string | null): ClientFamily | null {
  const text = name?.trim();
  return text ? FAMILIES.find(([, pattern]) => pattern.test(text))?.[0] ?? null : null;
}

export const DEFAULT_CLIENT_PROFILE: Required<Omit<ClientProfileSettings, "tasks">> = {
  output: "auto", textClients: [], jsonClients: [],
  // ChatGPT và Codex cắt ở 60 giây. Antigravity đi qua cầu stdio trên máy, trần 180 giây. Claude tính 60 giây tới lúc
  // máy chủ bắt đầu trả lời, nên chỉ chờ lâu được khi có luồng SSE.
  answerMs: { claude: 110_000, openai: 50_000, antigravity: 150_000, ai: 50_000 },
  stream: ["claude"],
};

const LIMIT = { min: 5_000, max: 1_800_000 };
/** Không có luồng SSE thì mọi client từ xa đều phải nhận trả lời trước mốc này. */
const PLAIN_MS = 50_000;

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((x): x is string => typeof x === "string" && !!x.trim()).map(x => x.trim().toLowerCase()) : [];

export function resolveClientProfile(input?: ClientProfileSettings): typeof DEFAULT_CLIENT_PROFILE & Pick<ClientProfileSettings, "tasks"> {
  const answerMs: Partial<Record<ClientFamily, number>> = { ...DEFAULT_CLIENT_PROFILE.answerMs };
  for (const [family] of FAMILIES) {
    const ms = Number(input?.answerMs?.[family]);
    if (Number.isFinite(ms) && ms > 0) answerMs[family] = Math.min(LIMIT.max, Math.max(LIMIT.min, Math.floor(ms)));
  }
  const known = new Set<string>(FAMILIES.map(([family]) => family));
  return {
    output: input?.output === "json" ? "json" : "auto", textClients: strings(input?.textClients), jsonClients: strings(input?.jsonClients), answerMs,
    stream: Array.isArray(input?.stream) ? input.stream.filter(f => known.has(f)) : [...DEFAULT_CLIENT_PROFILE.stream],
    ...(typeof input?.tasks === "boolean" ? { tasks: input.tasks } : {}),
  };
}

/**
 * ChatGPT có đợt nhận về {} khi tool chỉ trả chữ, không kèm structuredContent (báo cáo 15/10/2026, OpenAI chưa trả lời):
 * community.openai.com/t/1406893. Muốn thử chữ thuần thì thêm tên vào textClients.
 */
const KEEPS_JSON: ClientFamily = "openai";

export function readsText(settings: ClientProfileSettings | undefined, name?: string | null): boolean {
  const profile = resolveClientProfile(settings), text = name?.trim().toLowerCase() ?? "";
  if (profile.output === "json" || !text || profile.jsonClients.some(x => text.includes(x))) return false;
  if (profile.textClients.some(x => text.includes(x))) return true;
  const family = clientFamily(text);
  return family !== null && family !== KEEPS_JSON;
}

/** Kết quả dài nhất khi AI không xin số khác. Cắt ngắn quá thì AI phải gọi thêm một lượt, đắt hơn phần chữ tiết kiệm được. */
const RESULT_CHARS: Record<ClientFamily, number> = { claude: 16_000, openai: 16_000, antigravity: 9_000, ai: 12_000 };
/** Antigravity đưa kết quả quá 10.000 byte ra tệp rồi AI tốn thêm một lượt mở cả tệp (đo thật: 9.989 byte còn vào thẳng, 12.163 thì không). */
const ANTIGRAVITY_BYTES = 9_400;

export type ReplyLimit = { maxChars: number; maxBytes: number };

export function replyLimit(name: string | null | undefined, asked?: number): ReplyLimit {
  const family = clientFamily(name) ?? "ai";
  return { maxChars: asked ? Math.min(50_000, Math.max(200, asked)) : RESULT_CHARS[family], maxBytes: family === "antigravity" ? ANTIGRAVITY_BYTES : Infinity };
}

/** Giữ lại các khóa hợp lệ của một lần đổi cài đặt; null xóa phần đó về mặc định. */
export function mergeClientProfile(current: ClientProfileSettings | undefined, change: Record<string, unknown>): ClientProfileSettings {
  const next: Record<string, unknown> = { ...(current ?? {}) };
  for (const key of ["output", "textClients", "jsonClients", "answerMs", "stream", "tasks"] as const) {
    if (!(key in change)) continue;
    if (change[key] === null) delete next[key];
    else next[key] = key === "answerMs" ? { ...(current?.answerMs ?? {}), ...(change[key] as object) } : change[key];
  }
  const checked = resolveClientProfile(next as ClientProfileSettings);
  return Object.fromEntries(Object.keys(next).map(key => [key, checked[key as keyof ClientProfileSettings]]));
}

/** Ứng dụng nối qua cầu stdio tự khai nó chịu chờ một lượt gọi bao nhiêu giây (NHD_MCP_TIMEOUT_S). Chừa 30 giây để câu trả lời kịp về. */
export function declaredAnswerMs(seconds: string | null | undefined): number | undefined {
  const ms = Number(seconds) * 1_000;
  return ms > 0 ? Math.min(LIMIT.max, Math.max(LIMIT.min, ms - 30_000)) : undefined;
}

/** Client để hướng dẫn máy chủ ra tệp cho AI tự mở, và không cắt mô tả tool: luật đi thẳng vào mô tả code_run (server-instructions.ts). */
export const rulesInDescription = (name?: string | null): boolean => clientFamily(name) === "antigravity";

/** Client này có nhận câu trả lời của một lượt gọi tool qua luồng SSE không. Cầu stdio đọc được luồng, và nhờ nhịp giữ đường truyền mà nó chờ được quá 5 phút. */
export function streamsAnswer(settings: ClientProfileSettings | undefined, name: string | null | undefined, declaredMs?: number): boolean {
  const family = clientFamily(name);
  return declaredMs !== undefined || (family !== null && resolveClientProfile(settings).stream.includes(family));
}

/** NHD_CODE_RUN_ANSWER_MS thắng tất cả, dùng cho test. */
export function answerMsFor(settings: ClientProfileSettings | undefined, name: string | null | undefined, streaming: boolean, declaredMs?: number): number {
  const forced = Number(process.env.NHD_CODE_RUN_ANSWER_MS) || declaredMs;
  if (forced) return forced;
  const family = clientFamily(name);
  const asked = family ? resolveClientProfile(settings).answerMs[family] ?? PLAIN_MS : PLAIN_MS;
  return streaming || family === "antigravity" ? asked : Math.min(asked, PLAIN_MS);
}
