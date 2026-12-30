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
  // Ứng dụng nhắn tin được mọi định dạng, còn tải lên web (Facebook) vẫn chỉ ảnh và video.
  assert.equal((await validateUploadPath(alien,'auto',true)).ok,true);
  assert.equal((await validateUploadPath(bad,'auto',true)).error,'path_not_allowed');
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

// Shared debugger helpers (visibility hold) live outside the upload slice. User
// tabs are never owned agent tabs here, so uploads attach and detach as before.
function sharedDebugger(){
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js', import.meta.url),'utf8');
  return 'const isOwnedAgentTab=()=>false;const getAgentWindow=async()=>null;\n'+bg.slice(bg.indexOf('const visibilityHolds'),bg.indexOf('// The local id is profile-scoped'));
}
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
    const upload=vm.runInNewContext(sharedDebugger()+source+'\nuploadWithDebugger',{chrome:{debugger:{getTargets:async()=>[],...api},runtime:{id:'nhd-ext'},tabs:{get:async()=>tab}},sleep:async()=>{}});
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

test('MAIN-world DataTransfer captures picker from button or role=menuitem (Tải ảnh lên / Upload photo), rejects ambiguous/disabled/hidden, verifies cover preview and restores hooks', async (t) => {
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function uploadWithDebugger('));
  for (const mode of ['input','drop','missing','no-preview','detached-click','detached-picker','ambiguous','timeout','throw','unloaded','hidden','existing','generic-selector','generic-accept','specific-selector','specific-scoped','menu-vi','menu-en','menu-cover-vi','menu-cover-en','menu-hidden-duplicate','menu-ambiguous','menu-disabled','menu-native-disabled','menu-hidden','changed-src','profile-save-vi','profile-save-en','profile-save-existing','profile-save-ambiguous','business-save']) await t.test(mode, async () => {
    const events=[], images=[], listeners=new Map(), saves=[];
    const menuSuccess=['menu-vi','menu-en','menu-cover-vi','menu-cover-en','menu-hidden-duplicate'];
    const menuFailure=['menu-ambiguous','menu-disabled','menu-native-disabled','menu-hidden'];
    const selectors={'drop':'#drop','generic-selector':'input[type="file"]','generic-accept':'input[type=file][accept*="image"]','specific-selector':'#image','specific-scoped':'form input[type=file]'};
    const generic=mode.startsWith('generic-'), specific=mode.startsWith('specific-');
    const geometry={getClientRects:()=>[{}],getBoundingClientRect:()=>({width:100,height:50}),matches:()=>false};
    let nativeCalls=0, pickerActions=0, tick=0;
    class Event { constructor(type,props={}){this.type=type;Object.assign(this,props);} preventDefault(){this.defaultPrevented=true;} }
    class File { constructor(parts,name,opts){this.name=name;this.type=opts.type;this.size=parts[0].length;} }
    class DataTransfer { files=[];items={add:file=>this.files.push(file)}; }
    const img={...geometry,currentSrc:'https://cdn.example.test/preview',naturalWidth:mode==='unloaded'?0:200,getClientRects:()=>mode==='hidden'?[]:[{}]};
    if(['existing','changed-src'].includes(mode))images.push(img);
    const save={...geometry,innerText:mode==='profile-save-vi'?'Lưu thay đổi':'Save changes',getAttribute:()=>null,dispatchEvent(){assert.fail('must not click Save changes');}};
    if(mode==='profile-save-existing')saves.push(save);
    const emit=(event,files)=>{
      events.push(event.type);assert.equal(event.bubbles,true);
      assert.equal(files.length,1);assert.equal(files[0].name,'sample.PNG');assert.equal(files[0].type,'image/png');assert.equal(files[0].size,3);
      if(['change','drop'].includes(event.type)){
        if(mode==='changed-src')img.currentSrc='https://cdn.example.test/new-cover';
        else if(['profile-save-vi','profile-save-en','profile-save-ambiguous','business-save'].includes(mode)){
          saves.push(save);if(mode==='profile-save-ambiguous')saves.push({...save});
        } else if(!['no-preview','existing','profile-save-existing'].includes(mode))images.push(img);
      }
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
    const menuLabels={'menu-vi':'Tải ảnh lên','menu-en':'Upload photo','menu-cover-vi':'Tải ảnh bìa lên','menu-cover-en':'Upload cover photo'};
    const isMenu=mode.startsWith('menu-');
    const button={...geometry,innerText:menuLabels[mode]||(isMenu?'Tải ảnh lên':'Thêm ảnh/video'),disabled:mode==='menu-native-disabled',
      getAttribute(name){if(name==='role')return isMenu?'menuitem':'button';return name==='aria-disabled'&&mode==='menu-disabled'?'true':null;},
      getClientRects:()=>mode==='menu-hidden'?[]:[{}],dispatchEvent(e){
      pickerActions++;assert.equal(e.type,'click');assert.equal(e.bubbles,true);assert.equal(e.cancelable,true);
      if(mode==='throw')throw Error('page handler failed');
      if(mode==='detached-click'||generic||menuSuccess.includes(mode))detached.click();
      if(mode==='detached-picker')detached.showPicker();
    }};
    const document={
      querySelectorAll(selector){
        if(selector==='img,video')return images;
        if(selector==='input[type=file]')return ['input','no-preview','unloaded','hidden','existing','changed-src','profile-save-vi','profile-save-en','profile-save-existing','profile-save-ambiguous','business-save'].includes(mode)?[input]:[];
        if(selector==='button,[role=button]')return saves;
        if(selector==='button,[role=button],[role=menuitem]'){
          if(['ambiguous','menu-ambiguous'].includes(mode))return [button,{...button}];
          if(mode==='menu-hidden-duplicate')return [button,{...button,getClientRects:()=>[]}];
          return generic||specific||['detached-click','detached-picker','timeout','throw',...menuSuccess,...menuFailure].includes(mode)?[button]:[];
        }
        if(selector==='#drop')return mode==='drop'?[drop]:[];
        return [];
      },
      addEventListener(type,fn,capture){assert.equal(capture,true);listeners.set(type,fn);},
      removeEventListener(type,fn,capture){assert.equal(capture,true);assert.equal(listeners.get(type),fn);listeners.delete(type);}
    };
    const hostname=mode.startsWith('profile-')||mode==='changed-src'?'www.facebook.com':mode==='business-save'?'business.facebook.com':'example.test';
    const location={href:'https://'+hostname+'/composer',hostname};
    const upload=vm.runInNewContext(source+'\nuploadPageOperation',{document,location,window:{getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})},HTMLInputElement,Event,MouseEvent:Event,DragEvent:Event,File,DataTransfer,atob,Date:{now:()=>tick+=1000},setTimeout:fn=>fn()});
    const r=await upload('datatransfer',{expectedUrl:location.href,selector:selectors[mode]||'auto',base64:'AQID',fileName:'sample.PNG',size:3,waitPreviewMs:0});
    if(generic||['input','detached-click','detached-picker','changed-src',...menuSuccess].includes(mode)){assert.equal(r.verified,true,mode);assert.equal(r.previewCount,1,mode);assert.deepEqual(events,['input','change']);}
    if(['profile-save-vi','profile-save-en'].includes(mode)){assert.equal(r.verified,true,mode);assert.equal(r.previewCount,0);assert.deepEqual(events,['input','change']);}
    if(mode==='drop'){assert.equal(r.verified,true);assert.deepEqual(events,['dragenter','dragover','drop']);}
    if(specific||['missing','ambiguous','timeout','throw',...menuFailure].includes(mode)){assert.equal(r.error,'file_input_not_found',mode);assert.equal(events.length,0,mode);}
    if(['no-preview','unloaded','hidden','existing','profile-save-existing','profile-save-ambiguous','business-save'].includes(mode)){assert.equal(r.error,'preview_not_seen',mode);assert.equal(r.previewCount,0);assert.deepEqual(events,['input','change']);}
    assert.equal(pickerActions,generic||['detached-click','detached-picker','timeout','throw',...menuSuccess].includes(mode)?1:0,mode);
    assert.equal(nativeCalls,0);assert.equal(HTMLInputElement.prototype.click,originalClick);assert.equal(HTMLInputElement.prototype.showPicker,originalPicker);
    assert.equal(Object.hasOwn(HTMLInputElement.prototype,'click'),false);
    assert.equal(listeners.size,0);
  });
});

test('extension has debugger permission, detached picker capture with finally restore, MAIN-world upload and no direct clicks', () => {
  const extension=new URL('../browser-extension/chat-health/',import.meta.url);
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',extension),'utf8'));
  assert.equal(manifest.version,'0.5.50'); assert.ok(manifest.permissions.includes('debugger'));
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

test('video target selection and picker capture are media-aware and fail closed', async t => {
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function uploadWithDebugger('));
  for (const mode of ['video-input','video-wildcard','image-only','explicit-image-only','ambiguous-video','image-input','picker-vi','picker-en','picker-upload-vi','picker-upload-en','picker-desktop-vi','picker-desktop-en','picker-combined','picker-ambiguous','picker-wrong-input','picker-multiple-captured','picker-disabled']) await t.test(mode,async()=>{
    let native=0, clicks=[];
    class HTMLInputElement {
      constructor(accept){Object.assign(this,{type:'file',accept,labels:[],parentElement:null,disabled:false,isConnected:true});}
      click(){native++;}
      showPicker(){native++;}
      matches(s){return s==='input[type=file]';}
      getAttribute(){return null;}
    }
    const video=new HTMLInputElement('video/*'), image=new HTMLInputElement('image/*'), wildcard=new HTMLInputElement('*/*'), unknown=new HTMLInputElement('');
    const picker=(label,input,disabled=false)=>({innerText:label,disabled,getAttribute:()=>null,matches:()=>false,getClientRects:()=>[{}],getBoundingClientRect:()=>({width:10,height:10}),
      dispatchEvent(){clicks.push(label);input.click();if(mode==='picker-multiple-captured')image.click();}});
    const labelByMode={'picker-vi':'Thêm video','picker-en':'Add video','picker-upload-vi':'Tải video lên','picker-upload-en':'Upload video','picker-desktop-vi':'Tải lên từ máy tính','picker-desktop-en':'Upload from desktop','picker-combined':'Thêm ảnh/video','picker-wrong-input':'Add video','picker-multiple-captured':'Add video','picker-disabled':'Add video'};
    let inputs=[], buttons=[];
    if(mode==='video-input'||mode==='image-input')inputs=[image,video,wildcard];
    if(mode==='video-wildcard')inputs=[image,wildcard,unknown];
    if(mode==='image-only'||mode==='explicit-image-only')inputs=[image];
    if(mode==='ambiguous-video')inputs=[video,new HTMLInputElement('video/*')];
    if(mode.startsWith('picker-')){
      buttons=[picker('Thêm ảnh',image)];
      if(mode==='picker-ambiguous')buttons.push(picker('Thêm video',video),picker('Add video',video));
      else {
        if(!mode.startsWith('picker-desktop')&&mode!=='picker-combined')buttons.push(picker('Add photo/video',wildcard));
        buttons.push(picker(labelByMode[mode],mode==='picker-wrong-input'?image:video,mode==='picker-disabled'));
      }
    }
    const document={querySelectorAll(s){return s==='input[type=file]'?inputs:s==='#image'?[image]:s==='button,[role=button],[role=menuitem]'?buttons:[];},addEventListener(){},removeEventListener(){}};
    const location={href:'https://business.facebook.com/latest/reels_composer',hostname:'business.facebook.com'};
    const original=HTMLInputElement.prototype.click;
    const upload=vm.runInNewContext(source+'\nuploadPageOperation',{document,location,window:{getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})},HTMLInputElement,MouseEvent:class{},setTimeout});
    const result=await upload('target',{expectedUrl:location.href,selector:mode==='explicit-image-only'?'#image':'auto',fileName:mode==='image-input'?'photo.jpg':'clip.mp4'});
    const invalid=['image-only','explicit-image-only','ambiguous-video','picker-ambiguous','picker-wrong-input','picker-multiple-captured','picker-disabled'];
    if(invalid.includes(mode))assert.equal(result,null);
    else {assert.equal(result.input,mode==='image-input'?image:mode==='video-wildcard'?wildcard:video);assert.equal(result.captured,mode.startsWith('picker-'));}
    if(mode.startsWith('picker-')&&!['picker-ambiguous','picker-disabled'].includes(mode))assert.deepEqual(clicks,[labelByMode[mode]]);
    else assert.deepEqual(clicks,[]);
    assert.equal(native,0);assert.equal(HTMLInputElement.prototype.click,original);
  });
});

test('video preview requires a new source or explicit media upload status, never weak or unchanged evidence', async t=>{
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function uploadWithDebugger('));
  const geom={getClientRects:()=>[{}],getBoundingClientRect:()=>({width:10,height:10}),matches:()=>false,getAttribute:()=>null};
  for(const mode of ['blob','changed-source','visible-video','progressbar','filename','change-video','edit-video','remove-video','unchanged','progressbar-existing','filename-existing','control-existing','generic-progress','generic-filename','generic-blob','hidden-no-src','rerender-old-source','new-image','media-status-vi','media-status-en','media-status-existing','generic-media-status','loaded-video','unloaded-http']) await t.test(mode,async()=>{
    const media=[], progress=[], controls=[];
    const body={innerText:''};
    const initial={...geom,tagName:'VIDEO',src:'blob:old',currentSrc:'blob:old',readyState:0};
    const control={...geom,innerText:'Change video'};
    if(['unchanged','changed-source','rerender-old-source'].includes(mode))media.push(initial);
    if(mode==='progressbar-existing')progress.push({...geom});
    if(mode==='filename-existing')body.innerText='clip.mp4';
    if(mode==='control-existing')controls.push(control);
    if(mode==='media-status-existing')body.innerText='Uploading video';
    const document={body,querySelectorAll(s){return s==='img,video'?media:s==='[role="progressbar"]'?progress:s.startsWith('button,')?controls:[];}};
    const hostname=mode.startsWith('generic-')?'example.test':'business.facebook.com';
    const location={hostname,href:'https://'+hostname+'/latest/composer'};
    const upload=vm.runInNewContext(source+'\nuploadPageOperation',{document,location,window:{getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})}});
    const payload={expectedUrl:location.href,fileName:'clip.mp4'};
    const baseline=await upload('baseline',payload);
    if(['blob','generic-blob'].includes(mode))media.push({...geom,tagName:'VIDEO',src:'blob:new',readyState:0,getClientRects:()=>[]});
    if(mode==='changed-source')initial.src='blob:new';
    if(mode==='visible-video')media.push({...geom,tagName:'VIDEO',readyState:0});
    if(mode==='hidden-no-src')media.push({...geom,tagName:'VIDEO',readyState:0,getClientRects:()=>[]});
    if(['progressbar','generic-progress'].includes(mode))progress.push({...geom});
    if(['filename','generic-filename'].includes(mode))body.innerText='Uploading clip.mp4';
    if(mode==='change-video')controls.push(control);
    if(mode==='edit-video')controls.push({...control,innerText:'Chỉnh sửa video'});
    if(mode==='remove-video')controls.push({...control,innerText:'Xóa video'});
    if(mode==='rerender-old-source')media.splice(0,1,{...initial});
    if(mode==='new-image')media.push({...geom,tagName:'IMG',currentSrc:'blob:image',naturalWidth:100});
    if(mode==='media-status-vi')body.innerText='File phương tiện\nĐang tải file phương tiện lên... 30%';
    if(mode==='media-status-en'||mode==='generic-media-status')body.innerText='Uploading video';
    if(mode==='loaded-video')media.push({...geom,tagName:'VIDEO',src:'https://example.test/new.mp4',readyState:1});
    if(mode==='unloaded-http')media.push({...geom,tagName:'VIDEO',src:'https://example.test/new.mp4',readyState:0});
    const r=await upload('preview',{...payload,baseline});
    const hasPreview=['blob','changed-source','generic-blob','loaded-video'].includes(mode);
    const hasProgress=['media-status-vi','media-status-en'].includes(mode);
    const expected=hasPreview||hasProgress;
    assert.equal(r.verified,expected,mode);assert.equal(r.videoAccepted,expected?true:undefined,mode);
    assert.equal(r.previewCount,hasPreview?1:0,mode);
    assert.equal(r.evidence,hasPreview?'video_preview':hasProgress?'media_upload_progress':undefined,mode);
  });
});

test('video CDP verification forwards filename and acceptance, with no replay and finally detach',async()=>{
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function executeFileUpload('));
  const tab={id:42,url:'https://business.facebook.com/latest/reels_composer',discarded:false};
  const commands=[];
  const api={async attach(){},async detach(){commands.push('detach');},async sendCommand(target,method,args){
    commands.push(method);
    if(method==='Runtime.evaluate'){assert.ok(args.expression.includes('"fileName":"clip.mp4"'));return {result:{objectId:args.expression.includes(')("target",')?'selection':'baseline'}};}
    if(method==='DOM.setFileInputFiles')return {};
    if(method==='Runtime.callFunctionOn'){
      if(args.objectId==='baseline'){assert.equal(args.arguments[1].value,'clip.mp4');return {result:{value:{verified:true,previewCount:0,videoAccepted:true,evidence:'media_upload_progress'}}};}
      if(args.functionDeclaration==='function(){return this.input;}')return {result:{objectId:'input'}};
      return {result:{value:true}};
    }
    assert.fail(method);
  }};
  const upload=vm.runInNewContext(sharedDebugger()+source+'\nuploadWithDebugger',{chrome:{debugger:{getTargets:async()=>[],...api},runtime:{id:'nhd-ext'},tabs:{get:async()=>tab}},sleep:async()=>{}});
  const r=await upload({payload:{selector:'auto',expectedUrl:tab.url,path:'C:\\Downloads\\clip.mp4',fileName:'clip.mp4',waitPreviewMs:60000}},tab);
  assert.equal(r.ok,true);assert.equal(r.videoAccepted,true);assert.equal(r.previewCount,0);
  assert.equal(r.evidence,'media_upload_progress');assert.equal(r.status,'confirmed');
  assert.equal(commands.filter(x=>x==='DOM.setFileInputFiles').length,1);assert.equal(commands.at(-1),'detach');
});
test('server caps only video preview waits and forwards early acceptance',async()=>fixture(async({allowed,good})=>{
  const video=path.join(allowed,'clip.mp4');writeFileSync(video,'video');
  const service=new CocCocBridgeService({audit(){}}),tabId=3000000042;
  service.tabs.set(tabId,{tabId,nativeTabId:42,browserId:'chrome-test',url:'https://business.facebook.com/latest/composer',lastSeenAt:new Date().toISOString()});
  service.requireAuthorization=()=>{};service.consumeTabCapabilityIfApplicable=()=>{};service.guardTabMutation=()=>({releaseEphemeral(){}});
  const received=[];
  service.issue=async(id,type,payload)=>{received.push(payload);return {ok:true,result:{ok:true,verified:true,previewCount:0,videoAccepted:true,evidence:'media_upload_progress'}};};
  const result=await service.uploadFile(tabId,video,'auto','debugger',60000,'task');
  assert.equal(result.videoAccepted,true);assert.equal(result.evidence,'media_upload_progress');assert.equal(result.status,'confirmed');assert.equal(received[0].fileName,'clip.mp4');assert.equal(received[0].waitPreviewMs,15000);
  const img=await service.uploadFile(tabId,good,'auto','debugger',60000,'task');
  assert.equal(img.videoAccepted,undefined);assert.equal(received[1].waitPreviewMs,60000);
}));

test('video DataTransfer attachment alone is unconfirmed; fresh progress and preview are confirmed',async t=>{
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function uploadWithDebugger('));
  for(const mode of ['attached-only','filename','image','progress','video']) await t.test(mode,async()=>{
    const events=[],media=[],body={innerText:''};
    const geom={getClientRects:()=>[{}],getBoundingClientRect:()=>({width:100,height:50}),getAttribute:()=>null,matches:()=>false};
    class Event {constructor(type,props={}){this.type=type;Object.assign(this,props);}}
    class File {constructor(parts,name,opts){this.name=name;this.type=opts.type;this.size=parts[0].length;}}
    class DataTransfer {files=[];items={add:file=>this.files.push(file)};}
    const input={type:'file',accept:'video/*',labels:[],parentElement:null,disabled:false,isConnected:true,files:[],
      matches:s=>s==='input[type=file]',getAttribute:()=>null,dispatchEvent(e){
        events.push(e.type);assert.equal(this.files[0].name,'clip.mp4');
        if(e.type==='change'){
          if(mode==='filename')body.innerText='clip.mp4';
          if(mode==='image')media.push({...geom,tagName:'IMG',currentSrc:'blob:new',naturalWidth:100});
          if(mode==='progress')body.innerText='Đang tải file phương tiện lên';
          if(mode==='video')media.push({...geom,tagName:'VIDEO',src:'blob:new-video',readyState:0});
        }
      }};
    const document={body,querySelectorAll:s=>s==='input[type=file]'?[input]:s==='img,video'?media:[]};
    const location={hostname:'business.facebook.com',href:'https://business.facebook.com/latest/composer'};
    const upload=vm.runInNewContext(source+'\nuploadPageOperation',{document,location,window:{getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})},Event,File,DataTransfer,atob,Date});
    const r=await upload('datatransfer',{expectedUrl:location.href,selector:'auto',base64:'AQID',fileName:'clip.mp4',size:3,waitPreviewMs:0});
    assert.deepEqual(events,['input','change']);
    const accepted=mode==='progress'||mode==='video';
    assert.equal(r.ok,accepted);assert.equal(r.verified,accepted);
    assert.equal(r.status,accepted?'confirmed':'unconfirmed');
    assert.equal(r.reason,accepted?undefined:'page_acceptance_not_observed');
    assert.equal(r.evidence,mode==='progress'?'media_upload_progress':mode==='video'?'video_preview':undefined);
  });
});

test('video debugger never retries or confirms missing/weak evidence after attachment',async t=>{
  const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
  const source=bg.slice(bg.indexOf('async function uploadPageOperation('),bg.indexOf('async function executeFileUpload('));
  const tab={id:42,url:'https://business.facebook.com/latest/reels_composer',discarded:false};
  for(const value of [{verified:false,previewCount:0},{verified:true,previewCount:0,videoAccepted:true},{verified:true,previewCount:0,videoAccepted:true,evidence:'video_preview'}]) await t.test(JSON.stringify(value),async()=>{
    const calls=[];
    const api={async attach(){},async detach(){calls.push('detach');},async sendCommand(target,method,args){
      calls.push(method);
      if(method==='Runtime.evaluate')return {result:{objectId:args.expression.includes(')("target",')?'selection':'baseline'}};
      if(method==='DOM.setFileInputFiles')return {};
      if(method==='Runtime.callFunctionOn'){
        if(args.objectId==='baseline')return {result:{value}};
        if(args.functionDeclaration==='function(){return this.input;}')return {result:{objectId:'input'}};
        return {result:{value:true}};
      }
      assert.fail(method);
    }};
    const upload=vm.runInNewContext(sharedDebugger()+source+'\nuploadWithDebugger',{chrome:{debugger:{getTargets:async()=>[],...api},runtime:{id:'nhd-ext'},tabs:{get:async()=>tab}},sleep:async()=>{}});
    const r=await upload({payload:{selector:'auto',expectedUrl:tab.url,path:'C:\\Downloads\\clip.mp4',fileName:'clip.mp4',waitPreviewMs:0}},tab);
    assert.equal(r.ok,false);assert.equal(r.verified,false);assert.equal(r.status,'unconfirmed');
    assert.equal(r.reason,'page_acceptance_not_observed');assert.equal(r.fallbackSafe,false);
    assert.equal(calls.filter(x=>x==='DOM.setFileInputFiles').length,1);assert.equal(calls.at(-1),'detach');
  });
});

test('server requires allowlisted video evidence, reports unconfirmed and never replays ambiguous results',async()=>fixture(async({allowed})=>{
  const video=path.join(allowed,'clip.mp4');writeFileSync(video,'video');
  const audits=[],sent=[];
  const service=new CocCocBridgeService({audit:(...args)=>audits.push(args)}),tabId=3000000042;
  service.tabs.set(tabId,{tabId,nativeTabId:42,browserId:'chrome-test',url:'https://business.facebook.com/latest/composer',lastSeenAt:new Date().toISOString()});
  service.requireAuthorization=()=>{};service.consumeTabCapabilityIfApplicable=()=>{};service.guardTabMutation=()=>({releaseEphemeral(){}});
  const cases=[
    [{ok:true,verified:true,previewCount:0,videoAccepted:true,fallbackSafe:true},'video_evidence_missing',null],
    [{ok:true,verified:true,previewCount:1,videoAccepted:true,evidence:'arbitrary'},'video_evidence_missing',null],
    [{ok:true,verified:true,previewCount:0,videoAccepted:true,evidence:'video_preview'},'video_evidence_missing',null],
    [{ok:false,verified:false,error:'preview_not_seen',status:'unconfirmed',reason:'arbitrary',fallbackSafe:true},'page_acceptance_not_observed',null],
    [{ok:false,verified:false,error:'upload_debugger_failed'},'verification_interrupted',null],
    [null,'verification_interrupted',null],
    [{ok:true,verified:true,previewCount:1,videoAccepted:true,evidence:'video_preview'},null,'video_preview'],
    [{ok:true,verified:true,previewCount:0,videoAccepted:true,evidence:'media_upload_progress'},null,'media_upload_progress']
  ];
  for(const [value,reason,evidence] of cases){
    const start=sent.length;
    service.issue=async(id,type,payload)=>{sent.push(payload);if(value===null)throw Error('response lost');return {ok:true,result:value};};
    const r=await service.uploadFile(tabId,video,'auto','auto',0,'task');
    assert.equal(sent.length,start+1);assert.equal(sent.at(-1).method,'debugger');
    assert.equal(r.ok,!reason);assert.equal(r.verified,!reason);
    const audit=audits.at(-1);
    assert.equal(audit[1],reason?'failure':'success');assert.equal(audit[2].reason,reason);assert.equal(audit[2].evidence,evidence);
    if(reason){assert.equal(r.status,'unconfirmed');assert.equal(r.reason,reason);assert.match(r.nextStep,/do not repeat upload/);}
    else {assert.equal(r.status,'confirmed');assert.equal(r.evidence,evidence);assert.equal(r.videoAccepted,true);}
  }
}));
