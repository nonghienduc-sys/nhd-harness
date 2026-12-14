/**
 * PaddleOCR's recognisers have no U+1EA0–U+1EF9 characters (ạ ả ấ ệ ộ ủ …). They drop
 * those letters and still report about 99% confidence, so confidence alone proves nothing.
 */
const STACKED = /[\u1EA0-\u1EF9]/u;
const VOWEL = /^[aeiouy]$/;

const base = (char: string) => char.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
const isVowel = (char: string) => VOWEL.test(base(char));

export const LOST_MARKS_WARNING = "co_the_mat_dau";
export const CHECK_NUMBERS_WARNING = "kiem_lai_so";
export const ENGINES_DISAGREE_WARNING = "hai_bo_doc_lech_nhau";

const UNITS = new Set(["mm", "cm", "dm", "km", "kg", "mg", "ml", "kw", "kwh", "hz", "tp", "tx", "ths", "ts", "gs", "pgs", "nxb", "vnd", "vnđ", "tr", "nv", "stt", "sdt", "sđt", "đ", "đt", "www", "http", "https", "html", "pdf", "jpg", "png", "vs", "mr", "mrs", "ms", "dr", "st", "nd", "rd", "th", "by", "my", "fb"]);
const UNMARKED_WORDS = new Set("khong nguoi duoc cua nhung trong cong nghiep viet nam dong truong hop voi cac mot theo ngay thang nam dia chi xuong noi that giuong quan bep nhan".split(" "));

/** Does Vietnamese text look as if letters or marks went missing? Other languages return false. */
export function vietnameseMarksLost(input: string): { lost: boolean; stacked: number; light: number; noVowelWords: number; words: number } {
  const text = input.normalize("NFC");
  const words = text.match(/\p{L}+/gu) ?? [];
  const stacked = (text.match(/[\u1EA0-\u1EF9]/gu) ?? []).length;
  const light = (text.match(/[àáâãèéêìíòóôõùúýăđĩũơư]/giu) ?? []).length;
  const onlyVietnamese = /[ăđĩũơư]/iu.test(text);
  const noVowelWords = words.filter((word) => word.length >= 2 && word !== word.toUpperCase() && !UNITS.has(word.toLowerCase()) && ![...word].some(isVowel)).length;
  const share = stacked / Math.max(1, stacked + light);
  const unmarked = words.filter((word) => UNMARKED_WORDS.has(word.toLowerCase())).length;
  const lost = (onlyVietnamese || stacked > 0) && (
    (light >= 8 && share < 0.12)
    || (light >= 3 && share < 0.12 && noVowelWords >= 1)
    || (noVowelWords >= 2 && noVowelWords / Math.max(1, words.length) >= 0.06)
  ) || (stacked + light === 0 && words.length >= 10 && unmarked / words.length >= 0.3);
  return { lost, stacked, light, noVowelWords, words: words.length };
}

const kind = (c: string) => c === " " ? 0 : /\d/.test(c) ? 1 : /\p{L}/u.test(c) ? 2 : 3;

type Step = { v?: number; p?: number };

/** Cheapest alignment, where a stacked letter that Paddle could not write costs almost nothing. */
function align(v: string[], p: string[]): Step[] {
  const dropV = (c: string) => c === " " ? 0.3 : STACKED.test(c) ? 0.1 : isVowel(c) ? 0.6 : 1;
  const dropP = (c: string) => c === " " ? 0.3 : 1;
  const swap = (a: string, b: string) => a === b ? 0 : kind(a) !== kind(b) ? 3 : base(a) === base(b) ? 0.2 : 1.5;
  const cost = Array.from({ length: v.length + 1 }, () => new Float64Array(p.length + 1));
  for (let i = v.length; i >= 0; i--) for (let j = p.length; j >= 0; j--) {
    if (i === v.length && j === p.length) continue;
    let best = Infinity;
    if (i < v.length && j < p.length) best = swap(v[i], p[j]) + cost[i + 1][j + 1];
    if (i < v.length) best = Math.min(best, dropV(v[i]) + cost[i + 1][j]);
    if (j < p.length) best = Math.min(best, dropP(p[j]) + cost[i][j + 1]);
    cost[i][j] = best;
  }
  const steps: Step[] = [];
  let i = 0, j = 0;
  while (i < v.length || j < p.length) {
    const now = cost[i][j];
    if (i < v.length && j < p.length && now === swap(v[i], p[j]) + cost[i + 1][j + 1]) steps.push({ v: i++, p: j++ });
    else if (j < p.length && now === dropP(p[j]) + cost[i][j + 1]) steps.push({ p: j++ });
    else steps.push({ v: i++ });
  }
  return steps;
}

export type ReconciledLine = { text: string; agreement: number; numbersDiffer: boolean };

/**
 * Merge two readings of one line. VietOCR knows every Vietnamese letter but may invent or skip
 * words; PaddleOCR rarely invents but cannot write stacked letters.
 */
export function reconcileLine(viet: string, paddle: string, paddleConfidence: number | null): ReconciledLine {
  const v = [...viet.normalize("NFC")], p = [...paddle.normalize("NFC")];
  const digits = (chars: string[]) => chars.filter((c) => /\d/.test(c)).join("");
  let numbersDiffer = digits(v) !== digits(p);
  // No Vietnamese letter at all: English, codes or numbers, which Paddle reads better.
  if (!/\P{ASCII}/u.test(viet) && p.length && (paddleConfidence ?? 0) >= 90) return { text: paddle, agreement: 1, numbersDiffer: false };
  if (!v.length) return { text: paddle, agreement: 0, numbersDiffer };
  if (!p.length) return { text: viet, agreement: 0, numbersDiffer };
  const steps = align(v, p);
  const seen = p.filter((c) => c !== " ").length;
  const matched = steps.filter((s) => s.v != null && s.p != null && p[s.p] !== " " && base(v[s.v]) === base(p[s.p])).length;
  const agreement = seen ? matched / seen : 0;
  if (agreement < 0.75 || (paddleConfidence ?? 0) < 85) return { text: viet, agreement, numbersDiffer };

  // A word with consonants or digits, none of which Paddle saw, was invented.
  const paired = new Set(steps.filter((s) => s.v != null && s.p != null).map((s) => s.v as number));
  const invented = new Set<number>();
  for (let start = 0; start < v.length;) {
    let end = start;
    while (end < v.length && v[end] !== " ") end++;
    const solid = Array.from({ length: end - start }, (_, k) => start + k).filter((k) => !isVowel(v[k]));
    const anyPaired = Array.from({ length: end - start }, (_, k) => start + k).some((k) => paired.has(k));
    if (solid.length && !anyPaired) for (let k = start; k < end; k++) invented.add(k);
    start = end + 1;
  }
  numbersDiffer = digits(v.filter((_, k) => !invented.has(k))) !== digits(p);
  let text = "";
  steps.forEach((step, at) => {
    if (step.v != null && step.p != null) {
      const a = v[step.v], b = p[step.p];
      // VietOCR decides letters; Paddle decides digits, and a mark that VietOCR left out.
      if (/\d/.test(a) && /\d/.test(b)) text += b;
      else text += a !== b && base(a) === base(b) && a.normalize("NFD").length === 1 && b.normalize("NFD").length > 1 ? b : a;
    } else if (step.v != null) {
      const a = v[step.v];
      if (invented.has(step.v) || /\d/.test(a)) return;
      text += a;
    } else if (step.p != null) {
      const b = p[step.p];
      const beside = [steps[at - 1], steps[at + 1]].some((s) => s && s.v == null && s.p != null);
      if (b === " " || beside || /[\d.,;:!?%)]/.test(b)) text += b;
    }
  });
  return { text: text.replace(/\s+/g, " ").trim(), agreement, numbersDiffer };
}
