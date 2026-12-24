/**
 * 0.41.0: bảng tính (mảng các dòng, dòng trống là null như exceljs trả về) dựng thành chữ cho AI đọc.
 * Đo bằng Antigravity: thấy trăm dòng đầu của một bảng 627 dòng thì AI vẫn tốn thêm một lượt dò dữ liệu rồi mới dám tính, và
 * 15 ô giá viết thành chữ rất dễ sót. Bảng không vừa thì vài dòng mẫu cùng bản tả từng cột có ích hơn trăm dòng đầu.
 *
 * Bản tả không đoán dòng nào là tiêu đề: bảng có tên bảng gộp ô, có năm ở tiêu đề, hay script đã bỏ dòng tiêu đề đều làm đoán sai, rồi
 * cả cột mang nhãn sai và khoảng giá trị thiếu dòng. Mọi dòng đều được tính và chỗ nào cũng kèm số dòng, nên tên cột tự hiện ra là ô
 * chữ đầu tiên, số 2024 ở tiêu đề thấy ngay là nằm ở rows[0].
 */
type Cell = (value: unknown, most?: number) => string;
/** Các ô cùng kiểu của một cột, và số dòng của từng ô. */
type Group = { values: unknown[]; rows: number[] };

const MIDNIGHT = "T00:00:00.000Z", SAMPLE_ROWS = 20, SAMPLE_CELL = 100;
const isRow = (v: unknown): v is unknown[] => Array.isArray(v);
const isBlank = (v: unknown) => v === null || v === undefined || v === "";
/** Ô công thức, liên kết, chữ nhiều kiểu và ô lỗi: exceljs trả về đối tượng, nên script phải lấy .result hay .text. */
const isExcelCell = (v: object) => ["formula", "sharedFormula", "hyperlink", "richText", "error"].some(k => k in v);
const day = (v: unknown) => String(v).replace(MIDNIGHT, "");
const RESULT = ", result ";

function kindOf(v: unknown): string {
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "true/false";
  // Kèm kiểu của kết quả: ô ra #DIV/0! phải đứng riêng với các ô ra số.
  if (typeof v === "object" && v) { const { result } = v as { result?: unknown }; return `{${Object.keys(v).join(",")}}${isBlank(result) ? "" : RESULT + kindOf(result)}`; }
  return /^\d{4}-\d\d-\d\d(T[\d:.]+Z)?$/.test(String(v)) ? "date" : "text";
}

export function isSheet(items: unknown[]): boolean {
  let rows = 0, wide = false;
  for (const r of items) {
    if (r === null || r === undefined) continue;
    if (!isRow(r) || r.length > 60 || r.some(v => typeof v === "object" && v !== null && !isExcelCell(v))) return false;
    rows++; wide ||= r.length > 1;
  }
  return wide && items.length > 1 && rows > items.length / 2;
}

/** Chữ trong bản tả luôn viết dạng JSON: "Bàn, ghế" là một loại hàng chứ không phải hai, và chép thẳng vào script được. */
const brief = (v: unknown) => {
  if (typeof v === "string" && v.length > 40) return `${JSON.stringify(v.slice(0, 40))}…[+${v.length - 40}]`;
  const text = JSON.stringify(v);
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
};
/** rows[8] "5.700.000", rows[49] "2.000.000"…: số trong ngoặc là chỉ số trong mảng, dùng được ngay trong script. */
const places = ({ values, rows }: Group, most: number) => rows.slice(0, most).map((i, n) => `rows[${i}]${isBlank(values[n]) ? "" : ` ${brief(values[n])}`}`).join(", ") + (rows.length > most ? "…" : "");
const group = (): Group => ({ values: [], rows: [] });
const add = (g: Group, i: number, v?: unknown) => { g.values.push(v); g.rows.push(i); };

/** Ít giá trị thì kể hết kèm số lần, nhiều thì nói khoảng và chỗ của hai đầu. */
function describeCells(kind: string, { values, rows }: Group, shown: number): string {
  const at = kind.indexOf(RESULT) + RESULT.length;
  if (at >= RESULT.length) return kind.slice(0, at) + describeCells(kind.slice(at), { values: values.map(v => (v as { result: unknown }).result), rows }, shown);
  if (kind.startsWith("{")) return `${kind} in ${values.length} cells`;
  const different = new Set(values as (string | number)[]);
  if (different.size <= 8) {
    const listed = (kind === "text" ? [...different] : [...different].sort((a, b) => a < b ? -1 : 1)).map(v => {
      const times = values.reduce<number>((n, x) => n + (x === v ? 1 : 0), 0), text = kind === "text" ? brief(v) : String(v);
      return times > 1 ? `${text} ×${times}` : `rows[${rows[values.indexOf(v)]}] ${text}`;
    }).join(", ");
    if (listed.length <= 200) return `${kind} ${listed}`;
  }
  if (kind === "text") return `text, ${different.size} different in ${values.length} cells: ${places({ values, rows }, Math.min(2, shown))}`;
  const cells = values as (string | number)[];
  let least = 0, most = 0;
  for (let n = 1; n < cells.length; n++) { if (cells[n] < cells[least]) least = n; if (cells[n] > cells[most]) most = n; }
  return `${kind} ${cells[least]} (rows[${rows[least]}]) to ${cells[most]} (rows[${rows[most]}]) in ${cells.length} cells`;
}

/** Chữ duy nhất của một dòng, khi mọi ô có dữ liệu (từ ba ô trở lên) đều là chữ đó. */
function onlyText(r: unknown): string | undefined {
  const filled = isRow(r) ? r.filter(v => !isBlank(v)) : [];
  return filled.length > 2 && kindOf(filled[0]) === "text" && filled.every(v => v === filled[0]) ? filled[0] as string : undefined;
}

/**
 * Tên bảng, tên phần nằm trong ô gộp: exceljs lặp chữ đó ở mọi ô của vùng gộp, để nguyên thì cột nào cũng kể lại một lần.
 * Chữ có mặt cả ở dòng khác (bảng chấm "Có", "Không" có dòng toàn "Có") thì vẫn là dữ liệu.
 */
function mergedTitles(items: unknown[]): Set<unknown> {
  const titles = new Set<unknown>(items.map(onlyText));
  titles.delete(undefined);
  if (titles.size) for (const r of items) if (isRow(r) && onlyText(r) === undefined) for (const v of r) titles.delete(v);
  return titles.size > items.length / 5 ? new Set() : titles;
}

/** Mỗi cột một dòng: kiểu, khoảng giá trị, ô khác kiểu, ô trống. */
function describeColumns(items: unknown[], room: number, shortDays: number[]): string {
  const width = items.reduce<number>((n, r) => isRow(r) ? Math.max(n, r.length) : n, 0), titles = mergedTitles(items), empty = group(), title = group();
  const columns = Array.from({ length: width }, () => ({ kinds: new Map<string, Group>(), blank: group() }));
  items.forEach((r, i) => {
    const first = isRow(r) ? r.find(v => !isBlank(v)) : undefined;
    if (first === undefined) { add(empty, i); return; }
    if (titles.has(first)) { add(title, i, first); return; }
    columns.forEach(({ kinds, blank }, col) => {
      const v = (r as unknown[])[col];
      if (isBlank(v)) { add(blank, i); return; }
      const kind = kindOf(v);
      if (!kinds.has(kind)) kinds.set(kind, group());
      add(kinds.get(kind)!, i, kind === "date" && shortDays.includes(col) ? day(v) : v);
    });
  });
  // Bảng nhiều cột thì bớt chỗ dẫn ở mỗi cột trước khi bỏ cột.
  let lines: string[] = [], notes: string[] = [];
  for (const shown of [4, 2, 1]) {
    lines = columns.flatMap(({ kinds, blank }, col) => {
      if (!kinds.size) return [];
      const [[main, cells], ...odd] = [...kinds].sort((a, b) => b[1].rows.length - a[1].rows.length);
      return [[`row[${col}]: ${describeCells(main, cells, shown)}`, ...odd.map(([kind, g]) => `${g.rows.length} ${kind}: ${places(g, shown)}`),
        ...(blank.rows.length ? [`${blank.rows.length} blank: ${places(blank, shown)}`] : [])].join("; ")];
    });
    notes = [["empty rows", empty] as const, ["rows with only one text, repeated", title] as const]
      .flatMap(([what, g]) => g.rows.length ? [`${g.rows.length} ${what}, not counted below: ${places(g, shown)}`] : []);
    if ([...notes, ...lines].join("\n").length <= room) return [...notes, ...lines].join("\n");
  }
  let kept = 0;
  for (let left = room - notes.join("\n").length; kept < lines.length && (left -= lines[kept].length + 1) >= 0;) kept++;
  return [...notes, ...lines.slice(0, kept), `…[+${lines.length - kept} columns]`].join("\n");
}

export function sheetText(items: unknown[], room: number, cell: Cell): { text: string; cut: boolean } {
  // Ngày trong Excel ra dạng 2026-11-06T00:00:00.000Z: phần đuôi giống nhau ở mọi ô thì chỉ nói một lần.
  const days = new Map<number, boolean>();
  for (const r of items) if (isRow(r)) r.forEach((v, col) => { if (typeof v === "string" && kindOf(v) === "date") days.set(col, days.get(col) !== false && v.endsWith(MIDNIGHT)); });
  const short = [...days].filter(([, all]) => all).map(([col]) => col).sort((a, b) => a - b);
  // Số viết thành chữ phải có ngoặc kép, không thì AI tưởng cộng được. Chữ "true", "null" cũng vậy.
  const show = (v: unknown, col: number, most: number) => typeof v === "string" && /^(-?\d[\d.,]*|true|false|null)$/.test(v) ? JSON.stringify(v) : cell(short.includes(col) && kindOf(v) === "date" ? day(v) : v, most);
  const line = (r: unknown, most: number) => isRow(r) ? Array.from(r, (v, col) => show(v, col, most)).join("|") : "null";
  const head = `[${items.length.toLocaleString("en-US")} rows]${short.length ? ` ${short.map(col => `row[${col}]`).join(", ")}: dates end in ${MIDNIGHT}, not shown` : ""}\n`;

  // Thà cắt ngắn ô dài còn hơn bỏ dòng.
  for (const most of [Infinity, 1_000, 400, 200, SAMPLE_CELL]) {
    const lines: string[] = [];
    for (let size = head.length; lines.length < items.length; lines.push(line(items[lines.length], most))) if (lines.length && (size += lines[lines.length - 1].length + 1) > room) break;
    if (lines.length === items.length && head.length + lines.reduce((n, l) => n + l.length + 1, 0) <= room) return { text: head + lines.join("\n"), cut: most !== Infinity };
  }

  const columns = describeColumns(items, Math.min(1_600, Math.floor(room * 0.5)), short);
  // Bảng rất rộng thì cắt ô ngắn hơn nữa, để vẫn thấy được vài dòng. Đo ở giữa bảng vì dòng cuối thường là dòng tổng, rất ngắn.
  const middle = items.slice(items.length >> 1, (items.length >> 1) + 3);
  const most = [SAMPLE_CELL, 40, 20].find(n => middle.every(r => line(r, n).length * 5 <= room * 0.5)) ?? 10;
  let left = room - head.length - columns.length - 80;
  const fitting = (rows: unknown[]) => {
    const lines: string[] = [];
    for (const r of rows) { const next = line(r, most); if (next.length >= left) break; left -= next.length + 1; lines.push(next); }
    return lines;
  };
  const last = fitting(items.slice(-2).reverse()).reverse(), first = fitting(items.slice(0, Math.min(SAMPLE_ROWS, items.length - 2)));
  const hidden = items.length - first.length - last.length;
  return { text: `${head}${[...first, ...(hidden ? [`…[+${hidden.toLocaleString("en-US")} rows]…`] : []), ...last].join("\n")}\nColumns, all rows:\n${columns}`, cut: true };
}
