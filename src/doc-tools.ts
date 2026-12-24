// Các bước ghép của nhóm tool tài liệu: kiểm đường dẫn, chạy trên bản sao, đếm trang theo Word, trả tệp về chỗ có dấu.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { basename, dirname, extname, join } from "node:path";
import { isOpenAccess } from "./access-mode.js";
import { DocToolError, runDocTool } from "./doc-python.js";
import { missingPath } from "./files.js";
import { safeProcessEnvironment } from "./terminal.js";
import { copyBytes, freePath, WORD_INPUTS, WORD_JOB_LIMITS, wordJobsFor, type JobControl, type WordJobView, type WordStep } from "./word-job.js";
import type { AppConfig } from "./config.js";

type Files = { resolvePath(path: string): string };
/** Paragraphs that open a signature block; the fix never lets it move to another page. */
const SIGNATURE = "^(nơi nhận\\s*:|(tm\\.|kt\\.|tl\\.|tuq\\.|q\\.)\\s|(phó\\s+)?(giám đốc|chủ tịch)(\\s+(hội đồng|htx|hợp tác xã).*)?$|thư ký$|chủ tọa$|chủ toạ$|người (làm đơn|lập|đề nghị)\\b.*$|đại diện (bên|htx|hợp tác xã)|tổ trưởng.*$|trưởng ban.*$)";
/** Formats that hold no macro, so opening one for the user runs nothing. */
const OPENABLE = [".docx", ".doc", ".rtf", ".odt", ".xlsx", ".xls", ".csv", ".ods", ".pptx", ".ppt", ".pdf", ".txt", ".png", ".jpg", ".jpeg", ".webp"];
const APPS: Record<string, string> = {
  word: "winword.exe", excel: "excel.exe", powerpoint: "powerpnt.exe",
  foxit: "C:\\Program Files (x86)\\Foxit Software\\Foxit PDF Editor\\FoxitPDFEditor.exe",
};

export class DocTools {
  constructor(private config: AppConfig, private files: Files) {}

  private get jobs() { return wordJobsFor(this.config); }

  assertPrograms() {
    if (this.config.emergencyStop || !this.config.terminalEnabled) throw new DocToolError("TERMINAL_DISABLED", "Harness đang tắt quyền chạy chương trình.");
    if (!isOpenAccess(this.config)) throw new DocToolError("OPEN_MODE_REQUIRED", "Tool này chỉ chạy ở chế độ mở.");
  }

  private assertWrite() {
    this.assertPrograms();
    if (!this.config.writeEnabled) throw new DocToolError("WRITE_DISABLED", "Harness đang tắt quyền ghi tệp.");
  }

  private source(path: string, kinds: string[]): string {
    const full = this.files.resolvePath(path);
    if (!existsSync(full) || !statSync(full).isFile()) throw new DocToolError("FILE_NOT_FOUND", existsSync(full) ? `Đây là thư mục, không phải tệp: ${full}` : missingPath(full));
    if (!kinds.includes(extname(full).toLowerCase())) throw new DocToolError("FILE_KIND", `Cần tệp ${kinds.join(", ")}: ${basename(full)}`);
    return full;
  }

  private target(path: string, from: string | null, ext: string): string {
    const full = this.files.resolvePath(path);
    if (extname(full).toLowerCase() !== ext) throw new DocToolError("FILE_KIND", `Tệp ra phải có đuôi ${ext}.`);
    if (from && full.toLowerCase() === from.toLowerCase()) throw new DocToolError("OUT_SAME_AS_PATH", "out phải khác path: tệp gốc không bao giờ bị ghi đè.");
    return full;
  }

  private named(asked: string, out: string) {
    return asked.toLowerCase() === out.toLowerCase() ? { out } : { out, warnings: [`${basename(asked)} đã có, ghi thành ${basename(out)}.`] };
  }

  private async pages(ctl: JobControl, paths: string[], max?: number): Promise<number[]> {
    return (await ctl.word([{ do: "each", files: paths.map(from => ({ from })), ...(max ? { max_pages: max } : {}) }])).pages ?? [];
  }

  /** Jobs outlive the call: the caller gets the result if it is quick, or a job_id to ask again. */
  private async settle(view: WordJobView, waitS = 40): Promise<WordJobView> {
    const seen = await this.jobs.status(view.job_id, waitS);
    return seen.status === "queued" || seen.status === "running"
      ? { ...seen, next: `Chưa xong. Gọi office_word_job_status({job_id:'${seen.job_id}', wait_s:40}), đừng chạy lại.` } : seen;
  }

  async wordJob(input: any) {
    this.assertWrite();
    const from = this.source(input.input, WORD_INPUTS);
    const exporting = input.op === "export_pdf";
    const asked = this.target(input.output ?? join(dirname(from), basename(from, extname(from)) + (exporting ? ".pdf" : "_da_sua.docx")), from, exporting ? ".pdf" : ".docx");
    const steps: WordStep[] = exporting ? [] : input.steps ?? [];
    if (!exporting && !steps.length) throw new DocToolError("STEPS_REQUIRED", "run_steps cần steps, ví dụ ['accept_revisions','update_fields'].");
    const view = this.jobs.start(exporting ? "export_pdf" : "run_steps", input.timeout_s, async ctl => {
      const src = ctl.take(from), made = join(ctl.dir, exporting ? "out.pdf" : "out.docx");
      const list = [...steps.map((name: any) => ({ do: String(name) })), { do: exporting ? "export_pdf" : "save_docx", to: made }];
      let engine = "word", data: any = {}, built = made;
      try { data = await ctl.word(list, src); }
      catch (error) {
        if (!exporting || !(error instanceof DocToolError) || error.code !== "WORD_UNAVAILABLE") throw error;
        built = await this.jobs.libreOfficePdf(ctl, src); engine = "libreoffice";
      }
      ctl.step("Copy");
      const page_count = exporting ? (await ctl.python("pdf_info", { paths: [built] })).pages[0] : data.wordPages;
      const named = this.named(asked, ctl.give(built, asked));
      return { ...named, output: named.out, page_count, engine };
    });
    return this.settle(view, input.wait_s ?? 40);
  }

  /** PDF of exactly these DOCX bytes, made by Word for the release gate; the same bytes are exported once. */
  async adminPdf(path: string, dir: string): Promise<string> {
    this.assertWrite();
    const from = this.source(path, [".docx"]), sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
    const want = sha(from), out = join(dir, want + ".pdf");
    if (existsSync(out)) return out;
    const view = await this.settle(this.jobs.start("export_pdf", undefined, async ctl => {
      const src = ctl.take(from), made = join(ctl.dir, "out.pdf");
      if (sha(src) !== want) throw new DocToolError("FILE_CHANGED", "Tệp DOCX vừa bị sửa trong lúc xuất PDF. Gọi lại.");
      await ctl.word([{ do: "export_pdf", to: made }], src);
      return { output: ctl.give(made, out) };
    }));
    if (view.status === "done") return String((view as any).output);
    if (view.status === "failed" || view.status === "killed") throw new DocToolError(String(view.error_code), String(view.error_message), { job_id: view.job_id });
    throw new DocToolError("PDF_EXPORT_RUNNING", "Word còn đang xuất PDF. Chờ job xong rồi gọi lại đúng lệnh này.", { job_id: view.job_id, next: view.next });
  }

  async jobStatus(id: string, waitS?: number) { return this.settle(await this.jobs.status(id), waitS ?? 0); }
  async killJob(id: string) { this.assertPrograms(); return this.jobs.kill(id); }

  /** replace, fill_signature, keep_together: one edit on a copy, then Word counts pages before and after. */
  async edit(action: string, input: any) {
    this.assertWrite();
    const { path, out, count_pages = true, ...rest } = input;
    const from = this.source(path, [".docx"]), asked = this.target(out, from, ".docx");
    return this.settle(this.jobs.start(action, undefined, async ctl => {
      const src = ctl.take(from), made = join(ctl.dir, "out.docx");
      ctl.step("Edit");
      const { out: _out, ...report } = await ctl.python(action, { ...rest, path: src, out: made });
      const pages = count_pages ? await this.pages(ctl, [src, made]) : [];
      return { ...report, ...(count_pages ? { pages_before: pages[0], pages_after: pages[1] } : {}), ...this.named(asked, ctl.give(made, asked)) };
    }));
  }

  /** 0.36.0: bản đối chiếu (gạch đỏ, tô vàng, chú thích lý do), bản sạch và bảng tổng hợp; chặn gạch quá tay. */
  async doiChieu(input: any) {
    this.assertWrite();
    const from = this.source(input.path, [".docx"]);
    const stem = from.replace(/\.docx$/i, "");
    const asked = this.target(input.out_doi_chieu ?? `${stem}_doi_chieu.docx`, from, ".docx");
    const askedClean = this.target(input.out_ban_sach ?? `${stem}_ban_sach.docx`, from, ".docx");
    const askedTable = this.target(input.out_bang ?? `${stem}_bang_tong_hop.docx`, from, ".docx");
    return this.settle(this.jobs.start("docx_doi_chieu", undefined, async ctl => {
      const src = ctl.take(from), a = join(ctl.dir, "doi_chieu.docx"), b = join(ctl.dir, "ban_sach.docx"), c = join(ctl.dir, "bang.docx");
      ctl.step("Edit");
      const { out: _o, out_sach: _s, out_bang: _b, ...report } = await ctl.python("docx_doi_chieu", { path: src, out: a, out_sach: b, out_bang: c, sua_list: input.sua_list, tieu_de: input.tieu_de });
      const pages = input.count_pages ? await this.pages(ctl, [src, b]) : [];
      const outA = ctl.give(a, asked), outB = ctl.give(b, askedClean), outC = ctl.give(c, askedTable);
      return { ...report, out_doi_chieu: outA, out_ban_sach: outB, out_bang: outC, ...(input.count_pages ? { pages_before: pages[0], pages_after: pages[1] } : {}) };
    }));
  }

  async fitPages(input: any) {
    this.assertWrite();
    const from = this.source(input.path, [".docx"]), asked = this.target(input.out, from, ".docx");
    return this.settle(this.jobs.start("docx_fit_pages", input.timeout_s ?? 180, async ctl => {
      const src = ctl.take(from);
      ctl.step("Edit");
      const { candidates, body_font_pt } = await ctl.python("docx_fit_candidates", { path: src, work_dir: ctl.dir, steps: input.steps, min_font_pt: input.min_font_pt });
      const tries = [{ path: src, step: "none", label: "giữ nguyên", font_pt: body_font_pt }, ...candidates];
      const pages = await this.pages(ctl, tries.map((c: any) => c.path), input.max_pages);
      const hit = pages.findIndex(n => n <= input.max_pages);
      if (hit < 0) throw new DocToolError("FIT_IMPOSSIBLE", `Không về được ${input.max_pages} trang trong mức NĐ 30; ít nhất là ${Math.min(...pages)} trang. Chưa ghi tệp nào.`, { pages_before: pages[0], min_pages: Math.min(...pages) });
      const { path: best, ...used } = tries[hit];
      return { pages_before: pages[0], pages_after: pages[hit], used, ...this.named(asked, ctl.give(best, asked)) };
    }));
  }

  async mailMerge(input: any) {
    this.assertWrite();
    const from = this.source(input.template, [".docx"]), dir = this.files.resolvePath(input.out_dir);
    const csv = input.csv ? this.source(input.csv, [".csv"]) : undefined;
    const stem = basename(from, ".docx");
    return this.settle(this.jobs.start("docx_mail_merge", input.timeout_s ?? 300, async ctl => {
      ctl.step("Merge");
      const report = await ctl.python("docx_mail_merge", { template: ctl.take(from), out_dir: dir, rows: input.rows, csv, name_pattern: input.name_pattern ?? `${stem} {{stt}}` });
      if (!input.combined_pdf) return report;
      const parts = report.files.map((file: any, i: number) => ({ from: ctl.take(file.path ?? file, "m" + i), to: join(ctl.dir, `p${i}.pdf`) }));
      const pages = (await ctl.word([{ do: "each", files: parts }])).pages;
      ctl.step("Combine");
      const { page_count } = await ctl.python("pdf_merge", { paths: parts.map((p: any) => p.to), out: join(ctl.dir, "all.pdf") });
      return { ...report, pages_each: pages, combined_pdf: ctl.give(join(ctl.dir, "all.pdf"), join(dir, stem + " (ghep).pdf")), combined_pages: page_count };
    }));
  }

  async fixRunts(input: any) {
    if (input.check_only) return this.checkRunts(input.path, input);
    if (!input.out) throw new DocToolError("OUT_REQUIRED", "Cần out (tệp ghi ra), hoặc check_only:true để chỉ kiểm.");
    this.assertWrite();
    const from = this.source(input.path, [".docx"]), asked = this.target(input.out, from, ".docx");
    return this.settle(this.jobs.start("office_fix_runts", input.timeout_s ?? 180, async ctl => {
      const src = ctl.take(from), made = join(ctl.dir, "out.docx"), pdf = join(ctl.dir, "out.pdf"), show = input.render_pages !== false;
      const step = { do: "fix_runts", min_words: input.min_words ?? 3, min_ratio: input.min_ratio ?? 0.25, max_condense_pt: input.max_condense_pt ?? 0.3,
        all: input.scope === "all", widow_orphan: input.widow_orphan !== false, sign: Buffer.from(SIGNATURE, "utf8").toString("base64") };
      const { runts } = await ctl.word([step, { do: "save_docx", to: made }, ...(show ? [{ do: "export_pdf", to: pdf }] : [])], src);
      const [before, after] = (await ctl.python("docx_info", { paths: [src, made] })).files;
      if (after.shapes < before.shapes) throw new DocToolError("SHAPES_LOST", "Word làm mất đường kẻ hoặc hình khi lưu. Chưa ghi tệp nào.", { shapes_before: before.shapes, shapes_after: after.shapes });
      const changed = [...new Set<number>(runts.fixed.map((f: any) => f.page))].slice(0, 4);
      const seen = show && changed.length ? await ctl.python("pdf_pages_view", { path: pdf, pages: changed, dpi: 100, max_width: 900 }) : null;
      return { ...runts, shapes_before: before.shapes, shapes_after: after.shapes, ...this.named(asked, ctl.give(made, asked)), ...(seen ? { images: seen.images } : {}) };
    }));
  }

  /** Paragraphs whose last line holds fewer than min_words words (chữ mồ côi), measured by Word; changes nothing. */
  async checkRunts(path: string, input: any = {}) {
    this.assertPrograms();
    const from = this.source(path, [".docx"]), min = input.min_words ?? 3;
    return this.settle(this.jobs.start("office_check_runts", input.timeout_s ?? 180, async ctl => {
      const step = { do: "fix_runts", check_only: true, min_words: min, min_ratio: input.min_ratio ?? 0.25, max_condense_pt: 0,
        all: input.scope === "all", widow_orphan: false, sign: Buffer.from(SIGNATURE, "utf8").toString("base64") };
      const { runts } = await ctl.word([step], ctl.take(from));
      const found: any[] = runts.needs_review ?? [];
      return { checked: runts.checked, pages: runts.pages_before, runts: found.filter(r => r.last_line_words < min), short_lines: found.filter(r => r.last_line_words >= min) };
    }));
  }

  /** checkRunts for the release gate: waits for Word and fails closed. */
  async adminRunts(path: string): Promise<{ runts: any[]; short_lines: any[] }> {
    const view: any = await this.checkRunts(path);
    if (view.status === "done") return view;
    if (view.status === "failed" || view.status === "killed") throw new DocToolError(String(view.error_code), String(view.error_message), { job_id: view.job_id });
    throw new DocToolError("RUNT_CHECK_RUNNING", "Word còn đang kiểm chữ mồ côi. Chờ job xong rồi gọi lại đúng lệnh này.", { job_id: view.job_id, next: view.next });
  }

  async viewPages(action: "pdf_pages_view" | "pdf_contact_sheet", input: any, signal?: AbortSignal) {
    const path = this.source(input.path, [".pdf"]);
    return runDocTool(action, { ...input, path }, { signal, timeoutMs: 50_000 });
  }

  async openForUser(input: any) {
    this.assertPrograms();
    const from = this.source(input.path, OPENABLE);
    let opened = from, unblocked = false;
    if (existsSync(from + ":Zone.Identifier")) {
      // A downloaded file opens in Protected View, which hangs on this machine. The copy is the user's from here on: never cleaned.
      const dir = join(this.jobs.options.tempDir, "open", randomBytes(4).toString("hex"));
      mkdirSync(dir, { recursive: true });
      opened = freePath(join(dir, basename(from)));
      copyBytes(from, opened, "wx");
      unblocked = true;
    }
    const script = "[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false; $f=$env:NHD_OPEN_FILE; "
      + "if($env:NHD_OPEN_APP){Start-Process -FilePath $env:NHD_OPEN_APP -ArgumentList ('\"'+$f+'\"')}else{Invoke-Item -LiteralPath $f}; "
      + "$n=[IO.Path]::GetFileNameWithoutExtension($f); for($i=0;$i -lt 30;$i++){Start-Sleep -Milliseconds 400; $w=Get-Process|Where-Object{$_.MainWindowTitle -and $_.MainWindowTitle.Contains($n)}|Select-Object -First 1; if($w){$w.MainWindowTitle;break}}";
    const window = await new Promise<string>((done, fail) => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 25_000, env: { ...safeProcessEnvironment(), NHD_OPEN_FILE: opened, NHD_OPEN_APP: input.app ? APPS[input.app] : "" } },
      (error, stdout, stderr) => error ? fail(new DocToolError("OPEN_FAILED", String(stderr || error.message).trim().slice(0, 300))) : done(stdout.trim())));
    return { path: from, opened_path: opened, unblocked_copy: unblocked, window: window || null,
      ...(window ? {} : { warnings: ["Đã gọi mở nhưng sau 12 giây chưa thấy cửa sổ mang tên tệp."] }) };
  }
}

export const DOC_WAIT_S = WORD_JOB_LIMITS.maxWaitS;
