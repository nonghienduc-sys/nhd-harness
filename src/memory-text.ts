import { foldText, plainTelex } from "./brain-rank.js";

/**
 * Chữ tiếng Việt cho trí nhớ dài hạn: tách từ mà giữ dấu, và gom các cách viết khác nhau của cùng một thứ.
 *
 * "ong" và "ông" là hai chữ khác nhau, nhưng nhật ký có mục viết không dấu, tên tệp luôn không dấu, còn người hỏi có lúc
 * gõ không dấu hoặc Telex. Nên mỗi chữ mang cả dạng có dấu, dạng không dấu và cờ `loose`: chữ này không nói lên dấu của nó.
 */
export type Token = { fold: string; acc: string; loose: boolean; /** Một mảnh của tên tệp hay tên lệnh. */ part?: boolean; at: number; end: number };

const TONE_END: Record<string, string> = {
  "oà": "òa", "oá": "óa", "oả": "ỏa", "oã": "õa", "oạ": "ọa", "oè": "òe", "oé": "óe", "oẻ": "ỏe", "oẽ": "õe", "oẹ": "ọe",
  "uỳ": "ùy", "uý": "úy", "uỷ": "ủy", "uỹ": "ũy", "uỵ": "ụy",
};
const Y_TO_I: Record<string, string> = { "y": "i", "ý": "í", "ỳ": "ì", "ỷ": "ỉ", "ỹ": "ĩ", "ỵ": "ị" };

/** Một chữ viết nhiều kiểu về một kiểu: "hoà" và "hòa", "kỹ" và "kĩ", "Ngọcc" và "Ngọc". Chữ đưa vào đã là chữ thường. */
export function sameSpelling(word: string): string {
  let out = word;
  if (out.length > 3 && /([gcnmpth])\1$/.test(out)) out = out.replace(/([gcnmpth])\1+$/, "$1");
  const tail = out.slice(-2);
  if (TONE_END[tail] && !out.endsWith(`q${tail}`)) out = out.slice(0, -2) + TONE_END[tail];
  if (/^(?:[hklmst]|qu)[yýỳỷỹỵ]$/.test(out)) out = out.slice(0, -1) + Y_TO_I[out.slice(-1)];
  return out;
}

const isDay = (d: number, m: number) => d >= 1 && d <= 31 && m >= 1 && m <= 12;
/** Ngày viết kiểu nào cũng thành một chữ: 2026-12-24, 24/12/2026, 24-12-2026, 24/12, ngày 24 tháng 12, 24 thg 12. */
export const dayToken = (day: number, month: number) => `@${day}/${month}`;
const UNIT_VALUE: Record<string, number> = { nghin: 1e3, ngan: 1e3, k: 1e3, trieu: 1e6, tr: 1e6, ty: 1e9, ti: 1e9 };

const PIECE = new RegExp([
  "(?<iso>\\d{4})-(?<isom>\\d{1,2})-(?<isod>\\d{1,2})(?!\\d)",
  "(?<d>\\d{1,2})[/.\\-](?<m>\\d{1,2})[/.\\-](?<y>\\d{4})(?!\\d)",
  "(?<wd>\\d{1,2})\\s*(?:tháng|thang|thg)\\s*(?<wm>\\d{1,2})(?!\\d)",
  "(?<sd>\\d{1,2})/(?<sm>\\d{1,2})(?![\\d/])",
  "(?<![\\d.,:])(?<hour>[01]?\\d|2[0-4])(?:\\s*(?:h|giờ|gio)\\s*(?<min>[0-5]\\d)?|\\s*g\\s*(?<min2>[0-5]\\d)|:(?<min3>[0-5]\\d))(?![\\d\\p{L}])",
  "(?<pct>%|phần trăm|phan tram)",
  "(?<big>\\d{1,3}(?:\\.\\d{3})+)(?![\\d.]*\\d)",
  "(?<ver>\\d+(?:\\.\\d+){2,})",
  "(?<dec>\\d+,\\d+)",
  "(?<word>[\\p{L}\\p{M}\\p{N}]+)",
].join("|"), "giu");

/** `text` phải ở dạng NFC. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const add = (acc: string, at: number, end: number, part = false) => { if (acc) out.push({ acc, fold: foldText(acc), loose: part, part, at, end }); };
  for (const m of text.matchAll(PIECE)) {
    const g = m.groups!, at = m.index!, end = at + m[0].length;
    // Giờ viết kiểu nào cũng thành một chữ, kèm chữ "giờ" để câu hỏi "mấy giờ" gặp được nó. Phần trăm cũng vậy.
    if (g.hour) { add(`#${Number(g.hour)}:${g.min ?? g.min2 ?? g.min3 ?? "00"}`, at, end); add("giờ", at, end); continue; }
    if (g.pct) { add("%", at, end); continue; }
    const day = Number(g.isod ?? g.d ?? g.wd ?? g.sd), month = Number(g.isom ?? g.m ?? g.wm ?? g.sm);
    if (!g.word && !g.big && !g.ver && !g.dec) {
      if (isDay(day, month)) { add(dayToken(day, month), at, end); const year = g.iso ?? g.y; if (year) add(year, at, end); }
      else for (const part of m[0].match(/\d+/g) ?? []) add(part, at, end);
      continue;
    }
    if (g.big) { add(g.big.replace(/\./g, ""), at, end); continue; }
    if (g.ver || g.dec) { add(g.ver ?? g.dec, at, end); continue; }
    const raw = g.word, before = text[at - 1], after = text[end];
    // "200tr", "50k", "104dan": tách số khỏi chữ liền sau.
    const glued = /^(\d+)(\p{L}+)$/u.exec(raw);
    if (glued) { add(glued[1], at, at + glued[1].length); word(glued[2], at + glued[1].length, end); continue; }
    word(raw, at, end, before === "_" || after === "_");
  }
  return out;

  function word(raw: string, at: number, end: number, joined = false) {
    const lower = raw.toLowerCase(), acc = sameSpelling(lower);
    const value = UNIT_VALUE[foldText(acc)], last = out[out.length - 1];
    if (value && last && /^\d+(?:,\d+)?$/.test(last.fold) && at - last.end <= 1) {
      const total = Number(last.fold.replace(",", ".")) * value;
      add(acc, at, end, joined);
      if (Number.isFinite(total) && total < 1e15) add(String(Math.round(total)), at, end);
      return;
    }
    const quarter = /^q([1-4])$/.exec(lower);
    if (quarter) { add(sameSpelling("quý"), at, end); add(quarter[1], at, end); return; }
    // HoSoDuAnOng: tên ghép của chương trình, đọc được từng chữ và cả cụm.
    const parts = /^[\x21-\x7e]+$/.test(raw) && /[a-z][A-Z]/.test(raw) ? raw.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [] : [];
    if (parts.length > 1) { add(lower, at, end, true); for (const part of parts) add(sameSpelling(part.toLowerCase()), at, end, true); return; }
    add(acc, at, end, joined);
  }
}

/** Đoạn viết không dấu: từ sáu chữ trở lên mà hầu như không chữ nào có dấu. Tiếng Anh cũng rơi vào đây, không hại gì. */
export function isUnaccented(tokens: Token[]): boolean {
  const words = tokens.filter(t => /^\p{L}/u.test(t.acc) && !t.loose);
  return words.length >= 6 && words.filter(t => t.acc !== t.fold).length / words.length < 0.06;
}

/**
 * Các cách gọi cùng một thứ. Chỉ thêm cách gọi chung của tiếng Việt văn phòng, không thêm tên riêng của ai.
 * Dấu bằng nối các cách gọi, dấu chấm phẩy ngăn các nhóm.
 */
const SAME: string[][] = ("htx=hợp tác xã; hđ=hợp đồng; qđ=quyết định; nđ=nghị định; tt=thông tư; nq=nghị quyết; hđqt=hội đồng quản trị; gđ=giám đốc; pgđ=phó giám đốc; " +
  "ktt=kế toán trưởng; hkd=hộ kinh doanh; gtgt=vat=giá trị gia tăng; tndn=thu nhập doanh nghiệp; tncn=thu nhập cá nhân; attp=an toàn thực phẩm; cccd=căn cước; mst=mã số thuế; " +
  "gcn=giấy chứng nhận; đktb=đăng ký; csdl=cơ sở dữ liệu; ubnd=ủy ban nhân dân; nsnn=ngân sách nhà nước; đhtv=đại hội thành viên; bb=biên bản; tb=thông báo; " +
  "sđt=số điện thoại=hotline=số máy=đt; fb=facebook; yt=youtube; bình luận=comment=cmt; nhắn tin=tin nhắn=inbox=mess=messenger; fanpage=page=trang facebook; " +
  "thư mục=folder; tệp=file=tập tin; ứng dụng=app=phần mềm; video=phim=clip=reel; ảnh=hình=hình ảnh; liên kết=link=đường dẫn; mật khẩu=password; tài khoản=account; " +
  "sao lưu=backup=bản lưu; khởi động lại=restart; đổi bản=chuyển bản=cutover=bản mới; quay lại bản=quay lui=rollback=lùi bản; lỗi=hỏng=sự cố; sửa=chỉnh; xóa=gỡ=bỏ; " +
  "lên lịch=hẹn=đặt lịch=hẹn giờ; đăng=post; báo giá=giá; đơn giá=giá; tiền=số tiền; lãi suất=lãi; trưng bày=showroom; mua=nhập; gõ=nhập=điền; ds=danh sách; tk=tài khoản; hs=hồ sơ; cty=công ty; vp=văn phòng; đc=địa chỉ; chụp màn hình=screenshot=ảnh màn hình; cân=kg=ký; mét vuông=m2; tệ=cny=nhân dân tệ; " +
  "hiện tại=đang chạy; tải lên=upload; tải về=download; khách hàng=khách; công việc=việc; còn thiếu=còn dở=việc dở=còn lại=chưa xong; kho bạc=kbnn; kho mã=mã nguồn=repo=repository; máy tính xách tay=laptop; máy bàn=máy để bàn; " +
  "cho mượn=vay=mượn; hết hạn=thời hạn=hạn; kết thúc=hết hạn; bị tắt=mất kết nối; cấm=không được=không dùng; làm việc=mở cửa; dừng hẳn=ngừng=dừng; diện tích=rộng; phông chữ=phông=font=kiểu chữ; trả lời=reply; tiếng việt=vietnamese; tiếng anh=english=giọng anh; bộ gõ=telex; tháng giêng=tháng 1")
  .split(";").map(group => group.split("=").map(x => x.trim()));

const phraseOf = (text: string) => tokenize(text.normalize("NFC")).map(t => ({ fold: t.fold, acc: t.acc }));
type Phrase = { fold: string; acc: string }[];
let samePhrases: Phrase[][] | undefined;
const sameGroups = () => samePhrases ??= SAME.map(group => group.map(phraseOf));

/** Hỏi chứ không phải nội dung cần tìm. Bỏ theo cụm trước, vì từng chữ trong đó có thể là chữ có nghĩa ("đâu" và "đầu"). */
const ASK = ("như thế nào|thế nào|ra sao|làm sao|vì sao|tại sao|sao lại|do đâu|ở đâu|chỗ nào|nơi nào|đâu rồi|bao nhiêu|mấy cái|khi nào|bao giờ|lúc nào|hôm nào|ngày nào|ngày mấy|hôm mấy|mấy giờ|" +
  "cái gì|là gì|những gì|gì vậy|gì thế|kiểu gì|cái nào|loại nào|là ai|của ai|được không|có không|hay không|được chưa|xong chưa|hay chưa|hiện tại|hiện nay|bây giờ|cho tôi|cho anh|giúp tôi|giúp anh|hãy giúp|" +
  "tôi muốn|anh muốn|là bao nhiêu|được bao nhiêu|phải không|đúng không|để làm gì|kể cả").split("|").map(phraseOf).sort((a, b) => b.length - a.length);
const STOP = new Set(("là của thì mà và với cho ở tại trong ngoài trên dưới này kia đó ấy nọ nào gì đâu sao mấy có không được bị đã đang sẽ rồi chưa nhé nhỉ ạ à ơi vậy thế như hãy giúp hộ tôi tao mình bạn em anh " +
  "những các một cái con từ đến ra vào lên về lại đi nữa cũng vẫn luôn chỉ còn nên phải cần muốn hay hoặc nếu để theo do vì bởi khi lúc cả từng rất quá nhất hôm bên phần xem tìm nói kể biết nhớ hỏi").split(" "));
/** Khi câu không dấu thì chỉ bỏ những chữ mà dạng không dấu hầu như luôn là hư từ. */
const STOP_PLAIN = new Set("la cua thi ma va voi cho o tai trong nay kia do ay nao gi sao co khong duoc bi da se roi chua nhe vay the nhu giup ho toi minh nhung cac mot cai tu den ra vao len ve lai di nua cung van luon chi con nen phai muon hay hoac neu de theo vi khi ca moi rat qua nhat hom".split(" "));

/** "mấy giờ", "ngày nào": bỏ phần hỏi, nhưng câu trả lời hay đứng cạnh chính danh từ này. */
const ASKED_NOUN = new Set(["giờ", "ngày"]);
/** Đứng ngay trước một ngày thì là cách đọc ngày ấy: "ngày 26/12", "hôm 27/12". */
const BEFORE_DATE = new Set(["ngay", "hom", "sang", "trua", "chieu", "toi", "dem"]);
/** Một tiếng Việt viết không dấu. Chữ không ghép được thành tiếng ("Agribank", "canva", "harness") là tên riêng hay thuật ngữ. */
export const SYLLABLE = /^(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?(?:uyê|uye|uya|uyu|oai|oao|oay|oeo|uay|uoi|uou|ieu|yeu|ai|ao|au|ay|eo|eu|ia|ie|iu|oa|oe|oi|oo|ua|ue|ui|uo|uu|uy|ye|a|e|i|o|u|y)(?:ch|ng|nh|c|m|n|p|t)?$/;

export type Intent = { now: boolean; why: boolean; where: boolean; count: boolean; when: boolean; who: boolean; open: boolean; how: boolean };
export type Slot = { fold: string; acc: string; loose: boolean; weight: number; /** Viết đúng như người hỏi gõ, và chỗ nó đứng trong câu: để báo lại chữ nào không thấy trong trí nhớ. */ shown: string; at: number; /** Phần của một tên ghép: `weight` chỉ còn chừng này so với khi đứng một mình. */ share?: number };
export type Expansion = { phrase: Phrase; slots: number[]; weight: number };
/** `counted` là danh từ đứng sau "bao nhiêu", "mấy": câu trả lời thường viết con số ngay trước nó ("08 hộ", "6 khách"). */
export type Query = { counted?: number; part?: [number, number]; slots: Slot[]; pairs: [number, number][]; expansions: Expansion[]; days: { day: number; month: number; year?: number }[]; range?: [number, number]; intent: Intent; plain: boolean; long: boolean };

const DAY = 86_400_000;
/** Có một trong các cụm này, đứng thành từ riêng. `\b` của JavaScript không hiểu chữ có dấu nên phải tự viết. */
export const wordOf = (list: string) => new RegExp(`(?<![\\p{L}\\d])(?:${list})(?![\\p{L}\\d])`, "iu");
/** Mỗi loại câu hỏi: cụm có dấu, và khi câu gõ không dấu thì so dạng không dấu, trừ những chữ bỏ dấu là thành chữ khác ("đang", "đăng"). */
const INTENT: Record<keyof Intent, [string, string?]> = {
  now: ["hiện tại|bây giờ|hiện nay|hiện giờ|mới nhất|gần nhất|đang|chưa|đến đâu|tới đâu|tình hình|trạng thái|còn thiếu|còn dở|việc dở|tiếp tục|làm tiếp|lần cuối|sắp tới|nữa không", "đang"],
  why: ["vì sao|tại sao|do đâu|nguyên nhân|lý do|lí do|sao lại|là do|do gì|là sao"],
  where: ["ở đâu|chỗ nào|nơi nào|thư mục|lưu đâu|để đâu|nằm ở|địa chỉ|link|đường dẫn|file|tệp|lưu ở"],
  count: ["bao nhiêu|mấy|giá|tổng|số tiền|diện tích|bao lâu|rộng|dài bao"],
  when: ["khi nào|bao giờ|ngày nào|hôm nào|lúc nào|ngày mấy|hôm mấy|mấy giờ|hạn|đến ngày|hết hạn"],
  who: ["ai|người nào|khách nào|tên gì|tên là"],
  open: ["còn thiếu|còn dở|việc dở|còn gì|đang chờ|chờ gì|chưa xong|còn lại|làm tiếp|tiếp tục|đến đâu"],
  how: ["thế nào|làm sao|cách|kiểu gì|bằng lệnh|lệnh nào|quy trình"],
};
const patterns = Object.entries(INTENT).map(([name, [list, vague]]) => {
  const plain = list.split("|").filter(x => !vague?.split("|").includes(x)).map(foldText).join("|");
  return [name as keyof Intent, wordOf(list), wordOf(plain)] as const;
});
const intentOf = (text: string, plain: boolean) => Object.fromEntries(patterns.map(([name, accented, folded]) => [name, plain ? folded.test(foldText(text)) : accented.test(text)])) as Intent;

function relativeDays(f: string, now: number): [number, number] | undefined {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const today = start.getTime(), span = (from: number, to: number): [number, number] => [today + from * DAY, today + to * DAY - 1];
  if (/\b(?:hom kia)\b/.test(f)) return span(-2, -1);
  if (/\b(?:hom qua|toi qua|dem qua|chieu qua|sang qua|trua qua)\b/.test(f)) return span(-1, 0);
  if (/\b(?:hom nay|sang nay|chieu nay|toi nay|trua nay|vua nay|vua roi|luc nay)\b/.test(f)) return span(0, 1);
  if (/\b(?:tuan truoc)\b/.test(f)) return span(-14, 0);
  if (/\b(?:tuan nay|may hom nay|may ngay nay|gan day)\b/.test(f)) return span(-7, 1);
  return undefined;
}

/** Buổi trong ngày, chỉ tính khi đi với một ngày: "chiều 20/12", "tối qua". */
const PART: [RegExp, [number, number]][] = [[/\bsang (?:nay|qua|hom|ngay|\d)/, [0, 12]], [/\btrua (?:nay|qua|hom|ngay|\d)/, [11, 14]], [/\bchieu (?:nay|qua|hom|ngay|\d)/, [12, 18.5]], [/\b(?:toi|dem) (?:nay|qua|hom|ngay|\d)/, [18, 24]]];

const startsAt = (list: Token[], at: number, phrase: Phrase, plain: boolean) =>
  phrase.every((p, k) => { const t = list[at + k]; return !!t && (plain || t.loose ? t.fold === p.fold : t.acc === p.acc); });

/** Tên ghép ("CapCut") được tách ra cả cụm lẫn từng mảnh: cụm đứng ở `first`, mảnh cuối ở `last`. */
function compound(all: Token[], i: number): { first: number; last: number } | undefined {
  if (!all[i].part) return undefined;
  const same = (j: number) => all[j]?.part === true && all[j].at === all[i].at;
  let first = i, last = i;
  while (same(first - 1)) first--;
  while (same(last + 1)) last++;
  return last - first < 2 ? undefined : { first, last };
}
/** Cả cụm và các mảnh của một tên ghép cộng lại chỉ đáng giá bằng một chữ, không thì một tên lạ nặng gấp ba mọi chữ khác. */
const WHOLE = 0.6;

/** Câu hỏi hay yêu cầu thành các ý cần tìm. `max` là số chữ tối đa giữ lại: yêu cầu dài thì phần đầu nói việc cần làm. */
export function readQuery(input: string, now = Date.now(), max = 48): Query {
  const text = plainTelex(input.normalize("NFC")).normalize("NFC");
  const plain = foldText(text) === text.toLowerCase();
  const all = tokenize(text), folded = foldText(text).replace(/[^a-z0-9/]+/g, " ").trim();
  const drop = new Array<boolean>(all.length).fill(false);
  for (let i = 0; i < all.length; i++) {
    const hit = ASK.find(p => startsAt(all, i, p, plain));
    if (hit) { for (let k = 0; k < hit.length; k++) drop[i + k] = true; i += hit.length - 1; }
  }
  const shouting = text.toUpperCase() === text;
  const slots: Slot[] = [], slotAt = new Map<number, number>(), seen = new Map<string, number>();
  const days: Query["days"] = [];
  all.forEach((t, i) => {
    const day = /^@(\d+)\/(\d+)$/.exec(t.fold);
    if (day) { const year = /^20\d\d$/.test(all[i + 1]?.fold ?? "") ? Number(all[i + 1].fold) : undefined; days.push({ day: Number(day[1]), month: Number(day[2]), year }); }
    if (drop[i] && !(!plain && ASKED_NOUN.has(t.acc)) || (plain ? STOP_PLAIN : STOP).has(plain ? t.fold : t.acc)) return;
    if (BEFORE_DATE.has(t.fold) && all[i + 1]?.fold[0] === "@") return;
    // Chữ cái lẻ chỉ có nghĩa khi viết hoa: "nghiệm thu A, B".
    if (t.fold.length < 2 && !/^\d$/.test(t.fold) && t.fold !== "o" && !(!shouting && /^[A-Z]$/.test(text.slice(t.at, t.end)))) return;
    const key = plain || t.loose ? t.fold : t.acc, had = seen.get(key);
    if (had !== undefined) { slotAt.set(i, had); return; }
    if (slots.length >= max) return;
    // Yêu cầu dài: chữ ở xa đầu câu thường là chi tiết hay lời dặn chung.
    const place = slots.length < 14 ? 1 : slots.length < 28 ? 0.6 : 0.35, shown = text.slice(t.at, t.end);
    // Tên riêng viết hoa giữa câu và ngày tháng là thứ phân biệt mục này với mục khác, không phải chữ đi kèm.
    const name = !day && /^[a-z]{4,}$/.test(t.fold) && !SYLLABLE.test(t.fold) || i > 0 && !shouting && /^\p{Lu}\p{Ll}/u.test(shown) && !/[.!?:\n]\s*["“(]?$/.test(text.slice(0, t.at));
    const group = compound(all, i), share = !group ? 1 : i === group.first ? WHOLE : (1 - WHOLE) / (group.last - group.first), weight = place * (day ? 1.8 : name ? 1.4 : ASKED_NOUN.has(t.acc) && drop[i] ? 0.5 : 1) * share;
    seen.set(key, slots.length); slotAt.set(i, slots.length);
    slots.push({ fold: t.fold, acc: t.acc, loose: plain || t.loose, weight, shown, at: t.at, ...(share < 1 ? { share } : {}) });
  });
  const counted = all.findIndex((t, i) => t.acc === "mấy" || t.fold === "nhieu" && all[i - 1]?.fold === "bao");
  const noun = counted < 0 ? undefined : [counted + 1, counted + 2].map(i => slotAt.get(i)).find(i => i !== undefined);
  if (noun !== undefined) slots[noun].weight *= 1.4;
  const pairs: [number, number][] = [], had = new Set<string>();
  for (let i = 0; i + 1 < all.length; i++) {
    const a = slotAt.get(i), b = slotAt.get(i + 1);
    // "CapCut" và "Cut" nằm trong cùng một tên: không phải hai chữ đứng cạnh nhau.
    if (a === undefined || b === undefined || a === b || all[i].part && all[i].at === all[i + 1].at || slots[a].fold[0] === "@" || slots[b].fold[0] === "@" || had.has(`${a},${b}`)) continue;
    had.add(`${a},${b}`); pairs.push([a, b]);
  }
  const expansions: Expansion[] = [];
  all.forEach((_, i) => {
    const group = compound(all, i);
    if (group?.first !== i) return;
    // "CapCut", "capcut" và "Cap Cut" là một: gặp kiểu viết nào cũng coi như đủ cả tên.
    const whole = slotAt.get(i), parts = all.slice(i + 1, group.last + 1), slotsOf = parts.flatMap((_, k) => slotAt.get(i + 1 + k) ?? []);
    if (whole === undefined) return;
    expansions.push({ phrase: [{ fold: all[i].fold, acc: all[i].acc }], slots: slotsOf, weight: 1 }, { phrase: parts.map(p => ({ fold: p.fold, acc: p.acc })), slots: [whole, ...slotsOf], weight: 0.9 });
  });
  for (const group of sameGroups()) for (const phrase of group) {
    for (let i = 0; i + phrase.length <= all.length; i++) {
      if (!startsAt(all, i, phrase, plain)) continue;
      const covered = [...new Set(phrase.map((_, k) => slotAt.get(i + k)).filter((x): x is number => x !== undefined))];
      if (covered.length) for (const other of group) if (other !== phrase) expansions.push({ phrase: other, slots: covered, weight: 0.7 });
      break;
    }
  }
  const part = PART.find(([name]) => name.test(folded))?.[1];
  return { counted: noun, part, slots, pairs, expansions, days, range: relativeDays(folded, now), intent: intentOf(text, plain), plain, long: slots.length > 14 };
}

/** Câu hỏi gom nhiều điều, chia tại dấu phẩy, dấu chấm và chữ nối. Khúc chỉ có một từ ("máy bàn") thì quá rộng, không hỏi riêng; hai tên riêng thì được. */
export function clausesOf(line: string, now = Date.now(), most = 6): string[] {
  const size = (part: string) => readQuery(part, now).slots.reduce((n, s) => n + (s.share && s.share < WHOLE ? 0 : s.weight / (s.share ?? 1) > 1.2 ? 1.5 : 1), 0);
  const parts = line.split(/\s*[;!?\n]+\s*|\s*[,.:]\s+|\s+(?:và|hoặc|hay|[-–|/+&])\s+/iu).map(x => x.trim()).filter(x => x && size(x) >= 3);
  return parts.length > 1 ? [...new Set(parts)].slice(0, most) : [];
}

// "token: 2.954" là số token đã tốn, không phải khóa: khóa thật dài và có cả chữ lẫn số.
const SECRET = /\b(?:bearer\s+[A-Za-z0-9._~+/=-]{16,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{12,}|eyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b|((?:password|passwd|mật khẩu|mat khau|mã otp|otp|(?:api[_ -]?key|token|secret)(?=\s*[:=]\s*(?=\S*\d)(?=\S*[a-z])\S{12}))\s*[:=]\s*)(?!\S*(?:\/|…))\S{4,}/giu;
/** Số căn cước (12 chữ số, bắt đầu bằng 0) và khóa bí mật không rời khỏi máy, dù ai đó đã lỡ ghi vào nhật ký. */
export const hideSecrets = (text: string) => text.replace(SECRET, (_all, label) => `${label ?? ""}[đã ẩn]`).replace(/(?<![\d./-])0\d{11}(?![\d./-])/g, "[số căn cước đã ẩn]");
