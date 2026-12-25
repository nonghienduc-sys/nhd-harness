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

type LaneTurn = { who?: string; go: () => void };
type Lane = { holder?: { label: string; since: number }; waiting: LaneTurn[]; kept?: { who: string; from: number; until: number }; timer?: NodeJS.Timeout };

/**
 * Hàng chờ FIFO cho thao tác thật, mỗi trình duyệt một hàng.
 * Phím gõ liền tay của một việc được đi liền nhau (0.41.3): sau mỗi phím, hàng giữ chỗ burstGapMs cho lệnh kế
 * tiếp của đúng việc đó. Ô giờ của Facebook nhận từng số một, chậm vài giây giữa hai số thì nó coi như gõ lại:
 * ngày 25/12 gõ 11:30 ra 11:00 vì một cú bấm 7,5 giây của việc khác chen vào giữa số 3 và số 0.
 */
export class InputLanes {
  private readonly lanes = new Map<string, Lane>();
  /** Một chuỗi phím chỉ bắt việc khác chờ tối đa maxBurstMs, sau đó tới lượt người đứng đầu hàng. */
  constructor(public waitMs = 45_000, private readonly now = () => Date.now(), public burstGapMs = 1_500, public maxBurstMs = 10_000) {}

  holder(key: string) { return this.lanes.get(key)?.holder; }

  async run<T>(key: string, label: string, fn: () => Promise<T>, who?: string, typing = false): Promise<T> {
    let lane = this.lanes.get(key);
    if (!lane) this.lanes.set(key, lane = { waiting: [] });
    const mine = lane;
    let from = 0;
    await new Promise<void>((resolve, reject) => {
      const turn: LaneTurn = { who, go: () => {
        clearTimeout(timer);
        const since = this.now();
        from = mine.kept && mine.kept.who === who ? mine.kept.from : since;
        mine.holder = { label, since };
        resolve();
      } };
      const timer = setTimeout(() => {
        // Bỏ lượt: rời hàng, người sau vẫn chờ đúng thứ tự.
        mine.waiting.splice(mine.waiting.indexOf(turn), 1);
        const held = mine.holder;
        reject(new Error(`ban_phim_that_dang_ban: ${held ? `${held.label} đang gõ/bấm thật từ ${Math.round((this.now() - held.since) / 1000)} giây trước` : "luồng khác đang gõ/bấm thật"}; ` +
          `đã chờ ${Math.round(this.waitMs / 1000)} giây. Chưa gõ, chưa bấm gì. Thử lại sau ít phút.`));
      }, this.waitMs);
      mine.waiting.push(turn);
      this.next(key, mine);
    });
    try { return await fn(); }
    finally {
      const now = this.now();
      if (!mine.waiting.length) from = now; // chưa ai phải chờ chuỗi phím này
      mine.holder = undefined;
      mine.kept = typing && who !== undefined && now - from < this.maxBurstMs ? { who, from, until: now + this.burstGapMs } : undefined;
      this.next(key, mine);
    }
  }

  private next(key: string, lane: Lane) {
    clearTimeout(lane.timer);
    if (lane.holder) return;
    const left = lane.kept ? lane.kept.until - this.now() : 0;
    if (left <= 0) lane.kept = undefined;
    if (!lane.waiting.length) { if (!lane.kept) this.lanes.delete(key); return; }
    const i = lane.kept ? lane.waiting.findIndex(turn => turn.who === lane.kept!.who) : 0;
    if (i >= 0) lane.waiting.splice(i, 1)[0].go();
    else lane.timer = setTimeout(() => this.next(key, lane), left);
  }
}
export const describeOwner = shown;
