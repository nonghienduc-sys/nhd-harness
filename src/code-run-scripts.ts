// Kho script gọi theo tên trong code_run: `await scripts.ten({…})`.
// Script chạy trong cùng hộp cát với mã của lượt gọi nên không có thêm quyền nào.
import { readdirSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertNoIntroducedRedaction, redact } from "./security.js";

export const SCRIPT_NAME = /^_?[a-z0-9][a-z0-9_]{1,39}$/;
export const MAX_SCRIPT_CHARS = 60_000;
const MAX_LISTED = 50;

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

/** Leading // lines are the documentation an AI sees: purpose, arguments, result. */
export function scriptNotes(source: string): string {
  const out: string[] = [];
  for (const line of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^\/\/ ?(.*)$/.exec(line);
    if (!m) break;
    out.push(m[1].trim());
  }
  return out.join(" ").slice(0, 700);
}

/** Names starting with _ are shared parts: callable, not listed. */
const listed = (names: string[]) => names.filter(n => n.endsWith(".js")).map(n => n.slice(0, -3))
  .filter(n => SCRIPT_NAME.test(n) && !n.startsWith("_")).sort();

export function savedScriptNames(dir: string): string[] {
  try { return listed(readdirSync(dir)); } catch { return []; }
}

export async function listSavedScripts(dir: string, query = ""): Promise<Array<{ name: string; notes: string }>> {
  const words = fold(query).split(/[^a-z0-9]+/).filter(Boolean);
  const names = listed(await readdir(dir).catch(() => [] as string[]));
  const all = await Promise.all(names.map(async name => ({ name, notes: scriptNotes(await readFile(join(dir, `${name}.js`), "utf8").catch(() => "")) })));
  const hits = all.filter(s => words.every(w => fold(`${s.name} ${s.notes}`).includes(w)));
  // Không khớp thì trả cả kho, để AI khỏi tưởng kho trống.
  return (hits.length ? hits : all).slice(0, MAX_LISTED);
}

export async function readSavedScript(dir: string, name: string): Promise<string> {
  const missing = () => new Error(`Không có script "${name}". Đang có: ${savedScriptNames(dir).join(", ") || "(kho trống)"}`);
  if (!SCRIPT_NAME.test(name)) throw missing();
  const file = join(dir, `${name}.js`);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw missing();
  const source = (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
  if (source.length > MAX_SCRIPT_CHARS) throw new Error(`Script ${name} dài quá ${MAX_SCRIPT_CHARS} ký tự.`);
  return source;
}

const TRIAL = /^\/\/ ?Chạy thử đạt \d\d:\d\d/;

function trialText(evidence: unknown): string {
  const trial = evidence && typeof evidence === "object" && !Array.isArray(evidence) ? (evidence as Record<string, unknown>).thu_dat : undefined;
  const refuse = (why: string) => new Error(`Chưa lưu: ${why}. Chạy thử script trước rồi gọi scripts.save(ten, ma, {thu_dat: ketQuaChayThu}).`);
  if (trial === undefined || trial === null || trial === true || trial === "") throw refuse("thiếu kết quả chạy thử");
  if (typeof trial !== "object" && typeof trial !== "string") throw refuse("thu_dat phải là kết quả script trả về");
  if (typeof trial === "object") {
    const t = trial as Record<string, unknown>;
    if (!Object.keys(t).length) throw refuse("kết quả chạy thử rỗng");
    if (t.ok === false || t.dat === false || t.error) throw refuse("lần chạy thử không đạt");
  }
  return redact(typeof trial === "string" ? trial : JSON.stringify(trial)).replace(/\s+/g, " ").slice(0, 200);
}

/** Keeps the previous version in _archive and stamps the trial run into the leading notes. */
export async function saveScript(dir: string, name: string, source: string, evidence: unknown, now = new Date()) {
  if (!SCRIPT_NAME.test(name) || ["list", "save", "then"].includes(name)) throw new Error("Tên script chỉ gồm chữ thường không dấu, số và dấu _, 2 đến 41 ký tự.");
  const trial = trialText(evidence);
  const lines = source.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const end = lines.findIndex(line => !line.startsWith("//"));
  const notes = lines.slice(0, end < 0 ? lines.length : end).filter(line => !TRIAL.test(line));
  if (!notes.length || end < 0) throw new Error("Script cần các dòng // ở đầu: làm gì, tham số, trả về; rồi tới mã.");
  const p = (n: number) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`, hour = `${p(now.getHours())}:${p(now.getMinutes())}`;
  const text = [...notes, `// Chạy thử đạt ${hour} ${day}: ${trial}`, ...lines.slice(end)].join("\n") + "\n";
  if (text.length > MAX_SCRIPT_CHARS) throw new Error(`Script dài quá ${MAX_SCRIPT_CHARS} ký tự.`);
  const file = join(dir, `${name}.js`);
  const old = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e; });
  assertNoIntroducedRedaction(lines.join("\n"), old, `scripts.save ${name}`);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `${name}.tmp`);
  await writeFile(temp, text, "utf8");
  let archived: string | undefined;
  if (old !== null) {
    archived = join(dir, "_archive", `${name}_${day.replace(/-/g, "")}_${hour.replace(":", "")}${p(now.getSeconds())}${String(now.getMilliseconds()).padStart(3, "0")}.js`);
    await mkdir(join(dir, "_archive"), { recursive: true });
    await writeFile(archived, old, { encoding: "utf8", flag: "wx" });
  }
  await rename(temp, file);
  return { file, chars: text.length, ...(archived ? { ban_cu: archived } : {}) };
}
