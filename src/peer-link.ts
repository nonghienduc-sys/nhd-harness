// 0.48.0: hai Harness của cùng một người hỏi nhau.
//
// Mỗi máy đã có sẵn một địa chỉ cố định cho AI gọi vào. Hai máy dùng lại chính đường đó: máy này hỏi được máy kia thì AI cũng gọi được máy kia.
// Câu hỏi và câu trả lời đều ký bằng một khóa chung chỉ nằm trong cấu hình của hai máy. Sai chữ ký thì nhận 404, y như đường dẫn không có.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Request, Response } from "express";

export type PeerSettings = {
  /** Địa chỉ cố định của máy kia, ví dụ https://may-ban.example.com */
  url: string;
  /** Tên connector của máy kia, đúng như AI nhìn thấy. */
  connector: string;
  /** Khóa chung, từ 32 ký tự. Không bao giờ ra khỏi hai máy. */
  secret: string;
  /** Gọi máy kia là gì khi chưa hỏi được nó lần nào. */
  name?: string;
  /** Thư mục chung, đường dẫn nhìn từ máy này: tệp lớn đi qua đây thay vì qua mạng ngoài. */
  drop?: string;
  /** false: chỉ nói cho AI biết, không chặn lệnh mở nhầm máy. */
  guard?: boolean;
};

const MIN_SECRET = 32, SKEW_MS = 5 * 60_000, NONCES_KEPT = 5_000;
const HEADER = "x-nhd-peer", BODY = "x-nhd-body";
/** Mạng di động hay rơi gói, làm một kết nối kẹt mấy giây. Chờ tới phần này của thời hạn mà chưa có lời đáp thì hỏi thêm một câu qua kết nối khác. */
const ASK_AT = [0, 0.3, 0.6];

/** Thiếu địa chỉ hay khóa thì coi như không có máy kia: mọi thứ chạy như trước 0.48.0. Khóa không gửi lại thì giữ khóa cũ. */
export function resolvePeer(value: unknown, old?: PeerSettings): PeerSettings | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = { ...(old ?? {}), ...value } as Record<string, unknown>;
  const text = (x: unknown, most: number) => typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, most) : "";
  const secret = text(raw.secret, 200) || old?.secret || "";
  let url: URL;
  try { url = new URL(text(raw.url, 300)); } catch { return undefined; }
  if (url.protocol !== "https:" && !/^(?:127\.0\.0\.1|localhost)$/.test(url.hostname)) return undefined;
  if (secret.length < MIN_SECRET) return undefined;
  const name = text(raw.name, 60), drop = text(raw.drop, 300);
  return { url: url.origin, connector: text(raw.connector, 60) || "của máy kia", secret, ...(name ? { name } : {}), ...(drop ? { drop } : {}), ...(raw.guard === false ? { guard: false } : {}) };
}

/** Cho bảng điều khiển: có ghép hay chưa, không kèm khóa. */
export const shownPeer = (peer?: PeerSettings) => peer && { ...peer, secret: undefined, paired: true };

const digest = (body: Buffer | string) => createHash("sha256").update(body).digest("hex");
const sign = (secret: string, ...parts: string[]) => createHmac("sha256", secret).update(parts.join("\n")).digest("hex");
/** So theo byte: chữ ký giả có chữ lạ thì cùng số chữ mà khác số byte, timingSafeEqual sẽ báo lỗi thay vì trả "sai". */
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";

/** Máy kia không trả lời, hoặc trả lời mà không phải nó. off: đường hầm báo sau nó không còn máy nào, tức là máy ấy tắt, ngủ hay mất mạng. */
export class PeerUnreachable extends Error {
  constructor(message: string, readonly off = false) { super(message); }
}

export class PeerLink {
  /** Mã đã dùng, để một câu hỏi bị chép lại không chạy lần nữa. */
  private readonly used = new Map<string, number>();

  constructor(private readonly settings: () => PeerSettings | undefined, private readonly options: { fetch?: typeof fetch; now?: () => number } = {}) {}

  private now() { return (this.options.now ?? Date.now)(); }

  /**
   * Hỏi máy kia một câu. Lỗi nào cũng là "không hỏi được"; câu từ chối của máy kia nằm trong kết quả.
   * Lời đáp nào về trước thì dùng. Câu có phần thân làm hiện một thứ ở máy kia, nên chỉ gửi đúng một lần.
   */
  async ask<T = Record<string, unknown>>(path: string, { body, timeoutMs }: { body?: Buffer; timeoutMs: number }): Promise<T> {
    const peer = this.settings();
    if (!peer) throw new PeerUnreachable("chưa ghép hai máy");
    const stop = new AbortController(), late = setTimeout(() => stop.abort(Object.assign(new Error("late"), { name: "TimeoutError" })), timeoutMs);
    try {
      const said = await Promise.any((body ? [0] : ASK_AT).map(async part => {
        if (part) await sleep(part * timeoutMs, undefined, { signal: stop.signal });
        return this.once(peer, path, body, stop.signal, timeoutMs);
      }));
      if (said instanceof PeerUnreachable) throw said;
      return JSON.parse(said) as T;
    } catch (error) {
      throw error instanceof AggregateError ? error.errors[0] : error;
    } finally {
      clearTimeout(late);
      stop.abort();
    }
  }

  /** Một lượt hỏi. Có lời đáp, kể cả lời từ chối, thì trả về; không có lời đáp nào thì ném lỗi. */
  private async once(peer: PeerSettings, path: string, body: Buffer | undefined, signal: AbortSignal, timeoutMs: number): Promise<string | PeerUnreachable> {
    const method = body ? "POST" : "GET", time = String(this.now()), nonce = randomBytes(16).toString("hex"), hash = digest(body ?? "");
    let status = 0, text = "", signed = "";
    try {
      const reply = await (this.options.fetch ?? fetch)(peer.url + path, {
        method, redirect: "error", signal,
        headers: { [HEADER]: [time, nonce, sign(peer.secret, "ask", method, path, time, nonce, hash)].join("."), [BODY]: hash, ...(body ? { "content-type": "application/octet-stream" } : {}) },
        ...(body ? { body: new Uint8Array(body) } : {}),
      });
      status = reply.status;
      signed = reply.headers.get(HEADER) ?? "";
      text = await reply.text();
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      throw new PeerUnreachable(name === "TimeoutError" || name === "AbortError" ? `máy ấy không trả lời trong ${Math.round(timeoutMs / 100) / 10} giây` : "không nối được tới máy ấy");
    }
    if (signed && same(signed, sign(peer.secret, "answer", nonce, digest(text)))) return text;
    // 5xx không có chữ ký là lời của đường hầm: phía sau nó không còn máy nào.
    return status >= 500 ? new PeerUnreachable("máy ấy đang tắt, ngủ hoặc mất mạng", true)
      : new PeerUnreachable(status === 404 ? "máy ấy chưa ghép với máy này, hoặc giờ hai máy lệch nhau" : `câu trả lời lạ (HTTP ${status})`);
  }

  /** Cổng vào, chạy trước khi đọc phần thân: đúng khóa, đúng giờ, chưa dùng lần nào. */
  admit(request: Request, response: Response): string | null {
    const peer = this.settings(), [time = "", nonce = "", given = ""] = one(request.headers[HEADER]).split("."), now = this.now();
    const hash = one(request.headers[BODY]);
    const ok = Boolean(peer) && /^\d{10,16}$/.test(time) && /^[0-9a-f]{32}$/.test(nonce) && /^[0-9a-f]{64}$/.test(hash) && Math.abs(now - Number(time)) <= SKEW_MS
      && same(given, sign(peer!.secret, "ask", request.method, request.originalUrl, time, nonce, hash)) && !this.used.has(nonce);
    if (!ok) { response.status(404).end(); return null; }
    for (const [old, at] of this.used) { if (now - at <= 2 * SKEW_MS && this.used.size < NONCES_KEPT) break; this.used.delete(old); }
    this.used.set(nonce, now);
    return nonce;
  }

  /** Phần thân đọc được có đúng là phần đã ký không. */
  intact(request: Request): boolean {
    return digest(Buffer.isBuffer(request.body) ? request.body : "") === one(request.headers[BODY]);
  }

  answer(response: Response, nonce: string, value: unknown): void {
    const peer = this.settings(), text = JSON.stringify(value);
    if (!peer) { response.status(404).end(); return; }
    response.set({ [HEADER]: sign(peer.secret, "answer", nonce, digest(text)), "cache-control": "no-store" }).type("application/json").send(text);
  }
}
