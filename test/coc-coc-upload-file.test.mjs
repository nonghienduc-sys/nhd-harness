import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, truncateSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService, validateUploadPath } from '../dist/coc-coc-bridge.js';
import { capabilityIsMutation } from '../dist/capability-registry.js';

async function fixture(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nhd-upload-test-'));
  const allowed = path.join(dir, 'Downloads'), outside = path.join(dir, 'Downloads-other');
  mkdirSync(allowed); mkdirSync(outside);
  const previous = process.env.NHD_UPLOAD_ALLOWED_ROOTS;
  process.env.NHD_UPLOAD_ALLOWED_ROOTS = allowed;
  const good = path.join(allowed, 'sample.PNG');
  writeFileSync(good, Buffer.from([1,2,3]));
  try { return await fn({ dir, allowed, outside, good }); }
  finally {
    if (previous === undefined) delete process.env.NHD_UPLOAD_ALLOWED_ROOTS;
    else process.env.NHD_UPLOAD_ALLOWED_ROOTS = previous;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('upload registry schema is explicit, bounded and classified as mutation', async () => {
  const schemas = new Map(), calls = [];
  registerBrowserTools({server:{registerTool(name,config,fn){schemas.set(name,{config,fn});}},runtime:{cocCocBridge:{uploadFile(...args){calls.push(args);return {ok:true};}}}});
  assert.ok(capabilityIsMutation('coc_coc_upload_file'));
  const {config,fn} = schemas.get('coc_coc_upload_file');
  assert.equal(config.inputSchema.tab_id.safeParse(undefined).success, false);
  assert.equal(config.inputSchema.method.safeParse('other').success, false);
  assert.equal(config.inputSchema.wait_preview_ms.safeParse(60001).success, false);
  await fn({tab_id:3000000001,path:'C:\\Downloads\\x.png',selector:'auto',method:'debugger',wait_preview_ms:15000,task_run_id:'task'});
  assert.deepEqual(calls[0],[3000000001,'C:\\Downloads\\x.png','auto','debugger',15000,'task']);
});

test('upload path allowlist rejects traversal, UNC, wrong suffix, non-file, missing and oversize; accepts valid file', async () => fixture(async ({allowed,outside,good}) => {
  const bad = path.join(outside,'x.png'), alien = path.join(allowed,'x.exe'), huge = path.join(allowed,'large.mp4');
  writeFileSync(bad,'x'); writeFileSync(alien,'x'); writeFileSync(huge,'x');
  truncateSync(huge,25*1024*1024+1);
  const expect = async (input,method,error) => {
    const r = await validateUploadPath(input,method);
    assert.equal(r.ok,false,input); assert.equal(r.error,error,input);
  };
  await expect(bad,'auto','path_not_allowed');
  await expect(allowed+path.sep+'..'+path.sep+path.basename(allowed)+path.sep+'sample.PNG','auto','path_not_allowed');
  await expect('\\\\server\\share\\x.png','auto','path_not_allowed');
  await expect('relative.png','auto','path_not_allowed');
  await expect(alien,'auto','extension_not_allowed');
  await expect(path.join(allowed,'missing.png'),'auto','file_not_found');
  const folder=path.join(allowed,'folder.png'); mkdirSync(folder);
  await expect(folder,'auto','file_not_found');
  await expect(huge,'datatransfer','file_too_large');
  assert.equal((await validateUploadPath(huge,'debugger')).ok,true);
  const r=await validateUploadPath(good);
  assert.equal(r.ok,true); assert.equal(r.fileName,'sample.PNG'); assert.equal(r.size,3);
  // A junction under the permitted root must not permit reading the sibling directory.
  const link=path.join(allowed,'outside');
  symlinkSync(outside,link,process.platform==='win32'?'junction':'dir');
  await expect(path.join(link,'x.png'),'auto','path_not_allowed');
}));

test('upload service preserves high-risk auth, owner routing, audit privacy, safe fallback and no ambiguous replay', async () => fixture(async ({good}) => {
  const audits=[], sent=[], riskChecks=[], leases=[];
  const service=new CocCocBridgeService({audit:(...args)=>audits.push(args)});
  const tabId=3000000042;
  service.tabs.set(tabId,{tabId,nativeTabId:42,browserId:'chrome-test',url:'https://example.test/composer',lastSeenAt:new Date().toISOString()});
  await assert.rejects(service.uploadFile(tabId,good),/high-risk action requires/);
  service.requireAuthorization=(risk,id)=>riskChecks.push({risk,id});
  service.consumeTabCapabilityIfApplicable=(id,risk,task)=>leases.push({id,risk,task});
  let releases=0;
  service.guardTabMutation=(id,task,op)=>{assert.equal(id,tabId); assert.equal(op,'coc_coc_upload_file');return {releaseEphemeral(){releases++;}};};
  let outcome='busy';
  service.issue=async(id,type,payload)=>{
    sent.push({id,type,payload});
    if (payload.method==='debugger' && outcome==='busy') return {ok:true,result:{ok:false,error:'debugger_busy',fallbackSafe:true}};
    if (payload.method==='debugger' && outcome==='no-preview') return {ok:true,result:{ok:false,error:'preview_not_seen',fallbackSafe:false}};
    return {ok:true,result:{ok:true,verified:true,previewCount:1}};
  };
  const r=await service.uploadFile(tabId,good,'auto','auto',100,'task');
  assert.equal(r.ok,true); assert.equal(r.method,'datatransfer'); assert.equal(r.fileName,'sample.PNG');
  assert.equal(sent.length,2); assert.equal(sent[0].id,tabId); assert.equal(sent[0].payload.tabId,42);
  assert.equal(sent[0].payload.expectedUrl,'https://example.test/composer');
  assert.equal(sent[1].payload.path,undefined); assert.equal(sent[1].payload.base64,'AQID');
  assert.equal(riskChecks[0].risk.level,'high'); assert.equal(leases[0].risk.capabilityAction,'upload');
  assert.equal(audits[0][2].verified,true); assert.equal(audits[0][2].fileName,'sample.PNG');
  assert.ok(!JSON.stringify(audits).includes(good)); assert.ok(!JSON.stringify(audits).includes('AQID'));
  outcome='no-preview';
  const no=await service.uploadFile(tabId,good,'auto','auto',100,'task');
  assert.equal(no.ok,false); assert.equal(no.error,'preview_not_seen');
  assert.equal(sent.length,3); assert.equal(releases,2);
  await assert.rejects(service.uploadFile(42,good,'auto','auto',100,'task'),/global tab_id/);
  assert.equal(sent.length,3);
}));

test('debugger upload detaches after verification and failure, never detaches a busy session', async () => {
  const bg = readFileSync(new URL('../browser-extension/chat-health/background.js', import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function executeFileUpload('));
  const tab={id:42,url:'https://example.test/composer',discarded:false};
  const command={payload:{selector:'auto',expectedUrl:tab.url,path:'C:\\Downloads\\sample.PNG',waitPreviewMs:0}};
  for (const mode of ['success','preview-missing','set-error','busy','detached']) {
    const calls=[], declarations=[];
    const api={
      async attach(target,version){calls.push('attach');assert.equal(target.tabId,42);assert.equal(version,'1.3');if(mode==='busy')throw Error('Another debugger is already attached');},
      async detach(target){assert.equal(target.tabId,42);calls.push('detach');},
      async sendCommand(target,method,args){
        assert.equal(target.tabId,42);calls.push(method);
        if(method==='Runtime.evaluate') {
          assert.equal(args.awaitPromise,true);
          return {result:{objectId:args.expression.includes(')("target",')?'selection':'baseline'}};
        }
        if(method==='DOM.setFileInputFiles'){
          assert.equal(args.files[0],command.payload.path);assert.equal(args.objectId,'input');
          if(mode==='set-error')throw Error('response lost');
          return {};
        }
        if(method==='Runtime.callFunctionOn'){
          declarations.push(args.functionDeclaration);
          if(args.objectId==='selection'){
            if(args.functionDeclaration==='function(){return this.input;}')return {result:{objectId:'input'}};
            return {result:{value:true}};
          }
          return {result:{value:{verified:['success','detached'].includes(mode),previewCount:['success','detached'].includes(mode)?1:0}}};
        }
        throw Error('Unexpected CDP method');
      }
    };
    const upload=vm.runInNewContext(source+'\nuploadWithDebugger',{chrome:{debugger:api,tabs:{get:async()=>tab}},sleep:async()=>{}});
    const r=await upload(command,tab);
    assert.equal(r.ok,['success','detached'].includes(mode));
    if(mode==='busy'){assert.equal(r.error,'debugger_busy');assert.equal(r.fallbackSafe,true);assert.deepEqual(calls,['attach']);}
    else {
      assert.equal(calls.at(-1),'detach');
      assert.equal(calls.filter(x=>x==='DOM.setFileInputFiles').length,1);
      assert.ok(declarations.some(s=>s.includes('input.isConnected || this.captured===true')));
      assert.ok(declarations.some(s=>s.includes('removeEventListener')));
      if(mode==='set-error'){assert.equal(r.error,'upload_debugger_failed');assert.equal(r.fallbackSafe,false);}
      if(mode==='preview-missing'){assert.equal(r.error,'preview_not_seen');assert.equal(r.fallbackSafe,false);}
    }
  }
});

test('MAIN-world DataTransfer uses input or drop, captures detached file picker, verifies loaded new HTTPS media and restores hooks', async () => {
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function uploadWithDebugger('));
  for (const mode of ['input','drop','missing','no-preview','detached-click','detached-picker','ambiguous','timeout','throw','unloaded','hidden','existing']) {
    const events=[], images=[], listeners=new Map();
    let nativeCalls=0, pickerActions=0, tick=0;
    class Event { constructor(type,props={}){this.type=type;Object.assign(this,props);} preventDefault(){this.defaultPrevented=true;} }
    class File { constructor(parts,name,opts){this.name=name;this.type=opts.type;this.size=parts[0].length;} }
    class DataTransfer { files=[];items={add:file=>this.files.push(file)}; }
    const img={currentSrc:'https://cdn.example.test/preview',naturalWidth:mode==='unloaded'?0:200,getClientRects:()=>mode==='hidden'?[]:[{}]};
    if(mode==='existing')images.push(img);
    const emit=(event,files)=>{
      events.push(event.type);assert.equal(event.bubbles,true);
      assert.equal(files.length,1);assert.equal(files[0].name,'sample.PNG');assert.equal(files[0].type,'image/png');assert.equal(files[0].size,3);
      if(!['no-preview','existing'].includes(mode)&&['change','drop'].includes(event.type))images.push(img);
    };
    class HTMLElement { click(){nativeCalls++;} }
    class HTMLInputElement extends HTMLElement {
      showPicker(){nativeCalls++;}
      constructor(connected){super();Object.assign(this,{type:'file',disabled:false,accept:'image/*',labels:[],parentElement:null,isConnected:connected,files:[]});}
      matches(s){return s==='input[type=file]';}
      getAttribute(){return null;}
      dispatchEvent(e){emit(e,this.files);}
    }
    const input=new HTMLInputElement(true), detached=new HTMLInputElement(false);
    const originalClick=HTMLInputElement.prototype.click, originalPicker=HTMLInputElement.prototype.showPicker;
    const drop={isConnected:true,matches:()=>false,getAttribute:()=>null,querySelector:()=>null,querySelectorAll:()=>[],dispatchEvent(e){emit(e,e.dataTransfer.files);}};
    const button={innerText:'Thêm ảnh/video',getAttribute:()=>null,dispatchEvent(e){
      pickerActions++;assert.equal(e.type,'click');assert.equal(e.bubbles,true);assert.equal(e.cancelable,true);
      if(mode==='throw')throw Error('page handler failed');
      if(mode==='detached-click')detached.click();
      if(mode==='detached-picker')detached.showPicker();
    }};
    const document={
      querySelectorAll(selector){
        if(selector==='img,video')return images;
        if(selector==='input[type=file]')return ['input','no-preview','unloaded','hidden','existing'].includes(mode)?[input]:[];
        if(selector==='button,[role=button]')return mode==='ambiguous'?[button,{...button}]:['detached-click','detached-picker','timeout','throw'].includes(mode)?[button]:[];
        if(selector==='#drop')return mode==='drop'?[drop]:[];
        return [];
      },
      addEventListener(type,fn,capture){assert.equal(capture,true);listeners.set(type,fn);},
      removeEventListener(type,fn,capture){assert.equal(capture,true);assert.equal(listeners.get(type),fn);listeners.delete(type);}
    };
    const location={href:'https://example.test/composer'};
    const upload=vm.runInNewContext(source+'\nuploadPageOperation',{document,location,window:{},HTMLInputElement,Event,MouseEvent:Event,DragEvent:Event,File,DataTransfer,atob,Date:{now:()=>tick+=1000},setTimeout:fn=>fn()});
    const r=await upload('datatransfer',{expectedUrl:location.href,selector:mode==='drop'?'#drop':'auto',base64:'AQID',fileName:'sample.PNG',size:3,waitPreviewMs:0});
    if(['input','detached-click','detached-picker'].includes(mode)){assert.equal(r.verified,true);assert.equal(r.previewCount,1);assert.deepEqual(events,['input','change']);}
    if(mode==='drop'){assert.equal(r.verified,true);assert.deepEqual(events,['dragenter','dragover','drop']);}
    if(['missing','ambiguous','timeout','throw'].includes(mode)){assert.equal(r.error,'file_input_not_found');assert.equal(events.length,0);}
    if(['no-preview','unloaded','hidden','existing'].includes(mode)){assert.equal(r.error,'preview_not_seen');assert.equal(r.previewCount,0);assert.deepEqual(events,['input','change']);}
    assert.equal(pickerActions,['detached-click','detached-picker','timeout','throw'].includes(mode)?1:0);
    assert.equal(nativeCalls,0);assert.equal(HTMLInputElement.prototype.click,originalClick);assert.equal(HTMLInputElement.prototype.showPicker,originalPicker);
    assert.equal(Object.hasOwn(HTMLInputElement.prototype,'click'),false);
    assert.equal(listeners.size,0);
  }
});

test('extension has debugger permission, detached picker capture with finally restore, MAIN-world upload and no direct clicks', () => {
  const extension=new URL('../browser-extension/chat-health/',import.meta.url);
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',extension),'utf8'));
  assert.equal(manifest.version,'0.5.6'); assert.ok(manifest.permissions.includes('debugger'));
  const bg=readFileSync(new URL('background.js',extension),'utf8');
  const upload=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function executeBackgroundCommand('));
  assert.match(upload,/chrome\.debugger\.attach/); assert.match(upload,/DOM\.setFileInputFiles/);
  assert.match(upload,/finally\s*\{[\s\S]*?chrome\.debugger\.detach/);
  assert.match(upload,/HTMLInputElement\.prototype\.click/); assert.match(upload,/HTMLInputElement\.prototype\.showPicker/);
  assert.match(upload,/finally\s*\{[\s\S]*?Object\.defineProperty\(proto, 'click', clickDescriptor\)[\s\S]*?removeEventListener\('click'/);
  assert.match(upload,/world: 'MAIN'/);assert.match(upload,/new MouseEvent\('click'/);
  assert.match(upload,/new DataTransfer/);assert.match(upload,/new File/);assert.match(upload,/preview_not_seen/);
  assert.match(upload,/naturalWidth/);assert.match(upload,/readyState/);
  assert.doesNotMatch(upload,/\.click\s*\(/);
});
