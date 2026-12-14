import { z } from "zod";
import { DeviceTools } from "../device-tools.js";
import { stepTools } from "./doc-tools.js";
import { destructive, readOnly, reversibleMutation, type ToolRegistryContext } from "./shared.js";

/** 0.28.0: files coming in, scripts already on disk, and two-sided printing on a one-sided printer. */
export function registerDeviceTools(ctx: ToolRegistryContext) {
  const { server, runtime } = ctx;
  const device = new DeviceTools(runtime.config, runtime.files, runtime.terminal), add = stepTools(server);
  const path = z.string(), args = z.array(z.string().max(4_000)).max(50).optional(), printer = z.string().max(200).optional();

  add("fs_inbox_list", `Files waiting in the drop folder ${device.inboxDir}. Put a file there with device_commit_files, then call fs_inbox_take.`, {}, readOnly, () => device.inboxList());
  add("fs_inbox_take", "Move one file from the drop folder to dest (file or folder), checked by SHA-256.", { name: z.string().max(260), dest: z.string() }, reversibleMutation, input => device.inboxTake(input));
  add("fs_fetch_url", "Download a public file to dest, up to 200 MB; never programs or scripts.", { url: z.string().max(4_000), dest: z.string(), sha256: z.string().regex(/^[0-9a-fA-F]{64}$/).optional() },
    reversibleMutation, (input, extra) => device.fetchUrl(input, extra?.signal));
  add("ps_script_run", "Run a .ps1 file with args; quotes and UTF-8 are handled. background returns a log path at once. Inside the script, call an .exe whose path has spaces as & \"C:\\path\\app.exe\".", {
    path, args, cwd: z.string().optional(), background: z.boolean().optional(), timeout_s: z.number().int().min(1).max(1_800).optional(),
  }, destructive, input => device.psScript(input));
  add("script_from_file", "Run a .py or .ps1 file from disk, any length, with args.", { path, args, cwd: z.string().optional(), timeout_s: z.number().int().min(1).max(600).optional() },
    destructive, (input, extra) => device.scriptFromFile(input, extra?.signal));

  add("print_duplex_plan", "Split a PDF into passes for two-sided printing on a one-sided printer. Prints nothing. test_sheets: try the first few sheets.", {
    path, printer, mode: z.enum(["auto", "standard", "optimal"]).optional(), copies: z.number().int().min(1).max(50).optional(), test_sheets: z.number().int().min(1).max(5).optional(),
  }, reversibleMutation, input => device.duplexPlan(input));
  add("print_pass", "Print one pass of a plan. Between passes the user must turn the paper and say so.", { plan_id: z.string(), pass: z.number().int().min(1).max(3), again: z.boolean().optional() }, destructive, input => device.printPass(input));
  add("printer_status", "Printer state and waiting jobs; clear_mine cancels only jobs sent by print_pass.", { printer, clear_mine: z.boolean().optional() }, destructive, input => device.printerStatus(input));
}
