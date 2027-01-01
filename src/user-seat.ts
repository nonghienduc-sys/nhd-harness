// 0.48.0: người dùng đang ngồi ở máy nào.
//
// Một người, nhiều máy, mỗi máy một Harness. Từ 0.46.1 AI biết nó đang làm trên máy nào, nhưng chưa ai nói cho nó biết người dùng ngồi ở đâu: mã QR,
// trang đăng nhập, tệp "mở cho xem" hiện ra ở một máy không có ai, rồi AI bảo họ nhìn vào đó.
// Dấu hiệu chắc nhất là lần cuối có người chạm chuột hay bàn phím. Việc Harness làm ngầm không đổi số này: đo 01/01/2027, trình duyệt ở một máy
// được AI điều khiển suốt tối mà máy ấy vẫn báo hơn hai giờ không ai chạm, còn máy họ đang ngồi báo dưới nửa giây. Mỗi lần đo mất 60 tới 90 mili giây.
import { execFile } from "node:child_process";
import { machineKindVi, machineNameVi, type MachineSettings } from "./machine.js";
import { PeerLink, PeerUnreachable, type PeerSettings } from "./peer-link.js";
import { resolveUserPython } from "./python-run.js";
import { witness } from "./run-witness.js";
import { keepsHere, type Shown } from "./show-command.js";
import { safeProcessEnvironment } from "./terminal.js";

/** Lần cuối có người chạm vào máy, theo đồng hồ của máy này. locked: màn hình đang khóa, tức là họ đã đứng dậy. */
export type Touch = { at: number; locked: boolean };
export type Seat = {
  /** here: máy này. there: máy kia. both: vừa dùng cả hai. away: không ở máy nào. unknown: không đủ tin để nói. */
  place: "here" | "there" | "both" | "away" | "unknown";
  /** Chắc tới mức chặn được một lệnh mở nhầm máy. */
  sure: boolean;
  mine: Touch | null; theirs: Touch | null;
  /** Máy kia tên gì, khi nó đã trả lời. */
  other?: string;
  /** Vì sao lần này không hỏi được máy kia. Khi đó theirs là lần chạm đã biết từ lần hỏi trước, nếu có. */
  silent?: string;
};
export type PeerPresence = { idle_s: number | null; locked: boolean; machine: string };

const SECOND = 1_000, MINUTE = 60 * SECOND;
/** Vừa dùng. Một lời nhờ gửi từ máy tính thì máy ấy vừa được gõ xong, nên lâu hơn mức này là họ nhắn từ điện thoại hay đã rời máy. */
const RECENT = 10 * MINUTE;
/** Lâu hơn nữa thì máy dùng gần nhất cũng không nói lên điều gì. */
const AWAY = 60 * MINUTE;
/** Dưới mức này là họ đang đổi qua đổi lại giữa hai máy. */
const SWITCHING = 2 * MINUTE;
/** Máy đã tắt hay ngủ: không có ai ngồi đó, dù vừa chạm xong. Gập laptop rồi sang máy bàn là chuyện thường ngày. */
const GONE: Touch = { at: 0, locked: true };
const OWN_FRESH = 3 * SECOND, PEER_FRESH = 15 * SECOND, WARM = MINUTE, NOTICE_FRESH = 2 * MINUTE, ASK_MS = 4_000, CHATS_KEPT = 500;

const LAST_INPUT_PY = `import ctypes,json
from ctypes import wintypes as w
u,k,t=ctypes.WinDLL("user32"),ctypes.WinDLL("kernel32"),ctypes.WinDLL("wtsapi32")
class L(ctypes.Structure): _fields_=[("n",w.UINT),("t",w.DWORD)]
i=L(ctypes.sizeof(L),0)
if not u.GetLastInputInfo(ctypes.byref(i)): raise SystemExit(3)
k.GetTickCount.restype=w.DWORD
idle=((k.GetTickCount()-i.t)&0xffffffff)/1000
s,b,n,locked=w.DWORD(),ctypes.c_void_p(),w.DWORD(),False
k.ProcessIdToSessionId(k.GetCurrentProcessId(),ctypes.byref(s))
q=t.WTSQuerySessionInformationW
q.argtypes=[w.HANDLE,w.DWORD,ctypes.c_int,ctypes.POINTER(ctypes.c_void_p),ctypes.POINTER(w.DWORD)]
if q(None,s.value,25,ctypes.byref(b),ctypes.byref(n)):
    if n.value>=20: locked=ctypes.c_int.from_address(b.value+16).value==0
    t.WTSFreeMemory(b)
print(json.dumps({"idle":idle,"locked":locked}))`;
/** Máy không có Python: cùng câu hỏi, chậm hơn chừng mười lần. */
const LAST_INPUT_PS = `$m='[DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LII i); [StructLayout(LayoutKind.Sequential)] public struct LII { public uint n; public uint t; } public static uint Idle(){ var i=new LII(); i.n=8; if(!GetLastInputInfo(ref i)) throw new Exception("no input info"); return unchecked((uint)Environment.TickCount-i.t); }'
$u=Add-Type -MemberDefinition $m -Name Seat -Namespace Nhd -UsingNamespace System.Runtime.InteropServices -PassThru | Select-Object -First 1
@{idle=([Nhd.Seat]::Idle()/1000);locked=[bool](Get-Process LogonUI -ErrorAction SilentlyContinue)} | ConvertTo-Json -Compress`;

const answerOf = (file: string, args: string[], ms: number) => new Promise<{ idle: number; locked: boolean }>((done, fail) => {
  execFile(file, args, { windowsHide: true, timeout: ms, env: safeProcessEnvironment() }, (error, stdout) => {
    try { if (error) throw error; const { idle, locked } = JSON.parse(stdout.trim()); if (!(idle >= 0)) throw new Error("idle"); done({ idle, locked: locked === true }); } catch (bad) { fail(bad); }
  });
});
/** Bao nhiêu giây rồi chưa ai chạm máy này. Không đo được thì null. */
async function lastInput(python?: string): Promise<{ idle: number; locked: boolean } | null> {
  if (process.platform !== "win32") return null;
  return answerOf(resolveUserPython(python), ["-I", "-S", "-c", LAST_INPUT_PY], 4_000)
    .catch(() => answerOf("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", LAST_INPUT_PS], 8_000)).catch(() => null);
}

/** Từ hai lần chạm cuối suy ra chỗ ngồi. Máy đang khóa màn hình thì không có ai ngồi, dù vừa chạm. */
export function seatOf(mine: Touch | null, theirs: Touch | null, now: number): Pick<Seat, "place" | "sure"> {
  const age = (touch: Touch | null) => !touch || touch.locked ? Infinity : Math.max(0, now - touch.at), a = age(mine), b = age(theirs);
  if (!theirs) return mine && a <= RECENT ? { place: "here", sure: true } : { place: "unknown", sure: false };
  if (!mine) return b <= RECENT ? { place: "there", sure: false } : { place: "unknown", sure: false };
  if (Math.min(a, b) > AWAY) return { place: "away", sure: false };
  if (Math.max(a, b) < SWITCHING) return { place: "both", sure: false };
  return b < a ? { place: "there", sure: a - b >= MINUTE } : { place: "here", sure: true };
}

/** "12 giây", "46 phút", "2 giờ 46 phút". */
export function howLong(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / SECOND)), minutes = Math.round(seconds / 60), hours = Math.floor(minutes / 60);
  return seconds < 90 ? `${seconds} giây` : minutes < 60 ? `${minutes} phút` : hours >= 48 ? `${Math.floor(hours / 24)} ngày` : `${hours} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ""}`;
}

type Config = { machine?: MachineSettings; peer?: PeerSettings; documentTemplateTools?: { python?: string } };
type Options = { measure?: () => Promise<{ idle: number; locked: boolean } | null>; now?: () => number; audit?: (what: string, detail: Record<string, unknown>) => void };
type Kept<T> = { at: number; value: Promise<T> };

export class UserSeat {
  private mine?: Kept<Touch | null>;
  private theirs?: Kept<{ touch: Touch | null; other?: string; silent?: string; off?: boolean }>;
  /** Lần chạm cuối biết được ở máy kia. Mạng chập chờn thì nó vẫn đúng: từ đó tới nay họ chỉ có thể chạm thêm. */
  private known: Touch | null = null;
  /** Kết quả gần nhất, để những chỗ không được phép chờ vẫn có cái mà nói. */
  private last?: { at: number; seat: Seat };
  /** Chat nào đã được báo chỗ ngồi nào. */
  private readonly told = new Map<string, Seat["place"]>();
  private name?: string;
  private refused = 0;

  constructor(private readonly config: Config, readonly link: PeerLink, private readonly options: Options = {}) {}

  private now() { return (this.options.now ?? Date.now)(); }
  /** Chưa ghép máy kia thì phần này im lặng hoàn toàn. */
  get paired(): boolean { return Boolean(this.config.peer); }
  /** "laptop", "máy bàn (PC)". */
  private get here() { return machineKindVi(this.config); }
  get other(): string { return this.name ?? this.config.peer?.name ?? "máy kia"; }
  get connector(): string { return this.config.peer?.connector ?? ""; }

  private own(maxAge = OWN_FRESH): Promise<Touch | null> {
    const now = this.now();
    if (!this.mine || now - this.mine.at > maxAge) this.mine = { at: now, value: (this.options.measure ?? (() => lastInput(this.config.documentTemplateTools?.python)))()
      .then(found => found && { at: this.now() - found.idle * SECOND, locked: found.locked }).catch(() => null) };
    return this.mine.value;
  }

  private ask(maxAge: number) {
    const now = this.now();
    if (!this.theirs || now - this.theirs.at > maxAge) this.theirs = { at: now, value: this.link.ask<PeerPresence>("/peer/presence", { timeoutMs: ASK_MS })
      .then(({ idle_s, locked, machine }) => {
        if (machine) this.name = machine;
        if (typeof idle_s !== "number") return { touch: null, other: machine, silent: "máy ấy không đo được" };
        this.known = { at: this.now() - idle_s * SECOND, locked: locked === true };
        return { touch: this.known, other: machine };
      }).catch(error => {
        const off = error instanceof PeerUnreachable && error.off;
        if (off) this.known = null;
        return { touch: this.known, silent: error instanceof PeerUnreachable ? error.message : "câu trả lời lạ", off };
      }) };
    return this.theirs.value;
  }

  /** Cho máy kia: máy này có ai ngồi không. */
  async presence(): Promise<PeerPresence> {
    const touch = await this.own();
    return { idle_s: touch && Math.round(Math.max(0, this.now() - touch.at) / 100) / 10, locked: touch?.locked === true, machine: machineNameVi(this.config) };
  }

  /** Người dùng đang ngồi ở đâu. Hỏi cả hai máy cùng lúc, chậm nhất 4 giây; máy kia tắt thì câu trả lời về ngay. */
  async find(peerAge = PEER_FRESH): Promise<Seat> {
    const [mine, peer] = await Promise.all([this.own(), this.ask(peerAge)]), now = this.now(), seen = seatOf(mine, peer.off ? GONE : peer.touch, now);
    // Lần chạm đã cũ chứng minh được họ từng ở máy kia, không chứng minh được bây giờ họ không ở đó.
    const seat: Seat = { ...(peer.silent && !peer.off && seen.place !== "there" && seen.place !== "both" ? seatOf(mine, null, now) : seen), mine, theirs: peer.touch, ...(peer.other ? { other: peer.other } : {}), ...(peer.silent ? { silent: peer.silent } : {}) };
    this.last = { at: now, seat };
    return seat;
  }

  /** Đầu mỗi script: hỏi sẵn, không ai phải chờ. */
  warm(): void {
    if (this.paired && (!this.last || this.now() - this.last.at > WARM)) void this.find(WARM).catch(() => {});
  }

  private ago(touch: Touch | null) { return touch ? howLong(this.now() - touch.at) : "?"; }

  /** Một câu cho biết họ ngồi ở đâu, kèm số đo. */
  private where({ place, mine, theirs, silent }: Seat): string {
    const here = `${this.here} này`, mineAgo = this.ago(mine), theirAgo = this.ago(theirs);
    if (place === "there") return `Người dùng đang ngồi ở ${this.other} (chạm ${theirAgo} trước${silent ? ", theo lần hỏi được gần nhất" : ""}), KHÔNG ngồi ở ${here} (${mine?.locked ? "đang khóa màn hình" : mine ? `${mineAgo} không ai chạm` : "không đo được"}).`;
    if (place === "both") return `Người dùng đang dùng cả hai máy: ${here} chạm ${mineAgo} trước, ${this.other} ${theirAgo} trước.`;
    if (place === "here") return `Người dùng đang ngồi ở ${here} (chạm ${mineAgo} trước)${theirs && !silent ? `, không ở ${this.other} (${theirs.locked ? "đang khóa màn hình" : `${theirAgo} không ai chạm`})` : `. Chưa hỏi được ${this.other}: ${silent}`}.`;
    const both = [mine ? `${here} ${mineAgo}` : "", theirs && !silent ? `${this.other} ${theirAgo}` : ""].filter(Boolean).join(", ");
    return place === "away" ? `Không có ai ngồi ở máy nào (chưa chạm: ${both}${silent ? `; ${this.other}: ${silent}` : ""}).` : `Chưa biết người dùng ngồi ở đâu${both ? ` (chưa chạm: ${both})` : ""}${silent ? `; chưa hỏi được ${this.other}: ${silent}` : ""}.`;
  }

  /** Dòng "CHỖ NGỒI" trong kết quả brain_start: lượt đầu của mọi việc đều đọc tới. */
  async brief(): Promise<string> {
    if (!this.paired) return "";
    const seat = await this.find(), { place, mine, theirs } = seat, touched = [mine, theirs].filter(touch => touch && !touch.locked).map(touch => touch!.at);
    const open = "tools.office_open_for_user({path}) (nhận tệp và cả địa chỉ https://)";
    const quiet = place !== "away" && place !== "unknown" && this.now() - Math.max(...touched) > RECENT
      ? " Lâu rồi họ chưa chạm máy, có thể đã rời máy hay nhắn từ điện thoại: mã QR, mã có hạn thì hỏi trước khi mở." : "";
    const rule = place === "there" ? `Thứ họ phải nhìn hay bấm thì mở bằng ${open}, nó tự hiện ở máy họ ngồi. Trang mà họ phải đăng nhập, quét mã rồi bạn làm tiếp: làm cả đoạn ấy qua connector "${this.connector}", vì đăng nhập ở máy nào chỉ dùng được ở máy đó. Việc chạy nền cứ làm ở máy giữ dữ liệu.`
      : place === "here" || place === "both" ? `Thứ họ phải nhìn hay bấm thì mở ở đây, bằng ${open}.`
      : "Đừng mở gì cho họ nhìn hay bấm trên máy tính: gửi vào chat, hoặc hỏi họ sẽ ngồi máy nào rồi mới mở, nhất là mã QR vì nó hết hạn nhanh.";
    return `${this.where(seat)} ${rule}${quiet} Báo họ thì nói rõ thứ đó đang hiện ở máy nào.`;
  }

  /** brain_start vừa nói rồi: lần sau chỉ báo khi họ đổi chỗ. */
  heard(chat: string): void { if (this.last) this.note(chat, this.last.seat.place); }
  private note(chat: string, place: Seat["place"]) {
    this.told.delete(chat); this.told.set(chat, place);
    if (this.told.size > CHATS_KEPT) this.told.delete(this.told.keys().next().value!);
  }

  /** Một dòng kèm kết quả script khi họ vừa đổi máy, hoặc khi chat này chưa từng được báo mà họ đang ngồi máy khác. Không chờ ai. */
  notice(chat: string): string | null {
    const { at, seat } = this.last ?? {};
    if (!this.paired || !seat || this.now() - at! > NOTICE_FRESH || seat.place !== "there" && seat.place !== "here" || !seat.sure) return null;
    const before = this.told.get(chat);
    if (before === seat.place) return null;
    this.note(chat, seat.place);
    if (seat.place === "here") return before === "there" || before === "away" ? `Người dùng đã sang ngồi ở ${this.here} này: từ giờ thứ họ phải nhìn hay bấm thì mở ở đây.` : null;
    return `${this.where(seat)} Thứ họ phải nhìn hay bấm: tools.office_open_for_user({path}) tự mở ở máy họ ngồi (tệp và https://), hoặc connector "${this.connector}".`;
  }

  /** Script có dòng "HIEN O MAY NAY: lý do": người dùng bảo mở ở đây, hoặc thứ ấy chỉ có ở máy này. */
  private kept(text = ""): boolean { return keepsHere(text) || keepsHere(witness()?.script ?? ""); }

  /**
   * Trước khi hiện một thứ ra màn hình máy này. Người dùng chắc chắn đang ngồi máy khác thì dừng lại và chỉ đường, vì mở ở đây họ không thấy.
   * Không chắc, không hỏi được, hay không có ai ở máy nào thì vẫn cho mở.
   */
  async assertHere(shown: Shown | null, text?: string): Promise<void> {
    if (!shown || !this.paired || this.config.peer?.guard === false || this.kept(text)) return;
    const seat = await this.find();
    if (seat.place !== "there" || !seat.sure) return;
    this.refused++;
    this.options.audit?.("refused", { kind: shown.kind });
    const local = /^mở trang https?:\/\/(?:localhost|127\.|\[::1\])/i.test(shown.what);
    const way = shown.kind === "page" && !local ? ` Họ cần xem, đăng nhập hay quét mã: tools.office_open_for_user({path:'https://…', browser:'tên hồ sơ nếu cần đúng hồ sơ'}) tự mở ở máy họ ngồi. Sau đó còn làm tiếp trên trang ấy thì làm qua connector "${this.connector}", vì đăng nhập ở máy nào chỉ dùng được ở máy đó.`
      : shown.kind === "file" ? " tools.office_open_for_user({path}) tự mở tệp ở máy họ ngồi."
      : ` Họ cần biết trong đó có gì thì đọc rồi trả lời trong chat; việc thuộc máy kia thì làm qua connector "${this.connector}".`;
    throw new Error(`WRONG_SCREEN: chưa ${shown.what}. ${this.where(seat)} Hiện ở đây thì họ không thấy.${way} Họ bảo hiện ở máy này, hoặc thứ ấy chỉ có ở máy này: báo họ phải sang ${this.here} trước, rồi chạy lại với dòng ghi chú "HIEN O MAY NAY: lý do" trong script.`);
  }

  /** Mở cho họ xem thì mở ở máy nào. Máy chạm sau cùng thắng, kể cả khi họ đang đổi qua đổi lại. */
  async screen(): Promise<{ there: boolean; seat?: Seat }> {
    if (!this.paired || this.kept()) return { there: false };
    const seat = await this.find(), { mine, theirs, place } = seat;
    const there = place === "there" || place === "both" && theirs!.at > mine!.at;
    return { there, seat };
  }

  /** Câu kèm theo khi đã mở mà có thể họ không thấy. */
  unseen(seat?: Seat): string | null {
    return seat && (seat.place === "away" || seat.place === "unknown") ? `${this.where(seat)} Họ chỉ thấy khi về tới máy này.` : null;
  }

  status() {
    const { at, seat } = this.last ?? {};
    return { paired: this.paired, other: this.other, connector: this.connector, guard: this.config.peer?.guard !== false, refused: this.refused, last: seat ? { ...seat, at: new Date(at!).toISOString(), text: this.where(seat) } : null };
  }
}
