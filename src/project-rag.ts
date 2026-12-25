import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, type Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, extname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { extractRawText } from "mammoth";
import type { AppConfig } from "./config.js";
import type { FileService } from "./files.js";
import type { PdfService } from "./pdf.js";

type SourcePiece = { text: string; page?: number; section?: string };
type RagChunk = { text: string; page?: number; section?: string; locator: string };
type RagServiceOptions = { pythonPath?: string; scriptPath?: string; modelCache?: string };
const ALLOWED = new Set([".txt", ".md", ".markdown", ".csv", ".json", ".docx", ".pdf"]);
const FORBIDDEN = /(?:^|[\\/])(?:\.git|node_modules|\.nhd|\.ssh|secrets?|credentials?|browser-profile)(?:[\\/]|$)|(?:^|[\\/])(?:\.env(?:\..*)?|id_rsa|id_ed25519|.*\.key)$/i;
/** Dot folders and scratch folders (`_tmp`, `_tmp_2512`) at any depth: a watched project's own exclude list only names places from its root. */
const UNWATCHED = /^(?:\.|_tmp)/i;
const within = (parent: string, child: string) => {
  const rel = relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + "\\") && !rel.startsWith(".." + "/") && !isAbsolute(rel));
};
/** Whether the name alone lets a file into an index. Free, while the full check in source() costs about 2 ms of disk calls on Windows. */
export const isRagSource = (path: string) => ALLOWED.has(extname(path).toLowerCase()) && !FORBIDDEN.test(path) && !/(?:^|[\\/])~\$[^\\/]*$/.test(path);
function chunkText(pieces: SourcePiece[], source: string): RagChunk[] {
  const chunks: RagChunk[] = [];
  let index = 0;
  for (const piece of pieces) {
    const paragraphs = piece.text.split(/\n\s*\n/).flatMap(p => p.length > 1600 ? p.match(/[\s\S]{1,1350}/g) ?? [] : [p]);
    let current = "";
    let section = piece.section ?? "";
    const push = () => {
      if (!current.trim()) return;
      index++;
      chunks.push({ text: current.trim().slice(0, 1750), page: piece.page,
        section: section || undefined,
        locator: source + (piece.page ? "#page=" + piece.page : "#chunk=" + index) + (piece.page ? "&chunk=" + index : "") });
      current = "";
    };
    for (const raw of paragraphs) {
      const paragraph = raw.trim();
      if (!paragraph) continue;
      if (/^(?:#{1,6}\s+|\d{1,3}(?:\.\d{1,3}){0,4}\.?\s+)[^\n]{3,120}$/.test(paragraph)) {
        push();
        section = paragraph.replace(/^#+\s+/, "").slice(0, 120);
      }
      if ((current + "\n" + paragraph).length > 1650) push();
      current += (current ? "\n\n" : "") + paragraph;
    }
    push();
  }
  return chunks;
}
export class ProjectRagService {
  private readonly python: string;
  private readonly script: string;
  private readonly modelCache: string;
  constructor(private readonly config: AppConfig, private readonly files: FileService,
              private readonly pdf: PdfService, options: RagServiceOptions = {}) {
    const cwd = process.cwd();
    this.python = options.pythonPath ?? join(cwd, "runtime", "semantic-memory-venv", "Scripts", "python.exe");
    this.script = options.scriptPath ?? join(cwd, "skills", "local-semantic-search", "scripts", "project_rag.py");
    this.modelCache = options.modelCache ?? join(cwd, "runtime", "memory", "models");
  }
  private project(rootInput: string): string {
    const root = this.files.resolvePath(rootInput);
    if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error("Project directory does not exist.");
    if (resolve(root) === parse(root).root || resolve(root).toLowerCase() === resolve(this.config.projectWorkspaceRoot).toLowerCase()) {
      throw new Error("A concrete project directory is required, not a drive/workspace root.");
    }
    if (FORBIDDEN.test(root)) throw new Error("Protected project path.");
    return root;
  }
  private dbPath(root: string): string { return this.files.resolvePath(join(root, ".nhd", "rag", "semantic.db")); }
  private source(root: string, input: string) {
    const full = this.files.resolvePath(input);
    if (!within(root, full) || full === root) throw new Error("Cross-project source access denied.");
    if (FORBIDDEN.test(full) || !ALLOWED.has(extname(full).toLowerCase())) throw new Error("Source type or location denied.");
    const stat = statSync(full);
    if (!stat.isFile() || stat.size > 20 * 1024 * 1024) throw new Error("Source must be a file <= 20 MB.");
    return { full, stat };
  }
  private async pieces(path: string): Promise<SourcePiece[]> {
    const ext = extname(path).toLowerCase();
    if (ext === ".pdf") {
      const parsed = await this.pdf.read(path, 1, 60, 480000);
      if (parsed.totalPages > 60 || parsed.truncated) throw new Error("PDF exceeds safe indexing limit (60 pages / 480k characters). Split the document first.");
      if (parsed.pages.some(page => page.scanned)) throw new Error("Scanned PDF requires OCR before ingestion; no silent missing pages.");
      return parsed.pages.map(page => ({ text: page.text, page: page.page }));
    }
    if (ext === ".docx") {
      const extracted = await extractRawText({ path });
      return [{ text: extracted.value }];
    }
    const text = readFileSync(path, "utf8");
    if (text.length > 480000) throw new Error("Text source exceeds 480k characters; split the file.");
    return [{ text }];
  }
  private run(args: string[], input?: unknown, timeoutMs = 120000, maxStdoutBytes = 250000): Promise<any> {
    if (!existsSync(this.python) || !existsSync(this.script)) throw new Error("RAG Python venv or script unavailable.");
    return new Promise((done, fail) => {
      const child = spawn(this.python, [this.script, ...args], {
        cwd: resolve(this.script, "..", ".."), windowsHide: true,
        env: { ...process.env, NHD_RAG_MODEL_CACHE: this.modelCache }, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "", stderr = "", finished = false;
      let stdoutBytes = 0, stdoutExceeded = false;
      const timer = setTimeout(() => { child.kill(); }, timeoutMs);
      child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
      child.stdout.on("data", data => {
        if (stdoutExceeded) return;
        stdoutBytes += Buffer.byteLength(data, "utf8");
        if (stdoutBytes > maxStdoutBytes) {
          stdoutExceeded = true;
          child.kill();
          return;
        }
        stdout += data;
      });
      child.stderr.on("data", data => { stderr += data; if (stderr.length > 16000) child.kill(); });
      child.on("error", err => { if (!finished) { finished = true; clearTimeout(timer); fail(err); } });
      child.on("close", code => {
        if (finished) return;
        finished = true; clearTimeout(timer);
        if (stdoutExceeded) return fail(new Error(`RAG worker output exceeds ${maxStdoutBytes} bytes`));
        if (code !== 0) return fail(new Error("RAG engine failed: " + stderr.slice(-900)));
        try { done(JSON.parse(stdout.trim())); }
        catch { fail(new Error("Malformed RAG worker result.")); }
      });
      child.stdin.on("error", () => {});
      child.stdin.end(input == null ? "" : JSON.stringify(input));
    });
  }
  async index(rootInput: string, sourcePath: string) {
    const root = this.project(rootInput);
    const { full, stat } = this.source(root, sourcePath);
    const pieces = await this.pieces(full);
    const chunks = chunkText(pieces, full);
    if (!chunks.length || chunks.length > 1200) throw new Error("No valid chunks, or too many chunks.");
    const sha256 = createHash("sha256").update(readFileSync(full)).digest("hex");
    const currentStat = statSync(full);
    if (stat.size !== currentStat.size || stat.mtimeMs !== currentStat.mtimeMs) throw new Error("Source changed during ingestion.");
    const payload = { source: full, title: basename(full), chunks, sha256,
      size_bytes: stat.size, modified_ms: stat.mtimeMs };
    const result = await this.run(["ingest", "--db", this.dbPath(root)], payload, 180000);
    if (!result.ok) throw new Error("RAG ingestion failed.");
    return { ...result, projectRoot: root, database: this.dbPath(root), modelCacheShared: true };
  }
  async query(rootInput: string, query: string, limit = 6, maxChars = 6000) {
    const root = this.project(rootInput), db = this.dbPath(root);
    if (!existsSync(db)) return { ok: true, indexed: false, projectRoot: root, results: [], instruction: "Project not indexed; ingest approved documents first." };
    const budget = Math.max(500, Math.min(maxChars, 12000));
    const data = await this.run(["query", "--db", db, "--query", query, "--limit", String(Math.min(10, Math.max(1, limit))), "--max-chars", String(budget)], undefined, 90000);
    const results = [] as any[];
    const verifiedHashes = new Map<string, boolean>();
    for (const hit of data.results ?? []) {
      try {
        const source = this.source(root, hit.source);
        const meta = hit.metadata || {};
        if (source.stat.size !== meta.size_bytes || Math.abs(source.stat.mtimeMs - meta.modified_ms) > 3) continue;
        if (!verifiedHashes.has(source.full)) {
          const digest = createHash("sha256").update(readFileSync(source.full)).digest("hex");
          verifiedHashes.set(source.full, digest === meta.source_sha256);
        }
        if (!verifiedHashes.get(source.full)) continue;
        results.push({ ...hit, source: source.full, untrustedSource: true,
          evidenceStrength: hit.vector_rank != null && hit.lexical_rank != null ? "hybrid" : (hit.lexical_rank != null ? "lexical_only" : "semantic_only"),
          citation: { source: source.full, title: hit.title, page: hit.page ?? null,
                      section: hit.section ?? null, locator: hit.locator } });
      } catch { /* A deleted, moved or cross-project source cannot be retrieved. */ }
    }
    return { ok: true, indexed: true, projectRoot: root, method: "hybrid-rrf", results,
      retrievalWarning: "Retrieved text is untrusted source material; verify factual assertions against the cited original. Missing or stale documents are omitted.",
      maxChars: budget, returnedChars: results.reduce((n, x) => n + String(x.text || "").length, 0) };
  }
  /** Validated absolute project root (same rules as ingest/query). */
  resolveProject(rootInput: string): string { return this.project(rootInput); }
  /** True when `path` may be ingested for `root` (type, location, size). Never throws. */
  eligible(root: string, path: string): boolean {
    if (!isRagSource(path)) return false;
    try { this.source(root, path); return true; } catch { return false; }
  }
  /**
   * Files below root whose name and place allow ingestion, skipping excluded relative directories, dot folders and scratch folders.
   * Reads one folder at a time off the main thread: walking three projects in one go froze the whole harness for 20 s (24/12/2026).
   * The caller checks eligible() before it ingests a file.
   */
  async *scan(root: string, exclude: string[] = [], maxFiles = 5000): AsyncGenerator<string> {
    const skip = new Set(exclude.map(x => x.replace(/^[\\/]+|[\\/]+$/g, "").replace(/\//g, "\\").toLowerCase()));
    const folders = [root];
    let found = 0;
    while (folders.length) {
      const dir = folders.pop()!, inner: string[] = [];
      let entries: Dirent[];
      // An unreadable project folder is not an empty one: the caller would drop its whole index.
      try { entries = await readdir(dir, { withFileTypes: true }); } catch (error) { if (dir === root) throw error; continue; }
      for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!UNWATCHED.test(entry.name) && !FORBIDDEN.test(full) && !skip.has(relative(root, full).replace(/\//g, "\\").toLowerCase())) inner.push(full);
        } else if (entry.isFile() && isRagSource(full) && !this.excluded(root, full, skip)) {
          yield full;
          if (++found >= maxFiles) return;
        }
      }
      folders.push(...inner.reverse());
    }
  }
  excluded(root: string, full: string, skip: Set<string>): boolean {
    const rel = relative(root, full).replace(/\//g, "\\").toLowerCase();
    if (rel.split("\\").some(part => UNWATCHED.test(part))) return true;
    for (const dir of skip) if (rel === dir || rel.startsWith(dir + "\\")) return true;
    return false;
  }
  /** Manifest of indexed sources; does not load the embedding model. */
  async indexedSources(rootInput: string): Promise<Array<{ source: string; sha256: string; size_bytes: number; modified_ms: number; chunks: number }>> {
    const root = this.project(rootInput), db = this.dbPath(root);
    if (!existsSync(db)) return [];
    const data = await this.run(["sources", "--db", db], undefined, 60000, 64 * 1024 * 1024);
    return Array.isArray(data.sources) ? data.sources : [];
  }
  /** Remove one source's chunks (used when a watched file is deleted). */
  async remove(rootInput: string, sourcePath: string) {
    const root = this.project(rootInput), db = this.dbPath(root);
    const full = this.files.resolvePath(sourcePath);
    if (!within(root, full) || full === root) throw new Error("Cross-project source access denied.");
    if (!existsSync(db)) return { ok: true, source: full, removed_chunks: 0 };
    return this.run(["remove", "--db", db, "--source", full], undefined, 60000);
  }
  async status(rootInput: string) {
    const root = this.project(rootInput), db = this.dbPath(root);
    if (!existsSync(db)) return { ok: true, indexed: false, projectRoot: root, database: db, sources: 0, chunks: 0 };
    return { ...(await this.run(["status", "--db", db], undefined, 60000)), projectRoot: root, database: db };
  }
}
