import "./no-asar.js";
import { detectMachineKind, resolveMachine } from "./machine.js";
import { DEFAULT_CODE_ONLY, codeOnlyActive, codeOnlyExposed } from "./code-only.js";
import { readVideoQueue } from "./video-queue.js";
import { findBrowserProfile, cachedProfileSettings } from "./browser-profiles.js";
import { readAutomation } from "./automation-health.js";
import { codeRunMonitor } from "./code-run-monitor.js";
import { tokenUsage, usageHandler } from "./token-usage.js";
import express, { Request, Response, NextFunction } from "express";
import { writeFileSync } from "node:fs";
import { defaultConfiguredRoots } from "./config.js";
import { listFixedDrives, validateRoots } from "./roots-config.js";
import { setConfiguredRoots } from "./resource-guard.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { resolve } from "node:path";
import { loadConfig, saveConfig } from "./config.js";
import { Store } from "./db.js";
import { FileService } from "./files.js";
import { TerminalService } from "./terminal.js";
import { OfficeService } from "./office.js";
import { TunnelSupervisorClient } from "./tunnel-client.js";
import { longResultDir } from "./word-job.js";
import { answerModern, modernClaim, noteModern, modernSeen, servesModern } from "./mcp-modern.js";
import { OpenAISecureTunnelService } from "./openai-secure-tunnel.js";
import { FirstRunCloudflare, cloudflareSetupPlan } from "./setup-wizard.js";
import { createOAuthRouter, validateBearer } from "./oauth.js";
import { createWorkstationMcp, getWorkstationToolInventory, type McpRequestContext } from "./mcp.js";
import { configureMcpClientIdentityStore, getMcpClient, rememberMcpClient, resolveMcpClientIdentityKey } from "./mcp-client-identity.js";
import { resolveContextDiet } from "./context-diet.js";
import { resolveComposerDraftGuard } from "./composer-draft-guard.js";
import { declaredAnswerMs, mergeClientProfile, streamsAnswer } from "./client-profile.js";
import { isOpenAccess, resolveAccessMode } from "./access-mode.js";
import { SkillService } from "./skills.js";
import { ScreenService } from "./screen.js";
import { ProjectService } from "./project.js";
import { DocumentService } from "./document.js";
import { VERSION } from "./version.js";
import { DesktopService } from "./desktop.js";
import { DesktopAppService } from "./desktop-apps.js";
import { IntakeService } from "./intake.js";
import { PdfService } from "./pdf.js";
import { warmPdfJs } from "./pdf-js.js";
import { DesktopIntakeWorkflow } from "./desktop-intake.js";
import { BrowserService } from "./browser.js";
import { TerminalSessionManager } from "./terminal-session.js";
import { TerminalSessionCoordinator } from "./terminal-session-coordinator.js";
import { TaskRunManager } from "./task-runtime.js";
import { WorkspaceContextService } from "./workspace-memory.js";
import { LongMemory, resolveLongMemory } from "./long-memory.js";
import { jobTrail } from "./memory-jobs.js";
import { ChatHealthService } from "./chat-health.js";
import { ResponseSpeedStore } from "./response-speed-benchmark.js";
import { VideoService } from "./video.js";
import { Housekeeping, scratchRootFor } from "./housekeeping.js";
import { CocCocBridgeService } from "./coc-coc-bridge.js";
import { LocalIntelligenceService } from "./local-intelligence.js";
import { ToolGovernorService } from "./tool-governor.js";
import { ExecutionLaneService } from "./execution-lanes.js";
import { IsolatedAgentService } from "./isolated-agent.js";
import { RuntimeIdentityService } from "./runtime-identity.js";
import { RuntimeLifecycleService } from "./runtime-lifecycle.js";
import { BackgroundTurboService } from "./background-turbo.js";
import { resolveWarmShell } from "./warm-powershell.js";
import { HealthSnapshotService } from "./health-snapshot.js";
import { PlanStateService } from "./plan-state.js";
import { HarnessConnectionService, type HarnessTransport } from "./harness-connections.js";
import { createWorkstationRuntime } from "./workstation-runtime.js";
import { inspectCodexMcpConfig } from "./mcp-client-guard.js";
import { ResultTelemetryService } from "./result-telemetry.js";
import { ResultPayloadGatewayService } from "./result-payload-gateway.js";
import { SbceProcess, resolveSbceMode } from "./sbce-process.js";
import { ProjectRagService } from "./project-rag.js";
import { ProjectRagWatcher, ragWatchStatePath } from "./project-rag-watch.js";
import { recentFilesInstance, startRecentFiles } from "./recent-files.js";
import { brainModeFile, isBrainOnlyTransport, readBrainMode, writeBrainMode } from "./brain-only.js";
import { PeerLink, resolvePeer, shownPeer } from "./peer-link.js";
import { UserSeat } from "./user-seat.js";
import { DocTools } from "./doc-tools.js";
import { mountPeerRoutes } from "./peer-routes.js";

const config = loadConfig();
configureMcpClientIdentityStore(resolve(config.dataDir, "telemetry", "mcp-client-identity.json"));
const store = new Store();
setImmediate(() => codeRunMonitor.restore(store.recentCodeRuns()));
const files = new FileService(config, store);
const taskRuns = new TaskRunManager(store, { roots: config.roots });
taskRuns.openAccess = () => isOpenAccess(config);
const sbceModeResolved = resolveSbceMode(process.env.NHD_SBCE_MODE, config.dataDir);
const sbceExecutor = new SbceProcess(config.dataDir, sbceModeResolved.mode);
const plans = new PlanStateService(store, taskRuns);
taskRuns.setCompletionGuard((taskRunId) => plans.taskCompletionGuard(taskRunId));
const terminal = new TerminalService(config, store, files, {}, taskRuns.authorizations);
const terminalSessionManager = new TerminalSessionManager({ roots: config.roots, maxSessions: 4, ttlMs: 30 * 60_000, maxHistory: 50, requireExistingCwd: true });
const terminalSessions = new TerminalSessionCoordinator(terminalSessionManager, terminal);
if (config.emergencyStop) terminalSessions.emergencyStop();
if (config.emergencyStop) taskRuns.pauseForEmergencyStop("Emergency Stop was active when the workstation runtime started.");
const office = new OfficeService(config, store, files);
const tunnel = new TunnelSupervisorClient(config, store);
const openAiTunnel = new OpenAISecureTunnelService(config, store);
const firstRunCloudflare = new FirstRunCloudflare(config, () => saveConfig(config));
const skills = new SkillService(config);
const screen = new ScreenService(config, store);
const projects = new ProjectService(config, store, files);
const workspaceMemory = new WorkspaceContextService(config, projects, taskRuns, { planState: plans });
const governor = new ToolGovernorService({
  dataDir: config.dataDir,
  workspaceMemory,
  inventoryProvider: () => [],
  lifecycle: "runtime-scoped-v1",
});
const backgroundTurbo = new BackgroundTurboService(store, files, workspaceMemory);
terminal.attachBackgroundTurbo(backgroundTurbo);
terminal.startWarmShells();
void backgroundTurbo.prewarm().catch((error) => console.error("Background Turbo prewarm failed:", error));
const chatHealth = new ChatHealthService({ dataDir: config.dataDir });
const responseSpeed = new ResponseSpeedStore(resolve(config.projectWorkspaceRoot, "Model Benchmark MCP", "ChatGPT Plus UI"));
const cocCocBridge = new CocCocBridgeService(store, taskRuns.authorizations);
// v0.24.82: read live so PATCH /api/config switches the composer draft guard without a restart.
cocCocBridge.composerDraftGuardSettings = () => config.composerDraftGuard;
cocCocBridge.accessModeSettings = () => config.accessMode;
// v0.30.0: name each connected browser by its real browser + profile (aliases in <dataDir>/browser-profile-aliases.json).
const browserProfileFile = () => config.browserProfileAliasesPath || resolve(config.dataDir, "browser-profile-aliases.json");
cocCocBridge.setProfileResolver(browserId => findBrowserProfile(browserId, { aliasFile: browserProfileFile() }));
// v0.32.0: a code_run task whose name has a project keyword may only use that project's profile.
cocCocBridge.projectRules = () => cachedProfileSettings(browserProfileFile()).duAn;
const localIntelligence = new LocalIntelligenceService();
const executionLanes = new ExecutionLaneService(store);
const isolatedAgent = new IsolatedAgentService(store, taskRuns.authorizations, executionLanes.exchangeRoot);
isolatedAgent.accessModeSettings = () => config.accessMode;
const runtimeIdentity = new RuntimeIdentityService();
const runtimeLifecycle = new RuntimeLifecycleService(config.dataDir, VERSION);
const harnessConnections = new HarnessConnectionService(config.localHarnessPort, config.localHarnessEnabled);
const resultTelemetry = new ResultTelemetryService();
const resultPayloadGateway = new ResultPayloadGatewayService({
  // v0.24.10: bật mặc định ở tiến trình chính (trước đây chỉ bật trong mcp.ts fallback); NHD_RESULT_PAYLOAD_GATEWAY=0 để tắt.
  enabled: process.env.NHD_RESULT_PAYLOAD_GATEWAY !== "0",
  thresholdChars: Number(process.env.NHD_RESULT_PAYLOAD_THRESHOLD) || 16_000,
  safeTools: ["pdf_document", "context_recall", "office_read", "workstation_health_fast", "video_understand", "video_context", "document_context", "project_rag_query", "fs_list", "fs_search"],
  artifactRoot: resolve(config.projectWorkspaceRoot ?? config.roots?.[0] ?? process.cwd(), ".harness-artifacts", "result-payloads"),
});
// Fast Health is an always-on hot path. Cache deterministic filesystem-heavy metadata here;
// authoritative/deep health still recomputes it on demand.
let fastSkillValidation = skills.validate();
const fastRuntimeIdentity = runtimeIdentity.identity();
const chatHealthStreams = new Set<Response>();

function broadcastChatHealth(result: unknown = null) {
  // Không ai xem thì không dựng ảnh sức khỏe: phần này đọc cả kho chat mỗi 15 giây.
  if (!chatHealthStreams.size) return;
  const data = JSON.stringify({
    type: "telemetry",
    tab: result,
    overview: chatHealth.listTabs(false).overview,
    settings: chatHealth.settings(),
    at: new Date().toISOString()
  });
  for (const stream of [...chatHealthStreams]) {
    try { stream.write(`event: telemetry\ndata: ${data}\n\n`); }
    catch { chatHealthStreams.delete(stream); }
  }
}
const documents = new DocumentService(config, store, files, projects, office);
const desktop = new DesktopService(config, store, taskRuns.authorizations);
// v0.48.0: người dùng đang ngồi ở máy nào. Chưa ghép máy kia (config.peer) thì không đo, không hỏi, không chặn gì.
const userSeat = new UserSeat(config, new PeerLink(() => config.peer), { audit: (what, detail) => store.audit("user_seat", what, detail) });
const desktopApps = new DesktopAppService(config, store, { seat: userSeat });
const browser = new BrowserService(config, store);
const intake = new IntakeService(config, store);
const pdf = new PdfService(config, store, files, intake);
const video = new VideoService(config, store);
// v0.28.5: tự dọn tệp thừa (tạm của harness, sao lưu cũ, thư mục tạm theo việc).
const housekeeping = new Housekeeping({ backupDir: config.backupDir, dataDir: config.dataDir, scratchRoot: scratchRootFor(config), resultDir: longResultDir(config) });
if (process.env.NHD_HOUSEKEEPING !== "off") housekeeping.start();
// 0.24.33: owner-enabled auto-sync of project RAG stores (one shared watcher for all MCP sessions).
const projectRagWatch = new ProjectRagWatcher(new ProjectRagService(config, files, pdf), { statePath: ragWatchStatePath(config.dataDir), store, gate: () => ({ emergencyStop: config.emergencyStop, writeEnabled: config.writeEnabled }) });
try { projectRagWatch.restore(); } catch (error) { console.error("RAG auto-sync restore failed:", error); }
const desktopIntake = new DesktopIntakeWorkflow(config, store, desktop, intake, pdf);
const healthSnapshot = new HealthSnapshotService(async () => {
  const [officeStatus, screenStatus, desktopStatus, browserStatus, pdfStatus] = await Promise.all([office.status(), screen.status(), desktop.status(), browser.status(), pdf.status()]);
  const isolatedStatus = isolatedAgent.status();
  const tunnelStatus = tunnel.status();
  const openAiTunnelStatus = openAiTunnel.status();
  const connectionStatus = harnessConnections.status();
  const clientMcpGuard = inspectCodexMcpConfig({ knownEndpoints:[connectionStatus.localIngress.mcpUrl, tunnelStatus.mcpUrl, openAiTunnelStatus.targetUrl] });
  return {
    service:"ChatGPT Workstation MCP Bridge", version:VERSION, runtimeIdentity:fastRuntimeIdentity, runtime:runtimeLifecycle.status(), instanceId:config.instanceId, root:config.roots, intakeRoots:config.intakeRoots, port:config.port,
    writeEnabled:config.writeEnabled, terminalEnabled:config.terminalEnabled, skillsEnabled:config.skillsEnabled, screenEnabled:config.screenEnabled, desktopEnabled:config.desktopEnabled, visualDesktopEnabled:config.visualDesktopEnabled, intakeEnabled:config.intakeEnabled, ocrEnabled:config.ocrEnabled, emergencyStop:config.emergencyStop,
    skills:fastSkillValidation, index:{...store.stats(),incremental:files.watchStatus()}, tasks:taskRuns.stats(), plans:plans.stats(), context:workspaceMemory.stats(),
    resumeContext:{ available:true, deferred:true, source:"fast-health", reason:"Fast Health never performs context_bootstrap on the HTTP event loop; use context_bootstrap for authoritative resume context." },
    tunnel:tunnel.status(), openAiTunnel:openAiTunnel.status(), office:officeStatus, screen:screenStatus, desktop:desktopStatus, browser:browserStatus, cocCoc:cocCocBridge.status(), intake:intake.status(), pdf:pdfStatus, video:video.status(),
    localAi:localIntelligence.status(), executionLanes:executionLanes.status(isolatedStatus), isolatedAgent:isolatedStatus, backgroundTurbo:backgroundTurbo.status(), governor:governor.status(), resultTelemetry:resultTelemetry.status(), resultPayloadGateway:resultPayloadGateway.status(), connections:connectionStatus, clientMcpGuard,
  };
}, { refreshIntervalMs:15_000, staleAfterMs:45_000, isDegraded:(data:any) => {
  if (data?.skills && Number(data.skills.valid) !== Number(data.skills.total)) return `Skill validation is degraded: ${(data.skills.skills ?? []).filter((skill:any) => !skill.valid).map((skill:any) => skill.id).join(", ") || "unknown"}.`;
  if (data?.context?.bindingModel && data.context.bindingModel !== "conversation-project-task") return "Context binding model is unexpected.";
  if (data?.localAi?.modelInvocationEnabled !== false || data?.localAi?.localModelRuntime !== "disabled") return "Local-AI safety/runtime contract is unexpected.";
  const turbo=data?.backgroundTurbo; if (!turbo?.available || !turbo?.workers?.python?.online || !Array.isArray(turbo?.workers?.powershell) || turbo.workers.powershell.some((w:any)=>!w.online)) return "Background Turbo worker is offline.";
  if (!data?.pdf?.nativeTextExtraction || !data?.pdf?.performance?.worker?.online) return "PDF persistent worker is offline.";
  return null;
} });
healthSnapshot.start();
if (!config.machine?.kind) void detectMachineKind().then(kind => { if (kind) { config.machine = { ...resolveMachine(config.machine), kind }; saveConfig(config); } });
const longMemory = new LongMemory(() => resolveLongMemory(config.longMemory), () => config.knowledgeLocalDir, jobTrail(store.db, () => { const files = recentFilesInstance(); return files ? (from, to, limit) => files.between(from, to, limit) : undefined; }));
// Đọc sẵn khi máy đã khởi động xong, để lượt brain_start đầu tiên không phải chờ.
setTimeout(() => { void longMemory.refresh(); }, 20_000).unref();
const workstationRuntime = createWorkstationRuntime({
  config, store, files, terminal, office, skills, screen, projects, documents, desktop, desktopApps, intake, pdf, desktopIntake,
  browser, terminalSessions, taskRuns, workspaceMemory, longMemory, video, cocCocBridge, localIntelligence, executionLanes,
  isolatedAgent, backgroundTurbo, healthSnapshot, planState: plans, governor, harnessConnections, resultTelemetry, resultPayloadGateway, sbceExecutor, projectRagWatch, userSeat,
});
const dashboardMcp = createWorkstationMcp(workstationRuntime);
governor.setInventoryProvider(() => getWorkstationToolInventory(dashboardMcp, config));
const app = express();
// v0.48.0: câu hỏi sai định dạng chỉ nhận mã lỗi; trang lỗi của Express in kèm đường dẫn tệp trên máy ra địa chỉ công khai.
app.set("env", "production");
app.disable("x-powered-by");
// Dedicated large image-result parser; all other routes retain the 6 MB cap.
// Local and extension-origin checks run before reading the large body.
app.post("/api/coc-coc-bridge/image-result", localOnly, (request, response, next) => {
  if (cocCocPushRequest(request, response)) next();
}, express.json({ limit: "35mb", inflate: false }), (request, response) => {
  try { response.json(cocCocBridge.resolveResult((request.body ?? {}) as Record<string, unknown>, true)); }
  catch { response.status(400).json({ error: "image_read_failed" }); }
});
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
app.use(express.json({ limit: "6mb" }));

const LOCAL_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const isLocalHost = (request: Request) => /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(request.headers.host ?? "");
const publicBase = () => tunnel.status().url ?? `http://${config.host}:${config.port}`;

app.get("/.well-known/oauth-authorization-server", (_request, response) => response.json({ issuer: publicBase(), authorization_endpoint: `${publicBase()}/oauth/authorize`, token_endpoint: `${publicBase()}/oauth/token`, registration_endpoint: `${publicBase()}/oauth/register`, revocation_endpoint: `${publicBase()}/oauth/revoke`, code_challenge_methods_supported: ["S256"], response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], scopes_supported: ["mcp", "offline_access"], token_endpoint_auth_methods_supported: ["none"] }));
app.get("/.well-known/oauth-protected-resource", (_request, response) => response.json({ resource: `${publicBase()}/mcp`, authorization_servers: [publicBase()], bearer_methods_supported: ["header"] }));
app.use("/oauth", createOAuthRouter(config, store, publicBase));

function headerValue(value: string | string[] | undefined): string | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

/**
 * 0.41.0: mỗi lượt gọi có một máy chủ MCP riêng, nên lệnh hủy (người dùng bấm Dừng) phải được chuyển tới đúng lượt đang chạy;
 * trước đây nó rơi mất và script vẫn làm tiếp. Chỉ nhận khi client có mã kết nối riêng (cầu stdio): qua tunnel nhiều cuộc
 * trò chuyện dùng chung một khóa và trùng số lượt gọi, hủy theo đó sẽ dừng nhầm việc của nhau.
 */
const runningCalls = new Map<string, () => void>();
const runningCallKey = (connectionId: string | null, id: unknown) =>
  connectionId && (typeof id === "string" || typeof id === "number") ? `${connectionId}|${JSON.stringify(id)}` : null;

async function handleMcpRequest(request: Request, response: Response, transportKind: HarnessTransport, authenticatedBearer = false) {
  if (request.method !== "POST") return response.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  harnessConnections.observe({ transport: transportKind, harnessId: headerValue(request.headers["x-nhd-harness-id"]), connectionId: headerValue(request.headers["x-nhd-connection-id"]), userAgent: headerValue(request.headers["user-agent"]) });
  const harnessIdHeader = headerValue(request.headers["x-nhd-harness-id"]);
  const connectionIdHeader = headerValue(request.headers["x-nhd-connection-id"]);
  const userAgentHeader = headerValue(request.headers["user-agent"]);
  const connectionKey = [transportKind, harnessIdHeader ?? "", connectionIdHeader ?? "", userAgentHeader ?? ""].join("|");
  const clientIdentityKey = resolveMcpClientIdentityKey({
    sessionId: headerValue(request.headers["mcp-session-id"]),
    authorization: headerValue(request.headers.authorization),
    authenticatedBearer,
    connectionKey: connectionIdHeader || harnessIdHeader ? connectionKey : null,
  });
  if (clientIdentityKey && request.body?.method === "initialize") rememberMcpClient(clientIdentityKey, request.body?.params?.clientInfo);
  if (request.body?.method === "notifications/cancelled") runningCalls.get(runningCallKey(connectionIdHeader, request.body?.params?.requestId) ?? "")?.();
  const agent = (harnessIdHeader || userAgentHeader || transportKind).slice(0, 80);
  const open = (more: McpRequestContext) => createWorkstationMcp(workstationRuntime, { connectionKey, clientIdentityKey, agent, brainOnly: isBrainOnlyTransport(transportKind), ...more });
  const claim = modernClaim(request.body, request.headers);
  if (claim) {
    const served = servesModern(config.clientProfile, request.body.method);
    if (noteModern(claim, request.body.method, served)) store.audit("mcp", "modern_seen", { client: claim.client, version: claim.version, method: request.body.method, tasks: claim.tasks, served });
    if (served) {
      // Nhiều chat dùng chung một khóa: ghi theo tên để hai ứng dụng gọi xen kẽ không ghi đè và ghi đĩa mỗi lượt.
      if (claim.client) rememberMcpClient(`modern:${claim.client.name}`, claim.client);
      try {
        const reply = await answerModern(request.body, claim, { headers: request.headers, dataDir: config.dataDir,
          open: onTask => open({ client: claim.client, agent: claim.client?.name ?? agent, onTask }) });
        return reply.body ? response.status(reply.status).json(reply.body) : response.status(reply.status).end();
      } catch (error) {
        store.audit("mcp", "error", { transport: transportKind, modern: true, error: error instanceof Error ? error.message : String(error) });
        return response.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: request.body.id ?? null });
      }
    }
  }
  // 0.41.0: câu trả lời JSON chỉ gửi byte đầu khi tool xong, nên client đếm giờ tới byte đầu sẽ cắt ở 60 giây.
  // Luồng SSE gửi phần đầu ngay và có nhịp giữ đường truyền.
  const answerMs = declaredAnswerMs(headerValue(request.headers["x-nhd-timeout-s"]));
  const streaming = streamsAnswer(config.clientProfile, getMcpClient(clientIdentityKey ?? null)?.name ?? agent, answerMs);
  const server = open({ streaming, answerMs });
  // Chỉ một lượt gọi tool mới đáng mở luồng; danh mục tool và bắt tay trả lời ngay.
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: !streaming || request.body?.method !== "tools/call", keepAliveMs: 10_000 });
  const callKey = request.body?.method === "tools/call" ? runningCallKey(connectionIdHeader, request.body?.id) : null;
  // Lượt đã hủy không có câu trả lời (theo MCP), nên phải tự đóng phản hồi HTTP.
  if (callKey) runningCalls.set(callKey, () => { runningCalls.delete(callKey); void server.close(); response.end(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(request, response, request.body);
    response.on("close", () => { void transport.close(); void server.close(); });
  } catch (error) {
    store.audit("mcp", "error", { transport: transportKind, error: error instanceof Error ? error.message : String(error) });
    if (!response.headersSent) response.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
  } finally { if (callKey) runningCalls.delete(callKey); }
}

app.all("/mcp", async (request, response) => {
  if (!validateBearer(store, request.headers.authorization)) {
    response.setHeader("WWW-Authenticate", `Bearer resource_metadata=\"${publicBase()}/.well-known/oauth-protected-resource\"`);
    return response.status(401).json({ error: "unauthorized" });
  }
  return handleMcpRequest(request, response, "remote-http", true);
});

// v0.48.0: máy kia của cùng người dùng hỏi vào đây.
mountPeerRoutes(app, { seat: userSeat, screen: new DocTools(config, files, { userSeat, cocCocBridge }).screen, audit: (what, detail) => store.audit("user_seat", what, detail),
  closed: () => config.emergencyStop || !config.terminalEnabled || !isOpenAccess(config) ? "Harness ở máy ấy đang khóa quyền mở chương trình" : null });

const localMcpApp = express();
localMcpApp.disable("x-powered-by");
localMcpApp.use(express.json({ limit: "6mb" }));
localMcpApp.get("/health", (_request, response) => response.json({ ok:true, service:"NHD MCP Local Harness", version:VERSION, instanceId:config.instanceId, corePort:config.port, localHarnessPort:config.localHarnessPort, model:"multi-harness-single-core-v1" }));
localMcpApp.all("/mcp", (request, response) => {
  // 0.41.1: cổng này không có mật khẩu vì chỉ nghe trên máy, nhưng một trang web lạ vẫn gọi tới được bằng cách trỏ tên miền của nó về 127.0.0.1.
  // Trình duyệt luôn kèm Origin khi gửi POST; cầu stdio, tunnel và script trên máy thì không.
  if (request.headers.origin !== undefined && !LOCAL_ORIGIN.test(request.headers.origin)) return response.status(403).json({ jsonrpc: "2.0", error: { code: -32000, message: "Origin not allowed." }, id: null });
  const explicitTransport=headerValue(request.headers["x-nhd-transport"]);
  const userAgent=(headerValue(request.headers["user-agent"])||"").toLowerCase();
  const kind:HarnessTransport=explicitTransport==="stdio-proxy"?"stdio-proxy":userAgent.includes("tunnel-client")?"openai-secure-tunnel":"local-http";
  return handleMcpRequest(request,response,kind);
});

function localOnly(request: Request, response: Response, next: NextFunction) {
  if (!isLocalHost(request)) return response.status(404).end();
  next();
}
app.use("/api", localOnly);

// Root changes are owner-only via localhost dashboard; no MCP tool exists for this.
app.get("/api/roots", (_request, response) => {
  response.json({ roots: config.roots, drives: listFixedDrives(), defaults: defaultConfiguredRoots() });
});
app.put("/api/roots", (request, response) => {
  const origin = request.headers.origin;
  if (origin && !["http://127.0.0.1:" + config.port, "http://localhost:" + config.port].includes(origin))
    return response.status(403).json({ error: "Từ chối: Origin không phải dashboard trên máy này." });
  if (!request.is("application/json"))
    return response.status(415).json({ error: "Yêu cầu Content-Type: application/json." });
  try {
    const next = validateRoots(request.body?.roots);
    // Persist before changing live shared state; splice preserves references captured by services.
    saveConfig({ ...config, roots: next });
    config.roots.splice(0, config.roots.length, ...next);
    setConfiguredRoots(config.roots);
    files.refreshRootsWatchers();
    store.audit("config", "roots_updated", { count: config.roots.length, roots: config.roots });
    return response.json({ ok: true, roots: config.roots });
  } catch (error) {
    return response.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// Code-only mode is an owner switch: localhost dashboard only, no MCP tool changes it.
const codeOnlyStatus = () => ({
  enabled: config.codeOnly?.enabled === true, active: codeOnlyActive(config),
  exposedTools: [...codeOnlyExposed(config.codeOnly)], exemptClients: config.codeOnly?.exemptClients ?? DEFAULT_CODE_ONLY.exemptClients,
});
app.get("/api/code-only", (_request, response) => response.json(codeOnlyStatus()));
app.put("/api/code-only", (request, response) => {
  const origin = request.headers.origin;
  if (origin && !["http://127.0.0.1:" + config.port, "http://localhost:" + config.port].includes(origin))
    return response.status(403).json({ error: "Từ chối: Origin không phải dashboard trên máy này." });
  if (!request.is("application/json"))
    return response.status(415).json({ error: "Yêu cầu Content-Type: application/json." });
  if (typeof request.body?.enabled !== "boolean")
    return response.status(400).json({ error: "enabled phải là true hoặc false." });
  try {
    const next = { ...DEFAULT_CODE_ONLY, ...config.codeOnly, enabled: request.body.enabled };
    saveConfig({ ...config, codeOnly: next });
    config.codeOnly = next;
    store.audit("config", "code_only_updated", { enabled: next.enabled });
    return response.json(codeOnlyStatus());
  } catch (error) {
    return response.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// The mode selector is independent from the SBCE worker: Mode 2 must work even when
// the worker is unavailable or disabled. This endpoint remains localhost-only.
function brainModeApiGuard(request: Request, response: Response): boolean {
  const origin = request.headers.origin;
  if (origin && !["http://127.0.0.1:" + config.port, "http://localhost:" + config.port].includes(origin)) {
    response.status(403).json({ error: "BRAIN_MODE_ORIGIN_DENIED" });
    return false;
  }
  return true;
}
app.get("/api/brain-mode", async (request, response) => {
  if (!brainModeApiGuard(request, response)) return;
  const file = brainModeFile(process.env);
  response.json({
    mode: readBrainMode(file),
    modeNumber: readBrainMode(file) === "harness" ? 1 : readBrainMode(file) === "self" ? 2 : 3,
    scope: "shared-core-runtime",
    file,
    override: process.env.NHD_BRAIN_ONLY === "0",
  });
});

app.post("/api/brain-mode", async (request, response) => {
  if (!brainModeApiGuard(request, response)) return;
  if (request.body?.confirmed !== true) return response.status(400).json({ error: "BRAIN_MODE_CONFIRMATION_REQUIRED" });
  const mode = request.body?.mode;
  if (mode !== "harness" && mode !== "self" && mode !== "direct") {
    return response.status(400).json({ error: "BRAIN_MODE_INVALID" });
  }
  try {
    const before = readBrainMode(brainModeFile(process.env));
    const result = writeBrainMode(mode, brainModeFile(process.env));
    const verified = readBrainMode(brainModeFile(process.env)) === mode;
    if (!verified) throw new Error("BRAIN_MODE_VERIFY_FAILED");
    store.audit("brain_mode", "dashboard_set", { before, mode, verified });
    response.json({ ...result, verified, scope: "shared-core-runtime" });
  } catch {
    response.status(500).json({ error: "BRAIN_MODE_WRITE_FAILED" });
  }
});
app.get("/api/sbce/status", async (_request,response) => response.json({...await sbceExecutor.status(), modeSource:sbceModeResolved.source}));
function sbceLocalGuard(request: Request, response: Response): boolean {
  const origin=request.headers.origin;
  if(origin && !["http://127.0.0.1:"+config.port,"http://localhost:"+config.port].includes(origin)){response.status(403).json({error:"SBCE_ORIGIN_DENIED"});return false;}
  if(config.emergencyStop){response.status(409).json({error:"SBCE_EMERGENCY_STOP"});return false;}
  if(sbceExecutor.mode==="off"){response.status(409).json({error:"SBCE_DISABLED"});return false;}
  return true;
}
// P1 calibration (local-only): list models the key can use; one fixed tiny probe call per request.
app.get("/api/sbce/models", async(request,response) => {
  if(!sbceLocalGuard(request,response))return;
  try { response.json(await sbceExecutor.request("GET","/admin/models",undefined,20000)); }
  catch(error) { response.status(503).json({error:error instanceof Error?error.message:"SBCE_MODELS_FAILED"}); }
});
app.post("/api/sbce/probe", async(request,response) => {
  if(!sbceLocalGuard(request,response))return;
  const catalogId=String(request.body?.catalog_id??"");
  if(!/^[a-zA-Z0-9_.-]{2,100}$/.test(catalogId))return response.status(400).json({error:"SBCE_PROBE_ID_INVALID"});
  try { response.json(await sbceExecutor.request("POST","/admin/probe",{catalog_id:catalogId},27000)); }
  catch(error) { response.status(503).json({error:error instanceof Error?error.message:"SBCE_PROBE_FAILED"}); }
});
// 0.24.29 SBCE board: jobs, cost, writer/judge models, checks, draft preview, owner review.
function sbceReadGuard(request: Request, response: Response): boolean {
  const origin=request.headers.origin;
  if(origin && !["http://127.0.0.1:"+config.port,"http://localhost:"+config.port].includes(origin)){response.status(403).json({error:"SBCE_ORIGIN_DENIED"});return false;}
  if(sbceExecutor.mode==="off"){response.status(409).json({error:"SBCE_DISABLED"});return false;}
  return true;
}
const SBCE_JOB_ID=/^job-[a-f0-9-]{8,64}$/;
app.get("/api/sbce/admin", async(request,response) => {
  if(!sbceReadGuard(request,response))return;
  try { response.json(await sbceExecutor.request("GET","/admin",undefined,8000)); }
  catch(error) { response.status(503).json({error:error instanceof Error?error.message:"SBCE_ADMIN_FAILED"}); }
});
// 0.24.34 model benchmark (local owner only). Spends real HHTECH credit, capped by budget_vnd (default 15000, max 30000).
app.post("/api/sbce/bench/start", async(request,response) => {
  if(!sbceLocalGuard(request,response))return;
  const body=request.body??{};
  const payload={model_ids:body.model_ids,task_ids:body.task_ids,runs:body.runs,budget_vnd:body.budget_vnd,concurrency:body.concurrency};
  try { const result=await sbceExecutor.request("POST","/admin/bench/start",payload,20000); store.audit("sbce","bench_start",{runId:result?.run_id,planned:result?.planned_calls,budgetVnd:payload.budget_vnd??15000}); response.json(result); }
  catch(error) { response.status(409).json({error:error instanceof Error?error.message:"SBCE_BENCH_FAILED"}); }
});
app.get("/api/sbce/bench/status", async(request,response) => {
  if(!sbceReadGuard(request,response))return;
  const runId=request.query.run_id===undefined?undefined:String(request.query.run_id);
  if(runId!==undefined&&!/^bench-[0-9TZ-]{10,40}$/.test(runId))return response.status(400).json({error:"SBCE_BENCH_RUN_ID_INVALID"});
  try { response.json(await sbceExecutor.request("POST","/admin/bench/status",runId?{run_id:runId}:{},8000)); }
  catch(error) { response.status(503).json({error:error instanceof Error?error.message:"SBCE_BENCH_STATUS_FAILED"}); }
});
app.get("/api/sbce/bench/list", async(request,response) => {
  if(!sbceReadGuard(request,response))return;
  try { response.json(await sbceExecutor.request("POST","/admin/bench/list",{},8000)); }
  catch(error) { response.status(503).json({error:error instanceof Error?error.message:"SBCE_BENCH_LIST_FAILED"}); }
});
// Checklist board: name each job's owning task run (one MCP chat/task) so parallel chats can be told apart.
function sbceTaskLookup(jobs:unknown):Record<string,{objective:string;root:string|null;state:string;updatedAt:string}>{
  const ids=[...new Set((Array.isArray(jobs)?jobs:[]).map((j:any)=>String(j?.owner??"")).filter(id=>id&&id.length<=256))].slice(0,100);
  const out:Record<string,{objective:string;root:string|null;state:string;updatedAt:string}>={};
  if(!ids.length)return out;
  try{
    const query=store.db.prepare("SELECT id,objective,root,state,updated_at FROM agent_runs WHERE id=?");
    for(const id of ids){const row=query.get(id) as any;if(row)out[id]={objective:String(row.objective??"").slice(0,300),root:row.root??null,state:String(row.state??""),updatedAt:String(row.updated_at??"")};}
  }catch{}
  return out;
}
app.get("/api/sbce/jobs", async(request,response) => {
  if(!sbceReadGuard(request,response))return;
  const limit=Math.max(1,Math.min(Number(request.query.limit??50)||50,100));
  try { const board=await sbceExecutor.request("GET","/admin/jobs?limit="+limit,undefined,8000); response.json({...board,tasks:sbceTaskLookup(board?.jobs)}); }
  catch(error) { response.status(503).json({error:error instanceof Error?error.message:"SBCE_JOBS_FAILED"}); }
});
app.get("/api/sbce/jobs/:id", async(request,response) => {
  if(!sbceReadGuard(request,response))return;
  const id=String(request.params.id);
  if(!SBCE_JOB_ID.test(id))return response.status(400).json({error:"SBCE_JOB_ID_INVALID"});
  try { response.json(await sbceExecutor.request("GET","/admin/jobs/"+id,undefined,8000)); }
  catch(error) { response.status(409).json({error:error instanceof Error?error.message:"SBCE_JOB_FAILED"}); }
});
app.post("/api/sbce/jobs/:id/review", async(request,response) => {
  if(!sbceLocalGuard(request,response))return;
  const id=String(request.params.id);
  if(!SBCE_JOB_ID.test(id))return response.status(400).json({error:"SBCE_JOB_ID_INVALID"});
  if(request.body?.confirmed!==true)return response.status(400).json({error:"Owner confirmation required."});
  const decision=String(request.body?.decision??"");
  if(decision!=="accept"&&decision!=="reject")return response.status(400).json({error:"SBCE_DECISION_INVALID"});
  const note=String(request.body?.note??"").slice(0,1000);
  try {
    const result=await sbceExecutor.request("POST","/admin/jobs/"+id+"/review",{decision,note},8000);
    store.audit("sbce","dashboard_review",{jobId:id,decision,status:result?.status});
    response.json(result);
  } catch(error) { response.status(409).json({error:error instanceof Error?error.message:"SBCE_REVIEW_FAILED"}); }
});
app.post("/api/sbce/secret", async(request,response) => {
  const origin=request.headers.origin;
  if(origin && !["http://127.0.0.1:"+config.port,"http://localhost:"+config.port].includes(origin))return response.status(403).json({error:"SBCE_ORIGIN_DENIED"});
  if(config.emergencyStop)return response.status(409).json({error:"SBCE_EMERGENCY_STOP"});
  if(sbceExecutor.mode==="off")return response.status(409).json({error:"SBCE_DISABLED"});
  const key=String(request.body?.key??"");
  if(key.length<12||key.length>300)return response.status(400).json({error:"SBCE_INVALID_KEY"});
  try { const saved=await sbceExecutor.request("POST","/session-key",{key});response.json(saved); }
  catch(error) { response.status(503).json({error:error instanceof Error?error.message:"SBCE_VAULT_WRITE_FAILED"}); }
});
app.get("/api/health/live", (_request, response) => response.json({ ok:true, service:"ChatGPT Workstation MCP Bridge", version:VERSION, instanceId:config.instanceId, port:config.port, runtime:runtimeLifecycle.status(), at:new Date().toISOString() }));
app.get("/api/health/fast", (_request, response) => response.json(healthSnapshot.snapshot()));
app.get("/api/harnesses", (_request, response) => response.json({ ...harnessConnections.status(), modern: modernSeen() }));
app.post("/api/health/fast/refresh", async (_request, response) => { try { response.json(await healthSnapshot.refresh()); } catch(error){ response.status(503).json({ error:error instanceof Error ? error.message : String(error), snapshot:healthSnapshot.snapshot() }); } });
app.get("/api/health", async (_request, response) => {
  const [officeStatus, screenStatus, desktopStatus, browserStatus, pdfStatus] = await Promise.all([
    office.status(),
    screen.status(),
    desktop.status(),
    browser.status(),
    pdf.status(),
  ]);
  response.json({
    service: "ChatGPT Workstation MCP Bridge",
    version: VERSION,
    runtimeIdentity: runtimeIdentity.identity(),
    runtime: runtimeLifecycle.status(),
    instanceId: config.instanceId,
    root: config.roots,
    intakeRoots: config.intakeRoots,
    port: config.port,
    writeEnabled: config.writeEnabled,
    terminalEnabled: config.terminalEnabled,
    skillsEnabled: config.skillsEnabled,
    screenEnabled: config.screenEnabled,
    desktopEnabled: config.desktopEnabled,
    browserEnabled: config.browserEnabled,
    visualDesktopEnabled: config.visualDesktopEnabled,
    intakeEnabled: config.intakeEnabled,
    ocrEnabled: config.ocrEnabled,
    skills: skills.validate(),
    emergencyStop: config.emergencyStop,
    index: { ...store.stats(), incremental: files.watchStatus() },
    tasks: taskRuns.stats(),
    plans: plans.stats(),
    context: workspaceMemory.stats(),
    tunnel: tunnel.status(),
    openAiTunnel: openAiTunnel.status(),
    office: officeStatus,
    screen: screenStatus,
    desktop: desktopStatus,
    browser: browserStatus,
    cocCoc: cocCocBridge.status(),
    intake: intake.status(),
    pdf: pdfStatus,
    video: video.status(),
    localAi: localIntelligence.status(),
    executionLanes: executionLanes.status(isolatedAgent.status()),
    isolatedAgent: isolatedAgent.status(),
    backgroundTurbo: backgroundTurbo.status(),
    governor: governor.status(),
    resultTelemetry: resultTelemetry.status(),
    resultPayloadGateway: resultPayloadGateway.status(),
    connections: harnessConnections.status(),
    clientMcpGuard: inspectCodexMcpConfig({ knownEndpoints:[harnessConnections.status().localIngress.mcpUrl, tunnel.status().mcpUrl, openAiTunnel.status().targetUrl] }),
  });
});
app.get("/api/execution-lanes/status", (_request, response) => response.json(executionLanes.status(isolatedAgent.status())));
app.get("/api/background-turbo/status", (_request, response) => response.json({ ...backgroundTurbo.status(), warmShells: terminal.warmShellStatus() }));
app.get("/api/isolated-agent/status", (_request, response) => response.json(isolatedAgent.status()));
app.post("/api/isolated-agent/start", async (request, response) => { try { if (config.emergencyStop) return response.status(409).json({ error:"Emergency Stop is active." }); response.json(await isolatedAgent.start({ memoryMb: request.body?.memoryMb, timeoutMs: request.body?.timeoutMs })); } catch(error){ response.status(409).json({ error:error instanceof Error ? error.message : String(error) }); } });
app.post("/api/isolated-agent/stop", async (_request, response) => { try { response.json(await isolatedAgent.stop()); } catch(error){ response.status(409).json({ error:error instanceof Error ? error.message : String(error) }); } });
app.get("/api/coc-coc-bridge/status", (_request, response) => response.json(cocCocBridge.status()));
app.get("/api/coc-coc-bridge/tabs", (request, response) => {
  try { response.json({ tabs: cocCocBridge.listTabs(request.query.browser ? String(request.query.browser) : undefined) }); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/coc-coc-bridge/browsers", (_request, response) => response.json({ browsers: cocCocBridge.listBrowsers(), defaultBrowser: cocCocBridge.status().defaultBrowser }));
app.post("/api/coc-coc-bridge/default-browser", (request, response) => {
  try { response.json(cocCocBridge.setDefaultBrowser(request.body?.browser ? String(request.body.browser) : null)); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/coc-coc-bridge/pulse", (request, response) => {
  try { response.json(cocCocBridge.pulse((request.body ?? {}) as Record<string, unknown>)); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
// Inventory and long-poll use the same localhost bridge as pulse/result.
// Reject simple cross-origin form requests, which must never consume queued work.
function cocCocPushRequest(request: Request, response: Response) {
  const origin = request.headers.origin;
  if (!request.is("application/json") || (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))) {
    response.status(403).json({ error: "Cốc Cốc push bridge requires extension JSON requests." });
    return false;
  }
  return true;
}
app.post("/api/coc-coc-bridge/sync-tabs", (request, response) => {
  if (!cocCocPushRequest(request, response)) return;
  try { response.json(cocCocBridge.syncTabs((request.body ?? {}) as Record<string, unknown>)); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/coc-coc-bridge/next", async (request, response) => {
  if (!cocCocPushRequest(request, response)) return;
  try { response.json(await cocCocBridge.nextCommands((request.body ?? {}) as Record<string, unknown>)); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/coc-coc-bridge/result", (request, response) => {
  try { response.json(cocCocBridge.resolveResult((request.body ?? {}) as Record<string, unknown>)); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/coc-coc-bridge/tab-closed", (request, response) => {
  try { response.json(cocCocBridge.closeNativeTab(request.body?.tabId, (request.body ?? {}) as Record<string, unknown>)); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/chat-health/sensor-smoke/open", async (request, response) => {
  try { response.json(await cocCocBridge.openChatHealthSmoke(String(request.body?.url ?? "https://chatgpt.com/"), request.body?.browser ? String(request.body.browser) : undefined)); }
  catch(error){ response.status(400).json({error:error instanceof Error ? error.message : String(error)}); }
});
app.post("/api/chat-health/sensor-smoke/close", async (request, response) => {
  try { response.json(await cocCocBridge.closeChatHealthSmoke(Number(request.body?.tabId))); }
  catch(error){ response.status(400).json({error:error instanceof Error ? error.message : String(error)}); }
});
app.get("/api/chat-health", (_request, response) => response.json(chatHealth.status()));
app.get("/api/chat-health/tabs", (request, response) => {
  try { response.json(chatHealth.listTabs(String(request.query.includeArchived ?? "") === "1")); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/video-queue", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try { response.json(await readVideoQueue(config.videoQueueDir)); }
  catch { response.status(503).json({ error: "Không đọc được hàng đợi video" }); }
});
app.get("/api/automation", async (_request, response) => {
  response.set("Cache-Control", "no-store");
  try { response.json(await readAutomation(config)); }
  catch { response.status(503).json({ error: "Không đọc được nhịp của các script" }); }
});
app.get("/api/code-run/tokens", (request, response) => {
  response.set("Cache-Control", "no-store");
  const hours = request.query.hours ?? "24";
  if (hours !== "24" && hours !== "168") return response.status(400).json({ error: "hours phải là 24 hoặc 168" });
  response.json(tokenUsage(hours === "24" ? 24 : 168, config.tokenStages));
});

app.get("/api/code-run/tokens/claude", usageHandler("claude"));
app.get("/api/code-run/tokens/codex", usageHandler("codex"));

app.get("/api/code-run/runs", (_request, response) => {
  response.set("Cache-Control", "no-store").json({ runs: codeRunMonitor.list() });
});
app.get("/api/code-run/runs/:id", (request, response) => {
  const run = codeRunMonitor.get(request.params.id);
  response.set("Cache-Control", "no-store");
  if (!run) response.status(404).json({ error: "Không tìm thấy lần chạy." });
  else response.json({ run });
});
app.get("/api/code-run/stream", (_request, response) => {
  response.status(200);
  response.setHeader("Content-Type", "text/event-stream");
  response.setHeader("Cache-Control", "no-cache, no-transform");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  response.flushHeaders?.();
  const send = (event: string, data: unknown) => {
    try { response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }
    catch { response.destroy(); }
  };
  const initial = codeRunMonitor.list();
  const pending = new Map<string, { timer: NodeJS.Timeout; latest: typeof initial[number] }>();
  const unsubscribe = codeRunMonitor.subscribe(run => {
    const queued = pending.get(run.id);
    if (run.status !== "running") {
      clearTimeout(queued?.timer);
      pending.delete(run.id);
      send("run", { run });
    } else if (queued) {
      queued.latest = run;
    } else {
      const timer = setTimeout(() => {
        const latest = pending.get(run.id)?.latest;
        pending.delete(run.id);
        if (latest) send("run", { run: latest });
      }, 100);
      pending.set(run.id, { timer, latest: run });
    }
  });
  const keepAlive = setInterval(() => {
    try { response.write(": keepalive\n\n"); } catch { response.destroy(); }
  }, 15000);
  response.on("close", () => {
    unsubscribe();
    clearInterval(keepAlive);
    for (const { timer } of pending.values()) clearTimeout(timer);
  });
  send("ready", { runs: initial });
});
app.get("/api/chat-health/stream", (request, response) => {
  response.status(200);
  response.setHeader("Content-Type", "text/event-stream");
  response.setHeader("Cache-Control", "no-cache, no-transform");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  response.flushHeaders?.();
  chatHealthStreams.add(response);
  const initial = JSON.stringify({
    type: "ready",
    tab: null,
    overview: chatHealth.listTabs(false).overview,
    settings: chatHealth.settings(),
    at: new Date().toISOString()
  });
  response.write(`event: telemetry\ndata: ${initial}\n\n`);
  const keepAlive = setInterval(() => {
    try { response.write(": keepalive\n\n"); } catch {}
  }, 15000);
  response.on("close", () => {
    clearInterval(keepAlive);
    chatHealthStreams.delete(response);
  });
});
app.get("/api/chat-health/tabs/:tabKey", (request, response) => {
  try {
    const tab = chatHealth.getTab(String(request.params.tabKey));
    if (!tab) return response.status(404).json({ error: "Chat tab not found." });
    response.json(tab);
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/chat-health/tabs/:tabKey/history", (request, response) => {
  try { response.json(chatHealth.history(String(request.params.tabKey), Number(request.query.limit ?? 180))); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/chat-health/history", (request, response) => {
  try { response.json(chatHealth.history(String(request.query.tabKey ?? "") || undefined, Number(request.query.limit ?? 180))); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/chat-health/settings", (_request, response) => response.json(chatHealth.settings()));
app.patch("/api/chat-health/settings", (request, response) => {
  try {
    const settings = chatHealth.updateSettings((request.body ?? {}) as Record<string, unknown>);
    store.audit("chat_health", "settings_updated", settings);
    broadcastChatHealth();
    response.json(settings);
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/benchmarks/response-speed/sample", (request, response) => {
  if (!isLocalHost(request)) return response.status(403).json({ error: "Localhost only." });
  const origin = String(request.headers.origin ?? "");
  if (origin && !/^chrome-extension:\/\/[a-z]{32}$/i.test(origin)) return response.status(403).json({ error: "Extension origin required." });
  try { return response.json(responseSpeed.save((request.body ?? {}) as Record<string, unknown>)); }
  catch (error) { return response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/benchmarks/response-speed/summary", (request, response) => {
  if (!isLocalHost(request)) return response.status(403).json({ error: "Localhost only." });
  return response.json(responseSpeed.summary());
});
app.get("/api/benchmarks/response-speed/recent", (request, response) => {
  if (!isLocalHost(request)) return response.status(403).json({ error: "Localhost only." });
  return response.json({ samples: responseSpeed.recent(Number(request.query.limit ?? 10)) });
});
app.get("/api/benchmarks/response-speed/export.csv", (request, response) => {
  if (!isLocalHost(request)) return response.status(403).json({ error: "Localhost only." });
  response.type("text/csv; charset=utf-8");
  response.setHeader("Content-Disposition", "attachment; filename=nhd-chatgpt-plus-speed.csv");
  return response.send(responseSpeed.exportCsv());
});
app.post("/api/chat-health/report", (request, response) => {
  try {
    const reportInput = (request.body ?? {}) as Record<string, unknown>;
    let result = chatHealth.report(reportInput);
    let chatJournal: Record<string, unknown> | null = null;
    const journalEligible = reportInput.chatFocused === true || reportInput.journalFlushComplete === true;
    if (journalEligible && Array.isArray(reportInput.visibleMessages)) {
      try {
        chatJournal = workspaceMemory.ingestChatSnapshot(
          result.conversationId,
          reportInput.visibleMessages as Array<{ key?: string; ordinal?: number; role: string; content: string }>,
          { pageTitle: result.pageTitle, url: result.url, source: reportInput.journalFlushComplete === true ? "chat_health_full_flush" : "chat_health_delta", focused: true },
        ) as Record<string, unknown>;
      } catch (journalError) {
        chatJournal = { stored: false, reason: journalError instanceof Error ? journalError.message : String(journalError) };
        store.audit("project_chat_journal", "ingest_failed", { conversationId: result.conversationId, error: String(chatJournal.reason ?? "unknown") });
      }
    }
    if (result.automation.due && reportInput.journalFlushComplete !== true) {
      broadcastChatHealth(result);
      return response.json({ ...result, chatJournal, flushRequested: true, flushReason: "Full visible-message journal flush is required before automatic handoff checkpoint." });
    }
    if (result.automation.due) {
      try {
        const prior = workspaceMemory.bootstrap(undefined, { maxChars: 6_000, recentLimit: 4, activate: true }) as any;
        const previous = prior?.checkpoint?.sequence
          ? ` Previous workspace checkpoint #${prior.checkpoint.sequence} remains the source of semantic work context.`
          : " No previous workspace checkpoint was available.";
        const tabLabel = result.pageTitle || result.conversationId || result.tabKey;
        const checkpoint = workspaceMemory.checkpoint(undefined, {
          kind: "operational",
          summary: `Automatic Chat Health handoff marker for tab "${tabLabel}" (${result.tabKey}). Performance crossed the configured threshold with score ${result.score}/100 (${result.level}), FPS ${result.fps ?? "n/a"}, heap ${result.heapMb ?? "n/a"} MB, DOM ${result.domNodes ?? "n/a"}, long tasks ${result.longTasksPerMin ?? "n/a"}/min.${previous}${chatJournal?.stored ? " Focused visible user/assistant messages were persisted in the project chat journal." : " No focused project-bound chat snapshot was persisted in this report."}`,
          nextAction: "Open a fresh ChatGPT chat and use context_bootstrap; resume from handoff.text and the latest semantic checkpoint.",
          objective: "Operational handoff only; do not replace the project's semantic objective.",
        });
        result = chatHealth.markAutoCheckpoint(result, checkpoint.sequence);
        store.audit("chat_health", "auto_checkpoint", { tabKey: result.tabKey, tabId: result.tabId, conversationId: result.conversationId, score: result.score, level: result.level, checkpointSequence: checkpoint.sequence });
      } catch (checkpointError) {
        const message = checkpointError instanceof Error ? checkpointError.message : String(checkpointError);
        store.audit("chat_health", "auto_checkpoint_failed", { tabKey: result.tabKey, conversationId: result.conversationId, error: message });
        result = { ...result, automation: { ...result.automation, due: false, reason: `Auto-checkpoint failed: ${message}` } };
      }
    }
    broadcastChatHealth(result);
    response.json({ ...result, chatJournal, flushRequested: false });
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});
app.post("/api/chat-health/tabs/:tabKey/handoff/ack", (request, response) => {
  try { response.json(chatHealth.acknowledgeHandoff(String(request.params.tabKey))); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/chat-health/tabs/:tabKey/archive", (request, response) => {
  try {
    const result = chatHealth.archiveTab(String(request.params.tabKey));
    store.audit("chat_health", "tab_archived", result);
    response.json(result);
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/chat-health/handoff/ack", (request, response) => {
  try { response.json(chatHealth.acknowledgeHandoff(String(request.body?.tabKey ?? "") || undefined)); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/tools", async (_request, response) => {
  const tools = getWorkstationToolInventory(dashboardMcp, config);
  const [desktopStatus, browserStatus, pdfStatus] = await Promise.all([desktop.status(), browser.status(), pdf.status()]);
  const videoStatus = video.status();
  const availableIntakeRoots = intake.status().availableRoots;
  for (const tool of tools) {
    if (tool.group === "Desktop" && !/^desktop_(?:look|act)$/.test(tool.name) && tool.enabled && !desktopStatus.companion) Object.assign(tool, { enabled: false, status: "disabled", reason: "Desktop Companion chÃƒÆ’Ã¢â‚¬Â Ãƒâ€šÃ‚Â°a kÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚ÂºÃƒâ€šÃ‚Â¿t nÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»ÃƒÂ¢Ã¢â€šÂ¬Ã‹Å“i trong phiÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Âªn Windows hiÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¡n tÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚ÂºÃƒâ€šÃ‚Â¡i." });
    if (tool.group === "Browser" && tool.enabled && !browserStatus.executable) Object.assign(tool, { enabled: false, status: "disabled", reason: "KhÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â´ng tÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¬m thÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚ÂºÃƒâ€šÃ‚Â¥y Chromium browser ÃƒÆ’Ã¢â‚¬Å¾ÃƒÂ¢Ã¢â€šÂ¬Ã‹Å“ÃƒÆ’Ã¢â‚¬Â Ãƒâ€šÃ‚Â°ÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»Ãƒâ€šÃ‚Â£c hÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â trÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»Ãƒâ€šÃ‚Â£." });
    if (tool.group === "Intake" && tool.enabled && availableIntakeRoots === 0) Object.assign(tool, { enabled: false, status: "disabled", reason: "KhÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â´ng cÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â³ thÃƒÆ’Ã¢â‚¬Â Ãƒâ€šÃ‚Â° mÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»Ãƒâ€šÃ‚Â¥c intake nÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â o khÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚ÂºÃƒâ€šÃ‚Â£ dÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»Ãƒâ€šÃ‚Â¥ng." });
    if (tool.group === "Video" && tool.enabled && !videoStatus.available) Object.assign(tool, { enabled: false, status: "disabled", reason: "Video Intelligence requires FFmpeg and ffprobe." });
    else if (tool.group === "Video" && tool.enabled && !videoStatus.localAsr) Object.assign(tool, { status: "partial", reason: "Video/caption/keyframe analysis works; local speech transcription is unavailable." });
    if (tool.name === "pdf_document" && tool.enabled) {
      const worker = pdfStatus.worker as Record<string, unknown>;
      if (!worker.render) Object.assign(tool, { status: "partial", reason: "ÃƒÆ’Ã¢â‚¬Å¾Ãƒâ€šÃ‚ÂÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»Ãƒâ€šÃ‚Âc/search PDF hoÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚ÂºÃƒâ€šÃ‚Â¡t ÃƒÆ’Ã¢â‚¬Å¾ÃƒÂ¢Ã¢â€šÂ¬Ã‹Å“ÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ng; page rendering chÃƒÆ’Ã¢â‚¬Â Ãƒâ€šÃ‚Â°a cÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â³ worker." });
      else if (config.ocrEnabled && !worker.ocr) Object.assign(tool, { status: "partial", reason: "ÃƒÆ’Ã¢â‚¬Å¾Ãƒâ€šÃ‚ÂÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»Ãƒâ€šÃ‚Âc/search/render PDF hoÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚ÂºÃƒâ€šÃ‚Â¡t ÃƒÆ’Ã¢â‚¬Å¾ÃƒÂ¢Ã¢â€šÂ¬Ã‹Å“ÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚Â»ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ng; OCR chÃƒÆ’Ã¢â‚¬Â Ãƒâ€šÃ‚Â°a cÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â³ Tesseract hoÃƒÆ’Ã‚Â¡Ãƒâ€šÃ‚ÂºÃƒâ€šÃ‚Â·c language data." });
    }
  }
  response.json({ version: VERSION, total: tools.length, enabled: tools.filter((tool) => tool.enabled).length, disabled: tools.filter((tool) => !tool.enabled).length, partial: tools.filter((tool) => tool.status === "partial").length, tools });
});
app.get("/api/plans", (request, response) => {
  try {
    const root = typeof request.query.root === "string" && request.query.root ? request.query.root : undefined;
    const taskRunId = typeof request.query.task_run_id === "string" && request.query.task_run_id ? request.query.task_run_id : undefined;
    const state = typeof request.query.state === "string" && request.query.state ? request.query.state as any : undefined;
    response.json({ stats: plans.stats(), plans: plans.list({ root, taskRunId, state, limit: Number(request.query.limit ?? 50) }) });
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/plans/:id", (request, response) => { try { response.json(plans.get(String(request.params.id))); } catch (error) { response.status(404).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.post("/api/plans", (request, response) => { try { response.json(plans.create({ kind: request.body?.kind, title: String(request.body?.title ?? ""), objective: request.body?.objective == null ? undefined : String(request.body.objective), root: request.body?.root == null ? undefined : String(request.body.root), taskRunId: request.body?.task_run_id == null ? undefined : String(request.body.task_run_id), phases: Array.isArray(request.body?.phases) ? request.body.phases : [] })); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.post("/api/plans/:id/action", (request, response) => {
  try {
    const planId = String(request.params.id); const action = String(request.body?.action ?? ""); const phase = String(request.body?.phase_key ?? "");
    if (action === "start") return response.json(plans.start(planId));
    if (action === "pause") return response.json(plans.pause(planId, request.body?.note));
    if (action === "resume") return response.json(plans.resume(planId));
    if (action === "verify_phase") return response.json(plans.verifyPhase(planId, phase, { summary: request.body?.summary, receiptId: request.body?.receipt_id }));
    if (action === "block_phase") return response.json(plans.blockPhase(planId, phase, String(request.body?.note ?? "Blocked.")));
    if (action === "fail_phase") return response.json(plans.failPhase(planId, phase, String(request.body?.note ?? "Phase failed.")));
    if (action === "retry_phase") return response.json(plans.retryPhase(planId, phase, request.body?.note));
    if (action === "cancel") return response.json(plans.cancel(planId, request.body?.note));
    throw new Error("Unsupported plan action.");
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/projects", (request, response) => {
  try {
    const limit = Math.max(1, Math.min(Number(request.query.limit ?? 100), 200));
    const recent = workspaceMemory.recentProjects(limit);
    const runs = taskRuns.list(undefined, 200);
    const planRows = plans.list({ limit: 200 });
    const terminalStates = new Set(["completed", "failed", "cancelled", "expired"]);
    const enriched = recent.map((project) => {
      const projectRuns = runs.filter((run) => String(run.root ?? "").toLowerCase() === String(project.root).toLowerCase());
      const activeTask = projectRuns.find((run) => !terminalStates.has(String(run.state))) ?? null;
      const lastTask = projectRuns[0] ?? null;
      const projectPlans = planRows.filter((plan) => String(plan.root ?? "").toLowerCase() === String(project.root).toLowerCase());
      const activePlan = projectPlans.find((plan) => ["running","blocked","paused","planned"].includes(plan.state)) ?? null;
      const lastPlan = projectPlans[0] ?? null;
      return {
        ...project,
        activeTask: activeTask ? { id: activeTask.id, state: activeTask.state, objective: activeTask.objective, updatedAt: activeTask.updatedAt } : null,
        lastTask: lastTask ? { id: lastTask.id, state: lastTask.state, objective: lastTask.objective, updatedAt: lastTask.updatedAt } : null,
        activePlan: activePlan ? { id: activePlan.id, state: activePlan.state, title: activePlan.title, percent: activePlan.percent, currentPhase: activePlan.currentPhase, nextPhase: activePlan.nextPhase, updatedAt: activePlan.updatedAt } : null,
        lastPlan: lastPlan ? { id: lastPlan.id, state: lastPlan.state, title: lastPlan.title, percent: lastPlan.percent, updatedAt: lastPlan.updatedAt } : null,
      };
    });
    response.json({ projectWorkspaceRoot: config.projectWorkspaceRoot, activeProjectRoot: workspaceMemory.stats().activeProjectRoot, projects: enriched });
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.get("/api/projects/status", (request, response) => { try { response.json(projects.status(String(request.query.root ?? config.roots[0]))); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.get("/api/projects/daily-progress", (request, response) => { try { const root = String(request.query.root ?? workspaceMemory.stats().activeProjectRoot ?? ""); const date = typeof request.query.date === "string" ? request.query.date : undefined; response.json(workspaceMemory.dailyProgress(root || undefined, date)); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.put("/api/projects/daily-progress", (request, response) => { try { const root = String(request.body?.root ?? workspaceMemory.stats().activeProjectRoot ?? ""); response.json(workspaceMemory.setDailyPlan(root || undefined, { date: request.body?.date, title: String(request.body?.title ?? ""), note: request.body?.note == null ? undefined : String(request.body.note), items: Array.isArray(request.body?.items) ? request.body.items : [] })); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.patch("/api/projects/daily-progress", (request, response) => { try { const root = String(request.body?.root ?? workspaceMemory.stats().activeProjectRoot ?? ""); response.json(workspaceMemory.updateDailyProgress(root || undefined, request.body?.date, Array.isArray(request.body?.updates) ? request.body.updates : [], request.body?.note == null ? undefined : String(request.body.note))); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.get("/api/long-memory", async (_request, response) => { await longMemory.refresh(true); response.json({ ...longMemory.options, ...longMemory.status() }); });
app.get("/api/activity", (_request, response) => response.json({ events: store.recentAudit(200) }));
app.get("/api/config", (_request, response) => {
  const { companionSecret: _omittedCompanionSecret, peer, ...dashboardConfig } = config;
  response.json({ ...dashboardConfig, ...(peer ? { peer: shownPeer(peer) } : {}) });
});
app.patch("/api/config", (request, response) => {
  for (const key of ["writeEnabled", "terminalEnabled", "skillsEnabled", "screenEnabled", "desktopEnabled", "browserEnabled", "visualDesktopEnabled", "intakeEnabled", "ocrEnabled", "openAiSecureTunnelEnabled"] as const) if (typeof request.body?.[key] === "boolean") config[key] = request.body[key];
  // v0.24.79: live switch for the context diet; takes effect on the next tool call, no restart.
  if (request.body?.contextDiet && typeof request.body.contextDiet === "object" && !Array.isArray(request.body.contextDiet)) config.contextDiet = resolveContextDiet({ ...(config.contextDiet ?? {}), ...request.body.contextDiet });
  // v0.43.0: which files are long-term memory, and the switch back to the old recall; takes effect on the next call.
  if (request.body?.longMemory && typeof request.body.longMemory === "object" && !Array.isArray(request.body.longMemory)) config.longMemory = resolveLongMemory({ ...(config.longMemory ?? {}), ...request.body.longMemory });
  // v0.24.82: live switch for the composer draft guard (mode off|block, hosts, sendCheck).
  if (request.body?.composerDraftGuard && typeof request.body.composerDraftGuard === "object" && !Array.isArray(request.body.composerDraftGuard)) config.composerDraftGuard = resolveComposerDraftGuard({ ...(config.composerDraftGuard ?? {}), ...request.body.composerDraftGuard });
  // v0.41.0: how each AI platform is answered (text or JSON, wait time, SSE); takes effect on the next call.
  if (request.body?.clientProfile && typeof request.body.clientProfile === "object" && !Array.isArray(request.body.clientProfile)) config.clientProfile = mergeClientProfile(config.clientProfile, request.body.clientProfile);
  if (request.body?.accessMode && typeof request.body.accessMode === "object" && !Array.isArray(request.body.accessMode)) {
    const from = resolveAccessMode(config.accessMode);
    const to = resolveAccessMode({ ...from, ...request.body.accessMode });
    config.accessMode = to;
    if (from.mode !== to.mode || from.credentialGuard !== to.credentialGuard) store.audit("access_mode", "updated", { from, to });
  }
  if (Array.isArray(request.body?.intakeRoots)) config.intakeRoots = request.body.intakeRoots.map(String).filter(Boolean).slice(0, 20);
  if (typeof request.body?.projectWorkspaceRoot === "string" && request.body.projectWorkspaceRoot.trim()) config.projectWorkspaceRoot = files.resolvePath(request.body.projectWorkspaceRoot.trim());
  // v0.30.0: where the browser profile names live (an ordinary file the AIs may edit).
  if (typeof request.body?.browserProfileAliasesPath === "string") config.browserProfileAliasesPath = request.body.browserProfileAliasesPath.trim() ? resolve(request.body.browserProfileAliasesPath.trim()) : "";
  // v0.45.0: where the shared Harness error log lives; takes effect on the next call.
  // v0.46.1: which computer this is (kind, note); shown to every AI, takes effect on the next call.
  if (request.body?.machine && typeof request.body.machine === "object" && !Array.isArray(request.body.machine)) config.machine = resolveMachine({ ...(config.machine ?? {}), ...request.body.machine });
  // v0.48.0: the user's other computer (url, connector, secret, name?, drop?, guard?); null unpairs. Takes effect on the next call.
  if (request.body?.peer === null) config.peer = undefined;
  else if (request.body?.peer && typeof request.body.peer === "object") config.peer = resolvePeer(request.body.peer, config.peer) ?? config.peer;
  // v0.47.0: how many PowerShell processes wait ready (warmShell.spare, 0 = off); takes effect at once.
  if (request.body?.warmShell && typeof request.body.warmShell === "object" && !Array.isArray(request.body.warmShell)) config.warmShell = resolveWarmShell({ ...(config.warmShell ?? {}), ...request.body.warmShell });
  terminal.refreshWarmShells();
  if (typeof request.body?.errorLogPath === "string") config.errorLogPath = request.body.errorLogPath.trim() ? files.resolvePath(request.body.errorLogPath.trim()) : "";
  if (typeof request.body?.openAiSecureTunnelProfile === "string" && request.body.openAiSecureTunnelProfile.trim()) config.openAiSecureTunnelProfile = request.body.openAiSecureTunnelProfile.trim().slice(0,120);
  if (typeof request.body?.openAiTunnelClientPath === "string" && request.body.openAiTunnelClientPath.trim()) config.openAiTunnelClientPath = resolve(request.body.openAiTunnelClientPath.trim());
  saveConfig(config);
  store.audit("config", "updated", { writeEnabled: config.writeEnabled, terminalEnabled: config.terminalEnabled, skillsEnabled: config.skillsEnabled, screenEnabled: config.screenEnabled, desktopEnabled: config.desktopEnabled, browserEnabled: config.browserEnabled, visualDesktopEnabled: config.visualDesktopEnabled, intakeEnabled: config.intakeEnabled, ocrEnabled: config.ocrEnabled, intakeRootCount: config.intakeRoots.length });
  response.json({ ok: true });
});
app.get("/api/user-seat", async (_request, response) => { if (userSeat.paired) await userSeat.find(0); response.json({ ...userSeat.status(), brief: await userSeat.brief() }); });
app.get("/api/skills", (_request, response) => response.json({ enabled: config.skillsEnabled, skills: skills.list("", undefined, true), validation: skills.validate() }));
app.patch("/api/skills/:id", (request, response) => {
  try {
    const skill = skills.setEnabled(String(request.params.id), request.body?.enabled !== false);
    fastSkillValidation = skills.validate();
    saveConfig(config);
    store.audit("skill_config", "updated", { id: skill.id, enabled: skill.enabled });
    response.json({ skill });
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});
app.post("/api/emergency", async (request, response) => {
  config.emergencyStop = request.body?.enabled !== false;
  terminal.refreshWarmShells();
  if (config.emergencyStop) {
    config.tunnelEnabled = false;
    config.openAiSecureTunnelEnabled = false;
    await tunnel.stop();
    await openAiTunnel.stop();
    terminalSessions.emergencyStop();
    sbceExecutor.stop();
    taskRuns.pauseForEmergencyStop("Emergency Stop enabled by owner.");
  } else {
    terminalSessions.clearEmergencyStop();
  }
  saveConfig(config);
  store.audit("emergency_stop", config.emergencyStop ? "enabled" : "disabled", {});
  response.json({ emergencyStop: config.emergencyStop });
});
app.post("/api/index", async (request, response) => { try { response.json(await files.index(String(request.body?.root ?? config.roots[0]), Number(request.body?.maxFiles ?? 20000))); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.post("/api/search", (request, response) => response.json({ hits: files.search(String(request.body?.query ?? ""), Number(request.body?.limit ?? 30)) }));
app.get("/api/terminal/running", (_request, response) => response.json({ runs: terminal.listRunning() }));
app.get("/api/screen/sources", async (_request, response) => { try { response.json(await screen.list()); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.get("/api/desktop/windows", async (_request, response) => { try { response.json(await desktop.windows()); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.get("/api/intake/recent", (_request, response) => { try { response.json({ files: intake.listRecent({ limit: 30 }) }); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });
app.get("/api/pdf/status", async (_request, response) => { try { response.json(await pdf.status()); } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : String(error) }); } });

app.get("/api/setup/status", (_request,response) => response.json({version:VERSION,cloudflare:firstRunCloudflare.status(),openAiTunnel:openAiTunnel.status(),localMcpUrl:"http://127.0.0.1:"+config.localHarnessPort+"/mcp"}));
app.post("/api/setup/cloudflare/plan", (request,response) => { try {response.json(cloudflareSetupPlan({domain:String(request.body?.domain??""),subdomain:String(request.body?.subdomain??"mcp")}));}catch(error){response.status(400).json({error:error instanceof Error?error.message:String(error)});} });
app.post("/api/setup/cloudflare/login", (_request,response) => {try {response.json(firstRunCloudflare.login());}catch(error){response.status(503).json({error:error instanceof Error?error.message:String(error)});} });
app.post("/api/setup/cloudflare/provision", async(request,response) => {
  try {
    const result=await firstRunCloudflare.provision({
      domain:String(request.body?.domain??""),
      subdomain:String(request.body?.subdomain??"mcp"),
      confirmed:request.body?.confirmed===true
    });
    store.audit("first_run","cloudflare_provisioned",{hostname:result.hostname,tunnelId:result.tunnelId});
    let startRequested=false;
    let startError:string|null=null;
    try {
      config.tunnelEnabled=true;
      saveConfig(config);
      await tunnel.start(true); // Supervisor reloads saved Cloudflare config on /start.
      startRequested=true;
    } catch(error) {
      config.tunnelEnabled=false;
      saveConfig(config);
      startError=error instanceof Error?error.message:String(error);
      store.audit("first_run","cloudflare_start_degraded",{hostname:result.hostname,error:startError});
    }
    response.json({...result,startRequested,startError,
      next:startRequested?"Tunnel đã nhận lệnh bật; kiểm tra HTTPS/OAuth rồi thêm NHD vào ChatGPT."
        :"Tunnel và DNS đã tạo nhưng chưa bật được. Sử dụng Bật lại tunnel, KHÔNG tạo lại tunnel."});
  } catch(error) { response.status(409).json({error:error instanceof Error?error.message:String(error)}); }
});
app.get("/api/setup/cloudflare/verify", async(_request,response) => response.json(await firstRunCloudflare.verify()));
app.post("/api/setup/complete", (request,response) => {if(request.body?.confirmed!==true)return response.status(400).json({error:"Owner confirmation required."});const stamp={version:VERSION,confirmedByOwner:true,at:new Date().toISOString()};writeFileSync(resolve(config.dataDir,"setup-complete.json"),JSON.stringify(stamp,null,2),{encoding:"utf8",mode:0o600});store.audit("first_run","owner_setup_acknowledged",{version:VERSION});response.json({ok:true});});
app.get("/api/openai-tunnel/status", (_request, response) => response.json(openAiTunnel.status()));
app.post("/api/openai-tunnel/doctor", async (_request, response) => { try { response.json(await openAiTunnel.doctor()); } catch(error){ response.status(503).json({ error:error instanceof Error?error.message:String(error), tunnel:openAiTunnel.status() }); } });
app.post("/api/openai-tunnel/start", async (_request, response) => {
  if (config.emergencyStop) return response.status(409).json({ error:"Emergency stop is enabled." });
  try { const status=await openAiTunnel.start(); config.openAiSecureTunnelEnabled=true; saveConfig(config); response.json(status); }
  catch(error){ config.openAiSecureTunnelEnabled=false; saveConfig(config); response.status(503).json({ error:error instanceof Error?error.message:String(error), tunnel:openAiTunnel.status() }); }
});
app.post("/api/openai-tunnel/stop", async (_request, response) => { config.openAiSecureTunnelEnabled=false; saveConfig(config); response.json(await openAiTunnel.stop()); });
app.post("/api/tunnel/start", async (_request, response) => {
  if (config.emergencyStop) return response.status(409).json({ error: "Emergency stop is enabled." });
  config.tunnelEnabled = true;
  saveConfig(config);
  try { response.json(await tunnel.start()); }
  catch (error) { response.status(503).json({ error: error instanceof Error ? error.message : String(error), tunnel: tunnel.status() }); }
});
app.post("/api/tunnel/stop", async (_request, response) => {
  config.tunnelEnabled = false;
  saveConfig(config);
  response.json(await tunnel.stop());
});
app.post("/api/oauth/rotate", (_request, response) => { store.db.prepare("UPDATE oauth_tokens SET revoked=1").run(); config.pairingCode = Math.random().toString(16).slice(2, 10).toUpperCase(); saveConfig(config); response.json({ pairingCode: config.pairingCode }); });

app.use(localOnly, express.static(resolve(process.cwd(), "dashboard")));
app.use((request, response) => { if (!isLocalHost(request)) return response.status(404).end(); response.sendFile(resolve(process.cwd(), "dashboard", "index.html")); });

/** 0.41.0: cloudflared giữ kết nối rảnh 90 giây để dùng lại, còn Node mặc định đóng sau 5 giây. Harness đang bận thì lượt gọi mới nằm chờ trên kết nối vừa hết hạn, bị đóng theo và AI chỉ thấy "Bad Gateway". */
const KEEP_ALIVE_MS = 95_000;
let listenerOwned = false;
let localHarnessServer: ReturnType<typeof localMcpApp.listen> | null = null;

function startLocalHarnessListener() {
  if (!config.localHarnessEnabled || localHarnessServer) { harnessConnections.setLocalIngress({ enabled:config.localHarnessEnabled, port:config.localHarnessPort, listening:Boolean(localHarnessServer) }); return; }
  const candidate=localMcpApp.listen(config.localHarnessPort,"127.0.0.1");
  candidate.keepAliveTimeout=KEEP_ALIVE_MS;
  candidate.once("listening",()=>{ localHarnessServer=candidate; harnessConnections.setLocalIngress({ enabled:true, port:config.localHarnessPort, listening:true, lastError:null, startedAt:new Date().toISOString() }); store.audit("harness","local_ingress_started",{host:"127.0.0.1",port:config.localHarnessPort,model:"multi-harness-single-core-v1"}); console.log(`NHD MCP local harness listening at http://127.0.0.1:${config.localHarnessPort}/mcp`); });
  candidate.once("error",(error:NodeJS.ErrnoException)=>{ if(localHarnessServer===candidate)localHarnessServer=null; const message=error?.message||String(error); harnessConnections.setLocalIngress({ enabled:true, port:config.localHarnessPort, listening:false, lastError:message, startedAt:null }); store.audit("harness","local_ingress_degraded",{port:config.localHarnessPort,code:error?.code??null,error:message}); });
}

const failListenerStartup = (error: unknown) => {
  if (listenerOwned) return;
  const message = error instanceof Error ? error.message : String(error);
  try { store.audit("runtime", "listener_bind_failed", { error: message }); } catch {}
  runtimeLifecycle.markExit("listener-bind-failed");
  console.error(`ChatGPT Workstation MCP Bridge failed to bind http://${config.host}:${config.port}: ${message}`);
  process.exit(1);
};

// v0.24.57: EADDRINUSE thường là tiến trình cũ chưa kịp nhả cổng sau restart; thử lại vài lần trước khi thoát.
const BIND_RETRY_LIMIT = 4;
const BIND_RETRY_DELAY_MS = 1500;
let bindRetries = 0;
let bindRetryPending = false;
const onListening = () => {
  listenerOwned = true;
  if(!config.emergencyStop)try { sbceExecutor.start(); } catch (error) { store.audit("sbce", "startup_degraded", { error: error instanceof Error ? error.message : String(error) }); }
  httpServer.off("error", onBindError);
  console.log(`ChatGPT Workstation MCP Bridge listening at http://${config.host}:${config.port}`);
  startLocalHarnessListener();
  if(config.openAiSecureTunnelEnabled) void openAiTunnel.ensureStarted().catch((error)=>store.audit("openai_secure_tunnel","startup_degraded",{error:error instanceof Error?error.message:String(error)}));
  const recoveredTaskRuns = taskRuns.recoverAfterRestart();
  if (recoveredTaskRuns > 0) store.audit("task_runtime", "restart_recovery", { recovered: recoveredTaskRuns });
  try { files.startWatch(config.projectWorkspaceRoot); }
  catch (watchError) { store.audit("index_watch_start", "degraded", { root: config.projectWorkspaceRoot, error: watchError instanceof Error ? watchError.message : String(watchError) }); }
  // v0.29.0: chỉ mục tệp vừa lưu chạy nền (NHD_RECENT_FILES=off để tắt; NHD_RECENT_ROOTS="a;b" để đổi nơi theo dõi).
  if (process.env.NHD_RECENT_FILES !== "off") {
    try { startRecentFiles(config.dataDir, (process.env.NHD_RECENT_ROOTS ?? "").split(";").map((x) => x.trim()).filter(Boolean)); }
    catch (error) { store.audit("recent_files", "start_failed", { error: error instanceof Error ? error.message : String(error) }); }
  }
  store.audit("runtime", "started", runtimeLifecycle.status());
  // 0.41.3: nạp sẵn pdf.js. Để tới tệp PDF đầu tiên mới nạp thì mọi AI đang gọi đứng chờ vài giây.
  setTimeout(() => void warmPdfJs().catch((error) => store.audit("pdf_js_warm", "failure", { error: String(error).slice(0, 300) })), 60_000).unref();
  if (config.tunnelEnabled && !config.emergencyStop) void tunnel.start().catch((error) => store.audit("tunnel_supervisor", "start_failed", { error: error instanceof Error ? error.message : String(error) }));
};
const onBindError = (error: unknown) => {
  if (listenerOwned || bindRetryPending) return;
  if ((error as NodeJS.ErrnoException)?.code === "EADDRINUSE" && bindRetries < BIND_RETRY_LIMIT) {
    bindRetries += 1;
    bindRetryPending = true;
    try { store.audit("runtime", "listener_bind_retry", { attempt: bindRetries, port: config.port }); } catch {}
    setTimeout(() => { bindRetryPending = false; httpServer.listen(config.port, config.host); }, BIND_RETRY_DELAY_MS);
    return;
  }
  failListenerStartup(error);
};
// Không truyền callback vào listen(): mỗi lần listen() lại sẽ cộng thêm một listener "listening" và onListening chạy nhiều lần.
const httpServer = app.listen(config.port, config.host);
httpServer.keepAliveTimeout = KEEP_ALIVE_MS;
httpServer.once("listening", onListening);
httpServer.on("error", onBindError);

const stopBackendOnly = (reason: "SIGINT" | "SIGTERM") => {
  runtimeLifecycle.markExit(reason);
  files.stopWatch();
  browser.stop();
  desktopApps.stop();
  try { localHarnessServer?.close(); } catch {}
  harnessConnections.setLocalIngress({ listening:false, startedAt:null });
  sbceExecutor.stop();
  // Intentionally preserve the external Cloudflare tunnel supervisor across backend restarts.
  tunnel.close();
  openAiTunnel.close();
  try { governor.close(); } catch {}
  process.exit(0);
};
process.on("SIGINT", () => stopBackendOnly("SIGINT"));
process.on("SIGTERM", () => stopBackendOnly("SIGTERM"));





