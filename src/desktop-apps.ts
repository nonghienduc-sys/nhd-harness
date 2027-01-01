// Dùng ứng dụng Windows ở nền (0.42.0). Bộ điều khiển (workers/desktop-worker.cs) đọc cả cửa sổ trong một lần hỏi
// cây giao diện của Windows, rồi bấm và điền bằng chính lệnh mà cây đó cho phép: không chụp màn hình, không dùng
// chuột, bàn phím hay cửa sổ người dùng đang dùng. Phần này là cổng an toàn và trí nhớ: ứng dụng nào được đụng tới,
// nút nào không được bấm, chữ nào của người dùng không được ghi đè, cửa sổ nào do AI mở.
import { existsSync, readdirSync } from "node:fs";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { assertOpenControlMeta, credentialGuardActive, isOpenAccess, paymentControlMatch, type ControlMeta } from "./access-mode.js";
import { validateUploadPath } from "./coc-coc-bridge.js";
import type { AppConfig } from "./config.js";
import type { Store } from "./db.js";
import { drawnText, type SeenRun } from "./drawn-text.js";
import { isBlockedPath } from "./files.js";
import { mediaFolderNames } from "./media-folders.js";
import { assertPaymentAction, paymentBlockedMessage } from "./payment-policy.js";
import { PersistentJsonWorker } from "./persistent-json-worker.js";
import { noticed, pressed } from "./run-witness.js";
import { currentTabOwner } from "./tab-ownership.js";
import { safeProcessEnvironment } from "./terminal.js";
import type { UserSeat } from "./user-seat.js";

/** Tệp bộ điều khiển đặt trong thư mục tạm trong lúc nó mượn một cửa sổ của người dùng; số trong tên là mã tiến trình của nó. */
const LOAN_MARK = /^nhd-cua-so-(\d+)\.txt$/;
/** Harness vừa chạy lại: chờ phần khởi động nặng xong rồi mới xem có cửa sổ nào bị bỏ lại không. */
const HEAL_AFTER_MS = 5_000;

/** Một điều khiển trên cửa sổ, theo cách viết gọn của bộ điều khiển: t loại, n tên, l nhãn đứng cạnh, v giá trị (thanh trượt, ô số chỉ báo con số), ph lời nhắc trang vẽ trong một ô soạn trống, r chỗ đứng. */
export type AppNode = {
  i: number; t: string; p?: number; n?: string; l?: string; v?: string | number; ph?: string; help?: string; id?: string; w?: number;
  f?: boolean; b?: boolean; on?: boolean; off?: boolean; far?: boolean; dis?: boolean; pwd?: boolean; rich?: boolean; web?: boolean; r: [number, number, number, number];
};
export type AppLook = { id: number; w: number; title: string; app: string; tops: Array<{ w: number; title: string; cls: string; main: boolean }>; nodes: AppNode[];
  /** Những khung ứng dụng tự vẽ, cây giao diện không kể gì bên trong: [x, y, rộng, cao] trên màn hình. */ blank?: AppNode["r"][] };
export type AppWindow = { w: number; app: string; title: string; pid: number; /** Hộp thoại: cửa sổ chính của nó. */ owner?: number; /** Vì sao AI không được dùng cửa sổ này. */ blocked?: string; /** Cửa sổ do chính việc này mở: số lớn hơn là mở sau. */ mine?: number };
export type LookInput = {
  /** sheet: trang tính của Excel, find là tên trang, max là số dòng. next: cửa sổ vừa thay cho một cửa sổ đã đóng. */
  op: "windows" | "look" | "text" | "shot" | "words" | "sheet" | "next"; w?: number; id?: number; i?: number; max?: number; until?: Array<string | { re: string; flags?: string }>; gone?: boolean; ms?: number;
  find?: string; full?: boolean; rest?: number; calm?: number; restore?: boolean; grid?: number; crop?: number[]; boxes?: number[][]; closer?: boolean;
};
export type ActInput = {
  op: "open" | "click" | "set" | "keys" | "type" | "menu" | "scroll" | "close" | "cells" | "select" | "edit" | "show"; w?: number; id?: number; i?: number; value?: string; how?: string; x?: number; y?: number; label?: string;
  dy?: number; /** Cuộn tới thẳng chỗ ấy, phần trăm quãng cuộn; số âm: chỉ hỏi đang ở đâu. */ to?: number; /** Cuộn xong thì đọc riêng danh sách này. */ box?: number; after?: boolean; /** close, click: người dùng bảo đóng cửa sổ của họ. open: luôn thêm một cửa sổ riêng. */ own?: boolean; replace?: boolean; file?: string; args?: string; ms?: number;
  /** Nút nằm trong ngăn vừa bung ra: đừng đóng ngăn ấy trước khi bấm. */ inside?: boolean;
  /** Excel: {địa chỉ ô: giá trị hay khối ô}. */ cells?: Record<string, unknown>; /** Word: những đoạn chữ cần thay. */ edits?: Array<{ old: string; new: string; all?: boolean }>;
};
type AppWorker = Pick<PersistentJsonWorker, "request" | "status" | "stop">;
type OpenPlan = { file: string; args: string; dir: string; cui?: boolean; by?: string };
type OwnWindow = { pid: number; owner?: string; order: number; /** Lệnh đã mở nó, chỉ còn ghi khi AI mới nhìn mà chưa bấm hay gõ gì. */ plan?: OpenPlan; /** Các tệp của lệnh ấy, lúc AI nhìn cửa sổ lần cuối. */ files?: string };

const clean = (text?: string | number) => String(text ?? "").replace(/\s+/g, " ").trim();
const fold = (text?: string) => clean(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
const short = (text: string, max = 80) => text.length > max ? text.slice(0, max) + "…" : text;

/** Ứng dụng AI không được điều khiển qua cửa sổ, kèm lối nên đi. So với tên tiến trình. */
const OFF_LIMITS: Array<[RegExp, string]> = [
  [/^(?:chrome|msedge|firefox|brave|opera|opera_gx|vivaldi|chromium|iexplore|edge|coccoc|coc coc|browser)$/, "là trình duyệt: dùng openTab(url) hoặc useTab(); riêng hộp Save As khi tải tệp thì dùng coc_coc_save_as"],
  [/^(?:claude|chatgpt|codex|antigravity|cursor|windsurf|copilot|gemini|perplexity|grok|code|code - insiders)$/, "có AI làm việc bên trong: chỉ người dùng được bấm vào đó"],
  [/^(?:cmd|powershell|powershell_ise|pwsh|windowsterminal|openconsole|conhost|mintty|putty|kitty|wsl|alacritty|wezterm-gui)$/, "là cửa sổ dòng lệnh: dùng terminal_execute"],
  [/^(?:regedit|mmc|msconfig)$/, "là công cụ chỉnh hệ thống: dùng terminal_execute"],
  [/^(?:keepass|keepassxc|1password|bitwarden|lastpass|dashlane|nordpass|enpass|roboform|proton ?pass|.*authenticator|credentialuibroker|sechealthui|consent|logonui)$/, "giữ mật khẩu hoặc quyền của máy"],
  [/^(?:ultraviewer|teamviewer|anydesk|rustdesk|mstsc)/, "là ứng dụng điều khiển máy từ xa"],
  [/(?:^|[^a-z])(?:momo|zalopay|vnpay|binance|metamask|electrum|exodus|ledger live)(?:[^a-z]|$)/, "là ứng dụng tiền"],
];
/** Cửa sổ của chính Harness chạy bằng electron.exe nên chỉ nhận ra được bằng tiêu đề. */
const OWN_WINDOW = /^NHD (?:MCP|Harness)\b/i;
export function appOffLimits(app: string, title = ""): string | null {
  if (OWN_WINDOW.test(title)) return "là bảng điều khiển của Harness: chỉ người dùng được bấm vào đó";
  return OFF_LIMITS.find(([name]) => name.test(app.toLowerCase()))?.[1] ?? null;
}
const READ_ONLY = /^(?:outlook|olk|hxoutlook)$/i;
/** Tệp chọn trong các ứng dụng này là tệp gửi ra ngoài: cùng những thư mục với tải tệp lên web, nhưng được mọi định dạng. */
const OUTBOUND = /^(?:zalo|telegram|messenger|viber|skype|teams|ms-teams|slack|discord|whatsapp(?:\.root)?|wechat|weixin|line|signal|thunderbird)$/i;

const SCRIPT_FILE = /\.(?:ps1|psm1|psd1|bat|cmd|com|vbs|vbe|js|mjs|cjs|jse|wsf|wsh|hta|msi|msp|msix|appx|msc|reg|scr|pif|cpl|jar|py|pyw|sh|inf|scf|lnk|url|appref-ms|application)$/i;
const WEB_FILE = /\.(?:html?|mht|mhtml|xhtml|svg)$/i;
const SCRIPT_HOST = /^(?:cmd|powershell|powershell_ise|pwsh|wt|bash|wsl|wslg|git-bash|git-cmd|wscript|cscript|mshta|rundll32|regsvr32|msiexec|python\d*|pythonw|pyw?|node|deno|bun|javaw?|ruby|perl|php|regedt32|control)$/i;
/** Chạy mã nhưng vẫn hay có cửa sổ riêng: phần mềm viết bằng Python, Java, tệp .bat mở phần mềm. */
const SHOWS_WINDOW = /^(?:python\d*|pythonw|pyw?|javaw?)$/i, SHOWS_WINDOW_FILE = /\.(?:py|pyw|jar|bat|cmd)$/i;
const SCRIPT_STORE = /windowsterminal|powershell|python|ubuntu|debian|kali|suse|subsystemforlinux/i;

/** 1148 là ô tên tệp của hộp Open, 1001 của hộp Save As, trên mọi thứ tiếng của Windows. */
const isFileField = (node: AppNode) => Boolean(node.f) && !node.off && (/^(?:1148|1001)$/.test(node.id ?? "") || /^(?:file name|ten tep|ten tap tin)/.test(fold(node.l || node.n)));
/** Đang hiện, hay cuộn trang web là thấy (far): trang vẫn nhận phím cho nó. Thứ trang đang giấu thì không. */
const isThere = (node: AppNode) => !node.off || Boolean(node.far);
const isTall = (node: AppNode) => Boolean(node.rich) || node.t === "document" || (node.t === "edit" && node.r[3] > 60);
const holds = ([x, y, width, height]: AppNode["r"], px: number, py: number) => px >= x && px < x + width && py >= y && py < y + height;

const drawn = drawnText();
/** Bộ nhận chữ hay đọc sai chữ có dấu nên so gần đúng với tên những nút trả tiền: "Chuy6n tién" vẫn là "Chuyển tiền". */
const DRAWN_PAYMENT = ["Thanh toán", "Chuyển khoản", "Chuyển tiền", "Nạp tiền", "Mua hàng", "Đặt hàng", "Xác nhận giao dịch", "Xác nhận chuyển"];
const LOOKS_KEPT = 24, LOOK_FRESH_MS = 10_000, HOLD_MS = 15_000, OWN_KEPT = 40;

export class DesktopAppService {
  private readonly worker: AppWorker;
  private readonly known = new Map<number, AppWindow>();
  private readonly looks = new Map<number, AppLook & { at: number }>();
  /** Cửa sổ do AI mở, còn nhớ cả khi bộ điều khiển đã tự tắt rồi chạy lại. */
  private readonly opened = new Map<number, OwnWindow>();
  /** Cửa sổ của AI vừa đóng. Cửa sổ thay nó có khi một lúc sau mới hiện, và vẫn là của AI. */
  private readonly closed = new Map<number, OwnWindow>();
  private order = 0;
  /** Chữ AI đã viết vào từng cửa sổ, để phân biệt với tin nháp của người dùng. */
  private readonly written = new Map<number, string[]>();
  private readonly composing = new Set<number>();
  private readonly holders = new Map<number, { owner?: string; at: number }>();

  private readonly marks: string;

  constructor(private readonly config: AppConfig, private readonly store: Pick<Store, "audit">, private readonly options: { worker?: AppWorker; root?: string; marks?: string; seat?: Pick<UserSeat, "assertHere"> } = {}) {
    this.marks = options.marks ?? tmpdir();
    this.worker = options.worker ?? startWorker(options.root ?? process.cwd(), this.marks, () => void this.heal());
    if (!options.worker) setTimeout(() => void this.heal(), HEAL_AFTER_MS).unref();
  }

  /**
   * Bộ điều khiển tắt ngang giữa lúc đang mượn một cửa sổ thì cửa sổ ấy kẹt lại trong suốt, người dùng bấm vào không thấy gì.
   * Còn tệp báo của bộ ấy thì gọi bộ mới trả cửa sổ về như cũ ngay, không đợi tới lần dùng sau.
   */
  async heal(): Promise<boolean> {
    try {
      const own = this.worker.status().pid;
      if (!readdirSync(this.marks).some((name) => { const pid = Number(LOAN_MARK.exec(name)?.[1] ?? 0); return pid > 0 && pid !== own; })) return false;
      await this.worker.request({ op: "heal" }, 60_000);
      return true;
    } catch (error) {
      this.store.audit("desktop_app", "failed", { op: "heal", error: String(error).slice(0, 200) });
      return false;
    }
  }

  status() { return { available: process.platform === "win32", windowsOpened: this.opened.size, worker: this.worker.status() }; }
  stop() { this.worker.stop(); }

  private assertEnabled() {
    if (this.config.emergencyStop || !this.config.desktopEnabled) throw new Error("Desktop navigation is disabled by the owner.");
    if (!isOpenAccess(this.config)) throw new Error("openApp và useApp chỉ chạy ở chế độ mở. Ở chế độ có duyệt, dùng desktop_action.");
  }

  /** Bộ điều khiển tự tắt sau một lúc không có việc. Lệnh đọc rơi đúng lúc đó thì hỏi lại; lệnh bấm thì không. */
  private async ask<T>(payload: Record<string, unknown>, ms = 0): Promise<T> {
    const send = () => this.worker.request(payload, ms + 60_000) as Promise<unknown> as Promise<T>;
    try { return await send(); } catch (error) {
      if (!/^(?:windows|look|text|shot|words|which|sheet)$/.test(String(payload.op)) || !/persistent worker exited/.test(String(error))) throw error;
      return send();
    }
  }

  async look(input: LookInput): Promise<Record<string, unknown>> {
    this.assertEnabled();
    if (input.op === "windows") return { windows: await this.windows() };
    if (input.op === "next") return this.next(input.w ?? 0);
    const win = await this.windowOf(input.w);
    try {
      const found = await this.read(win, input), own = this.opened.get(win.w);
      if (own?.plan) own.files = await filesOf(own.plan);
      return found;
    } catch (error) { throw await this.explainGone(error, win); }
  }

  private async read(win: AppWindow, input: LookInput): Promise<Record<string, unknown>> {
    if (input.op === "text" || input.op === "sheet") return this.ask({ ...input });
    // words: chữ đọc từ hình của cửa sổ, ngay trên máy. Vẫn là nhìn màn hình nên cùng một công tắc với chụp ảnh.
    if (input.op === "shot" || input.op === "words") {
      if (!this.config.screenEnabled) throw new Error("Screen access is disabled.");
      this.store.audit("desktop_app", "success", { op: input.op, app: win.app });
      return this.ask({ ...input, restore: true });
    }
    return this.keep(await this.ask<AppLook>({ ...input }, input.ms));
  }

  /** Cửa sổ đã đóng (màn chờ, cửa sổ đăng nhập): nói luôn ứng dụng ấy nay còn cửa sổ nào, để AI khỏi mất thêm một lượt đi hỏi. */
  private async explainGone(error: unknown, win: AppWindow): Promise<unknown> {
    if (!/^GONE:/.test(error instanceof Error ? error.message : String(error))) return error;
    const left = (await this.windows().catch((): AppWindow[] => [])).filter((x) => x.app === win.app && !x.owner && !x.blocked);
    return new Error("GONE: cửa sổ này đã đóng." + (left.length ? ` ${win.app} đang có: ${left.slice(0, 6).map((x) => `"${short(clean(x.title), 60)}"`).join(", ")}. Dùng tiếp bằng useApp('…').` : ` ${win.app} không còn cửa sổ nào.`));
  }

  /** Cửa sổ thay cho cửa sổ vừa đóng, để script đi tiếp mà khỏi hỏi lại. Của AI mở thì cửa sổ thay nó cũng là của AI mở. */
  private async next(w: number): Promise<Record<string, unknown>> {
    const old = this.opened.get(w) ?? this.closed.get(w), { window } = await this.ask<{ window?: AppWindow }>({ op: "next", w });
    if (!window) return {};
    this.assertAllowed(window.app, window.title);
    if (old) this.opened.set(window.w, { ...old, pid: window.pid });
    this.known.set(window.w, window);
    this.take(window);
    return { window };
  }

  private async windows(): Promise<AppWindow[]> {
    const { windows } = await this.ask<{ windows: AppWindow[] }>({ op: "windows" });
    this.known.clear();
    for (const win of windows) {
      const why = appOffLimits(win.app, win.title);
      if (why) win.blocked = why;
      const own = this.opened.get(win.w);
      if (own?.pid === win.pid && own.owner === currentTabOwner()) win.mine = own.order;
      this.known.set(win.w, win);
    }
    for (const [w, { pid }] of this.opened) if (this.known.get(w)?.pid !== pid) this.forget(w);
    return windows;
  }

  private async windowOf(w?: number): Promise<AppWindow> {
    if (!w) throw new Error("WINDOW: thiếu mã cửa sổ.");
    if (!this.known.has(w)) await this.windows();
    const win = this.known.get(w);
    if (!win) throw new Error("GONE: cửa sổ này đã đóng.");
    this.assertAllowed(win.app, win.title);
    return win;
  }

  private assertAllowed(app: string, title: string) {
    const why = appOffLimits(app, title);
    if (!why) return;
    this.store.audit("desktop_app", "blocked", { app, reason: "off_limits" });
    throw new Error(`APP_BLOCKED: ${app} ${why}.`);
  }

  private keep(look: AppLook): AppLook {
    this.assertAllowed(look.app, look.title);
    this.looks.set(look.id, { ...look, at: Date.now() });
    while (this.looks.size > LOOKS_KEPT) this.looks.delete(this.looks.keys().next().value!);
    return look;
  }

  private isMine(win: AppWindow) { return this.opened.get(win.w)?.pid === win.pid; }

  private forget(w: number) {
    const own = this.opened.get(w); if (own) this.closed.set(w, own);
    if (this.closed.size > 50) this.closed.delete(this.closed.keys().next().value!);
    for (const memory of [this.known, this.opened, this.written, this.composing, this.holders]) memory.delete(w);
    for (const [id, look] of this.looks) if (look.w === w) this.looks.delete(id);
  }

  async act(input: ActInput): Promise<Record<string, unknown>> {
    this.assertEnabled();
    if (input.op === "open") return this.open(input);
    const win = await this.windowOf(input.w);
    const log = (status: string, node?: AppNode) => this.store.audit("desktop_app", status, { op: input.op, app: win.app, ...(node ? { type: node.t } : {}), ...(input.how ? { how: input.how } : {}) });
    let node: AppNode | undefined;
    try {
      this.take(win);
      node = await this.assertSafe(win, input);
      if (input.op === "show") await this.options.seat?.assertHere({ kind: "window", what: `đưa cửa sổ "${short(win.title)}" ra trước` });
    } catch (error) { log("blocked", node); throw error; }
    try {
      const { label: _label, replace: _replace, ...rest } = input, own = this.opened.get(win.w);
      if (own && input.op !== "scroll" && input.op !== "show") own.plan = undefined;
      const wrote = this.composing.has(win.w);
      const done = await this.ask<{ look?: AppLook; closed?: boolean; gone?: boolean }>({ ...rest, ...(input.op === "close" && this.isMine(win) ? { pid: win.pid } : {}) }, input.ms);
      if (input.op === "set" || input.op === "type") this.remember(win.w, input.value ?? "");
      if (node && (input.op === "set" || input.op === "click")) { if (isTall(node)) this.composing.add(win.w); else if (node.f) this.composing.delete(win.w); }
      if (done.closed || done.gone) this.forget(win.w); else if (done.look) this.keep(done.look);
      log("success", node);
      this.tell(win, input, node, wrote);
      return done;
    } catch (error) { log("failed", node); throw await this.explainGone(error, win); }
  }

  /** Kể lại điều vừa làm xong trong cửa sổ, cho trí nhớ về việc này. */
  private tell(win: AppWindow, input: ActInput, node: AppNode | undefined, wrote: boolean) {
    const value = input.value ?? "";
    if (input.op === "click" || input.op === "menu") pressed(node?.n || node?.l || value.split(">").pop()!, win.app);
    else if (input.op === "set" && node && isFileField(node)) noticed(`chọn tệp ${win32.basename(value)} trong ${win.app}`);
    else if (input.op === "keys" && (/^ctrl\+s$/i.test(value) || wrote && /^enter$/i.test(value))) noticed(`nhấn ${value.toUpperCase()} trong ${win.app}`);
    else if (input.op === "cells" || input.op === "edit") noticed(`ghi vào cửa sổ "${short(win.title)}"`);
  }

  /** Hai việc không cùng bấm một cửa sổ: việc đang dùng giữ nó thêm một lúc sau mỗi lệnh. */
  private take(win: AppWindow) {
    const owner = currentTabOwner(), held = this.holders.get(win.w), now = Date.now();
    if (held && held.owner !== owner && now - held.at < HOLD_MS) throw new Error(`BUSY: việc khác${held.owner ? ` (${held.owner.replace(/^viec:|^task:/, "")})` : ""} vừa dùng cửa sổ này. Chưa làm gì, thử lại sau ${Math.ceil((HOLD_MS - now + held.at) / 1000)} giây.`);
    this.holders.set(win.w, { owner, at: now });
  }

  private remember(w: number, text: string) {
    const own = clean(text);
    if (own) this.written.set(w, [...(this.written.get(w) ?? []), own].slice(-OWN_KEPT));
  }

  /** Lần đọc mới nhất của cửa sổ; cũ quá thì đọc lại, để cổng chặn xét đúng thứ đang hiện. */
  private async latest(w: number): Promise<AppLook> {
    const last = [...this.looks.values()].reverse().find((look) => look.w === w);
    return last && Date.now() - last.at < LOOK_FRESH_MS ? last : this.keep(await this.ask<AppLook>({ op: "look", w, restore: true }));
  }

  private async assertSafe(win: AppWindow, input: ActInput): Promise<AppNode | undefined> {
    if (input.op === "show") return undefined; // chỉ đưa cửa sổ ra trước, không đụng tới gì bên trong
    if (READ_ONLY.test(win.app)) throw new Error(`${win.app} chỉ được đọc. Chưa làm gì.`);
    if (input.op === "scroll") return undefined;
    if (input.op === "close") {
      if (!this.isMine(win) && !input.own) throw new Error("USER_WINDOW: cửa sổ này mở từ trước, có thể người dùng đang dùng. Chỉ đóng khi họ bảo.");
      return undefined;
    }
    // Trang tính, văn bản: chỉ ghi nội dung vào đúng chỗ đã chỉ, không bấm nút nào. Công thức kiểu =cmd|'…'!A1 gọi chương trình khác chạy.
    if (input.op === "cells" || input.op === "select" || input.op === "edit") {
      if (hasDde(input.cells)) throw new Error("công thức gọi chương trình khác (DDE, có dấu |) bị chặn. Chưa ghi gì.");
      return undefined;
    }
    const pointed = input.i !== undefined, look = pointed ? this.looks.get(input.id ?? -1) : await this.latest(win.w);
    const node = pointed ? look?.nodes.find((n) => n.i === input.i) : undefined;
    if (!look || look.w !== win.w || (pointed && !node)) throw new Error("STALE: chưa đọc cửa sổ này hoặc lần đọc đã cũ, đọc lại rồi làm tiếp.");
    if (node?.pwd) this.assertControl({ tag: "input", type: "password", name: node.n });

    if (input.op === "set") {
      this.assertField(node!);
      if (isFileField(node!) && inDialog(look, node!)) await this.assertFile(win, input.value ?? "", node!.id !== "1001");
      else await this.assertNotDraft(win, node!, input);
    } else if (input.op === "click") {
      if (node) this.assertPress(look, node); else { this.assertPoint(look, input); await this.assertDrawn(look, input); }
      if (node && !input.own) this.assertNotUserClose(win, look, node);
      const box = fileBox(look);
      if (box && node && node.w === box.w) {
        if (/button$/.test(node.t) && node.id === "1") await this.assertFile(win, String(box.v ?? ""), box.id !== "1001");
        else if (input.how === "double") await this.assertFile(win, node.n ?? "", box.id !== "1001");
      }
    } else if (input.op === "menu") {
      for (const name of (input.value ?? "").split(">")) this.assertControl({ role: "menuitem", name: clean(name) });
    } else {
      if (node) this.assertField(node);
      if (look.nodes.some((n) => n.pwd && isThere(n)) && (input.op === "type" || (input.value ?? "").split(" ").some((key) => key.length === 1))) throw new Error("CREDENTIAL_BLOCKED: cửa sổ đang có ô mật khẩu nên không gõ tự do được. Điền ô khác bằng w.fill, còn mật khẩu người dùng tự nhập.");
      const box = fileBox(look), enters = input.op === "type" ? /[\r\n]/.test(input.value ?? "") : /(?:^|[+\s])(?:ENTER|RETURN|SPACE)(?:\s|$)/i.test(input.value ?? "");
      if (box && input.op === "type") throw new Error("hộp chọn tệp đang mở: dùng w.choose('D:/…/tên tệp').");
      if (box && enters) await this.assertFile(win, String(box.v ?? ""), box.id !== "1001");
      if (enters) this.assertNoPaymentButton(look, this.composing.has(win.w));
    }
    return node;
  }

  private assertControl(meta: ControlMeta) { assertOpenControlMeta(meta, credentialGuardActive(this.config)); }

  private assertField(node: AppNode) {
    for (const name of [node.l, node.n, node.help]) if (name) this.assertControl({ tag: "input", role: "textbox", name: clean(name) });
    if (node.on !== undefined) this.assertControl({ role: "checkbox", name: clean(node.n || node.l) });
  }

  /** Bấm vào chữ hay hình nằm trong một nút cũng là bấm nút đó, nên xét cả những khối bấm được bao quanh nó. */
  private assertPress(look: AppLook, node: AppNode) {
    const by = new Map(look.nodes.map((n) => [n.i, n]));
    let up: AppNode | undefined = node;
    for (let level = 0; up && level < 5; level++, up = up.p === undefined ? undefined : by.get(up.p)) {
      if (level && !up.b) continue;
      if (up.f) this.assertField(up);
      // Dòng của bảng, tệp trong thư mục, mục của cây là nội dung: "Bảng thanh toán.xlsx" không phải nút thanh toán.
      const content = !up.web && /^(?:item|row|treeitem|text)$/.test(up.t);
      if (!content && !up.f) this.assertControl({ tag: "button", name: clean(up.n || up.help), text: up.n ? "" : clean(look.nodes.filter((n) => n.t === "text" && isInside(by, n, up!)).map((n) => n.n).join(" ")) });
    }
    const top = look.tops.find((t) => t.w === node.w && !t.main);
    if (top && top.title.length <= 60 && !/^(?:huy|dong|khong|cancel|close|no|back|quay lai)\b/.test(fold(node.n))) {
      const pay = paymentControlMatch(top.title);
      if (pay) throw new Error(paymentBlockedMessage(pay));
    }
  }

  private assertPoint(look: AppLook, input: ActInput) {
    const names = clean(input.label).split(" / ").filter(Boolean);
    if (!names.some((name) => name.length > 1)) throw new Error("bấm theo tọa độ phải ghi chỗ đó là gì: w.click({x,y},{label:'Duyệt'}).");
    for (const name of names) this.assertControl({ tag: "button", name: name.slice(0, 100) });
    for (const node of look.nodes) if (node.b && !node.off && holds(node.r, input.x ?? -1, input.y ?? -1)) this.assertPress(look, node);
  }

  /**
   * Chỗ ứng dụng tự vẽ thì cây giao diện không nói ở đó là nút gì, chỉ có tên do AI ghi. Đọc chữ trong hình ngay tại điểm sắp bấm rồi xét như
   * tên nút, để ghi nhầm tên cũng không bấm được nút trả tiền. Máy không có bộ nhận chữ thì vẫn còn cổng xét tên ở trên.
   */
  private async assertDrawn(look: AppLook, input: ActInput) {
    const x = input.x ?? -1, y = input.y ?? -1;
    if (!this.config.screenEnabled || !look.blank?.some((box) => holds(box, x, y))) return;
    // Cùng những khung mà lần đọc trước đã đọc: hình chưa đổi thì bộ điều khiển trả lời ngay, không nhận chữ lại. Chỗ đó không thấy chữ nào thì đọc kỹ hơn.
    for (const closer of [false, true]) {
      const seen = await this.ask<{ words: SeenRun[]; more?: SeenRun[] }>({ op: "words", w: look.w, boxes: look.blank, ...(closer ? { closer } : {}) }).then(({ words, more }) => drawn.together(words, more), () => []);
      // Nút rộng và cao hơn chữ của nó.
      const under = seen.filter((run) => { const at = drawn.boxOf(run), around = at.height * 1.5; return x >= at.x - around && x <= at.right + around && y >= at.y - around && y <= at.low + around; });
      for (const run of under) {
        for (const way of run.ways ?? [run]) this.assertControl({ tag: "button", name: drawn.phrase(way).slice(0, 100) });
        for (const name of DRAWN_PAYMENT) if (drawn.seek([run], name, true).length) this.assertControl({ tag: "button", name });
      }
      if (under.length) return;
    }
  }

  /** ENTER và SPACE bấm vào nút đang được chọn sẵn, nên đang có nút trả tiền thì không gửi hai phím đó. Đang soạn tin thì chúng là xuống dòng, gửi tin. */
  private assertNoPaymentButton(look: AppLook, composing: boolean) {
    for (const node of look.nodes) {
      if (composing && node.w === look.w) continue;
      const pay = /button$/.test(node.t) && isThere(node) && !node.dis && paymentControlMatch(clean(node.n || node.help));
      if (pay) throw new Error(paymentBlockedMessage(pay));
    }
  }

  private async assertFile(win: AppWindow, value: string, opening: boolean) {
    for (const part of value.includes('"') ? [...value.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [value]) {
      const path = part.trim();
      if (!path) continue;
      if (isBlockedPath(win32.normalize(path))) throw new Error("Sensitive or excluded path is blocked.");
      if (!opening || !OUTBOUND.test(win.app)) continue;
      const checked = await validateUploadPath(path, "auto", true);
      if (!checked.ok) throw new Error(checked.error === "file_not_found" ? `file_not_found: không có tệp "${short(path)}". Thư mục thì nén thành .zip trước.` : checked.error === "file_too_large" ? `file_too_large: tệp gửi qua ${win.app} tối đa 1 GB.`
        : `${checked.error}: tệp gửi qua ${win.app} được mọi định dạng (zip, docx, pdf...) nhưng phải nằm trong ${mediaFolderNames()}. Chép tệp vào đó, rồi w.choose('đường dẫn đầy đủ').`);
      if (isBlockedPath(checked.canonical)) throw new Error("Sensitive or excluded path is blocked.");
    }
  }

  /** Chỗ soạn tin hay văn bản đang có chữ không phải do AI viết thì đó là của người dùng. */
  private async assertNotDraft(win: AppWindow, node: AppNode, input: ActInput) {
    if (input.replace || !isTall(node) || (this.isMine(win) && !node.rich && node.t !== "document")) return;
    let now = clean(node.v);
    // Trông như trống: chữ trong ô có lẽ chỉ là lời nhắc trang vẽ ra, hoặc ô nằm ngoài khung nhìn nên chưa đọc kỹ. Hỏi bộ điều khiển cho chắc trước khi ghi đè.
    if (!now && node.rich && (node.ph || node.off)) now = clean((await this.ask<{ held?: string }>({ op: "held", w: win.w, id: input.id, i: input.i, restore: true })).held);
    if (!now) return;
    if (now === clean(input.value) || now === clean(node.n) || now === clean(node.help)) return;
    if (this.written.get(win.w)?.some((own) => own === now || (now.length > 900 && own.startsWith(now.slice(0, 900))))) return;
    throw new Error(`DRAFT: "${short(clean(node.l || node.n) || "ô này")}" đang có chữ không phải do AI viết: "${short(now, 200)}". Chưa ghi đè. Đúng là cần thay thì w.fill({...}, {replace:true}).`);
  }

  /** Ứng dụng tự vẽ thanh tiêu đề thì nút đóng cũng là một nút thường: cùng luật với w.close(). */
  private assertNotUserClose(win: AppWindow, look: AppLook, node: AppNode) {
    if (this.isMine(win) || !/button$/.test(node.t) || !/^(?:close|dong|thoat|exit|quit)\b/.test(fold(node.n || node.help)) || node.w !== win.w) return;
    const frame = look.nodes.find((n) => n.p === undefined)?.r;
    if (frame && node.r[1] < frame[1] + 90) throw new Error("USER_WINDOW: nút này đóng cửa sổ hay thẻ của người dùng. Chỉ bấm khi họ bảo: w.click('" + short(clean(node.n || node.help), 40) + "', {asked:true}).");
  }

  private async open(input: ActInput): Promise<Record<string, unknown>> {
    const file = (input.file ?? "").trim(), args = (input.args ?? "").trim();
    try {
      if (!file) throw new Error("openApp cần tên ứng dụng hoặc đường dẫn tệp.");
      assertNotPaying(file, args);
      const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(file)?.[1].toLowerCase();
      if (scheme && scheme !== "ms-settings") throw new Error(/^https?$/.test(scheme) ? "địa chỉ web thì dùng openTab(url)." : `không mở được địa chỉ kiểu ${scheme}:`);
      const plan = scheme ? { file, args: "", dir: "" } : await this.ask<OpenPlan>({ op: "which", file, args });
      this.assertOpenable(file, plan);
      const seen = input.own ? undefined : await this.onlySeen(plan);
      if (seen) { this.take(seen); this.store.audit("desktop_app", "success", { op: "open", app: seen.app, existing: true }); return { ...seen, seen: true }; }
      const win = await this.ask<AppWindow & { existing?: boolean }>({ op: "open", file: plan.file, args: plan.args, dir: plan.dir, ms: input.ms ?? 20_000 }, input.ms ?? 20_000);
      this.known.set(win.w, win);
      this.assertAllowed(win.app, win.title);
      // Tài liệu do chính việc này mở lúc trước và còn mở: vẫn là cửa sổ của việc này, không phải của người dùng.
      const owner = currentTabOwner(), again = Boolean(win.existing) && this.isMine(win) && this.opened.get(win.w)?.owner === owner, already = win.existing ? [] : [...this.opened].filter(([w, own]) => own.owner === owner && this.known.get(w)?.app === win.app).map(([w]) => ({ w, title: this.known.get(w)!.title, app: win.app }));
      if (!win.existing) this.opened.set(win.w, { pid: win.pid, owner, order: ++this.order, plan, files: await filesOf(plan) });
      this.take(win);
      this.store.audit("desktop_app", "success", { op: "open", app: win.app, existing: Boolean(win.existing) });
      return { ...win, ...(again ? { existing: false, again } : {}), ...(already.length ? { already } : {}) };
    } catch (error) { this.store.audit("desktop_app", "failed", { op: "open" }); throw error; }
  }

  /**
   * AI hay mở ứng dụng ở lượt đầu chỉ để nhìn, rồi lượt sau gọi một script có sẵn, và script ấy lại mở đúng ứng dụng đó: thành hai cửa sổ.
   * Cửa sổ của chính việc này, mở bằng đúng lệnh ấy, chưa bấm hay gõ gì, và tệp của nó vẫn như lúc nhìn thì cũng như vừa mở: dùng luôn.
   */
  private async onlySeen(plan: OpenPlan): Promise<AppWindow | undefined> {
    const owner = currentTabOwner(), call = ({ file, args, dir }: OpenPlan) => [file, args, dir].join("\n").toLowerCase(), files = await filesOf(plan);
    const latest = () => [...this.opened].reverse().find(([, own]) => own.plan && own.owner === owner && call(own.plan) === call(plan) && own.files === files)?.[0];
    if (owner === undefined || latest() === undefined) return undefined;
    // Hỏi lại danh sách để bỏ những cửa sổ đã đóng, rồi mới chọn.
    await this.windows();
    return this.known.get(latest() ?? 0);
  }

  private assertOpenable(asked: string, plan: OpenPlan) {
    const name = win32.basename(plan.file).replace(/\.exe$/i, ""), store = /^shell:/i.test(plan.file);
    const refuse = (why: string, next = "") => { throw new Error(`APP_BLOCKED: "${short(asked)}" ${why}. Chưa mở.${next}`); };
    if (SCRIPT_FILE.test(plan.file) || SCRIPT_HOST.test(name) || plan.cui || (store && SCRIPT_STORE.test(name))) {
      const mayShow = SHOWS_WINDOW_FILE.test(plan.file) || SHOWS_WINDOW.test(name) || (plan.cui && !SCRIPT_HOST.test(name) && !appOffLimits(name));
      refuse("chạy lệnh hoặc mã, không phải ứng dụng có cửa sổ: dùng terminal_execute", mayShow ? ` Nó có cửa sổ thì: await tools.terminal_execute({command:${JSON.stringify(startCommand(plan))}}); const w = await useApp('chữ trên tiêu đề', {ms:15000});` : "");
    }
    if (WEB_FILE.test(plan.file)) refuse("là trang web: dùng openTab");
    // Ứng dụng từ Microsoft Store có tên kiểu "OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0!ChatGPT".
    for (const part of [name, clean(asked), ...(store ? name.split(/[.!_-]/) : [])]) { const why = appOffLimits(part); if (why) refuse(why); }
    const by = plan.by && appOffLimits(fold(plan.by).replace(/^(?:google|microsoft|mozilla) /, ""));
    if (by) refuse(/\.pdf$/i.test(plan.file) ? "là PDF, trên máy này mở bằng trình duyệt: đọc bằng pdf_document" : `mở bằng ${plan.by}, ${by}`);
    if (/[\\/]/.test(plan.file) && !/\.exe$/i.test(plan.file) && !store && isBlockedPath(plan.file)) throw new Error("Sensitive or excluded path is blocked.");
    for (const [, quoted, bare] of plan.args.matchAll(/"([^"]+)"|(\S+)/g)) { const path = quoted ?? bare; if (/[\\/]/.test(path) && isBlockedPath(win32.normalize(path))) throw new Error("Sensitive or excluded path is blocked."); }
    assertNotPaying(plan.file, plan.args);
  }
}

/** Tên tài liệu là dữ liệu ("Bảng thanh toán tháng 12.xlsx"). Tên chương trình và tham số thì xét như một câu lệnh. */
const assertNotPaying = (file: string, args: string) => assertPaymentAction(`open "${file.replaceAll('"', "")}" ${args}`, "command");
/** Lệnh PowerShell mở một chương trình rồi trả về ngay. `cmd /c start` thì đứng chờ tới khi chương trình ấy đóng. */
const startCommand = ({ file, args, dir }: OpenPlan) => ["Start-Process", ...Object.entries({ FilePath: file, ArgumentList: args, WorkingDirectory: dir }).filter(([, value]) => value).map(([name, value]) => `-${name} '${value.replaceAll("'", "''")}'`)].join(" ");
/** Giờ sửa và cỡ của chương trình cùng những tệp nằm trong tham số. */
const filesOf = async ({ file, args, dir }: OpenPlan) => (await Promise.all([file, ...[...args.matchAll(/"([^"]+)"|(\S+)/g)].map(([, quoted, bare]) => quoted ?? bare)]
  .map((path) => stat(resolve(dir || ".", path)).then((info) => `${info.mtimeMs}:${info.size}`, () => "-")))).join("|");
const hasDde = (value: unknown): boolean => typeof value === "string" ? /^\s*[=+@-][^|]*\|/.test(value.replace(/"[^"]*"/g, "")) : value !== null && typeof value === "object" && Object.values(value).some(hasDde);
const inDialog = (look: AppLook, node: AppNode) => look.tops.some((top) => top.w === node.w && top.cls === "#32770");
const fileBox = (look: AppLook) => look.nodes.find((node) => isFileField(node) && inDialog(look, node));
const isInside = (by: Map<number, AppNode>, node: AppNode, box: AppNode) => { for (let up = node.p; up !== undefined; up = by.get(up)?.p) if (up === box.i) return true; return false; };

/** Ứng dụng mở từ đây cần đủ biến môi trường của Windows, nhưng không được thấy bí mật của Harness. */
function appEnvironment(): NodeJS.ProcessEnv {
  const names = ["SystemDrive", "ProgramData", "ALLUSERSPROFILE", "PUBLIC", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432", "ProgramW6432", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "LOGONSERVER", "OS", "SESSIONNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "PROCESSOR_LEVEL", "PROCESSOR_REVISION", "OneDrive", "OneDriveConsumer"];
  return { ...safeProcessEnvironment(), ...Object.fromEntries(names.map((name) => [name, process.env[name]]).filter((entry) => entry[1])) };
}

/** Bản phát hành mang theo bộ điều khiển của chính nó; chạy từ mã nguồn thì lấy trong thư mục workers của kho. */
function startWorker(root: string, marks: string, onLost: () => void): PersistentJsonWorker {
  const beside = resolve(dirname(fileURLToPath(import.meta.url)), "..", "workers", "desktop-worker.ps1");
  const script = existsSync(beside) ? beside : resolve(root, "workers", "desktop-worker.ps1");
  return new PersistentJsonWorker("desktop-apps", "powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", script, "-Marks", marks], root, { env: appEnvironment(), closeMs: 3000, onLost });
}
