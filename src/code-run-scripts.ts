// Kho script gọi theo tên trong code_run: `await scripts.ten({…})`.
// Script chạy trong cùng hộp cát với mã của lượt gọi nên không có thêm quyền nào.
import { readdirSync } from "node:fs";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertNoIntroducedRedaction, redact } from "./security.js";

export const SCRIPT_NAME = /^_?[a-z0-9][a-z0-9_]{1,39}$/;
export const MAX_SCRIPT_CHARS = 60_000;
const MAX_LISTED = 50;
/** Ghi chú đủ chữ cho những script khớp nhất, tới chừng này ký tự; phần còn lại chỉ câu đầu. */
const NOTES_CHARS = 700, FULL_CHARS = 2_400, BRIEF_CHARS = 140;
/** Dòng do scripts.save tự ghi: tham số kèm giá trị của lần chạy đạt. */
export const PARAMS_NOTE = "Tham số, kèm giá trị của lần chạy đạt: ";

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const wordsOf = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Leading // lines are the documentation an AI sees: purpose, arguments, result. */
function noteLines(source: string): string[] {
  const out: string[] = [];
  for (const line of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^\/\/ ?(.*)$/.exec(line);
    if (!m) break;
    out.push(m[1].trim());
  }
  return out;
}

export type ListedScript = { name: string; /** Lệnh gọi chép lại được, với giá trị của lần chạy đạt. */ goi?: string; notes: string };
/** Cách gọi đứng riêng một trường: nằm lẫn trong ghi chú thì phần sau của ghi chú dài bị cắt mất đúng tên các tham số. */
export function describeScript(name: string, source: string): ListedScript {
  const lines = noteLines(source), params = lines.find(line => line.startsWith(PARAMS_NOTE))?.slice(PARAMS_NOTE.length);
  return { name, ...(params ? { goi: `scripts.${name}(${params})` } : {}), notes: lines.filter(line => !line.startsWith(PARAMS_NOTE)).join(" ").slice(0, NOTES_CHARS) };
}

/** Names starting with _ are shared parts: callable, not listed. */
const listed = (names: string[]) => names.filter(n => n.endsWith(".js")).map(n => n.slice(0, -3))
  .filter(n => SCRIPT_NAME.test(n) && !n.startsWith("_")).sort();

export function savedScriptNames(dir: string): string[] {
  try { return listed(readdirSync(dir)); } catch { return []; }
}

/**
 * Đo 26/12/2026 với Antigravity: 6 trên 8 lượt AI tìm ra đúng script mà vẫn tự viết lại từ đầu. scripts.list('don') trả 11 script, vì "don"
 * nằm trong cả "đóng" lẫn "dòng", kết quả dài quá nên ghi chú bị cắt đúng chỗ kể tham số. Nên khớp trọn chữ đứng trước, trong tên đứng trước
 * trong ghi chú, và chỉ những script khớp nhất mới kèm đủ ghi chú.
 */
export async function listSavedScripts(dir: string, query = ""): Promise<ListedScript[]> {
  const words = wordsOf(query), names = listed(await readdir(dir).catch(() => [] as string[]));
  const all = await Promise.all(names.map(async name => describeScript(name, await readFile(join(dir, `${name}.js`), "utf8").catch(() => ""))));
  const scored = all.map(script => {
    const inName = new Set(wordsOf(script.name)), text = [script.name, ...(script.goi ?? "").matchAll(/"([^"]+)":/g), script.notes].map(part => typeof part === "string" ? part : part[1]).join(" "), whole = new Set(wordsOf(text)), flat = fold(text);
    const each: number[] = words.map(word => inName.has(word) ? 3 : whole.has(word) ? 2 : flat.includes(word) ? 1 : 0);
    return { script, worst: Math.min(...each), sum: each.reduce((a, b) => a + b, 0), best: Math.max(...each) };
  });
  // Đủ mọi chữ, đủ mọi mẩu chữ, có một chữ. Không khớp gì thì trả cả kho, để AI khỏi tưởng kho trống.
  const hits = [scored.filter(s => s.worst >= 2), scored.filter(s => s.worst >= 1), scored.filter(s => s.best >= 2)].find(some => some.length && words.length);
  const found = (hits?.sort((a, b) => b.sum - a.sum) ?? scored).slice(0, MAX_LISTED).map(s => s.script);
  let left = FULL_CHARS, told = false;
  return found.map((script, n) => {
    left -= script.notes.length + (script.goi?.length ?? 0);
    if (n === 0 || left >= 0 || script.notes.length <= BRIEF_CHARS) return script;
    const more = told ? "" : ` (đủ: scripts.list('${script.name}'))`;
    told = true;
    return { name: script.name, notes: `${script.notes.slice(0, BRIEF_CHARS).replace(/\s+\S*$/, "")}…${more}` };
  });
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
