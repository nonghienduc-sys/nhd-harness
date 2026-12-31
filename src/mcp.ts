import { SERVER_INSTRUCTIONS_FOR } from "./server-instructions.js";
import { assertPaymentTool } from "./payment-policy.js";
import { ContextHandshakeService, buildContextHeader, prependText, shapeToolOutput, formatForClient, omitAdvertisedSchema } from "./output-shaping.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { catalogueTool, toolCatalogCore, toolCatalogMode } from "./tool-catalog.js";
import { rememberMcpClient, getMcpClient } from "./mcp-client-identity.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolve } from "node:path";
import { FileService } from "./files.js";
import { TerminalService } from "./terminal.js";
import { OfficeService, OfficeLiveApplication, OfficeLiveOperation } from "./office.js";
import { Store } from "./db.js";
import { AppConfig } from "./config.js";
import { SkillCategory, SkillService } from "./skills.js";
import { ScreenService } from "./screen.js";
import { ProjectService, DECISION_STATUSES } from "./project.js";
import { ContentBlock, DocumentService } from "./document.js";
import { VERSION } from "./version.js";
import { DesktopService } from "./desktop.js";
import { IntakeService } from "./intake.js";
import { PdfService } from "./pdf.js";
import { DesktopIntakeWorkflow } from "./desktop-intake.js";
import { remembersLogs } from "./long-memory.js";
import { BrowserService, BrowserWaitCondition } from "./browser.js";
import { WorkstationRouter, capabilitiesFromRuntime, TaskIntent } from "./router.js";
import { TerminalSessionCoordinator } from "./terminal-session-coordinator.js";
import { TerminalSessionView } from "./terminal-session.js";
import { BrowserOrchestrator, BrowserClickCondition } from "./browser-orchestrator.js";
import { TaskRunManager, TaskRunState } from "./task-runtime.js";
import { WorkspaceContextService } from "./workspace-memory.js";
import { captureOfficeVisualReview } from "./office-live-visual.js";
import { VideoService, VideoMode } from "./video.js";
import { CocCocBridgeService } from "./coc-coc-bridge.js";
import { LocalIntelligenceService } from "./local-intelligence.js";
import { ToolGovernorService } from "./tool-governor.js";
import { ExecutionLaneService } from "./execution-lanes.js";
import { IsolatedAgentService } from "./isolated-agent.js";
import { BackgroundTurboService } from "./background-turbo.js";
import { RuntimeIdentityService } from "./runtime-identity.js";
import { HealthSnapshotService } from "./health-snapshot.js";
import { PlanStateService, type PlanState } from "./plan-state.js";
import type { WorkstationRuntime } from "./workstation-runtime.js";
import { getWorkstationToolInventory } from "./capability-registry.js";
export type { ToolInventoryItem } from "./capability-registry.js";
export { getWorkstationToolInventory };
import { registerCatalogDescribeTool, registerExecutionPlatformTools, registerExecutionTerminalTools } from "./mcp-registries/execution-tools.js";
import { registerDocumentTemplateTools } from "./mcp-registries/document-template-tools.js";
import { validationIssuesFromOutput } from "./mcp-validation-audit.js";
import { registerFilesTools, registerProjectDocumentTools } from "./mcp-registries/files-tools.js";
import { ProjectRagService } from "./project-rag.js";
import { registerProjectRagTools } from "./mcp-registries/project-rag-tools.js";
import { registerContextTools } from "./mcp-registries/context-tools.js";
import { registerOfficeTools } from "./mcp-registries/office-tools.js";
import { browserConditionArgs, registerBrowserTools } from "./mcp-registries/browser-tools.js";
import { registerMediaTools } from "./mcp-registries/media-tools.js";
import { UnifiedExecutionPlanner } from "./execution-planner.js";
import { SelfEvolutionEngine } from "./self-evolution.js";
import { registerSelfEvolutionTools } from "./mcp-registries/self-evolution-tools.js";
import { registerDelegationTools } from "./mcp-registries/delegation-tools.js";
import { registerBrainKitTools } from "./mcp-registries/brain-kit-tools.js";
import { isCodeRunInnerExtra, markCodeRunInnerExtra } from "./code-run.js";
import { registerCodeJobTool, registerCodeRunTool, type CodeRunWiring } from "./mcp-registries/code-run-tools.js";
import { registerCodeModeTools } from "./mcp-registries/code-mode-tools.js";
import { isOpenAccess } from "./access-mode.js";
import { answerMsFor, clientFamily, readsText, replyLimit, rulesInDescription } from "./client-profile.js";
import { resultSaver, textOutput } from "./client-reply.js";
import { digestHealth } from "./health-digest.js";
import { tipOnce } from "./code-run-hints.js";
import { registerDocTools } from "./mcp-registries/doc-tools.js";
import { registerDeviceTools } from "./mcp-registries/device-tools.js";
import { registerWebTools } from "./mcp-registries/web-tools.js";
import { registerKeToanTools } from "./mcp-registries/ke-toan-tools.js";
import { machineLead } from "./machine.js";
import { codeOnlyActive, codeOnlyDenial, codeOnlyExposed, codeOnlyTools } from "./code-only.js";
import { registerLessonTools } from "./mcp-registries/lesson-tools.js";
import { registerPlaybookTools } from "./mcp-registries/playbook-tools.js";
import { ResultPayloadGatewayService } from "./result-payload-gateway.js";
import { respellToolArgs } from "./code-run-args.js";
import { makeChannelProbe, writeChannelProbeLog, writePayloadLedger } from "./payload-ledger.js";
import { TOOL_FACADES, buildFacade, facadeOwnedNames, hideToolsFromList, toolFacadesEnabled, type CapturedTool } from "./tool-facades.js";
import { brainOnlyAllows, brainOnlyDenied, brainSelfDenied, isBrainOnlyActive, isDelegationBlocked,
  isBrainDetached, brainDetachedAllows, brainDetachedDenied } from "./brain-only.js";

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const preview = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const destructive = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;
const reversibleMutation = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const navigation = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const webRead = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;
const webNavigation = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

function result(value: unknown) {
  return { structuredContent: value as Record<string, unknown>, content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

function failure(error: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
}

function resultWithImages(value: any) {
  const single = value?.image ? [value.image] : [];
  const many = Array.isArray(value?.images) ? value.images : [];
  const images = [...single, ...many].filter((item) => item?.data && item?.mimeType);
  const structured = { ...value } as Record<string, unknown>;
  if (value?.image) { const { data: _data, ...meta } = value.image; structured.image = meta; }
  if (Array.isArray(value?.images)) structured.images = value.images.map(({ data: _data, ...meta }: any) => meta);
  return {
    structuredContent: structured,
    content: [
      { type: "text" as const, text: JSON.stringify(structured) },
      ...images.map((item: any) => ({ type: "image" as const, data: item.data, mimeType: item.mimeType }))
    ]
  };
}

function publicTerminalSession(session: TerminalSessionView) {
  const { env, ...rest } = session;
  return { ...rest, environmentNames: Object.keys(env).sort() };
}

// v0.24.14: bắt tay ngữ cảnh dùng chung giữa các request (server stateless).
let sharedContextHandshake: ContextHandshakeService | null = null;

export type McpRequestContext = { connectionKey?: string | null; clientIdentityKey?: string | null; agent?: string | null; brainOnly?: boolean; /** Lượt gọi tool của client này được trả lời qua luồng SSE. */ streaming?: boolean; /** Thời gian chờ do chính client khai. */ answerMs?: number; /** Client nhận kết quả việc dài qua MCP tasks (mcp-modern.ts). */ onTask?: (jobId: string) => void; /** Tên client nằm ngay trong yêu cầu này (bản giao thức 2026-07-28), khỏi tra sổ dùng chung. */ client?: { name: string; version: string } | null };

export function createWorkstationMcp(runtimeContext: WorkstationRuntime, requestContext: McpRequestContext = {}) {
  const {
    config, store, files, terminal, office, skills, screen, projects, documents, desktop, intake, pdf, desktopIntake,
    browser, terminalSessions, taskRuns, workspaceMemory, video, cocCocBridge, localIntelligence, executionLanes,
    isolatedAgent, backgroundTurbo, healthSnapshot, planState, governor: sharedGovernor, resultTelemetry,
    resultPayloadGateway: sharedResultPayloadGateway,
  } = runtimeContext;
  // Modes 1 and 3 already restrict the tool set and must keep harness_mode reachable.
  const codeOnlyNow = (clientName?: string | null) => codeOnlyActive(config, clientName) && !isBrainOnlyActive() && !isBrainDetached();
  const opener = (requestContext.client ?? getMcpClient(requestContext.clientIdentityKey ?? null))?.name ?? requestContext.agent;
  const server = new McpServer({ name: "chatgpt-workstation-bridge", version: VERSION },
    codeOnlyNow(opener) && rulesInDescription(opener) ? {} : { instructions: SERVER_INSTRUCTIONS_FOR(config, codeOnlyNow(opener)) });
  const workstationRouter = new WorkstationRouter();
  const runtimeIdentity = new RuntimeIdentityService();
  const localAi = localIntelligence ?? new LocalIntelligenceService();
  const governor = sharedGovernor ?? new ToolGovernorService({
    dataDir: config.dataDir,
    workspaceMemory,
    inventoryProvider: () => getWorkstationToolInventory(server, config),
    lifecycle: "mcp-instance-fallback-v1",
  });
  const executionPlanner = new UnifiedExecutionPlanner({ router: workstationRouter, governor, executionLanes, isolatedAgent });
  const resultPayloadGateway = sharedResultPayloadGateway ?? new ResultPayloadGatewayService({
    // v0.24.9: bật mặc định; đặt NHD_RESULT_PAYLOAD_GATEWAY=0 để tắt.
    enabled: process.env.NHD_RESULT_PAYLOAD_GATEWAY !== "0",
    thresholdChars: Number(process.env.NHD_RESULT_PAYLOAD_THRESHOLD) || 16_000,
    safeTools: ["pdf_document", "context_recall", "office_read", "workstation_health_fast", "video_understand", "video_context", "document_context", "project_rag_query", "fs_list", "fs_search"],
    artifactRoot: resolve(config.projectWorkspaceRoot ?? config.roots?.[0] ?? process.cwd(), ".harness-artifacts", "result-payloads"),
  });
  const selfEvolution = config.dataDir && skills?.root ? new SelfEvolutionEngine({ dataDir: config.dataDir, skillsRoot: skills.root }) : null;
  const rawRegisterTool = server.registerTool.bind(server) as any;
  const facadesOn = toolFacadesEnabled();
  const facadeOwned = facadesOn ? facadeOwnedNames() : new Set<string>();
  const capturedTools = new Map<string, CapturedTool>();
  (server as any).registerTool = (name: string, definition: any, handler: any) => {
    const wrapped = async (...args: any[]) => {
      const inner = isCodeRunInnerExtra(args[1]);
      const ts = new Date().toISOString();
      const callStarted = performance.now();
      const identityKey = requestContext.clientIdentityKey ?? null;
      const localClient = server.server.getClientVersion();
      if (identityKey && localClient) rememberMcpClient(identityKey, localClient);
      const client = localClient ?? requestContext.client ?? getMcpClient(identityKey);
      const callInfo = () => ({ ts, tool: name, ms: performance.now() - callStarted, client, args: args[0] });
      const run = async () => {
        try { assertPaymentTool(name, args[0]); } catch (error) { return failure(error); }
        if (isBrainOnlyActive() && !brainOnlyAllows(name)) return brainOnlyDenied(name);
        if (isBrainDetached() && !brainDetachedAllows(name)) return brainDetachedDenied(name);
        if (name === "delegate_task" && isDelegationBlocked()) {
          const action = args[0] && typeof args[0] === "object" ? (args[0] as Record<string, unknown>).action : undefined;
          if (action === "submit" || action === "run") return brainSelfDenied(name);
        }
        const started = performance.now();
        const rawInput = args[0] && typeof args[0] === "object" ? args[0] as Record<string, unknown> : null;
        const taskRunId = typeof rawInput?.task_run_id === "string" && rawInput.task_run_id.trim()
          ? rawInput.task_run_id.trim()
          : typeof rawInput?.taskRunId === "string" && rawInput.taskRunId.trim()
            ? rawInput.taskRunId.trim()
            : null;
        const lane = rawInput?.lane === "isolated" || name.startsWith("isolated_") ? "isolated" : "background";
        const invokeHandler = () => taskRunId && typeof store?.withTaskContext === "function"
          ? store.withTaskContext(taskRunId, () => handler(...args), lane)
          : handler(...args);
        if (name === "channel_probe") {
          const rawOutput = await governor.intercept(name, args[0], definition?.annotations, invokeHandler);
          if ((rawOutput as any)?.structuredContent?.probe === "nhd-channel-probe-v1") {
            writeChannelProbeLog(config.dataDir, callInfo(), rawOutput as ReturnType<typeof makeChannelProbe>);
          }
          resultTelemetry?.observe(name, rawOutput, performance.now() - started, args[0]);
          return rawOutput;
        }
        const output = shapeToolOutput(name, args[0], await governor.intercept(name, args[0], definition?.annotations, invokeHandler));
        try { selfEvolution?.observeToolFailure(name, output, taskRunId); } catch { /* Metadata telemetry never breaks a work action. */ }
        const telemetryEntry = resultTelemetry?.observe(name, output, performance.now() - started, args[0]);
        // v0.24.46: lượt gọi từ bên trong code_run nhận output gốc (không nén payload, không chèn context header);
        // code_run tự giới hạn kết quả trả về model.
        if (isCodeRunInnerExtra(args[1])) return output;
        // v0.24.78: when the declared client identity is unknown, fall back to the transport agent label
        // (harness id or user-agent) so per-client output shaping still applies.
        const clientName = client?.name ?? (typeof requestContext.agent === "string" && requestContext.agent ? requestContext.agent : undefined);
        const gatewayDecision = resultPayloadGateway.process(name, output, args[0], definition?.annotations);
        resultTelemetry?.recordGatewayDecision(telemetryEntry?.spanId, gatewayDecision);
        let finalOutput: unknown = gatewayDecision.output;
        if (name.startsWith("workstation_health") && clientFamily(clientName)) finalOutput = digestHealth(output);
        const connectionKey = requestContext.connectionKey ?? null;
        const agent = requestContext.agent ?? "unknown-client";
        if (connectionKey && workspaceMemory) {
          try {
            sharedContextHandshake ??= new ContextHandshakeService((who) => buildContextHeader((workspaceMemory as any).bootstrap(undefined, { maxChars: 6000, recentLimit: 1, activate: false, mode: "progressive" }), who, undefined, remembersLogs(config) ? Date.now() - 3 * 86_400_000 : 0));
            if (name === "context_bootstrap") sharedContextHandshake.markSeen(connectionKey);
            else {
              const header = sharedContextHandshake.take(connectionKey, agent);
              if (header) { finalOutput = prependText(finalOutput, header); (workspaceMemory as any).recordAgentEvent?.(agent, "agent_connected", `${agent} connected; first tool ${name}`, { tool: name }); }
            }
            if (["context_checkpoint", "task_run_checkpoint", "task_run_step"].includes(name)) (workspaceMemory as any).recordAgentEvent?.(agent, "agent_action", `${agent}: ${name}`, { tool: name, taskRunId });
          } catch { /* Context handshake is best-effort and never breaks a tool call. */ }
        }
        if (finalOutput == null) return finalOutput;
        if (readsText(config.clientProfile, clientName)) return textOutput(finalOutput, name, replyLimit(clientName), resultSaver(config, files));
        return formatForClient(name, finalOutput, clientName, config.structuredOnlyClients ?? []);
      };
      try {
        const output = await run();
        if (!inner) writePayloadLedger(config.dataDir, callInfo(), output);
        return output;
      } catch (error) {
        if (!inner) writePayloadLedger(config.dataDir, { ...callInfo(), threw: true }, null);
        throw error;
      }
    };
    capturedTools.set(name, { definition, handler: wrapped });
    // v0.24.15: tên do facade chiếm sẽ được đăng ký lại dưới dạng facade (op mặc định = tool cũ).
    if (facadeOwned.has(name)) return undefined;
    return rawRegisterTool(name, definition, wrapped);
  };

  const runtimeCapabilities = async () => {
    const [officeStatus, browserStatus, desktopStatus, pdfStatus] = await Promise.all([office.status(), browser?.status() ?? Promise.resolve({ executable: null }), desktop.status(), pdf.status()]);
    const cocCocStatus = cocCocBridge?.status() ?? { connected: false, connectedTabs: 0 };
    const isolatedStatus = isolatedAgent?.status() ?? { online: false };
    return capabilitiesFromRuntime({
      writeEnabled: config.writeEnabled, terminalEnabled: config.terminalEnabled, screenEnabled: config.screenEnabled, desktopEnabled: config.desktopEnabled, browserEnabled: config.browserEnabled, visualDesktopEnabled: config.visualDesktopEnabled, intakeEnabled: config.intakeEnabled, emergencyStop: config.emergencyStop,
      office: { companion: Boolean(officeStatus.companion), word: Boolean(officeStatus.word), excel: Boolean(officeStatus.excel), powerpoint: Boolean(officeStatus.powerpoint), outlook: Boolean(officeStatus.outlook) },
      browser: { executable: browserStatus.executable ? String(browserStatus.executable) : null, cocCocConnected: Boolean((cocCocStatus as any).connected), cocCocTabs: Number((cocCocStatus as any).connectedTabs ?? 0), isolatedBrowser: Boolean((isolatedStatus as any).online) },
      desktop: { companion: Boolean(desktopStatus.companion) },
      intake: { availableRoots: intake.status().availableRoots },
      pdf: { nativeTextExtraction: Boolean(pdfStatus.nativeTextExtraction) },
    });
  };

  const currentClientName = () => {
    const localClient = server.server.getClientVersion();
    return (localClient ?? requestContext.client ?? getMcpClient(requestContext.clientIdentityKey ?? null))?.name
      ?? (typeof requestContext.agent === "string" && requestContext.agent ? requestContext.agent : undefined);
  };
  // v0.24.44: code_run gọi tool khác qua đường gọi bình thường (gắn muộn, sau khi có originalCall).
  let codeRunInnerCall: ((name: string, args: Record<string, unknown>, extra: any) => Promise<any>) | null = null;
  const codeRunWiring: CodeRunWiring = {
    clientName: () => currentClientName(),
    readsText: () => readsText(config.clientProfile, currentClientName()),
    answerMs: () => answerMsFor(config.clientProfile, currentClientName(), requestContext.streaming === true, requestContext.answerMs),
    onTask: requestContext.onTask,
    listTools: async () => getFullTools ? getFullTools() : [],
    innerCall: (name, args, extra) => { if (!codeRunInnerCall) throw new Error("code_run chưa sẵn sàng"); return codeRunInnerCall(name, args, extra); },
    audit: (detail) => store.audit?.("code_run", detail.ok ? "ok" : "error", detail),
  };
  const projectRag = new ProjectRagService(config, files, pdf);
  const registryContext = { server, runtime: runtimeContext, governor, runtimeIdentity, localAi, workstationRouter, executionPlanner, runtimeCapabilities, resultPayloadGateway, projectRag, connectionKey: requestContext.connectionKey ?? null };
  registerExecutionPlatformTools(registryContext);
  registerFilesTools(registryContext);
  registerDocumentTemplateTools(registryContext);
  registerProjectRagTools(registryContext);
  if (config.knowledgeLocalDir) registerBrainKitTools(registryContext);
  if (config.knowledgeLocalDir) registerLessonTools(registryContext, selfEvolution);
  if (config.knowledgeLocalDir) registerPlaybookTools(registryContext);
  registerExecutionTerminalTools(registryContext);
  registerCodeModeTools(registryContext, codeRunWiring);
  registerDocTools(registryContext);
  registerDeviceTools(registryContext);
  registerContextTools(registryContext);
  registerOfficeTools(registryContext);
  registerBrowserTools(registryContext);
  registerMediaTools(registryContext);
  registerProjectDocumentTools(registryContext);
  if (runtimeContext.sbceExecutor) registerDelegationTools(registryContext, runtimeContext.sbceExecutor);
  if (selfEvolution) registerSelfEvolutionTools(registryContext, selfEvolution);
  if (process.env.NHD_CODE_RUN !== "0") { registerCodeRunTool(registryContext, codeRunWiring); registerCodeJobTool(registryContext, codeRunWiring); }
  registerWebTools(registryContext, codeRunWiring);
  registerKeToanTools(registryContext);

  // The catalogue is fixed for this MCP instance. Descriptions always use the
  // SDK-generated FULL schemas (including facade schemas) as the source of truth.
  let getFullTools: (() => Promise<any[]>) | null = null;
  registerCatalogDescribeTool(server, async () => getFullTools ? getFullTools() : [], (tool, found) =>
    store.audit?.("tool_describe", found ? "ok" : "error", { tool, found }), () => codeRunWiring.readsText?.() ? { open: isOpenAccess(config) } : null);

  if (facadesOn) {
    const hidden = new Set<string>();
    for (const spec of TOOL_FACADES) {
      const facade = buildFacade(spec, capturedTools, config);
      if (!facade) {
        // Too few members present: restore a captured owned name as a plain tool.
        const own = capturedTools.get(spec.name);
        if (facadeOwned.has(spec.name) && own) rawRegisterTool(spec.name, own.definition, own.handler);
        continue;
      }
      rawRegisterTool(facade.name, facade.definition, facade.handler);
      for (const op of facade.ops) if (spec.members[op] !== spec.name) hidden.add(spec.members[op]);
    }
    hideToolsFromList(server, hidden);
    (server as any)._nhdHiddenTools = hidden;
  }

  // Preserve the SDK's schema construction and Zod validation. The full
  // representation is canonical and shared by tools/list and tool_describe.
  const protocol = server.server as any;
  const originalList = protocol._requestHandlers?.get("tools/list");
  const originalCall = protocol._requestHandlers?.get("tools/call");
  const coreTools = toolCatalogCore(config.toolCatalog);
  const catalogActive = () => toolCatalogMode(config.toolCatalog, currentClientName()) === "catalog";
  if (typeof originalList === "function") {
    getFullTools = async () => {
      const listed = await originalList({ method: "tools/list", params: {} }, {});
      return listed.tools.map(omitAdvertisedSchema);
    };
    protocol.setRequestHandler(ListToolsRequestSchema, async (request: any, extra: any) => {
      const listed = await originalList(request, extra);
      const full = listed.tools.map(omitAdvertisedSchema);
      if (codeOnlyNow(currentClientName())) return { ...listed, tools: codeOnlyTools(full, config.codeOnly, machineLead(config)) };
      return { ...listed, tools: catalogActive() ? full.map((tool: any) => catalogueTool(tool, coreTools)) : full };
    });
  }
  if (typeof originalCall === "function") {
    const dispatch = async (request: any, extra: any) => {
      const { name, arguments: raw } = request.params;
      let args;
      // Chép y tên từ kết quả của lệnh trước (selectorId) thì lệnh nào cũng nhận, kể cả khi gọi thẳng không qua code_run.
      try { args = browserConditionArgs(name, respellToolArgs(raw, (server as any)._registeredTools?.[name]?.inputSchema)); }
      catch (error) { return failure(error); }
      return originalCall(args === raw ? request : { ...request, params: { ...request.params, arguments: args } }, extra);
    };
    codeRunInnerCall = (name, args, extra) => dispatch({ method: "tools/call", params: { name, arguments: args } }, markCodeRunInnerExtra(extra));
    protocol.setRequestHandler(CallToolRequestSchema, async (request: any, extra: any) => {
      const name = String(request?.params?.name ?? "");
      try { assertPaymentTool(name, request?.params?.arguments); } catch (error) { return failure(error); }
      // Script calls use codeRunInnerCall and never pass through this handler.
      const outside = !codeOnlyExposed(config.codeOnly).has(name) && codeOnlyNow(currentClientName());
      if (outside) {
        // v0.41.0: từ chối một lệnh chỉ đọc chỉ làm AI gọi lại y hệt trong code_run, tốn thêm một lượt. Lệnh ghi vẫn phải đi qua code_run.
        const tool = (server as any)._registeredTools?.[name];
        const reads = tool?.enabled !== false && tool?.annotations?.readOnlyHint === true;
        store.audit?.("code_only", reads ? "direct_read" : "denied", { tool: name, client: currentClientName() });
        if (!reads) return failure(codeOnlyDenial(name, request?.params?.arguments));
      }
      let output: any;
      try {
        output = await dispatch(request, extra);
        const tip = outside && Array.isArray(output?.content) ? tipOnce(requestContext.connectionKey ?? currentClientName() ?? "", "direct", "In code_run this read can be chained with others and filtered before it reaches you.") : null;
        if (tip) output = { ...output, content: [...output.content, { type: "text", text: `[tip] ${tip}` }] };
      }
      catch (error) {
        const issues = validationIssuesFromOutput({ isError: true, content: [{ type: "text", text: String(error) }] });
        if (issues) store.audit?.("tool_invalid_params", "error", { tool: name, issues });
        throw error;
      }
      const issues = validationIssuesFromOutput(output);
      if (issues) store.audit?.("tool_invalid_params", "error", { tool: name, issues });
      if (!catalogActive() || coreTools.has(name) || !output?.isError) return output;
      const validationMessage = (output.content ?? []).find((block: any) => block.type === "text" &&
        typeof block.text === "string" && block.text.includes("Input validation error:"))?.text;
      if (!validationMessage || !getFullTools) return output;
      const tool = (await getFullTools()).find((item: any) => item.name === name);
      if (!tool) return output;
      return { ...output, structuredContent: { name, validationError: validationMessage, inputSchema: tool.inputSchema },
        content: [...output.content, { type: "text", text: JSON.stringify({ inputSchema: tool.inputSchema }) }] };
    });
  }
  return server;
}

