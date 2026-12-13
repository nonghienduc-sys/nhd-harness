import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join, win32 } from "node:path";
import { redact } from "./security.js";

const limit = 64 * 1024;
const states = new Set(["cho", "dang_xuat", "dang_ghep", "xong", "loi", "huy"]);

async function child(parent: string, name: string, directory = false) {
  const path = join(parent, name);
  const info = await lstat(path);
  if (!(directory ? info.isDirectory() : info.isFile()) || win32.relative(path, await realpath(path)) !== "")
    throw new Error("Invalid queue entry");
  return path;
}

async function readSmall(path: string) {
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) throw new Error("Invalid size");
    const buffer = Buffer.alloc(info.size);
    const { bytesRead } = await file.read(buffer);
    const current = await lstat(path);
    if (bytesRead !== info.size || current.ino !== info.ino || current.size !== info.size || current.mtimeMs !== info.mtimeMs)
      throw new Error("Changed during read");
    return { text: buffer.toString("utf8").replace(/^\uFEFF/, ""), modified: info.mtimeMs };
  } finally { await file.close(); }
}

async function sample(root: string, film: string, started: string | null, active: boolean) {
  const unknown = { samples: null, sampleDefault: false };
  try {
    const src = await child(await child(root, film, true), "src", true);
    const { text, modified } = await readSmall(await child(src, "dung.py"));
    if (active && (!started || modified > Date.parse(started))) return unknown;
    const matches = [...text.matchAll(/\bstart\(\s*\{W\}\s*,\s*\{H\}\s*,\s*(?:(\d+)|\{os\.environ\.get\(\s*['"]NSUB['"]\s*,\s*['"](\d+)['"]\s*\)\})\s*\)/g)];
    if (matches.length !== 1) return unknown;
    const samples = Number(matches[0][1] ?? matches[0][2]);
    return Number.isSafeInteger(samples) && samples > 0 ? { samples, sampleDefault: !!matches[0][2] } : unknown;
  } catch { return unknown; }
}

function clean(value: unknown) {
  return typeof value === "string" ? redact(value).replace(/(?:[a-z]:[\\/]|\\\\|\/)(?:[^\r\n<>:"|?*]+[\\/])/gi, "…/").slice(0, 300) : "";
}
// Same fallback as hang_doi_xuat.py for jobs queued before the kind was saved.
function kind(value: unknown, film: string) {
  if (value === "xuong" || value === "khac") return value;
  return /ngu_phap|tu_vung|fframes|remotion|toeic/i.test(film) ? "khac" : "xuong";
}
function time(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}
function iso(ms: number) {
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null;
}

async function video(root: string, queue: string, name: string, now: number) {
  const film = name.slice(0, -5);
  if (!film || /[\\/:<>"|?*\x00-\x1f]|[. ]$/.test(film)) throw new Error("Invalid name");
  const { text, modified } = await readSmall(await child(queue, name));
  const data = JSON.parse(text);
  const { phim, trang_thai: status, so_khung: total, khung: frame = 0, ms_khung: ms = 0 } = data;
  if (phim !== film || !states.has(status) || !Number.isSafeInteger(total) || total <= 0 ||
      !Number.isSafeInteger(frame) || frame < 0 || frame > total || !Number.isFinite(ms) || ms < 0)
    throw new Error("Invalid state");
  const rendering = status === "dang_xuat";
  const started = time(data.bat_dau);
  return {
    phim: film, loai: kind(data.loai, film), trang_thai: String(status), khung: Number(frame), so_khung: Number(total),
    percent: Math.round(100 * frame / total), ms_khung: Number(ms),
    ...await sample(root, film, started, rendering || status === "dang_ghep"),
    them_luc: time(data.them_luc), bat_dau: started, xong_luc: time(data.xong_luc),
    dung_luong_mb: Number.isFinite(data.dung_luong_mb) ? Number(data.dung_luong_mb) : null,
    tep: typeof data.tep === "string" ? win32.basename(data.tep) : "",
    loi: clean(data.loi), kiem: clean(data.kiem), updatedAt: new Date(modified).toISOString(),
    stalled: rendering && now - modified > 20 * 60_000,
    eta: rendering && ms > 0 ? iso(modified + (total - frame) * ms) : null
  };
}

export async function readVideoQueue(dir = "", now = Date.now()) {
  if (!dir.trim()) return { configured: false } as const;
  let root, entries, queue;
  try {
    root = await realpath(dir);
    queue = await child(root, "_hang_doi", true);
    entries = await opendir(queue);
  } catch (error) {
    if (["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    return { configured: false } as const;
  }
  const videos: Awaited<ReturnType<typeof video>>[] = [];
  let skipped = 0;
  for await (const entry of entries) {
    if (!/\.json$/i.test(entry.name)) continue;
    try { videos.push(await video(root, queue, entry.name, now)); }
    catch { skipped++; }
    if (videos.length + skipped >= 200) break;
  }
  const running = videos.find(v => v.trang_thai === "dang_xuat");
  const waiting = videos.filter(v => v.trang_thai === "cho")
    .sort((a,b) => (a.them_luc ?? "").localeCompare(b.them_luc ?? ""));
  let end = running?.eta ? Date.parse(running.eta) : NaN;
  for (const job of waiting) {
    end += job.so_khung * (running?.ms_khung ?? 0);
    job.eta = iso(end);
  }
  const waitingForRunner = !!waiting.length && !running && !videos.some(v => v.trang_thai === "dang_ghep");
  return { configured: true, videos: [...videos.filter(v => v.trang_thai !== "cho"), ...waiting],
    skipped, stalled: videos.some(v => v.stalled), waitingForRunner };
}
