import { isOpenAccess, type AccessModeSettings } from "./access-mode.js";

/**
 * Code-only mode: AI clients see code_run plus a few one-step reads. Every other
 * tool stays registered and callable from inside a code_run script.
 * The client name is self-declared, so this steers clients; it is not a security boundary.
 */
export type CodeOnlySettings = {
  enabled?: boolean;
  /** Extra tools shown next to code_run. code_run and tool_describe are always shown. */
  exposedTools?: string[];
  /** Client-name prefixes that keep direct access (local scripts that already batch calls). */
  exemptClients?: string[];
};

export const DEFAULT_CODE_ONLY: Required<CodeOnlySettings> = {
  enabled: false,
  exposedTools: ["runtime_identity", "workstation_health"],
  exemptClients: ["nhd-code-mode"],
};

const ALWAYS_EXPOSED = ["code_run", "tool_describe"];
/** Some clients cut tool descriptions at 2,048 characters. */
const MAX_INDEX_CHARS = 2_000;
/** Listed first so a truncated index still names the everyday tools. */
const INDEX_ORDER = ["coc_coc_", "web_", "fs_", "terminal_", "python_", "code_", "script_", "ps_", "print_", "docx_", "pdf_", "office_", "outlook_", "tinh_", "ke_", "luat_", "video_", "brain_", "tri_", "bai_", "quy_", "project_", "context_", "task_", "doc_", "document_", "media_", "desktop_", "screen_", "intake_", "browser_"];

type Config = { accessMode?: AccessModeSettings; codeOnly?: CodeOnlySettings };

const strings = (value: unknown, fallback: string[]): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === "string" && !!x.trim()).map(x => x.trim()) : fallback;

export function codeOnlyActive(config: Config, clientName?: string | null): boolean {
  if (config.codeOnly?.enabled !== true) return false;
  // Guarded code_run is read-only, and without code_run nothing could reach the other tools.
  if (!isOpenAccess(config) || process.env.NHD_CODE_RUN === "0") return false;
  const name = (clientName ?? "").toLowerCase();
  return !strings(config.codeOnly.exemptClients, DEFAULT_CODE_ONLY.exemptClients)
    .some(prefix => name.startsWith(prefix.toLowerCase()));
}

export function codeOnlyExposed(settings?: CodeOnlySettings): Set<string> {
  return new Set([...ALWAYS_EXPOSED, ...strings(settings?.exposedTools, DEFAULT_CODE_ONLY.exposedTools)]);
}

/** Compact index: "coc_coc_{click,fill,tab}; fs_{list,read}; code_review". */
export function codeOnlyIndex(names: readonly string[], maxChars = MAX_INDEX_CHARS): string {
  const groups = new Map<string, string[]>();
  for (const name of names) {
    const prefix = INDEX_ORDER.find(p => name.startsWith(p)) ?? name.slice(0, name.indexOf("_") + 1);
    groups.set(prefix, [...(groups.get(prefix) ?? []), name.slice(prefix.length)]);
  }
  const rank = (prefix: string) => { const i = INDEX_ORDER.indexOf(prefix); return i < 0 ? INDEX_ORDER.length : i; };
  const parts = [...groups].sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([prefix, rest]) => rest.length > 1 && prefix ? `${prefix}{${rest.join(",")}}` : rest.map(r => prefix + r).join("; "));
  let text = "";
  for (const part of parts) {
    if (text.length + part.length + 2 > maxChars - 32) return text + "; … rest: tools.tool_search";
    text += (text ? "; " : "") + part;
  }
  return text;
}

export function codeOnlyTools<T extends { name: string; description?: string }>(tools: T[], settings?: CodeOnlySettings): T[] {
  const exposed = codeOnlyExposed(settings);
  const inner = tools.filter(tool => !exposed.has(tool.name)).map(tool => tool.name);
  return tools.filter(tool => exposed.has(tool.name)).map(tool => {
    if (tool.name === "code_run") return { ...tool, description:
      "The only way to use the NHD tools on the user's Windows PC: files, terminal, Python, Office, PDF, web, the user's Chrome. " + (tool.description ?? "") };
    if (tool.name === "tool_describe") {
      const head = "Parameters and results of the NHD tools that the code_run description does not show. Call them inside code_run: ";
      return { ...tool, description: head + codeOnlyIndex(inner, MAX_INDEX_CHARS - head.length) };
    }
    return tool;
  });
}

export function codeOnlyDenial(name: string, args: unknown): string {
  let shown = "{...}";
  try { const json = JSON.stringify(args ?? {}); if (json && json.length <= 800) shown = json; } catch { /* keep placeholder */ }
  return `CODE_ONLY: ${name} chỉ gọi được từ bên trong code_run. Gom các bước vào một script rồi chạy code_run với code: ` +
    `return await callTool(${JSON.stringify(name)}, ${shown}); Xem tham số bằng tool_describe.`;
}
