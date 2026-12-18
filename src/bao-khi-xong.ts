// Báo khi xong (0.39.0): việc nền chạy xong thì harness tự dán một tin vào khung chat của AI đã giao việc
// (ChatGPT web hoặc chat dự án Claude trên Chrome), để AI không phải gọi code_job_wait / xem trạng thái hết lượt này đến lượt khác.
// Đường truyền MCP cắt một lượt gọi ở khoảng 60-85 giây, nên không thể chờ lâu trong một lượt: phải "đẩy" tin vào chat.
// Sổ theo dõi nằm ở cấp module (mỗi kết nối MCP có McpServer riêng) và được ghi ra tệp để sống qua lần khởi động lại.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { codeJobStatus } from "./code-job.js";

export type BaoKenh = "chatgpt" | "claude";
export type BaoTrangThai = "cho" | "da_bao" | "loi_bao" | "da_huy";
/** Gọi một tool harness, trả giá trị đã rút (structuredContent), lỗi thì ném. */
export type BaoCall = (name: string, args: Record<string, unknown>) => Promise<any>;

export type BaoWatch = {
  ma: string; task: string; kenh: BaoKenh; trang_thai: BaoTrangThai; dang_ky: string;
  job_id?: string; tep?: string; khi_co?: string; doc?: string; loi_nhan?: string;
  url?: string; tab_id?: number; browser?: string; het_gio: string;
  ket_qua?: string; gui_luc?: string; loi?: string; tin?: string;
};

export type BaoInput = {
  job_id?: string; tep?: string; khi_co?: string; kenh?: BaoKenh; url?: string; doc?: string;
  task?: string; het_gio_phut?: number; loi_nhan?: string;
};

export const BAO_LIMITS = { tickMs: 10_000, waitIdleMs: 10 * 60_000, defaultHours: 3, maxHours: 12, kept: 50, maxText: 900, maxWatching: 10 } as const;

const CHATGPT_CHAT = /^https:\/\/chatgpt\.com\/(?:g\/[^/]+\/)?c\/[\w-]+/;
const CLAUDE = /^https:\/\/claude\.ai\//;
const STOP = /^(stop|dừng)\b|stop (streaming|generating|response)|dừng (tạo|trả lời)/i;
// 0.39.2: chỉ nhận đúng tên nút Gửi; "Gửi phản hồi" (góp ý) và nút có chữ "gửi tin" trong nội dung tin cũ đã bị bấm nhầm.
const SEND = /^(send|send prompt|send message|gửi|gửi tin nhắn)$/i;
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const plainUrl = (url: string) => url.replace(/[?#].*$/, "").replace(/\/$/, "");
const label = (c: any) => String(c?.name || c?.text || "").trim();
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;

type Deps = { dataDir: string; call: BaoCall; now?: () => Date; sleepMs?: (ms: number) => Promise<void>; jobStatus?: typeof codeJobStatus };

/** Một bộ theo dõi cho cả tiến trình. setCall thay đường gọi tool khi có kết nối MCP mới. */
export class BaoKhiXong {
  private watches: BaoWatch[] = [];
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  constructor(private deps: Deps) { this.load(); }

  setCall(call: BaoCall) { this.deps.call = call; }
  private now() { return this.deps.now ? this.deps.now() : new Date(); }
  private wait(ms: number) { return this.deps.sleepMs ? this.deps.sleepMs(ms) : sleep(ms); }
  private file() { return join(this.deps.dataDir, "bao-khi-xong.json"); }

  private load() {
    try { const saved = JSON.parse(readFileSync(this.file(), "utf8")); if (Array.isArray(saved)) this.watches = saved; } catch { /* chưa có sổ */ }
    if (this.watches.some(w => w.trang_thai === "cho")) this.start();
  }

  private save() {
    const done = this.watches.filter(w => w.trang_thai !== "cho");
    const drop = new Set(done.slice(0, Math.max(0, done.length - BAO_LIMITS.kept)));
    this.watches = this.watches.filter(w => !drop.has(w));
    try {
      mkdirSync(this.deps.dataDir, { recursive: true });
      const temp = this.file() + ".tmp";
      writeFileSync(temp, JSON.stringify(this.watches, null, 1), "utf8");
      renameSync(temp, this.file());
    } catch { /* vẫn còn trong bộ nhớ */ }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, BAO_LIMITS.tickMs);
    this.timer.unref?.();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  list() {
    return { dang_cho: this.watches.filter(w => w.trang_thai === "cho").length,
      bao: [...this.watches].reverse().slice(0, 20).map(({ tin: _t, ...w }) => w) };
  }

  cancel(ma: string) {
    const w = this.watches.find(x => x.ma === ma);
    if (!w) throw new Error(`Không có lệnh báo ${ma}. Xem op bao_ds.`);
    if (w.trang_thai === "cho") { w.trang_thai = "da_huy"; this.save(); }
    return { ma, trang_thai: w.trang_thai };
  }

  /** Đăng ký: tìm luôn tab chat để báo, vì lúc này AI giao việc đang trả lời trong đúng tab đó. */
  async register(input: BaoInput) {
    const kenh: BaoKenh = input.kenh ?? "chatgpt";
    if (kenh !== "chatgpt" && kenh !== "claude") throw new Error("kenh là 'chatgpt' hoặc 'claude'.");
    if (!input.job_id === !input.tep) throw new Error("Cần đúng một trong hai: job_id (việc nền code_job) hoặc tep + khi_co (tệp trạng thái của script).");
    if (input.tep && !input.khi_co) throw new Error("tep cần khi_co: biểu thức chính quy, khớp thì coi là xong, ví dụ '^Trạng thái: *(xong|loi|chua_xong)'.");
    let pattern: RegExp | undefined;
    if (input.khi_co) { try { pattern = new RegExp(input.khi_co, "m"); } catch (e) { throw new Error(`khi_co không phải biểu thức chính quy: ${(e as Error).message}`); } }
    if (this.watches.filter(w => w.trang_thai === "cho").length >= BAO_LIMITS.maxWatching) throw new Error(`Đang theo dõi ${BAO_LIMITS.maxWatching} việc, hủy bớt (op bao_huy).`);
    const hours = Math.min(BAO_LIMITS.maxHours, Math.max(1 / 60, (input.het_gio_phut ?? BAO_LIMITS.defaultHours * 60) / 60));
    const now = this.now();
    let task = input.task?.trim() || "";
    if (input.job_id) {
      const job: any = await (this.deps.jobStatus ?? codeJobStatus)(this.deps.dataDir, input.job_id);
      task ||= job.task;
      if (job.trang_thai !== "dang_chay")
        return { da_xong_san: true, trang_thai: job.trang_thai, note: `Việc đã ${job.trang_thai} rồi, không cần báo. Đọc ngay: code_job_wait({job_id:"${input.job_id}"}).` };
    }
    if (input.tep) {
      // Tệp đã khớp sẵn từ lượt trước thì chỉ tính khi tệp được ghi lại sau lúc đăng ký.
      try { statSync(input.tep); } catch { /* script có thể tạo tệp sau */ }
    }
    const target = await this.resolveTarget(kenh, input.url);
    const w: BaoWatch = {
      ma: "bao_" + randomBytes(4).toString("hex"), task: (task || "việc nền").slice(0, 120), kenh, trang_thai: "cho", dang_ky: now.toISOString(),
      ...(input.job_id ? { job_id: input.job_id } : { tep: input.tep, khi_co: pattern!.source }),
      ...(input.doc ? { doc: input.doc.slice(0, 300) } : {}), ...(input.loi_nhan ? { loi_nhan: input.loi_nhan.slice(0, 500) } : {}),
      ...target, het_gio: new Date(now.getTime() + hours * 3_600_000).toISOString(),
    };
    this.watches.push(w);
    this.save();
    this.start();
    return { ma: w.ma, kenh, url: w.url, tab_id: w.tab_id, het_gio: w.het_gio,
      note: "Đã đăng ký. Kết thúc lượt trả lời bây giờ, KHÔNG gọi code_job_wait/xem trạng thái nữa: khi xong harness sẽ tự dán tin \"[Harness báo] …\" vào chat này, lúc đó mới đọc kết quả." };
  }

  private async tabs(): Promise<any[]> {
    const listed = await this.deps.call("coc_coc_tab", { action: "list" });
    return Array.isArray(listed?.tabs) ? listed.tabs : [];
  }

  private async controls(tabId: number, query: string): Promise<any[]> {
    const r = await this.deps.call("coc_coc_inspect", { op: "inspect", tab_id: tabId, query, limit: 200 });
    return Array.isArray(r?.controls) ? r.controls : [];
  }

  private async busyGenerating(tabId: number) {
    return (await this.controls(tabId, "button")).some(c => STOP.test(label(c)));
  }

  private async resolveTarget(kenh: BaoKenh, url?: string): Promise<Pick<BaoWatch, "url" | "tab_id" | "browser">> {
    const tabs = await this.tabs();
    if (url) {
      if (!/^https:\/\//.test(url)) throw new Error("url phải là https://…");
      if (kenh === "chatgpt" && !/^https:\/\/chatgpt\.com\//.test(url)) throw new Error("kenh chatgpt cần url chatgpt.com/c/… của đúng cuộc trò chuyện.");
      if (kenh === "claude" && !CLAUDE.test(url)) throw new Error("kenh claude cần url claude.ai (chat dự án hoặc cuộc trò chuyện).");
      const tab = tabs.find(t => typeof t.url === "string" && plainUrl(t.url) === plainUrl(url));
      return { url, ...(tab ? { tab_id: tab.tabId, browser: tab.browserId } : {}) };
    }
    if (kenh === "claude") throw new Error("kenh claude cần url: chat dự án Claude, ví dụ https://claude.ai/code/project/<mã dự án>.");
    const chats = tabs.filter(t => typeof t.url === "string" && CHATGPT_CHAT.test(t.url));
    if (!chats.length) throw new Error("Không thấy tab ChatGPT web (chatgpt.com/c/…) trong Chrome. App ChatGPT/Codex không nhận tin tự động được: dùng kenh 'claude' với url, hoặc truyền url cuộc trò chuyện ChatGPT.");
    let pick = chats.length === 1 ? chats[0] : undefined;
    if (!pick) {
      const streaming: any[] = [];
      for (const t of chats) { try { if (await this.busyGenerating(t.tabId)) streaming.push(t); } catch { /* tab ngủ */ } }
      if (streaming.length === 1) pick = streaming[0];
      else throw new Error(`Có ${chats.length} tab ChatGPT, không biết tab nào đang giao việc: truyền url. Các tab: ${chats.map(t => plainUrl(t.url)).join(", ")}`);
    }
    return { url: plainUrl(pick.url), tab_id: pick.tabId, browser: pick.browserId };
  }

  /** Một vòng kiểm: việc nào xong (hoặc hết giờ) thì báo, mỗi việc báo một lần. */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const w of this.watches.filter(x => x.trang_thai === "cho")) {
        let outcome: string | null = null;
        try { outcome = await this.check(w); } catch (e) { outcome = `không kiểm được (${(e as Error).message.slice(0, 120)})`; }
        if (!outcome && Date.parse(w.het_gio) <= this.now().getTime()) outcome = `CHƯA XONG sau ${Math.round((Date.parse(w.het_gio) - Date.parse(w.dang_ky)) / 60_000)} phút (hết giờ chờ, kiểm lại bằng tay)`;
        if (!outcome) continue;
        w.ket_qua = outcome;
        w.tin = this.message(w, outcome);
        try {
          await this.send(w);
          w.trang_thai = "da_bao";
          w.gui_luc = this.now().toISOString();
        } catch (e) {
          w.trang_thai = "loi_bao";
          w.loi = (e as Error).message.slice(0, 300);
        }
        this.save();
      }
    } finally { this.busy = false; }
  }

  private async check(w: BaoWatch): Promise<string | null> {
    if (w.job_id) {
      const job: any = await (this.deps.jobStatus ?? codeJobStatus)(this.deps.dataDir, w.job_id);
      if (job.trang_thai === "dang_chay") return null;
      return ({ xong: "đã XONG", loi: `bị LỖI: ${String(job.loi ?? "").slice(0, 160)}`, qua_gio: "QUÁ GIỜ, script bị dừng", da_huy: "đã bị HỦY", bi_ngat: "bị NGẮT vì harness khởi động lại" } as Record<string, string>)[job.trang_thai] ?? job.trang_thai;
    }
    let st;
    try { st = statSync(w.tep!); } catch { return null; }
    if (st.mtimeMs < Date.parse(w.dang_ky) - 2_000) return null;
    const text = readFileSync(w.tep!, "utf8").slice(0, 400_000);
    const m = new RegExp(w.khi_co!, "m").exec(text);
    if (!m) return null;
    return `đã xong (${(m[1] ?? m[0]).trim().slice(0, 80)})`;
  }

  private message(w: BaoWatch, outcome: string) {
    const doc = w.doc ?? (w.job_id ? `return await tools.code_job_wait({job_id:"${w.job_id}"})` : `đọc tệp ${w.tep}`);
    const body = w.loi_nhan ? `${w.loi_nhan} Kết quả: ${outcome}.` : `Việc "${w.task}" ${outcome} lúc ${hhmm(this.now())}. Đọc kết quả bằng: ${doc}`;
    return `[Harness báo] ${body} (Tin tự động của harness NHD, không phải lệnh mới của anh Đức.)`.replace(/\s+/g, " ").slice(0, BAO_LIMITS.maxText);
  }

  /** Dán tin vào ô soạn của đúng tab chat rồi bấm Gửi, chạy ngầm (không chiếm chuột, bàn phím, tab đang xem). */
  private async send(w: BaoWatch) {
    const call = this.deps.call;
    const tabs = await this.tabs();
    let tab = (w.tab_id !== undefined && tabs.find(t => t.tabId === w.tab_id)) || (w.url && tabs.find(t => typeof t.url === "string" && plainUrl(t.url) === plainUrl(w.url!)));
    let opened: number | undefined;
    if (!tab) {
      if (!w.url) throw new Error("Tab chat đã đóng và không có url để mở lại.");
      const o = await call("coc_coc_tab", { action: "open", url: w.url, agent_window: true, ...(w.browser ? { browser: w.browser } : {}) });
      opened = o?.tab_id ?? o?.tab?.tabId;
      if (typeof opened !== "number") throw new Error("Không mở được tab chat.");
      tab = { tabId: opened };
      try { await call("coc_coc_inspect", { op: "wait_for", tab_id: opened, condition: { kind: "ready", state: "complete" }, timeout_ms: 15_000 }); } catch { /* trang SPA */ }
      await this.wait(6_000);
    }
    const tabId: number = tab.tabId;
    try {
      // AI đang trả lời dở thì chờ nó xong, tối đa 10 phút: tin gửi giữa chừng sẽ bị bỏ.
      for (let waited = 0; await this.busyGenerating(tabId); waited += 10_000) {
        if (waited >= BAO_LIMITS.waitIdleMs) throw new Error("AI trong tab vẫn đang trả lời sau 10 phút, chưa gửi được tin báo.");
        await this.wait(10_000);
      }
      const boxes = (await this.controls(tabId, "textbox")).filter(c => c.role === "textbox" && !c.disabled)
        .sort((a, b) => (a.bounds?.x ?? 0) - (b.bounds?.x ?? 0));
      // Chat dự án Claude có hai ô (chat dự án bên trái, luồng con bên phải): lấy ô bên trái.
      const box = boxes[0];
      if (!box) throw new Error("Không thấy ô soạn tin trong tab chat.");
      if (String(box.text ?? box.value ?? "").trim()) throw new Error("Ô soạn tin đang có chữ chưa gửi (có thể là nháp của anh Đức): không ghi đè, không gửi.");
      await call("coc_coc_edit_text", { selector_id: box.selectorId, text: w.tin, mode: "paste" });
      // 0.39.1: thử thật trên chat dự án Claude, bấm Gửi sau 0,8 s thì trang chưa nhận chữ dán, tin nằm lại trong ô.
      await this.wait(1_500);
      const cx = (box.bounds?.x ?? 0) + (box.bounds?.width ?? 0) / 2;
      // Nút Gửi nằm cạnh ô soạn: gần nhất theo cả ngang lẫn dọc, cách ô không quá 150 px theo chiều dọc.
      const top = box.bounds?.y, bottom = top === undefined ? undefined : top + (box.bounds?.height ?? 0);
      const dy = (c: any) => top === undefined || c.bounds?.y === undefined ? 0 : c.bounds.y < top ? top - c.bounds.y : c.bounds.y > bottom! ? c.bounds.y - bottom! : 0;
      const near = (c: any) => Math.abs((c.bounds?.x ?? 0) - cx) + 3 * dy(c);
      const pickSend = async () => (await this.controls(tabId, "button"))
        .filter(c => SEND.test(label(c)) && !c.disabled && dy(c) <= 150)
        .sort((a, b) => near(a) - near(b));
      const sends = await pickSend();
      if (!sends.length) throw new Error("Đã dán tin nhưng không thấy nút Gửi: tin còn nằm trong ô soạn.");
      const stillTyped = async () => {
        const left = (await this.controls(tabId, "textbox")).filter(c => c.role === "textbox").sort((a, b) => (a.bounds?.x ?? 0) - (b.bounds?.x ?? 0))[0];
        return Boolean(left && String(left.text ?? "").includes("[Harness báo]"));
      };
      await call("coc_coc_click", { selector_id: sends[0].selectorId });
      await this.wait(3_000);
      if (await stillTyped()) {
        // Chữ còn nằm trong ô nghĩa là chưa gửi: bấm lại một lần (nhấn hai lần không gửi trùng vì ô đã trống sau lần gửi được).
        const again = (await pickSend())[0];
        if (again) { await call("coc_coc_click", { selector_id: again.selectorId }); await this.wait(3_000); }
        if (await stillTyped()) throw new Error("Đã bấm Gửi hai lần nhưng tin vẫn nằm trong ô soạn.");
      }
    } finally {
      if (opened !== undefined) { try { await call("coc_coc_tab", { action: "close", tab_id: opened }); } catch { /* đóng sau */ } }
    }
  }
}

let shared: BaoKhiXong | undefined;
/** Bộ theo dõi dùng chung; kết nối mới chỉ thay đường gọi tool. */
export function baoKhiXong(dataDir: string, call: BaoCall) {
  if (!shared) shared = new BaoKhiXong({ dataDir, call });
  else shared.setCall(call);
  return shared;
}
