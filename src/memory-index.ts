import { foldText } from "./brain-rank.js";
import type { MemoryEntry, MemoryUnit } from "./memory-entries.js";
import { SYLLABLE, dayToken, isUnaccented, readQuery, tokenize, wordOf, type Query, type Token } from "./memory-text.js";

/**
 * Tìm trong trí nhớ dài hạn bằng chính chữ đã ghi, không cần mô hình hay mạng. Kho chỉ vài nghìn ý nên mỗi lượt quét hết
 * một lần, tính độ hiếm của chữ ngay lúc hỏi: thêm một mục là tìm được ngay, không có bảng nào phải dựng lại.
 */
export type MemoryHit = { entry: MemoryEntry; score: number; coverage: number; units: { at: number; score: number; text: string }[]; alike: number };
export type MemoryAnswer = {
  hits: MemoryHit[]; coverage: number;
  /** false: chỉ là vài mục gần giống nhất, có thể không trả lời được câu hỏi. */
  sure: boolean;
  /** Chữ được hỏi mà cả kho không có. */
  missing: string[];
  /** Kho coi như không có điều được hỏi: `hits` chỉ còn một đoạn ngắn gần nhất, để người hỏi tự thấy nó có dính gì không. */
  none?: true;
};
export type SearchOptions = { limit?: number; maxChars?: number; now?: number; source?: string; since?: number; perEntry?: number; keepWeak?: boolean; /** Chỉ tìm trong những mục này. */ among?: (entry: MemoryEntry) => boolean };

export type IndexOptions = {
  /** Chữ nằm ở tiêu đề, ở ý khác của cùng mục, ở tên nguồn thì tính bao nhiêu so với nằm ngay trong ý. */
  head: number; near: number; label: number;
  /** Chữ nằm trong tên tệp hay tên lệnh. */
  part: number;
  /** Cặp chữ liền nhau; chữ lẻ của một cặp không khớp ("đại" trong "đại diện" khi hỏi "đại hội"). */
  pair: number; alone: number;
  /** Cặp chữ tình cờ đứng cạnh nhau, và cặp chưa từng có trong kho, còn giữ bao nhiêu trọng số. */
  loosePair: number; newPair: number;
  /** Hai mức trên khi tính độ phủ, tức là khi xét kho có điều được hỏi hay không. */
  aloneCover: number; newCover: number;
  k: number; b: number; cover: number;
  recent: number; recentNow: number; days: number;
  /** Trang luật và thông tin luôn được sửa; ghi nhớ và quy trình; tệp viết một lần rồi để đó; trang tình hình khi hỏi "bây giờ". */
  page: number; note: number; other: number; state: number; pageAge: number; noteAge: number;
  /** Dấu vết của việc không có nhật ký, và lời giới thiệu ở đầu tệp nhật ký: đứng sau mục nhật ký cùng khớp như nhau. */
  job: number; top: number;
  /** Câu hỏi nêu tên dự án thì mục của dự án ấy được cộng thêm. */
  project: number;
  /** Mục đứng đầu được trả rộng hơn, tới chừng này ký tự: câu trả lời hay nằm ở ý kế bên ý khớp chữ. */
  whole: number;
  /** Độ phủ từ `enough` là chắc; dưới `floor` coi như trong trí nhớ không có; ở giữa thì chỉ đưa vài mục gần nhất kèm lời báo. */
  enough: number; floor: number; weak: number;
  /** Dưới `floor` mà còn từ chừng này thì vẫn đưa một đoạn gần nhất. */
  hint: number;
  /** Dưới `floor` mà những chữ đã khớp cộng lại đáng giá từ chừng này (ba bốn chữ hiếm) thì vẫn coi như có thể có điều được hỏi. */
  plenty: number;
  /** Như `weak`, cho mục thứ hai: một mình mục đứng đầu thì chưa biết có đúng điều được hỏi không. */
  second: number;
  /** Mục mới hơn mọi mục đã chọn, phủ ít nhất chừng này so với mục đứng đầu, thì được thêm vào. */
  fresh: number;
  /** Câu hỏi nêu một ngày: mục ghi đúng ngày ấy, và ý không dính gì tới ngày ấy. */
  onDay: number; offDay: number;
  /** Con số đứng ngay trước danh từ được hỏi số lượng. */
  counted: number;
  /** Số ký tự dành cho kết quả của một việc không ai ghi nhật ký khi nó đứng đầu; đứng sau thì một phần ba. */
  told: number;
  /** Chữ máy in ra tính bao nhiêu khi đếm một chữ hiếm hay không: độ hiếm phải theo lời người ta ghi. */
  machine: number;
  /** Câu hỏi nêu từ chừng này tên một việc trở lên là hỏi đúng việc ấy: dấu vết của nó đứng ngang mục nhật ký. */
  named: number;
};
/** Chỉnh trên khoảng 300 câu hỏi có đáp án và 50 câu không có, soạn từ nhật ký thật; quanh các mức này kết quả gần như phẳng. */
export const INDEX_DEFAULTS: IndexOptions = {
  head: 0.92, near: 0.3, label: 0.25, part: 0.7, pair: 0.57, alone: 0.65, loosePair: 0.4, newPair: 0.5, aloneCover: 0.6, newCover: 1,
  k: 0.6, b: 0.3, cover: 0.75, recent: 0.2, recentNow: 0.7, days: 15, page: 1.1, note: 1, other: 0.75, state: 1.6, pageAge: 1, noteAge: 0.5, job: 0.7, top: 0.7,
  project: 0.05, whole: 650, enough: 0.42, floor: 0.3, hint: 0.2, plenty: 2.2, weak: 0.57, second: 0.5, fresh: 0.75, onDay: 1.9, offDay: 0.6, counted: 1.35, told: 700, machine: 0.25, named: 0.8,
};

const DAY = 86_400_000;
/** Tên nguồn để so: "nâng cấp harness" tìm được "Du_an_nang_cap_Harness". */
export const plainName = (name: string) => foldText(name).replace(/[^a-z0-9]+/g, " ").trim();
const STATE = /(?:tinh_hinh|trang_thai|hien_trang|status)/i;
/** Trang luôn được sửa cho đúng hiện tại: để lâu không sửa nghĩa là vẫn đúng, không phải là đã cũ. */
export const LIVING = /(?:quy_tac|luat|thong_tin|kinh_nghiem|tinh_hinh|claude\.md|agents\.md|giong|kich_ban|phieu_ra)/i;

class Words {
  private readonly ids = new Map<string, number>();
  readonly list: string[] = [];
  id(word: string) { let id = this.ids.get(word); if (id === undefined) { id = this.list.length; this.ids.set(word, id); this.list.push(word); } return id; }
  find(word: string) { return this.ids.get(word) ?? -1; }
}
type Field = { fold: Int32Array; acc: Int32Array; loose: Uint8Array; /** Ý này có những loại điều gì (số, ngày, đường dẫn, lý do), mỗi loại một bit. */ marks: number };
type Row = { tf: Float32Array; pf: Float32Array; /** Có con số đứng ngay trước danh từ được hỏi số lượng. */ counted: boolean } | undefined;
type Want = { slot: number; acc: number; loose: boolean; weight: number };
type Phrase = { folds: number[]; accs: number[]; slots: number[]; weight: number };
/** Số chữ được hỏi có trong từng ý, từng tiêu đề, từng tên nguồn; và mỗi chữ, mỗi cặp có mặt ở bao nhiêu ý. */
export type Counts = { q: Query; entries: MemoryEntry[]; heads: Row[]; rows: Row[][]; tags: Map<string, Row>; df: Float32Array; dfPair: Float32Array; units: number; words: number };
type Scored = { n: number; at: number; score: number; cover: number; /** Giá trị của những chữ đã khớp, không trừ khi hai chữ tình cờ đứng cạnh nhau trong câu hỏi mà ở đây thì không. */ got: number };
/** Một câu hỏi đã chấm xong với mọi ý trong kho, chưa chọn ý nào để trả. */
export type Look = { counts: Counts; scored: Scored[]; worth: number[] };

export class MemoryIndex {
  private readonly folds = new Words(); private readonly accs = new Words();
  private readonly files = new Map<string, MemoryEntry[]>();
  private readonly fields = new WeakMap<object, Field>(); private readonly labels = new Map<string, Field>();
  /** Tên việc có mấy chữ mang nghĩa. */
  private readonly nameSize = new WeakMap<MemoryEntry, number>();
  private entries: MemoryEntry[] = [];
  readonly options: IndexOptions;
  constructor(options: Partial<IndexOptions> = {}) { this.options = { ...INDEX_DEFAULTS, ...options }; }

  /** Tách chữ của các mục chưa gặp. Gọi riêng từng nhóm nhỏ khi nạp tệp lớn, để máy không phải đứng chờ. */
  learn(entries: MemoryEntry[]) {
    for (const e of entries) {
      if (this.fields.has(e)) continue;
      const day = new Date(e.time), title = tokenize(e.keys ? `${e.title}. ${e.keys}` : e.title), date = dayToken(day.getDate(), day.getMonth() + 1), plain = isUnaccented(title);
      if (e.kind === "log" || e.kind === "job") title.push({ fold: date, acc: date, loose: false, at: 0, end: 0 });
      for (const u of e.units) { const tokens = tokenize(u.text), f = this.field(tokens, isUnaccented(tokens)); f.marks = marksOf(u.text); this.fields.set(u, f); }
      if (!this.labels.has(e.source)) this.labels.set(e.source, this.field(tokenize(e.source.normalize("NFC")).map(t => ({ ...t, part: false, loose: t.acc === t.fold })), false));
      if (e.kind === "job") this.nameSize.set(e, readQuery(e.title, e.time).slots.filter(s => s.fold[0] !== "@").length);
      this.fields.set(e, this.field(title, plain));
    }
  }
  /** Tách chữ ngay lúc đưa vào, để câu hỏi đầu tiên cũng thấy đủ chữ của kho. Mục dùng lại thì không tách lần nữa. */
  setFile(file: string, entries: MemoryEntry[]) { this.learn(entries); this.files.set(file, entries); this.entries = []; }
  dropFile(file: string) { if (this.files.delete(file)) this.entries = []; }
  file(file: string): MemoryEntry[] | undefined { return this.files.get(file); }
  all(): MemoryEntry[] { if (!this.entries.length) this.entries = [...this.files.values()].flat(); return this.entries; }
  get(id: string): MemoryEntry | undefined { return this.all().find(e => e.id === id); }
  stats() { const all = this.all(); return { files: this.files.size, entries: all.length, units: all.reduce((n, e) => n + e.units.length, 0), words: this.accs.list.length }; }

  private field(tokens: Token[], plain: boolean): Field {
    const n = tokens.length, f: Field = { fold: new Int32Array(n), acc: new Int32Array(n), loose: new Uint8Array(n), marks: 0 };
    tokens.forEach((t, i) => { f.fold[i] = this.folds.id(t.fold); f.acc[i] = this.accs.id(t.acc); f.loose[i] = t.part ? 2 : plain || t.loose ? 1 : 0; });
    return f;
  }

  /** Chữ không có trong kho: tìm chữ chỉ lệch một ký tự ("Bevi" và "Bevy"), vì giọng nói và gõ vội hay sai tên riêng. */
  private near(word: string): number[] {
    if (word.length < 4 || /\d|@/.test(word)) return [];
    const out: number[] = [];
    this.folds.list.forEach((w, id) => { if (Math.abs(w.length - word.length) <= 1 && w[0] === word[0] && w.length > 3 && oneOff(w, word)) out.push(id); });
    return out.slice(0, 4);
  }

  /** Đếm chữ. Phần này nặng nhất và không phụ thuộc trọng số nào. */
  count(q: Query, entries: MemoryEntry[]): Counts {
    const S = q.slots.length, P = q.pairs.length;
    const wanted = new Map<number, Want[]>(), phrases = new Map<number, Phrase[]>();
    const want = (fold: number, item: Want) => { const had = wanted.get(fold); if (had) had.push(item); else wanted.set(fold, [item]); };
    q.slots.forEach((s, slot) => {
      const id = this.folds.find(s.fold);
      if (id >= 0) want(id, { slot, acc: this.accs.find(s.acc), loose: s.loose, weight: 1 });
      else for (const close of this.near(s.fold)) want(close, { slot, acc: -1, loose: true, weight: 0.6 });
    });
    for (const e of q.expansions) {
      const folds = e.phrase.map(p => this.folds.find(p.fold)), accs = e.phrase.map(p => this.accs.find(p.acc));
      if (folds.some(id => id < 0)) continue;
      const last = folds[folds.length - 1], item = { folds, accs, slots: e.slots, weight: e.weight }, had = phrases.get(last);
      if (had) had.push(item); else phrases.set(last, [item]);
    }
    // Tên tệp hay tên lệnh gom đủ mọi chữ mà không nói gì về chúng; chỉ đáng tin bằng lời văn khi người ta đang hỏi tệp ở đâu.
    const part = q.intent.where ? 1 : this.options.part;
    const pairOf = new Map(q.pairs.map(([a, b], i) => [a * S + b, i])), tf = new Float32Array(S), pf = new Float32Array(P);
    const scan = (f: Field): Row => {
      tf.fill(0); pf.fill(0);
      let before: number[] = [], hit = false, counted = false;
      for (let i = 0; i < f.fold.length; i++) {
        const list = wanted.get(f.fold[i]), here: number[] = [];
        if (list) for (const w of list) {
          // Chữ có dấu khác nhau là chữ khác nhau; chỉ bỏ qua dấu khi một bên không viết dấu.
          const value = (w.acc >= 0 && w.acc === f.acc[i] ? w.weight : w.loose || f.loose[i] ? 0.9 * w.weight : 0.08) * (f.loose[i] === 2 ? part : 1);
          tf[w.slot] += value; hit = true;
          if (value >= 0.5) { here.push(w.slot); if (w.slot === q.counted && i > 0 && /^\d/.test(this.folds.list[f.fold[i - 1]])) counted = true; }
        }
        for (const a of before) for (const b of here) { const p = pairOf.get(a * S + b); if (p !== undefined) pf[p] += 1; }
        const ends = phrases.get(f.fold[i]);
        if (ends) for (const e of ends) {
          const start = i - e.folds.length + 1;
          if (start < 0 || !e.folds.every((id, k) => f.fold[start + k] === id && (e.accs[k] === f.acc[start + k] || f.loose[start + k] === 1 || q.plain))) continue;
          hit = true;
          for (const slot of e.slots) tf[slot] = Math.max(tf[slot], e.weight * (f.loose[i] === 2 ? part : 1));
          for (const a of e.slots) for (const b of e.slots) { const p = pairOf.get(a * S + b); if (p !== undefined) pf[p] = Math.max(pf[p], e.weight); }
        }
        before = here;
      }
      return hit ? { tf: tf.slice(), pf: pf.slice(), counted } : undefined;
    };
    const df = new Float32Array(S), dfPair = new Float32Array(P), tags = new Map<string, Row>();
    let units = 0, words = 0;
    const heads: Row[] = [], rows = entries.map(e => {
      const head = scan(this.fields.get(e)!); heads.push(head);
      if (!tags.has(e.source)) tags.set(e.source, scan(this.labels.get(e.source)!));
      return e.units.map(u => {
        const f = this.fields.get(u)!, row = scan(f), one = u.told ? this.options.machine : 1;
        units += one; words += one * f.fold.length;
        for (let s = 0; s < S; s++) if ((row && row.tf[s] >= 0.5) || (head && head.tf[s] >= 0.5)) df[s] += one;
        for (let p = 0; p < P; p++) if ((row && row.pf[p] > 0) || (head && head.pf[p] > 0)) dfPair[p] += one;
        return row;
      });
    });
    return { q, entries, heads, rows, tags, df, dfPair, units, words };
  }

  /** Chấm điểm từng ý, xếp từ cao xuống thấp. */
  rank(c: Counts, now: number, o: IndexOptions = this.options): { scored: Scored[]; worth: number[] } {
    const { q, entries, heads, rows, df, dfPair, units } = c, S = q.slots.length, P = q.pairs.length;
    const average = c.words / Math.max(1, units), top = Math.log(1 + units / 0.5), rare = (n: number) => Math.log(1 + (units - n + 0.5) / (n + 0.5)) / top;
    // Hai chữ hay đi cùng nhau ("đại hội", "dự án") là một từ; hai chữ tình cờ đứng cạnh nhau trong câu hỏi thì gần như không nói lên gì.
    const bond = (a: number, b: number, both: number) => both ? Math.min(1, Math.max(o.loosePair, 2 * Math.log(both * units / (df[a] * df[b] || 1)) / Math.log(units / both + 1))) : o.newPair;
    const worth = q.slots.map((s, i) => s.weight * rare(df[i])), bonds = q.pairs.map(([a, b], p) => bond(a, b, dfPair[p]));
    const pairWorth = q.pairs.map(([a, b], p) => Math.min(q.slots[a].weight, q.slots[b].weight) * rare(dfPair[p]) * bonds[p]);
    const paired = q.slots.map((_, s) => q.pairs.flatMap(([a, b], p) => a === s || b === s ? [p] : []));
    // Chữ lẻ của một từ ghép thật thì mất nghĩa; chữ lẻ của hai chữ tình cờ cạnh nhau thì không.
    const aloneAt = paired.map(list => 1 - (1 - o.alone) * list.reduce((m, p) => dfPair[p] ? Math.max(m, bonds[p]) : m, 0));
    // Yêu cầu dài có nhiều chữ chung chung: đo độ phủ trên những chữ đáng giá nhất thôi.
    const order = [...worth.keys()].sort((a, b) => worth[b] - worth[a]), best = order.slice(0, q.long ? 8 : S), heard = new Set(order.filter(s => df[s]).slice(0, q.long ? 8 : S));
    // Độ phủ khắt khe hơn điểm: cặp chữ chưa từng có trong kho và chữ lẻ của một cặp là dấu hiệu kho không có điều được hỏi.
    const pairCover = q.long ? pairWorth.map(() => 0) : q.pairs.map(([a, b], p) => Math.min(q.slots[a].weight, q.slots[b].weight) * rare(dfPair[p]) * (dfPair[p] ? Math.max(bonds[p], o.loosePair) : o.newCover) / 2);
    const total = best.reduce((n, s) => n + worth[s], 0) + pairCover.reduce((n, w) => n + w, 0) || 1;
    const daySlots = q.slots.flatMap((s, i) => s.fold[0] === "@" ? [i] : []), dayIn = (row: Row) => !!row && daySlots.some(s => row.tf[s] >= 0.5);
    const strength = q.intent.now || q.intent.open ? o.recentNow : o.recent;
    // Câu hỏi nhắc tới tên nguồn (dự án) nào: chữ càng ít nguồn có thì càng chỉ đúng nguồn ấy.
    const hints = new Map([...c.tags.keys()].map(source => [source, 0]));
    for (let s = 0; s < S; s++) {
      const named = [...c.tags].filter(([, row]) => row && row.tf[s] >= 0.5);
      for (const [source] of named) hints.set(source, hints.get(source)! + q.slots[s].weight * Math.log(1 + c.tags.size / named.length) / Math.log(1 + c.tags.size));
    }
    const scored: Scored[] = [], around = new Float32Array(S), aroundPair = new Float32Array(P);
    entries.forEach((e, n) => {
      const head = heads[n], tag = c.tags.get(e.source), living = e.kind === "page" && LIVING.test(e.file);
      if (!head && !rows[n].some(Boolean)) return;
      around.fill(0); aroundPair.fill(0);
      for (const row of rows[n]) if (row) { for (let s = 0; s < S; s++) if (row.tf[s] > around[s]) around[s] = row.tf[s]; for (let p = 0; p < P; p++) if (row.pf[p] > aroundPair[p]) aroundPair[p] = row.pf[p]; }
      const day = new Date(e.time), sameDay = q.days.some(d => d.day === day.getDate() && d.month === day.getMonth() + 1 && (!d.year || d.year === day.getFullYear()));
      const said = e.kind === "job" && head ? q.slots.reduce((n, s, i) => n + (s.fold[0] !== "@" && head.tf[i] >= 0.5 ? 1 : 0), 0) : 0;
      const kind = (living ? o.page : e.kind === "note" ? o.note : e.kind === "page" ? o.other : e.kind === "job" ? said >= 3 && said >= o.named * this.nameSize.get(e)! ? 1 : o.job : e.line === 1 ? o.top : 1) * (living && (q.intent.now || q.intent.open) && STATE.test(e.file) ? o.state : 1) * (1 + o.project * Math.min(1, hints.get(e.source)!));
      e.units.forEach((u, at) => {
        const row = rows[n][at];
        if (!row && !head) return;
        const field = this.fields.get(u)!, size = 1 - o.b + o.b * field.fold.length / average;
        let score = 0, cover = 0, got = 0;
        for (let p = 0; p < P; p++) {
          const has = row && row.pf[p] > 0 ? 1 : head && head.pf[p] > 0 ? o.head : aroundPair[p] > 0 ? o.near : 0;
          score += o.pair * pairWorth[p] * has;
          cover += pairCover[p] * Math.max(has, tag && tag.pf[p] > 0 ? o.label : 0);
        }
        for (let s = 0; s < S; s++) {
          const own = row ? row.tf[s] : 0, inHead = head ? Math.min(1, head.tf[s]) : 0;
          let v = own ? own * (o.k + 1) / (own + o.k * size) : 0;
          v = Math.max(v, inHead * o.head, Math.min(1, around[s]) * o.near, tag ? Math.min(1, tag.tf[s]) * o.label : 0) + (own && inHead ? 0.15 : 0);
          const lone = v > 0 && paired[s].length > 0 && !paired[s].some(p => (row && row.pf[p] > 0) || (head && head.pf[p] > 0) || (tag && tag.pf[p] > 0));
          score += worth[s] * v * (lone ? aloneAt[s] : 1);
          if (!q.long || best.includes(s)) cover += worth[s] * Math.min(1, v) * (lone ? o.aloneCover : 1);
          if (heard.has(s)) got += worth[s] * Math.min(1, v) * (lone ? aloneAt[s] : 1);
        }
        cover /= total;
        score *= (1 - o.cover + o.cover * cover) * kind;
        score *= 1 + strength * Math.max(living ? o.pageAge : e.kind === "note" ? o.noteAge : 0, Math.exp(-Math.max(0, now - u.time) / DAY / o.days));
        if (q.days.length) score *= sameDay ? o.onDay : dayIn(row) || dayIn(head) ? 1 : o.offDay;
        if (row?.counted) score *= o.counted;
        if (q.part && e.clock && (sameDay || q.range)) { const hour = day.getHours() + day.getMinutes() / 60; score *= hour >= q.part[0] && hour < q.part[1] ? 1.25 : 0.8; }
        if (q.range) score *= u.time >= q.range[0] && u.time <= q.range[1] ? 1.8 : 0.5;
        score *= typeBoost(q, field.marks);
        if (score > 0) scored.push({ n, at, score, cover, got });
      });
    });
    scored.sort((a, b) => b.score - a.score || entries[b.n].time - entries[a.n].time);
    return { scored, worth };
  }

  /** Chọn những ý đáng trả: mục đứng đầu trả rộng, các mục sau mỗi mục vài ý, bỏ ý trùng, dừng khi đủ chữ. */
  pick({ counts: c, scored, worth }: Look, opts: SearchOptions = {}, o: IndexOptions = this.options): MemoryAnswer {
    const { q, entries } = c, coverage = scored.slice(0, 5).reduce((m, x) => Math.max(m, x.cover), 0);
    const missing = absentIn(c);
    const inRange = !q.range || scored.length > 0 && entries[scored[0].n].units[scored[0].at].time >= q.range[0];
    const sure = coverage >= o.enough && !missing.length && inRange;
    // Câu hỏi càng dài, càng nhiều tên lạ thì càng khó có mục nào đủ mọi chữ: dưới mức thì xem mục gần nhất đã khớp được bao nhiêu chữ đáng giá.
    const near = coverage < o.floor, nearest = scored.slice(0, 5).reduce<Scored | undefined>((a, b) => a && a.got >= b.got ? a : b, undefined);
    if (!nearest || near && nearest.got < o.plenty && !opts.keepWeak) {
      const x = coverage >= o.hint ? nearest : undefined;
      return { hits: x ? [{ entry: entries[x.n], score: x.score, coverage: x.cover, units: [{ at: x.at, score: x.score, text: focus(entries[x.n].units[x.at], q, 220, worth) }], alike: 0 }] : [], coverage, sure: false, missing, none: true };
    }

    const limit = Math.min(opts.limit ?? 5, near ? 3 : Infinity), per = opts.perEntry ?? 3, room = Math.min(opts.maxChars ?? 1800, near ? 900 : Infinity);
    const hits = new Map<number, MemoryHit>(), shown: { set: Set<number>; n: number }[] = [];
    let used = 0;
    // Hai lượt chạy định kỳ chỉ khác nhau con số: là một khi hỏi chung, là hai khi hỏi đúng một ngày hay một con số.
    const exact = q.days.length > 0 || q.intent.count || q.intent.when;
    const put = (x: Scored, max: number, cap: number): boolean => {
      const entry = entries[x.n], unit = entry.units[x.at], had = hits.get(x.n);
      if (had?.units.some(u => u.at === x.at)) return false;
      const set = new Set([...this.fields.get(unit)!.fold].filter(id => exact || !/^[@\d]/.test(this.folds.list[id])));
      const twin = shown.find(other => alike(set, other.set) >= 0.62);
      if (twin) { if (!had && twin.n !== x.n) hits.get(twin.n)!.alike++; return false; }
      // Chữ của tên việc thì đoạn nào của việc ấy cũng nói tới: không để nó kéo khung nhìn đi khỏi đầu câu kể, nơi có thứ đáng nói nhất.
      const title = unit.told ? c.heads[x.n] : undefined, text = focus(unit, q, max, title ? worth.map((w, s) => title.tf[s] >= 0.5 ? 0 : w) : worth), cost = text.length + (had ? 4 : 46 + entry.title.length);
      if (used && used + cost > cap) return false;
      used += cost; shown.push({ set, n: x.n });
      if (had) { had.units.push({ at: x.at, score: x.score, text }); had.units.sort((a, b) => a.at - b.at); }
      else hits.set(x.n, { entry, score: x.score, coverage: x.cover, units: [{ at: x.at, score: x.score, text }], alike: 0 });
      return true;
    };
    // Dấu vết của một việc: điều nó để lại đi kèm lời nhờ, vì người ta hỏi "xong chưa" mà kết quả thì không trùng chữ nào với câu hỏi.
    const tell = (n: number, most: number) => { const stop = Math.min(room, used + Math.min(most, room / 2)); entries[n].units.forEach((u, at) => { if (u.told) put({ n, at, score: 0, cover: 0, got: 0 }, 420, stop); }); };
    let lead = scored[0];
    // Dấu vết việc chỉ có lời nhờ, mà lời nhờ thì giống câu hỏi hơn mọi câu trả lời: không lấy nó làm mốc để loại các mục khác.
    const told = entries[lead.n].kind === "job" && scored.find(x => entries[x.n].kind !== "job");
    if (told && told.score >= lead.score * 0.6) { put(lead, 420, room); tell(lead.n, o.told); lead = told; }
    const entry = entries[lead.n];
    put(lead, 420, room);
    tell(lead.n, o.told);
    // Quanh ý khớp nhất: ưu tiên ý cũng khớp hay có chữ mà ý ấy còn thiếu, rồi ý ngay sau, rồi ý có đúng loại điều được hỏi (số, ngày, đường dẫn).
    const mine = new Map(scored.filter(x => x.n === lead.n).map(x => [x.at, x.score])), rows = c.rows[lead.n], all = worth.reduce((n, w) => n + w, 0) || 1;
    const adds = (at: number) => worth.reduce((n, w, s) => n + ((rows[at]?.tf[s] ?? 0) >= 0.5 && (rows[lead.at]?.tf[s] ?? 0) < 0.5 ? w : 0), 0) / all;
    const beside = entry.units.map((u, at) => ({ n: lead.n, at, cover: 0, got: 0, score: mine.get(at) ?? 0, rank: (mine.get(at) ?? 0) / lead.score + 1.5 * adds(at) + (typeBoost(q, this.fields.get(u)!.marks) - 1) * 2 + (at === lead.at + 1 ? 0.25 : at === lead.at - 1 ? 0.1 : 0) })).filter(x => x.at !== lead.at);
    for (const x of beside.sort((a, b) => b.rank - a.rank)) if (used < o.whole) put(x, 300, Math.min(room, o.whole + 120));
    const asked = askedMarks(q), marks = (x: Scored) => this.fields.get(entries[x.n].units[x.at])!.marks;
    for (const x of scored) {
      if (x.score < lead.score * (hits.size < 2 ? o.second : o.weak)) break;
      const had = hits.get(x.n);
      // Mục đứng đầu đã trả rộng: chỗ còn thừa chỉ dành cho ý khớp gần bằng ý đầu của nó.
      if (x.n === lead.n ? x.score < lead.score * 0.8 : had ? had.units.length >= per : hits.size >= limit) continue;
      if (!put(x, 340, room) || had) continue;
      tell(x.n, o.told / 3);
      if (!asked || marks(x) & asked) continue;
      // Ý khớp chữ nhất của mục này không có loại điều được hỏi (con số kèm đơn vị, ngày giờ, đường dẫn) mà ý khác của nó có.
      const answer = scored.find(y => y.n === x.n && marks(y) & asked && y.score >= x.score / 2);
      if (answer) put(answer, 220, room);
    }
    // Việc có thể đã đổi từ sau mục đứng đầu: thêm mục mới nhất của cùng nguồn, hay của trang tình hình, cũng nói về đúng điều ấy.
    if (sure && !q.days.length && !q.range) {
      const latest = Math.max(...[...hits.values()].map(h => h.entry.time));
      const newer = scored.filter(({ n, cover, score }) => cover >= lead.cover * o.fresh && score >= lead.score * 0.3 && entries[n].time > latest + DAY / 2 && (entries[n].source === entry.source || entries[n].kind === "job" || STATE.test(entries[n].file)))
        .sort((a, b) => entries[b.n].time - entries[a.n].time || b.score - a.score)[0];
      if (newer && put(newer, 260, room + 300)) tell(newer.n, o.told / 3);
    }
    return { hits: [...hits.values()], coverage, sure, missing };
  }

  /** Những mục được tìm trong lượt này. */
  scope(opts: SearchOptions): MemoryEntry[] {
    const source = opts.source ? plainName(opts.source) : "";
    return this.all().filter(e => (!source || plainName(e.source).includes(source)) && (opts.since === undefined || Math.max(e.time, ...e.units.map(u => u.time)) >= opts.since) && (!opts.among || opts.among(e)));
  }
  look(input: string | Query, entries: MemoryEntry[], now: number): Look | undefined {
    const q = typeof input === "string" ? readQuery(input, now) : input;
    if (!q.slots.length || !entries.length) return undefined;
    const counts = this.count(q, entries);
    return { counts, ...this.rank(counts, now) };
  }
  /** Trả lời một điều được hỏi bằng một hay vài cách. Mọi cách phải chấm trên cùng một danh sách mục. */
  answer(looks: Look[], opts: SearchOptions = {}): MemoryAnswer {
    // Chỉ một cách dùng chữ kho không có thì chưa phải là không có điều ấy: lấy cách mà kho biết đủ chữ làm chính.
    const main = looks.length > 1 && looks.find(look => !absentIn(look.counts).length) || looks[0];
    return main ? this.pick(looks.length > 1 ? { ...main, scored: fuse(looks) } : main, opts) : { hits: [], coverage: 0, sure: false, missing: [] };
  }
  search(input: string | Query, opts: SearchOptions = {}): MemoryAnswer {
    const look = this.look(input, this.scope(opts), opts.now ?? Date.now());
    return this.answer(look ? [look] : [], opts);
  }
}

/** Chữ được hỏi mà cả kho không có: nói ra, để AI không lấy mục gần giống làm câu trả lời. */
function absentIn({ q, df }: Counts): string[] {
  // Tên ghép ("QuanLyKho") mà kho có từng phần của nó thì không coi là thiếu.
  const known = new Set(q.slots.flatMap((s, i) => df[i] ? [s.at] : []));
  // Một tiếng đứng lẻ ("chi") không nói lên gì: kèm tiếng sau nó ("chi nhánh").
  const named = (i: number) => { const next = !q.slots[i].share && SYLLABLE.test(q.slots[i].fold) && q.pairs.find(([a]) => a === i); return next ? `${q.slots[i].shown} ${q.slots[next[1]].shown}` : q.slots[i].shown; };
  return [...new Set(q.slots.flatMap((s, i) => !known.has(s.at) && s.weight / (s.share ?? 1) >= 1 && s.shown.length > 2 && !/^\d/.test(s.shown) ? [named(i)] : []))];
}
/** Vài cách hỏi cho một điều: điểm tính theo ý đứng đầu của từng cách rồi lấy trung bình, nên ý nào nhiều cách cùng tìm ra thì lên trên. */
function fuse(looks: Look[]): Scored[] {
  const sum = new Map<string, Scored>();
  for (const { scored } of looks) for (const x of scored) {
    const key = `${x.n}.${x.at}`, had = sum.get(key), score = x.score / scored[0].score / looks.length, cover = x.cover / looks.length, got = x.got / looks.length;
    if (had) { had.score += score; had.cover += cover; had.got += got; } else sum.set(key, { ...x, score, cover, got });
  }
  return [...sum.values()].sort((a, b) => b.score - a.score);
}
/** Hai dòng hỏi cùng một điều thì có ý chung trong năm ý đứng đầu: đúng với 91% của 176 cặp cùng nghĩa, và chỉ 0,3% của 680 cặp khác nghĩa. */
export const samePlace = (a: Look, b: Look) => a.scored.slice(0, 5).some(x => b.scored.slice(0, 5).some(y => x.n === y.n && x.at === y.at && Math.min(x.cover, y.cover) >= 0.2));

/** Câu hỏi về nơi để, số lượng, ngày giờ, lý do, việc dở hay cách làm thì ý có đúng loại điều ấy được cộng thêm chút ít. */
const TYPE: [keyof Query["intent"] | "", RegExp, number][] = [
  ["", wordOf("đính chính|thay (?:cho|mục|dòng)|đổi ý|chốt|dinh chinh|doi y|chot"), 1.05],
  ["where", /[A-Z]:\\|https?:\/\//, 1.12], ["where", wordOf("thư mục|địa chỉ|đường|thu muc|dia chi"), 1.06],
  ["count", /\d/, 1.08], ["count", /\d[\d.,]*\s*(?:đ|đồng|triệu|tỷ|%|m2|m²|kg|phút|giây|ngày|tháng|bài|video|hộ|đàn)(?![\p{L}])|giới hạn|tối đa|hạn mức/iu, 1.06],
  ["when", /\d{1,2}[/-]\d{1,2}|\d{1,2}(?:h|:)\d{0,2}|thg \d/, 1.1], ["why", wordOf("nguyên nhân|lý do|vì|do|nguyen nhan"), 1.12],
  ["open", wordOf("còn dở|việc dở|còn thiếu|còn|chưa|chờ|con do|viec do|cho duyet|cho anh|cho chi|chua"), 1.25], ["how", wordOf("lệnh|chạy|dùng|bằng|bước|cách"), 1.05],
];
const marksOf = (text: string) => TYPE.reduce((bits, [, pattern], i) => pattern.test(text) ? bits | 1 << i : bits, 0);
const typeBoost = (q: Query, marks: number) => TYPE.reduce((boost, [intent, , times], i) => marks & 1 << i && (!intent || q.intent[intent]) ? boost * times : boost, 1);
/** Dấu hiệu rõ nhất của điều được hỏi: đường dẫn, con số kèm đơn vị, ngày giờ, lý do. Con số trơ trọi thì ý nào cũng có. */
const askedMarks = (q: Query) => TYPE.reduce((bits, [intent, pattern], i) => intent && !["open", "how"].includes(intent) && q.intent[intent] && pattern.source !== "\\d" ? bits | 1 << i : bits, 0);
const alike = (a: Set<number>, b: Set<number>) => { if (!a.size || !b.size) return 0; let same = 0; for (const x of a) if (b.has(x)) same++; return same / (a.size + b.size - same); };
function oneOff(a: string, b: string): boolean {
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return true;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
}
/** Ý dài hơn `max` thì chỉ lấy đoạn liền nhau có nhiều chữ được hỏi nhất, và không cắt ngay sau chữ ấy: câu trả lời thường đứng liền đó. */
function focus(unit: MemoryUnit, q: Query, max: number, worth: number[]): string {
  // Câu kể kết quả mở bằng độ chắc của nó ("Có lẽ", "chưa ai kiểm"): cắt ở đâu cũng phải còn phần ấy.
  const label = unit.told ? /^.{1,90}?: /.exec(unit.text)?.[0] ?? "" : "", text = unit.text.slice(label.length); max -= label.length;
  if (text.length <= max * 1.12) return unit.text;
  const tokens = tokenize(text), plain = isUnaccented(tokens), starts = [0];
  for (const m of text.matchAll(/[.;!?]\s+|,\s+|\s[-–·|]\s+/g)) starts.push(m.index! + m[0].length);
  const marks = tokens.flatMap(t => { const key = q.slots.findIndex(s => s.loose || t.loose || plain ? s.fold === t.fold : s.acc === t.acc); return key < 0 || !worth[key] ? [] : [{ at: t.at, end: t.end, key }]; });
  let best = 0, bestScore = -1, last = 0;
  for (const start of starts) {
    if (start && text.length - start < max * 0.4) break;
    const inside = marks.filter(m => m.at >= start && m.end <= start + max - 40), score = [...new Set(inside.map(m => m.key))].reduce((n, i) => n + worth[i], 0) + inside.length * 0.02 + (start === 0 ? 0.01 : 0);
    if (score > bestScore) { best = start; bestScore = score; last = inside.length ? inside[inside.length - 1].end : 0; }
  }
  let end = Math.min(text.length, best + max);
  if (end < text.length) { const cut = Math.max(text.lastIndexOf(". ", end), text.lastIndexOf("; ", end), text.lastIndexOf(", ", end)); end = cut > best + max * 0.6 && cut > last + 40 ? cut + 1 : text.lastIndexOf(" ", end); }
  return `${label}${best ? "… " : ""}${text.slice(best, end).trim()}${end < text.length ? " …" : ""}`;
}
