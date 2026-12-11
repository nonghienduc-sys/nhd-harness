/**
 * v0.24.82 composer draft guard.
 *
 * Incident 2026-12-11: an AI client filled the ChatGPT chat box while the user's own unsent draft
 * was in it, then clicked Send. Nothing in the fill/click path looked at what the box already held:
 * paste clears it silently, append keeps it, and Send submits whatever is there at click time.
 *
 * On guarded chat hosts the bridge now (1) refuses to fill a chat box that holds text the harness
 * did not put there and (2) refuses a Send click / Enter when the chat box no longer holds exactly
 * what the harness last filled. The user's draft is never touched. Pure functions only; the guard
 * is opt-in through config.composerDraftGuard so the legacy behaviour stays the default.
 */
export type ComposerDraftGuardSettings = {
  /** "off" keeps the legacy behaviour; "block" stops fill/send when a foreign draft is present. */
  mode?: "off" | "block";
  /** Host names (sub-domains included) whose chat boxes are guarded. */
  hosts?: string[];
  /** When true, Send clicks and Enter are also checked against the last harness fill. */
  sendCheck?: boolean;
};

export const DEFAULT_COMPOSER_DRAFT_GUARD_HOSTS: readonly string[] = Object.freeze([
  "chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com", "copilot.microsoft.com", "chat.deepseek.com", "grok.com",
]);

export const DEFAULT_COMPOSER_DRAFT_GUARD: Required<ComposerDraftGuardSettings> = Object.freeze({
  mode: "off",
  hosts: [...DEFAULT_COMPOSER_DRAFT_GUARD_HOSTS],
  sendCheck: true,
});

/** The DOM bridge reports control text collapsed and cut at this many characters. */
export const COMPOSER_PREVIEW_LIMIT = 500;

export function resolveComposerDraftGuard(settings?: ComposerDraftGuardSettings | null): Required<ComposerDraftGuardSettings> {
  const s = settings && typeof settings === "object" ? settings : {};
  const hosts = Array.isArray(s.hosts)
    ? [...new Set(s.hosts.map((host) => String(host ?? "").trim().toLowerCase().replace(/^\*?\./, "")).filter((host) => /^[a-z0-9.-]{3,200}$/.test(host)))].slice(0, 50)
    : [...DEFAULT_COMPOSER_DRAFT_GUARD_HOSTS];
  return { mode: s.mode === "block" ? "block" : "off", hosts, sendCheck: s.sendCheck !== false };
}

export function isGuardedComposerUrl(url: string, settings: Required<ComposerDraftGuardSettings>): boolean {
  if (settings.mode !== "block") return false;
  let host = "";
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return settings.hosts.some((item) => host === item || host.endsWith("." + item));
}

/** Same collapse the DOM bridge applies, plus zero-width characters editors leave in empty paragraphs. */
export function squashComposerText(value: unknown): string {
  return String(value ?? "").replace(/[​-‍⁠﻿]/g, "").replace(/\s+/g, " ").trim();
}

/** A chat box is one free-text entry control; single-line inputs (search, rename) are not. */
export function isComposerLikeControl(meta: { tag?: string; role?: string; type?: string; contentEditable?: boolean } | null | undefined): boolean {
  if (!meta) return false;
  const tag = String(meta.tag ?? "").toLowerCase();
  if (tag === "input" || tag === "select") return false;
  return meta.contentEditable === true || tag === "textarea" || String(meta.role ?? "").toLowerCase() === "textbox";
}

export type OwnComposerFill = { text: string; preview: string };

/**
 * True when the text now in the chat box is what the harness itself put there. `live` is a bridge
 * preview (collapsed, at most 500 characters), so a long own text is matched by prefix.
 */
export function isOwnComposerText(live: unknown, own: OwnComposerFill | null | undefined): boolean {
  const current = squashComposerText(live);
  if (!current) return true;
  if (!own) return false;
  if (own.preview && current === own.preview) return true;
  const expected = squashComposerText(own.text);
  if (!expected) return false;
  if (current === expected) return true;
  return current.length >= COMPOSER_PREVIEW_LIMIT - 20 && expected.startsWith(current);
}

export function classifyComposerText(live: unknown, own: OwnComposerFill | null | undefined): "empty" | "own" | "foreign" {
  if (!squashComposerText(live)) return "empty";
  return isOwnComposerText(live, own) ? "own" : "foreign";
}

function quotePreview(live: unknown): string {
  const text = squashComposerText(live);
  return JSON.stringify(text.length > 300 ? text.slice(0, 299) + "…" : text);
}

export function composerHasDraftMessage(live: unknown): string {
  return "composer_has_draft: the chat box already holds text the harness did not put there, most likely the user's unsent draft: " + quotePreview(live)
    + ". Nothing was typed, cleared or sent. STOP and tell the user; they can send or clear that draft themselves, then inspect and fill again. Do not clear it for them.";
}

export function composerChangedMessage(live: unknown, hadOwnFill: boolean): string {
  return "composer_changed_before_send: the chat box holds text that is not exactly what the harness last filled"
    + (hadOwnFill ? " (the user may have typed into it, or an unsent draft was merged)" : " (the harness has not filled this chat box; this is the user's own draft)")
    + ": " + quotePreview(live) + ". Nothing was sent. STOP and tell the user; do not send or clear it for them.";
}
