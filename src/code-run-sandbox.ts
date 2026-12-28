// Phần bù cho vm context trống của code_run. AI viết theo thói quen Node/trình duyệt, còn context chỉ có ECMAScript:
// setTimeout, Buffer, btoa, log hay gọi thẳng fs_list(...) đều ra ReferenceError (18 trên 411 lượt hỏng từ 13/12/2026).
// Mọi thứ ở đây viết bằng JS thuần trong context: không nhận đối tượng nào của host, đồng hồ vẫn do tiến trình cha giữ.

/**
 * Chạy trong vm context sau HELPERS_BOOTSTRAP. `ask(m)` gửi thư cho tiến trình cha, `toolFn(name)` tạo hàm gọi công cụ.
 * Trả về hàm gắn tên phụ cho kết quả công cụ, dùng trong __deliver: p.resolve(alias(m.value, m.old)).
 */
export const SANDBOX_EXTRAS_BOOTSTRAP = String.raw`((ask, toolNames, toolFn) => {
  const define = (target, name, value) => Object.defineProperty(target, name, { value, enumerable: false, configurable: true, writable: true });
  const missing = (name, value) => { if (!(name in globalThis)) define(globalThis, name, value); };

  // Đồng hồ: chờ bằng thư "wait" như wait(ms), mỗi thư tối đa một phút để clearTimeout còn kịp. Hẹn lâu hơn phần giờ còn lại thì
  // tiến trình cha từ chối: chờ ngắn dần tới sát hạn rồi chạy tiếp, để script còn kịp trả phần đã có.
  let timers = 0; const live = new Set();
  missing("setTimeout", (fn, ms = 0, ...args) => {
    if (typeof fn !== "function") throw new TypeError("setTimeout cần một hàm.");
    const id = ++timers; live.add(id);
    (async () => {
      let left = Math.max(0, Number(ms) || 0), step = 60000;
      do {
        const part = Math.min(left, step);
        try { await ask({ type: "wait", ms: part }); left -= part; }
        catch { if (part < 500) break; step = part / 2; }
      } while (left > 0 && live.has(id));
      if (live.delete(id)) fn(...args);
    })().catch((e) => console.log("Lỗi trong setTimeout: " + String(e && e.message || e)));
    return id;
  });
  missing("clearTimeout", (id) => { live.delete(id); });
  missing("log", console.log);
  // t.read() trả chuỗi, còn mọi tool đọc khác trả {text}: 169 trên 267 script thật dùng t.read() viết thêm .text (13 đến 24/12/2026).
  // Chuỗi thường thì .text là undefined, script cứ thế chạy tiếp với trang rỗng.
  Object.defineProperty(String.prototype, "text", { get() { return String(this); }, enumerable: false, configurable: true });

  // Chữ và byte.
  const utf8 = (text) => {
    const out = [];
    for (const ch of String(text)) {
      let c = ch.codePointAt(0);
      if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | c >> 6, 0x80 | c & 63);
      else if (c < 0x10000) out.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
      else out.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    }
    return out;
  };
  const joinChars = (codes) => { let s = ""; for (let i = 0; i < codes.length; i += 8192) s += String.fromCharCode.apply(null, codes.slice(i, i + 8192)); return s; };
  const fromUtf8 = (b) => {
    const out = [];
    for (let i = 0; i < b.length;) {
      const a = b[i++], more = a < 0x80 ? 0 : a >= 0xc2 && a < 0xe0 ? 1 : a >= 0xe0 && a < 0xf0 ? 2 : a >= 0xf0 && a < 0xf5 ? 3 : -1;
      let c = more === 1 ? a & 31 : more === 2 ? a & 15 : more === 3 ? a & 7 : a, k = 0;
      while (k < more && (b[i] & 0xc0) === 0x80) { c = c << 6 | b[i++] & 63; k++; }
      if (more < 0 || k < more || (more === 2 && (c < 0x800 || (c >= 0xd800 && c <= 0xdfff))) || (more === 3 && (c < 0x10000 || c > 0x10ffff))) c = 0xfffd;
      if (c > 0xffff) { c -= 0x10000; out.push(0xd800 | c >> 10, 0xdc00 | c & 1023); } else out.push(c);
    }
    return joinChars(out);
  };
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const toB64 = (b) => {
    let s = "";
    for (let i = 0; i < b.length; i += 3) {
      const n = b[i] << 16 | (b[i + 1] || 0) << 8 | (b[i + 2] || 0);
      s += B64[n >> 18] + B64[n >> 12 & 63] + (i + 1 < b.length ? B64[n >> 6 & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
    }
    return s;
  };
  const fromB64 = (text) => {
    const out = []; let n = 0, bits = 0;
    for (const ch of String(text).replace(/-/g, "+").replace(/_/g, "/")) {
      const v = B64.indexOf(ch); if (v < 0) continue;
      n = n << 6 | v; bits += 6;
      if (bits >= 8) { bits -= 8; out.push(n >> bits & 255); n &= (1 << bits) - 1; }
    }
    return out;
  };
  const codes = (text) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
  const encode = (text, enc) => {
    switch (String(enc || "utf8").toLowerCase()) {
      case "utf8": case "utf-8": return utf8(text);
      case "base64": case "base64url": return fromB64(text);
      case "hex": return (text.match(/[0-9a-f]{2}/gi) || []).map((h) => parseInt(h, 16));
      case "latin1": case "binary": case "ascii": return codes(text).map((c) => c & 255);
      case "utf16le": case "utf-16le": case "ucs2": case "ucs-2": return codes(text).flatMap((c) => [c & 255, c >> 8]);
      default: throw new TypeError("Không biết kiểu mã " + enc);
    }
  };
  const decode = (b, enc) => {
    switch (String(enc || "utf8").toLowerCase()) {
      case "utf8": case "utf-8": return fromUtf8(b);
      case "base64": return toB64(b);
      case "base64url": return toB64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      case "hex": return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      case "latin1": case "binary": return joinChars(Array.from(b));
      case "ascii": return joinChars(Array.from(b, (x) => x & 127));
      case "utf16le": case "utf-16le": case "ucs2": case "ucs-2": return joinChars(Array.from({ length: b.length >> 1 }, (_, i) => b[2 * i] | b[2 * i + 1] << 8));
      default: throw new TypeError("Không biết kiểu mã " + enc);
    }
  };
  // Đủ dùng cho việc mã hóa chữ; không phải Buffer đầy đủ của Node.
  class Buffer extends Uint8Array {
    static from(value, enc) {
      const bytes = typeof value === "string" ? encode(value, enc) : value instanceof ArrayBuffer ? new Uint8Array(value) : value && value.type === "Buffer" ? value.data : Array.from(value);
      const b = new Buffer(bytes.length); b.set(bytes); return b;
    }
    static alloc(size) { return new Buffer(size); }
    static concat(list) { const b = new Buffer(list.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of list) { b.set(x, at); at += x.length; } return b; }
    static byteLength(value, enc) { return typeof value === "string" ? encode(value, enc).length : value.byteLength; }
    static isBuffer(value) { return value instanceof Buffer; }
    toString(enc, start = 0, end = this.length) { return decode(this.subarray(start, end), enc); }
    toJSON() { return { type: "Buffer", data: Array.from(this) }; }
  }
  missing("Buffer", Buffer);
  missing("btoa", (text) => {
    const s = String(text);
    if (/[^\0-\xff]/.test(s)) throw new Error("btoa chỉ nhận chữ Latin-1. Chữ có dấu: Buffer.from(chuoi).toString('base64').");
    return toB64(codes(s));
  });
  missing("atob", (text) => joinChars(fromB64(text)));
  missing("TextEncoder", class TextEncoder { get encoding() { return "utf-8"; } encode(text = "") { return Uint8Array.from(utf8(text)); } });
  missing("TextDecoder", class TextDecoder {
    constructor(label = "utf-8") { this.encoding = String(label).toLowerCase(); }
    decode(bytes = []) { return decode(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes, this.encoding).replace(/^\ufeff/, ""); }
  });

  // fs_read({...}) cũng chạy như tools.fs_read({...}).
  for (const name of toolNames) if (/^[A-Za-z_]\w*$/.test(name)) missing(name, toolFn(name));

  // Trường nào cũng đọc được bằng cả hai kiểu viết (modifiedAt, modified_at); tên phụ không hiện trong Object.keys, JSON hay {...r}.
  // Tên hiện ra thì do param-names.ts chọn: đúng tên tham số nhận nó.
  // Tên AI hay đoán cho cùng một thứ cũng vậy: fs_read trả text, script đọc content thì trước đây nhận undefined.
  // Không thêm items cho danh sách: script vẫn viết r.items || r rồi đọc entries ở bước sau.
  const guesses = [["text", "content"], ["passages", "matches"], ["code", "exitCode"], ["code", "exit_code"], ["ket_qua", "result"]];
  const twins = new Map();
  const twin = (k) => {
    if (!twins.has(k)) twins.set(k, /^[a-z]\w*_[a-z0-9]\w*$/.test(k) ? k.replace(/_+([a-z0-9])/g, (_, c) => c.toUpperCase())
      : /^[a-z][a-z0-9]*[A-Z]\w*$/.test(k) ? k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()) : "");
    return twins.get(k);
  };
  const isRow = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const both = (row) => { for (const k of Object.keys(row)) { const t = twin(k); if (t && !(t in row)) define(row, t, row[k]); } };
  // Tên máy chủ đã đổi cho khớp tham số (param-names.ts): script cũ vẫn đọc được tên cũ, ở mọi tầng.
  const keepOld = (value, old) => {
    const names = Object.entries(old), todo = [value];
    while (todo.length) {
      const v = todo.pop();
      if (isRow(v)) for (const [now, was] of names) if (Object.hasOwn(v, now) && !(was in v)) define(v, was, v[now]);
      for (const x of Array.isArray(v) ? v : Object.values(v)) if (x !== null && typeof x === "object") todo.push(x);
    }
  };
  return (value, old) => {
    if (old && value !== null && typeof value === "object") keepOld(value, old);
    if (!isRow(value)) return value;
    both(value);
    for (const [real, guess] of guesses) if (real in value && !(guess in value)) define(value, guess, value[real]);
    for (const part of Object.values(value)) for (const row of Array.isArray(part) ? part : [part]) if (isRow(row)) both(row);
    return value;
  };
})`;
