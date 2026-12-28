// Một thứ thì một tên: kết quả công cụ hiện đúng cái tên mà tham số nhận nó đang dùng.
//
// Trước 0.42.11 coc_coc_inspect trả {selectorId} còn coc_coc_click nhận selector_id; coc_coc_tab mở tab trả tab_id mà liệt kê tab lại
// trả tabId. Đối chiếu 242 lệnh (28/12/2026) thấy 68 trường lệch kiểu đó. Lệnh vẫn chạy vì code-run-args.ts tự đổi, nên không bài thử nào thấy.
//
// Đổi ở đúng một chỗ, lúc kết quả vào script: dashboard, tiện ích Chrome và các dịch vụ bên trong vẫn dùng tên của chúng.
// Danh sách tên lấy từ lược đồ các công cụ đang đăng ký, nên công cụ mới tự khớp. Bài thử: test/v04211-khop-ten.test.mjs.

/** Tên viết liền → tên tham số: selectorId → selector_id. */
export type ParamNames = ReadonlyMap<string, string>;

export const camelName = (name: string) => name.replace(/_+([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** Tên tham số của mọi công cụ, cả ở tầng trong. Đọc thẳng từ zod, nhanh hơn dựng JSON Schema nhiều lần. */
export function paramNames(tools: Record<string, { inputSchema?: unknown } | undefined>): ParamNames {
  const names = new Map<string, string>(), seen = new Set<object>();
  const walk = (schema: any): void => {
    if (!schema || typeof schema !== "object" || seen.has(schema)) return;
    seen.add(schema);
    if (Array.isArray(schema)) return schema.forEach(walk);
    for (const [name, inner] of Object.entries(schema.shape ?? {})) { if (camelName(name) !== name) names.set(camelName(name), name); walk(inner); }
    // optional/default/nullable, mảng, lựa chọn, bảng, pipe.
    const def = schema.def ?? {};
    for (const inner of [def.innerType, def.element, def.options, def.items, def.valueType, def.left, def.right, def.in, def.out]) walk(inner);
  };
  for (const tool of Object.values(tools)) walk(tool?.inputSchema);
  return names;
}

/** Tham số ở tầng trong cũng khai bằng tên chung ({kind:"value",selector_id}); dịch vụ bên trong vẫn nhận selectorId. */
export function camelKeys<T>(value: T): any {
  if (Array.isArray(value)) return value.map(camelKeys);
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [camelName(k), camelKeys(v)])) : value;
}

/** Dữ liệu của script hay của người dùng nằm trong kết quả: tên trong đó là của họ. Lược đồ thì phải in đúng như nó được khai. */
const OWN_DATA = new Set(["json", "ket_qua", "inputSchema", "properties"]);

/**
 * `old`: những tên đã đổi (selector_id → selectorId), để script cũ vẫn đọc được tên cũ. Không sửa `value` gốc: dịch vụ có thể còn giữ nó.
 */
export function useParamNames(value: unknown, names: ParamNames): { value: unknown; old?: Record<string, string> } {
  const old: Record<string, string> = {};
  const walk = (v: unknown): unknown => {
    if (v === null || typeof v !== "object" || ArrayBuffer.isView(v) || typeof (v as any).toJSON === "function") return v;
    if (Array.isArray(v)) {
      let copy: unknown[] | undefined;
      for (let i = 0; i < v.length; i++) { const x = walk(v[i]); if (x !== v[i]) (copy ??= v.slice())[i] = x; }
      return copy ?? v;
    }
    const row = v as Record<string, unknown>, out: [string, unknown][] = [];
    let changed = false;
    for (const key of Object.keys(row)) {
      const x = OWN_DATA.has(key) ? row[key] : walk(row[key]), name = names.get(key);
      if (x !== row[key]) changed = true;
      // Đã có sẵn cả hai tên mà giá trị khác nhau thì là hai thứ khác nhau: để nguyên.
      if (name === undefined || (Object.hasOwn(row, name) && row[name] !== row[key])) { out.push([key, x]); continue; }
      changed = true;
      old[name] = key;
      if (!Object.hasOwn(row, name)) out.push([name, x]);
    }
    return changed ? Object.fromEntries(out) : v;
  };
  const shown = walk(value);
  return Object.keys(old).length ? { value: shown, old } : { value };
}
