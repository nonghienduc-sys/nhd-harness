// 0.41.0: bớt chữ thừa trong kết quả của các tool trình duyệt trước khi viết cho AI đọc. Lệnh nào cũng kèm lại khối trang chín dòng,
// mức rủi ro, và mười mấy ô trống của mỗi điều khiển. Chỉ nhận theo hình dạng dữ liệu; script và client nhận JSON vẫn thấy đủ.
type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const px = (n: unknown) => Math.round(Number(n) || 0);
const blank = (v: unknown) => v === null || v === undefined || v === "" || v === false || (Array.isArray(v) && !v.length);
const without = (v: Row, drop: (key: string, value: unknown) => boolean): Row => Object.fromEntries(Object.entries(v).filter(([k, x]) => !drop(k, x)));

const isPage = (v: unknown): v is Row => isRow(v) && typeof v.url === "string" && "readyState" in v && "visibilityState" in v;
/** "Tạo bài viết | https://… | scroll 0/2400": trạng thái bình thường thì không nói. */
function pageLine(p: Row): string {
  const scroll = isRow(p.scroll) ? p.scroll : {};
  return [p.title, p.url, p.readyState === "complete" ? "" : p.readyState, p.viewportCollapsed === true ? "viewport collapsed" : "", p.agent_window === true || p.agentWindow === true ? "agent window" : "",
    Number(scroll.maxY) > 0 ? `scroll ${px(scroll.y)}/${px(scroll.maxY)}` : "", p.visibilityHint].filter(Boolean).join(" | ");
}

// Script nhận selector_id, tab_id (param-names.ts); lệnh gọi thẳng và việc nền lưu từ bản cũ còn mang selectorId, tabId.
export const isControl = (v: unknown): boolean => isRow(v) && typeof (v.selector_id ?? v.selectorId) === "string" && typeof v.tag === "string" && "bounds" in v;
const TAB_INNER = new Set(["window_id", "windowId", "nativeTabId", "browserLabel"]);
const BROWSER_INNER = new Set(["slot", "tabIdOffset", "userAgent", "brandFromExtension", "extensionVersion", "connectedTabs", "lastSeenAt"]);
const PASTE_INNER = new Set(["expected", "actual", "firstDiffIndex", "strategy", "clearMethod", "pasteMethod", "editorHandledPaste", "suggestionsClosed", "semantic", "forcedPaste"]);
const SNAPSHOT_INNER = new Set(["textChars", "documents"]);

/** Trả chính đối tượng cũ khi không có gì để bớt. */
export function tidy(v: Row): Row {
  if (isControl(v)) {
    const b = v.bounds;
    return { ...without(v, (k, x) => k === "bounds" || blank(x)), ...(isRow(b) ? { at: `${px(b.x)},${px(b.y)} ${px(b.width)}x${px(b.height)}` } : {}) };
  }
  let out = v;
  if ("nativeTabId" in v && ("tab_id" in v || "tabId" in v)) out = without(v, (k, x) => TAB_INNER.has(k) || blank(x));
  else if ("tabIdOffset" in v && "browserId" in v) out = without(v, (k, x) => BROWSER_INNER.has(k) || blank(x));
  else if (v.verified === true && String(v.strategy ?? "").startsWith("contenteditable-")) out = without(v, k => PASTE_INNER.has(k));
  // Tiêu đề các mục đã nằm trong chữ của trang khi đọc trọn trang.
  else if (typeof v.text === "string" && "totalChars" in v && "documents" in v)
    out = without(v, (k, x) => SNAPSHOT_INNER.has(k) || (k === "from" && !x) || (k === "links" && blank(x)) || (k === "headings" && Number(v.totalChars) <= String(v.text).length));
  if (isPage(out.page)) out = { ...out, page: pageLine(out.page) };
  if ((isRow(out.risk) && "taskAuthorizationRequired" in out.risk) || out.taskAuthorization === null)
    out = without(out, (k, x) => (k === "risk" && isRow(x)) || (k === "taskAuthorization" && x === null));
  return out;
}
