import { createHash, randomUUID } from "node:crypto";
import { redact, REDACTION_MARKER } from "./security.js";
import { redactSecrets } from "./sbce-core.js";
import type { CodeRunEvent } from "./code-run.js";

const sensitive = /password|passwd|pass(?:phrase)?|mat[_ -]?khau|mật khẩu|otp|token|secret|api[_ -]?key|authorization|cookie|credential|private[_ -]?key/i;
const assignment = new RegExp(
  String.raw`((?:\b[\w-]{0,64})(?:${sensitive.source})[\w-]*["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|\x60[^\x60]*(?:\x60|$)|[^\r\n,;}]+)`, "gi");

function clean(text: string, limit: number) {
  if (text.length > 100_000) return "…";
  return redact(redactSecrets(text).replace(assignment, (_, prefix) => prefix + REDACTION_MARKER)).slice(0, limit);
}

// Chỉ duyệt một phần JSON, tránh getter, toJSON và việc sao chép toàn bộ cây.
function preview(value: unknown, limit: number) {
  let nodes = 160, remaining = 100_000;
  const seen = new WeakSet<object>();
  function visit(v: unknown, depth: number): unknown {
    if (--nodes < 0 || depth > 10) return "…";
    if (typeof v === "string") {
      remaining -= v.length;
      return remaining < 0 ? "…" : clean(v, limit);
    }
    if (v == null || typeof v === "number" || typeof v === "boolean") return v;
    if (typeof v !== "object" || seen.has(v)) return "…";
    seen.add(v);
    if (Array.isArray(v)) {
      const items = [];
      for (let i = 0; i < v.length && nodes > 0; i++)
        items.push(visit(Object.getOwnPropertyDescriptor(v, i)?.value, depth + 1));
      return items;
    }
    const out = Object.create(null);
    for (const key in v) {
      if (--nodes < 0 || key.length > 1024 || (remaining -= key.length) < 0) break;
      if (!Object.hasOwn(v, key)) continue;
      out[clean(key, limit)] = sensitive.test(key) ? REDACTION_MARKER
        : visit(Object.getOwnPropertyDescriptor(v, key)?.value, depth + 1);
    }
    return out;
  }
  try {
    const safe = visit(value, 0);
    return typeof safe === "string" ? safe : (JSON.stringify(safe) ?? "").slice(0, limit);
  } catch { return "…"; }
}

// Never use the MCP identity cache key here: it can be shared by a bearer.
export function codeRunSession(meta?: Record<string, unknown>, headers?: Record<string, unknown>) {
  const authorization = headers?.authorization;
  const bearer = typeof authorization === "string" ? /^Bearer\s+(\S+)$/i.exec(authorization.trim())?.[1] : null;
  for (const raw of [meta?.["openai/session"], meta?.["claudecode/sessionId"],
    meta?.["anthropic/claudeCodeSessionId"], meta?.threadId, meta?.sessionId,
    headers?.["mcp-session-id"], headers?.["x-nhd-connection-id"]]) {
    if (typeof raw !== "string") continue;
    const id = raw.trim();
    if (id && id !== bearer && id.length <= 2048 && !/^bearer\b/i.test(id))
      return createHash("sha256").update(id).digest("hex").slice(0, 6);
  }
  return null;
}

type Attribution = {
  task?: string; objective?: string; client?: string; session?: string | null;
};
export { label as cleanMonitorLabel };
function label(value: string | undefined, limit: number) {
  return value?.trim() ? clean(value.trim(), limit).replace(/[\r\n\t]+/g, " ").trim() || null : null;
}

// Inspect only bounded data properties. Never use a text prompt or a query as a label.
function firstTarget(args: unknown) {
  let budget = 80;
  function visit(obj: unknown, depth: number, field = ""): string | null {
    if (depth > 6 || --budget < 0) return null;
    if (typeof obj === "string" && obj.length <= 8192) {
      const value = obj.trim().split(/[?#]/, 1)[0];
      if (/^https?:\/\//i.test(value)) {
        try { return label(new URL(value).hostname, 80); } catch { return null; }
      }
      if (/^(?:(?:source|target|input|output|dest|destination|local|file)[_-]?)?(?:paths?|files?|filename|file_name)$/i.test(field)) {
        const leaf = value.split(/[\\/]/).pop();
        if (leaf && !/^\.{1,2}$/.test(leaf)) return label(leaf, 80);
      }
    }
    if (obj && typeof obj === "object") {
      for (const key in obj) {
        if (--budget < 0) break;
        if (!Object.hasOwn(obj, key) || sensitive.test(key)) continue;
        const found = visit(Object.getOwnPropertyDescriptor(obj, key)?.value, depth + 1, Array.isArray(obj) ? field : key);
        if (found) return found;
      }
    }
    return null;
  }
  return visit(args, 0);
}

type Call = {
  index: number; order: number; name: string; argsPreview: string; ms: number | null;
  status: "queued" | "running" | "ok" | "err" | "unfinished" | "not_started";
  startedAt: number | null; error: string | null;
};
type Run = {
  restored?: true; callCount?: number;
  task: string | null; taskSource: "param" | "task_run" | "comment" | null;
  client: string | null; session: string | null; hint: string | null;
  innerChars: number; returnedChars: number | null;
  id: string; codeSha256: string; code: string; taskRunId: string | null;
  startedAt: number; endedAt: number | null; elapsedMs: number;
  status: "running" | "ok" | "error" | "timeout";
  calls: Call[]; logs: { at: number; order: number; text: string }[];
  resultPreview: string | null; error: string | null; truncated: boolean;
};
function attribution(run: Run) {
  const { task, taskSource, client, session, hint, innerChars, returnedChars } = run;
  return { task, taskSource, client, session, hint, innerChars, returnedChars };
}
function summary(run: Run) {
  const { id, startedAt, endedAt, status, codeSha256, taskRunId } = run;
  return { id, startedAt, endedAt, status, codeSha256, taskRunId, callCount: run.callCount ?? run.calls.length,
    ...attribution(run), ...(run.restored ? { restored: true } : {}),
    elapsedMs: endedAt === null ? Date.now() - startedAt : run.elapsedMs };
}
type Listener = (run: ReturnType<typeof summary>) => void;

function taskComment(code: string) {
  return label(/^\s*\/\/[ \t]*(?:Task|Việc)[ \t]*:[ \t]*([^\r\n]*)/iu.exec(code)?.[1], 120);
}
function finalStatus(ok: boolean, error?: string, timeout = false) {
  return ok ? "ok" : timeout || /Script execution timed out|^Quá thời gian \d+ ms, đã dừng tiến trình mã\./.test(error ?? "") ? "timeout" : "error";
}
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const storedLabel = (v: unknown, limit: number) => typeof v === "string" ? label(v, limit) : null;
function fromAudit({ id, at, status, detail }: Record<string, unknown>): Run | undefined {
  if (!count(id) || typeof at !== "string" || typeof detail !== "string" ||
      (status !== "ok" && status !== "error")) return;
  const endedAt = Date.parse(at);
  if (!Number.isFinite(endedAt)) return;
  const data = JSON.parse(detail);
  if (!data || typeof data.code !== "string" || !count(data.elapsedMs) ||
      !Array.isArray(data.calls) || data.calls.length > 200 || !count(data.callCount) ||
      data.callCount < data.calls.length || (data.ok != null && data.ok !== (status === "ok"))) return;
  const startedAt = endedAt - data.elapsedMs;
  if (!Number.isSafeInteger(startedAt) || startedAt < 0) return;
  const calls: Call[] = [];
  for (const raw of data.calls) {
    const match = typeof raw === "string" && /^([\w.-]{1,256}):(ok|err|unfinished|not_started)$/.exec(raw);
    if (!match) return;
    const index = calls.length;
    calls.push({ index, order: index, name: clean(match[1], 256), status: match[2] as Call["status"],
      argsPreview: "", ms: null, startedAt: null, error: null });
  }
  const task = storedLabel(data.task, 120);
  const comment = task ? null : taskComment(data.code);
  const source = data.taskSource;
  const error = typeof data.error === "string" ? clean(data.error, 500) : null;
  return {
    id: "audit-" + id, restored: true, startedAt, endedAt, elapsedMs: data.elapsedMs,
    status: finalStatus(status === "ok", error ?? undefined), error,
    code: clean(data.code, 4000), codeSha256: typeof data.codeSha256 === "string" && /^[a-f0-9]{64}$/.test(data.codeSha256) ? data.codeSha256 : "",
    taskRunId: null, task: task ?? comment,
    taskSource: comment ? "comment" : task && (source === "param" || source === "task_run" || source === "comment") ? source : null,
    client: storedLabel(data.client, 64), hint: storedLabel(data.hint, 220),
    session: typeof data.session === "string" && /^[a-f0-9]{6}$/.test(data.session) ? data.session : null,
    innerChars: count(data.innerChars) ? data.innerChars : 0,
    returnedChars: count(data.returnedChars) ? data.returnedChars : null,
    calls, callCount: data.callCount, logs: [], resultPreview: null, truncated: false,
  };
}

export class CodeRunMonitor {
  private runs = new Map<string, Run>();
  private listeners = new Set<Listener>();

  restore(rows: Iterable<Record<string, unknown>>) {
    // Live entries always have priority, even when old timestamps are skewed.
    const live = [...this.runs.values()].filter(run => !run.restored);
    if (live.length >= 30) return;
    const history = new Map<string, Run>();
    try {
      for (const row of rows) {
        try {
          const run = fromAudit(row);
          if (run) history.set(run.id, run);
        } catch { continue; }
        if (history.size + live.length >= 30) break;
      }
    } catch { return; }
    const oldestFirst = [...history.values()].reverse().sort((a,b) => a.startedAt - b.startedAt);
    this.runs = new Map([...oldestFirst, ...live].map(run => [run.id, run]));
  }

  list() { return Array.from(this.runs.values(), summary).reverse(); }
  get(id: string) {
    const run = this.runs.get(id);
    if (run) return { ...run, ...summary(run) };
  }
  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  begin(taskRunId?: string, context: Attribution = {}) {
    let run: Run | undefined;
    const counts = new Map<string, number>();
    let target: string | null = null;
    let order = 0;
    const tell = (item: Run) => {
      for (const fn of this.listeners) {
        try { void Promise.resolve(fn(summary(item))).catch(() => {}); } catch { /* độc lập */ }
      }
    };
    const feed = (event: CodeRunEvent) => {
      if (event.type === "start") {
        if (run) return;
        const param = label(context.task, 120);
        const objective = label(context.objective, 120);
        const comment = taskComment(event.code);
        run = {
          task: param ?? objective ?? comment,
          taskSource: param ? "param" : objective ? "task_run" : comment ? "comment" : null,
          client: label(context.client, 64), session: context.session && /^[a-f0-9]{6}$/.test(context.session) ? context.session : null,
          hint: null,
          id: randomUUID(), codeSha256: event.codeSha256, code: clean(event.code, 20_000),
          taskRunId: taskRunId ? clean(taskRunId, 256) : null, startedAt: event.startedAt,
          endedAt: null, elapsedMs: 0, status: "running", calls: [], logs: [],
          innerChars: 0, returnedChars: null,
          resultPreview: null, error: null, truncated: false,
        };
        this.runs.set(run.id, run);
      }
      if (!run || run.status !== "running") return;
      const now = Date.now();
      switch (event.type) {
        case "log":
          run.logs.push({ at: now, order: order++, text: clean(event.text, 500) });
          break;
        case "call":
          run.calls.push({ index: event.index, order: order++, name: clean(event.name, 256),
            argsPreview: preview(event.args, 600), ms: 0, status: "queued", startedAt: null, error: null });
          if (!run.task) {
            const name = /^[\w.-]+$/.test(event.name) ? clean(event.name, 36) : "tool";
            counts.set(name, (counts.get(name) ?? 0) + 1);
            target ??= firstTarget(event.args);
            const main = [...counts].sort((a,b) => b[1] - a[1]).slice(0, 3).map(([tool,n]) => tool + " ×" + n);
            run.hint = clean([...main, ...(target ? [target] : [])].join(" · "), 220);
          }
          break;
        case "call_start":
          Object.assign(run.calls[event.index], { status: "running", startedAt: now });
          break;
        case "call_end":
          run.innerChars += event.resultChars ?? 0;
          Object.assign(run.calls[event.index], { status: event.ok ? "ok" : "err", ms: event.ms,
            error: event.error ? clean(event.error, 1000) : null });
          break;
        case "finish":
          run.returnedChars = event.returnedChars ?? null;
          run.endedAt = now;
          run.elapsedMs = event.elapsedMs;
          run.status = finalStatus(event.ok, event.error, event.timeout);
          run.error = event.error ? clean(event.error, 4000) : null;
          run.truncated = !!event.truncated;
          if (event.ok) run.resultPreview = preview(event.value, 4000);
          for (const call of run.calls) {
            if (call.status === "queued") call.status = "not_started";
            if (call.status === "running") {
              call.status = "unfinished";
              call.ms = now - (call.startedAt ?? now);
            }
          }
          break;
      }
      if (this.runs.size > 30) {
        for (const [id, item] of this.runs) {
          if (item.status !== "running") this.runs.delete(id);
          if (this.runs.size <= 30) break;
        }
      }
      tell(run);
    };
    return Object.assign(feed, {
      /** 0.41.3: số chữ AI thật sự nhận. Sự kiện finish chỉ biết cỡ JSON, mà câu trả lời chữ thuần ngắn hơn khoảng một phần ba. */
      sent: (chars: number) => { if (run) { run.returnedChars = chars; tell(run); } },
      auditFields: () => run && { ...attribution(run), code: run.code.slice(0, 4000), error: run.error?.slice(0, 500) },
    });
  }
}

export const codeRunMonitor = new CodeRunMonitor();
