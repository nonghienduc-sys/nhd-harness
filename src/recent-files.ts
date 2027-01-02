// v0.29.0: chỉ mục "tệp vừa lưu". Theo dõi nền các nơi người dùng hay lưu tài liệu
// (Desktop, Documents, Downloads, Pictures, Videos, OneDrive, cả ổ D...), giữ tên/đường dẫn/
// thời gian trong một SQLite riêng, để AI hỏi một lệnh fs_recent là ra ngay, không quét ổ.
// Chỉ đọc tên và thời gian tệp, không đọc nội dung, không sửa gì trên đĩa ngoài CSDL của chính nó.
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, realpathSync, statSync, watch, type FSWatcher, type Stats } from "node:fs";
import { opendir } from "node:fs/promises";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

/** Bỏ dấu tiếng Việt, chữ thường: "Báo giá Đức.docx" -> "bao gia duc.docx". */
export function foldVi(text: string): string {
  return String(text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
}

// Thư mục máy/thư viện/bộ nhớ đệm/khung hình tạm: không phải nơi người dùng lưu tài liệu.
export const RECENT_SKIP_DIR = /^(?:\$RECYCLE\.BIN|System Volume Information|node_modules|\.git|\.svn|\.hg|__pycache__|site-packages|\.venv|venv|\.tox|\.mypy_cache|\.pytest_cache|\.gradle|\.m2|\.nuget|\.cache|cache|caches|Code Cache|GPUCache|WebView2|AppData|AppData-Moved|NHD-Runtimes|Claude_vm_bundles|NHD_TrinhDuyetRieng|Zalo Data|releases|deploy-backups|\.harness-artifacts|_nhd_tmp|_tmp|tmp|temp|frames|_frames|khung_hinh|_hang_doi|_archive|backup|backups|\.nhd|dist)$/i;
const SKIP_TOP = /^(?:ChatGPT-Workstation-MCP.*|nhd-v0\d+.*|NHD Cau Noi ChatGPT|NHD Code Mode)$/i;
const SKIP_FILE = /^(?:~\$.*|\.~lock.*|desktop\.ini|thumbs\.db|.*\.(?:tmp|crdownload|part|partial|download|lnk|sqlite-wal|sqlite-shm|db-wal|db-shm|db-journal|lock|pyc|log))$/i;
const SECRET_NAME = /(^|[._-])(env|ssh|credential|credentials|secret|secrets|password|passwd|token|apikey|api-key|cookie|cookies)([._-]|$)/i;

export type RecentRow = { path: string; name: string; type: "file" | "directory"; size: number; modifiedAt: string; savedAt: string; ago: string };

export function defaultRecentRoots(env: NodeJS.ProcessEnv = process.env): string[] {
  const home = resolve(env.USERPROFILE ?? env.HOME ?? ".");
  const roots = ["Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music", "OneDrive"].map((name) => join(home, name));
  for (const letter of "DEFGH") roots.push(letter + ":\\");
  return roots.filter((root) => { try { return statSync(root).isDirectory(); } catch { return false; } });
}

function agoVi(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return "vừa xong";
  const m = Math.round(s / 60); if (m < 60) return m + " phút trước";
  const h = Math.round(m / 60); if (h < 48) return h + " giờ trước";
  return Math.round(h / 24) + " ngày trước";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** "D:\" thành "D:", để ghép và so phần đầu của đường dẫn. */
const bare = (path: string) => path.replace(/[\\/]+$/, "");
const realOf = (path: string) => { try { return realpathSync.native(path).replace(/^\\\\\?\\/, ""); } catch { return path; } };
const within = (path: string, folder: string) => (path + sep).toLowerCase().startsWith(folder.toLowerCase() + sep);
/** Đường dẫn nằm trong thư mục X là mọi chuỗi từ X + sep tới trước X + AFTER_SEP. */
const AFTER_SEP = String.fromCharCode(sep.charCodeAt(0) + 1);

export class RecentFiles {
  readonly db: DatabaseSync;
  readonly roots: string[];
  /** 0.48.2: nơi thật của những gốc đã dời sang ổ khác (Downloads trỏ sang D:). Chỗ ấy cũng nằm trong gốc D:, nên chỉ ghi một lần, theo chỗ cũ mà người dùng biết. */
  private readonly moved: string[];
  /** 0.48.3: các gốc đang theo dõi, kèm nơi thật của từng gốc. */
  private readonly places: { root: string; real: string }[];
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly pending = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private rescanTimer: ReturnType<typeof setInterval> | null = null;
  private scanning: string | null = null;
  private scanQueue: string[] = [];
  private stopped = false;
  private stats = { events: 0, updated: 0, removed: 0, errors: 0, lastScanAt: null as string | null, lastScanMs: 0, lastEventAt: null as string | null, lastError: null as string | null };

  constructor(dbPath: string, roots: string[]) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
    this.db.exec(`CREATE TABLE IF NOT EXISTS files(
      path TEXT PRIMARY KEY, name TEXT NOT NULL, k TEXT NOT NULL, dk TEXT NOT NULL, ext TEXT NOT NULL,
      dir INTEGER NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, t INTEGER NOT NULL, gen INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS files_t ON files(t DESC);
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    const given = [...new Set(roots.map((r) => resolve(r)))].map((root) => ({ root, real: realOf(root) }));
    this.moved = given.map(({ root, real }) => real.toLowerCase() === root.toLowerCase() ? "" : real.toLowerCase()).filter(Boolean);
    const kept = given.filter(({ root }) => !this.moved.includes(root.toLowerCase()));
    this.roots = kept.map(({ root }) => root);
    this.places = kept.map(({ root, real }) => ({ root: bare(root), real: bare(real) }));
  }

  static skipDir(full: string, name: string): boolean {
    if (RECENT_SKIP_DIR.test(name)) return true;
    const parent = dirname(full);
    return /^[A-Za-z]:\\?$/.test(parent) && SKIP_TOP.test(name);
  }

  private movedTo(full: string): boolean {
    const path = full.toLowerCase();
    return this.moved.some((real) => path === real || path.startsWith(real + sep));
  }

  /** Đường dẫn có nằm trong vùng bỏ qua không (dùng cho sự kiện theo dõi). Chỉ xét phần dưới gốc theo dõi. */
  skipped(full: string, root = ""): boolean {
    const base = root.replace(/[\\/]+$/, "");
    const rel = base && full.toLowerCase().startsWith(base.toLowerCase()) ? full.slice(base.length) : full;
    const parts = rel.split(/[\\/]+/).filter(Boolean);
    const name = parts[parts.length - 1] ?? "";
    if (SKIP_FILE.test(name) || SECRET_NAME.test(name)) return true;
    const atDrive = /^[A-Za-z]:$/.test(base);
    for (let i = 0; i < parts.length - 1; i++) {
      if (RECENT_SKIP_DIR.test(parts[i])) return true;
      if (i === 0 && atDrive && SKIP_TOP.test(parts[0])) return true;
    }
    // Chính nó là thư mục rác (sự kiện của thư mục): bỏ.
    if (RECENT_SKIP_DIR.test(name) || (parts.length === 1 && atDrive && SKIP_TOP.test(name))) return true;
    return false;
  }

  private row(full: string, st: Stats, gen: number) {
    const name = basename(full);
    const isDir = st.isDirectory();
    const birth = Math.round(st.birthtimeMs || 0);
    const mtime = Math.round(st.mtimeMs || 0);
    // Tệp chép từ nơi khác giữ ngày sửa cũ, nhưng ngày tạo là lúc chép: lấy cái muộn hơn.
    // Thư mục: chỉ lấy ngày tạo (ngày sửa đổi mỗi khi tệp con đổi, gây nhiễu).
    const t = isDir ? birth : Math.max(mtime, birth);
    const parent = dirname(full);
    const dk = foldVi(basename(dirname(parent)) + " " + basename(parent));
    return [full, name, foldVi(name), dk, isDir ? "" : extname(name).slice(1).toLowerCase(), isDir ? 1 : 0, isDir ? 0 : st.size, mtime, t, gen] as const;
  }

  private upsertStmt() {
    return this.db.prepare("INSERT INTO files(path,name,k,dk,ext,dir,size,mtime,t,gen) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET name=excluded.name,k=excluded.k,dk=excluded.dk,ext=excluded.ext,dir=excluded.dir,size=excluded.size,mtime=excluded.mtime,t=excluded.t,gen=excluded.gen");
  }

  start(): void {
    this.stopped = false;
    for (const root of this.roots) {
      if (this.watchers.has(root)) continue;
      try {
        const w = watch(root, { recursive: true }, (_e, filename) => {
          if (!filename) return;
          const full = resolve(root, typeof filename === "string" ? filename : String(filename));
          if (this.skipped(full, root) || this.movedTo(full)) return;
          this.stats.events++;
          this.stats.lastEventAt = new Date().toISOString();
          if (this.pending.size < 50_000) this.pending.add(full);
          if (!this.flushTimer) { this.flushTimer = setTimeout(() => { this.flushTimer = null; void this.flush(); }, 1500); (this.flushTimer as any).unref?.(); }
        });
        w.on("error", (error) => this.recordError(error));
        this.watchers.set(root, w);
      } catch (error) { this.recordError(error); }
    }
    // Quét đối chiếu lúc khởi động (bắt kịp tệp lưu khi harness tắt), rồi 6 giờ một lần.
    this.queueScan(...this.roots);
    this.rescanTimer = setInterval(() => this.queueScan(...this.roots), 6 * 3600_000);
    (this.rescanTimer as any).unref?.();
  }

  stop(): void {
    this.stopped = true;
    for (const w of this.watchers.values()) { try { w.close(); } catch {} }
    this.watchers.clear();
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.rescanTimer) clearInterval(this.rescanTimer);
    this.flushTimer = null; this.rescanTimer = null; this.scanQueue = [];
  }

  private recordError(error: unknown) { this.stats.errors++; this.stats.lastError = error instanceof Error ? error.message : String(error); }

  private async flush(): Promise<void> {
    const paths = [...this.pending]; this.pending.clear();
    const up = this.upsertStmt();
    const del = this.db.prepare("DELETE FROM files WHERE path=?");
    const delTree = this.db.prepare("DELETE FROM files WHERE path >= ? AND path < ?");
    const newDirs: string[] = [];
    for (let i = 0; i < paths.length; i++) {
      const full = paths[i];
      try {
        let st: Stats | null = null;
        try { st = statSync(full); } catch { st = null; }
        if (!st) {
          del.run(full); delTree.run(full + sep, full + AFTER_SEP);
          this.stats.removed++;
          continue;
        }
        if (st.isDirectory()) {
          const known = this.db.prepare("SELECT 1 FROM files WHERE path=?").get(full);
          if (!known) newDirs.push(full); // thư mục mới (chép/đổi tên): quét các tệp bên trong
          if (RecentFiles.skipDir(full, basename(full))) continue;
        } else if (!st.isFile()) continue;
        up.run(...this.row(full, st, this.gen()));
        this.stats.updated++;
      } catch (error) { this.recordError(error); }
      if ((i & 255) === 255) await sleep(1);
    }
    if (newDirs.length) this.queueScan(...newDirs.slice(0, 200));
  }

  private gen(): number { return Number((this.db.prepare("SELECT value FROM meta WHERE key='gen'").get() as any)?.value ?? 0); }

  private queueScan(...dirs: string[]) {
    for (const d of dirs) if (!this.scanQueue.includes(d)) this.scanQueue.push(d);
    if (!this.scanning) void this.drainScans();
  }

  private async drainScans(): Promise<void> {
    while (this.scanQueue.length && !this.stopped) {
      const dir = this.scanQueue.shift()!;
      this.scanning = dir;
      try { await this.scan(dir, this.roots.includes(dir)); } catch (error) { this.recordError(error); }
    }
    this.scanning = null;
  }

  /** Quét một cây thư mục. full=true (gốc): xong thì xóa các dòng không còn thấy trên đĩa. */
  async scan(start: string, full = false): Promise<{ files: number; dirs: number; ms: number }> {
    const began = Date.now();
    const gen = this.gen() + 1;
    if (full) this.db.prepare("INSERT INTO meta(key,value) VALUES('gen',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(gen));
    const useGen = full ? gen : this.gen();
    const up = this.upsertStmt();
    const queue = [start];
    let files = 0, dirs = 0, n = 0, complete = true;
    this.db.exec("BEGIN");
    try {
      while (queue.length && !this.stopped) {
        const dir = queue.pop()!;
        let handle;
        try { handle = await opendir(dir, { bufferSize: 256 }); } catch { continue; }
        dirs++;
        try {
          for await (const ent of handle) {
            if (ent.isSymbolicLink()) continue;
            const full = join(dir, ent.name);
            const isDir = ent.isDirectory();
            if (isDir ? RecentFiles.skipDir(full, ent.name) || this.movedTo(full) : (SKIP_FILE.test(ent.name) || SECRET_NAME.test(ent.name))) continue;
            if (!isDir && !ent.isFile()) continue;
            let st: Stats;
            try { st = statSync(full); } catch { continue; }
            up.run(...this.row(full, st, useGen));
            if (isDir) queue.push(full); else files++;
            if ((++n & 1023) === 0) { this.db.exec("COMMIT"); await sleep(5); this.db.exec("BEGIN"); }
          }
        } catch { complete = false; }
      }
      this.db.exec("COMMIT");
    } catch (error) { try { this.db.exec("ROLLBACK"); } catch {} throw error; }
    if (this.stopped) complete = false;
    if (full && complete) {
      const base = start.replace(/\\+$/, "");
      this.db.prepare("DELETE FROM files WHERE gen < ? AND path >= ? AND path < ?").run(gen, base + "\\", base + "]");
    }
    this.stats.lastScanAt = new Date().toISOString();
    this.stats.lastScanMs = Date.now() - began;
    return { files, dirs, ms: Date.now() - began };
  }

  status() {
    const count = this.db.prepare("SELECT COUNT(*) AS n, SUM(dir) AS d FROM files").get() as { n: number; d: number | null };
    return {
      running: this.watchers.size > 0, roots: this.roots, watching: [...this.watchers.keys()],
      indexed_files: Number(count.n) - Number(count.d ?? 0), indexed_dirs: Number(count.d ?? 0),
      scanning: this.scanning, scan_queue: this.scanQueue.length, pending_events: this.pending.size, ...this.stats,
    };
  }

  /** 0.44.0: tên và giờ lưu của những tệp vừa lưu trong một khoảng giờ, mới nhất trước. Tệp nay đã xóa thì không còn trong bảng. */
  between(from: number, to: number, limit = 3_000): { path: string; t: number }[] {
    return this.db.prepare("SELECT path, t FROM files WHERE t >= ? AND t <= ? AND dir = 0 ORDER BY t DESC LIMIT ?").all(from, to, limit) as { path: string; t: number }[];
  }

  /**
   * 0.48.3: một thư mục có khi mang nhiều tên (lối tắt, nơi thật sau khi dời, khác chữ hoa), còn chỉ mục chỉ ghi một tên.
   * Trả về những chỗ phải tìm trong chỉ mục (at) và tên để nêu ra (as), luôn nằm dưới đúng thư mục được hỏi.
   */
  private lookIn(asked: string): { at: string; as: string }[] {
    const given = bare(resolve(asked)), drive = (path: string) => path.slice(0, 2).toLowerCase();
    // Chỉ hỏi Windows tên thật trên ổ đang theo dõi: ổ mạng của một máy đã tắt làm lệnh hỏi đứng hàng chục giây.
    const local = process.platform !== "win32" || this.places.some((w) => drive(w.root) === drive(given));
    const real = local ? bare(realOf(resolve(asked))) : given;
    // Gốc chứa nó là gốc có nơi thật dài nhất: Downloads đã dời nằm trong cả gốc Downloads lẫn gốc D:.
    const home = this.places.filter((w) => within(real, w.real)).sort((a, b) => b.real.length - a.real.length)[0];
    const found = home ? [{ at: home.root + real.slice(home.real.length), as: given }] : [];
    for (const w of this.places) {
      if (w === home) continue;
      if (within(w.root, given)) found.push({ at: w.root, as: given + w.root.slice(given.length) });
      else if (within(w.real, real)) found.push({ at: w.root, as: given + w.real.slice(real.length) });
    }
    return found;
  }

  /**
   * Tìm tệp. Không có query: tệp lưu trong `hours` giờ gần đây (mặc định 48), mới nhất trước.
   * Có query: mọi chữ (không dấu cũng được) phải có trong tên tệp hoặc tên thư mục chứa nó; có * ? thì so cả tên.
   */
  find(input: { query?: string; hours?: number; ext?: string; type?: "file" | "directory" | "any"; root?: string; limit?: number }) {
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 20), 1), 200);
    const where: string[] = []; const args: (string | number)[] = [];
    const type = input.type ?? "file";
    if (type !== "any") { where.push("dir=?"); args.push(type === "directory" ? 1 : 0); }
    const q = String(input.query ?? "").trim();
    let rank = "0";
    if (q && /[*?]/.test(q)) {
      where.push("k GLOB ?"); args.push(foldVi(q).replace(/[[\]]/g, ""));
    } else if (q) {
      const words = foldVi(q).split(/[\s_\-.,;:/\\]+/).filter(Boolean).slice(0, 8);
      for (const w of words) { where.push("(k LIKE ? ESCAPE '!' OR dk LIKE ? ESCAPE '!')"); const p = "%" + w.replace(/[!%_]/g, "!$&") + "%"; args.push(p, p); }
      rank = words.map(() => "(k LIKE ? ESCAPE '!')").join("+") || "0";
    }
    const hours = input.hours ?? (q ? undefined : 48);
    if (hours !== undefined && hours > 0) { where.push("t >= ?"); args.push(Date.now() - hours * 3600_000); }
    if (input.ext) {
      const exts = String(input.ext).split(/[\s,;|]+/).map((e) => e.replace(/^\*?\./, "").toLowerCase()).filter(Boolean);
      if (exts.length) { where.push("ext IN (" + exts.map(() => "?").join(",") + ")"); args.push(...exts); }
    }
    const places = input.root ? this.lookIn(input.root) : undefined;
    if (places) {
      where.push(places.length ? "(" + places.map(() => "path >= ? AND path < ?").join(" OR ") + ")" : "0");
      for (const { at } of places) args.push(at + sep, at + AFTER_SEP);
    }
    const named = (path: string) => {
      const place = places?.filter(({ at }) => path.startsWith(at + sep)).sort((a, b) => b.at.length - a.at.length)[0];
      return place ? place.as + path.slice(place.at.length) : path;
    };
    const rankArgs: string[] = [];
    if (q && !/[*?]/.test(q)) for (const w of foldVi(q).split(/[\s_\-.,;:/\\]+/).filter(Boolean).slice(0, 8)) rankArgs.push("%" + w.replace(/[!%_]/g, "!$&") + "%");
    const sql = `SELECT path,name,dir,size,mtime,t FROM files ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${rank === "0" ? "" : "(" + rank + ") DESC, "}t DESC LIMIT ?`;
    const rows = this.db.prepare(sql).all(...args, ...rankArgs, limit + 1) as Array<{ path: string; name: string; dir: number; size: number; mtime: number; t: number }>;
    const now = Date.now();
    const hits: RecentRow[] = rows.slice(0, limit).map((r) => ({
      path: named(r.path), name: r.name, type: r.dir ? "directory" : "file", size: Number(r.size),
      modifiedAt: new Date(Number(r.mtime)).toISOString(), savedAt: new Date(Number(r.t)).toISOString(), ago: agoVi(now - Number(r.t)),
    }));
    const live = hits.filter((h) => existsSync(h.path));
    const st = this.status();
    const note = places?.length === 0 ? "Thư mục này không nằm trong các nơi được theo dõi: dùng fs_list name+recursive ở đó." :
      !st.running ? "Chỉ mục chưa chạy (harness cũ hoặc đang khởi động): dùng fs_list name+recursive." :
      live.length === 0 ? (st.scanning ? "Chưa thấy; chỉ mục đang quét lại " + st.scanning + ", thử lại sau ít phút hoặc dùng fs_list name+recursive trên thư mục hẹp." : "Không thấy trong các nơi theo dõi. Thử bỏ bớt chữ, bỏ ext/hours, hoặc fs_list name+recursive ở thư mục khác.") :
      rows.length > limit ? "Còn nữa: tăng limit hoặc thêm chữ/ext." : undefined;
    return { hits: live, indexed_files: st.indexed_files, scanning: st.scanning, ...(note ? { note } : {}) };
  }
}

let instance: RecentFiles | null = null;
export function recentFilesInstance(): RecentFiles | null { return instance; }
export function startRecentFiles(dataDir: string, roots?: string[]): RecentFiles {
  if (instance) return instance;
  instance = new RecentFiles(join(dataDir, "recent-files.sqlite"), roots && roots.length ? roots : defaultRecentRoots());
  instance.start();
  return instance;
}
export function stopRecentFiles(): void { instance?.stop(); instance = null; }
