import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AdminDocxReleaseGate, validateAdminReleaseProof } from "../dist/admin-docx-release-gate.js";
const validHash="a".repeat(64);
const proof=(overrides={})=>({
  schemaVersion:1,id:"a".repeat(24),candidatePath:"x.docx",pdfPath:"x.pdf",
  docxSha256:validHash,pdfSha256:"b".repeat(64),
  classification:"cooperative_admin_style",formatterSkill:"viet-admin-format-checker",
  structural:{sha256:validHash,structuralPass:true},
  geometry:{status:"PASS",errors:[],docPages:2},
  pages:[{page:1,pngPath:"1.png",sha256:"c".repeat(64)},{page:2,pngPath:"2.png",sha256:"d".repeat(64)}],
  viewedPages:[1,2],
  review:{verdict:"pass",reviewedPages:[1,2],reviewer:"QA",notes:"Reviewed",at:new Date().toISOString()},
  preparedAt:new Date().toISOString(),...overrides
});
test("release proof only passes with verified canonical skill, structure, geometry and ALL pages",()=>{
 assert.equal(validateAdminReleaseProof(proof()).pass,true);
 for(const change of [
  {review:null},{review:{...proof().review,reviewedPages:[1]}},
  {formatterSkill:"word-professional"},
  {structural:{structuralPass:false,sha256:validHash}},
  {structural:{structuralPass:true,sha256:"9".repeat(64)}},
  {geometry:{status:"FAIL",errors:["line-offset"],docPages:2}},
  {geometry:{status:"PASS",errors:[],docPages:3}},
  {pages:[{page:1,pngPath:"1.png",sha256:"c".repeat(64)}]},
  {pdfSha256:"not-a-hash"},
  {viewedPages:[1]},
 ]){
  const result=validateAdminReleaseProof(proof(change));
  assert.equal(result.pass,false,JSON.stringify(change));
  assert.ok(result.errors.length>0);
 }
});
test("missing review receipt always blocks publication preview",()=>{
 const dir=mkdtempSync(join(tmpdir(),"nhd-admin-gate-"));
 try{
  const gate=new AdminDocxReleaseGate(dir);
  assert.throws(()=>gate.previewPublish("c".repeat(24),join(dir,"release.docx")),/missing review receipt/);
  assert.throws(()=>gate.status("../../other"),/invalid review id/);
 } finally{rmSync(dir,{recursive:true,force:true});}
});
test("unsigned or edited local review metadata cannot be used for release",()=>{
 const dir=mkdtempSync(join(tmpdir(),"nhd-admin-gate-hmac-"));
 try{
  const gate=new AdminDocxReleaseGate(dir),id="1".repeat(24);
  mkdirSync(join(dir,id));
  writeFileSync(join(dir,id,"review.json"),JSON.stringify({receipt:proof({id}),signature:"0".repeat(64)}));
  assert.throws(()=>gate.status(id),/review receipt integrity mismatch/);
  assert.throws(()=>gate.previewPublish(id,join(dir,"release.docx")),/review receipt integrity mismatch/);
 } finally{rmSync(dir,{recursive:true,force:true});}
});
test("short or incomplete page review is rejected even if structural audit passed",()=>{
 const r=proof({review:{...proof().review,verdict:"fail",reviewedPages:[1]}});
 assert.equal(validateAdminReleaseProof(r).pass,false);
});
test("publish preview survives a fresh gate instance (stateless HTTP transport) and is single-use",async()=>{
 const { createHash } = await import("node:crypto");
 const { existsSync, readFileSync, readdirSync } = await import("node:fs");
 const dir=mkdtempSync(join(tmpdir(),"nhd-admin-gate-persist-"));
 try{
  const sha=p=>createHash("sha256").update(readFileSync(p)).digest("hex");
  const docx=join(dir,"cand.docx"),pdf=join(dir,"cand.pdf"),png=join(dir,"p1.png");
  writeFileSync(docx,"docx-bytes");writeFileSync(pdf,"pdf-bytes");writeFileSync(png,"png-bytes");
  const id="2".repeat(24),d=sha(docx);
  const r=proof({id,candidatePath:docx,pdfPath:pdf,docxSha256:d,pdfSha256:sha(pdf),
    structural:{sha256:d,structuralPass:true},geometry:{status:"PASS",errors:[],docPages:1},
    pages:[{page:1,pngPath:png,sha256:sha(png)}],viewedPages:[1],
    review:{verdict:"pass",reviewedPages:[1],reviewer:"QA",notes:"ok",at:new Date().toISOString()}});
  new AdminDocxReleaseGate(dir).save(r);
  const out=join(dir,"out","release.docx");
  const prev=new AdminDocxReleaseGate(dir).previewPublish(id,out);
  // A second instance must not be able to replay the consumed preview.
  const prev2=new AdminDocxReleaseGate(dir);
  const res=new AdminDocxReleaseGate(dir).applyPublish(prev.actionId,prev.confirmationToken);
  assert.equal(res.outputSha256,d);
  assert.ok(existsSync(out));
  assert.throws(()=>prev2.applyPublish(prev.actionId,prev.confirmationToken),/preview missing or already consumed/);
  assert.equal(new AdminDocxReleaseGate(dir).status(id).status,"published");
  assert.deepEqual(readdirSync(join(dir,".pending-publish")),[]);
 } finally{rmSync(dir,{recursive:true,force:true});}
});
test("tampered or forged pending publish previews are rejected",()=>{
 const dir=mkdtempSync(join(tmpdir(),"nhd-admin-gate-forge-"));
 try{
  const gate=new AdminDocxReleaseGate(dir),aid="3".repeat(24);
  writeFileSync(join(dir,".pending-publish",aid+".json"),JSON.stringify({pending:{reviewId:"4".repeat(24),target:join(dir,"x.docx"),docSha:validHash,tokenHash:validHash,expiry:Date.now()+60000},signature:"0".repeat(64)}));
  assert.throws(()=>gate.applyPublish(aid,"t"),/pending preview integrity mismatch/);
  assert.throws(()=>gate.applyPublish(aid,"t"),/preview missing or already consumed/);
  assert.throws(()=>gate.applyPublish("../../evil","t"),/preview missing or already consumed/);
 } finally{rmSync(dir,{recursive:true,force:true});}
});

const MAKE=`
import sys,json,fitz
o=json.loads(sys.argv[2]); F="C:/Windows/Fonts/times.ttf"; d=fitz.open(); pg=d.new_page(width=595.3,height=841.9); f=fitz.Font(fontfile=F)
def put(x,y,t,s=13): pg.insert_text((x,y),t,fontsize=s,fontname="tnr",fontfile=F)
def mid(c,y,t,s=13):
    w=f.text_length(t,s); put(c-w/2,y,t,s); return c-w/2,c+w/2
a,b=mid(165,75,"HỢP TÁC XÃ THỬ NGHIỆM",12); w=(b-a)*.45
pg.draw_line((165-w/2,84),(165+w/2,84),width=.75)
mid(420,75,"CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM",12); a,b=mid(420,92,"Độc lập - Tự do - Hạnh phúc")
if o.get("motto",True): pg.draw_line((a,101),(b,101),width=.75)
for i,t in enumerate(o["body"]): put(85+(28 if i==0 else 0),150+i*18,t)
d.save(sys.argv[1])`;
const BODY=["Điều 1. Hội đồng quản trị thông qua kế hoạch sản xuất của hợp tác xã trong","năm tới và giao Giám đốc tổ chức thực hiện theo đúng tiến độ đã được các","thành viên thống nhất tại cuộc họp gần nhất của Hội đồng quản trị, báo cáo","kết quả bằng văn bản trước ngày cuối cùng của mỗi quý để Hội đồng quản trị","xem xét, điều chỉnh và thông báo cho toàn thể thành viên được biết rõ."];
async function pair(dir,name,{motto=true,body=BODY,left=1701,drop=0}={}){
 const {default:JSZip}=await import("jszip"); const {execFileSync}=await import("node:child_process");
 const line='<w:r><w:drawing><wp:anchor><wp:docPr id="1" name="L"/><a:graphic><a:graphicData><wps:wsp><wps:spPr><a:prstGeom prst="line"/></wps:spPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>';
 const p=(t,x="")=>"<w:p><w:r><w:t>"+t+"</w:t></w:r>"+x+"</w:p>",zip=new JSZip();
 zip.file("word/document.xml",'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><w:body><w:tbl><w:tr><w:tc>'+p("HỢP TÁC XÃ THỬ NGHIỆM",line)+"</w:tc><w:tc>"+p("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM")+p("Độc lập - Tự do - Hạnh phúc",line)+'</w:tc></w:tr></w:tbl><w:p><w:pPr><w:jc w:val="both"/><w:ind w:firstLine="567"/><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:sz w:val="26"/></w:rPr><w:t>'+body.join(" ")+'</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1247" w:bottom="1247" w:left="'+left+'" w:right="1020"/></w:sectPr></w:body></w:document>');
 zip.file("word/styles.xml",'<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Normal"><w:rPr><w:rFonts w:ascii="Times New Roman"/><w:sz w:val="26"/></w:rPr></w:style></w:styles>');
 const docx=join(dir,name+".docx"),pdf=join(dir,name+".pdf"),py=join(dir,"make.py");
 writeFileSync(docx,await zip.generateAsync({type:"nodebuffer"})); writeFileSync(py,MAKE);
 execFileSync("python",["-X","utf8",py,pdf,JSON.stringify({motto,body:body.slice(0,body.length-drop)})]);
 return [docx,pdf];
}
const onWindows={skip:process.platform!=="win32"};
test("prepare opens a review for a clean file and blocks each real defect with its place on the page",onWindows,async()=>{
 const dir=mkdtempSync(join(tmpdir(),"nhd-admin-gate-prepare-"));
 try{
  const gate=new AdminDocxReleaseGate(join(dir,"gate"));
  const run=async(name,o)=>gate.prepare(...await pair(dir,name,o),"cooperative_admin_style");
  const good=await run("Tốt",{});
  assert.equal(good.status,"visual_review_required"); assert.equal(good.readyToSign,false); assert.equal(good.renderedPages.length,1);
  assert.equal(gate.status(good.reviewId).pass??false,false,"nobody has looked at the pages yet");
  const blocked=async(name,o,reason,code)=>{
   const error=await run(name,o).then(()=>assert.fail(name+" must be blocked"),e=>e);
   assert.equal(error.code,"ADMIN_RELEASE_BLOCKED",String(error)); assert.match(error.message,reason);
   const f=error.extra.findings.find(x=>x.code===code); assert.ok(f,JSON.stringify(error.extra));
   assert.ok(f.page>=1&&f.mm&&f.text&&f.rule,JSON.stringify(f));
  };
  await blocked("ke",{motto:false},/PDF geometry motto-line-not-rendered/,"motto-line-not-rendered");
  await blocked("le",{left:1134},/left-margin-out-of-range/,"left-margin-out-of-range");
  const lost=await run("chu",{drop:1}).then(()=>assert.fail("lost text must be blocked"),e=>e);
  assert.match(lost.message,/PDF does not reproduce DOCX text/);
 } finally{rmSync(dir,{recursive:true,force:true});}
});
test("the QA script and the release gate reach the same verdict",onWindows,async()=>{
 const {spawnSync}=await import("node:child_process");
 const dir=mkdtempSync(join(tmpdir(),"nhd-admin-gate-qa-"));
 try{
  for(const [name,o,code] of [["a",{},0],["b",{motto:false},2],["c",{left:1134},2]]){
   const [docx,pdf]=await pair(dir,name,o);
   const r=spawnSync("python",["-X","utf8","scripts/qa_admin_pdf_geometry.py","--pdf",pdf,"--docx",docx],{encoding:"utf8"});
   assert.equal(r.status,code,r.stdout+r.stderr);
  }
 } finally{rmSync(dir,{recursive:true,force:true});}
});
