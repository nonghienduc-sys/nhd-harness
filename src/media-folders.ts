import path from "node:path";

/** Thư mục được phép lấy ảnh, video để tải lên và được phép lưu ảnh xuống. NHD_UPLOAD_ALLOWED_ROOTS thay cho mặc định. */
export function mediaFolders(): string[] {
  const { NHD_UPLOAD_ALLOWED_ROOTS: chosen, USERPROFILE: home } = process.env;
  if (chosen !== undefined) return chosen.split(";");
  return home ? ["Downloads", "Videos"].map(name => path.join(home, name)) : [];
}

export const mediaFolderNames = (): string => mediaFolders().join(" or ") || "the user's Downloads or Videos folder";

/** Antigravity từng mất 8 lượt đi dò vì chỉ nhận chữ path_not_allowed: nói luôn thư mục nào được và làm gì tiếp. */
export function explainFolder<T>(outcome: T): T {
  if ((outcome as { error?: unknown } | null)?.error !== "path_not_allowed") return outcome;
  return { ...outcome, nextStep: `The path must be inside ${mediaFolderNames()}: copy the file there first.` };
}
