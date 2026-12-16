import JSZip from "jszip";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export const ADMIN_DOC_KINDS = ["admin", "petition", "contract", "charter", "state_form"] as const;
export const ADMIN_LAYOUTS = ["two_column_table", "single_column"] as const;
export type AdminDocKind = typeof ADMIN_DOC_KINDS[number];
export type AdminLayout = typeof ADMIN_LAYOUTS[number];
export type AdminAuditOptions = {
  docKind?: AdminDocKind;
  layout?: AdminLayout;
  /** false turns "HOÀ" for "HÒA" from a warning into an error. */
  acceptOldSpelling?: boolean;
  /** Paragraphs starting with one of these are not held to body alignment and size; each is listed as a warning. */
  exemptParagraphs?: string[];
};
/** One thing the audit found, with the paragraph it was found in, so the PDF step can place it on a page. */
export type AdminAuditIssue = { code: string; severity: "error" | "warning"; message: string; text?: string; measured?: string | number; expected?: string };

export type AdminDocxAudit = {
  mode: "nd30_style";
  docKind: AdminDocKind;
  layout: AdminLayout;
  structuralPass: boolean;
  status: "blocked" | "visual_qa_pending";
  visualQaRequired: true;
  readyToSign: false;
  sha256: string;
  errors: string[];
  warnings: string[];
  issues: AdminAuditIssue[];
  measured: {
    a4: boolean;
    marginsMm: Record<string, number | null>;
    normalFont: string | null;
    normalSizePt: number | null;
    mottoRuleDetected: boolean;
    issuerRuleDetected: boolean;
    bodyBelow13Pt: number;
    bodyProseCount: number;
    bodyNotJustified: number;
    bodyIndentInvalid: number;
    bodySpacingInvalid: number;
    bodyLineSpacingInvalid: number;
  };
};

// ---------- text ----------
const unescapeXml = (s: string) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h,16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g,"<").replace(/&gt;/g,">")
  .replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,"&");
const tidy = (s: string) => s.normalize("NFC").replace(/­/g,"").replace(/\s+/g," ").trim();

// "HOÀ" and "HÒA" are one word; only the place of the tone mark differs. Same rule as office/admin_geometry.py.
const TONES = new Map<string,string>();
for (const [pair, old, fresh] of [["oa","àáảãạ","òóỏõọ"],["oe","èéẻẽẹ","òóỏõọ"],["uy","ỳýỷỹỵ","ùúủũụ"]])
  [...old.normalize("NFC")].forEach((c,i)=>TONES.set(pair[0]+c,[...fresh.normalize("NFC")][i]+pair[1]));
const OLD_TONE = new RegExp("(?<!q)("+[...TONES.keys()].join("|")+")(?!\\p{L})","giu");
export const newTone = (s: string) => s.normalize("NFC").replace(OLD_TONE, hit =>
  [...TONES.get(hit.toLowerCase())!].map((c,i)=>hit[i]!==hit[i].toLowerCase()?c.toUpperCase():c).join(""));
const fold = (s: string) => newTone(tidy(s)).toLowerCase();

// ---------- OOXML ----------
const val = (tag: string, name: string): string | null =>
  new RegExp('\\bw:' + name + '="([^"]*)"').exec(tag)?.[1] ?? null;
/** The first <w:name …> start tag. */
const tag = (xml: string, name: string) => new RegExp("<w:"+name+"(?:\\s[^>]*)?/?>").exec(xml)?.[0] ?? "";
/** Whole <w:name>…</w:name> elements; a self-closed one holds nothing and is skipped. */
const elements = (xml: string, name: string): string[] =>
  [...xml.matchAll(new RegExp("<w:"+name+"(?:\\s(?:[^>]*[^/>])?)?>[\\s\\S]*?</w:"+name+">","g"))].map(m=>m[0]);
const runText = (run: string): string =>
  [...run.matchAll(/<w:t(?:\s(?:[^>]*[^/>])?)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr|noBreakHyphen)\b[^>]*\/>/g)]
    .map(m=>m[2]?(m[2]==="noBreakHyphen"?"-":" "):unescapeXml(m[1])).join("");
const textOf = (xml: string): string => tidy(elements(xml,"r").map(runText).join(""));

/** Splits off top-level tables; a table nested in a cell stays with its parent. */
function splitTables(xml: string): { body: string; tables: string[] } {
  const tables: string[] = [];
  let body = "", depth = 0, from = 0, start = 0;
  for (const m of xml.matchAll(/<w:tbl(?:\s[^>]*)?>|<\/w:tbl>/g)) {
    if (m[0][1] !== "/") { if (depth++ === 0) { body += xml.slice(from, m.index); start = m.index!; } continue; }
    if (depth > 0 && --depth === 0) { from = m.index! + m[0].length; tables.push(xml.slice(start, from)); }
  }
  return { body: depth ? body : body + xml.slice(from), tables };
}

// Word Shape Line is a native drawingML <wps:wsp> with a:prstGeom="line".
// An inline picture (<pic:pic>) is NEVER evidence of a genuine Shape Line.
const nativeLineShapes = (xml: string): string[] =>
  [...xml.matchAll(/<wp:anchor\b[\s\S]*?<\/wp:anchor>/g)]
    .map(m=>m[0])
    .filter(anchor=>/<wps:wsp\b/.test(anchor) && /<a:prstGeom\b[^>]*prst="line"/.test(anchor));
function asMm(v: string | null): number | null {
  if (!v || !Number.isFinite(Number(v))) return null;
  return Math.round(Number(v) / 56.6929133858 * 100) / 100;
}

/** What a paragraph really looks like: document defaults, then its style chain, then its own settings. */
class Styles {
  private readonly byId = new Map<string,string>();
  readonly defaultRun: string;
  private readonly defaultPara: string;
  readonly normal: string;
  readonly normalId: string | null;
  constructor(css: string) {
    this.defaultRun = elements(css,"rPrDefault")[0] ?? "";
    this.defaultPara = elements(css,"pPrDefault")[0] ?? "";
    const all = elements(css,"style");
    for (const style of all) { const id = val(tag(style,"style"),"styleId"); if (id) this.byId.set(id,style); }
    // A Vietnamese Word may name the default style "Binhthng" instead of "Normal".
    this.normal = this.byId.get("Normal") ?? all.find(s=>{const t=tag(s,"style");return val(t,"type")==="paragraph"&&/^(1|true|on)$/.test(val(t,"default")??"");}) ?? "";
    this.normalId = this.normal ? val(tag(this.normal,"style"),"styleId") : null;
  }
  /** Nearest first. */
  private chain(id: string | null): string[] {
    const out: string[] = [];
    for (let at = id; at && this.byId.has(at) && out.length < 20; ) {
      const style = this.byId.get(at)!;
      if (out.includes(style)) break;
      out.push(style);
      at = val(tag(style,"basedOn"),"val");
    }
    return out;
  }
  paragraphChain(pPr: string) { return this.chain(val(tag(pPr,"pStyle"),"val") ?? this.normalId); }
  layoutOf(pPr: string) {
    const layers = [pPr, ...this.paragraphChain(pPr).map(s=>elements(s,"pPr")[0] ?? ""), this.defaultPara];
    const pick = (element: string, name: string) => { for (const l of layers) { const v = val(tag(l,element),name); if (v !== null) return v; } return null; };
    const ind = layers.map(l=>tag(l,"ind")).find(t=>val(t,"firstLine")!==null||val(t,"hanging")!==null) ?? "";
    return {
      align: pick("jc","val") ?? "left",
      firstLine: Number(val(ind,"hanging"))>0 ? -Number(val(ind,"hanging")) : Number(val(ind,"firstLine") ?? 0),
      gap: Number(pick("spacing","before") ?? 0) + Number(pick("spacing","after") ?? 0),
      line: Number(pick("spacing","line") ?? 240), lineRule: pick("spacing","lineRule") ?? "auto",
    };
  }
  /** Font size in points of one run. */
  sizeOf(run: string, pPr: string): number | null {
    const rPr = elements(run,"rPr")[0] ?? "";
    const layers = [rPr, ...this.chain(val(tag(rPr,"rStyle"),"val")), ...this.paragraphChain(pPr), this.defaultRun]
      .map((l,i)=>i===0?l:elements(l,"rPr").at(-1) ?? "");
    for (const l of layers) { const v = val(tag(l,"sz"),"val"); if (v) return Number(v)/2; }
    return null;
  }
}

// ---------- which paragraphs are body prose ----------
const DEFAULT_EXEMPT = ["(Mẫu số", "Mẫu số", "(Kèm theo", "(Ban hành kèm theo"];
const HEADING = /^(QUYẾT ĐỊNH|GIẤY ỦY QUYỀN|BÁO CÁO|THÔNG BÁO|TỜ TRÌNH|KẾ HOẠCH)$/;
const EXPLICIT_BODY = /^(Căn cứ\s|Điều\s+\d+\.|[1-9]\.\s+(?:Công việc|Bên thụ hưởng|Chứng từ|Hoàn trả))/i;
const NOT_PROSE = /^(Về việc|Ghi chú kiểm tra|Nơi nhận|Kính gửi)/i;
const CAPS = /^[\p{Lu}\d\s.,:;()–\-/]+$/u;
/** A line left open to be filled in by hand is a form field, not prose. */
const FILL_IN = /\.{10,}|(?:…\s*){4,}|_{10,}|(?:\.\s){10,}/;
const FIELD_LABEL = /^(?:[-–•+*]\s*|\d+[.)]\s*)?(?:(?:ông|bà|ông\/bà|ông \(bà\))\s*:|(?:họ và tên|họ tên|tên|người|đại diện|địa chỉ|trụ sở|nơi|ngày|số|tài khoản|điện thoại|email|mã số|chức vụ|chức danh|cccd|cmnd|giấy|quốc tịch|dân tộc|ngành|vốn|bên)\b[^:]{0,60}:)/iu;
const ISSUER = /HỢP TÁC XÃ|\bHTX\b|ỦY BAN|HỘI ĐỒNG|SỞ |PHÒNG |BỘ |CÔNG TY|LIÊN MINH|LIÊN HIỆP|TRUNG TÂM/;
const SIGNATURE = /^(?:(?:tm|kt|tl|tuq|q)\.\s|(?:phó\s+)?(?:giám đốc|chủ tịch)(?:\s+(?:hội đồng|htx|hợp tác xã).*)?$|(?:thư ký|chủ tọa|chủ tọa đại hội)$|người\s+(?:làm đơn|viết đơn|lập|đề nghị|ủy quyền|yêu cầu|khai|đại diện)|đại diện\s|tổ trưởng|trưởng ban|bên\s+[ab]\b|kế toán)/i;
const NATION = "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", MOTTO = "Độc lập - Tự do - Hạnh phúc";
const SHOWN_PER_CODE = 8;

/**
 * Independent, offline, non-destructive OOXML audit. ND30 style only:
 * this does not establish statutory applicability to a cooperative,
 * semantic correctness, signatory authority, or actual visual alignment.
 * A separate PDF/PNG visual receipt is ALWAYS needed for final approval.
 */
export async function auditAdminDocxBuffer(bytes: Uint8Array, options: AdminAuditOptions = {}): Promise<AdminDocxAudit> {
  const kind = options.docKind ?? "admin", layout = options.layout ?? "two_column_table";
  const asked = (options.exemptParagraphs ?? []).map(fold);
  if (asked.length>20 || asked.some(s=>s.length<4)) throw new Error("exempt_paragraphs: tối đa 20 cụm, mỗi cụm từ 4 ký tự.");
  const issues: AdminAuditIssue[] = [], codes = { error: new Set<string>(), warning: new Set<string>() }, count = new Map<string,number>();
  const add = (severity: "error"|"warning", code: string, message: string, more: Partial<AdminAuditIssue> = {}) => {
    codes[severity].add(code);
    const n=(count.get(code)??0)+1; count.set(code,n);
    if (n<=SHOWN_PER_CODE) issues.push({code,severity,message,...more,...(more.text?{text:more.text.slice(0,160)}:{})});
  };
  const warnings: string[] = [];
  const zip = await JSZip.loadAsync(bytes);
  const doc = zip.file("word/document.xml");
  const styles = zip.file("word/styles.xml");
  if (!doc || !styles) throw new Error("Invalid DOCX: missing document.xml or styles.xml");
  const noFallback = (s: string) => s.replace(/<mc:Fallback\b[^>]*>[\s\S]*?<\/mc:Fallback>/g,"");
  const xml = noFallback(await doc.async("string"));
  const css = new Styles(await styles.async("string"));

  // ----- page -----
  const sect = elements(xml,"sectPr");
  if (!sect.length) add("error","missing-page-section","Không có phần thiết lập trang.");
  let a4 = true;
  const mm: Record<string,number|null> = {top:null,bottom:null,left:null,right:null};
  const SIDE: Record<string,string> = {top:"trên",bottom:"dưới",left:"trái",right:"phải"};
  // 0.36.0: đo từng phần (section). Phụ lục khổ ngang (A4 xoay ngang, không phải phần đầu) là hợp lệ: chỉ cảnh báo,
  // không bắt lề như trang đứng; lề báo cáo là lề của phần đầu (thân văn bản), không phải phần cuối.
  sect.forEach((sec, at) => {
    const page = tag(sec,"pgSz"), mar = tag(sec,"pgMar");
    const w = Number(val(page,"w")), h = Number(val(page,"h"));
    const portrait = Math.abs(w-11906)<=3 && Math.abs(h-16838)<=3;
    const landscape = Math.abs(w-16838)<=3 && Math.abs(h-11906)<=3;
    if (landscape && at>0) { add("warning","landscape-appendix-section",`Phần ${at+1} là A4 khổ ngang (phụ lục): chấp nhận, kiểm lề bằng mắt.`,{measured:`${asMm(String(w))} x ${asMm(String(h))} mm`}); return; }
    if (!portrait) {
      a4=false; add("error","page-not-A4",`Khổ giấy${sect.length>1?` (phần ${at+1}/${sect.length})`:""} không phải A4 đứng.`,{measured:`${asMm(val(page,"w"))} x ${asMm(val(page,"h"))} mm`,expected:"210 x 297 mm"});
    }
    for (const [side,min,max] of [["top",20,25],["bottom",20,25],["left",30,35],["right",15,20]] as const) {
      const measured = asMm(val(mar,side));
      if (at===0 || mm[side]===null) mm[side]=measured;
      if(measured===null || measured<min-0.35 || measured>max+0.35)
        add("error",side+"-margin-out-of-range",`Lề ${SIDE[side]}${sect.length>1?` (phần ${at+1})`:""} ${measured ?? "?"} mm.`,{measured:measured??undefined,expected:`${min} đến ${max} mm`});
    }
  });

  // ----- default font -----
  const fonts = tag(css.normal,"rFonts") || tag(css.defaultRun,"rFonts");
  const font = val(fonts,"ascii") ?? val(fonts,"hAnsi");
  const size = Number(val(tag(css.normal,"sz") || tag(css.defaultRun,"sz"),"val")) / 2;
  if(!font || font.toLowerCase()!=="times new roman") add("error","normal-font-not-Times-New-Roman",`Kiểu Normal dùng phông ${font ?? "không rõ"}.`,{measured:font??undefined,expected:"Times New Roman"});
  if(!Number.isFinite(size) || size<13 || size>14) add("error","normal-size-not-13-14pt",`Kiểu Normal cỡ ${size||"không rõ"}.`,{measured:size||undefined,expected:"13 đến 14"});

  // ----- body paragraphs -----
  const { body, tables } = splitTables(xml);
  const boxes = elements(body,"txbxContent");
  const bodyParas = [...elements(body.replace(/<w:txbxContent\b[^>]*>[\s\S]*?<\/w:txbxContent>/g,""),"p"), ...boxes.flatMap(b=>elements(b,"p"))]
    .map(para=>({ para, text: textOf(para) })).filter(p=>p.text);
  const form = kind==="petition" || kind==="contract" || kind==="state_form";
  let below13=0, bodyProseCount=0, bodyNotJustified=0, bodyIndentInvalid=0, bodySpacingInvalid=0, bodyLineSpacingInvalid=0;
  let recipients = false;
  bodyParas.forEach(({para,text:content},at) => {
    if (HEADING.test(newTone(content))) return;
    const isRecipients = /^Nơi nhận\b/i.test(content);
    recipients = isRecipients || (recipients && /^[-–]/.test(content));
    const pPr = elements(para,"pPr")[0] ?? "", folded = fold(content);
    const byUser = asked.some(s=>folded.startsWith(s));
    const exempt = byUser || DEFAULT_EXEMPT.some(s=>folded.startsWith(fold(s)));
    const name = { text: content };

    // Size of every run that prints something. "Nơi nhận" is 11-12 and the header 12-13 in the decree itself.
    const sizes = elements(para.replace(pPr,""),"r").filter(r=>runText(r).trim() && !/<w:vertAlign\b/.test(r)).map(r=>css.sizeOf(r,pPr)).filter((v): v is number=>v!==null);
    const smallest = sizes.length ? Math.min(...sizes) : 99;
    const header = at<15 && ((/\p{Lu}{3}/u.test(content) && !/\p{Ll}/u.test(content)) || newTone(content)===MOTTO);
    if (smallest<13 && !recipients && !(header && smallest>=12)) {
      const note = kind!=="admin" && /^(?:\(\*|\*|Ghi chú)/i.test(content);
      if (exempt || note) add("warning","exempted-paragraph",`Đoạn cỡ ${smallest} được bỏ qua${byUser?" theo exempt_paragraphs":""}.`,{...name,measured:smallest});
      else { below13++; add("error","body-text-below-13pt",`Chữ cỡ ${smallest}.`,{...name,measured:smallest,expected:"13 đến 14"}); }
    }

    // Check semantic body prose, not national motto, headings, signature or Nơi nhận.
    const explicitBody = EXPLICIT_BODY.test(content);
    const longProse = content.length>=78 && !NOT_PROSE.test(content) && !CAPS.test(content);
    if (!(explicitBody || longProse) || recipients) return;
    if (FILL_IN.test(content) || (form && FIELD_LABEL.test(content))) return;
    if (exempt) { add("warning","exempted-paragraph",`Đoạn được bỏ qua kiểm căn đều${byUser?" theo exempt_paragraphs":""}.`,name); return; }
    bodyProseCount++;
    const look = css.layoutOf(pPr), soft = form ? "warning" : "error";
    if (look.align!=="both") { bodyNotJustified++; add("error","body-paragraphs-not-justified","Đoạn không căn đều hai bên.",{...name,measured:look.align,expected:"both"}); }
    // Data field labels may stay flush-left; full legal prose must start 1cm or 1.27cm in.
    if (explicitBody && !(look.firstLine>=545 && look.firstLine<=750)) {
      bodyIndentInvalid++; add(soft,"body-first-line-indent-not-1-or-1.27cm",`Lùi đầu dòng ${(look.firstLine/567).toFixed(2)} cm.`,{...name,measured:Math.round(look.firstLine/5.67)/100,expected:"1 hoặc 1,27 cm"});
    }
    if (!(look.gap>=120)) { bodySpacingInvalid++; add(soft,"body-paragraph-gap-under-6pt",`Cách đoạn ${look.gap/20} pt.`,{...name,measured:look.gap/20,expected:"từ 6 pt"}); }
    if (!(look.line>=240 && look.line<=360) || look.lineRule!=="auto") {
      bodyLineSpacingInvalid++; add("error","body-line-spacing-outside-1-to-1.5",look.lineRule==="auto"?`Cách dòng ${(look.line/240).toFixed(2)}.`:`Cách dòng cố định (${look.lineRule}).`,{...name,measured:look.line,expected:"1 đến 1,5 dòng"});
    }
  });

  // ----- header rules -----
  const headParas = [...elements(tables[0] ?? "","p"), ...bodyParas.slice(0,15).map(p=>p.para)].map(para=>({para,text:newTone(textOf(para))}));
  const mottoParagraph = headParas.find(p=>p.text.includes(MOTTO))?.para ?? "";
  const issuerParagraph = headParas.find(p=>ISSUER.test(p.text) && !p.text.includes(NATION))?.para ?? "";
  const headers = await Promise.all(zip.file(/^word\/header\d*\.xml$/).map(f=>f.async("string")));
  const nativeLines = [xml,...headers.map(noFallback)].flatMap(nativeLineShapes);
  const hasMottoLine=nativeLines.some(line=>/name="NHD_Line_Duoi_Tieu_Ngu"/.test(line));
  const hasIssuerLine=nativeLines.some(line=>/name="NHD_Line_Duoi_Ten_HTX"/.test(line));
  // Other official templates may call them "Line 1"/"Line 2". An issued document needs two
  // genuine native Shape Lines; the PDF step checks which line belongs to which label.
  const needed = kind==="admin" ? 2 : 1;
  // A line named after the issuer is never the one under the motto.
  const otherLines = nativeLines.filter(line=>!/name="NHD_Line_Duoi_Ten_HTX"/.test(line)).length;
  const motto=!!mottoParagraph && (hasMottoLine || otherLines>=(hasIssuerLine ? 1 : needed));
  const issuer=!!issuerParagraph && (hasIssuerLine || nativeLines.length>=2);
  const border = /<w:pBdr\b/.test(mottoParagraph+issuerParagraph) ? " Viền dưới của đoạn (Borders) không thay được đường kẻ Shape Line." : "";
  if(!motto)add("error","missing-or-undetected-motto-rule","Không thấy đường kẻ Shape Line dưới Tiêu ngữ."+border,{text:MOTTO});
  if(!issuer && (kind==="admin"||kind==="charter"||kind==="state_form"))
    add(kind==="admin"?"error":"warning","missing-or-undetected-issuer-rule","Không thấy đường kẻ Shape Line dưới tên cơ quan."+border+
      (kind==="admin"?" Đơn cá nhân, hợp đồng, điều lệ hoặc mẫu nhà nước thì chọn doc_kind tương ứng.":""),issuerParagraph?{text:textOf(issuerParagraph)}:{});
  if(nativeLines.length<needed && (/<pic:pic\b/.test(mottoParagraph) || /<pic:pic\b/.test(issuerParagraph)))
    add("error","picture-substituted-for-native-Word-Shape-Line","Đường kẻ là ảnh, không phải Shape Line của Word.");

  // ----- required words -----
  const every = elements(xml,"p").map(textOf).filter(Boolean), text = every.join(" "), modern = newTone(text);
  for(const marker of [NATION,MOTTO]){
    if(text.includes(marker))continue;
    if(modern.includes(marker) && options.acceptOldSpelling!==false) add("warning","old-tone-spelling",`Dấu thanh kiểu cũ trong "${marker}".`,{text:marker,expected:marker});
    else add("error","missing:"+marker,`Thiếu hoặc viết sai "${marker}".`,{text:marker});
  }
  if(!every.some(p=>SIGNATURE.test(newTone(p))))
    add("warning","signature-block-not-detected","Không nhận ra khối ký: xem lại bằng mắt.");
  if(kind==="admin" && !/((Số:|Số\s*:)\s*[0-9]+\/|\[SỐ VĂN BẢN\])/.test(text))
    warnings.push("document-number-not-independently-verified");
  warnings.push(...codes.warning);
  warnings.push("Mandatory: export PDF then run qa_admin_pdf_geometry.py --mode verify for true issuer/motto line width and position; inspect all rendered pages. Shape existence alone is not visual QA.");
  warnings.push("Verify scope, template precedence, charter authority, numbering register and signer before release.");
  const errors=[...codes.error];
  return {
    mode:"nd30_style",docKind:kind,layout,structuralPass:errors.length===0,
    status:errors.length?"blocked":"visual_qa_pending",
    visualQaRequired:true,readyToSign:false,sha256:createHash("sha256").update(bytes).digest("hex"),
    errors,warnings,issues,
    measured:{
      a4,marginsMm:mm,normalFont:font,normalSizePt:Number.isFinite(size)&&size>0?size:null,
      mottoRuleDetected:motto,issuerRuleDetected:issuer,bodyBelow13Pt:below13,
      bodyProseCount,bodyNotJustified,bodyIndentInvalid,bodySpacingInvalid,bodyLineSpacingInvalid,
    },
  };
}
export async function auditAdminDocxFile(path: string, options: AdminAuditOptions = {}): Promise<AdminDocxAudit> {
  return auditAdminDocxBuffer(await readFile(path), options);
}
