import { isOpenAccess } from "./access-mode.js";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { isAbsolute as isAbsolutePath, resolve as resolvePath } from "node:path";
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { AppConfig } from "./config.js";
import { Store } from "./db.js";
import { FileService } from "./files.js";
import { nowIso, redact, sha256 } from "./security.js";
import { assessTerminalRisk, RiskAssessment } from "./risk-policy.js";
import { TaskAuthorizationService } from "./task-authorization.js";
import { BackgroundTurboService, isTurboSafePowerShell } from "./background-turbo.js";
import { cleanWordProcesses, createWordProcessProvider, nativeWordProcessProvider, wordCleanupEnabled, type WordProcessProvider, type WordProcessInfo } from "./word-cleanup.js";
import { fitsWarmShell, resolveWarmShell, WarmPowerShellPool } from "./warm-powershell.js";
import { receiptStaleWarnings } from "./receipt-write.js";
import { assertPaymentAction } from "./payment-policy.js";
import { scratchRootFor, terminalFileRuleViolation } from "./housekeeping.js";

export type Risk = "normal" | "elevated" | "critical";

export type TerminalServiceOptions = {
  maxConcurrentRuns?: number;
  /** How long a command waits for a free slot before it fails. With three running, one ended within 9 s in 90% of cases. */
  queueWaitMs?: number;
  drainGraceMs?: number;
  spawnProcess?: typeof spawn;
  isProcessAlive?: (pid: number) => boolean;
  wordProcessProvider?: WordProcessProvider;
};

// v0.24.47: lệnh chỉ đọc/đếm tệp → gợi ý code_run (không cần preview/token, 1 lượt).
/** Without it Windows PowerShell 5.1 answers in the OEM code page and Vietnamese file names arrive broken, even when the command itself is ASCII. */
const UTF8_PREAMBLE = "$utf8 = New-Object System.Text.UTF8Encoding($false); [Console]::InputEncoding = $utf8; [Console]::OutputEncoding = $utf8; $OutputEncoding = $utf8; ";
/**
 * v0.28.2: terminal_execute already runs PowerShell. In powershell -Command "..." the outer
 * PowerShell expands $_ and every $name inside the double quotes before the inner one runs, so
 * the inner command gets ".FullName" instead of "$_.FullName". Run the inner command directly.
 */
export function unwrapNestedPowerShell(command: string): string | null {
  const m = /^\s*(?:&\s*)?(?:powershell|pwsh)(?:\.exe)?((?:\s+-(?:NoProfile|NoLogo|NonInteractive|Sta|Mta|ExecutionPolicy\s+\w+|WindowStyle\s+\w+|InputFormat\s+\w+|OutputFormat\s+\w+))*)\s+-(?:Command|c)\s+"([\s\S]*)"\s*$/i.exec(command);
  if (!m || !m[2].includes("$")) return null;
  const inner = m[2];
  // A bare quote left inside means the outer string closed early: keep such a command as written.
  if (inner.replace(/\x60[\s\S]|""/g, "").includes('"')) return null;
  return inner.replace(/""|\x60(["$\x60])/g, (_all: string, ch?: string) => ch ?? '"');
}
/** How long a process started ahead of time may take to begin the command before a new one takes over. */
const WARM_BEGIN_MS = 15_000;
const CODE_RUN_ADVICE = "Read-only file inspection: prefer one code_run (tools.fs_list/fs_read/fs_search), no preview/token needed.";
const READ_ONLY_CMDLETS = new Set(["get-childitem","gci","ls","dir","get-content","gc","cat","type","select-string","sls","measure-object","measure","sort-object","sort","select-object","select","where-object","where","?","foreach-object","foreach","%","format-table","ft","format-list","fl","group-object","group","test-path","get-item","gi","resolve-path","split-path","join-path","out-string","get-filehash","convertto-json","write-output","echo"]);
export function isReadOnlyFileInspection(command: string): boolean {
  let text = command;
  for (let i = 0; i < 4; i += 1) text = text.replace(/\{[^{}]*\}/g, (m) => m.replace(/[{}|;\r\n]/g, " "));
  if (/[{}]|(^|[^-])>|(^|\s)[&.]\s|\b(set|add|new|remove|move|copy|rename|clear|out)-(?!string\b)[a-z]+|\binvoke-|\bstart-|\b(rm|del|mv|cp|ni|iex)\b|\[(io\.)?file\]::(write|append|delete|move|copy)/i.test(text)) return false;
  const segments = text.split(/[|;\r\n]+/).map((x) => x.trim()).filter(Boolean);
  if (!segments.length) return false;
  let sawRead = false;
  for (const segment of segments) {
    const head = segment.replace(/^\$[\w:]+\s*=\s*/, "").replace(/^[(@]+/, "").split(/\s+/)[0]?.toLowerCase() ?? "";
    if (/^\$[\w:]+$/.test(head)) continue;
    if (!READ_ONLY_CMDLETS.has(head)) return false;
    if (/^(get-childitem|gci|ls|dir|get-content|gc|cat|type|select-string|sls)$/.test(head)) sawRead = true;
  }
  return sawRead;
}

/**
 * v0.24.57: PowerShell -NonInteractive bọc stderr dạng CLIXML ("#< CLIXML <Objs ...>"), rất khó đọc và tốn token.
 * Giải mã thành văn bản lỗi thuần; bỏ các bản ghi progress. Văn bản không phải CLIXML được giữ nguyên.
 */
export function cleanPowerShellStderr(raw: string): string {
  if (!raw || !raw.includes("#< CLIXML")) return raw;
  // Giải mã thực thể XML trước, sau đó mới giải mã escape _xHHHH_ của CLIXML (kể cả _x005F_ = "_").
  const decode = (value: string) => value
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Math.min(parseInt(dec, 10), 0x10ffff)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/_x([0-9a-f]{4})_/gi, (_m, hex: string) => (hex.toLowerCase() === "000d" ? "" : String.fromCharCode(parseInt(hex, 16))));
  const parts: string[] = [];
  let rest = raw;
  while (rest.length) {
    const at = rest.indexOf("#< CLIXML");
    if (at === -1) { parts.push(rest); break; }
    if (at > 0) parts.push(rest.slice(0, at));
    let after = rest.slice(at + "#< CLIXML".length);
    // Chữ ghi thẳng ra stderr (chương trình .exe, [Console]::Error) nằm giữa dòng đầu và khối XML.
    const open = after.indexOf("<Objs");
    if (open > 0 && after.slice(0, open).trim()) parts.push(after.slice(0, open).trim());
    if (open > 0) after = after.slice(open);
    const close = after.indexOf("</Objs>");
    const block = close === -1 ? after : after.slice(0, close + "</Objs>".length);
    rest = close === -1 ? "" : after.slice(close + "</Objs>".length);
    const texts = [...block.matchAll(/<S\s+S=["'](?:Error|Warning)["'][^>]*>([\s\S]*?)<\/S>/gi)].map((m) => decode(m[1]));
    if (texts.length) parts.push(texts.join(""));
    else if (close === -1 || !/<Obj S="progress"|<Objs /.test(block)) parts.push(decode(block.replace(/<[^>]+>/g, "")).trim()); // XML cắt dở: giữ nội dung thay vì làm mất lỗi
  }
  return parts.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export class TerminalService {
  private readonly running = new Map<string, { pid: number; startedAt: string }>();
  /** Actions started by runScript. Their command ends in `exit`, which would stop the shared turbo worker. */
  private readonly scriptRuns = new Map<string, { log?: string; started?: (run: { run_id: string; pid: number }) => void }>();
  private readonly maxConcurrentRuns: number;
  private readonly queueWaitMs: number;
  /** Commands waiting for a slot, oldest first. */
  private readonly slotQueue: object[] = [];
  /** Slots taken by commands whose process has not started yet. */
  private startingRuns = 0;
  private readonly drainGraceMs: number;
  private readonly spawnProcess: typeof spawn;
  private readonly processAliveProbe: (pid: number) => boolean;
  private wordProcessProvider: WordProcessProvider;
  private readonly wordMonitoringEnabled: boolean;
  private readonly taskAuthorizations?: TaskAuthorizationService;
  private backgroundTurbo?: BackgroundTurboService;
  private warmShells?: WarmPowerShellPool;
  private readonly cancelledRuns = new Set<string>();

  constructor(readonly config: AppConfig, readonly store: Store, readonly files: FileService, options: TerminalServiceOptions = {}, taskAuthorizations?: TaskAuthorizationService) {
    this.maxConcurrentRuns = Math.min(Math.max(Math.trunc(options.maxConcurrentRuns ?? 3), 1), 16);
    this.queueWaitMs = Math.min(Math.max(Math.trunc(options.queueWaitMs ?? 30_000), 0), 600_000);
    this.drainGraceMs = Math.min(Math.max(Math.trunc(options.drainGraceMs ?? 100), 0), 5000);
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.processAliveProbe = options.isProcessAlive ?? ((pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } });
    this.taskAuthorizations = taskAuthorizations;
    this.wordProcessProvider = options.wordProcessProvider ?? nativeWordProcessProvider;
    // Simulated launchers have no genuine Windows command process to monitor.
    this.wordMonitoringEnabled = !options.spawnProcess || Boolean(options.wordProcessProvider);
  }

  attachBackgroundTurbo(service: BackgroundTurboService) {
    this.backgroundTurbo = service;
    if (this.wordProcessProvider === nativeWordProcessProvider) this.wordProcessProvider = createWordProcessProvider(() => service.wordPids());
  }

  /** v0.47.0: keep a PowerShell process ready. Only the server calls this; tests and tools that build a TerminalService do not. */
  startWarmShells(root?: string) {
    if (process.platform !== "win32" || this.warmShells) return;
    this.warmShells = new WarmPowerShellPool({ settings: () => resolveWarmShell(this.config.terminalEnabled && !this.config.emergencyStop ? this.config.warmShell : { spare: 0 }), env: () => this.safeEnvironment(), cwd: this.config.dataDir, root });
    this.refreshWarmShells();
  }
  refreshWarmShells() { try { this.warmShells?.fill(); } catch (error) { console.error("Warm PowerShell failed to start:", error); } }
  stopWarmShells() { this.warmShells?.stop(); }
  warmShellStatus() { return this.warmShells?.status() ?? null; }

  /**
   * v0.41.0: a command over the limit waits its turn instead of failing at once. Promise.all over
   * four commands always lost the fourth one, because code_run allows four parallel calls and the
   * limit here is three. The returned function gives the slot back; calling it twice is safe.
   */
  private async takeSlot(): Promise<() => void> {
    const ticket = {};
    this.slotQueue.push(ticket);
    const until = Date.now() + this.queueWaitMs;
    try {
      for (;;) {
        this.pruneDeadRuns();
        if (this.slotQueue[0] === ticket && this.running.size + this.startingRuns < this.maxConcurrentRuns) break;
        if (Date.now() >= until) throw new Error(`At most ${this.maxConcurrentRuns} terminal processes may run concurrently. Đã chờ ${Math.round(this.queueWaitMs / 1000)} giây mà chưa có chỗ, lệnh này chưa chạy. Đang chạy: ${[...this.running.keys()].join(", ") || "lệnh khác đang mở"}.`);
        await new Promise(done => setTimeout(done, 50));
      }
    } finally { this.slotQueue.splice(this.slotQueue.indexOf(ticket), 1); }
    this.startingRuns += 1;
    let held = true;
    return () => { if (held) { held = false; this.startingRuns -= 1; } };
  }

  assess(command: string): RiskAssessment {
    return assessTerminalRisk(command);
  }

  classify(command: string): Risk {
    return this.assess(command).legacyRisk;
  }

  preview(command: string, cwd = "D:\\", timeoutSeconds = 120, environment: Record<string, string> = {}, taskRunId?: string, wordCleanup = true) {
    command = unwrapNestedPowerShell(command) ?? command;
    if (this.config.emergencyStop || !this.config.terminalEnabled) throw new Error("Terminal is disabled.");
    if (!command.trim() || command.length > 20_000) throw new Error("Command is empty or too long.");
    const workdir = this.files.resolvePath(cwd);
    if (!existsSync(workdir) || !statSync(workdir).isDirectory()) throw new Error("Terminal working directory must be an existing directory.");
    const inspection = this.inspectCommand(command, workdir);
    assertPaymentAction(inspection.text, "command");
    // v0.28.5: xóa hàng loạt phải liệt kê trước (fs_delete_many); nhật ký chỉ nối thêm.
    const fileRule = terminalFileRuleViolation(command, [scratchRootFor(this.config)]);
    if (fileRule) throw new Error(fileRule);
    this.assertPowerShellPolicy(inspection.text);
    if (inspection.referencedScriptPath && !inspection.standaloneScriptPath) {
      throw new Error("POWERSHELL_SCRIPT_RUNNER_REQUIRED: .ps1 fallback must be invoked as one standalone argument-free script (for example: & 'script.ps1'). For a script with arguments, or one that runs long, call ps_script_run({path, args:['-Name','value'], background}): it handles quotes and UTF-8.");
    }
    const officeMutationHint = this.detectOfficeMutationFromInspection(inspection.text);
    // v0.24.11: chấm cả nội dung script (.ps1) được gọi; lấy mức cao hơn.
    const commandAssessment = this.assess(command);
    const scriptAssessment = inspection.text !== command ? this.assess(inspection.text) : null;
    const assessment = scriptAssessment && scriptAssessment.score > commandAssessment.score
      ? { ...scriptAssessment, reasons: [...scriptAssessment.reasons, "referenced_script_content"] }
      : commandAssessment;
    const risk = assessment.legacyRisk;
    const executionEnvironment = this.validateExecutionEnvironment(environment);
    const environmentFingerprint = JSON.stringify(Object.entries(executionEnvironment).sort(([a], [b]) => a.localeCompare(b)));
    const commandHash = sha256(`${workdir}\n${command}\n${environmentFingerprint}`);
    const taskAuthorization = taskRunId && this.taskAuthorizations ? this.taskAuthorizations.active(taskRunId) : null;
    const taskAuthorizedHigh = Boolean(taskRunId && this.taskAuthorizations?.allows(taskRunId, assessment.level));
    const effectiveConfirmationMode = assessment.confirmationMode;
    const criticalConfirmation: string | null = null;
    const requestedTimeoutSeconds = Math.min(Math.max(timeoutSeconds, 1), 1800);
    const effectiveTimeoutSeconds = requestedTimeoutSeconds;
    const pending = this.store.createPending("terminal", { command, cwd: workdir, timeoutSeconds: effectiveTimeoutSeconds, requestedTimeoutSeconds, standaloneScriptPath: inspection.standaloneScriptPath, risk, riskScore: assessment.score, riskLevel: assessment.level, confirmationMode: effectiveConfirmationMode, riskReasons: assessment.reasons, commandHash, criticalConfirmation, environment: executionEnvironment, taskRunId: taskRunId ?? null, wordCleanup, taskAuthorizationId: taskAuthorization?.id ?? null }, commandHash);
    this.store.audit("terminal_preview", "pending", { actionId: pending.id, cwd: workdir, risk, riskScore: assessment.score, riskLevel: assessment.level, confirmationMode: assessment.confirmationMode, riskReasons: assessment.reasons, command: redact(command) });
    const advice = /\.docx\b/i.test(inspection.text) && /Document\s*\(|python-docx|from\s+docx\b|\.save\s*\(/i.test(inspection.text)
      ? "Với văn bản theo mẫu hãy dùng doc_from_template + doc_format_check."
      : isReadOnlyFileInspection(command) ? CODE_RUN_ADVICE : undefined;
    return {
      ...(advice ? { advice } : {}),
      actionId: pending.id,
      confirmationToken: pending.confirmationToken,
      expiresAt: pending.expiresAt,
      commandHash,
      cwd: workdir,
      risk,
      riskScore: assessment.score,
      riskLevel: assessment.level,
      confirmationMode: effectiveConfirmationMode,
      requiresUserConfirmationTurn: false,
      riskReasons: assessment.reasons,
      criticalConfirmation,
      environmentNames: Object.keys(executionEnvironment).sort(),
      timeoutSeconds: effectiveTimeoutSeconds,
      requestedTimeoutSeconds,
      terminalPolicy: "standard",
      taskRunId: taskRunId ?? null,
      taskAuthorizationId: taskAuthorization?.id ?? null,
      taskAuthorizationActive: Boolean(taskAuthorization?.active),
      taskAuthorizationCoversRisk: taskAuthorizedHigh,
      summary: taskAuthorizedHigh && assessment.level !== "critical" ? "Task-scoped authorization covers this risk level; no extra user confirmation turn is required." : assessment.summary,
    };
  }

  /** Runs a .ps1 with arguments. The caller has resolved the path and refused downloaded files. */
  async runScript(input: { path: string; args?: string[]; cwd: string; timeoutS?: number; log?: string }) {
    const quote = (value: string) => "'" + value.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&") + "'";
    if (/[\0\r\n]/.test(input.path) || statSync(input.path).size > 2_000_000) throw new Error("Script quá 2 MB hoặc đường dẫn không hợp lệ.");
    const { text } = this.inspectCommand(`& ${quote(input.path)}`, input.cwd);
    assertPaymentAction(text, "command");
    this.assertPowerShellPolicy(text);
    const args = (input.args ?? []).map(arg => /^-[A-Za-z_]\w*(?::\$(?:true|false))?$/.test(arg) ? arg : quote(arg)).join(" ");
    if (args.length > 8_000) throw new Error("args dài quá 8.000 ký tự; ghi ra tệp rồi truyền đường dẫn.");
    // ParseInput giữ $PSScriptRoot và số dòng thật khi báo lỗi; exit 0 ở cuối để mã của lệnh .exe cuối cùng không bị tính là mã của script.
    const command = `$p=${quote(input.path)}; $t=$null; $e=$null; $a=[Management.Automation.Language.Parser]::ParseInput([IO.File]::ReadAllText($p),$p,[ref]$t,[ref]$e); `
      + `if($e){ [Console]::Error.WriteLine(($e | Select-Object -First 5 | ForEach-Object { "SYNTAX line $($_.Extent.StartLineNumber): $($_.Message)" }) -join "\n"); exit 87 }; $s=$a.GetScriptBlock(); & $s ${args}; exit 0`;
    const risk = this.assess(text);
    const pending = this.preview(command, input.cwd, input.timeoutS ?? (input.log ? 1800 : 120), {}, undefined, !input.log);
    this.store.audit("ps_script_run", "pending", { actionId: pending.actionId, path: input.path, args: redact(args), sha256: sha256(text), riskScore: risk.score, riskLevel: risk.level, riskReasons: risk.reasons });
    const warnings = /\$MyInvocation\b/i.test(text) ? ["Script dùng $MyInvocation: ở đây biến đó không chứa đường dẫn script, dùng $PSScriptRoot hoặc $PSCommandPath."] : [];
    const go = () => this.execute(pending.actionId, pending.commandHash, pending.confirmationToken).finally(() => this.scriptRuns.delete(pending.actionId));
    if (!input.log) {
      this.scriptRuns.set(pending.actionId, {});
      return { output: await go(), warnings };
    }
    writeFileSync(input.log, "", "utf8");
    const started = await new Promise<{ run_id: string; pid: number }>((done, fail) => {
      this.scriptRuns.set(pending.actionId, { log: input.log, started: done });
      go().catch(fail);
    });
    return { started, warnings };
  }

  async execute(actionId: string, commandHash: string, confirmationToken: string, _criticalConfirmation?: string): Promise<Record<string, unknown>> {
    const pending = this.store.getPending(actionId);
    const taskRunId = typeof pending.payload.taskRunId === "string" ? pending.payload.taskRunId : null;
    const enabled = pending.payload.wordCleanup !== false && wordCleanupEnabled() && this.wordMonitoringEnabled;
    let before: WordProcessInfo[] = [];
    let initialError: string | null = null;
    let startedAt = 0;
    let output: Record<string, unknown>;
    // The Word snapshot comes after the wait: a hidden Word that another job opens meanwhile is not ours to close.
    const releaseSlot = await this.takeSlot();
    try {
      if (enabled) {
        try { before = await this.wordProcessProvider.list(); }
        catch (error) { initialError = String(error); }
      }
      startedAt = Date.now();
      output = await this.executeCore(actionId, commandHash, confirmationToken, releaseSlot);
    } finally { releaseSlot(); }
    const endedAt = Date.now();
    if (enabled && !initialError) {
      output.word_cleanup = await cleanWordProcesses({
        before, commandPid: Number(output.pid) || undefined, startedAt, endedAt
      }, this.wordProcessProvider);
    } else {
      output.word_cleanup = { enabled: enabled && !initialError, killed: [], kept: [], errors: initialError ? [initialError] : [] };
    }
    const stale = receiptStaleWarnings(taskRunId);
    if (stale.length) output.warnings = stale;
    return output;
  }

  /** `releaseSlot` is called once the process is in `running`, which counts it from then on. */
  private async executeCore(actionId: string, commandHash: string, confirmationToken: string, releaseSlot: () => void): Promise<Record<string, unknown>> {
    if (this.config.emergencyStop || !this.config.terminalEnabled) throw new Error("Terminal is disabled.");
    const previewed = this.store.getPending(actionId);
    if (previewed.kind !== "terminal") throw new Error("Pending action is not a terminal command.");
    assertPaymentAction(this.inspectCommand(String(previewed.payload.command), String(previewed.payload.cwd)).text, "command");
    const taskRunId = previewed.payload.taskRunId == null ? "" : String(previewed.payload.taskRunId);
    const riskLevel = String(previewed.payload.riskLevel ?? "minimal") as "minimal" | "low" | "moderate" | "high" | "critical";
    const pending = this.store.consumePending(actionId, confirmationToken);
    if (pending.kind !== "terminal") throw new Error("Pending action is not a terminal command.");
    if (String(pending.payload.commandHash) !== commandHash || pending.expectedHash !== commandHash) throw new Error("Command hash does not match the preview.");
    const command = String(pending.payload.command);
    const cwd = String(pending.payload.cwd);
    const timeoutSeconds = Number(pending.payload.timeoutSeconds ?? 120);
    const executionEnvironment = this.validateExecutionEnvironment((pending.payload.environment ?? {}) as Record<string, string>);
    const id = `run-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const startedAt = nowIso();
    const script = this.scriptRuns.get(actionId);
    const turboEligible = Boolean(!script && this.backgroundTurbo && ["minimal", "low"].includes(riskLevel) && Object.keys(executionEnvironment).length === 0 && isTurboSafePowerShell(command));
    if (turboEligible) {
      const turbo = await this.backgroundTurbo!.execPowerShellQuery(command, cwd);
      const result = { runId: id, pid: turbo.workerPid, startedAt, completedAt: nowIso(), timedOut: false, truncated: false, stdout: redact(turbo.stdout), stderr: redact(turbo.stderr), code: turbo.code, signal: null, turbo: true, workerElapsedMs: turbo.elapsedMs };
      this.store.audit("terminal_execute", Number(result.code) === 0 && !result.timedOut ? "success" : "error", { actionId, cwd, taskRunId: taskRunId || null, command: redact(command), ...result });
      return result;
    }
    const standaloneScriptPath = pending.payload.standaloneScriptPath == null ? null : String(pending.payload.standaloneScriptPath);
    const body = this.powerShellBody(command, cwd, standaloneScriptPath);
    const runIn = (child: ChildProcessWithoutNullStreams, mark = "") => new Promise<Record<string, unknown>>((resolvePromise) => {
      this.running.set(id, { pid: child.pid ?? -1, startedAt });
      releaseSlot();
      // Ghi từng dòng trọn vẹn để bộ che bí mật nhìn thấy cả dòng, không phải nửa dòng.
      const toLog = (text: string) => { if (script?.log) try { appendFileSync(script.log, text, "utf8"); } catch { /* ổ đầy: lệnh vẫn chạy tiếp */ } };
      let rest = "";
      const logLines = (text: string, last = false) => {
        if (!script?.log) return;
        const lines = (rest + text).split("\n");
        rest = last ? "" : lines.pop()!;
        if (lines.length) toLog(redact(lines.join("\n")) + (last ? "" : "\n"));
      };
      let stdout = "";
      let stderr = "";
      let truncated = false;
      let settled = false;
      let exitGraceTimer: ReturnType<typeof setTimeout> | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      let forceTimer: ReturnType<typeof setTimeout> | null = null;
      const maxOutput = 1_000_000;
      // Một chữ có dấu có thể nằm vắt qua hai khối dữ liệu, nên phải giải mã liền mạch.
      const decoders = { out: new StringDecoder("utf8"), err: new StringDecoder("utf8") };
      const append = (current: string, text: string) => {
        const next = current + text;
        if (next.length > maxOutput) { truncated = true; return next.slice(0, maxOutput); }
        return next;
      };
      // A process started ahead of time prints its mark right before the command; until then nothing has run.
      let begun = !mark;
      let head = "";
      const beginTimer = mark ? setTimeout(() => { if (!begun) child.kill(); }, WARM_BEGIN_MS) : null;
      child.stdout.on("data", (chunk: Buffer) => {
        let text = decoders.out.write(chunk);
        if (!begun) {
          head += text;
          const at = head.indexOf(mark);
          if (at < 0) return;
          begun = true;
          if (beginTimer) clearTimeout(beginTimer);
          text = head.slice(at + mark.length);
        }
        logLines(text); stdout = append(stdout, text);
      });
      child.stderr.on("data", (chunk: Buffer) => { stderr = append(stderr, decoders.err.write(chunk)); });
      if (child.pid) script?.started?.({ run_id: id, pid: child.pid });
      let timedOut = false;

      const finish = (payload: Record<string, unknown>) => {
        if (settled) return;
        settled = true;
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (exitGraceTimer) clearTimeout(exitGraceTimer);
        if (forceTimer) clearTimeout(forceTimer);
        if (beginTimer) clearTimeout(beginTimer);
        this.running.delete(id);
        if (script?.log) {
          logLines(decoders.out.end(), true);
          const problems = redact(cleanPowerShellStderr(stderr));
          toLog(`${problems ? `\n[stderr]\n${problems}` : ""}\n[xong] mã thoát ${payload.code ?? "không rõ"}${timedOut ? ", bị dừng vì quá giờ" : ""}${payload.error ? `, ${payload.error}` : ""}\n`);
        }
        // Descendants started by PowerShell may inherit the launcher's pipe handles.
        // Once PowerShell itself has exited, keeping those handles open must not occupy
        // a terminal concurrency slot indefinitely.
        try { child.stdout.destroy(); } catch {}
        try { child.stderr.destroy(); } catch {}
        resolvePromise({ runId: id, pid: child.pid, startedAt, completedAt: nowIso(), timedOut, truncated, stdout: redact(stdout), stderr: redact(cleanPowerShellStderr(stderr)), ...payload, ...(mark ? { warm: true, begun } : {}) });
      };

      timeoutTimer = setTimeout(() => {
        timedOut = true;
        if (child.pid) { const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); killer.on("error", () => {}); }
        // v0.24.57: nếu taskkill thất bại hoặc tiến trình không phát sự kiện exit, vẫn giải phóng slot sau 5 giây.
        forceTimer = setTimeout(() => finish({ code: -1, signal: null, forcedFinish: true, terminationConfirmed: false }), 5000);
      }, timeoutSeconds * 1000);

      child.once("exit", (code, signal) => {
        // `close` normally follows `exit` after stdio drains. Give it a short grace
        // period for final output, but never wait indefinitely on inherited handles.
        this.running.delete(id);
        exitGraceTimer = setTimeout(() => finish({ code, signal }), this.drainGraceMs);
      });
      child.once("close", (code, signal) => finish({ code, signal }));
      child.once("error", (error) => finish({ code: -1, signal: null, error: error.message }));
    });
    const startNew = () => this.spawnProcess("powershell.exe", this.powerShellArgs(body), { cwd, windowsHide: true, env: this.safeEnvironment(executionEnvironment) });
    const warm = !script && Object.keys(executionEnvironment).length === 0 && fitsWarmShell(body) ? this.warmShells?.run(body, cwd) : null;
    let result = warm ? await runIn(warm.child, warm.mark) : await runIn(startNew());
    // The command never ran (a syntax error, or the process died while starting): run it the ordinary way, once.
    if (warm && !result.begun && !result.timedOut && !this.cancelledRuns.has(id)) {
      this.warmShells!.metrics.returned += 1;
      result = await runIn(startNew());
    }
    this.cancelledRuns.delete(id);
    delete result.begun;
    const officeMutationHint = Number(result.code) === 0 ? this.detectOfficeMutation(command, cwd) : null;
    if (officeMutationHint) (result as Record<string, unknown>).officeMutationHint = officeMutationHint;
    this.store.audit("terminal_execute", Number(result.code) === 0 ? "success" : "error", { actionId, cwd, taskRunId: taskRunId || null, command: redact(command), officeMutationHint, ...result });
    return result;
  }

  private inspectCommand(command: string, cwd: string): { text: string; standaloneScriptPath: string | null; referencedScriptPath: string | null } {
    let text = command;
    const standaloneScriptPath = this.extractStandaloneScriptPath(command, cwd);
    const referencedScriptPath = this.extractReferencedScriptPath(command, cwd);
    const candidate = standaloneScriptPath ?? referencedScriptPath;
    if (candidate) {
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          const body = readFileSync(candidate, "utf8").replace(/^\uFEFF/, "").slice(0, 500_000);
          text += "\n" + body;
          // v0.24.11: đọc thêm tối đa 5 script được gọi bên trong (1 tầng) để chấm rủi ro.
          const nested = [...body.matchAll(/&\s+(?:"([^"]+\.ps1)"|'([^']+\.ps1)')/gi)].slice(0, 5);
          for (const match of nested) {
            const raw = match[1] || match[2];
            try {
              const inner = this.files.resolvePath(isAbsolutePath(raw) ? raw : resolvePath(cwd, raw));
              if (existsSync(inner) && statSync(inner).isFile()) text += "\n" + readFileSync(inner, "utf8").replace(/^\uFEFF/, "").slice(0, 200_000);
            } catch {}
          }
        }
      } catch {}
    }
    return { text, standaloneScriptPath, referencedScriptPath };
  }

  private extractStandaloneScriptPath(command: string, cwd: string): string | null {
    const trimmed = command.trim();
    const direct = trimmed.match(/^&\s+(?:"([^"]+\.ps1)"|'([^']+\.ps1)'|([^\s]+\.ps1))\s*$/i);
    const nested = trimmed.match(/^(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)\b[\s\S]*?\s-File\s+(?:"([^"]+\.ps1)"|'([^']+\.ps1)'|([^\s]+\.ps1))\s*$/i);
    const raw = direct ? (direct[1] || direct[2] || direct[3]) : nested ? (nested[1] || nested[2] || nested[3]) : "";
    if (!raw) return null;
    const resolved = isAbsolutePath(raw) ? raw : resolvePath(cwd, raw);
    try { return this.files.resolvePath(resolved); } catch { return null; }
  }

  private extractReferencedScriptPath(command: string, cwd: string): string | null {
    const match = command.match(/(?:-File|&)\s+(?:"([^"]+\.ps1)"|'([^']+\.ps1)'|([^\s]+\.ps1))/i);
    const raw = match ? (match[1] || match[2] || match[3]) : "";
    if (!raw) return null;
    const resolved = isAbsolutePath(raw) ? raw : resolvePath(cwd, raw);
    try { return this.files.resolvePath(resolved); } catch { return null; }
  }

  private assertPowerShellPolicy(inspection: string) {
    if (isOpenAccess(this.config)) return;
    if (/(?:^|[^A-Za-z0-9_-])(?:Invoke-Expression|IEX)(?:\s|$|\()/im.test(inspection)) {
      throw new Error("POWERSHELL_POLICY_BLOCKED: Invoke-Expression/IEX is not allowed. Use a direct command or a standalone UTF-8 .ps1 file; the terminal runner reads it as UTF-8 and runs it.");
    }
  }

  private detectOfficeMutation(command: string, cwd: string) {
    return this.detectOfficeMutationFromInspection(this.inspectCommand(command, cwd).text);
  }

  private detectOfficeMutationFromInspection(inspection: string) {
    const lower = inspection.toLowerCase();
    const application = lower.includes("word.application") || lower.includes("activedocument") ? "word"
      : lower.includes("excel.application") || lower.includes("activeworkbook") ? "excel"
      : lower.includes("powerpoint.application") || lower.includes("activepresentation") ? "powerpoint"
      : null;
    if (!application) return null;
    const mutation = /\.save\b|\.saveas\b|\.text\s*=|\.font\.|paragraphformat|pagesetup|headers|footers|tables|selection\.|range\./i.test(inspection);
    if (!mutation) return null;
    const matches = inspection.match(/[A-Za-z]:\\[^'"\r\n]+?\.(?:docx|docm|doc|xlsx|xlsm|xls|pptx|pptm|ppt)/gi) ?? [];
    const paths = [...new Set(matches.map((item) => item.trim()))].slice(0, 20);
    return { application, paths, source: "terminal_com_fallback" };
  }

  /**
   * v0.41.2: always -Command. The command line is UTF-16, so Vietnamese survives as it is. Windows holds back a process
   * whose -EncodedCommand it has not seen before for 2 to 5 s, and spawn() holds all of Harness for that long.
   */
  private powerShellBody(command: string, cwd: string, standaloneScriptPath: string | null): string {
    let body = command;
    if (standaloneScriptPath) {
      const resolved = this.files.resolvePath(isAbsolutePath(standaloneScriptPath) ? standaloneScriptPath : resolvePath(cwd, standaloneScriptPath));
      body = readFileSync(resolved, "utf8").replace(/^\uFEFF/, "");
      assertPaymentAction(body, "command");
      this.assertPowerShellPolicy(body);
    }
    return body;
  }

  private powerShellArgs(body: string): string[] {
    return ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-Command", UTF8_PREAMBLE + body];
  }

  cancel(runId: string) {
    this.pruneDeadRuns();
    const running = this.running.get(runId);
    if (!running) throw new Error("Run is not active.");
    const pid = running.pid;
    this.cancelledRuns.add(runId);
    const killer = spawn("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    let checked = false;
    const reconcile = (taskkillCode: number | null) => {
      if (checked) return;
      checked = true;
      if (!this.isProcessAlive(pid)) this.running.delete(runId);
      const alive = this.running.has(runId);
      this.store.audit("terminal_cancel", alive ? "failed" : "completed", { runId, pid, taskkillCode, alive });
    };
    killer.once("close", (code) => reconcile(code));
    killer.once("error", () => reconcile(-1));
    setTimeout(() => reconcile(null), 3000).unref?.();
    this.store.audit("terminal_cancel", "requested", { runId, pid });
    return { cancelled: true, runId, pid };
  }

  listRunning() {
    this.pruneDeadRuns();
    return [...this.running.entries()].map(([runId, value]) => ({ runId, ...value }));
  }

  private pruneDeadRuns() {
    for (const [runId, value] of this.running) {
      if (this.isProcessAlive(value.pid)) continue;
      this.running.delete(runId);
      this.store.audit("terminal_run", "stale_pruned", { runId, pid: value.pid, startedAt: value.startedAt });
    }
  }

  private isProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) return false;
    return this.processAliveProbe(pid);
  }

  private validateExecutionEnvironment(environment: Record<string, string>): Record<string, string> {
    const allowed = new Set(["NODE_ENV", "PYTHONUTF8", "PYTHONIOENCODING"]);
    const safe: Record<string, string> = {};
    for (const [rawName, rawValue] of Object.entries(environment ?? {})) {
      const name = rawName.toUpperCase();
      if (!allowed.has(name)) throw new Error(`Terminal environment variable '${rawName}' is not allowed.`);
      const value = String(rawValue);
      if (value.length > 2000 || /[\r\n\0]/.test(value)) throw new Error(`Terminal environment variable '${rawName}' has an invalid value.`);
      safe[name] = value;
    }
    return safe;
  }

  private safeEnvironment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return { ...safeProcessEnvironment(), ...this.validateExecutionEnvironment(extra) };
  }
}

/** Environment for child programs: no Harness secrets, only what Windows programs need. */
export function safeProcessEnvironment(): NodeJS.ProcessEnv {
  const allowed = ["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"];
  const base = Object.fromEntries(allowed.map((key) => [key, process.env[key]]).filter((entry) => entry[1])) as NodeJS.ProcessEnv;
  return { ...base, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" };
}


