// 0.37.0: tinh_toan — máy tính số thập phân chính xác cho AI (tiền VNĐ, %, lãi, khấu hao, VAT, phân bổ, cột Excel/CSV).
// Mọi phép tính dùng BigInt (số nguyên lớn + số chữ số thập phân), không qua số thực dấu phẩy động,
// nên 0,1 + 0,2 = 0,3 và tổng hàng nghìn dòng tiền không lệch 1 đồng. Không cần mạng, không ghi tệp.

export type CheDoLamTron = "nua_len" | "nua_chan" | "len" | "xuong" | "cat";
const CHE_DO: CheDoLamTron[] = ["nua_len", "nua_chan", "len", "xuong", "cat"];
const SCALE_CHIA = 30;   // số chữ số thập phân giữ lại khi phép chia không hết
const SCALE_TOI_DA = 60; // chặn số quá dài do nhân dồn

/** Số thập phân chính xác: giá trị = i / 10^s. */
export class So {
  constructor(readonly i: bigint, readonly s: number) {}
  static ZERO = new So(0n, 0);
  static from(v: string | number | bigint | So): So {
    if (v instanceof So) return v;
    if (typeof v === "bigint") return new So(v, 0);
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new Error(`Số không hợp lệ: ${v}`);
      return So.parse(numberToPlain(v));
    }
    return So.parse(v);
  }
  /** Đọc số dạng máy: -1234.5, 1_000_000, 1e6, 12.5e-3. */
  static parse(text: string): So {
    const t = String(text).trim().replace(/_/g, "");
    const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(t);
    if (!m || (!m[2] && !m[3])) throw new Error(`Không đọc được số "${text}"`);
    const frac = m[3] ?? "";
    let s = frac.length;
    let i = BigInt((m[2] || "0") + frac);
    const e = m[4] ? Number(m[4]) : 0;
    if (Math.abs(e) > 100) throw new Error(`Số mũ quá lớn: ${text}`);
    if (e > 0) { if (e >= s) { i *= 10n ** BigInt(e - s); s = 0; } else s -= e; }
    else if (e < 0) s += -e;
    if (m[1] === "-") i = -i;
    return new So(i, s).gon();
  }
  gon(): So { let { i, s } = this; while (s > 0 && i % 10n === 0n) { i /= 10n; s--; } return s === this.s ? this : new So(i, s); }
  private static canh(a: So, b: So): [bigint, bigint, number] {
    const s = Math.max(a.s, b.s);
    return [a.i * 10n ** BigInt(s - a.s), b.i * 10n ** BigInt(s - b.s), s];
  }
  cong(b: So): So { const [x, y, s] = So.canh(this, b); return new So(x + y, s).gon(); }
  tru(b: So): So { const [x, y, s] = So.canh(this, b); return new So(x - y, s).gon(); }
  nhan(b: So): So {
    const r = new So(this.i * b.i, this.s + b.s).gon();
    return r.s > SCALE_TOI_DA ? r.lamTron(SCALE_TOI_DA, "nua_len") : r;
  }
  /** Chia; gan_dung = true khi phải cắt bớt chữ số (phép chia không hết). */
  chia(b: So, scale = SCALE_CHIA): { kq: So; gan_dung: boolean } {
    if (b.i === 0n) throw new Error("Chia cho 0");
    // this/b = (this.i * 10^b.s) / (b.i * 10^this.s)
    let tu = this.i * 10n ** BigInt(b.s), mau = b.i * 10n ** BigInt(this.s);
    if (mau < 0n) { tu = -tu; mau = -mau; }
    const nhanTu = tu * 10n ** BigInt(scale + 1);
    const q = nhanTu / mau; const du = nhanTu % mau;
    const kq = new So(q, scale + 1).lamTron(scale, "nua_len");
    const gan_dung = du !== 0n || q % 10n !== 0n;
    return { kq: kq.gon(), gan_dung };
  }
  am(): So { return new So(-this.i, this.s); }
  dau(): number { return this.i > 0n ? 1 : this.i < 0n ? -1 : 0; }
  ss(b: So): number { const [x, y] = So.canh(this, b); return x > y ? 1 : x < y ? -1 : 0; }
  laSoNguyen(): boolean { return this.gon().s === 0; }
  /** Làm tròn tới n chữ số thập phân (n âm: tới hàng chục, trăm, nghìn...). */
  lamTron(n: number, che_do: CheDoLamTron = "nua_len"): So {
    if (n >= this.s) return this;
    const bo = BigInt(this.s - n); const p = 10n ** bo;
    let q = this.i / p; const du = this.i % p; // BigInt chia cắt về 0
    if (du !== 0n) {
      const duong = this.i > 0n;
      const absDu = du < 0n ? -du : du; const nua = absDu * 2n;
      let tang = false;
      switch (che_do) {
        case "cat": break;
        case "len": tang = duong; break;
        case "xuong": tang = !duong; break;
        case "nua_len": tang = nua >= p; break;
        case "nua_chan": tang = nua > p || (nua === p && (q % 2n !== 0n)); break;
      }
      if (tang) q += duong ? 1n : -1n;
    }
    if (n < 0) return new So(q * 10n ** BigInt(-n), 0);
    return new So(q, n).gon();
  }
  /** Chuỗi dạng máy: 1234567.5 */
  toString(): string {
    const am = this.i < 0n; let d = (am ? -this.i : this.i).toString();
    if (this.s > 0) { d = d.padStart(this.s + 1, "0"); d = d.slice(0, -this.s) + "." + d.slice(-this.s); }
    return (am ? "-" : "") + d;
  }
  /** Chuỗi kiểu Việt Nam: 1.234.567,5 (cố định n chữ số lẻ nếu truyền). */
  vn(n?: number): string {
    const x = n === undefined ? this : this.lamTron(n);
    const [nguyen, le = ""] = x.toString().split(".");
    const am = nguyen.startsWith("-"); const so = am ? nguyen.slice(1) : nguyen;
    const nhom = so.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    const leDu = n !== undefined && n > 0 ? le.padEnd(n, "0") : le;
    return (am ? "-" : "") + nhom + (leDu ? "," + leDu : "");
  }
  toNumber(): number { return Number(this.toString()); }
}

function numberToPlain(v: number): string {
  // Số JS ngắn nhất biểu diễn đúng giá trị nhập (0.1 -> "0.1"); bỏ dạng 1e21.
  const t = String(v);
  return /e/i.test(t) ? So.parse(t).toString() : t;
}

/** Đọc số người dùng gõ hay trong tệp: "1.234.567", "1,5", "1.234,50 đ", "(500.000)", "12%". */
export function docSoTuDo(raw: unknown, kieu: "tu_dong" | "vn" | "en" = "tu_dong"): { so: So | null; mo_ho?: boolean; phan_tram?: boolean } {
  if (raw === null || raw === undefined || raw === "") return { so: null };
  if (typeof raw === "number") return Number.isFinite(raw) ? { so: So.from(raw) } : { so: null };
  if (typeof raw === "bigint") return { so: So.from(raw) };
  let t = String(raw).trim();
  if (!t) return { so: null };
  let am = false;
  const boTien = (x: string) => x.replace(/\s+/g, "").replace(/(vnđ|vnd|đồng|dong|đ|₫|usd|\$)$/i, "").replace(/^(vnđ|vnd|₫|\$)/i, "");
  t = boTien(t);
  if (/^\(.*\)$/.test(t)) { am = true; t = boTien(t.slice(1, -1)); }
  let phan_tram = false;
  if (t.endsWith("%")) { phan_tram = true; t = t.slice(0, -1); }
  if (t.startsWith("-")) { am = !am; t = t.slice(1); } else if (t.startsWith("+")) t = t.slice(1);
  if (!/^[\d.,]+$/.test(t) || !/\d/.test(t)) return { so: null };
  let mo_ho = false;
  const coCham = t.includes("."), coPhay = t.includes(",");
  let chuan: string;
  if (kieu === "vn") chuan = t.replace(/\./g, "").replace(",", ".");
  else if (kieu === "en") chuan = t.replace(/,/g, "");
  else if (coCham && coPhay) {
    // Dấu xuất hiện sau cùng là dấu thập phân.
    chuan = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else if (coCham || coPhay) {
    const dau = coCham ? "." : ",";
    const phan = t.split(dau);
    if (phan.length > 2) chuan = phan.join(""); // 1.234.567 hay 1,234,567: dấu nghìn
    else if (phan[1].length === 3 && phan[0].length >= 1 && phan[0].length <= 3 && phan[0] !== "0") { chuan = phan.join(""); mo_ho = true; } // 1.500: hiểu là nghìn
    else chuan = phan[0] + "." + phan[1];
  } else chuan = t;
  try {
    let so = So.parse(chuan);
    if (am) so = so.am();
    if (phan_tram) so = so.chia(new So(100n, 0)).kq;
    return { so, ...(mo_ho ? { mo_ho } : {}), ...(phan_tram ? { phan_tram } : {}) };
  } catch { return { so: null }; }
}

// ---------------------------------------------------------------- biểu thức

type Tok = { k: "so" | "ten" | "op" | "("  | ")" | "," | "="; v: string; vt: number };

function tachTu(src: string): Tok[] {
  const out: Tok[] = []; let i = 0;
  const s = src.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const mSo = /^(\d[\d_]*(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
    if (mSo) { out.push({ k: "so", v: mSo[0], vt: i }); i += mSo[0].length; continue; }
    const mTen = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(s.slice(i));
    if (mTen) { out.push({ k: "ten", v: mTen[0], vt: i }); i += mTen[0].length; continue; }
    if ("+-*/^%".includes(c)) { out.push({ k: "op", v: c, vt: i }); i++; continue; }
    if (c === "(" || c === ")" || c === "," || c === ";" || c === "=") { out.push({ k: c === ";" ? "," : c as any, v: c, vt: i }); i++; continue; }
    throw new Error(`Ký tự lạ "${c}" ở vị trí ${i + 1}`);
  }
  return out;
}

type Ctx = { bien: Map<string, So>; gan_dung: boolean; che_do: CheDoLamTron };

const HAM: Record<string, (ctx: Ctx, a: So[]) => So> = {};
const soNguyen = (x: So | undefined, mac: number, ten: string) => {
  if (x === undefined) return mac;
  if (!x.laSoNguyen()) throw new Error(`${ten}: số chữ số phải là số nguyên`);
  const n = Number(x.toString()); if (Math.abs(n) > 30) throw new Error(`${ten}: số chữ số quá lớn`);
  return n;
};
const can1 = (ten: string, a: So[], min: number, max: number) => {
  if (a.length < min || a.length > max) throw new Error(`${ten} cần ${min === max ? min : `${min}–${max}`} đối số, nhận ${a.length}`);
};
const lamTronHam = (ten: string, mode: CheDoLamTron | null) => (ctx: Ctx, a: So[]) => { can1(ten, a, 1, 2); return a[0].lamTron(soNguyen(a[1], 0, ten), mode ?? ctx.che_do); };
for (const t of ["lam_tron", "round", "lamtron"]) HAM[t] = lamTronHam(t, null);
for (const t of ["lam_tron_len", "ceil", "len"]) HAM[t] = lamTronHam(t, "len");
for (const t of ["lam_tron_xuong", "floor", "xuong"]) HAM[t] = lamTronHam(t, "xuong");
for (const t of ["cat", "trunc"]) HAM[t] = lamTronHam(t, "cat");
HAM.lam_tron_chan = lamTronHam("lam_tron_chan", "nua_chan");
HAM.abs = HAM.tri_tuyet_doi = (_c, a) => { can1("abs", a, 1, 1); return a[0].dau() < 0 ? a[0].am() : a[0]; };
HAM.min = HAM.nho_nhat = (_c, a) => { if (!a.length) throw new Error("min cần đối số"); return a.reduce((x, y) => (y.ss(x) < 0 ? y : x)); };
HAM.max = HAM.lon_nhat = (_c, a) => { if (!a.length) throw new Error("max cần đối số"); return a.reduce((x, y) => (y.ss(x) > 0 ? y : x)); };
HAM.tong = HAM.sum = (_c, a) => a.reduce((x, y) => x.cong(y), So.ZERO);
HAM.tb = HAM.avg = HAM.trung_binh = (c, a) => { if (!a.length) throw new Error("tb cần đối số"); const r = HAM.tong(c, a).chia(new So(BigInt(a.length), 0)); c.gan_dung ||= r.gan_dung; return r.kq; };
HAM.can = HAM.sqrt = (c, a) => { can1("can", a, 1, 1); const r = canBac2(a[0]); c.gan_dung ||= r.gan_dung; return r.kq; };
HAM.phan_tram = HAM.pct = (c, a) => { can1("phan_tram", a, 2, 2); const r = a[0].nhan(new So(100n, 0)).chia(a[1]); c.gan_dung ||= r.gan_dung; return r.kq; };
HAM.tang_giam = (c, a) => { can1("tang_giam", a, 2, 2); const r = a[1].tru(a[0]).nhan(new So(100n, 0)).chia(a[0]); c.gan_dung ||= r.gan_dung; return r.kq; };

function canBac2(x: So): { kq: So; gan_dung: boolean } {
  if (x.dau() < 0) throw new Error("Căn của số âm");
  if (x.dau() === 0) return { kq: So.ZERO, gan_dung: false };
  const sc = SCALE_CHIA + 1;
  // N = x * 10^(2*sc) -> căn nguyên của N là kết quả * 10^sc
  const N = x.i * 10n ** BigInt(2 * sc - x.s);
  let r = BigInt(Math.floor(Math.sqrt(Number(N)))) || 1n;
  for (;;) { const r2 = (r + N / r) / 2n; if (r2 === r || r2 === r + 1n || r2 === r - 1n) { r = r2; break; } r = r2; }
  while (r * r > N) r--; while ((r + 1n) * (r + 1n) <= N) r++;
  return { kq: new So(r, sc).lamTron(SCALE_CHIA).gon(), gan_dung: r * r !== N };
}

class BoDoc {
  p = 0;
  constructor(private t: Tok[], private ctx: Ctx, private src: string) {}
  peek() { return this.t[this.p]; }
  next() { return this.t[this.p++]; }
  loi(msg: string): never { const tk = this.peek(); throw new Error(`${msg}${tk ? ` ở vị trí ${tk.vt + 1} ("${this.src.slice(tk.vt, tk.vt + 12)}")` : " ở cuối biểu thức"}`); }
  bieuThuc(): So {
    let x = this.hang();
    for (let tk = this.peek(); tk && tk.k === "op" && (tk.v === "+" || tk.v === "-"); tk = this.peek()) {
      this.next(); const y = this.hang(); x = tk.v === "+" ? x.cong(y) : x.tru(y);
    }
    return x;
  }
  hang(): So {
    let x = this.motNgoi();
    for (let tk = this.peek(); tk && tk.k === "op" && (tk.v === "*" || tk.v === "/"); tk = this.peek()) {
      this.next(); const y = this.motNgoi();
      if (tk.v === "*") x = x.nhan(y); else { const r = x.chia(y); this.ctx.gan_dung ||= r.gan_dung; x = r.kq; }
    }
    return x;
  }
  motNgoi(): So {
    const tk = this.peek();
    if (tk && tk.k === "op" && (tk.v === "-" || tk.v === "+")) { this.next(); const x = this.motNgoi(); return tk.v === "-" ? x.am() : x; }
    return this.luyThua();
  }
  luyThua(): So {
    const co = this.hauTo();
    const tk = this.peek();
    if (tk && tk.k === "op" && tk.v === "^") { this.next(); const mu = this.motNgoi(); return this.mu(co, mu); }
    return co;
  }
  mu(co: So, mu: So): So {
    if (!mu.laSoNguyen()) throw new Error("Chỉ hỗ trợ số mũ nguyên (dùng can() cho căn bậc hai)");
    const n = Number(mu.toString());
    if (Math.abs(n) > 1000) throw new Error("Số mũ quá lớn (tối đa 1000)");
    let kq = new So(1n, 0);
    for (let k = 0; k < Math.abs(n); k++) kq = kq.nhan(co);
    if (n < 0) { const r = new So(1n, 0).chia(kq); this.ctx.gan_dung ||= r.gan_dung; kq = r.kq; }
    return kq;
  }
  hauTo(): So {
    let x = this.coSo();
    while (this.peek()?.k === "op" && this.peek()!.v === "%") { this.next(); x = x.chia(new So(100n, 0)).kq; }
    return x;
  }
  coSo(): So {
    const tk = this.next();
    if (!tk) this.loi("Thiếu số");
    if (tk.k === "so") return So.parse(tk.v);
    if (tk.k === "(") { const x = this.bieuThuc(); if (this.next()?.k !== ")") { this.p--; this.loi("Thiếu dấu )"); } return x; }
    if (tk.k === "ten") {
      if (this.peek()?.k === "(") {
        this.next();
        const ham = HAM[tk.v.toLowerCase()];
        if (!ham) throw new Error(`Không có hàm "${tk.v}". Hàm có: ${Object.keys(HAM).join(", ")}`);
        const args: So[] = [];
        if (this.peek()?.k !== ")") { args.push(this.bieuThuc()); while (this.peek()?.k === ",") { this.next(); args.push(this.bieuThuc()); } }
        if (this.next()?.k !== ")") { this.p--; this.loi("Thiếu dấu ) sau đối số"); }
        return ham(this.ctx, args);
      }
      const v = this.ctx.bien.get(tk.v);
      if (!v) throw new Error(`Chưa có biến "${tk.v}"`);
      return v;
    }
    this.p--; this.loi("Không đọc được");
  }
}

export type DongKetQua = { bieu_thuc: string; ten?: string; ket_qua: string; hien_thi: string; gan_dung?: boolean; loi?: string };

export function tinhBieuThuc(dong: string[], opts: { bien?: Record<string, unknown>; chu_so?: number; lam_tron?: CheDoLamTron; kieu_so?: "tu_dong" | "vn" | "en" } = {}) {
  const che_do = opts.lam_tron ?? "nua_len";
  if (!CHE_DO.includes(che_do)) throw new Error(`lam_tron phải là một trong: ${CHE_DO.join(", ")}`);
  const bien = new Map<string, So>();
  const mo_ho: string[] = [];
  for (const [k, v] of Object.entries(opts.bien ?? {})) {
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(k)) throw new Error(`Tên biến không hợp lệ: ${k}`);
    const r = docSoTuDo(v, opts.kieu_so);
    if (!r.so) throw new Error(`Biến ${k}: không đọc được số "${String(v)}"`);
    if (r.mo_ho) mo_ho.push(`${k}="${String(v)}" hiểu là ${r.so.vn()}`);
    bien.set(k, r.so);
  }
  const ket_qua: DongKetQua[] = [];
  dong.forEach((raw, idx) => {
    const src = String(raw).trim();
    if (!src) return;
    const ctx: Ctx = { bien, gan_dung: false, che_do };
    try {
      const toks = tachTu(src);
      let ten: string | undefined;
      let body = toks;
      if (toks.length > 2 && toks[0].k === "ten" && toks[1].k === "=") { ten = toks[0].v; body = toks.slice(2); }
      if (body.some(t => t.k === "=")) throw new Error("Dấu = chỉ dùng để đặt tên: ten = biểu thức");
      const bd = new BoDoc(body, ctx, src);
      let v = bd.bieuThuc();
      if (bd.peek()) bd.loi(bd.peek()!.k === "," ? "Thừa dấu phẩy (số thập phân trong biểu thức dùng dấu chấm: 1.5; số kiểu 1.234,5 thì đưa vào bien)" : "Thừa ký tự");
      if (opts.chu_so !== undefined) v = v.lamTron(opts.chu_so, che_do);
      else if (v.s > 20) v = v.lamTron(20, che_do);
      if (ten) bien.set(ten, v);
      bien.set(`kq${idx + 1}`, v); bien.set("kq", v);
      ket_qua.push({ bieu_thuc: src, ...(ten ? { ten } : {}), ket_qua: v.toString(), hien_thi: v.vn(opts.chu_so !== undefined && opts.chu_so > 0 ? opts.chu_so : undefined), ...(ctx.gan_dung ? { gan_dung: true } : {}) });
    } catch (e) {
      ket_qua.push({ bieu_thuc: src, ket_qua: "", hien_thi: "", loi: e instanceof Error ? e.message : String(e) });
    }
  });
  return { ket_qua, ...(mo_ho.length ? { mo_ho } : {}), so_loi: ket_qua.filter(k => k.loi).length };
}

// ---------------------------------------------------------------- nghiệp vụ

const S = (v: unknown, ten: string): So => {
  const r = docSoTuDo(v as any);
  if (!r.so) throw new Error(`Thiếu hoặc sai ${ten}`);
  return r.so;
};
const tien = (x: So, n = 0) => x.lamTron(n);
const out = (x: So, n?: number) => ({ so: x.toString(), hien_thi: x.vn(n) });

/** Chia tổng theo tỷ lệ, làm tròn mà tổng các phần vẫn khớp đúng (phần dư dồn cho phần lẻ lớn nhất). */
export function phanBo(tong: So, ty_le: Array<{ ten: string; ty_le: So }>, chu_so = 0) {
  if (!ty_le.length) throw new Error("ty_le rỗng");
  const sum = ty_le.reduce((a, b) => a.cong(b.ty_le), So.ZERO);
  if (sum.dau() <= 0 || ty_le.some(t => t.ty_le.dau() < 0)) throw new Error("Tỷ lệ phải không âm và tổng > 0");
  const tho = ty_le.map(t => tong.nhan(t.ty_le).chia(sum).kq);
  const tron = tho.map(x => x.lamTron(chu_so, "cat"));
  const buoc = new So(1n, chu_so);
  let con = tong.tru(tron.reduce((a, b) => a.cong(b), So.ZERO));
  const absDu = (x: So) => (x.dau() < 0 ? x.am() : x);
  const thuTu = tho.map((x, i) => ({ i, du: absDu(x.tru(tron[i])) })).sort((a, b) => b.du.ss(a.du) || a.i - b.i);
  let k = 0;
  while (con.dau() !== 0 && k < 100000) {
    const j = thuTu[k % thuTu.length].i;
    const d = con.dau() > 0 ? buoc : buoc.am();
    tron[j] = tron[j].cong(d); con = con.tru(d); k++;
  }
  return {
    phan: ty_le.map((t, i) => ({ ten: t.ten, ty_le: t.ty_le.toString(), ...out(tron[i], chu_so > 0 ? chu_so : undefined) })),
    tong: out(tron.reduce((a, b) => a.cong(b), So.ZERO)),
    khop: true,
  };
}

export function vat(so_tien: So, thue_suat_pt: So, loai: "chua_thue" | "da_thue", chu_so = 0) {
  const ts = thue_suat_pt.chia(new So(100n, 0)).kq;
  let chua: So, thue: So, tong: So;
  if (loai === "chua_thue") { chua = so_tien; thue = tien(chua.nhan(ts), chu_so); tong = chua.cong(thue); }
  else { tong = so_tien; chua = tien(tong.chia(new So(1n, 0).cong(ts)).kq, chu_so); thue = tong.tru(chua); }
  return { thue_suat: thue_suat_pt.toString() + "%", chua_thue: out(chua), tien_thue: out(thue), tong: out(tong) };
}

export function lai(args: { goc: So; lai_suat_nam_pt: So; so_thang: number; cach: "don" | "kep" | "tra_gop_deu" | "du_no_giam_dan"; ghep_lai_moi_thang?: number; chu_so?: number; lich?: boolean }) {
  const { goc, so_thang, cach } = args; const n = args.chu_so ?? 0;
  if (!Number.isInteger(so_thang) || so_thang < 1 || so_thang > 600) throw new Error("so_thang phải là số nguyên 1–600");
  const r_thang = args.lai_suat_nam_pt.chia(new So(1200n, 0)).kq; // lãi suất tháng dạng số thập phân
  const MOT = new So(1n, 0);
  if (cach === "don") {
    const tong_lai = tien(goc.nhan(r_thang).nhan(new So(BigInt(so_thang), 0)), n);
    return { cach, lai_suat_thang_pt: r_thang.nhan(new So(100n, 0)).lamTron(6).toString(), tong_lai: out(tong_lai), tong_phai_tra: out(goc.cong(tong_lai)) };
  }
  if (cach === "kep") {
    const m = args.ghep_lai_moi_thang ?? 1;
    if (!Number.isInteger(m) || m < 1 || so_thang % m !== 0) throw new Error("ghep_lai_moi_thang phải chia hết so_thang");
    const r_ky = r_thang.nhan(new So(BigInt(m), 0));
    let gt = goc; const dong: any[] = [];
    for (let k = 1; k <= so_thang / m; k++) {
      const l = gt.nhan(r_ky).lamTron(10); gt = gt.cong(l);
      if (args.lich) dong.push({ ky: k, lai: tien(l, n).toString(), cuoi_ky: tien(gt, n).toString() });
    }
    const cuoi = tien(gt, n);
    return { cach, ky_ghep_thang: m, tong_lai: out(cuoi.tru(goc)), cuoi_ky: out(cuoi), ...(args.lich ? { lich: dong } : {}) };
  }
  // Lịch trả nợ hằng tháng
  const dong: any[] = []; let du_no = goc; let tong_lai = So.ZERO; let tong_tra = So.ZERO;
  let tra_deu: So | null = null;
  if (cach === "tra_gop_deu") {
    if (r_thang.dau() === 0) tra_deu = tien(goc.chia(new So(BigInt(so_thang), 0)).kq, n);
    else {
      let p = MOT; for (let k = 0; k < so_thang; k++) p = p.nhan(MOT.cong(r_thang)).lamTron(40);
      // PMT = goc * r * p / (p - 1)
      tra_deu = tien(goc.nhan(r_thang).nhan(p).chia(p.tru(MOT), 40).kq, n);
    }
  }
  const goc_deu = cach === "du_no_giam_dan" ? tien(goc.chia(new So(BigInt(so_thang), 0)).kq, n) : null;
  for (let k = 1; k <= so_thang; k++) {
    const l = tien(du_no.nhan(r_thang), n);
    let g: So;
    if (k === so_thang) g = du_no; // kỳ cuối trả hết dư nợ, hết lệch làm tròn
    else g = cach === "tra_gop_deu" ? tra_deu!.tru(l) : goc_deu!;
    du_no = du_no.tru(g); tong_lai = tong_lai.cong(l); tong_tra = tong_tra.cong(g).cong(l);
    dong.push({ thang: k, goc: g.toString(), lai: l.toString(), tra: g.cong(l).toString(), du_no: du_no.toString() });
  }
  return {
    cach, lai_suat_thang_pt: r_thang.nhan(new So(100n, 0)).lamTron(6).toString(),
    ...(tra_deu ? { tra_moi_thang: out(tra_deu) } : {}),
    tong_lai: out(tong_lai), tong_phai_tra: out(tong_tra),
    ...(args.lich === false ? {} : { lich: dong.length > 120 ? [...dong.slice(0, 60), { "...": `${dong.length - 120} tháng giữa` }, ...dong.slice(-60)] : dong }),
  };
}

/** Hệ số điều chỉnh khấu hao số dư giảm dần theo Thông tư 45/2013/TT-BTC (Phụ lục 2). */
export function heSoSoDuGiamDan(so_nam: number) { return so_nam <= 4 ? "1.5" : so_nam <= 6 ? "2" : "2.5"; }

export function khauHao(args: { nguyen_gia: So; so_nam: number; cach: "duong_thang" | "so_du_giam_dan"; gia_tri_thu_hoi?: So; theo?: "nam" | "thang"; bat_dau?: string; he_so?: So; chu_so?: number }) {
  const { nguyen_gia, so_nam } = args; const n = args.chu_so ?? 0;
  if (!Number.isInteger(so_nam) || so_nam < 1 || so_nam > 50) throw new Error("so_nam phải là số nguyên 1–50");
  const thu_hoi = args.gia_tri_thu_hoi ?? So.ZERO;
  const phai_kh = nguyen_gia.tru(thu_hoi);
  if (phai_kh.dau() <= 0) throw new Error("Nguyên giá phải lớn hơn giá trị thu hồi");
  const theo = args.theo ?? "nam";
  let bd: { y: number; m: number } | null = null;
  if (args.bat_dau) { const m = /^(\d{4})-(\d{1,2})/.exec(args.bat_dau); if (!m || +m[2] < 1 || +m[2] > 12) throw new Error("bat_dau dạng YYYY-MM"); bd = { y: +m[1], m: +m[2] }; }
  const nhan = (k: number) => {
    if (!bd) return theo === "nam" ? `Năm ${k}` : `Tháng ${k}`;
    if (theo === "nam") return `${bd.y + k - 1}`;
    const t = bd.m - 1 + (k - 1); return `${String(t % 12 + 1).padStart(2, "0")}/${bd.y + Math.floor(t / 12)}`;
  };
  // Mức theo năm
  const nam: So[] = [];
  let he_so: string | undefined;
  if (args.cach === "duong_thang") {
    const muc = tien(phai_kh.chia(new So(BigInt(so_nam), 0)).kq, n);
    for (let k = 1; k <= so_nam; k++) nam.push(k === so_nam ? phai_kh.tru(muc.nhan(new So(BigInt(so_nam - 1), 0))) : muc);
  } else {
    const hs = args.he_so ?? So.parse(heSoSoDuGiamDan(so_nam)); he_so = hs.toString();
    const ty_le = hs.chia(new So(BigInt(so_nam), 0)).kq;
    let con = phai_kh;
    for (let k = 1; k <= so_nam; k++) {
      const giam = tien(con.nhan(ty_le), n);
      const deu = tien(con.chia(new So(BigInt(so_nam - k + 1), 0)).kq, n);
      // TT45: khi mức theo số dư giảm dần ≤ (giá trị còn lại / số năm còn lại) thì từ năm đó chia đều.
      let m = giam.ss(deu) <= 0 ? deu : giam;
      if (k === so_nam) m = con;
      nam.push(m); con = con.tru(m);
    }
  }
  const dong: any[] = []; let luy_ke = So.ZERO; let thang_dau: So | null = null;
  if (theo === "nam") {
    nam.forEach((m, i) => { luy_ke = luy_ke.cong(m); dong.push({ ky: nhan(i + 1), khau_hao: m.toString(), luy_ke: luy_ke.toString(), con_lai: nguyen_gia.tru(luy_ke).toString() }); });
  } else {
    let k = 0;
    nam.forEach((m) => {
      const thang = tien(m.chia(new So(12n, 0)).kq, n);
      for (let j = 1; j <= 12; j++) {
        k++; const x = j === 12 ? m.tru(thang.nhan(new So(11n, 0))) : thang; thang_dau ??= x;
        luy_ke = luy_ke.cong(x); dong.push({ ky: nhan(k), khau_hao: x.toString(), luy_ke: luy_ke.toString(), con_lai: nguyen_gia.tru(luy_ke).toString() });
      }
    });
  }
  return {
    cach: args.cach, ...(he_so ? { he_so, can_cu: "Hệ số theo Thông tư 45/2013/TT-BTC: ≤4 năm 1,5; >4–6 năm 2,0; >6 năm 2,5. Kiểm lại nếu văn bản đã thay đổi." } : {}),
    muc_nam_dau: out(nam[0]), ...(thang_dau ? { muc_thang_dau: out(thang_dau) } : {}),
    tong_khau_hao: out(luy_ke), khop: luy_ke.ss(phai_kh) === 0,
    lich: dong.length > 130 ? [...dong.slice(0, 60), { "...": `${dong.length - 120} kỳ giữa` }, ...dong.slice(-60)] : dong,
  };
}

// ---------------------------------------------------------------- cột Excel/CSV

export type ThongKeCot = { cot: string; tieu_de?: string; dem: number; tong: ReturnType<typeof out>; tb?: ReturnType<typeof out>; min?: string; max?: string; bo_qua: number; mau_bo_qua: Array<{ hang: number; gia_tri: string }>; mo_ho: number; mau_mo_ho: Array<{ hang: number; gia_tri: string; hieu_la: string }> };

/** Thống kê một cột từ các ô đã đọc (giá trị thô). hang = số hàng trong tệp. */
export function thongKeCot(cot: string, tieu_de: string | undefined, o: Array<{ hang: number; v: unknown }>, kieu: "tu_dong" | "vn" | "en" = "tu_dong", chu_so?: number): ThongKeCot {
  let tong = So.ZERO, dem = 0, mn: So | null = null, mx: So | null = null, bo_qua = 0, mo_ho = 0;
  const mau_bo_qua: ThongKeCot["mau_bo_qua"] = [], mau_mo_ho: ThongKeCot["mau_mo_ho"] = [];
  for (const { hang, v } of o) {
    if (v === null || v === undefined || (typeof v === "string" && !v.trim())) continue;
    const r = docSoTuDo(v, kieu);
    if (!r.so) { bo_qua++; if (mau_bo_qua.length < 5) mau_bo_qua.push({ hang, gia_tri: String(v).slice(0, 40) }); continue; }
    if (r.mo_ho) { mo_ho++; if (mau_mo_ho.length < 5) mau_mo_ho.push({ hang, gia_tri: String(v), hieu_la: r.so.vn() }); }
    tong = tong.cong(r.so); dem++;
    if (!mn || r.so.ss(mn) < 0) mn = r.so; if (!mx || r.so.ss(mx) > 0) mx = r.so;
  }
  const tb = dem ? tong.chia(new So(BigInt(dem), 0)).kq.lamTron(chu_so ?? 4) : undefined;
  return { cot, ...(tieu_de ? { tieu_de } : {}), dem, tong: out(chu_so !== undefined ? tong.lamTron(chu_so) : tong), ...(tb ? { tb: out(tb) } : {}), ...(mn ? { min: mn.toString(), max: mx!.toString() } : {}), bo_qua, mau_bo_qua, mo_ho, mau_mo_ho };
}

/** Tách CSV (tự nhận ; , hoặc tab; có ngoặc kép). */
export function tachCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, "");
  const dongDau = t.split(/\r?\n/, 1)[0] ?? "";
  const dem = (c: string) => dongDau.split(c).length - 1;
  const sep = [";", "\t", ","].sort((a, b) => dem(b) - dem(a))[0];
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function chiSoCot(cot: string): number | null {
  if (!/^[A-Za-z]{1,3}$/.test(cot)) return null;
  return cot.toUpperCase().split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
}
export function tenCot(n: number): string { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

/** Bảng 2 chiều (hàng 1-based theo tệp) → thống kê các cột yêu cầu. Cột: chữ (C, AB) hoặc chữ trên dòng tiêu đề. */
export function thongKeBang(rows: unknown[][], cots: string[], opts: { dong_tieu_de?: number; hang_tu?: number; hang_den?: number; kieu_so?: "tu_dong" | "vn" | "en"; chu_so?: number } = {}) {
  const hd = opts.dong_tieu_de ?? 1;
  const header = hd > 0 ? (rows[hd - 1] ?? []).map(x => String(x ?? "").trim()) : [];
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();
  const tu = Math.max(opts.hang_tu ?? hd + 1, 1), den = Math.min(opts.hang_den ?? rows.length, rows.length);
  return cots.map(cot => {
    let idx: number | null = null;
    const hit = header.findIndex(h => h && fold(h) === fold(cot));
    if (hit >= 0) idx = hit + 1;
    else if (header.findIndex(h => h && fold(h).includes(fold(cot))) >= 0 && fold(cot).length >= 3) idx = header.findIndex(h => fold(h).includes(fold(cot))) + 1;
    else idx = chiSoCot(cot);
    if (!idx) throw new Error(`Không thấy cột "${cot}". Tiêu đề có: ${header.filter(Boolean).slice(0, 30).join(" | ") || "(không có dòng tiêu đề)"}`);
    const o: Array<{ hang: number; v: unknown }> = [];
    for (let h = tu; h <= den; h++) o.push({ hang: h, v: (rows[h - 1] ?? [])[idx - 1] });
    return thongKeCot(tenCot(idx), header[idx - 1] || undefined, o, opts.kieu_so, opts.chu_so);
  });
}

export const CHE_DO_LAM_TRON = CHE_DO;
