/**
 * v0.24.78 context diet: bounded result shapes for the tools that fill the model's context fastest.
 * Pure functions; every behaviour is opt-in through config.contextDiet so the legacy output stays the default.
 */
export type ContextDietSettings = {
  /** "compact" trims coc_coc_inspect rows and lowers the coc_coc_snapshot default; "full" keeps legacy output. */
  browserReads?: "full" | "compact";
  inspectBudgetChars?: number;
  snapshotDefaultMaxChars?: number;
  /** When true, an explicit context_bootstrap max_chars is enforced on the whole result. */
  bootstrapHardCap?: boolean;
};

export const DEFAULT_CONTEXT_DIET: Required<ContextDietSettings> = Object.freeze({
  browserReads: "full",
  inspectBudgetChars: 12_000,
  snapshotDefaultMaxChars: 15_000,
  bootstrapHardCap: false,
});

export function resolveContextDiet(settings?: ContextDietSettings | null): Required<ContextDietSettings> {
  const s = settings && typeof settings === "object" ? settings : {};
  const bounded = (value: unknown, fallback: number, min: number, max: number) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(Math.floor(n), max)) : fallback;
  };
  return {
    browserReads: s.browserReads === "compact" ? "compact" : "full",
    inspectBudgetChars: bounded(s.inspectBudgetChars, DEFAULT_CONTEXT_DIET.inspectBudgetChars, 2_000, 200_000),
    snapshotDefaultMaxChars: bounded(s.snapshotDefaultMaxChars, DEFAULT_CONTEXT_DIET.snapshotDefaultMaxChars, 1_000, 100_000),
    bootstrapHardCap: s.bootstrapHardCap === true,
  };
}

function clip(value: unknown, max: number): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : text.slice(0, Math.max(1, max - 1)).trimEnd() + "…";
}

const MIN_COMPACT_CONTROLS = 8;

/**
 * Compact view of a coc_coc_inspect result. selectorId is untouched (the server-side selector cache keeps
 * the full metadata used by click/fill policy), empty/false fields are dropped, long strings are clipped and
 * the list stops at a character budget. Nothing is hidden silently: omitted rows are counted and a hint says
 * how to get them.
 */
export function compactInspectResult(value: any, budgetChars: number = DEFAULT_CONTEXT_DIET.inspectBudgetChars) {
  if (!value || typeof value !== "object" || !Array.isArray(value.controls)) return value;
  const controls: any[] = value.controls;
  const out: Array<Record<string, unknown>> = [];
  let used = 0;
  for (const control of controls) {
    if (!control || typeof control !== "object") continue;
    const item: Record<string, unknown> = { selectorId: control.selectorId, tag: control.tag };
    if (control.role) item.role = control.role;
    const name = clip(control.name, 120);
    const text = clip(control.text, 160);
    if (name) item.name = name;
    if (text && text !== name) item.text = text;
    if (control.type) item.type = control.type;
    const fieldValue = clip(control.value, 80);
    if (fieldValue) item.value = fieldValue;
    const href = clip(control.href, 120);
    if (href) item.href = href;
    if (control.disabled) item.disabled = true;
    if (control.formAssociated) item.formAssociated = true;
    if (control.download) item.download = true;
    if (control.contentEditable) item.contentEditable = true;
    const b = control.bounds;
    if (b && typeof b === "object" && [b.x, b.y, b.width, b.height].every((n) => Number.isFinite(Number(n)))) {
      item.box = [Math.round(Number(b.x)), Math.round(Number(b.y)), Math.round(Number(b.width)), Math.round(Number(b.height))];
    }
    const size = JSON.stringify(item).length + 1;
    if (out.length >= MIN_COMPACT_CONTROLS && used + size > budgetChars) break;
    out.push(item);
    used += size;
  }
  const omittedByBudget = controls.length - out.length;
  const truncated = Boolean(value.truncated) || omittedByBudget > 0;
  return {
    page: value.page,
    controls: out,
    total: value.total,
    truncated,
    detail: "compact",
    fields: "box=[x,y,width,height]; empty and false fields are omitted; name/text/value/href are clipped.",
    ...(omittedByBudget > 0 ? { omittedByBudget } : {}),
    ...(truncated ? { hint: "More controls exist. Narrow with query, or pass detail=full for every row with full href and bounds." } : {}),
  };
}

const BOOTSTRAP_PROTECTED = new Set([
  "available", "runtimeVersion", "bindingResolution", "resumeState", "activeProject", "checkpoint",
  "resumePrompt", "contextMode", "workingState", "budget", "handoff",
]);

function shrink(value: unknown): unknown {
  if (typeof value === "string") return value.length > 400 ? value.slice(0, Math.floor(value.length / 2)).trimEnd() + "…" : "";
  if (Array.isArray(value)) return value.length > 1 ? value.slice(0, Math.ceil(value.length / 2)) : [];
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return null;
    let largestKey = entries[0][0];
    let largest = -1;
    for (const [key, item] of entries) {
      const size = JSON.stringify(item ?? null).length;
      if (size > largest) { largest = size; largestKey = key; }
    }
    if (largest <= 80) return null;
    return { ...(value as Record<string, unknown>), [largestKey]: shrink((value as Record<string, unknown>)[largestKey]) };
  }
  return null;
}

/**
 * Enforce an explicit character budget on a context_bootstrap result. Resume-critical fields (resume state,
 * active project, latest semantic checkpoint, working state) are never touched; the largest remaining
 * collection is halved repeatedly, newest-first collections keep their newest half. The result says exactly
 * what was trimmed and how to hydrate it, so a trimmed bootstrap is never mistaken for a complete one.
 */
export function enforceBootstrapBudget(value: any, maxChars: number) {
  if (!value || typeof value !== "object" || Array.isArray(value) || value.available === false) return value;
  const originalChars = JSON.stringify(value).length;
  if (originalChars <= maxChars) return value;
  const out: Record<string, unknown> = { ...value };
  const trimmed: Record<string, { fromChars: number; toChars: number }> = {};
  const sizeOf = (item: unknown) => JSON.stringify(item ?? null).length;
  for (let round = 0; round < 400; round += 1) {
    if (JSON.stringify(out).length + 600 <= maxChars) break;
    let targetKey: string | null = null;
    let targetSize = 80;
    for (const [key, item] of Object.entries(out)) {
      if (BOOTSTRAP_PROTECTED.has(key)) continue;
      const size = sizeOf(item);
      if (size > targetSize) { targetSize = size; targetKey = key; }
    }
    if (!targetKey) break;
    const current = out[targetKey];
    // decisions are stored oldest-first; every other collection is newest-first.
    const next = targetKey === "decisions" && Array.isArray(current) && current.length > 1
      ? current.slice(-Math.ceil(current.length / 2))
      : shrink(current);
    const nextSize = sizeOf(next);
    if (nextSize >= targetSize) { out[targetKey] = Array.isArray(out[targetKey]) ? [] : null; }
    else out[targetKey] = next;
    trimmed[targetKey] = { fromChars: trimmed[targetKey]?.fromChars ?? targetSize, toChars: sizeOf(out[targetKey]) };
  }
  const excess = JSON.stringify(out).length + 600 - maxChars;
  const card = out.handoff as { text?: unknown } | null | undefined;
  if (excess > 0 && card && typeof card === "object" && typeof card.text === "string" && card.text.length > 600) {
    // The handoff card is the last thing to give way, and never below its instruction and project lines.
    const text = card.text.slice(0, Math.max(600, card.text.length - excess)).trimEnd() + "…";
    out.handoff = { ...card, text, chars: text.length, clippedByBudget: true };
  }
  out.budget = {
    enforced: true,
    requestedMaxChars: maxChars,
    originalChars,
    trimmed,
    complete: false,
    hydrateWith: "context_recall for a specific fact, decision or past detail (add root for this project's saved chats); context_bootstrap without max_chars for the full context.",
  };
  out.budget = { ...(out.budget as Record<string, unknown>), returnedChars: JSON.stringify(out).length };
  return out;
}
