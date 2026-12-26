// Đi đúng đường của một lệnh computer use thật: tham số khai báo của tool, lớp cổng chặn (DesktopAppService), rồi mới tới bộ điều khiển.
// Trước 0.42.6 các bài thử gọi thẳng bộ điều khiển giả, nên không thấy lớp cổng chặn hỏng ở ô kiểu số: AI dùng thật mới gặp.
import { z } from "zod";
import { DesktopAppService } from "../../dist/desktop-apps.js";
import { registerMediaTools } from "../../dist/mcp-registries/media-tools.js";

export const OPEN = { accessMode: { mode: "open", credentialGuard: true }, desktopEnabled: true, screenEnabled: true, emergencyStop: false };
const READS = /^(?:windows|look|text|shot|words|sheet|next)$/;

/** callTool(tên tool, tham số) của bộ điều khiển giả thành callTool như Harness đưa cho script. */
export function throughGates(callTool) {
  const tools = new Map(), worker = { status: () => ({}), stop() {}, request: async (payload) => payload.op === "which" ? { file: payload.file, args: payload.args, dir: "" } : callTool(READS.test(payload.op) ? "desktop_look" : "desktop_act", payload) };
  const desktopApps = new DesktopAppService(OPEN, { audit() {} }, { worker });
  registerMediaTools({ server: { registerTool: (name, spec, run) => tools.set(name, [z.strictObject(spec.inputSchema), run]) }, runtime: { desktopApps } });
  return async (name, args) => {
    const [input, run] = tools.get(name), given = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined)), out = await run(input.parse(given));
    if (out.isError) throw new Error(out.content[0].text);
    return out.structuredContent;
  };
}
