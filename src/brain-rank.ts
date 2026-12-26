/**
 * Xếp hạng quy trình và ghi nhớ theo yêu cầu của người dùng.
 *
 * Cách cũ bỏ dấu rồi đếm từng âm tiết: "tra" lẫn với "trà", "thành viên" khớp nhờ mỗi chữ "thành". Chấm trên 241 yêu cầu
 * thật (13/12 đến 24/12/2026), cách đó đưa nhầm quy trình 62 lần. Ở đây so theo cụm từ, giữ dấu khi yêu cầu có dấu,
 * và chữ đứng đầu yêu cầu (việc cần làm) nặng hơn chữ ở cuối (chi tiết).
 */
export type RankField = { weight: number; text: string };
/** `keys`: từ khóa do người soạn đặt. `fields[0]` là tên, `fields[1]` là lúc nào dùng. */
export type RankDoc<T> = { item: T; keys: string[]; fields: RankField[] };
/** `chac`: số bằng chứng mạnh (cụm từ khóa trọn vẹn, động từ đầu câu). `tron`: mục này nhắc tới mọi chữ có nghĩa của yêu cầu. */
export type Ranked<T> = { item: T; diem: number; chac: number; tron: boolean };

const split = (text: string) => new Set(text.split(" "));
/** Từ quá chung: không nói lên việc gì khi đứng một mình hay ở hai đầu một cụm. */
const STOP = split("tôi bạn mình anh em chị hãy giúp hộ làm việc này đó kia ấy đây nọ như hôm qua trước sau rồi chưa xong nhé với cho của và là thì sẽ cần muốn được " +
  "đã đang một hai ba những các có không nào sao thế gì về trên dưới trong ra từ đến ngay lại đi nữa luôn nhanh nhất theo phải để xử lý vào lên xuống khi nếu mà bị bởi tại cái con chỉ hết mọi mới cũ " +
  "xem nên hay hoặc cùng ở do vì nó họ ta mỗi từng đủ thêm bằng người ngày giờ");
/** Cụm có trong đủ loại việc: vẫn tính, nhưng không đủ để chọn một quy trình. */
const COMMON = new Set(["rà soát", "kiểm tra", "báo cáo", "kế hoạch", "quyết định", "dự án", "hồ sơ", "văn bản", "tài liệu", "thông tin", "danh sách", "nội dung", "thư mục"]);
/** Nói về hình thức văn bản. "mẫu" đứng một mình có nghĩa khác (mẫu video, bộ mẫu số liệu) nên chỉ tính khi là "từ mẫu", "theo mẫu". */
const FORM = /(?:^| )(?:thể thức|định dạng|format|quốc hiệu|tiêu ngữ|từ mẫu|theo mẫu|mẫu đơn vị|mẫu cơ quan)(?: |$)/;
const FORM_FOLDED = /(?:^| )(?:the thuc|dinh dang|format|quoc hieu|tieu ngu|tu mau|theo mau|mau don vi|mau co quan)(?: |$)/;
const REVIEW_ASKED = /(?:^| )(?:ra soat|kiem tra|doi chieu|xem lai|soat lai|danh gia)(?: |$)/;
const REVIEW_KNOWN = /(?:^| )(?:rà|kiểm|soát|đối chiếu|xem|đánh giá|theo dõi)(?: |$)/;

export const foldText = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
const plainWords = (text: string) => text.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const STOP_FOLDED = new Set([...STOP].map(foldText));
const COMMON_FOLDED = new Set([...COMMON].map(foldText));
/** Một âm tiết tiếng Việt đã bỏ dấu; chữ nằm ngoài khuôn này (excel, harness, pdf, 3d) tự nó đã có nghĩa. */
const SYLLABLE = /^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?[aeiouy]{1,3}(?:ch|ng|nh|[cmnpt])?$/;
const isForeign = (word: string) => !/^\d+$/.test(word) && word.length > 1 && !SYLLABLE.test(foldText(word));

const TELEX = /^(?:(dd|ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])([aeiouyw][a-z]*)|([aeiouy][a-z]*))$/;
/** Phần vần đã bỏ dấu của một âm tiết tiếng Việt, và phụ âm cuối. */
const RHYME = /^(?:[aeiouy]|a[iouy]|e[ou]|i[aeu]|o[aeio]|u[aeiouy]|ye|[iy]eu|oa[ioy]|oeo|uay|uo[iu]|uy[aeu])(ch|ng|nh|[cmnpt])?$/;
/** Phím chỉ có khi gõ Telex. Dấu sắc, hỏi, ngã (s, r, x) ở cuối chữ thì tiếng Anh cũng có nên không tính. */
const TELEX_SURE = /^dd|[fj]|aa|uw|.w(?!s$)[a-z]|iws|oo(?:i|ng)|[iy]ee|ee(?:ng|nh|u)/;
/** Chữ tiếng Anh hay lẫn trong câu mà trùng với cách gõ Telex của một chữ khác. */
const NOT_TELEX = split("of if test text post posts list lists last best rest host cost docs box max mix tax gas bus us news new now view how low row raw law own owns two swap down town tree room see user users six gif def");
/** "ddocj" thành "doc", "nhaawsn" thành "nhan"; không phải Telex thì null. */
function telexWord(word: string): string | null {
  const m = TELEX.exec(word);
  if (!m || NOT_TELEX.has(word)) return null;
  const start = m[1] ?? "", typed = m[2] ?? m[3], tone = typed.replace(/[^sfrxj]/g, "");
  if (tone.length > 1 || /we|[ao]wa/.test(typed)) return null;
  // w sau a, o, u là dấu của chữ ấy; không thì tự nó là chữ ư.
  let rhyme = typed.replace(/[sfrxjz]/g, "").replace(/w/g, (_w, at: number, all: string) => /[aou]/.test(all.slice(0, at)) ? "" : "u").replace(/([aeo])\1/g, "$1");
  if (start === "d") rhyme = rhyme.replace(/d/g, "");
  // Gõ dấu mũ sau cùng: "vietej", "mauax".
  rhyme = rhyme.replace(/^(.*([aeo]).+)\2$/, "$1");
  const end = RHYME.exec(rhyme), plain = (start === "dd" ? "d" : start) + rhyme;
  // Vần tắc (c, ch, p, t) chỉ mang dấu sắc hoặc nặng: "left", "text", "sort" không phải tiếng Việt.
  return !end || plain === word || /^(?:c|ch|p|t)$/.test(end[1] ?? "") && /[frx]/.test(tone) ? null : plain;
}
/**
 * Người dùng hay gõ khi chưa bật bộ gõ: "ddocj toafn booj tin nhaawsn" là "đọc toàn bộ tin nhắn". Trả câu không dấu, đủ để so quy trình.
 * Câu đã có dấu, hoặc không có chữ nào chắc chắn là Telex, thì giữ nguyên.
 */
export function plainTelex(text: string): string {
  if (foldText(text) !== text.normalize("NFC").toLowerCase()) return text;
  const words = text.match(/[A-Za-z]+/g) ?? [];
  if (!words.some(word => TELEX_SURE.test(word.toLowerCase()) && telexWord(word.toLowerCase()))) return text;
  return text.replace(/[A-Za-z]+/g, word => telexWord(word.toLowerCase()) ?? word);
}

/** Đường dẫn và tên tệp chỉ giữ đuôi, liên kết chỉ giữ tên trang: "D:\HTX\HO_SO_CAN_IN\a.docx" không phải việc in. */
const withoutPaths = (text: string) => text
  .replace(/https?:\/\/(?:www\.)?([\w-]+)[^\s,;)]*/gi, " $1 ")
  .replace(/[A-Za-z]:[\\/][^\s,;)"']*?(?:\.(\w{2,5}))?(?=[\s,;)"']|$)/g, (_all, ext) => ext ? ` ${ext} ` : " ")
  .replace(/[^\s,;("']*[\w)]\.(docx?|xlsx?|pdf|csv|pptx?|mp4|md|txt|json|py|js|ts|ps1|png|jpe?g)\b/gi, " $1 ");

export type RankOptions = {
  key: number; long: number; name: number; when: number; foreign: number; lead: number; topic: number; form: number;
  near: number; mid: number; far: number;
  /** Chọn hẳn khi đủ điểm, đủ bằng chứng và hơn mục kế tiếp; hoặc điểm vừa phải nhưng bỏ xa mục kế tiếp. */
  enough: number; proof: number; ahead: number; fair: number; fairProof: number; farAhead: number;
};
export const RANK_DEFAULTS: RankOptions = {
  key: 5, long: 0.5, name: 3, when: 2, foreign: 0.5, lead: 1.2, topic: 0.35, form: 3,
  near: 6, mid: 0.75, far: 0.4, enough: 4.4, proof: 0.7, ahead: 1.3, fair: 2.8, fairProof: 0.6, farAhead: 2.5,
};

/** Vị trí cụm từ trong yêu cầu; cho phép xen một chữ ("đọc tệp PDF" vẫn là "đọc PDF"), từ bốn chữ trở lên thì cho đảo thứ tự. */
function findPhrase(asked: string[], parts: string[]): { at: number; exact: boolean } | undefined {
  for (let i = 0; i + parts.length <= asked.length; i++) if (parts.every((part, k) => asked[i + k] === part)) return { at: i, exact: true };
  if (parts.length < 2) return undefined;
  const width = parts.length + (parts.length > 3 ? 2 : 1);
  for (let i = 0; i < asked.length; i++) {
    const view = asked.slice(i, i + width);
    if (!parts.includes(view[0])) continue;
    if (parts.length > 3) { if (parts.every(part => view.includes(part))) return { at: i, exact: false }; continue; }
    let from = 0;
    if (parts.every(part => { const at = view.indexOf(part, from); from = at + 1; return at >= 0; })) return { at: i, exact: false };
  }
  return undefined;
}

export function rankDocs<T>(query: string, docs: RankDoc<T>[], options: Partial<RankOptions> = {}): Ranked<T>[] {
  const o = { ...RANK_DEFAULTS, ...options };
  const cleaned = plainTelex(withoutPaths(query));
  const accented = foldText(cleaned) !== cleaned.normalize("NFC").toLowerCase();
  const words = (text: string): string[] => plainWords(accented ? text : foldText(text));
  const stop = accented ? STOP : STOP_FOLDED, common = accented ? COMMON : COMMON_FOLDED;
  const asked = words(cleaned).slice(0, 160);
  if (!asked.length) return [];
  const place = (i: number) => i < o.near ? 1 : i < 30 ? o.mid : o.far;
  const pairs = new Map<string, number>(), singles = new Map<string, number>();
  asked.forEach((word, i) => {
    if (stop.has(word)) return;
    if (!singles.has(word)) singles.set(word, place(i));
    const next = asked[i + 1];
    if (next && !stop.has(next) && !pairs.has(`${word} ${next}`)) pairs.set(`${word} ${next}`, place(i));
  });
  const formal = accented ? FORM : FORM_FOLDED;
  const first = asked.slice(0, 4).find(word => !stop.has(word)), form = formal.test(asked.join(" "));
  const spaced = (text: string) => ` ${text.split(/[.,;:()|]+/).map(part => words(part).join(" ")).join(" | ")} `;
  const read = docs.map(d => {
    const keys = [...new Set(d.keys.map(k => words(k).join(" ")).filter(Boolean))];
    const fields = [` ${keys.join(" | ")} `, ...d.fields.map(f => spaced(f.text))];
    return { d, keys, fields, all: fields.join(" | "), own: `${fields[1] ?? ""} ${fields[2] ?? ""}`, starts: new Set([words(d.fields[0]?.text ?? "")[0], ...keys.map(k => k.split(" ")[0])]) };
  });
  const cache = new Map<string, number>(), top = Math.log(1 + docs.length);
  // Từ chỉ có ở một mục đáng 1 điểm, từ mục nào cũng có gần như bằng 0.
  const rare = (term: string, has: (r: typeof read[number]) => boolean) => {
    let value = cache.get(term);
    if (value === undefined) cache.set(term, value = Math.log(1 + docs.length / Math.max(1, read.filter(has).length)) / top);
    return value;
  };
  const idf = (term: string) => rare(term, r => r.all.includes(` ${term} `));
  return read.map(({ d, keys, fields, own, all, starts }) => {
    let diem = 0, chac = 0;
    const covered = new Set<string>();
    for (const key of keys) {
      const parts = key.split(" "), hit = findPhrase(asked, parts);
      if (!hit) continue;
      const single = parts.length === 1, opens = hit.at < 3;
      const kind = common.has(key) ? 0.4 : single ? (opens ? 1.2 : 0.6) : 1 + o.long * (parts.length - 2);
      // Từ khóa không có mặt trong tên hay lúc dùng chỉ là chủ đề hay đi kèm (cộng đồng, hợp tác xã), không phải việc cần làm.
      const related = parts.some((part, i) => single ? own.includes(` ${part} `) : parts[i + 1] !== undefined && own.includes(` ${part} ${parts[i + 1]} `));
      diem += o.key * kind * (hit.exact ? 1 : 0.7) * (related ? 1 : o.topic) * idf(key) * place(hit.at);
      chac += (common.has(key) ? 0.3 : single ? (opens ? 1 : 0.4) : 1) * (related ? 1 : 0.5) * (hit.at < 30 ? 1 : 0.5);
      parts.forEach((part, i) => { covered.add(part); if (parts[i + 1]) covered.add(`${part} ${parts[i + 1]}`); });
    }
    const weights = [o.key * 0.6, ...d.fields.map(f => f.weight)];
    const best = (term: string) => fields.reduce((max, text, i) => weights[i] > max && text.includes(` ${term} `) ? weights[i] : max, 0);
    for (const [pair, near] of pairs) {
      const weight = covered.has(pair) ? 0 : best(pair);
      if (!weight) continue;
      diem += weight * idf(pair) * near * (common.has(pair) ? 0.4 : 1);
      if (weight >= o.when && !common.has(pair)) chac += weight >= o.name ? 0.5 : 0.3;
    }
    for (const [word, near] of singles) {
      const weight = covered.has(word) || !isForeign(word) ? 0 : best(word);
      if (weight) { diem += weight * o.foreign * idf(word) * near; if (weight >= o.name) chac += 0.25; }
    }
    if (form && [...keys, own].some(text => formal.test(text))) { diem += o.form; chac += o.fairProof; }
    if (first && diem > 0 && !covered.has(first) && starts.has(first)) { diem += o.lead * rare(`^${first}`, r => r.starts.has(first)); chac += 0.4; }
    return { item: d.item, diem, chac, tron: singles.size > 3 && [...singles.keys()].every(word => all.includes(` ${word} `)) };
  }).sort((a, b) => b.diem - a.diem);
}

/** Quy trình đủ chắc để đưa trọn các bước; không đủ chắc thì `best` trống và người gọi tự chọn trong danh sách. */
export function chooseDoc<T>(query: string, docs: RankDoc<T>[], options: Partial<RankOptions> = {}): { ranked: Ranked<T>[]; best?: T } {
  const o = { ...RANK_DEFAULTS, ...options }, ranked = rankDocs(query, docs, o), [first, second] = ranked;
  if (!first) return { ranked };
  const ratio = first.diem / Math.max(0.01, second?.diem ?? 0);
  const sure = (first.diem >= o.enough && first.chac >= o.proof && ratio >= o.ahead)
    || (first.diem >= o.fair && first.chac >= o.fairProof && ratio >= o.farAhead)
    || (first.tron && first.chac >= o.fairProof && ratio >= o.ahead);
  if (!sure) return { ranked };
  const doc = docs.find(d => d.item === first.item)!;
  // Nhờ rà lại một thứ thì không đưa quy trình soạn thứ đó.
  if (REVIEW_ASKED.test(plainWords(foldText(plainTelex(query))).join(" ")) && !REVIEW_KNOWN.test(plainWords([...doc.keys, doc.fields[0]?.text, doc.fields[1]?.text].join(" ")).join(" "))) return { ranked };
  return { ranked, best: first.item };
}
