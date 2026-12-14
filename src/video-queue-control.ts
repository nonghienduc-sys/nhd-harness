// Điều khiển hàng đợi xuất phim từ code mode. Mọi thay đổi đi qua hang_doi_xuat.py, nơi giữ khóa và luật xếp hàng.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveUserPython } from "./python-run.js";
import { redact } from "./security.js";
import { safeProcessEnvironment } from "./terminal.js";
import { readVideoQueue } from "./video-queue.js";

type Queue = Extract<Awaited<ReturnType<typeof readVideoQueue>>, { videos: unknown }>;
type Film = Queue["videos"][number];
export type Deadline = { ten: string; luc: string };

/** After the last frame: mux, contact sheet, preview copy and kiem_video. */
const AFTER_RENDER_MS = 10 * 60_000;
const SCRIPT = "hang_doi_xuat.py";
// runpy không chạy khối __main__, nên dùng được alive() và start() của chính script mà không chờ phim.
const START = [
  "import sys,runpy",
  "g=runpy.run_path(sys.argv[1])",
  "g['Q'].mkdir(exist_ok=True)",
  "print('dang_chay' if g['alive']() else (g['start']() or 'da_mo'))",
].join("\n");

function python(dir: string, args: string[]): Promise<string> {
  if (!dir.trim() || !existsSync(join(dir, SCRIPT))) throw new Error("Chưa có hàng đợi video: kiểm tra videoQueueDir trong config.json.");
  return new Promise((done, fail) => {
    const child = spawn(resolveUserPython(), ["-X", "utf8", ...args], { cwd: dir, env: safeProcessEnvironment(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", late = false;
    child.stdout.setEncoding("utf8").on("data", s => { out = (out + s).slice(-20_000); });
    child.stderr.setEncoding("utf8").on("data", s => { err = (err + s).slice(-4_000); });
    const timer = setTimeout(() => { late = true; child.kill(); }, 45_000);
    child.on("error", e => { clearTimeout(timer); fail(new Error("Không mở được Python: " + e.message)); });
    // Runner mở tách rời có thể giữ ống dẫn, nên kết thúc theo "exit" chứ không chờ "close".
    child.on("exit", code => setTimeout(() => {
      clearTimeout(timer);
      child.stdout.destroy(); child.stderr.destroy();
      if (late) fail(new Error("hang_doi_xuat.py không trả lời sau 45 giây. Xem lại hàng đợi trước khi gọi lại."));
      else if (code) fail(new Error(redact(err.trim() || out.trim() || `hang_doi_xuat.py thoát mã ${code}`)));
      else done(redact(out.trim()));
    }, 200));
  });
}

export async function viewQueue(dir: string): Promise<Queue> {
  const queue = await readVideoQueue(dir);
  if (!("videos" in queue)) throw new Error("Chưa có hàng đợi video: kiểm tra videoQueueDir trong config.json.");
  return queue as Queue;
}

export async function addFilm(dir: string, input: { ten: string; loai?: "xuong" | "khac"; ten_tep?: string; lam_lai?: boolean }) {
  // Dạng --ten=… để tên bắt đầu bằng dấu gạch không bị hiểu thành tham số.
  const message = await python(dir, [SCRIPT, "them", ...(input.loai ? [`--loai=${input.loai}`] : []),
    ...(input.ten_tep ? [`--ten=${input.ten_tep}`] : []), ...(input.lam_lai ? ["--lam_lai"] : []), "--", input.ten]);
  return { thong_bao: message, phim: await film(dir, input.ten) };
}

export async function dropFilm(dir: string, ten: string) {
  await python(dir, [SCRIPT, "bo", "--", ten]);
  return { phim: await film(dir, ten) };
}

export async function startRunner(dir: string) {
  return { runner: await python(dir, ["-c", START, join(dir, SCRIPT)]) };
}

async function film(dir: string, ten: string) {
  return (await viewQueue(dir)).videos.find(v => v.phim === ten) ?? null;
}

/** "2026-12-14T19:30", "2026-12-14 19:30" hoặc "19:30" (hôm nay), theo giờ máy. */
export function parseDeadline(text: string, now = Date.now()): number {
  const t = text.trim();
  const hour = /^(\d{1,2})[:h](\d{2})$/.exec(t);
  if (hour && +hour[1] < 24 && +hour[2] < 60) return new Date(now).setHours(+hour[1], +hour[2], 0, 0);
  const day = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(:\d\d)?$/.exec(t);
  const ms = day ? Date.parse(`${day[1]}T${day[2]}${day[3] ?? ""}`) : NaN;
  if (!Number.isFinite(ms)) throw new Error(`Giờ đăng "${text}" sai dạng. Dùng 2026-12-14T19:30 hoặc 19:30.`);
  return ms;
}

const clock = (ms: number) => {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
};

export function checkDeadlines(queue: Pick<Queue, "videos" | "waitingForRunner">, deadlines: Deadline[], now = Date.now()) {
  const phim = deadlines.map(({ ten, luc }): { ten: string; luc: string; trang_thai: string; kip: boolean | null; du_kien_xong?: string; canh_bao?: string } => {
    const han = parseDeadline(luc, now), v: Film | undefined = queue.videos.find(f => f.phim === ten);
    const row = { ten, luc: clock(han), trang_thai: v?.trang_thai ?? "khong_co" };
    if (!v) return { ...row, kip: false, canh_bao: "Phim không có trong hàng đợi." };
    if (v.trang_thai === "xong") return { ...row, kip: true };
    if (v.trang_thai === "loi") return { ...row, kip: false, canh_bao: "Xuất bị lỗi: " + (v.loi || "không rõ") };
    if (v.trang_thai === "huy") return { ...row, kip: false, canh_bao: "Phim đã bị bỏ khỏi hàng đợi." };
    if (now >= han) return { ...row, kip: false, canh_bao: "Đã tới giờ đăng mà phim chưa xong." };
    if (v.stalled) return { ...row, kip: false, canh_bao: "Phim đứng yên quá 20 phút." };
    const eta = v.trang_thai === "dang_ghep" ? now + AFTER_RENDER_MS : v.eta ? new Date(v.eta).getTime() + AFTER_RENDER_MS : NaN;
    if (!Number.isFinite(eta)) return { ...row, kip: null, canh_bao: queue.waitingForRunner ? "Chưa ai chạy hàng đợi, gọi op chay." : "Chưa đủ dữ liệu để tính giờ xong." };
    const late = eta > han;
    return { ...row, kip: !late, du_kien_xong: clock(eta), ...(late ? { canh_bao: `Dự kiến xong ${clock(eta)}, sau giờ đăng ${clock(han)}.` } : {}) };
  });
  return { phim, canh_bao: phim.filter(p => p.canh_bao).map(p => `${p.ten}: ${p.canh_bao}`) };
}
