import { assertPaymentAction, isPaymentAction, normalizePaymentText, paymentBlockedMessage } from "./payment-policy.js";
import { assertOpenControl, openControlDenial, paymentControlMessage, isCredentialControl, resolveAccessMode, paymentControlMetaMatch, openControlMetaDenial, assertOpenControlMeta, type AccessModeSettings, type ControlMeta } from "./access-mode.js";
import { randomBytes, createHash } from "node:crypto";
import { realpath, stat, open, lstat, mkdir, rename, link, unlink } from "node:fs/promises";
import path from "node:path";
import { Store } from "./db.js";
import { classifyComposerText, composerChangedMessage, composerHasDraftMessage, isComposerLikeControl, isGuardedComposerUrl, resolveComposerDraftGuard, squashComposerText, COMPOSER_PREVIEW_LIMIT, type ComposerDraftGuardSettings, type OwnComposerFill } from "./composer-draft-guard.js";
import { normalizeKey, ruleForTask, type BrowserProfile, type ProjectRule } from "./browser-profiles.js";
import { mediaFolders } from "./media-folders.js";
import { InputLanes, TabOwnership, currentTabOwner, describeOwner, tabOwnerLabel } from "./tab-ownership.js";
import { noticed, pressed } from "./run-witness.js";
import { canonicalizeBrowserResource, createEphemeralOwnerId, resolveEphemeralOwnerId, resolveTaskRunId, runWithIndependentResourceContext } from "./resource-guard.js";
import { HARD_DENY_CAPABILITIES, isHardDeniedCapability, TaskAuthorizationService, TaskCapabilityAction, TaskCapabilityLeaseView, TaskCapabilityUse } from "./task-authorization.js";

export const BROWSER_SLOT_BASE = 1_000_000_000;
// Chromium tab IDs are signed 32-bit integers, and can exceed 1 billion.
// Reserve three billion-wide slots per identity so the requested offset
// formula remains injective even for native IDs above BROWSER_SLOT_BASE.
const MAX_NATIVE_TAB_ID = 0x7fffffff;
const BROWSER_SLOT_STRIDE = 3;
function validNativeTabId(id: number) {
  return Number.isInteger(id) && id >= 0 && id <= MAX_NATIVE_TAB_ID;
}

/** First extension build whose agent window stays visible (focus-emulation hold). */
/** Đọc trang không đổi gì trên trang nên chờ được lâu: lúc máy vừa quét nhóm vừa xuất phim, một lượt đọc mất tới 7 giây (đo 31/12/2026), hạn 8 giây cũ hay hụt. */
const READ_WAIT_MS = 20_000;
export const MIN_AGENT_WINDOW_EXTENSION = "0.5.17";

// A search/filter box is a read query, not a message draft, so typing into it never
// needs a compose lease. Deliberately narrow: single-line <input> only, recognised by
// type/role or a label that starts with a search word. Enter stays task-authorized.
export function isSearchInputMeta(meta?: { tag?: string; type?: string; role?: string; name?: string; contentEditable?: boolean } | null): boolean {
  if (!meta || meta.contentEditable || meta.tag !== "input") return false;
  if (meta.type === "search" || meta.role === "searchbox") return true;
  return (meta.type === "text" || meta.type === "") && /^\s*(?:tìm kiếm|tìm|search|filter|lọc)(?![\p{L}\p{N}])/iu.test(meta.name ?? "");
}

export function extensionAtLeast(version: string | undefined, minimum: string): boolean {
  const parse = (v: string) => v.split(".").map(part => Number.parseInt(part, 10) || 0);
  if (!version || !/^\d+(\.\d+)*$/.test(version)) return false;
  const a = parse(version), b = parse(minimum);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

export type BrowserIdentity = {
  browserId: string;
  brand: string;
  label: string;
  slot: number;
  userAgent: string;
  /** Extension manifest version reported by the browser; empty for old builds. */
  extensionVersion: string;
  /** v0.30.0: label the extension options page set (empty = none). */
  extensionLabel?: string;
  /** v0.30.0: brand the extension guessed from Client Hints (Cốc Cốc can claim "chrome"). */
  extensionBrand?: string;
  /** v0.30.0: browser + profile found on disk for this browserId. */
  profile?: BrowserProfile;
  firstSeenAt: string;
  lastSeenAt: string;
};

export type CocCocTabReport = {
  /** Server-wide unique tab id = browser slot * BROWSER_SLOT_BASE + nativeTabId. Slot 0 (legacy extension) keeps the native id. */
  tabId: number;
  nativeTabId: number;
  browserId: string;
  browser: string;
  browserLabel: string;
  windowId: number | null;
  agentWindow: boolean;
  url: string;
  title: string;
  active: boolean;
  focused: boolean;
  visible: boolean;
  bridgeVersion: string;
  lastSeenAt: string;
  discarded?: boolean;
  /** Chrome 132+: loaded but running nothing until the user opens it. */
  frozen?: boolean;
};

type CocCocControl = {
  selectorId: string;
  tag: string;
  role: string;
  name: string;
  text: string;
  type: string;
  href: string;
  value: string;
  disabled: boolean;
  formAssociated: boolean;
  download: boolean;
  contentEditable: boolean;
  bounds: { x: number; y: number; width: number; height: number } | null;
};

export type CocCocPointInput = { op: "shot" | "click" | "double_click" | "right_click" | "drag" | "move" | "wheel" | "type" | "key"; tabId: number; browser?: string; shotId?: string; x?: number; y?: number; toX?: number; toY?: number; text?: string; key?: string; repeat?: number; deltaX?: number; deltaY?: number; modifiers?: Array<"shift" | "ctrl" | "alt" | "meta">; grid?: number; compare?: boolean; mark?: boolean; waitMs?: number; taskRunId?: string };

type SelectorCache = {
  tabId: number;
  expiresAt: number;
  meta: Omit<CocCocControl, "selectorId">;
};

export type UploadMethod = "auto" | "debugger" | "datatransfer";
const UPLOAD_DEBUGGER_MAX = 1024 * 1024 * 1024;
const UPLOAD_TRANSFER_MAX = 25 * 1024 * 1024;
const UPLOAD_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".mp4", ".mov", ".m4v", ".webm"]);

function uploadPathInside(file: string, root: string) {
  const fold = (s: string) => process.platform === "win32" ? s.toLowerCase() : s;
  const relative = path.relative(fold(root), fold(file));
  return relative.length > 0 && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function localAbsoluteUploadPath(value: string) {
  return path.isAbsolute(value) && !/^[\\/]{2}/.test(value) && !value.split(/[\\/]/).includes("..") && !value.includes("\0")
    && (process.platform !== "win32" || (/^[A-Za-z]:[\\/]/.test(value) && !value.slice(2).includes(":")));
}

/**
 * 0.48.2: mỗi thư mục được phép, kèm nơi thật của nó. Windows cho dời cả Downloads sang ổ khác và để lại lối tắt (junction) ở chỗ cũ:
 * nơi thật ấy vẫn là thư mục của người dùng. Lối tắt nằm bên trong mà dẫn ra ngoài nơi thật thì vẫn bị chặn.
 */
async function mediaRoots() {
  const roots = mediaFolders().filter(localAbsoluteUploadPath).map(root => path.resolve(root));
  return Promise.all(roots.map(async root => {
    const real = await realpath(root).catch(() => root);
    return { root, real: localAbsoluteUploadPath(real) ? real : root };
  }));
}

/** anyType: tệp gửi qua ứng dụng nhắn tin (Zalo...) được mọi định dạng; tải lên web vẫn chỉ ảnh và video. */
export async function validateUploadPath(input: string, method: UploadMethod = "auto", anyType = false) {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!localAbsoluteUploadPath(input)) return fail("path_not_allowed");
  const roots = await mediaRoots();
  const requested = path.resolve(input);
  if (!roots.some(({ root, real }) => uploadPathInside(requested, root) || uploadPathInside(requested, real))) return fail("path_not_allowed");
  let canonical: string;
  try { canonical = await realpath(requested); } catch { return fail("file_not_found"); }
  if (!localAbsoluteUploadPath(canonical) || !roots.some(({ real }) => uploadPathInside(canonical, real))) return fail("path_not_allowed");
  if (!anyType && (!UPLOAD_EXTENSIONS.has(path.extname(requested).toLowerCase()) || !UPLOAD_EXTENSIONS.has(path.extname(canonical).toLowerCase()))) return fail("extension_not_allowed");
  let info;
  try { info = await stat(canonical); } catch { return fail("file_not_found"); }
  if (!info.isFile()) return fail("file_not_found");
  if (info.size > (method === "datatransfer" ? UPLOAD_TRANSFER_MAX : UPLOAD_DEBUGGER_MAX)) return fail("file_too_large");
  return { ok: true as const, canonical, fileName: path.basename(canonical), size: info.size };
}

const SAVE_IMAGE_MAX = 25 * 1024 * 1024;
const SAVE_IMAGE_MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const insideOrSame = (candidate: string, root: string) => path.relative(root, candidate) === "" || uploadPathInside(candidate, root);

export async function validateSaveImagePath(input: string, overwrite = false) {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!localAbsoluteUploadPath(input) || (process.platform === "win32" && input.split(/[\\/]/).slice(1).some(part => /[. ]$/.test(part)))) return fail("path_not_allowed");
  const requested = path.resolve(input);
  const allowed = (await mediaRoots()).find(({ root, real }) => uploadPathInside(requested, root) || uploadPathInside(requested, real));
  if (!allowed) return fail("path_not_allowed");
  const mime = SAVE_IMAGE_MIME[path.extname(requested).toLowerCase()];
  if (!mime) return fail("extension_not_allowed");
  const parent = path.dirname(requested);
  try {
    // Check each existing ancestor before creating anything: recursive mkdir alone
    // would follow a junction to an outside directory.
    const canonicalRoot = await realpath(allowed.root);
    if (!localAbsoluteUploadPath(canonicalRoot)) return fail("path_not_allowed");
    const base = uploadPathInside(requested, allowed.root) ? allowed.root : allowed.real;
    let current = base;
    for (const segment of path.relative(base, parent).split(path.sep).filter(Boolean)) {
      current = path.join(current, segment);
      try { await lstat(current); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return fail("path_not_allowed"); await mkdir(current, { recursive: true }); }
      const actual = await realpath(current);
      if (!localAbsoluteUploadPath(actual) || !insideOrSame(actual, canonicalRoot) || !(await stat(actual)).isDirectory()) return fail("path_not_allowed");
    }
    const canonicalParent = await realpath(parent);
    if (!localAbsoluteUploadPath(canonicalParent) || !insideOrSame(canonicalParent, canonicalRoot) || !(await stat(canonicalParent)).isDirectory()) return fail("path_not_allowed");
    const canonical = path.join(canonicalParent, path.basename(requested));
    if (!uploadPathInside(canonical, canonicalRoot)) return fail("path_not_allowed");
    try {
      const existing = await lstat(canonical);
      if (!existing.isFile() || existing.isSymbolicLink()) return fail("path_not_allowed");
      if (!overwrite) return fail("file_exists");
      if (!uploadPathInside(await realpath(canonical), canonicalRoot)) return fail("path_not_allowed");
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return fail("path_not_allowed"); }
    // 0.48.3: thư mục đã dời mà AI gọi theo chỗ cũ thì nêu lại chỗ cũ, chỗ người dùng biết.
    const moved = base === allowed.root && canonicalRoot.toLowerCase() !== allowed.root.toLowerCase();
    return { ok: true as const, canonical, canonicalParent, mime, shown: moved ? path.join(allowed.root, path.relative(canonicalRoot, canonical)) : canonical };
  } catch { return fail("path_not_allowed"); }
}

function imageHeader(bytes: Buffer): { mime: string; width?: number; height?: number } | null {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.readUInt32BE(8) === 13 && bytes.toString("ascii", 12, 16) === "IHDR")
    return { mime: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes.length >= 10 && ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)))
    return { mime: "image/gif", width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    for (let i = 2; i + 3 < bytes.length;) {
      if (bytes[i++] !== 0xff) break;
      while (i < bytes.length && bytes[i] === 0xff) i++;
      const marker = bytes[i++];
      if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = bytes.readUInt16BE(i);
      if (length < 2 || i + length > bytes.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length >= 8)
        return { mime: "image/jpeg", width: bytes.readUInt16BE(i + 5), height: bytes.readUInt16BE(i + 3) };
      i += length;
    }
    return { mime: "image/jpeg" };
  }
  if (bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    const chunk = bytes.toString("ascii", 12, 16);
    if (chunk === "VP8X" && bytes.length >= 30) return { mime: "image/webp", width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = bytes.readUInt32LE(21); return { mime: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 " && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a)
      return { mime: "image/webp", width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    return { mime: "image/webp" };
  }
  return null;
}

type BridgeCommand = {
  id: string;
  tabId: number;
  nativeTabId: number;
  browserId: string;
  type: "inspect" | "click" | "fill" | "edit_text" | "page_info" | "snapshot" | "scroll" | "focus" | "hover" | "select" | "press" | "real_target" | "wait_for" | "browser_command" | "screenshot";
  payload: Record<string, unknown>;
  createdAt: number;
  deliveredAt: number | null;
  expiresAt: number;
};

type ComposerDescriptor = { tag: string; role: string; name: string; type: string; contentEditable: boolean };

type BridgeResult = {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
};

export type CocCocClickRiskLevel = "low" | "moderate" | "high" | "critical";
export type CocCocClickRisk = {
  level: CocCocClickRiskLevel;
  category: string;
  reason: string;
  taskAuthorizationRequired: boolean;
  capabilityAction?: TaskCapabilityAction;
  hardDenied?: boolean;
};

export type CocCocWaitCondition =
  | { kind: "url"; equals?: string; contains?: string }
  | { kind: "title"; equals?: string; contains?: string }
  | { kind: "text"; contains: string }
  | { kind: "value"; selectorId: string; equals: string }
  | { kind: "ready"; state?: "interactive" | "complete" }
  | { kind: "no-navigation"; url: string };

type CocCocTaskAuthorizer = Pick<TaskAuthorizationService, "active" | "allows">
  & Partial<Pick<TaskAuthorizationService, "matchCapability" | "consumeCapability" | "activeCapabilities" | "hasCapabilityHistory">>;

const TASK_SCOPED_ACTION_PATTERN = /\b(send|submit|save|publish|post|create|confirm|apply|register|book|reserve|reply|comment)\b/i;
const BLOCKED_FIELD_PATTERN = /\b(password|passcode|otp|cvv|cvc|card\s*number|credit\s*card|bank\s*account|routing\s*number|upload|attach)\b/i;
const HARD_DENY_ACTION_RULES: Array<{ category: string; test: RegExp }> = [
  { category: "credentials", test: /\b(password|passcode|otp|two[-\s]*factor|2fa|seed\s*phrase|private\s*key|secret\s*key|api\s*key)\b/i },
  { category: "payment", test: /\b(pay|payment|checkout|billing)\b/i },
  { category: "purchase", test: /\b(purchase|buy\s*now|place\s*order|order\s*now)\b/i },
  { category: "transfer", test: /\b(transfer|wire|withdraw|withdrawal)\b/i },
  { category: "call", test: /\b(call|video\s*call|voice\s*call)\b/i },
];
const HIGH_ACTION_RULES: Array<{ category: string; capabilityAction: TaskCapabilityAction; test: RegExp; objective: RegExp }> = [
  { category: "delete", capabilityAction: "delete", test: /\b(delete|remove|trash|discard|erase)\b/i, objective: /\b(delete|remove|trash|discard|erase|x[oó]a|gỡ|loại bỏ)\b/i },
  { category: "upload", capabilityAction: "upload", test: /\b(upload|attach|choose\s*file|select\s*file)\b/i, objective: /\b(upload|attach|tải\s*lên|đính\s*kèm|gửi\s*file)\b/i },
  { category: "authentication", capabilityAction: "login", test: /\b(sign\s*in|log\s*in|login|sign\s*out|log\s*out|logout)\b/i, objective: /\b(sign\s*in|log\s*in|login|sign\s*out|log\s*out|logout|đăng\s*nhập|đăng\s*xuất)\b/i },
];

function safeHost(url: string) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

function boundedString(value: unknown, max: number) {
  return String(value ?? "").slice(0, max);
}

function normalizeBrowserName(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
}

const BRAND_ALIASES: Record<string, string> = {
  coccoc: "coccoc", coccocbrowser: "coccoc",
  chrome: "chrome", googlechrome: "chrome",
  edge: "edge", msedge: "edge", microsoftedge: "edge",
  brave: "brave", opera: "opera", firefox: "firefox", vivaldi: "vivaldi",
};
const BRAND_DISPLAY: Record<string, string> = { coccoc: "Cốc Cốc", chrome: "Chrome", edge: "Edge", brave: "Brave", opera: "Opera", firefox: "Firefox", vivaldi: "Vivaldi" };

function normalizeBrand(value: unknown) {
  const key = normalizeBrowserName(value);
  return Object.hasOwn(BRAND_ALIASES, key) ? BRAND_ALIASES[key] : (key.slice(0, 24) || "unknown");
}

type TabActionInput = { action: "list" | "open" | "activate" | "navigate" | "reload" | "back" | "forward" | "close"; tabId?: number; url?: string; active?: boolean; agentWindow?: boolean; backgroundMode?: boolean; acceptDialog?: boolean; taskRunId?: string; browser?: string; allowUserTab?: boolean };

export class CocCocBridgeService {
  private readonly tabs = new Map<number, CocCocTabReport>();
  private readonly syncedTabs = new Map<string, Set<number>>();
  private readonly browsers = new Map<string, BrowserIdentity>();
  private nextBrowserSlot = BROWSER_SLOT_STRIDE;
  private defaultBrowserId: string | null = null;
  private readonly nextWaiters = new Set<() => void>();
  private readonly commands = new Map<string, BridgeCommand>();
  private readonly waiters = new Map<string, { resolve: (value: BridgeResult) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private readonly selectors = new Map<string, SelectorCache>();
  private readonly sensorSmokeTabs = new Set<number>();
  private readonly fallbackTabLocks = new Map<string, { taskRunId: string; expiresAt: number }>();
  /** 0.25.4: tab thuộc việc đã mở nó; thao tác thật xếp hàng theo trình duyệt. */
  readonly tabOwners = new TabOwnership();
  readonly inputLanes = new InputLanes();
  private callerOwner(taskRunId?: string) {
    const task = resolveTaskRunId(taskRunId);
    return task ? tabOwnerLabel(task) : currentTabOwner();
  }
  private laneKey(tabId: unknown) {
    const tab = this.tabs.get(Number(tabId));
    return tab?.browserId || "legacy";
  }
  /** Chạy fn khi tới lượt gõ/bấm thật của trình duyệt này. debugger_busy lúc chưa gõ gì thì thử lại một lần. */
  private inInputLane<T>(tabId: unknown, what: string, taskRunId: string | undefined, fn: () => Promise<T>, typing = false): Promise<T> {
    const owner = this.callerOwner(taskRunId);
    const label = `${owner ? describeOwner(owner) : "lệnh không tên"} (${what}, tab ${Number(tabId)})`;
    return this.inputLanes.run(this.laneKey(tabId), label, async () => {
      try { return await fn(); }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/debugger_busy/.test(message) || !/da_go_chu=false|Nothing was clicked|nothing was attached|Chưa/i.test(message)) throw error;
        await new Promise(resolve => setTimeout(resolve, 1500));
        return fn();
      }
    }, owner ?? (what === "tab_open" ? undefined : `tab ${Number(tabId)}`), typing);
  }
  /** v0.24.82 composer draft guard: live settings getter (config.composerDraftGuard) and the last harness fill per tab. */
  composerDraftGuardSettings: () => ComposerDraftGuardSettings | null | undefined = () => undefined;
  accessModeSettings: () => AccessModeSettings | null | undefined = () => undefined;
  /** How long open waits for the new tab to connect before answering da_noi=false. */
  openConnectWaitMs = 6_000;
  private readonly composerFills = new Map<number, OwnComposerFill & { at: number; descriptor: ComposerDescriptor }>();

  constructor(readonly store: Store, private readonly taskAuthorizations?: CocCocTaskAuthorizer) {
    this.tabOwners.alive = owner => {
      if (!owner.startsWith("task:")) return true;
      try { const row = this.taskRow(owner.slice(5)); return !row || ["running", "waiting_confirmation"].includes(String(row.state ?? "")); }
      catch { return true; }
    };
  }

  private guardTabMutation(tabId: number | string, taskRunIdInput?: string, operation = "coc_coc_mutation") {
    const resource = canonicalizeBrowserResource("coccoc", tabId);
    const effectiveTaskRunId = resolveTaskRunId(taskRunIdInput);
    if (typeof tabId === "number" && operation !== "coc_coc_save_image" && operation !== "coc_coc_tab_open_owned") {
      this.tabOwners.assertUsable(tabId, this.callerOwner(effectiveTaskRunId), operation.replace(/^coc_coc_(tab_|action_)?/, ""));
    }
    const callerEphemeralOwner = resolveEphemeralOwnerId();
    if (typeof (this.store as Store)?.guardResources === "function") {
      const guard = this.store.guardResources([resource], {
        mode: "write",
        taskRunId: effectiveTaskRunId,
        ephemeralOwnerId: effectiveTaskRunId ? undefined : callerEphemeralOwner,
        operation,
      });
      const ownsLocalEphemeral = !effectiveTaskRunId && !callerEphemeralOwner && Boolean(guard?.ephemeralOwnerId);
      return {
        releaseEphemeral: () => {
          if (ownsLocalEphemeral && guard?.ephemeralOwnerId && typeof this.store.releaseEphemeralOwnerResources === "function") {
            this.store.releaseEphemeralOwnerResources(guard.ephemeralOwnerId, `${operation}_completed`);
          }
        },
      };
    }
    // Fallback for lightweight unit-test mock stores that do not instantiate SQLite Store.
    const now = Date.now();
    const fallbackOwner = effectiveTaskRunId ?? callerEphemeralOwner ?? createEphemeralOwnerId("op");
    const ownsLocalFallback = !effectiveTaskRunId && !callerEphemeralOwner;
    const existing = this.fallbackTabLocks.get(resource);
    if (existing && existing.expiresAt > now && existing.taskRunId !== fallbackOwner) {
      throw new Error(`Resource is busy: ${resource} is locked by task ${existing.taskRunId} in background mode (write).`);
    }
    if (effectiveTaskRunId) {
      const row = this.taskRow(effectiveTaskRunId);
      if (!row || !["running", "waiting_confirmation"].includes(String(row.state ?? ""))) {
        throw new Error(`Task run '${effectiveTaskRunId}' is not an active running task.`);
      }
    }
    this.fallbackTabLocks.set(resource, { taskRunId: fallbackOwner, expiresAt: now + 600_000 });
    return {
      releaseEphemeral: () => {
        if (ownsLocalFallback) {
          const cur = this.fallbackTabLocks.get(resource);
          if (cur && cur.taskRunId === fallbackOwner) {
            this.fallbackTabLocks.delete(resource);
          }
        }
      },
    };
  }

  // ---- Browser identity -------------------------------------------------
  // Every extension install reports a stable browserId (+ brand/label). Tab ids
  // are only unique inside one browser, so the server maps (browser, nativeTabId)
  // to a server-wide tabId. The legacy extension (no browserId) is slot 0 and
  // keeps native ids unchanged.
  private identify(input: Record<string, unknown>): BrowserIdentity {
    const rawId = String(input.browserId ?? "");
    if (rawId && !/^[A-Za-z0-9_-]{8,80}$/.test(rawId)) throw new Error("Invalid browserId.");
    const browserId = rawId;
    const now = new Date().toISOString();
    let identity = this.browsers.get(browserId);
    if (!identity) {
      identity = {
        browserId,
        brand: browserId ? normalizeBrand(input.browser) : "unknown",
        label: "",
        slot: browserId ? this.nextBrowserSlot : 0,
        userAgent: "",
        extensionVersion: "",
        firstSeenAt: now,
        lastSeenAt: now,
      };
      if (browserId) this.nextBrowserSlot += BROWSER_SLOT_STRIDE;
      this.browsers.set(browserId, identity);
    }
    if (browserId) {
      if (input.browser) identity.brand = normalizeBrand(input.browser);
      if (input.userAgent) identity.userAgent = boundedString(input.userAgent, 300);
      if (input.extensionVersion) identity.extensionVersion = boundedString(input.extensionVersion, 40);
    }
    if (input.browserLabel !== undefined) identity.extensionLabel = boundedString(input.browserLabel, 60).trim();
    if (browserId && input.browser) identity.extensionBrand = normalizeBrand(input.browser);
    this.applyProfile(identity);
    this.refreshProfile(identity);
    identity.lastSeenAt = now;
    return identity;
  }

  // ---- v0.30.0: browser profiles -----------------------------------------
  // Several Chrome profiles (and Cốc Cốc, whose Client Hints can say "Chrome")
  // all used to show up as label "Chrome". The resolver finds each browserId on
  // disk, so the label names the real browser and profile, e.g. "Chrome – Work".
  private profileResolver: ((browserId: string) => Promise<BrowserProfile | null>) | null = null;
  private readonly profileLookups = new Map<string, { at: number; pending?: Promise<void> }>();

  /** v0.32.0: project rules (task-name keywords -> one browser profile). */
  projectRules: () => ProjectRule[] = () => [];

  private profileKey(item: BrowserIdentity) {
    return item.profile ? normalizeKey(`${item.brand}:${item.profile.profileDir}`) : "";
  }

  /** The project rule of the code_run task making this call, if any. */
  private taskRule(): ProjectRule | null {
    const owner = currentTabOwner();
    if (!owner?.startsWith("viec:")) return null;
    try { return ruleForTask(owner.slice(5), this.projectRules()); } catch { return null; }
  }

  private allowedFor(rule: ProjectRule | null, item: BrowserIdentity) {
    return !rule || this.profileKey(item) === rule.hoSo;
  }

  /** Refuse a browser outside the profile of the task's project. Nothing has been done yet when this throws. */
  private assertProjectBrowser(item: BrowserIdentity, rule = this.taskRule()) {
    if (this.allowedFor(rule, item)) return item;
    const right = this.liveBrowsers().find(other => this.allowedFor(rule, other));
    const owner = String(currentTabOwner() ?? "").slice(5);
    throw new Error(`browser_sai_du_an: Việc "${owner}" thuộc dự án ${rule!.ten}, chỉ được dùng hồ sơ ${right ? `"${right.label}" (browserId=${right.browserId})` : `${rule!.hoSo} (chưa kết nối)`}, không dùng "${item.label}". Chưa làm gì.`);
  }

  setProfileResolver(resolver: ((browserId: string) => Promise<BrowserProfile | null>) | null) {
    this.profileResolver = resolver;
    this.profileLookups.clear();
    for (const identity of this.browsers.values()) { identity.profile = undefined; this.applyProfile(identity); this.refreshProfile(identity); }
  }

  private applyProfile(identity: BrowserIdentity) {
    const profile = identity.profile;
    if (profile?.vendor) identity.brand = profile.vendor;
    else if (identity.extensionBrand) identity.brand = identity.extensionBrand;
    const own = identity.extensionLabel ?? "";
    // A label that is only a brand name ("Chrome") says nothing about the profile.
    const ownIsBrand = !own || Object.hasOwn(BRAND_ALIASES, normalizeBrowserName(own));
    const display = BRAND_DISPLAY[identity.brand] ?? identity.brand;
    if (!identity.browserId) identity.label = own || identity.label || "Legacy";
    else if (!ownIsBrand) identity.label = own;
    else if (profile?.alias) identity.label = profile.alias;
    else if (profile) identity.label = `${display} – ${profile.name || profile.gaiaName || profile.profileDir}`;
    else identity.label = display;
  }

  private refreshProfile(identity: BrowserIdentity, force = false): Promise<void> | undefined {
    if (!this.profileResolver || !identity.browserId || (identity.profile && !force)) return;
    const seen = this.profileLookups.get(identity.browserId);
    if (seen?.pending) return seen.pending;
    if (!force && seen && Date.now() - seen.at < 5 * 60_000) return;
    const resolver = this.profileResolver;
    const entry: { at: number; pending?: Promise<void> } = { at: Date.now() };
    entry.pending = resolver(identity.browserId)
      .then(profile => { if (profile) identity.profile = profile; else if (force) identity.profile = undefined; this.applyProfile(identity); })
      .catch(() => undefined)
      .finally(() => { entry.pending = undefined; });
    this.profileLookups.set(identity.browserId, entry);
    return entry.pending;
  }

  /** listBrowsers after waiting (max 5 s) for profile lookups; refresh re-reads aliases and profiles. */
  async listBrowsersResolved(refresh = false) {
    const waits = this.liveBrowsers().map(item => this.refreshProfile(item, refresh)).filter(Boolean) as Promise<void>[];
    if (waits.length) await Promise.race([Promise.all(waits), new Promise(done => setTimeout(done, 5000))]);
    return this.listBrowsers();
  }

  private browserFresh(identity: BrowserIdentity) {
    return Date.now() - Date.parse(identity.lastSeenAt) < 60_000
      || [...this.tabs.values()].some(tab => tab.browserId === identity.browserId);
  }

  liveBrowsers() {
    this.prune();
    return [...this.browsers.values()].filter(item => this.browserFresh(item)).sort((a, b) => a.slot - b.slot);
  }

  listBrowsers() {
    const rule = this.taskRule();
    return this.liveBrowsers().map(item => ({
      browserId: item.browserId || "legacy",
      browser: item.brand,
      label: item.label,
      slot: item.slot,
      tabIdOffset: item.slot * BROWSER_SLOT_BASE,
      userAgent: item.userAgent,
      extensionVersion: item.extensionVersion || null,
      profile: item.profile ? { dir: item.profile.profileDir, name: item.profile.name, account: item.profile.account || null, accountName: item.profile.gaiaName || null, alias: item.profile.alias || null } : null,
      brandFromExtension: item.extensionBrand ?? null,
      // v0.32.0: inside a task of a project, preferred is that project's profile.
      preferred: rule ? this.allowedFor(rule, item) : Boolean(item.profile?.preferred),
      ...(rule ? { duAn: rule.ten, dungDuocChoViecNay: this.allowedFor(rule, item) } : {}),
      connectedTabs: [...this.tabs.values()].filter(tab => tab.browserId === item.browserId).length,
      lastSeenAt: item.lastSeenAt,
      default: this.defaultBrowserId === item.browserId,
    }));
  }

  private browserSummary(list = this.liveBrowsers()) {
    return list.map(item => `${item.brand}${item.label && item.label !== (BRAND_DISPLAY[item.brand] ?? "") ? ` "${item.label}"` : ""} (browserId=${item.browserId || "legacy"})`).join(", ");
  }

  /** Resolve a user-supplied browser hint (brand, label or browserId) to one live browser. */
  findBrowser(hint: string): BrowserIdentity {
    const live = this.liveBrowsers();
    const raw = String(hint ?? "").trim();
    const norm = normalizeBrowserName(raw);
    const brand = Object.hasOwn(BRAND_ALIASES, norm) ? BRAND_ALIASES[norm] : norm;
    let matches = live.filter(item => (item.browserId || "legacy") === raw);
    if (!matches.length && brand) matches = live.filter(item => item.brand === brand);
    if (!matches.length) matches = live.filter(item => normalizeBrowserName(item.label) === norm);
    // v0.30.0: profile name, account, alias or "chrome:Profile 6", then a unique part of the label.
    if (!matches.length) matches = live.filter(item => item.profile && [item.profile.alias, item.profile.name, item.profile.account, item.profile.gaiaName].some(v => v && normalizeBrowserName(v) === norm)
      || (item.profile && normalizeKey(`${item.brand}:${item.profile.profileDir}`) === normalizeKey(raw)));
    if (!matches.length && norm.length >= 3) matches = live.filter(item => [item.label, item.profile?.alias, item.profile?.name].some(v => v && normalizeBrowserName(v).includes(norm)));
    if (!matches.length) throw new Error(`browser_not_connected: Không có trình duyệt '${raw}' đang kết nối với NHD. Đang kết nối: ${this.browserSummary(live) || "không có"}.`);
    const rule = this.taskRule();
    if (rule && matches.length > 1) { const own = matches.filter(item => this.allowedFor(rule, item)); if (own.length === 1) matches = own; }
    if (matches.length === 1) return this.assertProjectBrowser(matches[0], rule);
    if (matches.length > 1) throw new Error(`browser_ambiguous: '${raw}' khớp ${matches.length} trình duyệt (${this.browserSummary(matches)}). Hãy truyền browserId cụ thể.`);
    return matches[0];
  }

  /** Pick the single live browser, the configured default, or fail so commands never go to a guessed browser. */
  private pickBrowser(hint?: string): BrowserIdentity {
    if (hint) return this.findBrowser(hint);
    const live = this.liveBrowsers();
    if (live.length === 0) throw new Error("bridge_missing: No Cốc Cốc/Chrome extension is currently connected to the NHD DOM bridge.");
    const rule = this.taskRule();
    if (rule) { const own = live.filter(item => this.allowedFor(rule, item)); return this.assertProjectBrowser(own[0] ?? live[0], rule); }
    if (live.length === 1) return live[0];
    const preferred = this.defaultBrowserId != null ? live.find(item => item.browserId === this.defaultBrowserId) : undefined;
    if (preferred) return preferred;
    // v0.30.0: the profile named macDinh in browser-profile-aliases.json.
    const marked = live.filter(item => item.profile?.preferred);
    if (marked.length === 1) return marked[0];
    throw new Error(`browser_ambiguous: Nhiều trình duyệt đang kết nối (${this.browserSummary(live)}). Truyền tham số browser ("coccoc", "chrome", nhãn hoặc browserId) để chọn trình duyệt đích, hoặc đặt trình duyệt mặc định.`);
  }

  setDefaultBrowser(hint: string | null) {
    this.defaultBrowserId = hint ? this.findBrowser(hint).browserId : null;
    return { ok: true, defaultBrowserId: this.defaultBrowserId === null ? null : this.defaultBrowserId || "legacy" };
  }

  /** Map a caller tab id (+ optional browser hint) to the owning browser and its native tab id. */
  private resolveTarget(tabId: number, hint?: string): { browser: BrowserIdentity; native: number; global: number } {
    if (!Number.isSafeInteger(tabId) || tabId < 0) throw new Error("Invalid tab_id.");
    const explicit = hint ? this.findBrowser(hint) : undefined;
    if (validNativeTabId(tabId)) {
      // Native IDs are also the global IDs of slot-0 legacy tabs.
      const legacy = this.browsers.get("");
      const browser = explicit ?? (legacy && this.browserFresh(legacy) && this.tabs.has(tabId) ? legacy : this.pickBrowser());
      return { browser, native: tabId, global: browser.slot * BROWSER_SLOT_BASE + tabId };
    }
    const owner = [...this.browsers.values()].find(item => item.slot > 0 && validNativeTabId(tabId - item.slot * BROWSER_SLOT_BASE));
    if (!owner || !this.browserFresh(owner)) throw new Error(`browser_not_connected: Cốc Cốc tab ${tabId} is not connected.`);
    if (explicit && explicit.browserId !== owner.browserId) throw new Error(`browser_mismatch: tab ${tabId} không thuộc trình duyệt '${hint}'.`);
    this.assertProjectBrowser(owner);
    return { browser: owner, native: tabId - owner.slot * BROWSER_SLOT_BASE, global: tabId };
  }

  /** Resolve the same target used by commands for background-mode checks. */
  targetTab(tabId?: number, hint?: string): CocCocTabReport | undefined {
    this.prune();
    if (tabId === undefined) return this.chooseSpecificTab(undefined, hint);
    return this.tabs.get(this.resolveTarget(tabId, hint).global);
  }

  private annotateTab(browser: BrowserIdentity, tab: unknown) {
    if (!tab || typeof tab !== "object") return tab;
    const raw = tab as Record<string, unknown>;
    const native = Number(raw.tabId);
    if (!validNativeTabId(native)) return tab;
    return { ...raw, tabId: browser.slot * BROWSER_SLOT_BASE + native, nativeTabId: native, browser: browser.brand, browserId: browser.browserId || "legacy", browserLabel: browser.label };
  }

  private annotateResult(browser: BrowserIdentity, result: unknown) {
    if (!result || typeof result !== "object") return result;
    const raw = { ...(result as Record<string, unknown>) };
    if (Array.isArray(raw.tabs)) raw.tabs = raw.tabs.map(tab => this.annotateTab(browser, tab));
    if (raw.tab) raw.tab = this.annotateTab(browser, raw.tab);
    if (typeof raw.tabId === "number" && validNativeTabId(raw.tabId)) {
      raw.nativeTabId = raw.tabId;
      raw.tabId += browser.slot * BROWSER_SLOT_BASE;
    }
    return raw;
  }

  status() {
    this.prune();
    const tabs = this.listTabs();
    return {
      connected: tabs.length > 0,
      connectedTabs: tabs.length,
      browsers: this.listBrowsers(),
      defaultBrowser: this.defaultBrowserId === null ? null : this.defaultBrowserId || "legacy",
      activeTab: this.chooseTab(false, undefined, false),
      pendingCommands: [...this.commands.values()].filter((item) => !item.deliveredAt).length,
      bridge: "coc-coc-extension",
      safetyPolicy: "risk-based-task-scoped-v2",
      actionPolicy: {
        safeNavigation: "automatic",
        ordinaryCommit: "active moderate task authorization required (plus capability lease consumption when leased)",
        sensitiveAction: "active high task authorization plus explicit objective scope required",
        hardDeny: [...HARD_DENY_CAPABILITIES],
        sensitiveFields: "blocked",
        arbitraryScriptExecution: "blocked",
        comprehensiveBrowserControl: true,
      },
    };
  }

  listTabs(browserHint?: string) {
    this.prune();
    const rule = browserHint ? null : this.taskRule();
    const only = browserHint ? this.findBrowser(browserHint).browserId : rule ? (this.liveBrowsers().find(item => this.allowedFor(rule, item))?.browserId ?? "\u0000none") : null;
    return [...this.tabs.values()].filter(tab => only === null || tab.browserId === only).sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return b.lastSeenAt.localeCompare(a.lastSeenAt);
    });
  }

  // The extension inventory is authoritative for tabs it has reported.
  // Legacy pulse-only tabs are left alone until their normal expiry.
  syncTabs(input: Record<string, unknown>) {
    if (!Array.isArray(input.tabs)) throw new Error("Cốc Cốc sync-tabs requires a tabs array.");
    const browser = this.identify(input);
    const current = new Set<number>();
    const now = new Date().toISOString();
    for (const value of input.tabs) {
      if (!value || typeof value !== "object") continue;
      const item = value as Record<string, unknown>;
      const nativeTabId = Number(item.tabId);
      const url = boundedString(item.url, 5000);
      if (!validNativeTabId(nativeTabId) || !/^https?:\/\//i.test(url)) continue;
      const tabId = browser.slot * BROWSER_SLOT_BASE + nativeTabId;
      const previous = this.tabs.get(tabId);
      if (previous && previous.url !== url) this.clearTabSelectors(tabId);
      current.add(tabId);
      this.tabs.set(tabId, {
        tabId, nativeTabId, browserId: browser.browserId, browser: browser.brand, browserLabel: browser.label, windowId: Number.isInteger(Number(item.windowId)) ? Number(item.windowId) : null,
        url, title: boundedString(item.title, 1000), active: Boolean(item.active), agentWindow: item.agentWindow === true,
        focused: previous?.focused === true && item.active === true,
        visible: Boolean(item.active), bridgeVersion: previous?.bridgeVersion ?? "",
        lastSeenAt: now, discarded: Boolean(item.discarded), ...(item.frozen === true ? { frozen: true } : {}),
      });
    }
    for (const tabId of [...(this.syncedTabs.get(browser.browserId) ?? [])]) if (!current.has(tabId)) this.closeTab(tabId);
    this.syncedTabs.set(browser.browserId, current);
    this.prune();
    return { ok: true, connectedTabs: [...this.tabs.values()].filter(tab => tab.browserId === browser.browserId).length, browserId: browser.browserId || "legacy", browser: browser.brand };
  }

  private takeNextCommands(browserId = "") {
    this.prune();
    const now = Date.now();
    return [...this.commands.values()]
      .filter(item => item.browserId === browserId && item.expiresAt > now && item.deliveredAt == null)
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(0, 4)
      .map(item => {
        item.deliveredAt = now;
        return { id: item.id, tabId: item.nativeTabId, type: item.type, payload: item.payload, expiresAt: item.expiresAt };
      });
  }

  nextCommands(input: Record<string, unknown> = {}) {
    const requested = Number(input.timeoutMs ?? 25_000);
    const timeout = Number.isFinite(requested) ? Math.max(0, Math.min(25_000, requested)) : 25_000;
    const browser = this.identify(input);
    const commands = this.takeNextCommands(browser.browserId);
    if (commands.length || timeout === 0) return Promise.resolve({ commands });
    return new Promise<{ commands: ReturnType<CocCocBridgeService["takeNextCommands"]> }>(resolve => {
      const wake = () => {
        const available = this.takeNextCommands(browser.browserId);
        if (available.length) {
          clearTimeout(timer);
          this.nextWaiters.delete(wake);
          resolve({ commands: available });
        }
      };
      const timer = setTimeout(() => {
        this.nextWaiters.delete(wake);
        resolve({ commands: [] });
      }, timeout);
      this.nextWaiters.add(wake);
    });
  }

  private timeoutError(command: BridgeCommand | undefined, message: string) {
    const tab = command && this.tabs.get(command.tabId);
    const code = tab?.discarded || tab?.frozen ? "tab_sleeping"
      : command?.deliveredAt != null ? "page_slow" : "bridge_missing";
    return new Error(`${code}: ${message}`);
  }

  pulse(input: Record<string, unknown>) {
    const nativeTabId = Number(input.tabId);
    if (!validNativeTabId(nativeTabId)) throw new Error("Cốc Cốc bridge pulse requires a valid tabId.");
    const browser = this.identify(input);
    const tabId = browser.slot * BROWSER_SLOT_BASE + nativeTabId;
    const report: CocCocTabReport = {
      tabId, nativeTabId, browserId: browser.browserId, browser: browser.brand, browserLabel: browser.label,
      windowId: Number.isInteger(Number(input.windowId)) ? Number(input.windowId) : null,
      url: boundedString(input.url, 5000),
      title: boundedString(input.title, 1000),
      active: Boolean(input.active),
      agentWindow: input.agentWindow === true,
      focused: Boolean(input.focused),
      visible: input.visible !== false,
      bridgeVersion: boundedString(input.bridgeVersion, 100),
      lastSeenAt: new Date().toISOString(),
      discarded: false,
    };
    if (!/^https?:\/\//i.test(report.url)) throw new Error("Cốc Cốc DOM bridge accepts HTTP/HTTPS pages only.");
    if (this.tabs.get(tabId)?.url !== report.url) this.clearTabSelectors(tabId);
    this.tabs.set(tabId, report);
    this.prune();
    const now = Date.now();
    const commands = [...this.commands.values()]
      .filter((item) => item.tabId === tabId && item.browserId === browser.browserId && item.expiresAt > now && item.deliveredAt == null)
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(0, 4)
      .map((item) => {
        item.deliveredAt = now;
        return { id: item.id, type: item.type, payload: item.payload, expiresAt: item.expiresAt };
      });
    return { ok: true, commands };
  }

  closeNativeTab(tabIdInput: unknown, browserInput: Record<string, unknown> = {}) {
    const native = Number(tabIdInput);
    if (!validNativeTabId(native)) return { ok: false };
    return this.closeTab(this.identify(browserInput).slot * BROWSER_SLOT_BASE + native);
  }

  closeTab(tabIdInput: unknown) {
    const tabId = Number(tabIdInput);
    if (!Number.isSafeInteger(tabId) || tabId < 0) return { ok: false };
    this.tabOwners.release(tabId);
    this.tabs.delete(tabId);
    for (const set of this.syncedTabs.values()) set.delete(tabId);
    this.sensorSmokeTabs.delete(tabId);
    for (const [key, selector] of this.selectors) if (selector.tabId === tabId) this.selectors.delete(key);
    for (const command of this.commands.values()) {
      if (command.tabId !== tabId) continue;
      // Lệnh nền (mở, liệt kê, chụp hay đóng một tab khác) chỉ mượn tab này làm đường đi: Tiện ích vẫn làm và vẫn trả lời.
      if ((command.type === "browser_command" || command.type === "screenshot") && command.payload.tabId !== command.nativeTabId) continue;
      const waiter = this.waiters.get(command.id);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("bridge_missing: Cốc Cốc tab closed before the DOM command completed."));
        this.waiters.delete(command.id);
      }
      this.commands.delete(command.id);
    }
    return { ok: true };
  }

  resolveResult(input: Record<string, unknown>, imageResultOnly = false) {
    const id = boundedString(input.id, 200);
    const command = this.commands.get(id);
    if (!command || command.browserId !== String(input.browserId ?? "")) return { ok: false, ignored: true };
    const saveImage = command.type === "browser_command" && command.payload.action === "save_image";
    if (saveImage !== imageResultOnly) return { ok: false, ignored: true };
    const waiter = this.waiters.get(id);
    const bridgeResult: BridgeResult = {
      id,
      ok: input.ok === true,
      result: input.result,
      error: input.ok === true ? undefined : (() => {
        const message = boundedString(input.error || "Cốc Cốc DOM command failed.", 2000);
        return /^(tab_sleeping|bridge_missing|page_slow|unsaved_changes|close_not_confirmed|option_not_found|option_ambiguous|dropdown_not_opened|control_disabled|not_persisted):/.test(message) ? message : `page_slow: ${message}`;
      })(),
    };
    this.commands.delete(id);
    if (waiter) {
      clearTimeout(waiter.timer);
      this.waiters.delete(id);
      waiter.resolve(bridgeResult);
    }
    return { ok: true };
  }

  async inspect(query = "", limit = 200, tabId?: number, browser?: string) {
    const tab = this.chooseSpecificTab(tabId, browser);
    const response = await this.issue(tab.tabId, "inspect", { query: query.slice(0, 500), limit: Math.max(1, Math.min(limit, 500)) }, READ_WAIT_MS);
    if (!response.ok) throw new Error(response.error || "Cốc Cốc DOM inspection failed.");
    const raw = response.result as { page?: Record<string, unknown>; controls?: Array<Record<string, unknown>>; total?: number; truncated?: boolean } | undefined;
    const controls = Array.isArray(raw?.controls) ? raw!.controls! : [];
    const expiresAt = Date.now() + 5 * 60_000;
    const normalized: CocCocControl[] = controls.slice(0, Math.max(1, Math.min(limit, 500))).map((item) => {
      const selectorId = boundedString(item.selectorId, 200);
      if (!selectorId) throw new Error("Cốc Cốc DOM bridge returned an invalid selector.");
      const meta: Omit<CocCocControl, "selectorId"> = {
        tag: boundedString(item.tag, 60), role: boundedString(item.role, 100), name: boundedString(item.name, 300), text: boundedString(item.text, 500),
        type: boundedString(item.type, 100), href: boundedString(item.href, 5000), value: boundedString(item.value, 500), disabled: Boolean(item.disabled),
        formAssociated: Boolean(item.formAssociated), download: Boolean(item.download), contentEditable: Boolean(item.contentEditable), bounds: item.bounds && typeof item.bounds === "object" ? item.bounds as CocCocControl["bounds"] : null,
      };
      this.selectors.set(selectorId, { tabId: tab.tabId, expiresAt, meta });
      return { selectorId, ...meta };
    });
    this.prune();
    this.store.audit("coc_coc_inspect", "success", { tabId: tab.tabId, url: tab.url, returned: normalized.length, query: query.slice(0, 200) });
    return { page: raw?.page ?? { title: tab.title, url: tab.url }, controls: normalized, total: Number(raw?.total ?? normalized.length), truncated: Boolean(raw?.truncated) };
  }

  /** Tên trang để kể lại đã bấm ở đâu. */
  private siteOf(tabId: number): string { try { return new URL(this.tabs.get(tabId)?.url ?? "").hostname.replace(/^www\./, ""); } catch { return ""; } }

  assessClick(selectorId: string): CocCocClickRisk {
    const cached = this.resolveSelector(selectorId);
    return this.assessClickMeta(cached.meta);
  }

  async click(selectorId: string, taskRunId?: string) {
    const cached = this.resolveSelector(selectorId);
    if (cached.meta.disabled) throw new Error("Cốc Cốc control is disabled.");
    const effectiveTaskRunId = resolveTaskRunId(taskRunId);
    this.assertNoTransactionOtp(cached.tabId, cached.meta);
    const risk = this.assessClickMeta(cached.meta);
    const authorization = this.requireAuthorization(risk, effectiveTaskRunId);
    const tabGuard = this.guardTabMutation(cached.tabId, effectiveTaskRunId, "coc_coc_click");
    try {
      const isSend = risk.capabilityAction === "send" || risk.capabilityAction === "submit";
      // No await unless the guard applies: callers and tests rely on the click command being queued in the same tick.
      if (isSend && this.composerSendCheckApplies(cached.tabId)) await this.assertComposerSafeToSend(cached.tabId, "coc_coc_click");
      const capabilityUse = this.consumeTabCapabilityIfApplicable(cached.tabId, risk, effectiveTaskRunId);
      const response = await this.issue(cached.tabId, "click", { selectorId }, 8000);
      if (!response.ok) throw new Error(response.error || "Cốc Cốc click failed.");
      if (isSend) this.composerFills.delete(cached.tabId);
      this.clearTabSelectors(cached.tabId);
      this.store.audit("coc_coc_click", "success", {
        tabId: cached.tabId,
        selectorId,
        risk,
        taskRunId: effectiveTaskRunId ?? null,
        taskAuthorizationId: authorization?.id ?? null,
        capabilityLeaseId: capabilityUse?.id ?? null,
        capabilityUseId: capabilityUse?.useId ?? null,
        control: { tag: cached.meta.tag, role: cached.meta.role, name: cached.meta.name, text: cached.meta.text.slice(0, 200) },
      });
      pressed(cached.meta.text || cached.meta.name, this.siteOf(cached.tabId));
      const result = response.result && typeof response.result === "object" ? response.result as Record<string, unknown> : { ok: true };
      return {
        ...result,
        risk,
        taskAuthorization: authorization ? { id: authorization.id, runId: authorization.runId, maxRiskLevel: authorization.maxRiskLevel, expiresAt: authorization.expiresAt } : null,
        ...(capabilityUse ? {
          capabilityLease: {
            id: capabilityUse.id,
            runId: capabilityUse.runId,
            appScope: capabilityUse.appScope,
            actions: capabilityUse.actions,
            maxCount: capabilityUse.maxCount,
            usedCount: capabilityUse.usedCount,
            remainingCount: capabilityUse.remainingCount,
            expiresAt: capabilityUse.expiresAt,
          },
          capabilityUseId: capabilityUse.useId,
        } : {}),
      };
    } finally {
      tabGuard.releaseEphemeral();
    }
  }

  async fill(selectorId: string, text: string, taskRunId?: string, mode: "replace" | "paste" | "native" = "replace", clearFirst = true) {
    const fillLimit = this.openMode() ? 20_000 : 5000;
    if (text.length > fillLimit) throw new Error(`Cốc Cốc fill text is limited to ${fillLimit} characters.`);
    const cached = this.resolveSelector(selectorId);
    const description = `${cached.meta.type} ${cached.meta.name} ${cached.meta.text}`;
    this.assertFieldAllowed(cached.meta, description);
    const tabUrl = this.tabs.get(cached.tabId)?.url ?? "";
    const canvaSemanticText = /^https:\/\/(?:[^/]+\.)?canva\.com\//i.test(tabUrl) && cached.meta.role === "group" && Boolean(cached.meta.text || cached.meta.name);
    const semanticText = cached.meta.contentEditable || canvaSemanticText;
    // Native text is an explicit one-shot route for an empty agent-window contenteditable,
    // or for a search/filter input (whose previous query is replaced, as a person would).
    // It is never an automatic retry of paste and does not send keyboard Enter events.
    if (mode === "native") {
      if (!clearFirst || (!cached.meta.contentEditable && !isSearchInputMeta(cached.meta))) throw new Error("Native text requires an empty contenteditable or a search input; no append.");
      const nativeGuard = this.composerFillGuardApplies(cached) ? await this.guardComposerBeforeFill(cached, "coc_coc_fill") : null;
      const nativeResult = await this.realAction({ action: "insert_text", selectorId, value: text, taskRunId, xRatio: 0.5 });
      if (nativeGuard) await this.rememberComposerFill(cached, text);
      return nativeResult;
    }
    if (mode === "paste" && !semanticText) throw new Error("Paste mode requires a contenteditable control. For an input or textarea use coc_coc_fill with mode=replace.");
    if (!(["input", "textarea", "select"].includes(cached.meta.tag) || cached.meta.role === "textbox" || semanticText)) throw new Error("Cốc Cốc fill is limited to editable text controls (plus semantic Canva text elements).");
    const effectiveTaskRunId = resolveTaskRunId(taskRunId);
    const capabilityPresence = isSearchInputMeta(cached.meta) ? null : this.checkTabComposeCapabilityIfApplicable(cached.tabId, effectiveTaskRunId);
    const tabGuard = this.guardTabMutation(cached.tabId, effectiveTaskRunId, "coc_coc_fill");
    try {
      const draftGuard = this.composerFillGuardApplies(cached) ? await this.guardComposerBeforeFill(cached, "coc_coc_fill") : null;
      const response = await this.issue(cached.tabId, semanticText ? "edit_text" : "fill", { selectorId, text, mode, clear_first: clearFirst }, 8000);
      const baseResult = response.result && typeof response.result === "object"
        ? response.result as Record<string, unknown>
        : { ok: true, selectorId, characters: text.length } as Record<string, unknown>;
      const verified = baseResult.verified === true && (mode !== "paste" || baseResult.strategy === "contenteditable-paste-v1");
      this.store.audit("coc_coc_fill", response.ok && (!semanticText || verified) ? "success" : "failure", {
        tabId: cached.tabId,
        selectorId,
        characters: text.length,
        taskRunId: effectiveTaskRunId ?? null,
        capabilityLeaseId: capabilityPresence?.id ?? null,
        control: { tag: cached.meta.tag, name: cached.meta.name },
        semantic: semanticText,
        mode,
        pasteMethod: baseResult.pasteMethod ?? null,
        verified,
      });
      if (!response.ok) throw new Error(response.error || "Cốc Cốc fill failed.");
      if ((semanticText || mode === "paste") && !verified && this.openMode()) return { ...baseResult, verified: false, mismatch: "Text was entered once but does not read back exactly; inspect before sending." };
      if (mode === "paste" && !verified) throw new Error("paste_mismatch: paste verification failed; it was not replayed.");
      if (semanticText && !verified) throw new Error("Cốc Cốc semantic text edit executed exactly once but exact text verification failed; it was not replayed.");
      if (draftGuard) await this.rememberComposerFill(cached, typeof baseResult.expected === "string" ? baseResult.expected : text);
      return capabilityPresence
        ? {
            ...baseResult,
            capabilityLease: {
              id: capabilityPresence.id,
              runId: capabilityPresence.runId,
              appScope: capabilityPresence.appScope,
              actions: capabilityPresence.actions,
              maxCount: capabilityPresence.maxCount,
              usedCount: capabilityPresence.usedCount,
              remainingCount: capabilityPresence.remainingCount,
              expiresAt: capabilityPresence.expiresAt,
            },
            capabilityMode: "presence",
          }
        : baseResult;
    } finally {
      tabGuard.releaseEphemeral();
    }
  }

  async editText(selectorId: string, text: string, taskRunId?: string, mode: "replace" | "paste" = "replace", clearFirst = true) {
    const editLimit = this.openMode() ? 20_000 : 5000;
    if (text.length > editLimit) throw new Error(`Cốc Cốc semantic text edit is limited to ${editLimit} characters.`);
    const cached = this.resolveSelector(selectorId);
    if (this.openMode()) this.assertFieldAllowed(cached.meta, `${cached.meta.type} ${cached.meta.name} ${cached.meta.text}`);
    const tabUrl = this.tabs.get(cached.tabId)?.url ?? "";
    const allowed = cached.meta.contentEditable || (/^https:\/\/(?:[^/]+\.)?canva\.com\//i.test(tabUrl) && cached.meta.role === "group" && Boolean(cached.meta.text || cached.meta.name));
    if (!allowed) throw new Error("Semantic text edit requires a contenteditable control or a semantic Canva text element." + (["input", "textarea"].includes(cached.meta.tag) ? " This control is an input field: use coc_coc_fill with mode=replace." : ""));
    const effectiveTaskRunId = resolveTaskRunId(taskRunId);
    const capabilityPresence = this.checkTabComposeCapabilityIfApplicable(cached.tabId, effectiveTaskRunId);
    const tabGuard = this.guardTabMutation(cached.tabId, effectiveTaskRunId, "coc_coc_edit_text");
    try {
      const draftGuard = this.composerFillGuardApplies(cached) ? await this.guardComposerBeforeFill(cached, "coc_coc_edit_text") : null;
      const response = await this.issue(cached.tabId, "edit_text", { selectorId, text, mode, clear_first: clearFirst }, 10000);
      const result = response.result && typeof response.result === "object" ? response.result as Record<string, unknown> : {};
      const verified = result.verified === true && (mode !== "paste" || result.strategy === "contenteditable-paste-v1");
      this.store.audit("coc_coc_edit_text", response.ok && verified ? "success" : "failure", { tabId: cached.tabId, selectorId, characters: text.length, taskRunId: effectiveTaskRunId ?? null, capabilityLeaseId: capabilityPresence?.id ?? null, strategy: result.strategy ?? null, mode, pasteMethod: result.pasteMethod ?? null, verified });
      if (!response.ok) throw new Error(response.error || "Cốc Cốc semantic text edit failed.");
      if (!verified && this.openMode()) return { ...result, verified: false, mismatch: "Text was entered once but does not read back exactly; inspect before sending." };
      if (mode === "paste" && !verified) throw new Error("paste_mismatch: paste verification failed; it was not replayed.");
      if (!verified) throw new Error("Cốc Cốc semantic text edit executed exactly once but exact text verification failed; it was not replayed.");
      if (draftGuard) await this.rememberComposerFill(cached, typeof result.expected === "string" ? result.expected : text);
      return result;
    } finally { tabGuard.releaseEphemeral(); }
  }

  uploadFile(tabId: number, filePath: string, selector = "auto", method: UploadMethod = "auto", waitPreviewMs = 15_000, taskRunId?: string) {
    return this.inInputLane(tabId, "upload", taskRunId, () => this.uploadFileNow(tabId, filePath, selector, method, waitPreviewMs, taskRunId));
  }
  private async uploadFileNow(tabId: number, filePath: string, selector = "auto", method: UploadMethod = "auto", waitPreviewMs = 15_000, taskRunId?: string) {
    const validated = await validateUploadPath(filePath, method);
    if (!validated.ok) return { ...validated, method, verified: false, previewCount: 0 };
    // A global id is mandatory; never resolve a native id against a default browser.
    this.prune();
    const tab = this.tabs.get(tabId);
    if (!tab || !/^https?:\/\//i.test(tab.url)) throw new Error("bridge_missing: Upload requires an explicit connected global tab_id.");
    assertPaymentAction(tab.url);
    const effectiveTaskRunId = resolveTaskRunId(taskRunId);
    const risk: CocCocClickRisk = { level: "high", category: "upload", capabilityAction: "upload", reason: "File upload requires explicit high-risk task scope.", taskAuthorizationRequired: true };
    this.requireAuthorization(risk, effectiveTaskRunId);
    const tabGuard = this.guardTabMutation(tabId, effectiveTaskRunId, "coc_coc_upload_file");
    const { canonical, fileName, size } = validated;
    const isVideo = /\.(mp4|mov|m4v|webm)$/i.test(fileName);
    const waitMs = Math.max(0, Math.min(waitPreviewMs, isVideo ? 15_000 : 60_000));
    let actual: Exclude<UploadMethod, "auto"> = method === "datatransfer" ? "datatransfer" : "debugger";
    let verified = false, previewCount = 0;
    let evidence: "video_preview" | "media_upload_progress" | undefined;
    let unconfirmedReason: "page_acceptance_not_observed" | "video_evidence_missing" | "verification_interrupted" | undefined;
    const fail = (error: string) => ({ ok: false, method: actual, verified: false, previewCount, fileName, size, error,
      ...(unconfirmedReason ? { status: "unconfirmed", reason: unconfirmedReason,
        nextStep: "Inspect this same tab for the video preview or media upload progress; do not repeat upload until the previous attempt is resolved. Acceptance is not completion." } : {}) });
    try {
      this.consumeTabCapabilityIfApplicable(tabId, risk, effectiveTaskRunId);
      const invoke = async (args: Record<string, unknown>) => {
        try {
          const response = await this.issue(tabId, "browser_command", { action: "upload_file", tabId: tab.nativeTabId, expectedUrl: tab.url, selector, waitPreviewMs: waitMs, fileName, size, ...args }, waitMs + 25_000);
          const result = response.result && typeof response.result === "object" ? response.result as Record<string, unknown> : {};
          const count = Number(result.previewCount) || 0;
          const reported = response.ok && result.ok === true && result.verified === true;
          const videoEvidence = isVideo && result.videoAccepted === true && result.status !== "unconfirmed"
            ? result.evidence === "video_preview" && Number.isSafeInteger(count) && count > 0 ? "video_preview" as const
              : result.evidence === "media_upload_progress" ? "media_upload_progress" as const : undefined
            : undefined;
          const confirmed = reported && (!isVideo || videoEvidence !== undefined);
          const error = String(result.error ?? response.error ?? "preview_not_seen");
          const reason = isVideo && !confirmed
            ? reported ? "video_evidence_missing" as const
              : error === "preview_not_seen" || result.status === "unconfirmed" ? "page_acceptance_not_observed" as const
                : ["upload_verification_failed", "upload_debugger_failed", "upload_datatransfer_failed", "upload_failed", "upload_target_changed", "bridge_timeout"].includes(error) && result.fallbackSafe !== true
                  ? "verification_interrupted" as const : undefined
            : undefined;
          return { ok: confirmed, verified: confirmed, previewCount: count, error: reported && !confirmed ? "video_evidence_missing" : error,
            ...(error === "file_input_ambiguous" ? { choices: { count: Number(result.count) || 0, inputs: Array.isArray(result.inputs) ? result.inputs.slice(0, 6) : [] } } : {}),
            fallbackSafe: result.fallbackSafe === true && !reported && reason === undefined,
            videoAccepted: confirmed && videoEvidence !== undefined, evidence: confirmed ? videoEvidence : undefined, reason };
        } catch (error) {
          if (!isVideo) throw error;
          // A lost response after dispatch is ambiguous; never retry it automatically.
          return { ok: false, verified: false, previewCount: 0, error: "upload_verification_failed", fallbackSafe: false,
            videoAccepted: false, evidence: undefined, reason: "verification_interrupted" as const };
        }
      };
      let outcome;
      if (actual === "debugger") {
        outcome = await invoke({ method: actual, path: canonical });
        // Fall back only after a proven pre-mutation failure, never after an ambiguous upload.
        if (method === "auto" && !outcome.ok && outcome.fallbackSafe) actual = "datatransfer";
      }
      if (actual === "datatransfer") {
        const recheck = await validateUploadPath(filePath, "datatransfer");
        if (!recheck.ok) return fail(recheck.error);
        if (recheck.canonical !== canonical || recheck.size !== size) return fail("path_not_allowed");
        let bytes: Buffer;
        try {
          const file = await open(canonical, "r");
          try {
            const info = await file.stat();
            if (!info.isFile()) return fail("file_not_found");
            if (info.size > UPLOAD_TRANSFER_MAX) return fail("file_too_large");
            if (info.size !== size) return fail("file_changed");
            bytes = Buffer.alloc(size + 1);
            let offset = 0;
            while (offset < bytes.length) {
              const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
              if (!bytesRead) break;
              offset += bytesRead;
            }
            if (offset !== size) return fail("file_changed");
            bytes = bytes.subarray(0, size);
          } finally { await file.close(); }
        } catch { return fail("file_not_found"); }
        outcome = await invoke({ method: actual, base64: bytes.toString("base64") });
      }
      verified = outcome?.ok === true && outcome.verified;
      previewCount = outcome?.previewCount ?? 0;
      evidence = outcome?.evidence;
      unconfirmedReason = outcome?.reason;
      return verified ? { ok: true, method: actual, verified, previewCount, fileName, size,
        ...(outcome?.videoAccepted ? { videoAccepted: true, status: "confirmed", evidence } : {}) } : { ...fail(outcome?.error ?? "preview_not_seen"), ...(outcome && "choices" in outcome && outcome.choices ? { ...outcome.choices, note: "Trang có nhiều ô chọn tệp nên chưa đính kèm gì. Chọn đúng ô trong inputs (near: chữ ở gần ô) rồi gọi lại với selector của ô đó." } : {}) };
    } finally {
      this.clearTabSelectors(tabId);
      try { this.store.audit("coc_coc_upload_file", verified ? "success" : "failure", { tabId, fileName, size, method: actual, verified, previewCount, evidence: evidence ?? null, reason: unconfirmedReason ?? null, taskRunId: effectiveTaskRunId ?? null }); }
      finally { tabGuard.releaseEphemeral(); }
    }
  }

  async saveImage(tabId: number, filePath: string, selectorId?: string, selector?: string, altContains?: string, overwrite = false, taskRunId?: string) {
    this.prune();
    const tab = this.tabs.get(tabId);
    if (!tab || !/^https?:\/\//i.test(tab.url)) throw new Error("bridge_missing: Save image requires an explicit connected global tab_id.");
    assertPaymentAction(tab.url);
    const effectiveTaskRunId = resolveTaskRunId(taskRunId);
    const risk: CocCocClickRisk = { level: "high", category: "download", capabilityAction: "download", reason: "Saving an image requires explicit high-risk download scope.", taskAuthorizationRequired: true };
    this.requireAuthorization(risk, effectiveTaskRunId);
    const tabGuard = this.guardTabMutation(tabId, effectiveTaskRunId, "coc_coc_save_image");
    let success = false, failure = "image_read_failed", failureReason: string | null = "read_failed", size = 0, candidates = 0, mime = "";
    let temporary: string | undefined;
    const imageReasons = ["selector_expired","identity_changed","not_img","src_changed","target_missing","not_loaded","multiple_matches"];
    const readReasons = ["tab_discarded","tab_frozen","tab_not_http","url_changed","expired","unsupported_src","image_changed","read_failed","script_failed","bridge_timeout"];
    const fail = (error: string, reason?: unknown) => {
      failure = error;
      failureReason = error === "image_read_failed"
        ? (typeof reason === "string" && readReasons.includes(reason) ? reason : "read_failed")
        : (error === "image_not_found" && typeof reason === "string" && imageReasons.includes(reason) ? reason : null);
      return { ok: false as const, error, ...(failureReason ? {reason: failureReason} : {}) };
    };
    try {
      if ([selectorId, selector, altContains].filter(value => value !== undefined).length > 1
        || (selectorId !== undefined && (!selectorId || selectorId.length > 200))
        || (selector !== undefined && (!selector || selector.length > 2000))
        || (altContains !== undefined && (!altContains.trim() || altContains.length > 200))) return fail("image_not_found");
      if (selectorId) {
        const cached = this.selectors.get(selectorId);
        if (!cached) return fail("image_not_found","selector_expired");
        if (cached.tabId !== tabId) return fail("image_not_found","target_missing");
        if (cached.meta.tag !== "img") return fail("image_not_found","not_img");
        { const pay = paymentControlMetaMatch(cached.meta); if (pay) throw new Error(paymentBlockedMessage(pay)); }
      }
      this.consumeTabCapabilityIfApplicable(tabId, risk, effectiveTaskRunId);
      const validated = await validateSaveImagePath(filePath, overwrite);
      if (!validated.ok) return fail(validated.error);
      let response: BridgeResult;
      try {
        response = await this.issue(tabId, "browser_command", { action: "save_image", tabId: tab.nativeTabId, expectedUrl: tab.url, selectorId, selector, altContains }, 90_000);
      } catch { return fail("image_read_failed","bridge_timeout"); } // Never replay an uncertain command.
      const raw = response.result && typeof response.result === "object" ? response.result as Record<string, unknown> : {};
      if (!response.ok || raw.ok !== true) return fail(["image_not_found","image_too_large","image_type_mismatch","image_read_failed"].includes(String(raw.error)) ? String(raw.error) : "image_read_failed", raw.reason);
      const encoded = raw.base64;
      if (typeof encoded !== "string" || !encoded.length) return fail("image_read_failed");
      if (encoded.length > Math.ceil(SAVE_IMAGE_MAX / 3) * 4) return fail("image_too_large");
      const bytes = Buffer.from(encoded, "base64");
      if (bytes.length > SAVE_IMAGE_MAX) return fail("image_too_large");
      if (!bytes.length || bytes.toString("base64") !== encoded) return fail("image_read_failed");
      const header = imageHeader(bytes);
      if (!header || header.mime !== raw.mime || header.mime !== validated.mime) return fail("image_type_mismatch");
      mime = header.mime;
      const dimension = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
      const width = dimension(header.width) || dimension(raw.naturalWidth);
      const height = dimension(header.height) || dimension(raw.naturalHeight);
      if (!width || !height) return fail("image_read_failed");
      candidates = Math.max(1, dimension(raw.candidates));
      const recheck = await validateSaveImagePath(filePath, overwrite);
      if (!recheck.ok) return fail(recheck.error);
      if (recheck.canonical !== validated.canonical) return fail("path_not_allowed");
      const tempPath = path.join(recheck.canonicalParent, ".nhd-image-" + randomBytes(16).toString("hex") + ".tmp");
      try {
        const handle = await open(tempPath, "wx");
        temporary = tempPath; // Never unlink a temp path we did not create.
        try { await handle.writeFile(bytes); await handle.sync(); }
        finally { await handle.close(); }
        const finalCheck = await validateSaveImagePath(filePath, overwrite);
        if (!finalCheck.ok) return fail(finalCheck.error);
        if (finalCheck.canonical !== recheck.canonical) return fail("path_not_allowed");
        if (overwrite) {
          await rename(temporary, finalCheck.canonical);
          temporary = undefined;
        } else {
          // Atomic no-clobber publication; rename() would overwrite a file
          // created by another process after our final existence check.
          await link(temporary, finalCheck.canonical);
          await unlink(temporary);
          temporary = undefined;
        }
        const confirmed = await validateSaveImagePath(filePath, true);
        if (!confirmed.ok || confirmed.canonical !== finalCheck.canonical) return fail("path_not_allowed");
        const file = await open(confirmed.canonical, "r");
        let saved: Buffer;
        try {
          const info = await file.stat();
          if (!info.isFile() || info.size !== bytes.length) return fail("image_read_failed");
          saved = Buffer.alloc(bytes.length + 1);
          let offset = 0;
          while (offset < saved.length) {
            const { bytesRead } = await file.read(saved, offset, saved.length - offset, offset);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          if (offset !== bytes.length) return fail("image_read_failed");
          saved = saved.subarray(0, offset);
        } finally { await file.close(); }
        if (!saved.equals(bytes)) return fail("image_read_failed");
        size = saved.length;
        const sha256 = createHash("sha256").update(saved).digest("hex");
        success = true;
        return { ok: true as const, path: confirmed.shown, size, sha256, mime, width, height, candidates };
      } catch (error) {
        return fail((error as NodeJS.ErrnoException).code === "EEXIST" ? "file_exists" : "image_read_failed");
      }
    } finally {
      try {
        if (temporary) await unlink(temporary).catch(() => {});
        this.store.audit("coc_coc_save_image", success ? "success" : "failure", { tabId, fileName: path.basename(filePath), size, mime, candidates, error: success ? null : failure, reason: success ? null : failureReason, taskRunId: effectiveTaskRunId ?? null });
      } finally { tabGuard.releaseEphemeral(); }
    }
  }

  private agentPageInfo(page: unknown, tab: CocCocTabReport) {
    if (!page || typeof page !== "object") return page;
    const raw = page as Record<string, unknown>;
    const agentWindow = typeof raw.agentWindow === "boolean" ? raw.agentWindow : this.tabs.get(tab.tabId)?.agentWindow === true;
    return { ...raw, agentWindow, ...(agentWindow && raw.visibilityState === "hidden" ? { visibilityHint: "Cửa sổ làm việc đang bị che/thu nhỏ; nhờ người dùng để cửa sổ này hiện trên màn hình." } : {}) };
  }

  async pageInfo(tabId?: number, browser?: string) {
    const tab = this.chooseSpecificTab(tabId, browser);
    const response = await this.issue(tab.tabId, "page_info", {}, 12_000);
    if (!response.ok) throw new Error(response.error || "Cốc Cốc page inspection failed.");
    return this.agentPageInfo(response.result, tab);
  }

  async snapshot(tabId?: number, maxChars = 50_000, browser?: string, from = 0) {
    const tab = this.chooseSpecificTab(tabId, browser);
    const boundedMax = Math.max(1_000, Math.min(maxChars, 100_000));
    const response = await this.issue(tab.tabId, "snapshot", { maxChars: boundedMax, ...(from > 0 ? { from: Math.floor(from) } : {}) }, READ_WAIT_MS);
    if (!response.ok) throw new Error(response.error || "Cốc Cốc page snapshot failed.");
    this.store.audit("coc_coc_snapshot", "success", { tabId: tab.tabId, url: tab.url, maxChars: boundedMax });
    const raw = response.result as Record<string, unknown> | undefined;
    return raw?.page ? { ...raw, page: this.agentPageInfo(raw.page, tab) } : response.result;
  }

  private realAction(input: { action: string; selectorId?: string; tabId?: number; browser?: string; value?: string; key?: string; taskRunId?: string; xRatio?: number }) {
    const tabId = input.selectorId ? this.selectors.get(input.selectorId)?.tabId ?? input.tabId : input.tabId;
    return this.inInputLane(tabId, input.action, input.taskRunId, () => this.realActionNow(input), input.action !== "click");
  }
  private async realActionNow(input: { action: string; selectorId?: string; tabId?: number; browser?: string; value?: string; key?: string; taskRunId?: string; xRatio?: number }) {
    const key = String(input.key ?? "").toUpperCase();
    const validKey = /^(?:DIGIT_[0-9]|ESCAPE|ENTER|TAB|SHIFT_TAB|ARROW_UP|ARROW_DOWN|ARROW_LEFT|ARROW_RIGHT|PAGE_UP|PAGE_DOWN|HOME|END|SPACE|BACKSPACE|DELETE)$/;
    const nativeText = input.action === "insert_text";
    const clickOnly = input.action === "click";
    let nativeSearch = false;
    if (clickOnly) {
      if (!input.selectorId) throw new Error("click requires selector_id.");
      input = { ...input, xRatio: input.xRatio ?? 0.5 };
    } else if (nativeText) {
      if (!input.selectorId || typeof input.value !== "string" || input.value.length < 1 || input.value.length > 5000 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(input.value)) throw new Error("Native text requires a single line of printable Unicode, max 5000 characters.");
    } else if (input.action === "type") {
      if (typeof input.value !== "string" || input.value.length < 1 || input.value.length > 32 || /[^0-9A-Za-z :.\/-]/.test(input.value)) throw new Error("type value must be 1–32 ASCII letters, digits, spaces or :./-. Chỉ nhận ASCII, hãy dùng paste (coc_coc_edit_text mode=paste); search box: coc_coc_fill mode=native in an agent window. Nothing was typed.");
    } else if (!validKey.test(key)) throw new Error(key ? "Unsupported real key." : "press requires key; use action=click to only click.");
    if (input.xRatio !== undefined && (!input.selectorId || !Number.isFinite(input.xRatio) || input.xRatio < 0 || input.xRatio > 1)) throw new Error("x_ratio requires selector_id and a number from 0 to 1.");
    const selector = input.selectorId ? this.resolveSelector(input.selectorId) : null;
    const tab = selector ? this.chooseSpecificTab(selector.tabId, input.browser) : this.chooseSpecificTab(input.tabId, input.browser);
    if (selector && input.tabId !== undefined && this.resolveTarget(input.tabId, input.browser).global !== selector.tabId) throw new Error("Cốc Cốc selector belongs to a different tab.");
    if (selector && selector.tabId !== tab.tabId) throw new Error("Cốc Cốc selector belongs to a different tab.");
    const expectedUrl = tab.url;
    assertPaymentAction(expectedUrl);
    if (clickOnly || key === "ENTER") this.assertNoTransactionOtp(tab.tabId, clickOnly ? selector?.meta : undefined);
    const task = resolveTaskRunId(input.taskRunId);
    // A search query is not a message draft: agent window and task stay required, the compose lease does not.
    nativeSearch = nativeText && isSearchInputMeta(selector?.meta);
    if (nativeText && (!(selector?.meta.contentEditable || nativeSearch) || this.tabs.get(tab.tabId)?.agentWindow !== true || (!this.openMode() && (!task || (!nativeSearch && !this.checkTabComposeCapabilityIfApplicable(tab.tabId, task)))))) throw new Error("Native text requires an explicit editable control in a verified agent window with an active compose capability.");
    let risk: CocCocClickRisk = { level: "low", category: "safe_navigation", reason: "Routine real keyboard/control action.", taskAuthorizationRequired: false };
    if (nativeText) risk = { level: "moderate", category: "ordinary_commit", reason: "Native text insertion requires explicit task authorization.", taskAuthorizationRequired: true };
    if (input.action === "press" && key === "ENTER") risk = { level: "moderate", category: "ordinary_commit", reason: "Enter can submit or commit the focused form and therefore requires task scope.", taskAuthorizationRequired: true };
    let authorization = this.requireAuthorization(risk, task);
    if (input.action === "press" && key === "ENTER" && this.composerSendCheckApplies(tab.tabId)) await this.assertComposerSafeToSend(tab.tabId, "coc_coc_action_press");
    const checked = new Map<string, CocCocClickRisk>();
    const levels: Record<CocCocClickRiskLevel, number> = { low: 0, moderate: 1, high: 2, critical: 3 };
    const classify = (meta: Omit<CocCocControl, "selectorId">) => {
      const description = [meta.type, meta.name, meta.text, meta.href].join(" ");
      this.assertFieldAllowed(meta, description);
      if (meta.disabled) throw new Error("Cốc Cốc control is disabled.");
      const next = this.assessClickMeta(meta);
      const auth = this.requireAuthorization(next, task);
      if (levels[next.level] >= levels[risk.level] && next.level !== "low") { risk = next; authorization = auth; }
      if (next.capabilityAction) checked.set(next.capabilityAction, next);
    };
    if (selector) classify(selector.meta);
    const editableOnly = !clickOnly && (nativeText || input.action === "type" || /^DIGIT_/.test(key) || key === "BACKSPACE" || key === "DELETE");
    const tabGuard = this.guardTabMutation(tab.tabId, task, "coc_coc_action_" + input.action);
    let success = false, keysSent = 0;
    // Every key failure says whether text already reached the page.
    let typed: "true" | "false" | "khong_ro" = "false";
    try {
      const preparation = await this.issue(tab.tabId, "real_target", { selectorId: input.selectorId, expectedUrl, xRatio: input.xRatio, editableOnly, phase: "prepare" }, 8_000);
      if (!preparation.ok) throw new Error(preparation.error || "real_keys_target_changed:prepare_failed");
      const plan = preparation.result as { ok?: boolean; planId?: string; url?: string; rect?: { left: number; top: number; width: number; height: number }; point?: { x: number; y: number } | null; controls?: Array<Omit<CocCocControl, "selectorId">> } | undefined;
      if (!plan?.ok || !plan.planId || !/^cocsel-[a-f0-9]{24}$/.test(plan.planId) || plan.url !== expectedUrl || !Array.isArray(plan.controls) || !plan.controls.length || plan.controls.length > 40) throw new Error(`real_keys_target_changed:${plan?.url !== undefined && plan.url !== expectedUrl ? "url_changed" : "plan_invalid"}`);
      for (const meta of plan.controls) {
        if (!meta || !["tag", "role", "name", "text", "type", "href"].every(k => typeof (meta as Record<string, unknown>)[k] === "string")) throw new Error("real_keys_target_changed:control_info_invalid");
        classify(meta);
      }
      let point: { x: number; y: number } | undefined;
      if (input.xRatio !== undefined) {
        const rect = plan.rect;
        if (!rect || ![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) throw new Error("real_keys_target_changed:target_has_no_size");
        point = { x: rect.left + rect.width * input.xRatio, y: rect.top + rect.height / 2 };
        if (!plan.point || point.x !== plan.point.x || point.y !== plan.point.y) throw new Error("real_keys_target_changed:point_mismatch");
      } else if (plan.point) throw new Error("real_keys_target_changed:unexpected_point");
      if (editableOnly && !isSearchInputMeta(selector?.meta ?? plan.controls[0])) this.checkTabComposeCapabilityIfApplicable(tab.tabId, task);
      const isSend = clickOnly && (checked.has("send") || checked.has("submit"));
      if (isSend && this.composerSendCheckApplies(tab.tabId)) await this.assertComposerSafeToSend(tab.tabId, "coc_coc_action_click");
      // Same capability gates as click, with one use per classified action.
      for (const item of checked.values()) this.consumeTabCapabilityIfApplicable(tab.tabId, item, task);
      if (clickOnly) {
        const response = await this.issue(tab.tabId, "browser_command", { action: "real_click", tabId: tab.nativeTabId, expectedUrl, planId: plan.planId, point }, 20_000);
        const outcome = response.result as { ok?: boolean; error?: string; detail?: string; clicked?: boolean | "unknown"; changed?: string[] | null; before?: unknown; after?: unknown; note?: string } | undefined;
        if (!response.ok || !outcome?.ok || outcome.clicked !== true) {
          const reason = outcome?.error || response.error || "real_click_failed";
          if (/unsupported/i.test(reason)) throw new Error("extension_update_required: reload the NHD browser extension (0.5.22 or newer) to use click. Nothing was clicked.");
          throw new Error(`${reason}${outcome?.detail ? ` (${outcome.detail})` : ""} ${outcome?.clicked === false ? "Nothing was clicked." : "The click may have happened: inspect the page, do not repeat blindly."}`);
        }
        if (isSend) this.composerFills.delete(tab.tabId);
        success = true;
        pressed(selector?.meta.text || selector?.meta.name || "", this.siteOf(tab.tabId));
        return { ok: true, real: true, action: "click", clicked: true, changed: outcome.changed ?? null, before: outcome.before ?? null, after: outcome.after ?? null, ...(outcome.note ? { note: outcome.note } : {}), risk };
      }
      // 32 characters at the public schema; no background command exceeds
      // 40 actual CDP keyboard events. Never replay partial/failed chunks.
      const parts = nativeText ? [input.value!] : input.action === "type" ? input.value!.match(/.{1,20}/g)! : [key];
      let after: unknown;
      for (let i = 0; i < parts.length; i++) {
        typed = keysSent > 0 ? "true" : "khong_ro";
        const response = await this.issue(tab.tabId, "browser_command", { action: "real_keys", tabId: tab.nativeTabId, expectedUrl, planId: plan.planId,
          ...(nativeText ? { insertText: parts[i], ...(nativeSearch ? { searchInput: true } : {}) } : input.action === "type" ? { text: parts[i] } : { keys: [parts[i]] }),
          ...(i === 0 && point ? { point } : {}), continue: i !== 0 }, 12_000);
        const outcome = response.result as { ok?: boolean; error?: string; detail?: string; typed?: boolean | "unknown"; keysSent?: number; after?: unknown } | undefined;
        if (keysSent === 0 && typeof outcome?.typed === "boolean") typed = outcome.typed ? "true" : "false";
        if (!response.ok || !outcome?.ok || outcome.keysSent !== (nativeText || input.action === "type" ? parts[i].length : 1)) throw new Error((outcome?.error || response.error || "real_keys_failed") + (outcome?.detail ? ` (${outcome.detail})` : ""));
        keysSent += outcome.keysSent;
        after = outcome.after;
      }
      let nativeMismatch = false;
      if (nativeText) {
        const actual = (after as { innerText?: string; value?: string; redacted?: boolean } | undefined);
        if (!actual || actual.redacted || (nativeSearch ? actual.value : actual.innerText) !== input.value) {
          if (!this.openMode()) throw new Error("native_text_mismatch: exact verification failed; insertion was not replayed.");
          nativeMismatch = true;
        }
      }
      success = true;
      if (input.action === "press" && key === "ENTER" && selector?.meta.contentEditable) noticed(`nhấn Enter trong ô soạn ở ${this.siteOf(tab.tabId)}`);
      return { ok: true, real: true, action: input.action, keysSent, after, risk, ...(nativeText ? { verified: !nativeMismatch, strategy: nativeSearch ? "search-input-native-v1" : "contenteditable-native-v1", ...(nativeMismatch ? { mismatch: "Text was inserted once but does not read back exactly; inspect before sending." } : { actual: input.value }) } : {}) };
    } catch (error) {
      if (clickOnly || !(error instanceof Error)) throw error;
      throw new Error(`${error.message} [da_go_chu=${typed}]`, { cause: error });
    } finally {
      this.clearTabSelectors(tab.tabId);
      try { this.store.audit("coc_coc_action", success ? "success" : "failure", { tabId: tab.tabId, action: input.action, real: true, selectorId: input.selectorId ?? null, risk, keysSent, taskRunId: task ?? null, taskAuthorizationId: authorization?.id ?? null }); }
      finally { tabGuard.releaseEphemeral(); }
    }
  }

  private async handleDialog(input: { tabId?: number; browser?: string; selectorId?: string; accept?: boolean; promptText?: string; taskRunId?: string }) {
    if (!Number.isSafeInteger(input.tabId) || input.selectorId !== undefined) throw new Error("handle_dialog requires explicit tab_id, no selector_id.");
    const accept = input.accept ?? false;
    if (typeof accept !== "boolean" || (input.promptText !== undefined && (typeof input.promptText !== "string" || input.promptText.length > 5000))) throw new Error("dialog_payload_invalid");
    const target = this.resolveTarget(input.tabId!, input.browser);
    const risk: CocCocClickRisk = { level: "moderate", category: "ordinary_commit", reason: "Native dialog handling can commit or discard page state and requires task scope.", taskAuthorizationRequired: true, ...(accept ? { capabilityAction: "confirm" as const } : {}) };
    const task = resolveTaskRunId(input.taskRunId);
    const authorization = this.requireAuthorization(risk, task);
    if (accept) assertPaymentAction(this.tabs.get(target.global)?.url);
    const guard = this.guardTabMutation(target.global, task, "coc_coc_action_handle_dialog");
    try {
      this.consumeTabCapabilityIfApplicable(target.global, risk, task);
      const response = await this.issueTransport("browser_command", { action: "handle_dialog", tabId: target.native, accept, ...(input.promptText !== undefined ? { promptText: input.promptText } : {}) }, 10_000, target.browser);
      const outcome = response.result as { ok?: boolean; handled?: boolean; error?: string } | undefined;
      if (!response.ok || !outcome?.ok) throw new Error(outcome?.error || response.error || "Cốc Cốc handle_dialog failed.");
      this.store.audit("coc_coc_action", "success", { tabId: target.global, action: "handle_dialog", accept, handled: outcome.handled === true, risk, taskRunId: task ?? null, taskAuthorizationId: authorization?.id ?? null });
      return { ...this.annotateResult(target.browser, outcome) as Record<string, unknown>, risk };
    } catch (error) {
      this.store.audit("coc_coc_action", "failure", { tabId: target.global, action: "handle_dialog", accept, risk, taskRunId: task ?? null, taskAuthorizationId: authorization?.id ?? null });
      throw error;
    } finally {
      try { this.clearTabSelectors(target.global); }
      finally { guard.releaseEphemeral(); }
    }
  }

  async action(input: {
    action: "scroll" | "focus" | "hover" | "select" | "click" | "press" | "type" | "handle_dialog";
    selectorId?: string;
    tabId?: number;
    browser?: string;
    deltaX?: number;
    deltaY?: number;
    value?: string;
    key?: string;
    real?: boolean;
    xRatio?: number;
    accept?: boolean;
    promptText?: string;
    taskRunId?: string;
  }) {
    if (input.action === "handle_dialog") return this.handleDialog(input);
    if (input.accept !== undefined || input.promptText !== undefined) throw new Error("accept/prompt_text require handle_dialog.");
    if (input.xRatio !== undefined && !["click", "press", "type"].includes(input.action)) throw new Error("x_ratio is only supported for click/press/type.");
    if (input.action === "click" || input.action === "type" || (input.action === "press" && (input.real === true || input.xRatio !== undefined || /^(?:DIGIT_[0-9]|BACKSPACE|DELETE)$/i.test(String(input.key ?? ""))))) return this.realAction(input);
    const selector = input.selectorId ? this.resolveSelector(input.selectorId) : null;
    const tab = selector ? this.chooseSpecificTab(selector.tabId, input.browser) : this.chooseSpecificTab(input.tabId, input.browser);
    if (selector && input.tabId !== undefined && this.resolveTarget(input.tabId, input.browser).global !== selector.tabId) throw new Error("Cốc Cốc selector belongs to a different tab.");
    if (selector) { const pay = paymentControlMetaMatch(selector.meta); if (pay) throw new Error(paymentBlockedMessage(pay)); }
    if (selector && selector.tabId !== tab.tabId) throw new Error("Cốc Cốc selector belongs to a different tab.");
    if (input.action === "focus" || input.action === "hover") {
      if (!selector) throw new Error(`selector_id is required for ${input.action}.`);
    }
    if (input.action === "select") {
      if (!selector) throw new Error("selector_id is required for select.");
      const description = `${selector.meta.type} ${selector.meta.name} ${selector.meta.text}`;
      if (this.openMode()) this.assertFieldAllowed(selector.meta, description);
      else if (BLOCKED_FIELD_PATTERN.test(description)) throw new Error("Sensitive Cốc Cốc field is blocked.");
      if (selector.meta.tag !== "select" && selector.meta.role !== "combobox") throw new Error("Cốc Cốc select requires a select/combobox control.");
    }
    let risk: CocCocClickRisk = { level: "low", category: "safe_navigation", reason: "Routine browser navigation/control action.", taskAuthorizationRequired: false };
    const key = String(input.key ?? "").toUpperCase();
    if (input.action === "press" && ["ENTER"].includes(key)) {
      risk = { level: "moderate", category: "ordinary_commit", reason: "Enter can submit or commit the focused form and therefore requires task scope.", taskAuthorizationRequired: true };
    }
    const effectiveTaskRunId = resolveTaskRunId(input.taskRunId);
    const authorization = this.requireAuthorization(risk, effectiveTaskRunId);
    const tabGuard = this.guardTabMutation(tab.tabId, effectiveTaskRunId, `coc_coc_action_${input.action}`);
    try {
      if (input.action === "press" && key === "ENTER" && this.composerSendCheckApplies(tab.tabId)) await this.assertComposerSafeToSend(tab.tabId, "coc_coc_action_press");
      const payload: Record<string, unknown> = { action: input.action };
      if (input.selectorId) payload.selectorId = input.selectorId;
      if (input.deltaX != null) payload.deltaX = Math.max(-20_000, Math.min(20_000, Number(input.deltaX)));
      if (input.deltaY != null) payload.deltaY = Math.max(-20_000, Math.min(20_000, Number(input.deltaY)));
      if (input.value != null) payload.value = String(input.value).slice(0, 1000);
      if (input.key != null) payload.key = key.slice(0, 40);
      const response = await this.issue(tab.tabId, input.action, payload, 8_000);
      if (!response.ok) throw new Error(response.error || `Cốc Cốc ${input.action} failed.`);
      if (["select", "press"].includes(input.action)) this.clearTabSelectors(tab.tabId);
      // Enter trong ô soạn (khung bình luận, khung chat) là gửi; trong ô tìm thì không phải ô soạn.
      if (input.action === "press" && key === "ENTER" && selector?.meta.contentEditable) noticed(`nhấn Enter trong ô soạn ở ${this.siteOf(tab.tabId)}`);
      this.store.audit("coc_coc_action", "success", { tabId: tab.tabId, action: input.action, selectorId: input.selectorId ?? null, risk, taskRunId: effectiveTaskRunId ?? null, taskAuthorizationId: authorization?.id ?? null });
      return { ...(response.result && typeof response.result === "object" ? response.result as Record<string, unknown> : { ok: true }), risk };
    } finally {
      tabGuard.releaseEphemeral();
    }
  }

  // ---- v0.40.0 coordinate input on a screenshot (Canva and other canvas apps) ----------------
  // The screenshot is drawn at CSS size, so its pixels are the tab's CSS pixels. A shot_id ties
  // the coordinates to that picture: a changed URL or viewport refuses the action before any input.
  private readonly pointShots = new Map<string, { tabId: number; url: string; vw: number; vh: number; at: number }>();

  async point(input: CocCocPointInput) {
    const tab = this.chooseSpecificTab(input.tabId, input.browser);
    if (input.op === "shot") return this.pointNow(tab, input);
    return this.inInputLane(tab.tabId, "point_" + input.op, input.taskRunId, () => this.pointNow(tab, input));
  }

  private pointOutcome(response: BridgeResult, what: string) {
    const out = response.result as Record<string, unknown> | undefined;
    if (!response.ok || !out || out.ok !== true) {
      const reason = String(out?.error || response.error || "point_failed");
      if (/unsupported|Unknown background|point_input/i.test(reason) && !/^point_/.test(reason)) throw new Error("extension_update_required: tải lại tiện ích NHD (0.5.44 trở lên) để dùng coc_coc_point. Chưa bấm gì.");
      const sent = out?.da_gui === "khong_ro" ? "da_gui=khong_ro: có thể đã bấm/gõ, chụp lại để xem, đừng lặp mù." : "da_gui=false: chưa bấm/gõ gì.";
      throw new Error(`${reason}${out?.detail ? ` (${String(out.detail)})` : ""} [${what}] ${sent}`);
    }
    return out;
  }

  private savePointShot(tabId: number, url: string, vw: number, vh: number) {
    const now = Date.now();
    for (const [id, shot] of this.pointShots) if (now - shot.at > 30 * 60_000) this.pointShots.delete(id);
    while (this.pointShots.size >= 60) this.pointShots.delete(this.pointShots.keys().next().value as string);
    const id = `shot-${randomBytes(6).toString("hex")}`;
    this.pointShots.set(id, { tabId, url, vw, vh, at: now });
    return id;
  }

  private async pointNow(tab: CocCocTabReport, input: CocCocPointInput) {
    const op = input.op;
    const expectedUrl = tab.url;
    const base = { action: "point_input", tabId: tab.nativeTabId, expectedUrl };
    const grid = input.grid === undefined ? undefined : Math.max(0, Math.min(400, Math.round(Number(input.grid) || 0)));
    if (op === "shot") {
      const out = this.pointOutcome(await this.issue(tab.tabId, "browser_command", { ...base, op: "shot", grid }, 20_000), "shot");
      const vw = Number(out.vw), vh = Number(out.vh);
      const shotId = this.savePointShot(tab.tabId, expectedUrl, vw, vh);
      return { meta: { ok: true, op, shot_id: shotId, tab_id: input.tabId, url: expectedUrl, rong: vw, cao: vh, dpr: out.dpr ?? null, ghi_chu: "Tọa độ x,y tính theo điểm ảnh của ảnh này (góc trên trái là 0,0)." }, image: String(out.data || "") };
    }
    if (!input.shotId) throw new Error("point_requires_shot_id: chụp bằng op=shot trước, rồi dùng shot_id đó. Chưa bấm gì.");
    const shot = this.pointShots.get(input.shotId);
    if (!shot || shot.tabId !== tab.tabId) throw new Error("point_shot_unknown: shot_id không thuộc tab này hoặc đã hết hạn; chụp lại. Chưa bấm gì.");
    if (Date.now() - shot.at > 15 * 60_000) throw new Error("point_shot_stale: ảnh quá 15 phút; chụp lại. Chưa bấm gì.");
    if (shot.url !== expectedUrl) throw new Error("point_shot_stale: trang đã đổi địa chỉ từ lúc chụp; chụp lại. Chưa bấm gì.");
    const points: Array<{ x: number; y: number }> = [];
    const addPoint = (x?: number, y?: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`point_invalid: ${op} cần x,y. Chưa bấm gì.`);
      if (x! < 0 || y! < 0 || x! >= shot.vw || y! >= shot.vh) throw new Error(`point_out_of_image: (${x},${y}) nằm ngoài ảnh ${shot.vw}x${shot.vh}. Chưa bấm gì.`);
      points.push({ x: Math.round(x! * 10) / 10, y: Math.round(y! * 10) / 10 });
    };
    const pointOptional = op === "type" || op === "key";
    if (!pointOptional || input.x !== undefined || input.y !== undefined) addPoint(input.x, input.y);
    if (op === "drag") addPoint(input.toX, input.toY);
    if (op === "type" && (typeof input.text !== "string" || !input.text.length || input.text.length > 2000)) throw new Error("point_invalid: type cần text 1-2000 ký tự. Chưa gõ gì.");
    if (op === "key" && !/^(?:(?:CTRL|SHIFT|ALT|META)\+){0,3}(?:[A-Z0-9]|F[1-9]|F1[0-2]|ESCAPE|ENTER|TAB|SHIFT_TAB|ARROW_UP|ARROW_DOWN|ARROW_LEFT|ARROW_RIGHT|PAGE_UP|PAGE_DOWN|HOME|END|SPACE|BACKSPACE|DELETE)$/.test(String(input.key ?? "").toUpperCase())) throw new Error("point_key_invalid: key như ENTER, DELETE, ESCAPE, CTRL+Z, CTRL+A, SHIFT+ARROW_RIGHT. Chưa bấm gì.");
    assertPaymentAction(expectedUrl);
    const task = resolveTaskRunId(input.taskRunId);
    const tabGuard = this.guardTabMutation(tab.tabId, task, "coc_coc_point_" + op);
    let success = false;
    let risk: CocCocClickRisk = { level: "low", category: "safe_navigation", reason: "Coordinate input on a screenshot.", taskAuthorizationRequired: false };
    try {
      const probe = this.pointOutcome(await this.issue(tab.tabId, "browser_command", { ...base, op: "probe", points }, 10_000), "probe");
      if (Number(probe.vw) !== shot.vw || Number(probe.vh) !== shot.vh) throw new Error(`point_shot_stale: khung trang đổi từ ${shot.vw}x${shot.vh} thành ${probe.vw}x${probe.vh} (đổi cỡ cửa sổ hoặc phóng to); chụp lại. Chưa bấm gì.`);
      const targets = Array.isArray(probe.targets) ? probe.targets as Array<Record<string, unknown>> : [];
      if (targets.length !== points.length) throw new Error("point_probe_invalid. Chưa bấm gì.");
      const levels: Record<CocCocClickRiskLevel, number> = { low: 0, moderate: 1, high: 2, critical: 3 };
      for (const t of targets) {
        if (typeof t.frameHost === "string" && t.frameHost) assertPaymentAction(`https://${t.frameHost}/`);
        const meta = { tag: String(t.tag ?? ""), role: String(t.role ?? ""), name: String(t.name ?? ""), text: String(t.text ?? ""), type: String(t.type ?? ""), href: String(t.href ?? ""), value: "",
          disabled: t.disabled === true, formAssociated: t.formAssociated === true, download: t.download === true, contentEditable: t.contentEditable === true, bounds: null };
        const description = [meta.type, meta.name, meta.text, meta.href, String(t.autocomplete ?? "")].join(" ");
        if (op === "type" || op === "key") this.assertFieldAllowed(meta, description);
        else if (meta.type === "password" || /one-time-code|cc-number|cc-csc/i.test(String(t.autocomplete ?? ""))) this.assertFieldAllowed(meta, description);
        const next = this.assessClickMeta(meta);
        if (levels[next.level] > levels[risk.level]) risk = next;
      }
      if (op === "key" && /(?:^|\+)ENTER$/i.test(String(input.key))) {
        const enter: CocCocClickRisk = { level: "moderate", category: "ordinary_commit", reason: "Enter can submit the focused form.", taskAuthorizationRequired: true };
        if (levels[enter.level] > levels[risk.level]) risk = enter;
      }
      const authorization = this.requireAuthorization(risk, task);
      const act = this.pointOutcome(await this.issue(tab.tabId, "browser_command", { ...base, op, points, targets, vw: shot.vw, vh: shot.vh,
        ...(op === "type" ? { text: input.text } : {}), ...(op === "key" ? { key: String(input.key).toUpperCase(), repeat: input.repeat } : {}),
        ...(op === "wheel" ? { deltaX: input.deltaX ?? 0, deltaY: input.deltaY ?? 0 } : {}),
        modifiers: input.modifiers, grid, compare: input.compare, mark: input.mark, waitMs: input.waitMs }, 30_000), op);
      success = true;
      if (op === "click") pressed(String(targets[0]?.text || targets[0]?.name || ""), this.siteOf(tab.tabId));
      const vw = Number(act.vw), vh = Number(act.vh), url = String(act.url || expectedUrl);
      const shotId = this.savePointShot(tab.tabId, url, vw, vh);
      this.clearTabSelectors(tab.tabId);
      try { this.store.audit("coc_coc_point", "success", { tabId: tab.tabId, op, points, risk: risk.category, taskRunId: task ?? null, taskAuthorizationId: authorization?.id ?? null }); } catch {}
      const diff = act.so_sanh as { doi?: boolean; gan_diem?: boolean[] } | null;
      const hint = diff && diff.doi === false ? "Ảnh trước và sau không khác: có thể bấm trượt hoặc trang chưa kịp vẽ. Xem ảnh, đừng lặp mù." :
        diff && Array.isArray(diff.gan_diem) && diff.gan_diem.some(v => !v) ? "Trang đổi nhưng không đổi gần điểm bấm: kiểm ảnh xem trúng chưa." : undefined;
      return { meta: { ok: true, op, da_gui: true, shot_id: shotId, url, rong: vw, cao: vh, so_sanh: act.so_sanh ?? null, ...(hint ? { goi_y: hint } : {}), risk: risk.category }, image: String(act.data || "") };
    } finally {
      if (!success) { try { this.store.audit("coc_coc_point", "failure", { tabId: tab.tabId, op, points, taskRunId: task ?? null }); } catch {} }
      tabGuard.releaseEphemeral();
    }
  }

  async waitFor(condition: CocCocWaitCondition, tabId?: number, timeoutMs = 5_000, browser?: string) {
    const tab = this.chooseSpecificTab(tabId, browser);
    const timeout = Math.max(100, Math.min(timeoutMs, 15_000));
    const response = await this.issue(tab.tabId, "wait_for", { condition, timeoutMs: timeout }, timeout + 1_500);
    if (!response.ok) throw new Error(response.error || "Cốc Cốc wait condition failed.");
    this.store.audit("coc_coc_wait_for", "success", { tabId: tab.tabId, kind: condition.kind, timeoutMs: timeout });
    return response.result;
  }

  async clickVerified(selectorId: string, condition: Exclude<CocCocWaitCondition, { kind: "value" }>, taskRunId?: string, timeoutMs = 5_000) {
    const before = this.resolveSelector(selectorId);
    const tabId = before.tabId;
    const owner = this.tabs.get(tabId)?.browserId || "legacy";
    const action = await this.click(selectorId, taskRunId);
    try {
      const verification = await this.waitFor(condition, tabId, timeoutMs, owner);
      return { ok: true, action, verification, replayed: false };
    } catch (error) {
      throw new Error(`Cốc Cốc click executed exactly once, but post-condition verification was ambiguous/failed; the click was not replayed. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async fillVerified(selectorId: string, text: string, timeoutMs = 5_000, taskRunId?: string) {
    const cached = this.resolveSelector(selectorId);
    const tabId = cached.tabId;
    const owner = this.tabs.get(tabId)?.browserId || "legacy";
    const action = await this.fill(selectorId, text, taskRunId);
    try {
      if ((action as Record<string, unknown>).semantic === true) {
        if ((action as Record<string, unknown>).verified !== true) throw new Error("semantic bridge verification was false");
        return { ok: true, selectorId, characters: text.length, verification: { kind: "semantic_text", exact: true }, replayed: false, actionVerified: true };
      }
      const verification = await this.waitFor({ kind: "value", selectorId, equals: text }, tabId, timeoutMs, owner);
      return { ok: true, selectorId, characters: text.length, verification, replayed: false, actionVerified: true };
    } catch (error) {
      throw new Error(`Cốc Cốc fill executed exactly once, but exact value verification failed; the fill was not replayed. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async openChatHealthSmoke(urlInput:string, browserHint?: string) {
    const url=new URL(String(urlInput));
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "chatgpt.com") throw new Error("Chat Health smoke tab must target https://chatgpt.com only.");
    const target = this.pickBrowser(browserHint);
    const response = await this.issueTransport("browser_command", { action:"create_tab", url:url.toString(), active:false }, 10_000, target);
    if (!response.ok) throw new Error(response.error || "Failed to create Chat Health smoke tab.");
    const raw=response.result && typeof response.result === "object" ? response.result as Record<string,unknown> : {};
    const tab=(raw.tab && typeof raw.tab === "object" ? raw.tab : null) as Record<string,unknown>|null;
    const nativeId=Number(tab?.tabId);
    if (!validNativeTabId(nativeId)) throw new Error("Chat Health smoke tab creation returned no valid tab id.");
    const tabId=target.slot * BROWSER_SLOT_BASE + nativeId;
    this.sensorSmokeTabs.add(tabId);
    this.store.audit("chat_health_sensor_smoke","opened",{tabId,url:url.toString(),active:false});
    return {ok:true,tabId,url:url.toString(),active:false,ownedSmokeTab:true};
  }

  async closeChatHealthSmoke(tabIdInput:number) {
    const tabId=Number(tabIdInput);
    if (!Number.isInteger(tabId) || !this.sensorSmokeTabs.has(tabId)) throw new Error("Only a Chat Health smoke tab created by this runtime may be closed through this route.");
    const closeTarget = this.resolveTarget(tabId);
    const response=await this.issueTransport("browser_command",{action:"close_tab",tabId:closeTarget.native},8_000,closeTarget.browser);
    if (!response.ok) throw new Error(response.error || "Failed to close Chat Health smoke tab.");
    this.sensorSmokeTabs.delete(tabId);
    this.store.audit("chat_health_sensor_smoke","closed",{tabId});
    return {ok:true,tabId,closed:true,ownedSmokeTab:true};
  }

  async browserTabs(browserHint?: string) {
    const rule = browserHint ? null : this.taskRule();
    const targets = browserHint ? [this.findBrowser(browserHint)] : this.liveBrowsers().filter(item => this.allowedFor(rule, item));
    if (!targets.length) throw new Error("bridge_missing: No fresh Cốc Cốc extension transport tab is connected.");
    const tabs: unknown[] = [];
    const errors: Array<{ browserId: string; error: string }> = [];
    for (const target of targets) {
      try {
        const response = await this.issueTransport("browser_command", { action: "list_tabs" }, 6_000, target);
        if (!response.ok) throw new Error(response.error || "Cốc Cốc tab listing failed.");
        tabs.push(...(((this.annotateResult(target, response.result) as Record<string, unknown>)?.tabs as unknown[]) ?? []));
      } catch (error) {
        if (browserHint || targets.length === 1) throw error;
        errors.push({ browserId: target.browserId || "legacy", error: error instanceof Error ? error.message : String(error) });
      }
    }
    // chu: việc đang giữ tab (chỉ việc đó được bấm/gõ/đóng); cua_minh: tab của chính lệnh này.
    const me = this.callerOwner();
    const owned = tabs.map(item => {
      const tabId = Number((item as { tabId?: unknown })?.tabId);
      const claim = Number.isInteger(tabId) ? this.tabOwners.get(tabId) : undefined;
      return claim && item && typeof item === "object" ? { ...(item as Record<string, unknown>), chu: describeOwner(claim.owner), cua_minh: claim.owner === me } : item;
    });
    return { tabs: owned, browsers: this.listBrowsers(), ...(errors.length ? { errors } : {}) };
  }

  tabAction(input: TabActionInput) {
    // Mở/chuyển tab trong cửa sổ làm việc đổi tab đang hiện, nên chờ lượt cùng hàng gõ/bấm thật.
    if (input.agentWindow === true && (input.action === "open" || input.action === "activate")) {
      return this.inInputLane(input.action === "open" ? this.laneKeyTab(input.browser) : input.tabId, "tab_" + input.action, input.taskRunId, () => this.tabActionNow(input));
    }
    return this.tabActionNow(input);
  }
  /** Khóa hàng chờ cho một lệnh mở tab: lấy một tab bất kỳ của đúng trình duyệt làm đại diện. */
  private laneKeyTab(browser?: string) {
    try { const picked = this.pickBrowser(browser); return [...this.tabs.values()].find(t => t.browserId === picked.browserId)?.tabId; } catch { return undefined; }
  }
  private async tabActionNow(input: TabActionInput) {
    if (input.acceptDialog === true && !["navigate", "reload", "close"].includes(input.action)) throw new Error("accept_dialog is only supported for navigate/reload/close.");
    if (input.action === "list") return this.browserTabs(input.browser);
    if (["open", "navigate"].includes(input.action)) assertPaymentAction(input.url);
    if (["open", "navigate"].includes(input.action)) {
      if (!input.url || !/^https?:\/\//i.test(input.url)) throw new Error("Cốc Cốc tab URL must be explicit HTTP/HTTPS.");
    }
    if (input.action !== "open" && !Number.isInteger(input.tabId)) throw new Error(`tab_id is required for ${input.action}.`);
    let risk: CocCocClickRisk = { level: "low", category: "safe_navigation", reason: "Routine tab activation/open action.", taskAuthorizationRequired: false };
    if (["navigate", "reload", "back", "forward", "close"].includes(input.action)) {
      risk = { level: "moderate", category: "tab_state_change", reason: "Changing or closing an existing tab can discard unsaved page state and requires task scope.", taskAuthorizationRequired: true };
    }
    const effectiveTaskRunId = resolveTaskRunId(input.taskRunId);
    const authorization = this.requireAuthorization(risk, effectiveTaskRunId);
    // Resolve the target browser BEFORE any side effect so a command can never go to a guessed browser.
    const existing = input.action !== "open" && Number.isInteger(input.tabId) ? this.resolveTarget(Number(input.tabId), input.browser) : null;
    const targetBrowser = existing ? existing.browser : this.pickBrowser(input.browser);
    if (input.agentWindow === true && !extensionAtLeast(targetBrowser.extensionVersion, MIN_AGENT_WINDOW_EXTENSION)) {
      throw new Error(`extension_outdated: browser ${targetBrowser.browserId || "legacy"} runs extension ${targetBrowser.extensionVersion || "unknown"}, agent window needs ${MIN_AGENT_WINDOW_EXTENSION}+. Ask the user to open chrome://extensions and click Reload on "NHD MCP Cốc Cốc Agent Sensor", then retry. No tab was opened.`);
    }
    // A legacy extension would focus the host window if sent activate_tab.
    // Only send agent activation after a positive extension inventory/pulse.
    if (input.action === "activate" && input.agentWindow === true && (!existing || this.tabs.get(existing.global)?.agentWindow !== true)) throw new Error("not_in_agent_window");
    if (existing && input.action === "close" && input.allowUserTab !== true && this.tabs.get(existing.global)?.agentWindow !== true && !this.tabOwners.openedByHarness(existing.global)) {
      throw new Error(`tab_cua_nguoi_dung: tab ${existing.global} không nằm trong cửa sổ làm việc và không do harness mở trong phiên này, có thể là tab Đức đang dùng. Chưa đóng. Chỉ đóng tab mình đã mở; nếu chắc chắn đây là tab bỏ quên của mình thì gọi lại với allow_user_tab=true.`);
    }
    let tabGuard: { releaseEphemeral: () => void } | null = null;
    if (existing) {
      tabGuard = this.guardTabMutation(existing.global, effectiveTaskRunId, `coc_coc_tab_${input.action}`);
    } else if (input.action === "open") {
      // Validate the task as before, but reserve the creation slot only for
      // this operation, even if the enclosing tool call has a task context.
      if (effectiveTaskRunId) {
        if (typeof this.store.requireActiveTaskRun === "function") {
          this.store.requireActiveTaskRun(effectiveTaskRunId);
        } else {
          const row = this.taskRow(effectiveTaskRunId);
          if (!row || !["running", "waiting_confirmation"].includes(String(row.state ?? ""))) {
            throw new Error("Task run '" + effectiveTaskRunId + "' is not an active running task.");
          }
        }
      }
      tabGuard = runWithIndependentResourceContext(() =>
        this.guardTabMutation("new", undefined, "coc_coc_tab_open"));
    }
    try {
      const actionMap: Record<string, string> = { open: "create_tab", activate: "activate_tab", navigate: "navigate_tab", reload: "reload_tab", back: "back_tab", forward: "forward_tab", close: "close_tab" };
      const send = () => this.issueTransport("browser_command", { action: actionMap[input.action], tabId: existing ? existing.native : undefined, url: input.url, active: input.active === true, ...(input.agentWindow === true ? { agentWindow: true } : {}), ...(input.backgroundMode === true ? { backgroundMode: true } : {}), ...(existing && (this.tabOwners.openedByHarness(existing.global) || (input.action === "close" && input.allowUserTab === true)) ? { ownTab: true } : {}), ...(input.acceptDialog === true ? { acceptDialog: true } : {}) }, 10_000, targetBrowser);
      const response = existing && input.action === "close" ? await this.closeAndRecheck(send, existing.global, targetBrowser) : await send();
      if (!response.ok) throw new Error(response.error || `Cốc Cốc tab ${input.action} failed.`);
      if (existing && input.action === "close") this.tabOwners.release(existing.global);
      // Claim the actual created tab before releasing the creation slot.
      // All subsequent mutations use the existing durable per-tab guard.
      if (input.action === "open") {
        const raw = response.result as { tab?: { tabId?: unknown; agentWindow?: boolean } } | undefined;
        if (input.agentWindow === true && raw?.tab?.agentWindow !== true) throw new Error("agent_window_unconfirmed: extension did not confirm agent window; inspect tab list, do not replay.");
        const createdNative = raw?.tab?.tabId;
        if (typeof createdNative !== "number" || !validNativeTabId(createdNative)) {
          throw new Error("Cốc Cốc tab creation returned no valid tab id.");
        }
        this.tabOwners.claim(targetBrowser.slot * BROWSER_SLOT_BASE + createdNative, this.callerOwner(effectiveTaskRunId));
        if (effectiveTaskRunId) {
          this.guardTabMutation(targetBrowser.slot * BROWSER_SLOT_BASE + createdNative, effectiveTaskRunId, "coc_coc_tab_open_owned");
        }
      }
      const outcome = response.result as { ok?: boolean; reason?: string } | undefined;
      this.store.audit("coc_coc_tab", outcome?.ok === false ? "failure" : "success", { action: input.action, tabId: existing?.global ?? null, browser: targetBrowser.brand, browserId: targetBrowser.browserId || "legacy", risk, taskRunId: effectiveTaskRunId ?? null, taskAuthorizationId: authorization?.id ?? null });
      const tabResult = this.annotateResult(targetBrowser, response.result);
      // The tab exists now but is usable only once the extension inventory lists it.
      const openedNative = input.action === "open" ? (response.result as { tab: { tabId: number } }).tab.tabId : null;
      const openedId = openedNative === null ? null : targetBrowser.slot * BROWSER_SLOT_BASE + openedNative;
      const connection = openedId === null ? {} : await this.waitForOpenedTab(openedId)
        ? { tab_id: openedId, da_noi: true }
        : { tab_id: openedId, da_noi: false, note: "Tab was opened but is not connected yet: wait and reuse this tab_id, do not open it again." };
      return { ...(tabResult && typeof tabResult === "object" ? tabResult as Record<string, unknown> : { ok: true }), ...connection, browser: targetBrowser.brand, browserId: targetBrowser.browserId || "legacy", risk };
    } finally {
      tabGuard?.releaseEphemeral();
    }
  }

  private async waitForOpenedTab(tabId: number) {
    const deadline = Date.now() + this.openConnectWaitMs;
    while (!this.tabs.has(tabId)) {
      if (Date.now() >= deadline) return false;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return true;
  }

  // Closing the tab that carries the command drops its own answer. Only the real
  // tab list decides then; the close itself is never sent a second time.
  private async closeAndRecheck(send: () => Promise<BridgeResult>, tabId: number, browser: BrowserIdentity): Promise<BridgeResult> {
    let failure: string;
    try {
      const response = await send();
      if (response.ok || /unsaved_changes/.test(response.error ?? "")) return response;
      failure = response.error || "close failed";
    } catch (error) { failure = error instanceof Error ? error.message : String(error); }
    let open: boolean;
    try {
      const listed = await this.browserTabs(browser.browserId || "legacy");
      open = listed.tabs.some(tab => (tab as { tabId?: unknown }).tabId === tabId);
    } catch { throw new Error(`${failure} [da_dong=khong_ro] List tabs before closing again.`); }
    if (open) throw new Error(`${failure} [da_dong=false] The tab is still open.`);
    return { id: "close-recheck", ok: true, result: { ok: true, tabId: tabId - browser.slot * BROWSER_SLOT_BASE, closed: true, da_dong: true, rechecked: true } };
  }

  async screenshot(tabId?: number, browserHint?: string) {
    const shotTarget = Number.isInteger(tabId) ? this.resolveTarget(Number(tabId), browserHint) : null;
    const shotBrowser = shotTarget ? shotTarget.browser : this.pickBrowser(browserHint);
    const response = await this.issueTransport("screenshot", { tabId: shotTarget ? shotTarget.native : undefined }, 12_000, shotBrowser);
    if (!response.ok) throw new Error(response.error || "Cốc Cốc screenshot failed.");
    const raw = this.annotateResult(shotBrowser, response.result) as Record<string, unknown> | undefined;
    const dataUrl = boundedString(raw?.dataUrl, 8_000_000);
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/s);
    if (!match) throw new Error("Cốc Cốc screenshot returned invalid image data.");
    return { page: raw?.page ?? null, tab: raw?.tab ?? null, mimeType: match[1], data: match[2] };
  }

  private issueTransport(type: BridgeCommand["type"], payload: Record<string, unknown>, timeoutMs: number, browser?: BrowserIdentity) {
    const target = browser ?? this.pickBrowser();
    const transport = this.chooseTab(true, target.browserId || "legacy", false);
    if (transport) return this.issue(transport.tabId, type, payload, timeoutMs);
    // v0.34.0: the extension's background worker runs browser_command and screenshot
    // itself and polls for them per browser, so a profile with no web tab open (only
    // blank or chrome:// tabs) can still list tabs and open a new one in the agent window.
    if (target.browserId && Date.now() - Date.parse(target.lastSeenAt) < 60_000) return this.issueToBrowser(target, type, payload, timeoutMs);
    throw new Error(`bridge_missing: No fresh ${target.label || target.brand} extension transport tab is connected.`);
  }

  /** A background command addressed to a browser, not to one of its tabs. */
  private issueToBrowser(browser: BrowserIdentity, type: BridgeCommand["type"], payload: Record<string, unknown>, timeoutMs: number): Promise<BridgeResult> {
    this.prune();
    const id = `coc-${randomBytes(12).toString("hex")}`;
    const now = Date.now();
    const command: BridgeCommand = { id, tabId: browser.slot * BROWSER_SLOT_BASE, nativeTabId: 0, browserId: browser.browserId, type, payload, createdAt: now, deliveredAt: null, expiresAt: now + Math.max(1000, timeoutMs) };
    this.commands.set(id, command);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.commands.delete(id);
        this.waiters.delete(id);
        reject(this.timeoutError(command, `${browser.label || browser.brand} did not answer the background command before timeout. Make sure the extension is enabled in that profile.`));
      }, timeoutMs);
      this.waiters.set(id, { resolve, reject, timer });
      for (const wake of this.nextWaiters) wake();
    });
  }

  /** A page that asks for the OTP of a transaction is one press away from moving money, whatever its button says. */
  private assertNoTransactionOtp(tabId: number, pressed?: Omit<CocCocControl, "selectorId">) {
    if (pressed && pressed.tag !== "button" && pressed.role !== "button" && !["submit", "button", "image"].includes(pressed.type)) return;
    if (pressed && /^\s*(?:hủy|huỷ|đóng|quay lại|cancel|close|back)\s*$/iu.test((pressed.text || pressed.name).normalize("NFC"))) return;
    this.prune();
    const fields = [...this.selectors.values()].filter(item => item.tabId === tabId && ["input", "textarea"].includes(item.meta.tag)).map(item => `${item.meta.name} ${item.meta.text}`);
    const otp = fields.find(label => isCredentialControl(label) && /\botp\b|ma xac (?:thuc|nhan)|one time code/.test(normalizePaymentText(label)));
    if (!otp) return;
    if (/giao dich|transaction/.test(normalizePaymentText(otp)) || fields.some(label => isPaymentAction(label, "control"))) throw new Error(paymentBlockedMessage({ rule_id: "fin.transaction-otp", matched: otp.trim().slice(0, 80) }));
  }

  private assessClickMeta(meta: Omit<CocCocControl, "selectorId">): CocCocClickRisk {
    const description = `${meta.role} ${meta.name} ${meta.text} ${meta.href}`;
    const pay = paymentControlMetaMatch(meta);
    if (pay) return { level: "high", category: "payment", reason: paymentBlockedMessage(pay), taskAuthorizationRequired: true, hardDenied: true };
    const access = resolveAccessMode(this.accessModeSettings());
    if (access.mode === "open") {
      const denial = openControlMetaDenial(meta, access.credentialGuard);
      if (denial) return { level: "high", category: denial, reason: denial === "payment" ? paymentControlMessage(description) : "Password/OTP controls stay blocked in open mode.", taskAuthorizationRequired: true, hardDenied: true };
    }
    if (/^javascript:/i.test(meta.href)) return { level: "critical", category: "script_protocol", reason: "Script-protocol navigation is never allowed.", taskAuthorizationRequired: true, hardDenied: true };
    if (/^tel:/i.test(meta.href)) return { level: "high", category: "call", reason: "Phone/voice call protocol is platform-hard-denied.", taskAuthorizationRequired: true, hardDenied: true };
    if (/^(?:mailto|sms):/i.test(meta.href)) return { level: "high", category: "external_protocol", capabilityAction: "external_protocol", reason: "External communication protocol requires explicit high-risk task scope.", taskAuthorizationRequired: true };
    if (meta.type === "password") return { level: "critical", category: "credentials", reason: "Credential controls are platform-hard-denied.", taskAuthorizationRequired: true, hardDenied: true };
    if (meta.type === "file") return { level: "high", category: "upload", capabilityAction: "upload", reason: "File-picker/upload controls require explicit high-risk task scope.", taskAuthorizationRequired: true };
    if (meta.download) return { level: "high", category: "download", capabilityAction: "download", reason: "Downloads require explicit high-risk task scope.", taskAuthorizationRequired: true };
    for (const hardRule of HARD_DENY_ACTION_RULES) {
      if (hardRule.test.test(description)) {
        return {
          level: "high",
          category: hardRule.category,
          reason: `Hard-denied '${hardRule.category}' action is blocked by workstation safety policy.`,
          taskAuthorizationRequired: true,
          hardDenied: true,
        };
      }
    }
    for (const rule of HIGH_ACTION_RULES) {
      if (rule.test.test(description)) {
        return {
          level: "high",
          category: rule.category,
          capabilityAction: rule.capabilityAction,
          reason: `Sensitive '${rule.category}' action requires explicit high-risk task scope.`,
          taskAuthorizationRequired: true,
        };
      }
    }
    const commitMatch = description.match(TASK_SCOPED_ACTION_PATTERN);
    if ((meta.formAssociated && (meta.type === "submit" || meta.type === "image")) || commitMatch) {
      const matchedVerb = (commitMatch?.[1]?.toLowerCase() ?? "submit") as TaskCapabilityAction;
      return {
        level: "moderate",
        category: "ordinary_commit",
        capabilityAction: matchedVerb,
        reason: "Ordinary workflow commit requires an active task-scoped authorization.",
        taskAuthorizationRequired: true,
      };
    }
    return { level: "low", category: "safe_navigation", reason: "Routine navigation/control action.", taskAuthorizationRequired: false };
  }

  private openMode() { return resolveAccessMode(this.accessModeSettings()).mode === "open"; }

  private assertFieldAllowed(meta: ControlMeta, description: string) {
    const type = meta.type ?? "";
    const pay = paymentControlMetaMatch(meta);
    if (pay) throw new Error(paymentBlockedMessage(pay));
    const access = resolveAccessMode(this.accessModeSettings());
    if (access.mode === "open") {
      if (type === "file") throw new Error("A file input cannot be filled as text; use coc_coc_upload_file.");
      assertOpenControlMeta(meta, access.credentialGuard);
      return;
    }
    if (type === "password" || type === "file" || BLOCKED_FIELD_PATTERN.test(description)) throw new Error("Sensitive Cốc Cốc field is blocked.");
  }

  private requireAuthorization(risk: CocCocClickRisk, taskRunId?: string) {
    if (risk.level === "low") return null;
    const access = resolveAccessMode(this.accessModeSettings());
    if (access.mode === "open") {
      if (risk.reason.startsWith("PAYMENT_BLOCKED") || ["payment", "transfer", "purchase"].includes(risk.category)) throw new Error(`${risk.reason.startsWith("PAYMENT_BLOCKED") ? risk.reason : `PAYMENT_BLOCKED: payment action is platform-hard-denied. rule_id=fin.${risk.category}`}; it remains blocked in open mode.`);
      if (access.credentialGuard && risk.category === "credentials") throw new Error("CREDENTIAL_BLOCKED: password/OTP controls stay blocked in open mode.");
      return taskRunId && this.taskAuthorizations ? this.taskAuthorizations.active(taskRunId) : null;
    }
    if (risk.level === "critical") throw new Error(`Cốc Cốc action is blocked by workstation safety policy: ${risk.reason}`);
    if (risk.hardDenied || isHardDeniedCapability(risk.category)) {
      if (risk.reason.startsWith("PAYMENT_BLOCKED")) throw new Error(`${risk.reason}; it is outside the durable task objective and remains blocked.`);
      throw new Error(`Cốc Cốc high-risk '${risk.category}' action is platform-hard-denied and outside the durable task objective; it remains blocked.`);
    }
    if (!taskRunId || !this.taskAuthorizations) {
      throw new Error(`Cốc Cốc ${risk.level}-risk action requires an active task-scoped authorization; retry with task_run_id after authorizing the durable task.`);
    }
    const run = this.taskRow(taskRunId);
    if (!run || String(run.state) !== "running") throw new Error("Cốc Cốc task-scoped action requires a currently running durable task.");
    if (!this.taskAuthorizations.allows(taskRunId, risk.level)) {
      throw new Error(`Cốc Cốc ${risk.level}-risk action is not covered by the active task authorization.`);
    }
    if (risk.level === "high" && !this.objectiveAllowsHighRisk(String(run.objective ?? ""), risk.category)) {
      throw new Error(`Cốc Cốc high-risk '${risk.category}' action is outside the durable task objective and remains blocked.`);
    }
    return this.taskAuthorizations.active(taskRunId);
  }

  private tabScopeCandidates(tabId: number): string[] {
    const tab = this.tabs.get(tabId);
    const candidates: string[] = [];
    if (tab?.title) candidates.push(tab.title);
    if (tab?.url) {
      candidates.push(tab.url);
      try {
        const host = new URL(tab.url).hostname.toLowerCase().replace(/^www\./, "");
        if (host) {
          candidates.push(`domain:${host}`);
          candidates.push(host);
        }
      } catch {}
    }
    if (tab?.browserLabel) candidates.push(tab.browserLabel);
    if (tab?.browserId) candidates.push(tab.browserId, tab.browser);
    if (!tab?.browserId || tab.browser === "coccoc") candidates.push("CocCoc", "Cốc Cốc");
    return [...new Set(candidates.filter(Boolean))];
  }

  private consumeTabCapabilityIfApplicable(tabId: number, risk: CocCocClickRisk, taskRunId?: string): TaskCapabilityUse | null {
    if (this.openMode() || !taskRunId || !risk.capabilityAction) return null;
    if (!this.taskAuthorizations?.activeCapabilities || !this.taskAuthorizations?.matchCapability || !this.taskAuthorizations?.consumeCapability) {
      return null;
    }
    const activeLeases = this.taskAuthorizations.activeCapabilities(taskRunId);
    const hasHistory = this.taskAuthorizations.hasCapabilityHistory ? this.taskAuthorizations.hasCapabilityHistory(taskRunId) : activeLeases.length > 0;
    if (!activeLeases.length && !hasHistory) return null;
    const candidates = this.tabScopeCandidates(tabId);
    const actionCandidates: TaskCapabilityAction[] = risk.capabilityAction === "submit"
      ? ["submit", "send"]
      : risk.capabilityAction === "send"
      ? ["send", "submit"]
      : [risk.capabilityAction];
    for (const candidateScope of candidates) {
      for (const action of actionCandidates) {
        if (this.taskAuthorizations.matchCapability(taskRunId, candidateScope, action)) {
          return this.taskAuthorizations.consumeCapability(taskRunId, candidateScope, action);
        }
      }
    }
    const tab = this.tabs.get(tabId);
    const label = tab?.title || tab?.url || `tab:${tabId}`;
    throw new Error(`No active capability lease covers '${risk.capabilityAction}' for Cốc Cốc tab '${label}' (requires an active capability lease scoped to '${label}').`);
  }

  private checkTabComposeCapabilityIfApplicable(tabId: number, taskRunId?: string): TaskCapabilityLeaseView | null {
    if (this.openMode() || !taskRunId || !this.taskAuthorizations?.activeCapabilities || !this.taskAuthorizations?.matchCapability) {
      return null;
    }
    const activeLeases = this.taskAuthorizations.activeCapabilities(taskRunId);
    const hasHistory = this.taskAuthorizations.hasCapabilityHistory ? this.taskAuthorizations.hasCapabilityHistory(taskRunId) : activeLeases.length > 0;
    if (!activeLeases.length && !hasHistory) return null;
    const candidates = this.tabScopeCandidates(tabId);
    const composeActions: TaskCapabilityAction[] = ["send", "submit", "reply", "comment", "post"];
    for (const candidateScope of candidates) {
      for (const action of composeActions) {
        const matched = this.taskAuthorizations.matchCapability(taskRunId, candidateScope, action);
        if (matched) return matched;
      }
    }
    const tab = this.tabs.get(tabId);
    const label = tab?.title || tab?.url || `tab:${tabId}`;
    throw new Error(`No active capability lease covers compose fill for Cốc Cốc tab '${label}' (requires an active capability lease scoped to '${label}').`);
  }

  private taskRow(taskRunId: string): Record<string, unknown> | null {
    const db = (this.store as Store & { db?: { prepare?: (sql: string) => { get?: (...args: unknown[]) => unknown } } }).db;
    if (!db?.prepare) return null;
    const row = db.prepare("SELECT id,objective,state FROM agent_runs WHERE id=?").get?.(taskRunId);
    return row && typeof row === "object" ? row as Record<string, unknown> : null;
  }

  private objectiveAllowsHighRisk(objective: string, category: string) {
    if (category === "download") return /\b(download|tải\s*xuống|tải\s*về)\b/i.test(objective);
    if (category === "external_protocol") return /\b(call|message|email|sms|gọi|nhắn|gửi\s*mail|gửi\s*email)\b/i.test(objective);
    const rule = HIGH_ACTION_RULES.find((item) => item.category === category);
    return Boolean(rule?.objective.test(objective));
  }

  private issue(tabId: number, type: BridgeCommand["type"], payload: Record<string, unknown>, timeoutMs: number): Promise<BridgeResult> {
    this.prune();
    const owner = this.tabs.get(tabId);
    if (!owner) throw new Error("bridge_missing: Cốc Cốc tab is not connected to the DOM bridge.");
    const id = `coc-${randomBytes(12).toString("hex")}`;
    const now = Date.now();
    const command: BridgeCommand = { id, tabId, nativeTabId: owner.nativeTabId, browserId: owner.browserId, type, payload, createdAt: now, deliveredAt: null, expiresAt: now + Math.max(1000, timeoutMs) };
    this.commands.set(id, command);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.commands.delete(id);
        this.waiters.delete(id);
        reject(this.timeoutError(command, "Cốc Cốc extension did not return the DOM command before timeout. Make sure the tab is open and the extension is enabled."));
      }, timeoutMs);
      this.waiters.set(id, { resolve, reject, timer });
      for (const wake of this.nextWaiters) wake();
    });
  }

  private chooseSpecificTab(tabId?: number, browser?: string) {
    this.prune();
    if (Number.isInteger(tabId)) {
      const target = this.resolveTarget(Number(tabId), browser);
      const tab = this.tabs.get(target.global);
      if (!tab) throw new Error(`bridge_missing: Cốc Cốc tab ${tabId} is not connected. Tab đã đóng, hoặc không phải trang http/https (about:blank, chrome://) nên không đọc được.`);
      return tab;
    }
    const tab = this.chooseTab(true, browser);
    if (!tab) throw new Error("bridge_missing: Trình duyệt này chưa có tab web nào mở. Mở tab trước bằng withTab(url, ...) hoặc coc_coc_tab({action:'open', url, agent_window:true}) (mở ngầm trong cửa sổ làm việc), rồi làm tiếp.");
    return tab;
  }

  private chooseTab(requireFresh: boolean, browserHint?: string, strict = true): CocCocTabReport | null {
    let tabs: CocCocTabReport[];
    if (browserHint) tabs = this.listTabs(browserHint);
    else {
      tabs = this.listTabs();
      if (strict && this.liveBrowsers().length) tabs = this.listTabs(this.pickBrowser().browserId || "legacy");
    }
    const now = Date.now();
    return tabs.find((item) => item.active && (!requireFresh || now - Date.parse(item.lastSeenAt) < 30_000))
      ?? tabs.find((item) => !requireFresh || now - Date.parse(item.lastSeenAt) < 30_000)
      ?? null;
  }

  // ---- v0.24.82 composer draft guard -------------------------------------------------------
  private composerGuard() {
    const guard = resolveComposerDraftGuard(this.composerDraftGuardSettings());
    return this.openMode() ? { ...guard, mode: "off" as const } : guard;
  }

  private composerFillGuardApplies(cached: SelectorCache) {
    return isGuardedComposerUrl(this.tabs.get(cached.tabId)?.url ?? "", this.composerGuard()) && isComposerLikeControl(cached.meta);
  }

  private composerSendCheckApplies(tabId: number) {
    const settings = this.composerGuard();
    return settings.sendCheck && isGuardedComposerUrl(this.tabs.get(tabId)?.url ?? "", settings);
  }

  private ownComposerFill(tabId: number) {
    const record = this.composerFills.get(tabId);
    if (record && Date.now() - record.at > 30 * 60_000) { this.composerFills.delete(tabId); return null; }
    return record ?? null;
  }

  /**
   * Live previews (collapsed, at most 500 characters each) of the chat boxes on a tab, read with the
   * ordinary inspect command so no extension update is needed. With a descriptor only the matching
   * control is returned; server-side selectors handed to the client are left untouched.
   */
  private async readComposerPreviews(tabId: number, descriptor?: ComposerDescriptor | null, bounds?: CocCocControl["bounds"]): Promise<string[]> {
    const queries = descriptor ? [descriptor.name || descriptor.role || descriptor.tag] : ["textbox", "textarea", ""];
    const found = new Map<string, { text: string; distance: number }>();
    for (const query of queries) {
      const response = await this.issue(tabId, "inspect", { query: String(query ?? "").slice(0, 500), limit: 500 }, READ_WAIT_MS);
      if (!response.ok) throw new Error(response.error || "Cốc Cốc DOM inspection failed.");
      const controls = Array.isArray((response.result as { controls?: unknown[] } | undefined)?.controls) ? (response.result as { controls: Array<Record<string, unknown>> }).controls : [];
      for (const item of controls) {
        const meta = { tag: boundedString(item.tag, 60), role: boundedString(item.role, 100), name: boundedString(item.name, 300), type: boundedString(item.type, 100), contentEditable: Boolean(item.contentEditable) };
        if (!isComposerLikeControl(meta)) continue;
        if (descriptor && (meta.tag !== descriptor.tag || meta.role !== descriptor.role || meta.name !== descriptor.name || meta.type !== descriptor.type || meta.contentEditable !== descriptor.contentEditable)) continue;
        const box = item.bounds && typeof item.bounds === "object" ? item.bounds as { x?: number; y?: number; width?: number; height?: number } : null;
        const key = [meta.tag, meta.role, meta.name, Math.round(Number(box?.x ?? 0)), Math.round(Number(box?.y ?? 0)), Math.round(Number(box?.width ?? 0))].join("|");
        const distance = box && bounds ? Math.abs(Number(box.x ?? 0) - bounds.x) + Math.abs(Number(box.y ?? 0) - bounds.y) : 0;
        found.set(key, { text: squashComposerText(boundedString(item.text, COMPOSER_PREVIEW_LIMIT) || boundedString(item.value, COMPOSER_PREVIEW_LIMIT)), distance });
      }
    }
    const list = [...found.values()];
    if (descriptor && bounds && list.length > 1) return [list.sort((a, b) => a.distance - b.distance)[0].text];
    return list.map((item) => item.text);
  }

  /** Returns null when the guard does not apply; throws composer_has_draft when a foreign draft is in the chat box. */
  private async guardComposerBeforeFill(cached: SelectorCache, operation: string): Promise<{ state: "empty" | "own" } | null> {
    const settings = this.composerGuard();
    const url = this.tabs.get(cached.tabId)?.url ?? "";
    if (!isGuardedComposerUrl(url, settings) || !isComposerLikeControl(cached.meta)) return null;
    const descriptor: ComposerDescriptor = { tag: cached.meta.tag, role: cached.meta.role, name: cached.meta.name, type: cached.meta.type, contentEditable: cached.meta.contentEditable };
    let live = squashComposerText(cached.meta.text || cached.meta.value), source = "inspect_cache";
    try {
      const previews = await this.readComposerPreviews(cached.tabId, descriptor, cached.meta.bounds);
      if (previews.length) { live = previews[0]; source = "live"; }
    } catch { /* The text seen at inspect time is still a valid, slightly older reading. */ }
    const state = classifyComposerText(live, this.ownComposerFill(cached.tabId));
    if (state === "foreign") {
      this.store.audit("composer_draft_guard", "blocked_fill", { tabId: cached.tabId, operation, source, draftChars: live.length, host: safeHost(url) });
      throw new Error(composerHasDraftMessage(live));
    }
    return { state };
  }

  private async rememberComposerFill(cached: SelectorCache, text: string) {
    const descriptor: ComposerDescriptor = { tag: cached.meta.tag, role: cached.meta.role, name: cached.meta.name, type: cached.meta.type, contentEditable: cached.meta.contentEditable };
    let preview = "";
    try { preview = (await this.readComposerPreviews(cached.tabId, descriptor, cached.meta.bounds))[0] ?? ""; } catch { /* The filled text itself is the fallback reference. */ }
    this.composerFills.set(cached.tabId, { text, preview, at: Date.now(), descriptor });
  }

  /** Before Send/Enter on a guarded chat host: every non-empty chat box must hold exactly the last harness fill. */
  private async assertComposerSafeToSend(tabId: number, operation: string) {
    const settings = this.composerGuard();
    const url = this.tabs.get(tabId)?.url ?? "";
    if (!settings.sendCheck || !isGuardedComposerUrl(url, settings)) return;
    const own = this.ownComposerFill(tabId);
    let previews: string[];
    // With a harness fill on record only that chat box is compared; other editable surfaces (canvas, message edit) are not chat boxes being sent.
    try { previews = await this.readComposerPreviews(tabId, own?.descriptor ?? null); }
    catch (error) {
      this.store.audit("composer_draft_guard", "blocked_send", { tabId, operation, reason: "unreadable", host: safeHost(url) });
      throw new Error("composer_unverified_before_send: the chat box could not be read, so nothing was sent. Inspect the tab and try again. " + (error instanceof Error ? error.message : String(error)));
    }
    const foreign = previews.find((text) => classifyComposerText(text, own) === "foreign");
    if (foreign === undefined) return;
    this.store.audit("composer_draft_guard", "blocked_send", { tabId, operation, hadOwnFill: Boolean(own), draftChars: foreign.length, host: safeHost(url) });
    throw new Error(composerChangedMessage(foreign, Boolean(own)));
  }

  private resolveSelector(selectorId: string) {
    this.prune();
    const cached = this.selectors.get(selectorId);
    if (!cached) throw new Error("Cốc Cốc selector expired; inspect the tab again.");
    return cached;
  }

  private clearTabSelectors(tabId: number) {
    for (const [key, value] of this.selectors) if (value.tabId === tabId) this.selectors.delete(key);
  }

  private prune() {
    const now = Date.now();
    for (const [tabId, tab] of this.tabs) if (now - Date.parse(tab.lastSeenAt) > 30_000) this.tabs.delete(tabId);
    for (const [key, selector] of this.selectors) if (selector.expiresAt < now || !this.tabs.has(selector.tabId)) this.selectors.delete(key);
    for (const [id, command] of this.commands) {
      if (command.expiresAt >= now) continue;
      this.commands.delete(id);
      const waiter = this.waiters.get(id);
      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.reject(this.timeoutError(command, "Cốc Cốc DOM command expired."));
        this.waiters.delete(id);
      }
    }
  }
}
