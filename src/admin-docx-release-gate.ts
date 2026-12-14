import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync, renameSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { auditAdminDocxFile, type AdminAuditOptions, type AdminDocxAudit } from "./admin-docx-quality-gate.js";
import { DocToolError, runDocTool } from "./doc-python.js";

export type AdminReview = {
  schemaVersion:1; id:string; candidatePath:string; pdfPath:string;
  docxSha256:string; pdfSha256:string;
  classification:"government_admin"|"cooperative_admin_style";
  formatterSkill:"viet-admin-format-checker"; structural:AdminDocxAudit;
  geometry:{status:string;errors:string[];docPages:number;measurements?:unknown};
  pages:Array<{page:number;pngPath:string;sha256:string}>;
  viewedPages:number[];
  review:null|{verdict:"pass"|"fail";reviewedPages:number[];reviewer:string;notes:string;at:string};
  preparedAt:string;
};
const sha=(b:Uint8Array)=>createHash("sha256").update(b).digest("hex");
const hash=(p:string)=>sha(readFileSync(p));
const hex=()=>randomBytes(12).toString("hex");
const isSha=(s:string)=>/^[a-f0-9]{64}$/.test(s);
export type AdminFinding={code:string;severity:"error"|"warning";message:string;rule:string;page?:number;
  mm?:{x:number;y:number;w:number;h:number};text?:string;measured?:unknown;expected?:unknown;missing?:unknown};
type MeasuredPdf={status:string;errors:string[];warnings:string[];findings:AdminFinding[];docPages:number;layout:string;
  measurements:unknown;pages:AdminReview["pages"]};
const blocked=(reason:string,extra:Record<string,unknown>={})=>new DocToolError("ADMIN_RELEASE_BLOCKED","ADMIN_RELEASE_BLOCKED: "+reason,extra);
function exact(path:string,ext:string) {
  const abs=resolve(path);
  if(extname(abs).toLowerCase()!==ext||!existsSync(abs)||!statSync(abs).isFile())
    throw new Error("ADMIN_RELEASE_BLOCKED: missing "+ext+" file "+abs);
  return abs;
}
export function validateAdminReleaseProof(r:AdminReview) {
  const errors:string[]=[];
  if(r.formatterSkill!=="viet-admin-format-checker")errors.push("canonical-skill-absent");
  if(!r.structural.structuralPass||r.structural.sha256!==r.docxSha256)errors.push("structural-audit-failed-or-stale");
  if(r.geometry.status!=="PASS"||r.geometry.errors.length)errors.push("geometry-not-verified");
  if(!isSha(r.docxSha256)||!isSha(r.pdfSha256))errors.push("document-hashes-invalid");
  if(r.geometry.docPages<1||r.pages.length!==r.geometry.docPages)errors.push("rendered-pages-incomplete");
  if(r.pages.some((p,i)=>p.page!==i+1||!isSha(p.sha256)))errors.push("page-sha-invalid");
  if((r.viewedPages??[]).length!==r.pages.length || r.pages.some(p=>!(r.viewedPages??[]).includes(p.page)))
    errors.push("page-image-not-actually-retrieved");
  if(!r.review||r.review.verdict!=="pass")errors.push("visual-qa-not-approved");
  if(r.review){
    const numbers=r.review.reviewedPages;
    if(numbers.length!==r.pages.length || r.pages.some((p)=>!numbers.includes(p.page)))errors.push("visual-qa-pages-incomplete");
  }
  return {pass:errors.length===0,errors};
}
type Pending={reviewId:string;target:string;docSha:string;tokenHash:string;expiry:number};
/**
 * Pending publish previews are persisted on disk (HMAC-signed, token stored only as a hash)
 * because the MCP HTTP transport is stateless: each request may construct a fresh gate
 * instance, and the server may restart between preview and apply.
 */
export class AdminDocxReleaseGate {
  readonly reviewDir:string;
  private readonly pendingDir:string;
  private readonly secret:Buffer;
  constructor(reviewDir:string){
    this.reviewDir=resolve(reviewDir);mkdirSync(this.reviewDir,{recursive:true});
    const secretFile=join(this.reviewDir,".review-hmac-key");
    if(!existsSync(secretFile)) {
      try {writeFileSync(secretFile,randomBytes(32),{flag:"wx",mode:0o600});}catch(e){if(!existsSync(secretFile))throw e;}
    }
    this.secret=readFileSync(secretFile);
    if(this.secret.length!==32)throw new Error("ADMIN_RELEASE_BLOCKED: invalid review signing key");
    this.pendingDir=join(this.reviewDir,".pending-publish");mkdirSync(this.pendingDir,{recursive:true});
  }
  private signature(r:AdminReview){return createHmac("sha256",this.secret).update(JSON.stringify(r)).digest("hex");}
  private pendingSignature(p:Pending){return createHmac("sha256",this.secret).update("pending:"+JSON.stringify(p)).digest("hex");}
  private pendingFile(actionId:string){
    if(!/^[0-9a-f]{24}$/.test(actionId))throw new Error("ADMIN_RELEASE_BLOCKED: invalid action id");
    return join(this.pendingDir,actionId+".json");
  }
  private savePending(actionId:string,p:Pending){
    writeFileSync(this.pendingFile(actionId),JSON.stringify({pending:p,signature:this.pendingSignature(p)})+"\n",{flag:"wx",mode:0o600});
  }
  /** Atomically claims a pending preview: rename succeeds for exactly one consumer. */
  private consumePending(actionId:string):Pending|null{
    let path:string;
    try{path=this.pendingFile(actionId);}catch{return null;}
    const claimed=path+".claimed-"+hex();
    try{renameSync(path,claimed);}catch{return null;}
    try{
      const env=JSON.parse(readFileSync(claimed,"utf8")) as {pending:Pending;signature:string};
      const mac=this.pendingSignature(env.pending);
      if(!/^[a-f0-9]{64}$/.test(env.signature??"")||!timingSafeEqual(Buffer.from(mac),Buffer.from(env.signature)))
        throw new Error("ADMIN_RELEASE_BLOCKED: pending preview integrity mismatch");
      return env.pending;
    }finally{rmSync(claimed,{force:true});}
  }
  private prunePending(){
    try{
      for(const name of readdirSync(this.pendingDir)){
        const full=join(this.pendingDir,name);
        try{if(Date.now()-statSync(full).mtimeMs>3_600_000)rmSync(full,{force:true});}catch{/* ignore */}
      }
    }catch{/* ignore */}
  }
  private filename(reviewId:string){
    if(!/^[0-9a-f]{24}$/.test(reviewId))throw new Error("ADMIN_RELEASE_BLOCKED: invalid review id");
    return join(this.reviewDir,reviewId,"review.json");
  }
  private load(id:string):AdminReview {
    const path=this.filename(id);
    if(!existsSync(path))throw new Error("ADMIN_RELEASE_BLOCKED: missing review receipt");
    const envelope=JSON.parse(readFileSync(path,"utf8")) as {receipt:AdminReview;signature:string};
    const r=envelope.receipt;
    if(!r || r.id!==id || r.schemaVersion!==1)throw new Error("ADMIN_RELEASE_BLOCKED: receipt mismatch");
    const mac=this.signature(r);
    if(!/^[a-f0-9]{64}$/.test(envelope.signature??"") ||
       !timingSafeEqual(Buffer.from(mac),Buffer.from(envelope.signature)))
      throw new Error("ADMIN_RELEASE_BLOCKED: review receipt integrity mismatch");
    return r;
  }
  private save(r:AdminReview) {
    const path=this.filename(r.id);mkdirSync(dirname(path),{recursive:true});
    const temp=path+".pending-"+hex();
    writeFileSync(temp,JSON.stringify({receipt:r,signature:this.signature(r)},null,2)+"\n",{flag:"wx"});
    try{renameSync(temp,path);}finally{if(existsSync(temp))rmSync(temp,{force:true});}
  }
  private verifyFiles(r:AdminReview){
    if(hash(exact(r.candidatePath,".docx"))!==r.docxSha256)throw new Error("ADMIN_RELEASE_BLOCKED: DOCX mutated since receipt");
    if(hash(exact(r.pdfPath,".pdf"))!==r.pdfSha256)throw new Error("ADMIN_RELEASE_BLOCKED: PDF mutated since receipt");
    for(const p of r.pages)
      if(hash(exact(p.pngPath,".png"))!==p.sha256)throw new Error("ADMIN_RELEASE_BLOCKED: rendered page "+p.page+" changed");
  }
  /**
   * Audit the DOCX, then measure the PDF even when the audit failed, so the caller gets every
   * problem at once, each with its page, position and text. Any error blocks the release.
   */
  async prepare(candidatePath:string,pdfPath:string,classification:AdminReview["classification"],options:AdminAuditOptions&{python?:string}={}) {
    const docx=exact(candidatePath,".docx"),pdf=exact(pdfPath,".pdf"),pdfSha=hash(pdf);
    const {python,...audit}=options;
    const structural=await auditAdminDocxFile(docx,audit);
    const reviewId=hex(),outdir=join(this.reviewDir,reviewId);
    let report:MeasuredPdf;
    try{
      report=await runDocTool("admin_release_measure",{pdf,docx,doc_kind:structural.docKind,layout:structural.layout,
        accept_old_spelling:audit.acceptOldSpelling??true,structural:structural.issues,outdir},{timeoutMs:120_000,...(python?{python}:{})});
    }catch(e:any){throw blocked("render failure "+String(e?.message??e).slice(0,600),{errors:structural.errors});}
    const details={errors:report.errors,warnings:report.warnings,findings:report.findings};
    if(!structural.structuralPass)throw blocked(structural.errors.join(", "),details);
    if(report.status!=="PASS"||report.errors.length){
      const text=report.findings.find(f=>f.severity==="error"&&(f.code==="docx-body-too-short"||f.code==="pdf-text-mismatch"));
      const geometry=report.errors.filter(c=>c!=="docx-body-too-short"&&c!=="pdf-text-mismatch");
      throw blocked([...(geometry.length||!text?["PDF geometry "+geometry.join(", ")]:[]),...(text?[text.message]:[])].join("; "),details);
    }
    if(report.pages.length!==report.docPages)throw blocked("render failure: incomplete pages",details);
    const r:AdminReview={schemaVersion:1,id:reviewId,candidatePath:docx,pdfPath:pdf,docxSha256:structural.sha256,
      pdfSha256:pdfSha,formatterSkill:"viet-admin-format-checker",classification,
      structural,geometry:{status:report.status,errors:report.errors,docPages:report.docPages,measurements:report.measurements},
      pages:report.pages,viewedPages:[],review:null,preparedAt:new Date().toISOString()};
    this.verifyFiles(r);this.save(r);
    return {reviewId,status:"visual_review_required",docxSha256:r.docxSha256,pdfSha256:r.pdfSha256,pdfPath:pdf,renderedPages:r.pages,
      docKind:structural.docKind,layout:report.layout,warnings:report.warnings,findings:report.findings,measurements:report.measurements,
      legalApproval:false,readyToSign:false};
  }
  viewPage(id:string,pageNumber:number) {
    const r=this.load(id);this.verifyFiles(r);
    const page=r.pages.find(p=>p.page===pageNumber);
    if(!page)throw new Error("ADMIN_RELEASE_BLOCKED: page not in verified render");
    if(!r.review && !(r.viewedPages??[]).includes(pageNumber)){
      r.viewedPages=[...(r.viewedPages??[]),pageNumber].sort((a,b)=>a-b);
      this.save(r);
    }
    return {reviewId:id,page:pageNumber,sha256:page.sha256,mimeType:"image/png" as const,
      data:readFileSync(page.pngPath).toString("base64")};
  }
  review(id:string,verdict:"pass"|"fail",pages:number[],notes:string,reviewer:string) {
    const r=this.load(id);this.verifyFiles(r);
    if(r.review)throw new Error("ADMIN_RELEASE_BLOCKED: already reviewed");
    const selected=[...new Set(pages)].sort((a,b)=>a-b);
    if(verdict==="pass" && ((r.viewedPages??[]).length!==r.pages.length || r.pages.some(p=>!(r.viewedPages??[]).includes(p.page))))
      throw new Error("ADMIN_RELEASE_BLOCKED: every page image must be opened through office_admin_release_view_page before approval");
    if(verdict==="pass"&&(selected.length!==r.pages.length||r.pages.some(p=>!selected.includes(p.page))))
      throw new Error("ADMIN_RELEASE_BLOCKED: must review every page");
    if(!reviewer.trim()||!notes.trim())throw new Error("ADMIN_RELEASE_BLOCKED: reviewer and findings required");
    r.review={verdict,reviewedPages:selected,reviewer:reviewer.trim().slice(0,100),
      notes:notes.trim().slice(0,2000),at:new Date().toISOString()};
    this.save(r);
    return {reviewId:id,status:verdict==="pass"?"approved":"rejected",reviewedPages:selected};
  }
  previewPublish(reviewId:string,output:string) {
    const r=this.load(reviewId);this.verifyFiles(r);const proof=validateAdminReleaseProof(r);
    if(!proof.pass)throw new Error("ADMIN_RELEASE_BLOCKED: "+proof.errors.join(", "));
    if(existsSync(join(this.reviewDir,reviewId,"publish.json")))
      throw new Error("ADMIN_RELEASE_BLOCKED: review already used for publication");
    const target=resolve(output);
    if(extname(target).toLowerCase()!==".docx"||existsSync(target))
      throw new Error("ADMIN_RELEASE_BLOCKED: output must be a NEW DOCX (never overwrite)");
    const actionId=hex(),confirmationToken=randomBytes(24).toString("hex");
    this.prunePending();
    this.savePending(actionId,{reviewId,target,docSha:r.docxSha256,tokenHash:sha(Buffer.from(confirmationToken)),expiry:Date.now()+300_000});
    return {actionId,confirmationToken,target,expectedSha256:r.docxSha256,expiresInSeconds:300};
  }
  applyPublish(actionId:string,confirmationToken:string) {
    const p=this.consumePending(String(actionId));
    if(!p)throw new Error("ADMIN_RELEASE_BLOCKED: preview missing or already consumed");
    if(Date.now()>p.expiry)throw new Error("ADMIN_RELEASE_BLOCKED: preview expired");
    if(!timingSafeEqual(Buffer.from(sha(Buffer.from(String(confirmationToken)))),Buffer.from(p.tokenHash)))
      throw new Error("ADMIN_RELEASE_BLOCKED: invalid token");
    const r=this.load(p.reviewId);this.verifyFiles(r);const proof=validateAdminReleaseProof(r);
    if(!proof.pass||p.docSha!==r.docxSha256)throw new Error("ADMIN_RELEASE_BLOCKED: evidence stale");
    if(existsSync(join(this.reviewDir,r.id,"publish.json")))
      throw new Error("ADMIN_RELEASE_BLOCKED: review already published");
    if(existsSync(p.target))throw new Error("ADMIN_RELEASE_BLOCKED: concurrent output exists");
    mkdirSync(dirname(p.target),{recursive:true});
    const temp=join(dirname(p.target),".nhd-release-"+hex()+".docx");
    try{
      copyFileSync(r.candidatePath,temp);
      if(hash(temp)!==r.docxSha256)throw new Error("ADMIN_RELEASE_BLOCKED: copy mismatch");
      // Exclusive link makes an existing target impossible to overwrite.
      linkSync(temp,p.target);unlinkSync(temp);
      if(hash(p.target)!==r.docxSha256)throw new Error("ADMIN_RELEASE_BLOCKED: destination readback mismatch");
    }finally{if(existsSync(temp))rmSync(temp,{force:true});}
    const receipt={schemaVersion:1,reviewId:r.id,outputPath:p.target,outputSha256:hash(p.target),
      docxSha256:r.docxSha256,pdfSha256:r.pdfSha256,pageSha256:r.pages.map(x=>x.sha256),
      geometry:r.geometry.status,visualReview:r.review,publishedAt:new Date().toISOString(),
      readyToSign:false,legalAuthorityVerified:false};
    const receiptPath=join(this.reviewDir,r.id,"publish.json");
    try{
      writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+"\n",{flag:"wx"});
    }catch(error){
      // Do not leave an unreceipted managed publication if receipt persistence fails.
      if(existsSync(p.target) && hash(p.target)===r.docxSha256)unlinkSync(p.target);
      throw error;
    }
    return {...receipt,receiptPath};
  }
  status(id:string){
    const r=this.load(id);let stale=false;try{this.verifyFiles(r);}catch{stale=true;}
    const proof=validateAdminReleaseProof(r);
    const published=join(this.reviewDir,id,"publish.json");
    let publishedHashMatch:null|boolean=null;
    if(existsSync(published)){
      try{
        const receipt=JSON.parse(readFileSync(published,"utf8")) as {outputPath:string;outputSha256:string};
        publishedHashMatch=hash(exact(receipt.outputPath,".docx"))===receipt.outputSha256 && receipt.outputSha256===r.docxSha256;
        if(!publishedHashMatch)stale=true;
      }catch{publishedHashMatch=false;stale=true;}
    }
    return {reviewId:id,status:stale?"stale":publishedHashMatch?"published":proof.pass?"approved":"blocked",errors:proof.errors,
      docxSha256:r.docxSha256,pdfSha256:r.pdfSha256,renderedPages:r.pages.length,
      reviewedPages:r.review?.reviewedPages??[],viewedPages:r.viewedPages??[],publishedHashMatch,readyToSign:false};
  }
}

