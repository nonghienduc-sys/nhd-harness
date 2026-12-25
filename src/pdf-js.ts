/**
 * 0.41.3: chỗ duy nhất nạp pdf.js. Lần nạp đầu đọc hơn 3 MB mã và một thư viện máy ngay trên luồng chính, lại bị Windows quét từng tệp,
 * nên cả Harness đứng theo. Đo trên máy thật ngày 25/12/2026: 4,4 giây vì một tệp PDF 190 KB. Các tệp sau chỉ mất vài mili giây.
 */
export const loadPdfJs = () => import("pdfjs-dist/legacy/build/pdf.mjs");

/** Một trang trắng. Mở nó thì pdf.js nạp nốt phần worker, là phần import ở trên chưa đụng tới. */
const BLANK = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";

/** Gọi sau khi khởi động, lúc chưa có AI nào chờ. */
export async function warmPdfJs(): Promise<void> {
  const { getDocument } = await loadPdfJs();
  const task = getDocument({ data: new TextEncoder().encode(BLANK), useSystemFonts: true, verbosity: 0 });
  await (await task.promise).getPage(1);
  await task.destroy();
}
