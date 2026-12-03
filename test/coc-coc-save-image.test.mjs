import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService, validateSaveImagePath } from '../dist/coc-coc-bridge.js';
import { capabilityIsMutation } from '../dist/capability-registry.js';

// A complete 1 x 1 PNG, not merely a magic prefix.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP436DwHwAGwAKfEDfU4gAAAABJRU5ErkJggg==', 'base64');
const tabId = 3000000042, url = 'https://example.test/gallery';
const payload = (extra={}) => ({ok:true,base64:png.toString('base64'),mime:'image/png',naturalWidth:99,naturalHeight:99,candidates:2,...extra});

async function fixture(fn) {
  const dir=mkdtempSync(path.join(tmpdir(),'nhd-save-image-test-'));
  const allowed=path.join(dir,'Downloads'), outside=path.join(dir,'Downloads-other');
  mkdirSync(allowed); mkdirSync(outside);
  const previous=process.env.NHD_UPLOAD_ALLOWED_ROOTS;
  process.env.NHD_UPLOAD_ALLOWED_ROOTS=allowed;
  try { return await fn({dir,allowed,outside,dest:path.join(allowed,'image.png')}); }
  finally {
    if(previous===undefined)delete process.env.NHD_UPLOAD_ALLOWED_ROOTS;else process.env.NHD_UPLOAD_ALLOWED_ROOTS=previous;
    rmSync(dir,{recursive:true,force:true});
  }
}

function bridge(result=payload()) {
  const audits=[],calls=[],risks=[],leases=[];let releases=0;
  const service=new CocCocBridgeService({audit:(...args)=>audits.push(args)});
  service.tabs.set(tabId,{tabId,nativeTabId:42,browserId:'chrome-test',url,lastSeenAt:new Date().toISOString()});
  service.requireAuthorization=(risk,id)=>risks.push({risk,id});
  service.consumeTabCapabilityIfApplicable=(id,risk,task)=>leases.push({id,risk,task});
  service.guardTabMutation=(id,task,op)=>{
    assert.equal(id,tabId);assert.equal(op,'coc_coc_save_image');
    return {releaseEphemeral(){releases++;}};
  };
  service.issue=async(id,type,command)=>{calls.push({id,type,command});return {ok:true,result};};
  return {service,audits,calls,risks,leases,get releases(){return releases;}};
}

test('schema requires bounded global tab_id/path, exclusive selectors, and default no-overwrite; registry passes all args',async()=>{
  const schemas=new Map(),called=[];
  registerBrowserTools({server:{registerTool(name,config,fn){schemas.set(name,{config,fn});}},runtime:{cocCocBridge:{saveImage(...args){called.push(args);return {ok:true};}}}});
  const {config,fn}=schemas.get('coc_coc_save_image'),schema=config.inputSchema;
  assert.ok(capabilityIsMutation('coc_coc_save_image'));
  const good={tab_id:tabId,path:'C:\\Downloads\\x.png'};
  for(const bad of [{path:good.path},{tab_id:tabId},{...good,tab_id:-1},{...good,tab_id:0.5},{...good,path:''},{...good,path:'x'.repeat(32768)},{...good,selector:'x'.repeat(2001)},{...good,alt_contains:'x'.repeat(201)},{...good,selector_id:'x'.repeat(201)},{...good,selector:'img',alt_contains:'image'}]){
    assert.equal(schema.safeParse(bad).success,false);
  }
  assert.equal(schema.parse(good).overwrite,false);
  assert.equal(schema.safeParse({...good,selector_id:'cocsel-id'}).success,true);
  await fn({...good,selector:'img.illustration',overwrite:true,task_run_id:'task'});
  assert.deepEqual(called[0],[tabId,good.path,undefined,'img.illustration',undefined,true,'task']);
});

test('path rejects traversal, UNC, relative, NUL, outside root and wrong extension',async()=>fixture(async({allowed,outside,dest})=>{
  const cases=[
    [path.join(outside,'x.png'),'path_not_allowed'],
    [allowed+path.sep+'..'+path.sep+path.basename(allowed)+path.sep+'x.png','path_not_allowed'],
    ['\\\\server\\share\\x.png','path_not_allowed'],
    ['relative.png','path_not_allowed'],
    [dest+'\0','path_not_allowed'],
    [path.join(allowed,'x.exe'),'extension_not_allowed'],
  ];
  for(const [file,error] of cases)assert.deepEqual(await validateSaveImagePath(file),{ok:false,error});
  const nested=path.join(allowed,'nested','images','good.PNG');
  const r=await validateSaveImagePath(nested);
  assert.equal(r.ok,true);assert.equal(r.mime,'image/png');assert.ok(existsSync(path.dirname(nested)));
}));

test('junction/symlink escape is rejected before directory creation and for an existing target',(t)=>fixture(async({allowed,outside})=>{
  const link=path.join(allowed,'escape');
  try {symlinkSync(outside,link,process.platform==='win32'?'junction':'dir');}
  catch(error){t.skip('Symlink/junction unavailable: '+error.code);return;}
  const file=path.join(link,'new','x.png');
  assert.deepEqual(await validateSaveImagePath(file),{ok:false,error:'path_not_allowed'});
  assert.equal(existsSync(path.join(outside,'new')),false);
  writeFileSync(path.join(outside,'x.png'),png);
  assert.deepEqual(await validateSaveImagePath(path.join(link,'x.png'),true),{ok:false,error:'path_not_allowed'});
}));

test('existing destination is not clobbered unless explicitly requested',async()=>fixture(async({dest,allowed})=>{
  writeFileSync(dest,'original');
  assert.deepEqual(await validateSaveImagePath(dest),{ok:false,error:'file_exists'});
  const fake=bridge();
  assert.deepEqual(await fake.service.saveImage(tabId,dest),{ok:false,error:'file_exists'});
  assert.equal(fake.calls.length,0);assert.equal(readFileSync(dest,'utf8'),'original');
  const r=await fake.service.saveImage(tabId,dest,undefined,undefined,undefined,true,'task');
  assert.equal(r.ok,true);assert.deepEqual(readFileSync(dest),png);assert.deepEqual(readdirSync(allowed),['image.png']);
}));

test('saves exact PNG, hashes the read-back, parses header dimensions, routes to exact native tab and strips image bytes from audit',async()=>fixture(async({dest,allowed})=>{
  const fake=bridge(),r=await fake.service.saveImage(tabId,dest,undefined,'img.demo',undefined,false,'task');
  assert.equal(r.ok,true);assert.equal(r.path,dest);
  assert.equal(r.sha256,createHash('sha256').update(png).digest('hex'));
  assert.equal(r.size,png.length);assert.equal(r.mime,'image/png');assert.equal(r.width,1);assert.equal(r.height,1);
  assert.equal(r.candidates,2);assert.deepEqual(readFileSync(dest),png);assert.deepEqual(readdirSync(allowed),['image.png']);
  assert.equal(fake.calls.length,1);
  assert.deepEqual(fake.calls[0],{id:tabId,type:'browser_command',command:{action:'save_image',tabId:42,expectedUrl:url,selectorId:undefined,selector:'img.demo',altContains:undefined}});
  assert.equal(fake.risks[0].risk.level,'high');assert.equal(fake.risks[0].risk.category,'download');
  assert.equal(fake.leases[0].risk.capabilityAction,'download');assert.equal(fake.releases,1);
  assert.equal(fake.audits[0][0],'coc_coc_save_image');assert.equal(fake.audits[0][1],'success');
  assert.ok(!JSON.stringify(fake.audits).includes(png.toString('base64')));
  assert.ok(!JSON.stringify(fake.audits).includes(dest));
}));

test('rejects MIME/signature/extension mismatch and malformed base64, without writing or leaving temp files',async()=>fixture(async({allowed,dest})=>{
  for(const [data,target,error] of [
    [payload({mime:'image/jpeg'}),dest,'image_type_mismatch'],
    [payload(),path.join(allowed,'wrong.jpg'),'image_type_mismatch'],
    [payload({base64:Buffer.from('not an image').toString('base64')}),dest,'image_type_mismatch'],
    [payload({base64:'abcd!'}),dest,'image_read_failed'],
  ]){
    const fake=bridge(data);
    assert.deepEqual(await fake.service.saveImage(tabId,target),{ok:false,error});
    assert.deepEqual(readdirSync(allowed),[]);
    assert.equal(fake.calls.length,1);assert.equal(fake.releases,1);
  }
}));

test('oversize image is rejected server-side, never creates a file or temp',async()=>fixture(async({dest,allowed})=>{
  const fake=bridge(payload({base64:Buffer.alloc(25*1024*1024+1).toString('base64')}));
  assert.deepEqual(await fake.service.saveImage(tabId,dest),{ok:false,error:'image_too_large'});
  assert.deepEqual(readdirSync(allowed),[]);
}));

test('missing task authorization and wrong global id are refused before directory creation or dispatch',async()=>fixture(async({allowed})=>{
  const service=new CocCocBridgeService({audit(){}});
  service.tabs.set(tabId,{tabId,nativeTabId:42,browserId:'chrome-test',url,lastSeenAt:new Date().toISOString()});
  let calls=0;service.issue=async()=>{calls++;};
  const dest=path.join(allowed,'new','image.png');
  await assert.rejects(service.saveImage(tabId,dest),/high-risk action requires/);
  await assert.rejects(service.saveImage(42,dest),/global tab_id/);
  assert.equal(calls,0);assert.deepEqual(readdirSync(allowed),[]);
}));

test('selector_id is bound to a fresh inspected img in the exact tab; no retries on ambiguous result',async()=>fixture(async({dest,allowed})=>{
  const fake=bridge();
  fake.service.selectors.set('other',{tabId:123,expiresAt:Date.now()+60000,meta:{tag:'img'}});
  fake.service.selectors.set('button',{tabId,expiresAt:Date.now()+60000,meta:{tag:'button'}});
  fake.service.selectors.set('image',{tabId,expiresAt:Date.now()+60000,meta:{tag:'img',name:'scene',text:''}});
  for(const id of ['other','button','missing']){
    assert.deepEqual(await fake.service.saveImage(tabId,dest,id),{ok:false,error:'image_not_found'});
  }
  assert.equal(fake.calls.length,0);
  let attempts=0;
  fake.service.issue=async()=>{attempts++;throw Error('ambiguous response');};
  assert.deepEqual(await fake.service.saveImage(tabId,dest,'image'),{ok:false,error:'image_read_failed'});
  assert.equal(attempts,1);assert.deepEqual(readdirSync(allowed),[]);
}));

test('large result route only accepts a pending save-image command from the owning browser',async()=>{
  const service=new CocCocBridgeService({audit(){}});
  service.tabs.set(tabId,{tabId,nativeTabId:42,browserId:'chrome-test',url,lastSeenAt:new Date().toISOString()});
  const pending=service.issue(tabId,'browser_command',{action:'save_image'},10000);
  const id=[...service.commands.keys()][0],data={id,ok:true,browserId:'chrome-test',result:payload()};
  assert.equal(service.resolveResult(data).ignored,true);
  assert.equal(service.resolveResult({...data,browserId:'other'},true).ignored,true);
  assert.equal(service.resolveResult(data,true).ok,true);
  assert.equal((await pending).ok,true);
  const normal=service.issue(tabId,'page_info',{},10000);
  const n=[...service.commands.keys()][0];
  assert.equal(service.resolveResult({id:n,ok:true,browserId:'chrome-test'},true).ignored,true);
  assert.equal(service.resolveResult({id:n,ok:true,browserId:'chrome-test'}).ok,true);
  await normal;
});

test('MAIN-world fixed image selection chooses the largest visible image, preserves bytes and uses canvas only when fetch fails',async()=>{
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function saveImagePageOperation('),bg.indexOf('async function executeSaveImage('));
  const location={href:url};
  let fetched=[],canvasReads=0,mode='fetch';
  const window={innerWidth:500,innerHeight:500,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'}),fetch:async src=>{
    fetched.push(src);if(mode!=='fetch')throw Error('CORS');
    return new Response(png,{headers:{'content-type':'image/png'}});
  }};
  const images=[];
  const document={defaultView:window,querySelectorAll(selector){
    if(selector==='img'||selector==='*'||selector==='.multiple')return images;
    if(selector==='#large')return [images[1]];
    if(selector==='#small')return [images[0]];
    return [];
  },createElement(tag){assert.equal(tag,'canvas');return {getContext:()=>({drawImage(){}}),toDataURL(){canvasReads++;if(mode==='tainted')throw Error('tainted');return 'data:image/png;base64,'+png.toString('base64');}};}};
  for(const [name,width,left] of [['small',50,0],['large',300,0],['offscreen',400,1000]])images.push({
    tagName:'IMG',ownerDocument:document,isConnected:true,naturalWidth:1,naturalHeight:1,currentSrc:'blob:'+name,
    getAttribute:key=>key==='alt'?'New Image':null,getBoundingClientRect:()=>({left,right:left+width,top:0,bottom:width}),
  });
  class FileReader {
    readAsDataURL(blob){blob.arrayBuffer().then(bytes=>{this.result='data:'+blob.type+';base64,'+Buffer.from(bytes).toString('base64');this.onload();});}
  }
  const run=vm.runInNewContext(source+'\nsaveImagePageOperation',{document,window,location,FileReader,Blob,Date});
  let r=await run({expectedUrl:url,altContains:'new IMAGE'});
  assert.equal(r.ok,true);assert.equal(r.candidates,2);assert.equal(r.method,'fetch');assert.equal(r.base64,png.toString('base64'));
  assert.deepEqual(fetched,['blob:large']);assert.equal(canvasReads,0);
  r=await run({expectedUrl:url,selector:'.multiple'});assert.equal(r.error,'image_not_found');assert.equal(fetched.length,1);
  r=await run({expectedUrl:url,target:{index:0,src:'blob:small',alt:'New Image',ariaLabel:null}});
  assert.equal(r.ok,true);assert.equal(fetched.at(-1),'blob:small');
  mode='canvas';r=await run({expectedUrl:url,selector:'#large'});assert.equal(r.method,'canvas');assert.equal(canvasReads,1);
  mode='tainted';r=await run({expectedUrl:url,selector:'#large'});assert.equal(r.error,'image_read_failed');assert.equal(canvasReads,2);
  r=await run({expectedUrl:'https://different.test'});assert.equal(r.error,'image_read_failed');
});

test('extension and server use a dedicated bounded route, MAIN world and no download UI',()=>{
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function saveImagePageOperation('),bg.indexOf('// Real keyboard input is bounded'));
  const server=readFileSync(new URL('../src/server.ts',import.meta.url),'utf8');
  const dom=readFileSync(new URL('../browser-extension/chat-health/dom-bridge.js',import.meta.url),'utf8');
  assert.match(source,/world:'MAIN'/);assert.match(source,/expectedUrl/);
  assert.doesNotMatch(source,/chrome\.downloads|\.click\s*\(/);
  assert.match(bg,/action === 'save_image'/);assert.match(bg,/\/api\/coc-coc-bridge\/image-result/);
  assert.match(server,/app\.post\("\/api\/coc-coc-bridge\/image-result", localOnly/);
  assert.match(server,/limit: "35mb", inflate: false/);assert.match(server,/express\.json\(\{ limit: "6mb" \}\)/);
  assert.match(dom,/command\.type==='image_target'/);
});