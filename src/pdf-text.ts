// 0.35.2: ghép chữ một trang PDF theo vị trí từng mảnh chữ (pdf.js getTextContent).
// Trước đây các mảnh được nối bằng dấu cách và bỏ hết xuống dòng: chữ Việt có dấu bị tách ("Lu ậ t", "S ố"),
// mất đầu dòng "Điều 1." nên tìm "chuyển tiếp" trên PDF Công báo ra 0 kết quả.
// Cách ghép: khác dòng (lệch y quá nửa cỡ chữ hoặc hasEOL) thì xuống dòng; cùng dòng thì chỉ thêm dấu cách
// khi khoảng hở giữa hai mảnh lớn hơn ~0,12 cỡ chữ (dấu thanh, dấu mũ in chồng có khoảng hở âm hoặc bằng 0).
export function pdfItemsToText(items: any[]): string {
  let out = "";
  let prev: { x2: number; y: number; h: number } | null = null;
  for (const item of items ?? []) {
    if (typeof item?.str !== "string") continue;
    const t = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const x = Number(t[4]) || 0, y = Number(t[5]) || 0;
    const h = Math.abs(Number(item.height) || Number(t[3]) || 10) || 10;
    const w = Number(item.width) || 0;
    if (prev && item.str) {
      if (Math.abs(y - prev.y) > Math.max(h, prev.h) * 0.5) out += "\n";
      else if (x - prev.x2 > Math.max(h, prev.h) * 0.12 && !/\s$/.test(out) && !/^\s/.test(item.str)) out += " ";
    }
    out += item.str;
    if (item.hasEOL) { out += "\n"; prev = null; continue; }
    if (item.str) prev = { x2: x + w, y, h };
  }
  return out.normalize("NFC").split("\n").map(line => line.replace(/[ \t ]+/g, " ").trim()).filter(Boolean).join("\n");
}
