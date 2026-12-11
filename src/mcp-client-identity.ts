import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

type ClientRecord = { name: string; version: string; at: number };
const clients = new Map<string, ClientRecord>();
const LIMIT = 500;
const IDLE_MS = 2 * 60 * 60 * 1000;
/**
 * v0.24.78: a stateless request stream only declares its client on `initialize`. A chat that ran longer than
 * two hours, or continued after a backend restart, used to lose its identity and with it the per-client
 * output shaping (structured-only text, lightweight tool catalogue). Identity is now refreshed on use and
 * kept for a week; the 2-hour window still bounds what `observedMcpClients` reports as recently active.
 */
const IDENTITY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PERSIST_MIN_INTERVAL_MS = 5 * 60 * 1000;
const PERSISTED_KEY = /^(?:session|bearer):[0-9a-f]{16}$/;
let storePath: string | null = null;
let lastPersistAt = 0;

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/** The request may be stateless. Resolve a stable key without retaining bearer values or IP. */
export function resolveMcpClientIdentityKey(input: {
  sessionId?: string | null;
  authorization?: string | null;
  authenticatedBearer?: boolean;
  connectionKey?: string | null;
}): string | null {
  const session = input.sessionId?.trim();
  if (session) return "session:" + shortHash(session);
  const bearer = input.authenticatedBearer === true
    ? /^Bearer\s+([^\s]+)\s*$/i.exec(input.authorization ?? "")?.[1]
    : null;
  if (bearer) return "bearer:" + shortHash(bearer);
  return input.connectionKey?.trim() || null;
}

function persist(force = false): void {
  if (!storePath) return;
  const now = Date.now();
  if (!force && now - lastPersistAt < PERSIST_MIN_INTERVAL_MS) return;
  lastPersistAt = now;
  try {
    // Only hashed session/bearer keys are written; raw connection keys carry header text and stay in memory.
    const entries = [...clients.entries()]
      .filter(([key, value]) => PERSISTED_KEY.test(key) && now - value.at <= IDENTITY_TTL_MS)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, LIMIT)
      .map(([key, value]) => ({ key, name: value.name, version: value.version, at: value.at }));
    mkdirSync(dirname(storePath), { recursive: true });
    const temp = storePath + "." + process.pid + ".tmp";
    writeFileSync(temp, JSON.stringify({ v: 1, entries }), { encoding: "utf8", mode: 0o600 });
    renameSync(temp, storePath);
  } catch { /* Identity persistence is best-effort and never breaks a request. */ }
}

/**
 * Enable disk persistence of the hashed-key to client-name map. Disabled with NHD_MCP_CLIENT_IDENTITY_PERSIST=0.
 * Returns the number of identities restored.
 */
export function configureMcpClientIdentityStore(path: string | null): number {
  storePath = null;
  if (!path || process.env.NHD_MCP_CLIENT_IDENTITY_PERSIST === "0") return 0;
  storePath = path;
  let restored = 0;
  try {
    if (!existsSync(path)) return 0;
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { entries?: unknown };
    const now = Date.now();
    for (const raw of Array.isArray(parsed?.entries) ? parsed.entries : []) {
      const item = raw as Record<string, unknown>;
      if (typeof item?.key !== "string" || !PERSISTED_KEY.test(item.key)) continue;
      if (typeof item.name !== "string" || typeof item.version !== "string") continue;
      const at = Number(item.at);
      if (!Number.isFinite(at) || at > now || now - at > IDENTITY_TTL_MS) continue;
      if (clients.has(item.key) || clients.size >= LIMIT) continue;
      clients.set(item.key, { name: item.name.slice(0, 96), version: item.version.slice(0, 40), at });
      restored += 1;
    }
  } catch { /* A damaged identity file only means clients are re-learned on their next initialize. */ }
  return restored;
}

export function rememberMcpClient(connectionKey: string, clientInfo: unknown): void {
  if (!connectionKey || !clientInfo || typeof clientInfo !== "object") return;
  const info = clientInfo as Record<string, unknown>;
  if (typeof info.name !== "string" || typeof info.version !== "string") return;
  const previous = clients.get(connectionKey);
  clients.set(connectionKey, { name: info.name.slice(0, 96), version: info.version.slice(0, 40), at: Date.now() });
  if (clients.size > LIMIT) {
    const expired = Date.now() - IDLE_MS;
    for (const [key, value] of clients) if (value.at < expired || clients.size > LIMIT) clients.delete(key);
  }
  persist(!previous || previous.name !== info.name || previous.version !== info.version);
}

export function getMcpClient(connectionKey?: string | null): { name: string; version: string } | null {
  const value = connectionKey ? clients.get(connectionKey) : undefined;
  if (!value || Date.now() - value.at > IDENTITY_TTL_MS) return null;
  value.at = Date.now();
  persist();
  return { name: value.name, version: value.version };
}

/** Read-only, intentionally returns only the declared name/version, not keys or addresses. */
export function observedMcpClients(): Array<{ name: string; version: string }> {
  const entries = [...clients.values()].filter(item => Date.now() - item.at <= IDLE_MS)
    .sort((a, b) => b.at - a.at);
  const result: Array<{ name: string; version: string }> = [];
  const unique = new Set<string>();
  let remainingChars = 850;
  for (const item of entries) {
    const key = item.name + "\0" + item.version;
    if (unique.has(key)) continue;
    unique.add(key);
    const entry = { name: item.name, version: item.version };
    const size = JSON.stringify(entry).length + 1;
    if (size > remainingChars) continue;
    result.push(entry);
    remainingChars -= size;
    if (result.length >= 20) break;
  }
  return result;
}
