import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { createHash, webcrypto, randomUUID } from 'node:crypto';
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
    assert.deepEqual(await fake.service.saveImage(tabId,target),{ok:false,error,...(error==='image_read_failed'?{reason:'read_failed'}:{})});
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
  fake.service.tabs.set(123,{...fake.service.tabs.get(tabId),tabId:123,nativeTabId:123});
  fake.service.selectors.set('other',{tabId:123,expiresAt:Date.now()+60000,meta:{tag:'img'}});
  fake.service.selectors.set('button',{tabId,expiresAt:Date.now()+60000,meta:{tag:'button'}});
  fake.service.selectors.set('image',{tabId,expiresAt:Date.now()+60000,meta:{tag:'img',name:'scene',text:''}});
  for(const [id,reason] of [['other','target_missing'],['button','not_img'],['missing','selector_expired']]){
    assert.deepEqual(await fake.service.saveImage(tabId,dest,id),{ok:false,error:'image_not_found',reason});
  }
  assert.equal(fake.calls.length,0);
  let attempts=0;
  fake.service.issue=async()=>{attempts++;throw Error('ambiguous response');};
  assert.deepEqual(await fake.service.saveImage(tabId,dest,'image'),{ok:false,error:'image_read_failed',reason:'bridge_timeout'});
  assert.equal(fake.audits.at(-1)[2].reason,'bridge_timeout');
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
  r=await run({expectedUrl:url,selector:'.multiple'});assert.equal(r.error,'image_not_found');assert.equal(r.reason,'multiple_matches');assert.equal(fetched.length,1);
  mode='canvas';r=await run({expectedUrl:url,selector:'#large'});assert.equal(r.method,'canvas');assert.equal(canvasReads,1);
  mode='tainted';r=await run({expectedUrl:url,selector:'#large'});assert.equal(r.error,'image_read_failed');assert.equal(r.reason,'read_failed');assert.equal(canvasReads,2);
  r=await run({expectedUrl:'https://different.test'});assert.equal(r.error,'image_read_failed');assert.equal(r.reason,'url_changed');
});


// Run the real content-script IIFE/listener and serialized background/MAIN
// functions in separate vm contexts sharing DOM nodes. No browser dependencies.
const targetAttr='data-nhd-save-image-target';
function selectorWorlds({shadow=false,reverse=false,sameSrc=false}={}) {
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const dom=readFileSync(new URL('../browser-extension/chat-health/dom-bridge.js',import.meta.url),'utf8');
  const pageCode=bg.slice(bg.indexOf('async function saveImagePageOperation('),bg.indexOf('async function executeSaveImage('));
  const workerCode=bg.slice(bg.indexOf('async function executeSaveImage('),bg.indexOf('// Real keyboard input is bounded'));
  const fetched=[],markersAtFetch=[],timers=new Map(),commands=[];
  let clock=Date.now(),timerId=0,listener,releaseCount=0,injectCount=0,afterPrepare,injectError=false;
  class Clock extends Date { static now(){return clock;} }
  const crypto={getRandomValues:array=>webcrypto.getRandomValues(array),randomUUID};
  const style=()=>({display:'block',visibility:'visible',opacity:'1'});
  const location={href:url,hostname:'example.test',port:''};
  const win={getComputedStyle:style,innerWidth:500,innerHeight:500,addEventListener(){},fetch:async src=>{
    fetched.push(src);markersAtFetch.push([first.hasAttribute(targetAttr),second.hasAttribute(targetAttr)]);
    return new Response(png,{headers:{'content-type':'image/png'}});
  }};
  const box={left:0,right:300,top:0,bottom:300,x:0,y:0,width:300,height:300};
  function node(tag,attrs={}) {
    const attributes=new Map(Object.entries(attrs));
    return {tagName:tag,isConnected:true,innerText:'',textContent:'',getBoundingClientRect:()=>box,
      getAttribute:k=>attributes.get(k)??null,hasAttribute:k=>attributes.has(k),
      setAttribute:(k,v)=>attributes.set(k,String(v)),removeAttribute:k=>attributes.delete(k)};
  }
  const first=Object.assign(node('IMG',{alt:'Generated image 1'}),{currentSrc:'blob:background',naturalWidth:50,naturalHeight:50});
  const second=Object.assign(node('IMG',{alt:'Generated image 1'}),{currentSrc:sameSrc?'blob:background':'blob:chosen',naturalWidth:300,naturalHeight:300});
  const host=node('DIV');
  function query(nodes,selector) {
    if(selector==='*')return [...nodes];
    if(selector==='img'||selector.includes(',img'))return nodes.filter(n=>n.tagName==='IMG');
    return [];
  }
  host.shadowRoot={querySelectorAll:s=>query([second],s)};
  const mainNodes=shadow?[first,host]:reverse?[second,first]:[first,second];
  const contentNodes=shadow?[first,host]:[first,second];
  const root=(nodes)=>({querySelectorAll:s=>query(nodes,s),documentElement:{dataset:{},scrollHeight:500},title:'Gallery',
    readyState:'complete',visibilityState:'visible',hasFocus:()=>true,addEventListener(){},defaultView:win});
  const mainDocument=root(mainNodes),contentDocument=root(contentNodes);
  first.ownerDocument=second.ownerDocument=mainDocument;
  const ct=vm.createContext({document:contentDocument,location,window:win,getComputedStyle:style,innerWidth:500,innerHeight:500,scrollX:0,scrollY:0,crypto,Date:Clock,
    setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id),setInterval(){},
    chrome:{runtime:{id:'extension',onMessage:{addListener(fn){listener=fn;}}}}});
  vm.runInContext(dom,ct);
  function send(command) {
    commands.push(command);
    return new Promise(resolve=>{
      assert.equal(listener({type:'NHD_COC_COC_DOM_EXEC',command},{id:'extension'},resolve),true);
    });
  }
  class FileReader {
    readAsDataURL(blob){blob.arrayBuffer().then(bytes=>{this.result='data:'+blob.type+';base64,'+Buffer.from(bytes).toString('base64');this.onload();});}
  }
  const page=vm.runInNewContext(pageCode+'\nsaveImagePageOperation',{document:mainDocument,window:win,location,Blob,FileReader,Date:Clock});
  const worker=vm.runInNewContext(pageCode+'\n'+workerCode+'\nexecuteSaveImage',{
    crypto,Date:Clock,protectTab:async()=>async()=>{releaseCount++;},
    chrome:{tabs:{get:async()=>({url,discarded:false}),sendMessage:async(id,m,options)=>{
      assert.equal(id,42);assert.equal(options.frameId,0);
      const response=await send(m.command);
      if(m.command.type==='image_target'&&afterPrepare)afterPrepare(response);
      return response;
    }},scripting:{executeScript:async({world,func,args,target})=>{
      assert.equal(world,'MAIN');assert.equal(func.name,'saveImagePageOperation');assert.equal(target.tabId,42);
      injectCount++;if(injectError)throw Error('injection lost');
      return [{result:await page(args[0])}];
    }}}
  });
  let seq=0;
  const id=()=>String(++seq);
  const inspect=async()=>{const r=await send({id:id(),type:'inspect',payload:{query:'Generated image 1',limit:20}});assert.equal(r.ok,true);return r.result.controls;};
  const save=async(selectorId,commandId=id())=>worker({id:commandId,expiresAt:clock+90000,payload:{selectorId,expectedUrl:url}},42);
  return {first,second,mainNodes,contentNodes,location,fetched,markersAtFetch,commands,timers,inspect,save,send,page,
    advance:ms=>{clock+=ms;},failInjection:()=>{injectError=true;},onPrepared:fn=>{afterPrepare=fn;},
    get releaseCount(){return releaseCount;},get injectCount(){return injectCount;}};
}

test('selector_id selects the exact inspected img among overlapping duplicate alt text',async()=>{
  const w=selectorWorlds(), controls=await w.inspect();
  assert.equal(controls.length,2);
  const r=await w.save(controls[1].selectorId);
  assert.equal(r.ok,true);assert.equal(r.candidates,1);assert.equal(r.naturalWidth,300);
  assert.deepEqual(w.fetched,['blob:chosen']);assert.equal(w.first.hasAttribute(targetAttr),false);assert.equal(w.second.hasAttribute(targetAttr),false);
});

test('selector_id finds the exact img in an open shadow root',async()=>{
  const w=selectorWorlds({shadow:true}),controls=await w.inspect();
  assert.equal(controls.length,2);
  const r=await w.save(controls[1].selectorId);
  assert.equal(r.ok,true);assert.deepEqual(w.fetched,['blob:chosen']);assert.equal(w.second.hasAttribute(targetAttr),false);
});

test('selector_id succeeds with different sources in different cross-world order (old index mismatch)',async()=>{
  const w=selectorWorlds({reverse:true}),controls=await w.inspect();
  const r=await w.save(controls[1].selectorId);
  assert.equal(r.ok,true);assert.deepEqual(w.fetched,['blob:chosen']);
});

test('selector_id is independent of cross-world order and a reorder after marking even with identical src and alt',async()=>{
  const w=selectorWorlds({reverse:true,sameSrc:true}),controls=await w.inspect();
  w.onPrepared(()=>{w.mainNodes.reverse();w.mainNodes.unshift({...w.first,currentSrc:'blob:new'});});
  const r=await w.save(controls[1].selectorId);
  assert.equal(r.ok,true);assert.equal(r.naturalWidth,300);assert.equal(r.candidates,1);assert.equal(w.second.hasAttribute(targetAttr),false);
});

test('selector_id reports expiry and never reads an expired selection',async()=>{
  const w=selectorWorlds(),controls=await w.inspect();
  w.advance(300001);
  const r=await w.save(controls[1].selectorId);
  assert.equal(r.ok,false);assert.equal(r.error,'image_not_found');assert.equal(r.reason,'selector_expired');
  assert.equal(w.injectCount,0);assert.equal(w.releaseCount,1);assert.equal(w.fetched.length,0);
});

test('selector_id nonce is consumed before read; repeating the same target or command does not replay',async()=>{
  const w=selectorWorlds(),controls=await w.inspect();
  let target;
  w.onPrepared(response=>{if(!target){target=response.result;assert.equal(w.second.getAttribute(targetAttr),target.nonce);}});
  const r=await w.save(controls[1].selectorId,'one-shot');
  assert.equal(r.ok,true);assert.equal(w.second.hasAttribute(targetAttr),false);
  assert.deepEqual(w.markersAtFetch,[[false,false]]);
  const replay=await w.page({expectedUrl:url,target});
  assert.equal(replay.reason,'target_missing');
  const repeat=await w.save(controls[1].selectorId,'one-shot');
  assert.equal(repeat.error,'image_not_found');assert.equal(repeat.reason,'target_missing');
  assert.deepEqual(w.fetched,['blob:chosen']);assert.equal(w.injectCount,1);
});

test('selector_id cleans up nonce on identity change, duplicate marker, navigation, or injection failure',async()=>{
  for(const mode of ['src_changed','identity_changed','not_loaded','multiple_matches','navigation','injection']){
    const w=selectorWorlds(),controls=await w.inspect();
    w.onPrepared(response=>{
      const nonce=response.result.nonce;
      if(mode==='src_changed')w.second.currentSrc='blob:changed';
      if(mode==='identity_changed')w.second.setAttribute('alt','Other image');
      if(mode==='not_loaded')w.second.naturalWidth=0;
      if(mode==='multiple_matches')w.first.setAttribute(targetAttr,nonce);
      if(mode==='navigation')w.location.href='https://example.test/other';
    });
    if(mode==='injection')w.failInjection();
    const r=await w.save(controls[1].selectorId);
    assert.equal(r.ok,false);assert.equal(r.error,['navigation','injection'].includes(mode)?'image_read_failed':'image_not_found');
    assert.equal(r.reason,mode==='navigation'?'url_changed':mode==='injection'?'script_failed':mode);
    assert.equal(w.first.hasAttribute(targetAttr),false);assert.equal(w.second.hasAttribute(targetAttr),false);
    assert.equal(w.releaseCount,1);assert.equal(w.fetched.length,0);
  }
});

test('selector_id rejects src changes before marking and falls back to timer cleanup on lost response',async()=>{
  const w=selectorWorlds(),controls=await w.inspect();
  w.second.currentSrc='blob:changed';
  let r=await w.save(controls[1].selectorId);
  assert.equal(r.reason,'src_changed');assert.equal(w.injectCount,0);
  const refreshed=await w.inspect();
  r=await w.send({id:'lost',type:'image_target',payload:{selectorId:refreshed[1].selectorId,expectedUrl:url,nonce:'a'.repeat(32),expiresAt:Date.now()+30000}});
  assert.equal(r.ok,true);assert.equal(w.second.hasAttribute(targetAttr),true);
  for(const timer of [...w.timers.values()])if(timer.ms>150)timer.fn();
  assert.equal(w.second.hasAttribute(targetAttr),false);
});

test('server forwards only allowlisted image_not_found reason strings, never image data or arbitrary details',async()=>fixture(async({dest,allowed})=>{
  for(const reason of ['selector_expired','identity_changed','not_img','src_changed','target_missing','not_loaded','multiple_matches','blob:private','x'.repeat(41),null,123]){
    const fake=bridge({ok:false,error:'image_not_found',reason,base64:'must-not-leak'});
    fake.service.selectors.set('image',{tabId,expiresAt:Date.now()+60000,meta:{tag:'img',name:'scene',text:''}});
    const r=await fake.service.saveImage(tabId,dest,'image');
    const allowedReasons=['selector_expired','identity_changed','not_img','src_changed','target_missing','not_loaded','multiple_matches'];
    assert.deepEqual(r,{ok:false,error:'image_not_found',...(allowedReasons.includes(reason)?{reason}:{})});
    assert.equal(fake.calls.length,1);assert.deepEqual(readdirSync(allowed),[]);
  }
  const fake=bridge({ok:false,error:'image_read_failed',reason:'src_changed'});
  assert.deepEqual(await fake.service.saveImage(tabId,dest),{ok:false,error:'image_read_failed',reason:'read_failed'});
}));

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
function pollingImageWorld() {
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function saveImagePageOperation('),bg.indexOf('async function executeSaveImage('));
  let now=1000, onTick=()=>{}, onFetch=()=>{};
  const location={href:url}, waits=[], images=[], fetched=[];
  const window={innerWidth:500,innerHeight:500,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'}),
    fetch:async src=>{fetched.push(src);onFetch();return new Response(png,{headers:{'content-type':'image/png'}});}};
  const document={defaultView:window,querySelectorAll:s=>s==='*'||s==='img'||s==='#target'?images:[]};
  const node=(extra={})=>({tagName:'IMG',ownerDocument:document,isConnected:true,complete:false,naturalWidth:1,naturalHeight:1,currentSrc:'blob:late',
    getAttribute:key=>key==='alt'?'New image':null,getBoundingClientRect:()=>({left:0,right:300,top:0,bottom:200}),...extra});
  class FileReader {
    readAsDataURL(blob){blob.arrayBuffer().then(bytes=>{this.result='data:'+blob.type+';base64,'+Buffer.from(bytes).toString('base64');this.onload();});}
  }
  const run=vm.runInNewContext(source+'\nsaveImagePageOperation',{document,window,location,Blob,FileReader,Date:{now:()=>now},
    setTimeout(fn,ms){waits.push(ms);now+=ms;onTick();fn();}});
  return {run,images,node,waits,fetched,location,get now(){return now;},tick(fn){onTick=fn;},fetch(fn){onFetch=fn;}};
}

test('selector and alt_contains re-collect images and wait 500ms until a late image loads',async()=>{
  for(const options of [{selector:'#target'},{altContains:'new IMAGE'}]){
    const w=pollingImageWorld();
    w.tick(()=>{if(w.waits.length===1)w.images.push(w.node());else w.images[0].complete=true;});
    const r=await w.run({expectedUrl:url,expiresAt:w.now+90000,...options});
    assert.equal(r.ok,true);assert.deepEqual(w.waits,[500,500]);assert.deepEqual(w.fetched,['blob:late']);
  }
});

test('polling stops at 15 seconds or earlier expiry with bounded not_loaded or target_missing',async()=>{
  for(const options of [{selector:'#target'},{altContains:'new image'}]){
    for(const present of [true,false]){
      const w=pollingImageWorld();
      if(present)w.images.push(w.node());
      const r=await w.run({expectedUrl:url,expiresAt:w.now+90000,...options});
      assert.equal(r.error,'image_not_found');assert.equal(r.reason,present?'not_loaded':'target_missing');
      assert.equal(w.waits.length,30);assert.ok(w.waits.every(ms=>ms===500));assert.equal(w.fetched.length,0);
    }
    const w=pollingImageWorld();w.images.push(w.node());
    const r=await w.run({expectedUrl:url,expiresAt:w.now+1200,...options});
    assert.equal(r.error,'image_not_found');assert.equal(r.reason,'not_loaded');
    assert.deepEqual(w.waits,[500,500,200]);assert.equal(w.fetched.length,0);
  }
});

test('polling refuses multiple selector matches, stops on navigation, and reports expired, unsupported_src and image_changed',async()=>{
  const call=async(w,extra={})=>w.run({expectedUrl:url,selector:'#target',...extra});
  const duplicate=pollingImageWorld();duplicate.images.push(duplicate.node(),duplicate.node());
  let r=await call(duplicate);assert.equal(r.reason,'multiple_matches');assert.equal(duplicate.waits.length,0);
  const nav=pollingImageWorld();nav.tick(()=>{nav.location.href='https://example.test/other';});
  r=await call(nav);assert.equal(r.error,'image_read_failed');assert.equal(r.reason,'url_changed');assert.deepEqual(nav.waits,[500]);
  const expired=pollingImageWorld();
  r=await call(expired,{expiresAt:expired.now});assert.equal(r.error,'image_read_failed');assert.equal(r.reason,'expired');assert.equal(expired.waits.length,0);
  const unsupported=pollingImageWorld();unsupported.images.push(unsupported.node({complete:true,currentSrc:'file:///private.png'}));
  r=await call(unsupported);assert.equal(r.error,'image_read_failed');assert.equal(r.reason,'unsupported_src');assert.equal(unsupported.fetched.length,0);
  const changed=pollingImageWorld();changed.images.push(changed.node({complete:true}));
  changed.fetch(()=>{changed.images[0].currentSrc='blob:changed';});
  r=await call(changed);assert.equal(r.error,'image_read_failed');assert.equal(r.reason,'image_changed');
});


test('extension worker classifies discarded/non-http/changed/expired tab and missing or failed script result without retries',async()=>{
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const workerCode=bg.slice(bg.indexOf('async function executeSaveImage('),bg.indexOf('// Real keyboard input is bounded'));
  for(const mode of ['tab_discarded','tab_not_http','url_changed','expired','script_failed','missing_result','discarded_after','changed_after']){
    let gets=0,injections=0,releases=0;
    const run=vm.runInNewContext('function saveImagePageOperation(){}\n'+workerCode+'\nexecuteSaveImage',{
      Date:{now:()=>1000},protectTab:async()=>async()=>{releases++;},
      chrome:{tabs:{get:async()=>{
        gets++;
        return {url:mode==='tab_not_http'?'chrome://settings':mode==='url_changed'||(mode==='changed_after'&&gets===2)?'https://example.test/other':url,
          discarded:mode==='tab_discarded'||(mode==='discarded_after'&&gets===2)};
      }},scripting:{executeScript:async()=>{injections++;if(mode==='script_failed')throw Error('private error');return mode==='missing_result'?[]:[{result:{ok:true}}];}}}
    });
    const r=await run({id:'capture',expiresAt:mode==='expired'?999:10000,payload:{expectedUrl:url}},42);
    const reason=({missing_result:'script_failed',discarded_after:'tab_discarded',changed_after:'url_changed'})[mode]||mode;
    assert.equal(r.ok,false);assert.equal(r.error,'image_read_failed');assert.equal(r.reason,reason);
    const dispatched=['script_failed','missing_result','discarded_after','changed_after'].includes(mode);
    assert.equal(injections,dispatched?1:0);assert.equal(releases,dispatched?1:0);
  }
});

test('server allows exactly fixed image_read_failed reasons and audits only sanitized reason',async()=>fixture(async({dest,allowed})=>{
  const allowedReasons=['tab_discarded','tab_not_http','url_changed','expired','unsupported_src','image_changed','read_failed','script_failed','bridge_timeout'];
  for(const reason of [...allowedReasons,'https://private.test/signed-image','src_changed',null,123,{secret:'private'},undefined]){
    const fake=bridge({ok:false,error:'image_read_failed',reason,base64:'must-not-leak'});
    const expected=allowedReasons.includes(reason)?reason:'read_failed';
    const r=await fake.service.saveImage(tabId,dest);
    assert.deepEqual(r,{ok:false,error:'image_read_failed',reason:expected});
    assert.equal(fake.audits[0][2].reason,expected);assert.equal(fake.audits[0][2].error,'image_read_failed');
    assert.ok(!JSON.stringify(fake.audits).includes('must-not-leak'));assert.ok(!JSON.stringify(fake.audits).includes('private'));
    assert.equal(fake.calls.length,1);assert.equal(fake.releases,1);assert.deepEqual(readdirSync(allowed),[]);
  }
  const fake=bridge({ok:false,error:'image_not_found',reason:'not_loaded'});
  assert.deepEqual(await fake.service.saveImage(tabId,dest),{ok:false,error:'image_not_found',reason:'not_loaded'});
  assert.equal(fake.audits[0][2].reason,'not_loaded');
}));

