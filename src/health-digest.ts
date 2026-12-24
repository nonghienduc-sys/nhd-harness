// 0.41.0: bản đầy đủ của workstation_health dài 87.000 ký tự (khoảng 30.000 token, đo 24/12/2026), trong khi AI gọi thẳng chỉ
// để biết máy còn chạy không và cái gì đang hỏng. Script trong code_run và client lạ vẫn nhận bản đầy đủ.
type Part = Record<string, any>;

const span = (ms: unknown) => {
  const minutes = Math.floor(Number(ms) / 60_000);
  return Number.isFinite(minutes) ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : undefined;
};
const running = (part: Part, names: string[]) => names.filter(name => part[name] === true).join(", ") || "none";

export function healthDigest(report: Part): Part {
  const all: Part = report.data && typeof report.data === "object" ? report.data : report, part = (name: string): Part => all[name] ?? {};
  // op:fast lúc máy vừa mở chưa có số liệu nào.
  if (!all.version) return report;
  const chrome = part("cocCoc"), tunnel = part("tunnel"), office = part("office"), snapshot = part("fastHealth"), guard = part("clientMcpGuard");
  const problems = [
    all.emergencyStop && "Emergency Stop is on: writes and commands are refused",
    all.writeEnabled === false && "writes are turned off",
    all.terminalEnabled === false && "terminal is turned off",
    chrome.connected === false && "the user's Chrome is not connected (extension off or browser closed)",
    tunnel.desiredRunning && !tunnel.running && "tunnel is down",
    tunnel.lastError && `tunnel: ${tunnel.lastError}`,
    office.companion === false && "Office companion is not running",
    (report.deepHealthReason ?? snapshot.deepHealthReason) || (snapshot.lastError && `health probe: ${snapshot.lastError}`),
    guard.duplicateNhd && "the NHD server is configured twice in Codex",
  ].filter(Boolean);
  return {
    alive: true, version: all.version, uptime: span(part("runtime").uptimeMs), problems: problems.length ? problems : "none",
    chrome: chrome.connected ? `connected, ${chrome.browsers?.length ?? 1} browser(s), ${chrome.connectedTabs ?? 0} tabs, ${chrome.pendingCommands ?? 0} pending commands` : "not connected",
    officeOpen: running(office, ["word", "excel", "powerpoint", "outlook"]),
    activeTasks: part("tasks").active ?? 0,
    ...(report.restartHint ? { restartHint: report.restartHint } : {}),
    more: "Full report, in code_run: const h = await tools.workstation_health(); return h.cocCoc; keys: Object.keys(h)",
  };
}

/** Thay cả structuredContent lẫn bản chữ của nó; kết quả lỗi giữ nguyên. */
export function digestHealth(output: unknown): unknown {
  const out = output as { isError?: boolean; structuredContent?: Part } | null;
  if (!out?.structuredContent || out.isError) return output;
  const digest = healthDigest(out.structuredContent);
  return { ...out, structuredContent: digest, content: [{ type: "text", text: JSON.stringify(digest) }] };
}
