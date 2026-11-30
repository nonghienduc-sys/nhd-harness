import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const options = {};
try {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") { options.json = true; continue; }
    if (!["--dir", "--since", "--until", "--task-run"].includes(arg) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
      throw new Error("Invalid argument: expected --dir, --since, --until, --task-run or --json");
    }
    options[arg.slice(2)] = argv[++i];
  }
  for (const key of ["since", "until"]) {
    if (options[key] && !/^\d{4}-\d{2}-\d{2}$/.test(options[key])) throw new Error("Invalid date filter");
  }
  const dir = options.dir ?? process.env.NHD_PAYLOAD_LEDGER_DIR ?? join(
    process.env.WORKSTATION_MCP_DATA_DIR ?? "C:\\ProgramData\\ChatGPTWorkstationBridge", "telemetry", "payload-ledger");
  const files = readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && /^payload-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.jsonl$/.test(e.name));
  let bad_lines = 0;
  const rows = [];
  const fields = ["ms", "text_chars", "structured_chars", "dup_chars", "est_tokens"];
  for (const file of files) {
    for (let line of readFileSync(join(dir, file.name), "utf8").split("\n")) {
      line = line.replace(/\r$/, "");
      if (!line.trim()) continue;
      let item;
      try { item = JSON.parse(line); } catch { bad_lines++; continue; }
      if (item?.v !== 1 || typeof item.ts !== "string" || item.ts.length < 10 ||
        typeof item.tool !== "string" || !fields.every(k => Number.isFinite(item[k]))) { bad_lines++; continue; }
      const day = item.ts.slice(0, 10);
      if ((options.since && day < options.since) || (options.until && day > options.until) ||
        (options["task-run"] !== undefined && item.task_run_id !== options["task-run"])) continue;
      rows.push(item);
    }
  }
  function aggregate(items) {
    const ms = items.map(x => x.ms).sort((a, b) => a - b);
    const percentile = p => ms.length ? ms[Math.ceil(p * ms.length) - 1] : null;
    const sum = key => items.reduce((n, x) => n + x[key], 0);
    return { calls: items.length, text_chars: sum("text_chars"), structured_chars: sum("structured_chars"),
      dup_chars: sum("dup_chars"), est_tokens: sum("est_tokens"), p50_ms: percentile(.5), p95_ms: percentile(.95) };
  }
  function groups(key) {
    const buckets = new Map();
    for (const item of rows) {
      const k = key(item);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(item);
    }
    return Object.fromEntries([...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, aggregate(v)]));
  }
  const groupKey = (x, fallback) => typeof x === "string" && x !== "" ? x : fallback;
  const report = {
    v: 1, dir, files: files.length, lines: rows.length, bad_lines,
    filters: { since: options.since ?? null, until: options.until ?? null, task_run: options["task-run"] ?? null },
    total: aggregate(rows), by_tool: groups(x => x.tool),
    by_task_run: groups(x => groupKey(x.task_run_id, "(none)")),
    by_client: groups(x => groupKey(x.client, "(unknown)")),
    by_day: groups(x => x.ts.slice(0, 10)),
  };
  if (options.json) console.log(JSON.stringify(report));
  else {
    console.log("Payload ledger: " + dir);
    console.log("Files: " + report.files + " | Lines: " + report.lines + " | Bad lines: " + bad_lines);
    console.table({ total: report.total });
    for (const group of ["by_tool", "by_task_run", "by_client", "by_day"]) {
      console.log(group); console.table(report[group]);
    }
  }
} catch {
  console.error("Unable to report payload ledger: invalid arguments or unreadable directory.");
  process.exitCode = 2;
}
