// Chạy song song nhiều luồng trên cùng một Chrome (0.25.4).
// 1) Mỗi tab do harness mở thuộc về việc đã mở nó (task_run_id, hoặc tên việc `task` của code_run).
//    Việc khác không được bấm, gõ, chuyển trang hay đóng tab đó; chỉ được đọc.
// 2) Thao tác "thật" (gõ phím, bấm chuột thật, chèn chữ, tải tệp lên) và việc mở/chuyển tab trong
//    cửa sổ làm việc đi qua một hàng chờ cho mỗi trình duyệt, nên hai luồng không giẫm lên nhau.
import { AsyncLocalStorage } from "node:async_hooks";

const ownerStorage = new AsyncLocalStorage<{ owner?: string }>();

/** Nhãn chủ sở hữu cho mọi lệnh gọi bên trong fn (code_run đặt theo task_run_id hoặc tên việc). */
export function runWithTabOwner<T>(owner: string | undefined, fn: () => T): T {
  return ownerStorage.run({ owner: owner?.trim() || undefined }, fn);
}
export function currentTabOwner(): string | undefined {
  return ownerStorage.getStore()?.owner;
}
/** task_run_id thắng tên việc, để hai cách gọi của cùng một việc ra cùng một chủ. */
export function tabOwnerLabel(taskRunId?: string, task?: string): string | undefined {
  if (taskRunId?.trim()) return "task:" + taskRunId.trim();
  if (task?.trim()) return "viec:" + task.trim().replace(/\s+/g, " ").slice(0, 120);
  return undefined;
}
const shown = (owner: string) => owner.replace(/^viec:/, "việc \"").replace(/^task:/, "task_run ") + (owner.startsWith("viec:") ? "\"" : "");

export type TabClaim = { owner: string; openedAt: number; lastUsedAt: number };

export class TabOwnership {
  private readonly claims = new Map<number, TabClaim>();
  private readonly harnessOpened = new Set<number>();
  /** Chủ im lặng quá lâu thì tab coi như bỏ, việc khác được dọn. */
  constructor(public idleMs = 60 * 60_000, private readonly now = () => Date.now()) {}

  claim(tabId: number, owner: string | undefined) {
    this.harnessOpened.add(tabId);
    if (!owner) return;
    const at = this.now();
    this.claims.set(tabId, { owner, openedAt: at, lastUsedAt: at });
  }
  /** Chủ còn sống không (task_run đã xong thì nhả tab). */
  alive: (owner: string) => boolean = () => true;
  get(tabId: number): TabClaim | undefined {
    const claim = this.claims.get(tabId);
    if (claim && (this.now() - claim.lastUsedAt > this.idleMs || !this.alive(claim.owner))) { this.claims.delete(tabId); return undefined; }
    return claim;
  }
  openedByHarness(tabId: number) { return this.harnessOpened.has(tabId); }
  release(tabId: number) { this.claims.delete(tabId); this.harnessOpened.delete(tabId); }
  list() { return [...this.claims.entries()].map(([tabId, c]) => ({ tabId, ...c })).filter(c => this.get(c.tabId)); }

  /** Ném lỗi khi tab thuộc việc khác. Gọi trước mọi thao tác làm thay đổi tab. */
  assertUsable(tabId: number, caller: string | undefined, operation: string) {
    const claim = this.get(tabId);
    if (!claim || claim.owner === caller) { if (claim) claim.lastUsedAt = this.now(); return; }
    const idleMin = Math.round((this.now() - claim.lastUsedAt) / 60_000);
    throw new Error(`tab_cua_viec_khac: tab ${tabId} do ${shown(claim.owner)} mở và đang dùng (lần cuối ${idleMin} phút trước). ` +
      `${caller ? shown(caller) : "Lệnh không có tên việc"} không được ${operation} tab này. Chưa làm gì. ` +
      `Hãy mở tab riêng (withTab hoặc coc_coc_tab open). Tab tự hết chủ sau ${Math.round(this.idleMs / 60_000)} phút không dùng.`);
  }
}

/** Hàng chờ FIFO cho thao tác thật, mỗi trình duyệt một hàng. */
export class InputLanes {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly holders = new Map<string, { label: string; since: number }>();
  constructor(public waitMs = 45_000, private readonly now = () => Date.now()) {}

  holder(key: string) { return this.holders.get(key); }

  async run<T>(key: string, label: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let done!: () => void;
    const mine = new Promise<void>(resolve => { done = resolve; });
    const tail = previous.then(() => mine);
    this.tails.set(key, tail);
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        previous,
        new Promise<void>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), this.waitMs); }),
      ]);
    } catch {
      // Bỏ lượt: người sau vẫn phải chờ người trước mình, nên nối tiếp vào previous.
      const held = this.holders.get(key);
      done();
      throw new Error(`ban_phim_that_dang_ban: ${held ? `${held.label} đang gõ/bấm thật từ ${Math.round((this.now() - held.since) / 1000)} giây trước` : "luồng khác đang gõ/bấm thật"}; ` +
        `đã chờ ${Math.round(this.waitMs / 1000)} giây. Chưa gõ, chưa bấm gì. Thử lại sau ít phút.`);
    } finally { if (timer) clearTimeout(timer); }
    this.holders.set(key, { label, since: this.now() });
    try { return await fn(); }
    finally {
      this.holders.delete(key);
      done();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}
export const describeOwner = shown;
