// Kho script gọi theo tên trong code_run: `await scripts.ten({…})`.
// Script chạy trong cùng hộp cát với mã của lượt gọi nên không có thêm quyền nào.
import { readdirSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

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
