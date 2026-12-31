// In 2 mặt trên máy in 1 mặt. Luật của máy Canon LBP2900 (kiểm 14/12/2026): ở lượt 2 máy kéo trước tiên
// tờ in sau cùng của lượt 1, và driver bỏ qua trang trắng nên trang trắng làm lệch cả xấp.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { DocToolError, runDocTool } from "./doc-python.js";
import { safeProcessEnvironment } from "./terminal.js";

export const DUPLEX_PRINTER = "Canon LBP2900";
const FOXIT = "C:\\Program Files (x86)\\Foxit Software\\Foxit PDF Editor\\FoxitPDFEditor.exe";

export type DuplexMode = "auto" | "standard" | "optimal";
export type DuplexPass = { pass: number; side: "front" | "back" | "last" | "single"; pages: number[] };
type PlanPass = DuplexPass & { sheets: number; file: string; sha256: string; state: "ready" | "sending" | "sent" | "unsure"; job_id?: number; sent_at?: string };
type Plan = { plan_id: string; created_at: string; source: string; printer: string; mode: string; copies: number; page_count: number; passes: PlanPass[]; instructions: Record<string, string> };
export type RunPrinter = (request: Record<string, unknown>) => Promise<any>;

const range = (from: number, to: number, step: number) => {
  const out: number[] = [];
  for (let n = from; step > 0 ? n <= to : n >= to; n += step) out.push(n);
  return out;
};
const times = (pages: number[], copies: number) => Array.from({ length: copies }, () => pages).flat();

/** Which page goes on which pass. Pure, so the paper order can be checked without a printer. */
export function duplexPasses(n: number, mode: DuplexMode = "auto", copies = 1): { mode: "single" | "even" | "standard" | "optimal"; sheets: number; passes: DuplexPass[] } {
  const sheets = Math.ceil(n / 2) * copies;
  if (n === 1) return { mode: "single", sheets, passes: [{ pass: 1, side: "single", pages: times([1], copies) }] };
  if (n % 2 === 0) return { mode: "even", sheets, passes: [
    { pass: 1, side: "front", pages: times(range(1, n - 1, 2), copies) }, { pass: 2, side: "back", pages: times(range(n, 2, -2), copies) }] };
  const fronts = times(range(1, n - 2, 2), copies), back: DuplexPass = { pass: 2, side: "back", pages: times(range(n - 1, 2, -2), copies) };
  if (mode === "standard") return { mode, sheets, passes: [{ pass: 1, side: "front", pages: fronts }, back, { pass: 3, side: "last", pages: times([n], copies) }] };
  // Trang cuối in trước nên nằm đáy xấp; lượt 2 hết trang trước khi kéo tới nó.
  return { mode: "optimal", sheets, passes: [{ pass: 1, side: "front", pages: [...times([n], copies), ...fronts] }, back] };
}

function instructionsFor(n: number, mode: string, copies: number, passes: DuplexPass[]): Record<string, string> {
  const backs = passes.find(p => p.side === "back")?.pages.length ?? 0;
  const collate = copies > 1 ? ` Có ${copies} bản nằm nối tiếp nhau trong xấp, in xong thì tách ra.` : "";
  if (mode === "single") return { truoc_luot_1: `In 1 mặt, cần ${copies} tờ. Văn bản 1 trang thì gom lại in sau cùng.` };
  const flip = "Lấy cả xấp vừa in ra, giữ nguyên úp, không xoay, đặt lại vào khay.";
  if (mode === "even") return { truoc_luot_1: `Đặt đủ ${backs} tờ giấy trắng vào khay.`, truoc_luot_2: `${flip} Xong thì báo để in mặt sau.`, xong: `Xấp đã đủ 2 mặt.${collate}` };
  if (mode === "optimal") return {
    truoc_luot_1: `Đặt đủ ${backs + copies} tờ giấy trắng vào khay. Trang cuối (trang ${n}) in ra trước, nằm dưới đáy xấp, không cần rút ra.`,
    truoc_luot_2: `${flip} Xong thì báo để in mặt sau.`,
    xong: copies === 1 ? `Tờ cuối còn trong khay, nhặt đặt xuống cuối xấp.` : `${copies} tờ trang cuối còn trong khay, nhặt ra đặt vào cuối mỗi bản.${collate}`,
  };
  return {
    truoc_luot_1: `Đặt đủ ${backs} tờ giấy trắng vào khay.`,
    truoc_luot_2: `Bỏ hết giấy trắng khỏi khay. Đặt lại đúng ${backs} tờ đã in, giữ nguyên úp, không xoay. Xong thì báo để in mặt sau.`,
    truoc_luot_3: `Lấy xấp đã in ra, đặt ${copies} tờ giấy trắng vào khay để in trang ${n}.`,
    xong: `Đặt trang ${n} xuống cuối ${copies > 1 ? "mỗi bản" : "xấp"}.${collate}`,
  };
}

const NAMES = { front: "mat_truoc", back: "mat_sau", last: "trang_cuoi", single: "in_1_mat" } as const;
const digest = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

const MESSAGES: Record<string, string> = {
  PRINTER_NOT_FOUND: "Không có máy in tên này.",
  PRINTER_OFFLINE: "Máy in đang tắt hoặc mất kết nối. Chưa gửi lệnh in nào.",
  PRINTER_PAUSED: "Hàng in đang tạm dừng. Chưa gửi lệnh in nào.",
  PRINTER_BUSY: "Máy in còn lệnh đang chờ. Chưa gửi lệnh mới để giấy không bị trộn.",
  PRINT_APP_MISSING: "Không thấy Foxit PDF Editor để in.",
  PRINT_NOT_QUEUED: "Đã gọi Foxit in nhưng không thấy lệnh vào hàng chờ. Chưa chắc đã in hay chưa: hỏi người dùng xem khay giấy ra, chỉ in lại bằng again:true.",
};

const defaultPrinter: RunPrinter = request => new Promise((done, fail) => execFile("powershell.exe",
  ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", resolve(process.cwd(), "office", "printer.ps1")],
  { windowsHide: true, timeout: 70_000, env: { ...safeProcessEnvironment(), NHD_PRINT_REQUEST: JSON.stringify(request) } },
  (error, stdout, stderr) => {
    try { done(JSON.parse(String(stdout))); }
    catch { fail(new DocToolError("PRINTER_FAILED", String(stderr || error?.message || "Không đọc được trạng thái máy in.").trim().slice(0, 300))); }
  }));

export class DuplexPrinter {
  private readonly busy = new Set<string>();
  constructor(private readonly dataDir: string, private readonly run: RunPrinter = defaultPrinter, private readonly python?: string, private readonly where: () => string = () => "") {}

  private get dir() { return join(this.dataDir, "print-plans"); }

  private save(plan: Plan) {
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, plan.plan_id + ".json");
    writeFileSync(path + ".tmp", JSON.stringify(plan, null, 1), "utf8");
    renameSync(path + ".tmp", path);
  }

  private load(id: string): Plan {
    const path = join(this.dir, id + ".json");
    if (!/^p[0-9a-f]{10}$/.test(id) || !existsSync(path)) throw new DocToolError("PLAN_NOT_FOUND", `Không có kế hoạch in ${id}.`);
    return JSON.parse(readFileSync(path, "utf8"));
  }

  private async ask(request: Record<string, unknown>) {
    const { ok, error_code, detail, ...rest } = await this.run(request);
    if (!ok) throw new DocToolError(error_code ?? "PRINTER_FAILED", (MESSAGES[error_code] ?? detail ?? "Máy in báo lỗi.") + this.elsewhere(error_code), rest);
    return rest;
  }

  /** Máy in vắng mặt thường là do hỏi nhầm máy, không phải do driver. */
  private elsewhere(code?: string) {
    const here = this.where();
    return here && (code === "PRINTER_OFFLINE" || code === "PRINTER_NOT_FOUND") ? ` Vừa hỏi trên ${here}. Hỏi người dùng máy in đang cắm ở máy nào, cắm ở máy khác thì in bằng connector của máy đó. Đừng cài lại driver khi chưa rõ.` : "";
  }

  async plan(input: { path: string; printer?: string; mode?: DuplexMode; copies?: number; test_sheets?: number }) {
    const copies = input.test_sheets ? 1 : input.copies ?? 1;
    const scan = await runDocTool("print_scan", { path: input.path }, { python: this.python });
    const blank: number[] = scan.blank_pages, warnings: string[] = [];
    let n: number = scan.page_count;
    while (n && blank.includes(n)) n--;
    if (!n) throw new DocToolError("BLANK_PAGES", "Mọi trang đều trắng.", { blank_pages: blank, page_count: scan.page_count });
    const middle = blank.filter(page => page < n);
    if (middle.length) throw new DocToolError("BLANK_PAGES", `Trang trắng giữa tài liệu: ${middle.join(", ")}. Máy in bỏ qua trang trắng nên mặt sau sẽ lệch. Bỏ các trang này rồi lập lại kế hoạch.`, { blank_pages: middle, page_count: scan.page_count });
    if (n < scan.page_count) warnings.push(`Bỏ ${scan.page_count - n} trang trắng ở cuối.`);
    if (input.test_sheets) n = Math.min(n, input.test_sheets * 2);
    const { mode, sheets, passes } = duplexPasses(n, input.mode, copies);
    if (mode === "optimal") warnings.push("Cách tối ưu cho số trang lẻ chưa được thử trên giấy thật: nên in thử một tài liệu ngắn trước.");

    const stem = (input.test_sheets ? "thu_" : "") + basename(input.path).replace(/\.pdf$/i, "").slice(0, 100).trim();
    let out = join(dirname(input.path), "in_2_mat", stem);
    for (let i = 2; existsSync(out); i++) out = join(dirname(input.path), "in_2_mat", `${stem}_v${i}`);
    const files = passes.map(p => join(out, `L${p.pass}_${NAMES[p.side]}_${p.pages.length}to.pdf`));
    await runDocTool("print_split", { path: input.path, parts: passes.map((p, i) => ({ out: files[i], pages: p.pages })) }, { python: this.python });

    const plan: Plan = {
      plan_id: "p" + randomBytes(5).toString("hex"), created_at: new Date().toISOString(), source: input.path, printer: input.printer ?? DUPLEX_PRINTER, mode, copies, page_count: n,
      passes: passes.map((p, i) => ({ ...p, sheets: p.pages.length, file: files[i], sha256: digest(files[i]), state: "ready" as const })),
      instructions: instructionsFor(n, mode, copies, passes),
    };
    this.save(plan);
    return { plan_id: plan.plan_id, printer: plan.printer, mode, page_count: n, copies, paper_sheets: sheets,
      passes: plan.passes.map(({ pass, side, pages, sheets, file }) => ({ pass, side, pages, sheets, file })), instructions: plan.instructions, ...(warnings.length ? { warnings } : {}) };
  }

  async pass(id: string, number: number, again = false) {
    // Một lượt in hai lần là hỏng cả xấp, nên hai lời gọi cùng lúc không được cùng đi qua.
    if (this.busy.size) throw new DocToolError("PRINTER_BUSY", "Đang gửi một lượt in khác.");
    this.busy.add(id);
    try {
      const plan = this.load(id), pass = plan.passes.find(p => p.pass === number);
      if (!pass) throw new DocToolError("PASS_NOT_FOUND", `Kế hoạch này chỉ có ${plan.passes.length} lượt.`);
      const missing = plan.passes.find(p => p.pass < number && p.state !== "sent");
      if (missing) throw new DocToolError("PASS_ORDER", `Lượt ${missing.pass} chưa in xong, chưa in được lượt ${number}.`);
      if (pass.state !== "ready" && !again) throw new DocToolError("PASS_ALREADY_SENT", pass.state === "sent"
        ? `Lượt ${number} đã gửi lúc ${pass.sent_at}. In lại phải có again:true.` : `Lượt ${number} đã gọi in nhưng không chắc đã ra giấy. Hỏi người dùng xem khay, in lại phải có again:true.`);
      if (!existsSync(pass.file) || digest(pass.file) !== pass.sha256) throw new DocToolError("PASS_FILE_CHANGED", "Tệp của lượt này đã đổi hoặc mất. Lập lại kế hoạch.");
      const before = pass.state;
      // Ghi trước khi gửi: nếu harness tắt giữa chừng thì lượt này không bị in lặp.
      pass.state = "sending"; pass.sent_at = new Date().toISOString();
      this.save(plan);
      try {
        const sent = await this.ask({ op: "print", printer: plan.printer, file: pass.file, app: FOXIT, wait_s: 40 });
        pass.state = "sent"; pass.job_id = sent.job_id;
      } catch (error) {
        const nothingSent = error instanceof DocToolError && ["PRINTER_NOT_FOUND", "PRINTER_OFFLINE", "PRINTER_PAUSED", "PRINTER_BUSY", "PRINT_APP_MISSING"].includes(error.code);
        pass.state = nothingSent ? before : "unsure";
        this.save(plan);
        throw error;
      }
      this.save(plan);
      const next = plan.passes.find(p => p.pass === number + 1);
      return { plan_id: id, pass: number, sheets: pass.sheets, job_id: pass.job_id, printer: plan.printer,
        tell_user: next ? plan.instructions[`truoc_luot_${next.pass}`] : plan.instructions.xong ?? "In xong.",
        ...(next ? { next: `Chờ người dùng báo đã đặt lại giấy rồi mới gọi print_pass({plan_id:'${id}', pass:${next.pass}}).` } : {}) };
    } finally { this.busy.delete(id); }
  }

  async status(printer: string = DUPLEX_PRINTER, clearMine = false) {
    const state = clearMine ? await this.ask({ op: "clear", printer, jobs: this.mine(printer) }) : await this.ask({ op: "status", printer });
    return { ...state, waiting: state.jobs.length, failed: state.jobs.filter((job: any) => job.failed).length };
  }

  /** Only jobs this harness recorded; the script also matches the file name because Windows reuses job ids. */
  private mine(printer: string) {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir).filter(name => /^p[0-9a-f]{10}\.json$/.test(name)).flatMap(name => {
      const plan: Plan = JSON.parse(readFileSync(join(this.dir, name), "utf8"));
      return plan.printer === printer ? plan.passes.filter(p => p.job_id !== undefined).map(p => ({ id: p.job_id, stem: basename(p.file, ".pdf") })) : [];
    });
  }
}
