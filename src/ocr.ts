import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { freemem, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CHECK_NUMBERS_WARNING, ENGINES_DISAGREE_WARNING, LOST_MARKS_WARNING, reconcileLine, vietnameseMarksLost } from "./ocr-vietnamese.js";
import { PersistentJsonWorker } from "./persistent-json-worker.js";

export type RequestedOcrEngine = "auto" | "vietocr" | "paddleocr" | "tesseract";
export type ConcreteOcrEngine = Exclude<RequestedOcrEngine, "auto">;

export type OcrLine = { text: string; confidence: number | null; box?: unknown; numbersDiffer?: boolean; enginesDisagree?: boolean };

export type OcrPageResult = {
  page: number;
  text: string;
  confidence: number | null;
  engine: ConcreteOcrEngine;
  lines?: OcrLine[];
  ms?: number;
};

/** One page, model loading included, on a machine busy with a film export. */
const PAGE_TIMEOUT_MS = 180_000;

export type OcrResult = Record<string, unknown> & {
  path?: string;
  language: string;
  engine: ConcreteOcrEngine;
  requestedEngine: RequestedOcrEngine;
  fallbackUsed: boolean;
  warnings: string[];
  pages: OcrPageResult[];
};

export type OcrEngineAvailability = { paddleocr: boolean; tesseract: boolean; vietocr?: boolean };
export type RenderedOcrImage = { page: number; mimeType: "image/png"; data: string; width: number; height: number };

type PaddleStatus = Record<string, unknown> & { available?: boolean; paddleocr?: string; paddle?: string; numpy?: string };
type PaddleLine = { text: string; confidence: number | null; box?: unknown; poly?: number[][] };
type PaddleWorkerResult = Record<string, unknown> & { language?: string; pages?: Array<{ page: number; text: string; confidence: number | null; lines?: PaddleLine[] }> };
type VietWorkerResult = Record<string, unknown> & { pages?: Array<{ page: number; lines: Array<{ text: string; confidence: number }> }> };

const LOW_MEMORY_BYTES = 1.5 * 1024 ** 3;

export function normalizePaddleLanguage(language = "vie+eng") {
  const raw = language.trim().toLowerCase();
  const parts = raw.split(/[+,;\s]+/).filter(Boolean);
  if (parts.some((part) => part === "vie" || part === "vi" || part === "vietnamese")) return "vi";
  if (parts.some((part) => part === "eng" || part === "en" || part === "english")) return "en";
  if (parts.length === 1 && /^[a-z]{2,3}$/.test(parts[0])) return parts[0] === "vie" ? "vi" : parts[0] === "eng" ? "en" : parts[0];
  return "vi";
}

export function chooseOcrEngine(requested: RequestedOcrEngine, availability: OcrEngineAvailability, language = "vie+eng"): ConcreteOcrEngine {
  if (requested === "vietocr") {
    if (!availability.vietocr) throw new Error("VietOCR was requested but its runtime or weights are missing.");
    if (!availability.paddleocr) throw new Error("VietOCR needs PaddleOCR to find the text lines, and PaddleOCR is unavailable.");
    return "vietocr";
  }
  if (requested === "paddleocr") {
    if (!availability.paddleocr) throw new Error("PaddleOCR was requested but its runtime is unavailable.");
    return "paddleocr";
  }
  if (requested === "tesseract") {
    if (!availability.tesseract) throw new Error("Tesseract was requested but its executable/runtime is unavailable.");
    return "tesseract";
  }
  if (availability.paddleocr) return availability.vietocr && normalizePaddleLanguage(language) === "vi" ? "vietocr" : "paddleocr";
  if (availability.tesseract) return "tesseract";
  throw new Error("No OCR engine is currently available. PaddleOCR and Tesseract are both unavailable.");
}

function boundedSet<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value as K);
}

function pageQuality(page: { text: string; confidence: number | null }) {
  const text = page.text.trim();
  if (!text) return 0;
  if (page.confidence != null && Number.isFinite(page.confidence)) return Math.max(0, Math.min(100, page.confidence));
  return text.length >= 20 ? 55 : 35;
}

function resultQuality(result: OcrResult) {
  if (!result.pages.length) return 0;
  return result.pages.reduce((sum, page) => sum + pageQuality(page), 0) / result.pages.length;
}

/** A page that looks stripped of Vietnamese letters must not report high confidence. */
export function flagLostMarks(result: OcrResult): OcrResult {
  if (normalizePaddleLanguage(result.language) !== "vi") return result;
  const lost = new Set(result.pages.filter((page) => vietnameseMarksLost(page.text).lost).map((page) => page.page));
  if (!lost.size) return result;
  return {
    ...result,
    warnings: [...result.warnings, `${LOST_MARKS_WARNING}: trang ${[...lost].join(", ")} có vẻ thiếu chữ hoặc dấu tiếng Việt. Xem lại ảnh gốc trước khi dùng.`],
    pages: result.pages.map((page) => lost.has(page.page) ? { ...page, confidence: Math.min(page.confidence ?? 40, 40) } : page),
  };
}

export class OcrDispatcher {
  /** The models hold over 1 GB, so the workers stop after this long without a request. */
  idleMs = 5 * 60_000;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private activeRequests = 0;
  private idleReleases = 0;
  private vietWorker: PersistentJsonWorker | null = null;
  private cachedPaddleStatus: { at: number; value: PaddleStatus } | null = null;
  private paddleWorker: PersistentJsonWorker | null = null;
  private readonly paddlePageCache = new Map<string, OcrPageResult>();
  private cacheHits = 0;
  private cacheMisses = 0;
  private oneShotFallbacks = 0;
  private qualityCrossChecks = 0;

  constructor(readonly baseDir = process.cwd()) {}

  dispose() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.paddleWorker?.stop();
    this.paddleWorker = null;
    this.vietWorker?.stop();
    this.vietWorker = null;
  }

  private async tracked<T>(run: () => Promise<T>): Promise<T> {
    this.activeRequests += 1;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    try { return await run(); }
    finally {
      this.activeRequests -= 1;
      if (this.activeRequests === 0) {
        this.idleTimer = setTimeout(() => {
          if (this.activeRequests) return;
          if (this.paddleWorker || this.vietWorker) this.idleReleases += 1;
          this.dispose();
        }, this.idleMs);
        this.idleTimer.unref();
      }
    }
  }

  private vietFiles() {
    return {
      python: resolve(this.baseDir, "runtime", "vietocr-venv", "Scripts", "python.exe"),
      script: resolve(this.baseDir, "office", "vietocr_worker.py"),
      weights: resolve(this.baseDir, "runtime", "vietocr-models", "vgg_transformer.pth"),
    };
  }

  /** Looks at files only; it never loads the model. */
  vietStatus(): { available: boolean; model: string; signature: string; missing: string[] } {
    const files = this.vietFiles();
    const missing = Object.values(files).filter((file) => !existsSync(file));
    const stat = missing.length ? null : statSync(files.weights);
    return { available: !missing.length, model: "vgg_transformer", signature: stat ? `vgg_transformer:${stat.size}:${Math.trunc(stat.mtimeMs)}` : "none", missing };
  }

  status() {
    return {
      persistentPaddleWorker: this.paddleWorker?.status() ?? { name: "paddleocr", online: false, pid: null, requests: 0, failures: 0, pending: 0, lastRttMs: null, startupMs: null, startedAt: null, stderrTail: "" },
      persistentVietWorker: this.vietWorker?.status() ?? { name: "vietocr", online: false, pid: null },
      idleReleaseMs: this.idleMs,
      idleReleases: this.idleReleases,
      pageCache: { entries: this.paddlePageCache.size, hits: this.cacheHits, misses: this.cacheMisses, maxEntries: 256, key: "rendered-page-sha256 + PaddleOCR/Paddle version + language" },
      oneShotFallbacks: this.oneShotFallbacks,
      qualityCrossChecks: this.qualityCrossChecks,
    };
  }

  async paddleStatus(): Promise<PaddleStatus> {
    const cached = this.cachedPaddleStatus;
    if (cached && Date.now() - cached.at < 60_000) return cached.value;
    const python = resolve(this.baseDir, "runtime", "paddleocr-venv", "Scripts", "python.exe");
    const script = resolve(this.baseDir, "office", "paddle_ocr_worker.py");
    if (!existsSync(python) || !existsSync(script)) {
      const value = { available: false, python: existsSync(python) ? python : null, script: existsSync(script) ? script : null };
      this.cachedPaddleStatus = { at: Date.now(), value };
      return value;
    }
    // Versions do not change while running; asking again would start an idle worker for nothing.
    if (cached?.value.available === true) return cached.value;
    try {
      const value = await this.paddleRequest({ action: "status" }, 30_000) as PaddleStatus;
      this.cachedPaddleStatus = { at: Date.now(), value };
      return value;
    } catch (error) {
      const value = { available: false, error: error instanceof Error ? error.message : String(error) };
      this.cachedPaddleStatus = { at: Date.now(), value };
      return value;
    }
  }

  async runPdf(input: {
    path: string;
    pages: number[];
    language: string;
    requestedEngine?: RequestedOcrEngine;
    tesseractAvailable: boolean;
    render: () => Promise<{ images?: RenderedOcrImage[] }>;
    runTesseract: () => Promise<Record<string, unknown> & { pages?: Array<{ page: number; text: string; confidence: number | null }> }>;
  }): Promise<OcrResult> {
    const requestedEngine = input.requestedEngine ?? "auto";
    const paddle = await this.paddleStatus();
    const availability = { paddleocr: paddle.available === true, tesseract: input.tesseractAvailable, vietocr: this.vietStatus().available };
    const selected = chooseOcrEngine(requestedEngine, availability, input.language);
    if (selected === "tesseract") return flagLostMarks(this.normalizeTesseract(await input.runTesseract(), input.path, input.language, requestedEngine, false, []));

    try {
      const paddleResult = flagLostMarks(await this.runPaddle(input.path, input.language, requestedEngine, await input.render(), paddle, selected === "vietocr"));
      const name = paddleResult.engine === "vietocr" ? "VietOCR" : "PaddleOCR";
      const lowConfidence = paddleResult.pages.some((page) => pageQuality(page) < 55);
      if (requestedEngine === "auto" && availability.tesseract && lowConfidence) {
        this.qualityCrossChecks += 1;
        const tesseract = flagLostMarks(this.normalizeTesseract(await input.runTesseract(), input.path, input.language, requestedEngine, true, [`${name} returned low-confidence or sparse text; Tesseract was run as a quality cross-check.`]));
        if (resultQuality(tesseract) >= resultQuality(paddleResult) + 5) {
          tesseract.warnings.push(`Tesseract scored materially better than ${name} and was selected.`);
          return tesseract;
        }
        paddleResult.warnings.push(`${name} was low-confidence on at least one page; Tesseract was cross-checked but did not score materially better, so the ${name} result was retained.`);
      }
      return paddleResult;
    } catch (error) {
      if (requestedEngine !== "auto" || !availability.tesseract) throw error;
      const message = error instanceof Error ? error.message : String(error);
      return flagLostMarks(this.normalizeTesseract(await input.runTesseract(), input.path, input.language, requestedEngine, true, [`PaddleOCR failed; Tesseract fallback was used: ${message}`]));
    }
  }

  private async runPaddle(path: string, language: string, requestedEngine: RequestedOcrEngine, rendered: { images?: RenderedOcrImage[] }, paddleStatus: PaddleStatus, withViet = false): Promise<OcrResult> {
    const images = rendered.images ?? [];
    if (!images.length) throw new Error("PDF rendering returned no page images for PaddleOCR.");
    const modelLanguage = normalizePaddleLanguage(language);
    const signature = `${String(paddleStatus.paddleocr ?? "unknown")}|${String(paddleStatus.paddle ?? "unknown")}|${modelLanguage}${withViet ? `|${this.vietStatus().signature}` : ""}`;
    let vietError: string | null = null;
    const resolved = new Map<number, OcrPageResult>();
    const misses: Array<{ image: RenderedOcrImage; key: string }> = [];
    for (const image of images) {
      const hash = createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex");
      const key = `${hash}|${signature}`;
      const cached = this.paddlePageCache.get(key);
      if (cached) {
        this.cacheHits += 1;
        this.paddlePageCache.delete(key);
        this.paddlePageCache.set(key, cached);
        resolved.set(image.page, { ...cached, page: image.page });
      } else {
        this.cacheMisses += 1;
        misses.push({ image, key });
      }
    }

    let workerMetadata: Record<string, unknown> = {};
    if (misses.length) {
      const temp = mkdtempSync(join(tmpdir(), "nhd-ocr-"));
      try {
        const items = misses.map(({ image }) => {
          const file = join(temp, `page-${String(image.page).padStart(4, "0")}.png`);
          writeFileSync(file, Buffer.from(image.data, "base64"));
          return { page: image.page, path: file };
        });
        const result = await this.paddleRequest({ action: "ocr", items, language: modelLanguage, ...(withViet ? { polygons: true } : {}) }, PAGE_TIMEOUT_MS * items.length) as PaddleWorkerResult;
        workerMetadata = Object.fromEntries(Object.entries(result).filter(([key]) => key !== "pages"));
        const byPage = new Map((result.pages ?? []).map((page) => [page.page, page]));
        let viet = new Map<number, Array<{ text: string; confidence: number }>>();
        if (withViet) {
          try {
            const started = Date.now();
            const answer = await this.vietRequest({ action: "ocr", items: items.map((item) => ({ ...item, polygons: (byPage.get(item.page)?.lines ?? []).map((line) => line.poly ?? []) })) }, PAGE_TIMEOUT_MS * items.length) as VietWorkerResult;
            viet = new Map((answer.pages ?? []).map((page) => [page.page, page.lines]));
            workerMetadata.vietocr = { model: answer.model, modelLoadMs: answer.modelLoadMs, workerMs: answer.workerMs, rttMs: Date.now() - started };
          } catch (error) {
            vietError = error instanceof Error ? error.message : String(error);
            if (requestedEngine === "vietocr") throw error;
          }
        }
        for (const miss of misses) {
          const raw = byPage.get(miss.image.page);
          if (!raw) throw new Error(`PaddleOCR did not return page ${miss.image.page}.`);
          const normalized = this.mergeViet(raw, viet.get(miss.image.page));
          resolved.set(miss.image.page, normalized);
          if (!vietError) boundedSet(this.paddlePageCache, miss.key, { ...normalized, page: 0 }, 256);
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }

    const pages = images.map((image) => resolved.get(image.page)).filter((page): page is OcrPageResult => Boolean(page));
    const warnings: string[] = [];
    if (vietError) warnings.push(`VietOCR failed, so PaddleOCR text was kept; its model lacks many Vietnamese letters: ${vietError}`);
    const lines = (test: (line: OcrLine) => unknown) => pages.flatMap((page) => (page.lines ?? []).flatMap((line, at) => test(line) ? [`trang ${page.page} dòng ${at + 1}`] : [])).slice(0, 10).join("; ");
    const numbers = lines((line) => line.numbersDiffer), disagree = lines((line) => line.enginesDisagree);
    if (numbers) warnings.push(`${CHECK_NUMBERS_WARNING}: hai bộ đọc ra số khác nhau ở ${numbers}.`);
    if (disagree) warnings.push(`${ENGINES_DISAGREE_WARNING}: ${disagree}.`);
    return {
      path,
      language,
      modelLanguage,
      requestedEngine,
      fallbackUsed: Boolean(vietError),
      warnings,
      cache: { hits: images.length - misses.length, misses: misses.length },
      ...workerMetadata,
      engine: withViet && !vietError ? "vietocr" : "paddleocr",
      pages,
    };
  }

  /** PaddleOCR found the lines; VietOCR's reading of each line is checked against PaddleOCR's. */
  private mergeViet(raw: { page: number; text: string; confidence: number | null; lines?: PaddleLine[] }, viet?: Array<{ text: string; confidence: number }>): OcrPageResult {
    const plain = (raw.lines ?? []).map(({ poly: _poly, ...line }) => line);
    if (!viet) return { ...raw, ...(raw.lines ? { lines: plain } : {}), engine: "paddleocr" };
    const lines: OcrLine[] = plain.map((line, at) => {
      const read = viet[at];
      if (!read) return line;
      const merged = reconcileLine(read.text, line.text, line.confidence);
      const enginesDisagree = merged.agreement < 0.75;
      const cap = merged.numbersDiffer ? 50 : enginesDisagree ? 60 : 100;
      return { ...line, text: merged.text, confidence: Math.min(cap, merged.text === line.text ? Math.max(read.confidence, line.confidence ?? 0) : read.confidence), ...(merged.numbersDiffer ? { numbersDiffer: true } : {}), ...(enginesDisagree ? { enginesDisagree: true } : {}) };
    });
    const scores = lines.map((line) => line.confidence).filter((value): value is number => value != null);
    return {
      ...raw, engine: "vietocr", lines,
      text: lines.map((line) => line.text).filter(Boolean).join("\n"),
      confidence: scores.length ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length * 100) / 100 : raw.confidence,
    };
  }

  private normalizeTesseract(result: Record<string, unknown> & { pages?: Array<{ page: number; text: string; confidence: number | null }> }, path: string, language: string, requestedEngine: RequestedOcrEngine, fallbackUsed: boolean, warnings: string[]): OcrResult {
    return { ...result, path, language, engine: "tesseract", requestedEngine, fallbackUsed, warnings, pages: (result.pages ?? []).map((page) => ({ ...page, engine: "tesseract" as const })) };
  }

  /** No one-shot retry here: when VietOCR fails, the PaddleOCR reading is already at hand. */
  private vietRequest(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    return this.tracked(async () => {
      // Only before VietOCR loads: stopping PaddleOCR for every page would reload it for every page.
      if (!this.vietWorker && freemem() < LOW_MEMORY_BYTES && this.paddleWorker?.status().pending === 0) {
        this.paddleWorker.stop();
        this.paddleWorker = null;
      }
      const { python, script } = this.vietFiles();
      if (!this.vietWorker) this.vietWorker = new PersistentJsonWorker("vietocr", python, [script, "--persistent"], this.baseDir);
      const worker = this.vietWorker;
      try { return await worker.request(payload, timeoutMs); }
      catch (error) {
        worker.stop();
        if (this.vietWorker === worker) this.vietWorker = null;
        throw error;
      }
    });
  }

  private paddleRequest(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    return this.tracked(() => this.paddleRequestInner(payload, timeoutMs));
  }

  private async paddleRequestInner(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    const python = resolve(this.baseDir, "runtime", "paddleocr-venv", "Scripts", "python.exe");
    const script = resolve(this.baseDir, "office", "paddle_ocr_worker.py");
    if (!this.paddleWorker) this.paddleWorker = new PersistentJsonWorker("paddleocr", python, [script, "--persistent"], this.baseDir);
    const worker = this.paddleWorker;
    try {
      return await worker.request(payload, timeoutMs);
    } catch (persistentError) {
      // Another concurrent request may already have retired the shared worker while this request was awaiting.
      // Keep a local reference so cleanup never dereferences a null shared pointer.
      worker.stop();
      if (this.paddleWorker === worker) this.paddleWorker = null;
      // A page that was too slow once is slower still in a fresh process.
      if (persistentError instanceof Error && /request timed out/.test(persistentError.message)) throw new Error(`PaddleOCR quá ${Math.round(timeoutMs / 1000)} giây chưa xong.`);
      this.oneShotFallbacks += 1;
      try { return await this.runProcess(python, [script], payload, timeoutMs); }
      catch (oneShotError) {
        const first = persistentError instanceof Error ? persistentError.message : String(persistentError);
        const second = oneShotError instanceof Error ? oneShotError.message : String(oneShotError);
        throw new Error(`Persistent PaddleOCR failed (${first}); one-shot fallback also failed (${second}).`);
      }
    }
  }

  private runProcess(executable: string, args: string[], payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    return new Promise((resolvePromise, reject) => {
      const child = spawn(executable, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      const timer = setTimeout(() => { child.kill(); reject(new Error("OCR worker timed out.")); }, timeoutMs);
      child.stdout.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
      child.stderr.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
      child.once("error", (error) => { clearTimeout(timer); reject(error); });
      child.once("exit", (code) => {
        clearTimeout(timer);
        const output = Buffer.concat(stdout).toString("utf8").trim();
        const errors = Buffer.concat(stderr).toString("utf8").trim();
        if (code !== 0) return reject(new Error(errors || output || `OCR worker exited with ${code}.`));
        // Paddle's native code prints notes to stdout; the answer is the last line.
        try { resolvePromise(JSON.parse(output.split(/\r?\n/).at(-1) ?? "") as Record<string, unknown>); }
        catch { reject(new Error(`OCR worker returned invalid JSON${errors ? `: ${errors.slice(-1000)}` : "."}`)); }
      });
      child.stdin.end(JSON.stringify(payload));
    });
  }
}
