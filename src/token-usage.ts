import { Worker, workerData, parentPort } from "node:worker_threads";
import { closeSync, openSync, readSync, readdirSync, statSync, lstatSync } from "node:fs";
import { join, basename, win32 } from "node:path";
import { cleanMonitorLabel } from "./code-run-monitor.js";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import * as zlib from "node:zlib";

type Hours = 24 | 168;
type Source = "claude" | "codex";
type Status = "ok" | "missing" | "error";
type Limit = { usedPercent: number; windowMinutes: number; resetsAt: number; recordedAt: number };
type Counts = [number, number, number, number];
type Meta = { group: string; model: string; subagent: boolean; tools: string[] };
type Entry = { time: number; key?: string; counts?: Counts; limit?: Limit; meta?: Meta };
type Title = { custom: boolean; text: string };
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);
function safe(value: unknown) {
  if (typeof value !== "string") return null;
  const text = cleanMonitorLabel(value, 1024);
  if (!text) return null;
  // Detach short labels from potentially large strings held by V8 sliced strings.
  const label = text.replace(/(?:[a-z]:[\\/]|\\\\|(?:[\w.~@-]+)?[\\/])[^\r\n]*/gi, " […]").slice(0, 120).trim();
  return label ? Buffer.from(label).toString() : null;
}
function merge(prior: Entry | undefined, next: Entry) {
  if (!prior) return next;
  const a = prior.meta!, b = next.meta!;
  const owner = next.time < prior.time || (next.time === prior.time && b.group < a.group) ? b : a;
  const tools = [...new Set([...a.tools, ...b.tools])].slice(0, 16);
  return { time: Math.min(prior.time, next.time), key: next.key,
    counts: next.counts![3] > prior.counts![3] ? next.counts : prior.counts,
    meta: { ...owner, tools, subagent: a.group === b.group ? a.subagent || b.subagent : owner.subagent } };
}
type FileState = {
  session?: string;
  turns?: Map<string, { time: number; started: boolean; firstStart?: number }>;
  latest?: Map<string, Entry>;
  responses?: Map<string, Entry>;
  identity: string; offset: number; size: number; modified: number;
  entries: Entry[]; previous?: Counts;
  parent?: string; fallback?: string; titles?: Map<string, Title>;
  folders?: Map<string, string>;
  messages?: Map<string, Entry>;
  hints?: Map<string, number[]>;
};
export type StageRule = { name: string; pattern: string };
type Stage = { name: string; regex: RegExp };
export const unknownStage = "Chưa rõ";
export function stageRules(rules: unknown): Stage[] {
  const result: Stage[] = [];
  for (const rule of Array.isArray(rules) ? rules.slice(0, 20) : []) {
    if (typeof rule?.name !== "string" || !rule.name || typeof rule.pattern !== "string" || !rule.pattern) continue;
    try { result.push({ name: rule.name.slice(0, 60), regex: new RegExp(rule.pattern, "giu") }); } catch { continue; }
  }
  return result;
}
const score = (stages: Stage[], text: string) => stages.map(({ regex }) => text.match(regex)?.length ?? 0);
// The title says more about a session than its opening message, so its matches count three times.
function stageOf(stages: Stage[], title: string | null, folder: string | null, hint?: number[]) {
  const a = score(stages, title ?? ""), b = score(stages, folder ?? "");
  const points = stages.map((_, i) => a[i] * 3 + b[i] + (hint?.[i] ?? 0));
  const best = Math.max(0, ...points);
  return best ? stages[points.indexOf(best)].name : unknownStage;
}
const number = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : 0;
const counters = (u: any): Counts => [number(u.input_tokens), number(u.cached_input_tokens),
  number(u.output_tokens), number(u.total_tokens) || number(u.input_tokens) + number(u.output_tokens)];

const codexMarkers = ["token_count", "session_meta", "token_usage_record", "task_started",
  "task_complete", "turn_aborted"].map(s => Buffer.from(JSON.stringify(s)));
const identifier = (v: unknown) => typeof v === "string" && v ? hash(v) : undefined;
const toolTypes = new Set(["CommandExecution", "FileChange", "ImageView", "Extension"]);
const itemMarker = Buffer.from('"item_completed"');
const toolMarkers = [...toolTypes, "McpToolCall"].map(s => Buffer.from(JSON.stringify(s)));
function codexDetail(file: FileState, time: number, type: string, p: any) {
  if (type === "session_meta") {
    file.session = identifier(p?.id);
    return;
  }
  const group = identifier(p?.thread_id);
  if (type === "token_usage_record" && group) {
    const key = identifier(p.response_id);
    if (!key || !p.usage) return;
    const [input, cached, output] = counters(p.usage);
    const model = typeof p.model === "string" && /^[\w.:-]{1,120}$/.test(p.model) ? safe(p.model) || "—" : "—";
    const entry: Entry = { time, key, counts: [Math.max(0, input - cached), cached, output, 0],
      meta: { group, model, tools: [], subagent: false } };
    (file.latest ??= new Map()).set(group, entry);
    const responses = file.responses ??= new Map();
    if (!responses.has(key)) responses.set(key, entry);
    return;
  }
  if (type !== "event_msg") return;
  if (p?.type === "item_completed" && group) {
    const entry = file.latest?.get(group);
    if (!entry) return;
    const { tools } = entry.meta!;
    if (tools.length >= 16) return;
    const item = p.item;
    const name = item?.type === "McpToolCall" ? item.tool : toolTypes.has(item?.type) ? item.type : null;
    if (typeof name === "string" && /^[\w.-]{1,120}$/.test(name)) {
      tools.push(Buffer.from(name).toString());
      const prior = file.responses!.get(entry.key!)!;
      if (tools.length > prior.meta!.tools.length) file.responses!.set(entry.key!, entry);
    }
    return;
  }
  const id = group ?? file.session;
  if (id && (p?.type === "task_started" || p?.type === "task_complete" || p?.type === "turn_aborted")) {
    const turns = file.turns ??= new Map();
    const prior = turns.get(id);
    const started = p.type === "task_started";
    const firstStart = started ? Math.min(prior?.firstStart ?? time, time) : prior?.firstStart;
    if (!prior || prior.time <= time) turns.set(id, { time, started, firstStart });
    else prior.firstStart = firstStart;
  }
}

const userMarker = Buffer.from('"type":"user"');
// Keeps match counts only, never the text of the message.
function openingHint(row: any, file: FileState, stages: Stage[]) {
  if (row?.type !== "user" || row.isSidechain || typeof row.sessionId !== "string" || !row.sessionId) return;
  const id = hash(row.sessionId), content = row.message?.content;
  if (file.hints?.has(id)) return;
  const text = (typeof content === "string" ? content : Array.isArray(content) ?
    content.map(c => typeof c?.text === "string" ? c.text : "").join(" ") : "").slice(0, 200_000)
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, " ").replace(/<[^>]*>/g, " ").trim().slice(0, 3000);
  if (text) (file.hints ??= new Map()).set(id, score(stages, text));
}

function parseLine(source: Source, line: Buffer, file: FileState, stages: Stage[] = []) {
  if (source === "claude" && stages.length && !file.parent && !file.hints?.size && line.includes(userMarker)) {
    try { openingHint(JSON.parse(line.toString("utf8")), file, stages); } catch { return; }
  }
  if (source === "claude" ? !line.includes('"usage"') && !line.includes('"ai-title"') &&
    !line.includes('"custom-title"') :
    !codexMarkers.some(marker => line.includes(marker)) &&
    !(line.includes(itemMarker) && toolMarkers.some(marker => line.includes(marker)))) return;
  let row;
  try { row = JSON.parse(line.toString("utf8")); } catch { return; }
  if (source === "claude" && (row?.type === "ai-title" || row?.type === "custom-title")) {
    const custom = row.type === "custom-title", text = safe(custom ? row.customTitle : row.aiTitle);
    if (text && typeof row.sessionId === "string" && !file.parent) {
      const id = hash(row.sessionId);
      const titles = file.titles ??= new Map();
      if (custom || !titles.get(id)?.custom) titles.set(id, { custom, text });
    }
    return;
  }
  if (typeof row?.timestamp !== "string") return;
  const time = Date.parse(row.timestamp);
  if (!Number.isFinite(time)) return;
  if (source === "claude") {
    const m = row.message, u = m?.usage;
    if (!u || m.model === "<synthetic>" || typeof m.id !== "string" || !m.id) return;
    if (row.type != null && row.type !== "assistant") return;
    const group = file.parent || (typeof row.sessionId === "string" && row.sessionId ? hash(row.sessionId) : file.fallback!);
    if (!file.parent && !row.isSidechain && typeof row.cwd === "string" && !file.folders?.has(group)) {
      const folder = safe(win32.basename(row.cwd));
      if (folder) (file.folders ??= new Map()).set(group, folder);
    }
    const tools: string[] = [];
    if (Array.isArray(m.content)) for (const block of m.content) {
      if (block?.type !== "tool_use") continue;
      const name = typeof block.name === "string" && /^[\w.-]{1,120}$/.test(block.name) ? safe(block.name) || "tool" : "tool";
      const description = safe(block.input?.description);
      tools.push(description ? name + " · " + description : name);
      if (tools.length === 16) break;
    }
    const model = typeof m.model === "string" && /^[\w.:-]{1,120}$/.test(m.model) ? safe(m.model) || "—" : "—";
    const meta = { group, model, tools, subagent: !!file.parent || row.isSidechain === true };
    // Compact repeated blocks on append, before combining copies across files.
    const messages = file.messages ??= new Map();
    const key = hash(m.id);
    messages.set(key, merge(messages.get(key), { time, key, meta, counts: [
      number(u.input_tokens), number(u.cache_creation_input_tokens), number(u.cache_read_input_tokens), number(u.output_tokens)] }));
    return;
  }
  const p = row.payload;
  if (row.type !== "event_msg" || p?.type !== "token_count") return codexDetail(file, time, row.type, p);
  const entry: Entry = { time };
  const limits = p.rate_limits;
  const w = [limits?.primary, limits?.secondary].filter(x => x && Number.isFinite(x.used_percent)
    && number(x.window_minutes) && number(x.resets_at)).sort((a, b) => b.window_minutes - a.window_minutes)[0];
  if (w) entry.limit = { usedPercent: w.used_percent, windowMinutes: w.window_minutes,
    resetsAt: w.resets_at * 1000, recordedAt: time };
  if (p.info?.total_token_usage) {
    const current = counters(p.info.total_token_usage), prev = file.previous;
    file.previous = current;
    if (!prev || current[3] !== prev[3]) {
      const delta = !prev || current[3] < prev[3] ? counters(p.info.last_token_usage || {})
        : current.map((v, i) => Math.max(0, v - prev[i]));
      // Advance each file's baseline even for history copied into another session.
      entry.key = [time, ...current].join("/");
      entry.counts = [Math.max(0, delta[0] - delta[1]), delta[1], delta[2], 0];
    }
  }
  if (entry.key || entry.limit) file.entries.push(entry);
}

const maxLine = 8 * 1024 * 1024;
const maxCompressed = 32 * 1024 * 1024;
const maxOutputLength = 128 * 1024 * 1024;
type Decode = (input: Buffer, options: { maxOutputLength: number }) => Buffer;

// Archives are immutable snapshots. Bound both allocations, even if the file grows after stat.
function readArchive(path: string, size: number, file: FileState, decode: Decode) {
  const fd = openSync(path, "r");
  try {
    const input = Buffer.allocUnsafe(size);
    for (let pos = 0; pos < size;) {
      const n = readSync(fd, input, pos, size - pos, pos);
      if (!n) throw Error();
      pos += n;
    }
    let data: Buffer;
    try { data = decode(input, { maxOutputLength }); }
    catch { return; } // Cache an empty snapshot for corrupt or oversized frames until they change.
    for (let pos = 0; pos < data.length;) {
      const lf = data.indexOf(10, pos);
      if (lf < 0) break;
      if (lf - pos <= maxLine) parseLine("codex", data.subarray(pos, lf), file);
      pos = lf + 1;
    }
  } finally { closeSync(fd); }
}

// Only offsets at LF boundaries are committed. A partial tail is reread on append.
function readFilePart(path: string, source: Source, file: FileState, size: number, stages: Stage[]) {
  const fd = openSync(path, "r");
  const chunk = Buffer.allocUnsafe(256 * 1024);
  let pos = file.offset, length = 0, parts: Buffer[] = [];
  try {
    while (pos < size) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, size - pos), pos);
      if (!n) throw Error();
      for (let i = 0; i < n;) {
        const lf = chunk.subarray(0, n).indexOf(10, i);
        const piece = chunk.subarray(i, lf < 0 ? n : lf);
        length += piece.length;
        if (length <= maxLine) {
          if (lf < 0) parts.push(Buffer.from(piece));
          else parseLine(source, parts.length ? Buffer.concat([...parts, piece]) : piece, file, stages);
        }
        if (lf < 0) break;
        file.offset = pos + lf + 1;
        length = 0;
        parts = [];
        i = lf + 1;
      }
      pos += n;
    }
  } finally { closeSync(fd); }
}

function empty() {
  return { claude: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, codex: { input: 0, cached: 0, output: 0 } };
}
function frame(hours: Hours, now: number) {
  const count = hours === 24 ? 24 : 7;
  const buckets = Array.from({ length: count }, (_, i) => {
    const date = new Date(now);
    date.setMinutes(0, 0, 0);
    if (hours === 168) {
      date.setHours(0);
      date.setDate(date.getDate() + i - 6);
    } else date.setTime(date.getTime() + (i - 23) * 3600000);
    return { start: date.getTime(), ...empty(), codexPercent: null as number | null };
  });
  return { hours, generatedAt: now, buckets, totals: empty(), codexLimit: null as (Limit & { reset: boolean }) | null,
    sources: { claude: "error", codex: "error" } as Record<Source, Status>,
    stages: null as StageTotals[] | null, top: null as TopSession | null };
}
type StageTotals = { name: string; sessions: number; requests: number; fresh: number; cached: number };
type TopSession = { source: Source; title: string | null; folder: string | null; stage: string; firstAt: number;
  requests: number; fresh: number; cached: number };

type Tokens = ReturnType<typeof empty>["claude"];
type RequestRow = Tokens & { at: number; model: string; subagent: boolean; work: string };
type Group = Tokens & { id: string; title: string | null; folder: string | null; requests: number; firstAt: number; lastAt: number };
type Query = { hours: Hours; group?: string; sort: "time" | "tokens"; offset: number };
const total = (r: Tokens) => r.input + r.cacheWrite + r.cacheRead + r.output;
export function parseClaudeQuery(q: Record<string, unknown>): Query | null {
  const { hours = "24", group, sort = "time", offset = "0" } = q;
  if (Object.keys(q).some(k => !["hours","group","sort","offset"].includes(k)) ||
    (hours !== "24" && hours !== "168") || (sort !== "time" && sort !== "tokens") ||
    (group === undefined ? "sort" in q || "offset" in q : typeof group !== "string" || !/^[a-f0-9]{24}$/.test(group)) ||
    typeof offset !== "string" || !/^(0|[1-9]\d*)$/.test(offset) || !Number.isSafeInteger(Number(offset))) return null;
  return { hours: hours === "24" ? 24 : 168, group: typeof group === "string" ? group : undefined, sort, offset: Number(offset) };
}

type CodexTokens = ReturnType<typeof empty>["codex"];
type CodexGroup = Omit<Group, keyof Tokens | "folder"> & CodexTokens & { running: boolean };
type CodexRow = Pick<RequestRow, "at" | "model" | "work"> & CodexTokens;
const sum = (r: Tokens | CodexTokens) => "cached" in r ? r.input + r.cached + r.output : total(r);

class Details {
  constructor(readonly generatedAt: number) {}
  groups = new Map<string, Group | CodexGroup>();
  rows = new Map<string, (RequestRow | CodexRow)[]>();
  add(at: number, meta: Meta, counts: Counts, title: string | null, folder: string | null) {
    const { group: id, model, subagent, tools } = meta;
    const [input, cacheWrite, cacheRead, output] = counts;
    const g = this.groups.get(id) ?? { id, title, folder, requests: 0, firstAt: at, lastAt: at, ...empty().claude };
    if ("running" in g) return;
    g.requests++;
    g.firstAt = Math.min(at, g.firstAt);
    g.lastAt = Math.max(at, g.lastAt);
    g.input += input; g.cacheWrite += cacheWrite; g.cacheRead += cacheRead; g.output += output;
    this.groups.set(id, g);
    const rows = this.rows.get(id) ?? [];
    rows.push({ at, model, subagent, input, cacheWrite, cacheRead, output,
      work: tools.join(" · ").slice(0, 512) || "Trả lời bằng chữ" });
    this.rows.set(id, rows);
  }
  codex(id: string, at: number, title: string | null, running: boolean, entry?: Entry) {
    const g = this.groups.get(id) ?? { id, title, running, firstAt: at, lastAt: at, requests: 0, ...empty().codex };
    if (!("running" in g)) return;
    g.firstAt = Math.min(g.firstAt, at);
    g.lastAt = Math.max(g.lastAt, at);
    this.groups.set(id, g);
    const rows = this.rows.get(id) ?? [];
    this.rows.set(id, rows);
    if (!entry) return;
    const [input, cached, output] = entry.counts!;
    const { model, tools } = entry.meta!;
    g.requests++;
    g.input += input; g.cached += cached; g.output += output;
    rows.push({ at, input, cached, output, model, work: tools.join(" · ").slice(0, 512) || "Trả lời bằng chữ" });
  }
  page({group, sort, offset}: Query) {
    const generatedAt = this.generatedAt;
    if (!group) return { generatedAt, groups: [...this.groups.values()].sort((a,b) =>
      ("running" in a && "running" in b ? Number(b.running) - Number(a.running) || b.lastAt - a.lastAt :
        sum(b) - sum(a)) || a.id.localeCompare(b.id)) };
    const rows = this.rows.get(group);
    if (!rows) return null;
    const sorted = rows.slice().sort((a,b) => (sort === "tokens" ? sum(b)-sum(a) : 0) || b.at-a.at);
    return { generatedAt, total: rows.length, requests: sorted.slice(offset, offset + 100) };
  }
}

type TaskTitle = { stamp: string; id?: string; title?: string | null };
function taskTitles(root: string, cache: Map<string, TaskTitle>) {
  const titles = new Map<string, string>(), live = new Set<string>();
  try {
    for (const dir of readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const path = join(root, dir.name, "trang_thai.json"), key = hash(path);
      try {
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.size > 1024 * 1024) continue;
        live.add(key);
        const stamp = stat.mtimeMs + "/" + stat.size;
        let task = cache.get(key);
        if (task?.stamp !== stamp) {
          task = { stamp };
          const fd = openSync(path, "r");
          try {
            const buf = Buffer.alloc(stat.size);
            if (readSync(fd, buf, 0, buf.length, 0) !== buf.length) continue;
            const data = JSON.parse(buf.toString("utf8").replace(/^\uFEFF/, ""));
            task.id = identifier(data?.thread_id);
            task.title = safe(data?.tieu_de);
          } catch (err) {
            if (!(err instanceof SyntaxError)) continue;
          } finally { closeSync(fd); }
          cache.set(key, task);
        }
        if (task.id && task.title) titles.set(task.id, task.title);
      } catch { continue; }
    }
  } catch { return titles; }
  for (const key of cache.keys()) if (!live.has(key)) cache.delete(key);
  return titles;
}

export function createScanner(roots: Record<Source, string>, decode: Decode | null = zlib.zstdDecompressSync, rules: StageRule[] = []) {
  const stages = stageRules(rules);
  const cache = new Map<string, FileState>();
  const tasks = new Map<string, TaskTitle>();
  const details = new Map<Hours, Record<Source, Details>>();
  function scan(hours: Hours, now = Date.now()) {
    const result = frame(hours, now);
    const view = new Details(now);
    const runs = new Details(now);
    details.set(hours, { claude: view, codex: runs });
    const responses = new Map<string, Entry>();
    const turns = new Map<string, { time: number; running: boolean }>();
    const starts = new Map<string, number>();
    const titles = new Map<string, Title>();
    const folders = new Map<string, string>();
    const hints = new Map<string, number[]>();
    const start = result.buckets[0].start;
    const live = new Set<string>();
    for (const source of ["claude", "codex"] as const) {
      const unique = new Map<string, Entry>();
      const samples: Limit[] = [];
      function walk(dir: string, parent?: string) {
        for (const item of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, item.name);
          if (item.isDirectory()) {
            walk(path, parent ?? (source === "claude" && item.name === "subagents" ? hash(basename(dir)) : undefined));
            continue;
          }
          const archive = source === "codex" && item.name.endsWith(".jsonl.zst");
          if (!item.isFile() || !(archive || item.name.endsWith(".jsonl"))) continue;
          if (archive && typeof decode !== "function") continue;
          let stat;
          try { stat = statSync(path, { bigint: true }); }
          catch (error) { if (archive) continue; throw error; }
          if (archive && stat.size > maxCompressed) continue;
          const key = createHash("sha256").update(source + path).digest("hex");
          const modified = Number(stat.mtimeMs), size = Number(stat.size);
          if (modified < start) continue;
          live.add(key);
          const identity = [stat.dev, stat.ino, stat.birthtimeNs].join("/") +
            (archive ? "/" + stat.mtimeNs + "/" + size : "");
          let file = cache.get(key);
          if (!file || file.identity !== identity || size < file.size || (size === file.size && modified !== file.modified))
            file = { identity, offset: 0, entries: [], size: -1, modified, parent, fallback: hash(basename(path, ".jsonl")) };
          if (file.size !== size) {
            if (archive) {
              if (!decode) continue;
              try { readArchive(path, size, file, decode); }
              catch { continue; } // Never publish partial counts from a failed archive.
            } else readFilePart(path, source, file, size, stages);
          }
          file.size = size;
          file.modified = modified;
          cache.set(key, file);
          file.responses?.forEach((entry, key) => {
            const prior = responses.get(key);
            if (!prior || prior.meta!.tools.length < entry.meta!.tools.length) responses.set(key, entry);
          });
          file.turns?.forEach(({ time, started, firstStart }, id) => {
            if (time > now || file.session && id !== file.session) return;
            if (firstStart != null && firstStart >= start)
              starts.set(id, Math.min(starts.get(id) ?? firstStart, firstStart));
            const prior = turns.get(id);
            if (!prior || time > prior.time || time === prior.time && !started)
              turns.set(id, { time, running: started && now - modified < 600000 });
          });
          file.hints?.forEach((hint, id) => { if (!hints.has(id)) hints.set(id, hint); });
          file.folders?.forEach((folder, id) => folders.set(id, folder));
          file.titles?.forEach((title, id) => {
            if (title.custom || !titles.get(id)?.custom) titles.set(id, title);
          });
          for (const e of file.messages?.values() ?? file.entries) {
            if (e.limit && e.time <= now) samples.push(e.limit);
            if (!e.key || !e.counts) continue;
            const prior = unique.get(e.key);
            if (source === "claude") unique.set(e.key, merge(prior, e));
            else if (!prior) unique.set(e.key, e);
          }
        }
      }
      try { statSync(roots[source]); }
      catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") result.sources[source] = "missing";
        continue;
      }
      try { walk(roots[source]); } catch { continue; }
      result.sources[source] = "ok";
      const newestFirst = [...result.buckets].reverse();
      const bucket = (time: number) => newestFirst.find(b => b.start <= time);
      for (const { time, counts, meta } of unique.values()) {
        if (time < start || time > now || !counts) continue;
        const [a,b,c,d] = counts;
        if (meta) view.add(time, meta, counts, titles.get(meta.group)?.text ?? null, folders.get(meta.group) ?? null);
        for (const t of [bucket(time)!, result.totals]) {
          if (source === "claude") {
            t.claude.input += a; t.claude.cacheWrite += b; t.claude.cacheRead += c; t.claude.output += d;
          } else {
            t.codex.input += a; t.codex.cached += b; t.codex.output += c;
          }
        }
      }
      for (const limit of samples.sort((a,b) => a.recordedAt - b.recordedAt)) {
        const b = bucket(limit.recordedAt);
        if (b) b.codexPercent = limit.usedPercent;
        result.codexLimit = { ...limit, reset: limit.resetsAt <= now };
      }
    }
    if (result.sources.codex === "ok" && (responses.size || turns.size)) {
      const names = taskTitles(process.env.NHD_CODEX_TASKS_DIR || "D:/NHD Cau Noi ChatGPT/viec", tasks);
      for (const entry of responses.values()) {
        if (entry.time < start || entry.time > now) continue;
        const id = entry.meta!.group;
        runs.codex(id, entry.time, names.get(id) ?? null, !!turns.get(id)?.running, entry);
      }
      for (const [id, turn] of turns) {
        if (turn.time < start || (!turn.running && !runs.groups.has(id))) continue;
        runs.codex(id, turn.time, names.get(id) ?? null, turn.running);
        const group = runs.groups.get(id)!;
        group.firstAt = Math.min(group.firstAt, starts.get(id) ?? group.firstAt);
      }
    }
    for (const key of cache.keys()) if (!live.has(key)) cache.delete(key);
    if (stages.length) {
      const totals = new Map<string, StageTotals>();
      for (const name of [...stages.map(s => s.name), unknownStage])
        totals.set(name, { name, sessions: 0, requests: 0, fresh: 0, cached: 0 });
      for (const [source, groups] of [["claude", view.groups], ["codex", runs.groups]] as const) {
        for (const g of groups.values()) {
          if (!g.requests) continue;
          const codex = "running" in g, folder = codex ? null : g.folder;
          const cached = codex ? g.cached : g.cacheRead;
          const fresh = g.input + g.output + (codex ? 0 : g.cacheWrite);
          const stage = stageOf(stages, g.title, folder, hints.get(g.id));
          const t = totals.get(stage)!;
          t.sessions++; t.requests += g.requests; t.fresh += fresh; t.cached += cached;
          if (!result.top || fresh + cached > result.top.fresh + result.top.cached)
            result.top = { source, title: g.title, folder, stage, firstAt: g.firstAt, requests: g.requests, fresh, cached };
        }
      }
      result.stages = [...totals.values()];
    }
    return result;
  }
  return Object.assign(scan, { page: (q: Query, source: Source = "claude") => details.get(q.hours)?.[source].page(q) ?? null });
}

if (workerData?.kind === "token-usage") {
  const scan = createScanner({ claude: join(homedir(), ".claude", "projects"),
    codex: join(process.env.CODEX_HOME || join(homedir(), ".codex"), "sessions") }, undefined, workerData.stages);
  parentPort!.on("message", (msg: Hours | { id: number; query: Query; source: Source }) =>
    parentPort!.postMessage(typeof msg === "number" ? scan(msg) : { id: msg.id, data: scan.page(msg.query, msg.source) }));
}

type Page = ReturnType<Details["page"]> | { scanning: true };
const pending = new Map<number, (value: Page) => void>();
let sequence = 0;
export function usageHandler(source: Source, lookup = detailUsage): import("express").RequestHandler {
  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    const query = parseClaudeQuery(request.query);
    if (!query) return response.status(400).json({ error: "Tham số không hợp lệ" });
    const data = await lookup(query, source);
    if (!data) return response.status(404).json({ error: "Không còn luồng này" });
    response.json(data);
  };
}
async function detailUsage(query: Query, source: Source): Promise<Page> {
  const snapshot = tokenUsage(query.hours);
  if ("scanning" in snapshot || !worker || pending.size >= 64) return { scanning: true };
  const current = worker;
  return new Promise(resolve => {
    const id = ++sequence;
    pending.set(id, resolve);
    current.postMessage({ id, query, source });
  });
}

type Snapshot = ReturnType<typeof frame>;
const snapshots = new Map<Hours, { at: number; data: Snapshot }>();
let worker: Worker | undefined, busy: Hours | undefined;
function complete(data: Snapshot) {
  snapshots.set(data.hours, { at: Date.now(), data });
  busy = undefined;
}
let rules: StageRule[] = [];
export function tokenUsage(hours: Hours, stages?: StageRule[]) {
  if (stages) rules = stages;
  const cached = snapshots.get(hours);
  if (cached && Date.now() - cached.at < 30000) {
    const limit = cached.data.codexLimit;
    if (limit && limit.resetsAt <= Date.now()) limit.reset = true;
    return cached.data;
  }
  if (!busy) {
    busy = hours;
    try {
      if (!worker) {
        // --input-type applies only to eval/stdin, never to the worker file.
        const current = worker = new Worker(new URL("./token-usage.js", import.meta.url), {
          workerData: { kind: "token-usage", stages: rules }, resourceLimits: { maxOldGenerationSizeMb: 384 },
          execArgv: process.execArgv.filter(arg => !arg.startsWith("--input-type="))
        });
        const failed = () => {
          if (worker !== current) return;
          worker = undefined;
          snapshots.clear();
          for (const resolve of pending.values()) resolve({ scanning: true });
          pending.clear();
          if (busy) complete(frame(busy, Date.now()));
        };
        current.on("message", (msg: Snapshot | { id: number; data: Page }) => {
          if ("id" in msg) {
            pending.get(msg.id)?.(msg.data);
            pending.delete(msg.id);
          } else complete(msg);
        }).on("error", failed).on("exit", failed).unref();
      }
      worker.postMessage(hours);
    } catch {
      worker = undefined;
      complete(frame(hours, Date.now()));
      return snapshots.get(hours)!.data;
    }
  }
  return { hours, scanning: true };
}
