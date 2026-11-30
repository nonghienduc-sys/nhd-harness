import { readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { resolve, join } from "node:path";
import { randomBytes } from "node:crypto";

let temp;
try {
  const argv = process.argv.slice(2);
  let action, name, config;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--config") {
      if (config !== undefined || i + 1 >= argv.length || argv[i + 1].startsWith("--")) throw new Error();
      config = argv[++i];
    } else if (["--list", "--add", "--remove"].includes(arg)) {
      if (action) throw new Error();
      action = arg;
      if (arg !== "--list") {
        if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith("--")) throw new Error();
        name = argv[++i];
      }
    } else throw new Error();
  }
  if (!action) throw new Error();
  const file = resolve(config ?? join(process.env.WORKSTATION_MCP_DATA_DIR ?? "C:\\ProgramData\\ChatGPTWorkstationBridge", "config.json"));
  const raw = readFileSync(file);
  const parsed = JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
  const list = parsed.structuredOnlyClients === undefined ? [] : parsed.structuredOnlyClients;
  if (!Array.isArray(list) || list.some(x => typeof x !== "string")) throw new Error();
  let next = list;
  if (action === "--add" && !list.includes(name)) next = [...list, name];
  if (action === "--remove" && list.includes(name)) next = list.filter(x => x !== name);
  if (next !== list) {
    const base = file + ".bak-" + new Date().toISOString().replace(/:/g, "");
    for (let i = 0; ; i++) {
      try { writeFileSync(base + (i ? "-" + i : ""), raw, { flag: "wx" }); break; }
      catch (error) { if (error?.code !== "EEXIST") throw error; }
    }
    temp = file + "." + process.pid + "." + randomBytes(8).toString("hex") + ".tmp";
    const replacement = JSON.stringify({ ...parsed, structuredOnlyClients: next }, null, 2) + "\n";
    writeFileSync(temp, replacement, { encoding: "utf8", flag: "wx" });
    renameSync(temp, file);
    temp = undefined;
  }
  console.log(JSON.stringify(next));
} catch {
  console.error("Invalid command or configuration; no configuration values are disclosed.");
  process.exitCode = 2;
} finally {
  if (temp) { try { unlinkSync(temp); } catch { /* best effort */ } }
}
