// v0.30.0: tell browser profiles apart. Every NHD extension install stores its
// browserId in chrome.storage.local, which Chromium keeps as LevelDB files under
// <User Data>\<profile>\Local Extension Settings\<extension id>\. Finding that id
// on disk tells us which browser (Chrome, Cốc Cốc, Edge...) and which profile it
// is, and Local State names the profile and its signed-in account. Read-only:
// nothing here writes to a browser profile.
import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type BrowserProfile = {
  /** Real browser family from where the profile lives on disk. */
  vendor: string;
  userDataDir: string;
  /** Profile folder name, e.g. "Default", "Profile 6". */
  profileDir: string;
  /** Name the user gave the profile (shown on the profile button). */
  name: string;
  /** Signed-in account e-mail, empty when not signed in. */
  account: string;
  /** Account display name, empty when not signed in. */
  gaiaName: string;
  /** Label from the alias file, empty when none. */
  alias: string;
  /** This is the profile named by macDinh in the alias file. */
  preferred: boolean;
  /** More than one profile holds this browserId (copied profile); first one wins. */
  ambiguous?: boolean;
};

export type BrowserRoot = { vendor: string; dir: string };

const KNOWN_ROOTS: [string, string][] = [
  ["chrome", "Google\\Chrome\\User Data"],
  ["coccoc", "CocCoc\\Browser\\User Data"],
  ["edge", "Microsoft\\Edge\\User Data"],
  ["brave", "BraveSoftware\\Brave-Browser\\User Data"],
  ["vivaldi", "Vivaldi\\User Data"],
  ["chromium", "Chromium\\User Data"],
];

export function defaultBrowserRoots(env: NodeJS.ProcessEnv = process.env): BrowserRoot[] {
  const local = env.LOCALAPPDATA;
  if (!local) return [];
  return KNOWN_ROOTS.map(([vendor, rel]) => ({ vendor, dir: path.join(local, rel) })).filter(root => existsSync(root.dir));
}

const MAX_FILE = 16 * 1024 * 1024;

async function listDirs(dir: string) {
  try { return (await readdir(dir, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name); }
  catch { return [] as string[]; }
}

async function profileHolds(profilePath: string, needle: Buffer) {
  const settings = path.join(profilePath, "Local Extension Settings");
  for (const ext of await listDirs(settings)) {
    const dir = path.join(settings, ext);
    let files: string[] = [];
    try { files = await readdir(dir); } catch { continue; }
    for (const file of files) {
      if (!/\.(log|ldb)$/i.test(file)) continue;
      const full = path.join(dir, file);
      try {
        if ((await stat(full)).size > MAX_FILE) continue;
        if ((await readFile(full)).includes(needle)) return true;
      } catch { /* locked or vanished: skip */ }
    }
  }
  return false;
}

function readProfileInfo(userDataDir: string, profileDir: string) {
  try {
    const state = JSON.parse(readFileSync(path.join(userDataDir, "Local State"), "utf8"));
    const info = state?.profile?.info_cache?.[profileDir] ?? {};
    return {
      name: String(info.name ?? "").slice(0, 80),
      account: String(info.user_name ?? "").slice(0, 120),
      gaiaName: String(info.gaia_name ?? "").slice(0, 80),
    };
  } catch { return { name: "", account: "", gaiaName: "" }; }
}

export function normalizeKey(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9@.:]/g, "");
}

/**
 * Alias file (kept out of git, in the data dir):
 *   {"aliases": {"chrome:Profile 6": "Chrome – Work"}, "macDinh": "chrome:Profile 6"}
 * Alias keys may be vendor:profileDir, the account e-mail or the profile name.
 * macDinh names the profile used when a command gives no browser. A flat
 * {"key": "label"} object is read as aliases only.
 */
/**
 * v0.32.0: a project rule locks every code_run task whose name contains one of
 * its keywords to one browser profile:
 *   "duAn": [{"ten": "Project A", "hoSo": "chrome:Default", "tuKhoa": ["proj a", "pa"]}]
 * Rules are tried in order; the first whose keyword is in the task name wins.
 */
export type ProjectRule = { ten: string; hoSo: string; tuKhoa: string[] };

export function readProfileSettings(file?: string): { aliases: Record<string, string>; defaultKey: string; duAn: ProjectRule[] } {
  const empty = { aliases: {}, defaultKey: "", duAn: [] as ProjectRule[] };
  if (!file || !existsSync(file)) return empty;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return empty;
    const source = raw.aliases && typeof raw.aliases === "object" ? raw.aliases : raw;
    const aliases: Record<string, string> = {};
    for (const [key, value] of Object.entries(source)) if (key !== "macDinh" && typeof value === "string" && value.trim()) aliases[normalizeKey(key)] = value.trim().slice(0, 60);
    const duAn: ProjectRule[] = [];
    if (Array.isArray(raw.duAn)) for (const item of raw.duAn.slice(0, 20)) {
      const hoSo = typeof item?.hoSo === "string" ? normalizeKey(item.hoSo) : "";
      const tuKhoa = Array.isArray(item?.tuKhoa) ? item.tuKhoa.map(normalizeWords).filter((k: string) => k.length >= 2).slice(0, 40) : [];
      if (hoSo && tuKhoa.length) duAn.push({ ten: String(item.ten ?? hoSo).slice(0, 60), hoSo, tuKhoa });
    }
    return { aliases, defaultKey: typeof raw.macDinh === "string" ? normalizeKey(raw.macDinh) : "", duAn };
  } catch { return empty; }
}

/** Accent-free, lower case, letters and digits only: "Hợp tác xã" -> "hoptacxa". */
export function normalizeWords(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The rule a task name falls under, or null. */
export function ruleForTask(task: string | undefined, rules: ProjectRule[]) {
  const name = normalizeWords(task);
  if (!name) return null;
  return rules.find(rule => rule.tuKhoa.some(word => name.includes(word))) ?? null;
}

let cached: { file: string; at: number; value: ReturnType<typeof readProfileSettings> } | null = null;
/** readProfileSettings with a 5 s cache, for checks on every browser command. */
export function cachedProfileSettings(file?: string) {
  const key = file ?? "";
  if (cached && cached.file === key && Date.now() - cached.at < 5000) return cached.value;
  cached = { file: key, at: Date.now(), value: readProfileSettings(file) };
  return cached.value;
}

export function readAliases(file?: string) { return readProfileSettings(file).aliases; }

function profileKeys(profile: { vendor: string; profileDir: string; account: string; name: string }) {
  return [`${profile.vendor}:${profile.profileDir}`, profile.account, profile.name].filter(Boolean).map(normalizeKey);
}

export function aliasFor(profile: Omit<BrowserProfile, "alias" | "preferred">, aliases: Record<string, string>) {
  for (const key of profileKeys(profile)) {
    const hit = aliases[key];
    if (hit) return hit;
  }
  return "";
}

export async function findBrowserProfile(browserId: string, options: { roots?: BrowserRoot[]; aliasFile?: string } = {}): Promise<BrowserProfile | null> {
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(String(browserId ?? ""))) return null;
  const needle = Buffer.from(browserId, "utf8");
  const hits: { root: BrowserRoot; profileDir: string }[] = [];
  for (const root of options.roots ?? defaultBrowserRoots()) {
    for (const profileDir of await listDirs(root.dir)) {
      if (profileDir === "System Profile" || profileDir === "Guest Profile") continue;
      if (await profileHolds(path.join(root.dir, profileDir), needle)) hits.push({ root, profileDir });
    }
  }
  if (!hits.length) return null;
  const { root, profileDir } = hits[0];
  const base = { vendor: root.vendor, userDataDir: root.dir, profileDir, ...readProfileInfo(root.dir, profileDir) };
  const settings = readProfileSettings(options.aliasFile);
  const preferred = Boolean(settings.defaultKey) && profileKeys(base).includes(settings.defaultKey);
  return { ...base, alias: aliasFor(base, settings.aliases), preferred, ...(hits.length > 1 ? { ambiguous: true } : {}) };
}

/** Every profile of every known browser, for "which profile has no extension yet" hints. */
export function listAllProfiles(roots: BrowserRoot[] = defaultBrowserRoots()) {
  const out: { vendor: string; profileDir: string; name: string; account: string }[] = [];
  for (const root of roots) {
    try {
      const state = JSON.parse(readFileSync(path.join(root.dir, "Local State"), "utf8"));
      for (const [profileDir, info] of Object.entries<any>(state?.profile?.info_cache ?? {})) out.push({ vendor: root.vendor, profileDir, name: String(info?.name ?? ""), account: String(info?.user_name ?? "") });
    } catch { /* no Local State */ }
  }
  return out;
}
