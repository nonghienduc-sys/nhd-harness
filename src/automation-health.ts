import { open } from "node:fs/promises";
import { readVideoQueue } from "./video-queue.js";

const hour = 3600_000;
const tailBytes = 512 * 1024;
export type AutomationPaths = { videoQueueDir?: string; gatekeeperBeatPath?: string; backupBeatPath?: string };
type Beat = { at: number; row: Record<string, unknown> };

// Each script appends one JSON line per run. Local timestamps have no zone.
async function beats(path: string): Promise<Beat[]> {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - tailBytes);
    const buffer = Buffer.alloc(size - start);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
    const lines = buffer.toString("utf8", 0, bytesRead).split("\n");
    if (start) lines.shift();
    const result: Beat[] = [];
    for (const line of lines) {
      let row;
      try { row = JSON.parse(line.replace(/^﻿/, "")); } catch { continue; }
      const at = typeof row?.gio === "string" ? Date.parse(row.gio) : NaN;
      if (Number.isFinite(at)) result.push({ at, row });
    }
    return result.sort((a, b) => a.at - b.at);
  } finally { await file.close(); }
}

const clock = (ms: number) => new Date(ms).toLocaleString("vi-VN",
  { hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric" });
const count = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;

export async function readAutomation(paths: AutomationPaths, now = Date.now()) {
  const alerts: { id: string; text: string }[] = [];
  let gatekeeper = null, backup = null;

  if (paths.gatekeeperBeatPath) {
    const rows = await beats(paths.gatekeeperBeatPath).catch(() => null);
    const last = rows?.at(-1);
    const date = new Date(now), minutes = date.getHours() * 60 + date.getMinutes();
    // Runs start at 07:30, so the first hour of silence ends at 08:30.
    if (minutes >= 8 * 60 + 30 && minutes < 22 * 60 && (!last || now - last.at > hour))
      alerts.push({ id: "gatekeeper", text: last ? "Gác cổng Fanpage im lặng hơn 1 giờ, lượt cuối lúc " + clock(last.at) + "."
        : "Chưa đọc được lượt chạy nào của gác cổng Fanpage." });
    const period = (hours: number) => {
      const recent = (rows ?? []).filter(b => b.at > now - hours * hour && b.at <= now);
      const paid = recent.filter(b => count(b.row.token));
      return { runs: recent.length, paidRuns: paid.length, tokens: paid.reduce((n, b) => n + count(b.row.token), 0) };
    };
    gatekeeper = { lastAt: last?.at ?? null, day: period(24), week: period(168) };
  }

  if (paths.backupBeatPath) {
    const last = (await beats(paths.backupBeatPath).catch(() => null))?.at(-1);
    if (last && last.row.ok !== true)
      alerts.push({ id: "backup", text: "Lần sao lưu lúc " + clock(last.at) + " bị lỗi." });
    else if (!last || now - last.at > 36 * hour)
      alerts.push({ id: "backup", text: last ? "Hơn 36 giờ chưa sao lưu, lần cuối lúc " + clock(last.at) + "."
        : "Chưa đọc được lần sao lưu nào." });
    backup = { lastAt: last?.at ?? null, ok: last?.row.ok === true };
  }

  try {
    const queue = await readVideoQueue(paths.videoQueueDir, now);
    if (queue.configured && queue.videos.some(v => ["cho", "dang_xuat", "dang_ghep"].includes(v.trang_thai))) {
      const latest = Math.max(...queue.videos.map(v => Date.parse(v.updatedAt)));
      if (now - latest > 2 * hour)
        alerts.push({ id: "video", text: "Hàng đợi video đứng yên hơn 2 giờ, thay đổi cuối lúc " + clock(latest) + "." });
    }
  } catch { alerts.push({ id: "video", text: "Không đọc được hàng đợi video." }); }

  return { generatedAt: now, configured: !!(paths.gatekeeperBeatPath || paths.backupBeatPath || paths.videoQueueDir),
    alerts, gatekeeper, backup };
}
