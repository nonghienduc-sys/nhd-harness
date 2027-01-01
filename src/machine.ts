import { execFile } from "node:child_process";
import { hostname } from "node:os";

/**
 * 0.46.1: người dùng có thể cắm Harness của nhiều máy cùng lúc. Bản trước nào cũng tự nhận là "máy Windows của người dùng", nên AI in và
 * cài driver trên laptop trong khi máy in cắm ở máy bàn. Mỗi bản giờ nói tên máy, loại máy và câu dặn riêng của máy đó (config.machine).
 */
export type MachineSettings = { kind?: "laptop" | "desktop" | ""; /** Câu dặn ngắn, ví dụ "Máy in ở máy bàn: dùng connector X." */ note?: string };
type Config = { machine?: MachineSettings };

/** Phần câu dặn nằm trong mô tả tool; hướng dẫn và brain_start có đủ cả câu. */
const NOTE_IN_DESCRIPTION = 60;

export function resolveMachine(value: unknown): MachineSettings {
  const { kind, note } = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  return { kind: kind === "laptop" || kind === "desktop" ? kind : "", note: typeof note === "string" ? note.replace(/\s+/g, " ").trim().slice(0, 300) : "" };
}

const english = (kind?: string) => kind === "laptop" ? "laptop" : kind === "desktop" ? "desktop PC" : "Windows computer";
const vietnamese = (kind?: string) => kind === "laptop" ? "laptop" : kind === "desktop" ? "máy bàn (PC)" : "máy";

/** "laptop DESKTOP-ABC"; trống khi cấu hình chưa khai máy (bộ thử, bản cũ). */
export const machineName = (config: Config): string => config.machine ? `${english(config.machine.kind)} ${hostname()}` : "";
export const machineNameVi = (config: Config): string => config.machine ? `${vietnamese(config.machine.kind)} ${hostname()}` : "";
/** "laptop", "máy bàn (PC)"; không rõ loại thì "máy". */
export const machineKindVi = (config: Config): string => vietnamese(config.machine?.kind);
export const machineNote = (config: Config): string => config.machine?.note ?? "";

/** Câu mở đầu mô tả code_run ở chế độ chỉ thấy code_run. */
export function machineLead(config: Config): string {
  const name = machineName(config), note = machineNote(config);
  if (!name) return "The only way to the user's Windows PC: files, terminal, Office, PDF, web, Chrome, Windows apps. ";
  return `Only way to the user's ${name}, not their other computers. ${note && note.length <= NOTE_IN_DESCRIPTION ? note + " " : ""}`;
}

/** Câu mở đầu cho AI thấy mọi công cụ: có nhiều connector giống hệt nhau thì mô tả code_run phải nói đây là máy nào. */
export const machineWhere = (config: Config): string => machineName(config) && `Runs on the user's ${machineName(config)}. `;

/** Câu đầu kết quả brain_start: lượt đầu của mọi việc đều đọc tới. */
export function machineBrief(config: Config): string {
  const name = machineNameVi(config);
  return name && `Lệnh ở đây chạy trên ${name}, không chạy trên máy khác của người dùng. ${machineNote(config) ? machineNote(config) + " " : ""}Việc thuộc máy khác (người dùng gọi tên máy đó, hoặc máy in, tệp, phần mềm nằm ở đó) thì dùng connector của máy đó, không có thì hỏi. Chưa rõ máy nào thì đừng in, cài hay gỡ gì.`;
}

const LAPTOP = new Set([8, 9, 10, 11, 12, 14, 30, 31, 32]), DESKTOP = new Set([3, 4, 5, 6, 7, 13, 15, 16, 24, 35, 36]);
export function kindOfChassis(types: readonly number[]): "laptop" | "desktop" | "" {
  return types.some(t => LAPTOP.has(t)) ? "laptop" : types.some(t => DESKTOP.has(t)) ? "desktop" : "";
}

/** Hỏi Windows một lần rồi lưu lại; hỏng thì thôi, tên máy vẫn đủ phân biệt. */
export function detectMachineKind(): Promise<"laptop" | "desktop" | ""> {
  if (process.platform !== "win32") return Promise.resolve("");
  return new Promise(done => execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_SystemEnclosure).ChassisTypes -join ','"],
    { windowsHide: true, timeout: 30_000 }, (error, stdout) => done(error ? "" : kindOfChassis(String(stdout).trim().split(",").map(Number)))));
}
