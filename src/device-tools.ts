// Tệp vào máy, chạy script có sẵn trên ổ đĩa, và in 2 mặt: các bước trước đây phải ghép tay bằng lệnh PowerShell.
import { constants, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, extname, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isOpenAccess } from "./access-mode.js";
import { DocToolError } from "./doc-python.js";
import { isReleaseProtectedPath, isSystemProtectedPath, missingPath } from "./files.js";
import { machineNameVi, machineNote } from "./machine.js";
import { DuplexPrinter, type RunPrinter } from "./print-duplex.js";
import { runPython } from "./python-run.js";
import { openPublicUrl } from "./web-read.js";
import { freePath, longResultDir, tempRoot } from "./word-job.js";
import type { AppConfig } from "./config.js";
import type { TerminalService } from "./terminal.js";

export const FETCH_LIMITS = { bytes: 200_000_000, timeoutMs: 45_000 } as const;
/** Files Windows runs on a double click, plus scripts: a download of one is a program from a stranger. */
const RUNNABLE = /\.(?:exe|msi|msix|appx|com|scr|pif|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|dll|cpl|jar|py|pyw|sh|chm|iso|img|docm|dotm|xlsm|xltm|xlam|pptm)$/i;

type Files = { resolvePath(path: string): string };
type Deps = { runPrinter?: RunPrinter; isAllowedAddress?: (address: string) => boolean; maxBytes?: number };

export async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Windows marks a file that came from the internet; a script with that mark was not written on this machine. */
const isDownloaded = (path: string) => {
  try { return /ZoneId\s*=\s*[34]/.test(readFileSync(path + ":Zone.Identifier", "utf8")); } catch { return false; }
};

export class DeviceTools {
  readonly printer: DuplexPrinter;
  constructor(private config: AppConfig, private files: Files, private terminal: Pick<TerminalService, "runScript">, private deps: Deps = {}) {
    this.printer = new DuplexPrinter(config.dataDir, deps.runPrinter, config.documentTemplateTools?.python, () => [machineNameVi(config), machineNote(config)].filter(Boolean).join(". ").replace(/\.$/, ""));
  }

  get inboxDir() { return join(dirname(tempRoot(this.config)), "_nhd_inbox"); }

  private assertPrograms() {
    if (this.config.emergencyStop || !this.config.terminalEnabled) throw new DocToolError("TERMINAL_DISABLED", "Harness đang tắt quyền chạy chương trình.");
    if (!isOpenAccess(this.config)) throw new DocToolError("OPEN_MODE_REQUIRED", "Tool này chỉ chạy ở chế độ mở.");
  }

  private assertWrite() {
    if (this.config.emergencyStop || !this.config.writeEnabled) throw new DocToolError("WRITE_DISABLED", "Harness đang tắt quyền ghi tệp.");
    if (!isOpenAccess(this.config)) throw new DocToolError("OPEN_MODE_REQUIRED", "Tool này chỉ chạy ở chế độ mở.");
  }

  private existing(path: string, kinds: string[]): string {
    const full = this.files.resolvePath(path);
    if (!existsSync(full) || !statSync(full).isFile()) throw new DocToolError("FILE_NOT_FOUND", existsSync(full) ? `Đây là thư mục, không phải tệp: ${full}` : missingPath(full));
    if (!kinds.includes(extname(full).toLowerCase())) throw new DocToolError("FILE_KIND", `Cần tệp ${kinds.join(", ")}: ${basename(full)}`);
    return full;
  }

  /** dest is a file, or a folder (existing, ending in a slash, or without an extension) that keeps the original name. */
  private destination(dest: string, name: string): string {
    const full = this.files.resolvePath(dest);
    const folder = /[\\/]$/.test(dest) || (existsSync(full) ? statSync(full).isDirectory() : !extname(full));
    const path = (folder ? join(full, name) : full).normalize("NFC");
    if (isSystemProtectedPath(path) || isReleaseProtectedPath(path)) throw new DocToolError("PATH_PROTECTED", "Không ghi vào thư mục hệ thống, dữ liệu harness hay bản phát hành.");
    mkdirSync(dirname(path), { recursive: true });
    return path;
  }

  async inboxList() {
    mkdirSync(this.inboxDir, { recursive: true });
    const files = readdirSync(this.inboxDir, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => {
      const info = statSync(join(this.inboxDir, entry.name));
      return { name: entry.name.normalize("NFC"), bytes: info.size, modified_at: info.mtime.toISOString() };
    }).sort((a, b) => b.modified_at.localeCompare(a.modified_at));
    return { inbox: this.inboxDir, count: files.length, files: files.slice(0, 200) };
  }

  async inboxTake(input: { name: string; dest: string }) {
    this.assertWrite();
    mkdirSync(this.inboxDir, { recursive: true });
    const wanted = input.name.normalize("NFC");
    if (basename(wanted) !== wanted || /[:\\/]/.test(wanted)) throw new DocToolError("INVALID_REQUEST", "name chỉ là tên tệp trong hộp, không kèm thư mục.");
    const entry = readdirSync(this.inboxDir, { withFileTypes: true }).find(item => item.isFile() && item.name.normalize("NFC") === wanted);
    if (!entry) throw new DocToolError("FILE_NOT_FOUND", `Trong hộp không có "${wanted}".`, { inbox: this.inboxDir });
    const from = join(this.inboxDir, entry.name), asked = this.destination(input.dest, wanted), out = freePath(asked);
    const sha256 = await fileDigest(from);
    copyFileSync(from, out, constants.COPYFILE_EXCL);
    // Bản trong hộp chỉ được bỏ khi bản mới đã đọc lại và khớp.
    if (await fileDigest(out) !== sha256) throw new DocToolError("COPY_MISMATCH", "Bản chép không khớp bản trong hộp. Bản trong hộp còn nguyên.", { out });
    const warnings = out === asked ? [] : [`${basename(asked)} đã có, ghi thành ${basename(out)}.`];
    try { unlinkSync(from); } catch { warnings.push("Đã chép xong nhưng chưa bỏ được bản trong hộp vì tệp đang mở."); }
    return { path: out, bytes: statSync(out).size, sha256, ...(warnings.length ? { warnings } : {}) };
  }

  async fetchUrl(input: { url: string; dest: string; sha256?: string }, signal?: AbortSignal) {
    this.assertWrite();
    const limit = this.deps.maxBytes ?? FETCH_LIMITS.bytes;
    const timer = AbortSignal.timeout(FETCH_LIMITS.timeoutMs), stop = signal ? AbortSignal.any([signal, timer]) : timer;
    let part: string | undefined;
    try {
      const { response, url } = await openPublicUrl(input.url, stop, this.deps.isAllowedAddress, "identity");
      try {
        const status = response.statusCode ?? 0, type = String(response.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
        if (status !== 200) throw new DocToolError("FETCH_HTTP", `Máy chủ trả HTTP ${status}.`, { status });
        if (Number(response.headers["content-length"] ?? 0) > limit) throw new DocToolError("FETCH_TOO_LARGE", `Tệp lớn hơn ${Math.round(limit / 1e6)} MB.`);
        let name = basename(url.pathname);
        try { name = decodeURIComponent(name); } catch { /* giữ nguyên tên trong địa chỉ */ }
        name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "") || "tai_ve";
        const asked = this.destination(input.dest, name);
        if (RUNNABLE.test(asked) || RUNNABLE.test(name)) throw new DocToolError("FILE_KIND", "Không tải chương trình, script hay tệp có macro.");
        if (/^text\/html|xhtml/.test(type) && !/\.html?$/i.test(asked)) throw new DocToolError("FETCH_GOT_PAGE", "Địa chỉ này trả về trang web, không phải tệp: thường là trang đăng nhập hoặc trang xem trước.", { content_type: type });
        part = `${asked}.${randomBytes(4).toString("hex")}.part`;
        const hash = createHash("sha256");
        let bytes = 0;
        await pipeline(response, new Transform({ transform(chunk: Buffer, _encoding, done) {
          bytes += chunk.length; hash.update(chunk);
          done(bytes > limit ? new DocToolError("FETCH_TOO_LARGE", `Tệp lớn hơn ${Math.round(limit / 1e6)} MB.`) : null, chunk);
        } }), createWriteStream(part, { flags: "wx" }), { signal: stop });
        const sha256 = hash.digest("hex");
        if (input.sha256 && input.sha256.toLowerCase() !== sha256) throw new DocToolError("SHA256_MISMATCH", "Tệp tải về không khớp sha256 đã cho, không giữ lại.", { sha256 });
        const out = freePath(asked);
        renameSync(part, out); part = undefined;
        // Đánh dấu như trình duyệt vẫn làm, để Word và Windows biết tệp này đến từ mạng.
        try { writeFileSync(out + ":Zone.Identifier", "[ZoneTransfer]\r\nZoneId=3\r\n"); } catch { /* ổ không phải NTFS */ }
        return { path: out, bytes, sha256, content_type: type, host: url.host, ...(out === asked ? {} : { warnings: [`${basename(asked)} đã có, ghi thành ${basename(out)}.`] }) };
      } finally { response.destroy(); }
    } catch (error) {
      if (error instanceof DocToolError) throw error;
      if (stop.aborted) throw new DocToolError("FETCH_TIMEOUT", `Tải quá ${FETCH_LIMITS.timeoutMs / 1000} giây hoặc bị dừng.`);
      throw new DocToolError("FETCH_FAILED", String((error as Error)?.message ?? error));
    } finally { if (part && existsSync(part)) unlinkSync(part); }
  }

  async psScript(input: { path: string; args?: string[]; cwd?: string; background?: boolean; timeout_s?: number }) {
    this.assertPrograms();
    const path = this.existing(input.path, [".ps1"]);
    if (isDownloaded(path)) throw new DocToolError("SCRIPT_DOWNLOADED", "Script này tải từ mạng về. Đọc nội dung, rồi người dùng bỏ chặn trong Properties nếu tin nó.");
    let log: string | undefined;
    if (input.background) {
      const dir = longResultDir(this.config);
      mkdirSync(dir, { recursive: true });
      log = join(dir, `ps_${randomBytes(5).toString("hex")}.log`);
    }
    const run = await this.terminal.runScript({ path, args: input.args, cwd: this.files.resolvePath(input.cwd ?? dirname(path)), timeoutS: input.timeout_s, log });
    const warnings = run.warnings.length ? { warnings: run.warnings } : {};
    if ("started" in run && run.started) return { status: "running", ...run.started, log, next: "Đọc log bằng fs_read; dòng [xong] cuối tệp có mã thoát. Dừng: terminal_stop({run_id}).", ...warnings };
    const { code, stdout, stderr, timedOut, error } = run.output as any;
    const ok = code === 0 && !timedOut && !error;
    return { ok, exit_code: code ?? null, stdout, stderr, ...(ok ? {} : {
      error_code: timedOut ? "SCRIPT_TIMEOUT" : code === 87 && /^SYNTAX line/m.test(stderr ?? "") ? "SCRIPT_SYNTAX" : "SCRIPT_FAILED",
      error_message: timedOut ? "Script quá giờ và đã bị dừng." : String(stderr || error || `Script thoát với mã ${code}.`).trim().slice(0, 1_000),
    }), ...warnings };
  }

  async scriptFromFile(input: { path: string; args?: string[]; cwd?: string; timeout_s?: number }, signal?: AbortSignal) {
    this.assertPrograms();
    const file = this.existing(input.path, [".py", ".ps1"]);
    if (extname(file).toLowerCase() === ".ps1") return this.psScript({ ...input, path: file });
    if (isDownloaded(file)) throw new DocToolError("SCRIPT_DOWNLOADED", "Script này tải từ mạng về. Đọc nội dung, rồi người dùng bỏ chặn trong Properties nếu tin nó.");
    const run: any = await runPython({ code: readFileSync(file, "utf8"), file, argv: input.args ?? [], args: input.args, timeoutMs: (input.timeout_s ?? 120) * 1000, cwd: this.files.resolvePath(input.cwd ?? dirname(file)), signal });
    const { code, ...rest } = run;
    return { ok: code === 0, exit_code: code, ...rest, ...(code === 0 ? {} : { error_code: "SCRIPT_FAILED", error_message: String(run.stderr || `Script thoát với mã ${code}.`).trim().slice(-1_000) }) };
  }

  async duplexPlan(input: { path: string; printer?: string; mode?: "auto" | "standard" | "optimal"; copies?: number; test_sheets?: number }) {
    this.assertPrograms(); this.assertWrite();
    return this.printer.plan({ ...input, path: this.existing(input.path, [".pdf"]) });
  }

  async printPass(input: { plan_id: string; pass: number; again?: boolean }) { this.assertPrograms(); return this.printer.pass(input.plan_id, input.pass, input.again); }
  async printerStatus(input: { printer?: string; clear_mine?: boolean }) { this.assertPrograms(); return this.printer.status(input.printer, input.clear_mine); }
}
