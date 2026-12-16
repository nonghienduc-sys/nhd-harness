import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { auditAdminDocxBuffer } from "../dist/admin-docx-quality-gate.js";
import { planArtifactWorkflow } from "../dist/artifact-intelligence.js";

async function synthetic({marginLeft=1814,normalSize=26,mottoLine=true,bodySize=26,issuerLine=true,imageLines=false,bodyAlign="both",bodyIndent=567,bodyAfter=120,bodyLine=276,appendixLandscape=false}={}) {
  const nativeLine=name=>'<w:r><w:drawing><wp:anchor><wp:docPr name="'+name+'"/><a:graphicData><wps:wsp><wps:spPr><a:prstGeom prst="line"/></wps:spPr></wps:wsp></a:graphicData></wp:anchor></w:drawing></w:r>';
  const imageLine='<w:r><w:drawing><wp:inline><pic:pic><pic:blipFill/></pic:pic></wp:inline></w:drawing></w:r>';
  const leftLine=issuerLine?(imageLines?imageLine:nativeLine("NHD_Line_Duoi_Ten_HTX")):'';
  const rightLine=mottoLine?(imageLines?imageLine:nativeLine("NHD_Line_Duoi_Tieu_Ngu")):'';
  const xml=[
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>',
  '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>HỢP TÁC XÃ THỬ NGHIỆM</w:t></w:r>',
  leftLine,
  '</w:p></w:tc><w:tc><w:p><w:r><w:t>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</w:t></w:r></w:p>',
  '<w:p><w:r><w:t>Độc lập - Tự do - Hạnh phúc</w:t></w:r>',
  rightLine,'</w:p></w:tc></w:tr></w:tbl>',
  '<w:p><w:pPr><w:jc w:val="'+bodyAlign+'"/><w:ind w:firstLine="'+bodyIndent+'"/><w:spacing w:after="'+bodyAfter+'" w:line="'+bodyLine+'" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:sz w:val="'+bodySize+'"/></w:rPr><w:t>Điều 1. Nội dung đúng thể thức.</w:t></w:r></w:p>',
  ...(appendixLandscape?['<w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1247" w:bottom="1247" w:left="'+marginLeft+'" w:right="1020"/></w:sectPr></w:pPr></w:p>','<w:p><w:r><w:t>PHỤ LỤC</w:t></w:r></w:p>','<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1134" w:bottom="1134" w:left="1134" w:right="1134"/></w:sectPr>']
   :['<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1247" w:bottom="1247" w:left="'+marginLeft+'" w:right="1020"/></w:sectPr>']),
  '</w:body></w:document>'
  ].join('');
  const styles='<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Normal"><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="'+normalSize+'"/></w:rPr></w:style></w:styles>';
  const zip=new JSZip();zip.file("word/document.xml",xml); zip.file("word/styles.xml",styles);
  return zip.generateAsync({type:"nodebuffer"});
}
test("independent ND30 audit passes structural rules but cannot self-certify visual QA", async()=>{
  const result=await auditAdminDocxBuffer(await synthetic());
  assert.equal(result.structuralPass,true,JSON.stringify(result.errors));
  assert.equal(result.status,"visual_qa_pending");
  assert.equal(result.readyToSign,false);
  assert.equal(result.visualQaRequired,true);
  assert.equal(result.measured.normalSizePt,13);
  assert.ok(result.sha256.length===64);
});
test("gate blocks incorrect margin, 11.5pt Normal and missing motto line",async()=>{
 const out=await auditAdminDocxBuffer(await synthetic({marginLeft:1560,normalSize:23,mottoLine:false}));
 assert.equal(out.status,"blocked");assert.ok(out.errors.includes("left-margin-out-of-range"));
 assert.ok(out.errors.includes("normal-size-not-13-14pt"));assert.ok(out.errors.includes("missing-or-undetected-motto-rule"));
});
test("gate blocks body font size override below 13pt even if Normal is correct",async()=>{
 const out=await auditAdminDocxBuffer(await synthetic({bodySize:22}));
 assert.ok(out.errors.includes("body-text-below-13pt"));
});
test("formal HTX decision gets canonical formatter and mandatory visual QA",()=>{
 const a=planArtifactWorkflow({text:"Tạo quyết định của HTX Nông Dược Vùng Cao Yên Thế, ủy quyền Giám đốc chuyển 44 triệu đối ứng OCOP",target:"quyet_dinh_htx.docx",application:"word"});
 assert.ok(a.recommendedSkills.includes("viet-admin-format-checker"),JSON.stringify(a));
 assert.equal(a.qa.structural,true);assert.equal(a.qa.visual,true);
 assert.ok(a.warnings.some(w=>w.includes("FINAL DOCX QUALITY GATE")));
});
test("explicit NĐ30 in HTX legal document chooses formatting skill without declaring legal applicability",()=>{
 const a=planArtifactWorkflow({text:"Làm giấy ủy quyền cho HTX theo Nghị định 30",target:"giay_uy_quyen.docx",application:"word"});
 assert.ok(a.recommendedSkills.includes("viet-admin-format-checker"));assert.equal(a.qa.visual,true);
 assert.ok(a.warnings.some(w=>w.includes("not automatically")));
});
test("mere cooperative charter review does not force NĐ30",()=>{
 const a=planArtifactWorkflow({text:"Đọc và đánh giá Điều lệ HTX",application:"word"});
 assert.equal(a.artifactType,"legal_structured_document");
 assert.ok(!a.recommendedSkills.includes("viet-admin-format-checker"));
});
test("academic thesis does not pick admin formatter",()=>{
 const a=planArtifactWorkflow({text:"Chỉnh sửa khóa luận NEU",target:"kltn.docx",application:"word"});
 assert.ok(!a.recommendedSkills.includes("viet-admin-format-checker"));
});


test("reproduction: inline picture lines must fail the native Word Shape Line gate",async()=>{
 const a=await auditAdminDocxBuffer(await synthetic({imageLines:true}));
 assert.equal(a.status,"blocked");
 assert.ok(a.errors.includes("picture-substituted-for-native-Word-Shape-Line"),JSON.stringify(a.errors));
 assert.ok(a.errors.includes("missing-or-undetected-motto-rule"));
 assert.ok(a.errors.includes("missing-or-undetected-issuer-rule"));
});

test("strict body formatting gate blocks left alignment even when Shape Lines and font pass",async()=>{
 const a=await auditAdminDocxBuffer(await synthetic({bodyAlign:"left"}));
 assert.equal(a.status,"blocked");
 assert.ok(a.errors.includes("body-paragraphs-not-justified"),JSON.stringify(a.errors));
 assert.equal(a.measured.bodyNotJustified,1);
});
test("strict body formatting gate rejects short first-line indent",async()=>{
 const a=await auditAdminDocxBuffer(await synthetic({bodyIndent:310}));
 assert.ok(a.errors.includes("body-first-line-indent-not-1-or-1.27cm"),JSON.stringify(a.errors));
});
test("strict body formatting gate rejects too-short paragraph gap and line spacing",async()=>{
 const a=await auditAdminDocxBuffer(await synthetic({bodyAfter:60,bodyLine:180}));
 assert.ok(a.errors.includes("body-paragraph-gap-under-6pt"),JSON.stringify(a.errors));
 assert.ok(a.errors.includes("body-line-spacing-outside-1-to-1.5"),JSON.stringify(a.errors));
});

async function edited(change,options){
 const zip=await JSZip.loadAsync(await synthetic()),xml=await zip.file("word/document.xml").async("string");
 const next=change(xml); assert.notEqual(next,xml);
 zip.file("word/document.xml",next);
 return auditAdminDocxBuffer(await zip.generateAsync({type:"nodebuffer"}),options);
}
const centred=text=>'<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:t>'+text+'</w:t></w:r></w:p><w:sectPr>';
test("old tone spelling of the national title is a warning, an error only on request",async()=>{
 const old=xml=>xml.replace("CỘNG HÒA","CỘNG HOÀ");
 const a=await edited(old);
 assert.equal(a.structuralPass,true,JSON.stringify(a.errors));
 assert.ok(a.warnings.join(" ").includes("old-tone-spelling"),JSON.stringify(a.warnings));
 assert.equal((await edited(old,{acceptOldSpelling:false})).structuralPass,false);
});
test("form-number and attachment lines are exempt; other phrases only when asked",async()=>{
 const line=text=>xml=>xml.replace("<w:sectPr>",centred(text));
 assert.equal((await edited(line("(Kèm theo Nghị quyết số 01/NQ-HĐQT ngày 14 tháng 12 năm 2026 của Hội đồng quản trị)"))).structuralPass,true);
 const odd=line("Ghi chú nội bộ của bản thảo này được viết bằng chữ nhỏ hơn phần thân bài bên trên.");
 assert.equal((await edited(odd)).structuralPass,false);
 assert.equal((await edited(odd,{exemptParagraphs:["Ghi chú nội bộ"]})).structuralPass,true);
 await assert.rejects(edited(odd,{exemptParagraphs:["a"]}),/exempt_paragraphs/);
});
test("a petition needs no issuing organisation, yet keeps margins and the national title",async()=>{
 const noIssuer=await synthetic({issuerLine:false});
 assert.equal((await auditAdminDocxBuffer(noIssuer)).structuralPass,false);
 assert.equal((await auditAdminDocxBuffer(noIssuer,{docKind:"petition"})).structuralPass,true);
 for(const docKind of ["petition","contract","charter","state_form"]){
  const bad=await auditAdminDocxBuffer(await synthetic({marginLeft:1134,bodySize:24,mottoLine:false}),{docKind});
  for(const code of ["left-margin-out-of-range","body-text-below-13pt","missing-or-undetected-motto-rule"])assert.ok(bad.errors.includes(code),docKind+" "+code);
  assert.ok(bad.issues.find(i=>i.code==="body-text-below-13pt").text.startsWith("Điều 1"));
 }
});

test("a landscape appendix section is accepted and margins come from the body section (0.36.0)",async()=>{
 const out=await auditAdminDocxBuffer(await synthetic({appendixLandscape:true}));
 assert.ok(!out.errors.includes("page-not-A4"),JSON.stringify(out.errors));
 assert.ok(!out.errors.some(e=>/margin/.test(e)),JSON.stringify(out.errors));
 assert.equal(out.measured.a4,true); assert.equal(out.measured.marginsMm.left,32);
 assert.ok(out.issues.some(i=>i.code==="landscape-appendix-section"));
});
