import type { OcrResult } from "./ocr.js";

/** Long enough for a warm page, short enough to answer before a 60 s client gives up. */
export const OCR_DEFAULT_SECONDS = 45;
export const OCR_MAX_PAGES_PER_CALL = 50;
const KEEP_MS = 5 * 60_000;

type Kept = { at: number; result?: OcrResult; error?: Error };
export type OcrPagesOutcome = { results: OcrResult[]; failed: Array<{ page: number; error: string }>; unfinished: number[]; hits: number };

/**
 * Reads pages one at a time until a deadline. The page being read at the deadline keeps going, and the next
 * call for it picks up the answer, so calling again always makes progress even when one page outlasts a call.
 */
export class OcrPageReader {
  private readonly running = new Map<string, Promise<OcrResult>>();
  private readonly done = new Map<string, OcrResult>();
  /** Errors and fallback readings: handed to a later call once or for a short while, never kept as the final answer. */
  private readonly kept = new Map<string, Kept>();

  constructor(private readonly maxEntries = 256) {}

  get size() { return this.done.size; }

  clear() { this.done.clear(); this.kept.clear(); }

  async read(pages: number[], seconds: number, keyOf: (page: number) => string, readPage: (page: number) => Promise<OcrResult>, stopped: () => boolean = () => false): Promise<OcrPagesOutcome> {
    const deadline = Date.now() + seconds * 1000;
    const outcome: OcrPagesOutcome = { results: [], failed: [], unfinished: [], hits: 0 };
    let late = false;
    for (const page of pages) {
      const key = keyOf(page);
      const ready = this.take(key);
      if (ready?.result) { outcome.hits += 1; outcome.results.push(ready.result); continue; }
      if (ready?.error) { outcome.failed.push({ page, error: ready.error.message }); continue; }
      // Later pages may already be in the cache, so the loop goes on without starting new work.
      if (late || stopped() || Date.now() >= deadline) { outcome.unfinished.push(page); continue; }
      const work = this.running.get(key) ?? this.start(key, () => readPage(page));
      let timer: NodeJS.Timeout | undefined;
      try {
        const result = await Promise.race([work, new Promise<null>((done) => { timer = setTimeout(() => done(null), Math.max(0, deadline - Date.now())); })]);
        if (result) outcome.results.push(result);
        else { late = true; outcome.unfinished.push(page); }
      } catch (error) {
        this.kept.delete(key);
        outcome.failed.push({ page, error: error instanceof Error ? error.message : String(error) });
      } finally { clearTimeout(timer); }
    }
    return outcome;
  }

  private start(key: string, run: () => Promise<OcrResult>) {
    const work = run().then((result) => {
      // PaddleOCR text kept because VietOCR failed is not the final answer; a later call tries again.
      if (result.engine === "paddleocr" && result.fallbackUsed) this.kept.set(key, { at: Date.now(), result });
      else {
        this.done.delete(key);
        this.done.set(key, result);
        while (this.done.size > this.maxEntries) this.done.delete(this.done.keys().next().value as string);
      }
      return result;
    }, (error) => {
      const failure = error instanceof Error ? error : new Error(String(error));
      this.kept.set(key, { at: Date.now(), error: failure });
      throw failure;
    }).finally(() => { this.running.delete(key); });
    this.running.set(key, work);
    // Nobody may be waiting when a page fails after the deadline.
    work.catch(() => {});
    return work;
  }

  private take(key: string): Kept | null {
    const result = this.done.get(key);
    if (result) return { at: 0, result };
    for (const [other, entry] of this.kept) if (Date.now() - entry.at > KEEP_MS) this.kept.delete(other);
    const kept = this.kept.get(key) ?? null;
    // An error is reported once; asking again retries the page.
    if (kept?.error) this.kept.delete(key);
    return kept;
  }
}

const list = (pages: number[]) => pages.length > 12 ? `${pages.slice(0, 12).join(", ")}… (${pages.length} trang)` : pages.join(", ");

/** One answer from the per-page readings, with unread pages named first. */
export function joinOcrPages(outcome: OcrPagesOutcome, about: { path: string; language: string; requestedEngine: string; requested: number; seconds: number }) {
  const { results, failed, unfinished } = outcome;
  const pages = results.flatMap((result) => result.pages);
  const engines = [...new Set(pages.map((page) => page.engine))];
  // The weakest engine names the whole answer; each page still has its own.
  const engine = (["tesseract", "paddleocr", "vietocr"] as const).find((name) => engines.includes(name)) ?? null;
  const message = unfinished.length
    ? `Chưa đọc xong: có ${pages.length}/${about.requested} trang sau ${Math.round(about.seconds)} giây, còn trang ${list(unfinished)}. Trang đang đọc dở vẫn chạy nền. Gọi lại cùng lệnh với pages = unfinishedPages để đọc tiếp; nhiều trang thì dùng job() trong code_run.`
    : null;
  const warnings = [
    ...(message ? [message] : []),
    ...(failed.length ? [`Không đọc được trang ${list(failed.map((item) => item.page))}; xem failedPages.`] : []),
    ...new Set(results.flatMap((result) => result.warnings)),
  ];
  const { pages: _pages, warnings: _warnings, cache: _cache, ...first } = results[0] ?? {} as OcrResult;
  return {
    ...first,
    path: about.path, language: about.language, requestedEngine: about.requestedEngine, engine,
    fallbackUsed: results.some((result) => result.fallbackUsed),
    complete: !unfinished.length && !failed.length,
    ...(unfinished.length ? { unfinishedPages: unfinished } : {}),
    ...(failed.length ? { failedPages: failed } : {}),
    warnings, pages,
    cache: { resultHit: results.length > 0 && outcome.hits === results.length, pageHits: outcome.hits },
  };
}
