import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const url='https://example.test/composer';
const meta=(overrides={})=>({tag:'input',type:'text',role:'textbox',name:'Time',text:'',href:'',value:'',disabled:false,formAssociated:false,download:false,contentEditable:false,bounds:null,...overrides});

test('coc_coc_action schema accepts approved real keys and bounded ASCII type, preserving select values',async()=>{
  let registered,call;
  registerBrowserTools({server:{registerTool(name,config,fn){if(name==='coc_coc_action')registered={config,fn};}},runtime:{cocCocBridge:{action(input){call=input;return {ok:true};}}}});
  const schema=registered.config.inputSchema;
  for(let i=0;i<10;i++)assert.equal(schema.safeParse({action:'press',key:'DIGIT_'+i}).success,true);
  for(const key of ['BACKSPACE','DELETE','ARROW_UP','SHIFT_TAB'])assert.equal(schema.safeParse({action:'press',key,real:true}).success,true);
  const good={action:'type',selector_id:'s',value:'12:34 ABC./-',x_ratio:0.25,real:true};
  assert.equal(schema.safeParse(good).success,true);
  for(const value of ['',undefined,'x\n','x\r','é','x'.repeat(33)])assert.equal(schema.safeParse({action:'type',value}).success,false);
  assert.equal(schema.safeParse({action:'type',value:'a'.repeat(32)}).success,true);
  assert.equal(schema.safeParse({...good,x_ratio:1.1}).success,false);
  assert.equal(schema.safeParse({action:'type',value:'12',x_ratio:.5}).success,false);
  assert.equal(schema.safeParse({action:'select',value:'x'.repeat(1000)}).success,true);
  await registered.fn(good);assert.equal(call.real,true);assert.equal(call.xRatio,.25);assert.equal(call.selectorId,'s');
});

function serviceFixture(control=meta()) {
  const audits=[],sent=[];
  const service=new CocCocBridgeService({audit:(...args)=>audits.push(args)});
  service.pulse({tabId:7,url,title:'Example',active:true,visible:true,focused:true,bridgeVersion:'0.4.1'});
  service.selectors.set('s',{tabId:7,expiresAt:Date.now()+60_000,meta:control});
  service.guardTabMutation=()=>({releaseEphemeral(){}});
  service.issue=async(id,type,payload)=>{
    sent.push({id,type,payload});
    if(type==='real_target')return {ok:true,result:{ok:true,planId:'cocsel-'+'a'.repeat(24),url,rect:{left:10,top:20,width:100,height:30},point:payload.xRatio===undefined?null:{x:10+100*payload.xRatio,y:35},controls:[control]}};
    if(type==='browser_command')return {ok:true,result:{ok:true,keysSent:payload.text?.length??payload.keys.length,after:{value:'12'}}};
    return {ok:true,result:{ok:true}};
  };
  return {service,sent,audits};
}

test('real ENTER requires live moderate task authorization before extension calls; sensitive type is blocked',async()=>{
  const {service,sent}=serviceFixture();
  await assert.rejects(service.action({action:'press',tabId:7,key:'ENTER',real:true}),/requires an active task-scoped authorization/i);
  assert.equal(sent.length,0);
  const sensitive=serviceFixture(meta({name:'password'}));
  await assert.rejects(sensitive.service.action({action:'type',selectorId:'s',value:'12'}),/Sensitive .* field is blocked/i);
  assert.equal(sensitive.sent.length,0);
  const changed=serviceFixture();
  changed.service.issue=async()=>({ok:true,result:{ok:true,planId:'cocsel-'+'b'.repeat(24),url,controls:[meta({name:'OTP'})]}});
  await assert.rejects(changed.service.action({action:'type',selectorId:'s',value:'12'}),/Sensitive .* field is blocked/i);
});

test('digit uses real route and point; long type is chunked without replay; old arrow retains DOM route',async()=>{
  const one=serviceFixture();
  const r=await one.service.action({action:'press',selectorId:'s',key:'DIGIT_0',xRatio:.75});
  assert.equal(r.real,true);assert.equal(r.risk.level,'low');assert.deepEqual(one.sent.map(x=>x.type),['real_target','browser_command']);
  assert.deepEqual(one.sent[1].payload.keys,['DIGIT_0']);assert.deepEqual(one.sent[1].payload.point,{x:85,y:35});
  assert.equal(one.sent[1].payload.tabId,7);assert.equal(one.sent[1].payload.expectedUrl,url);
  const long=serviceFixture();
  assert.equal((await long.service.action({action:'type',selectorId:'s',value:'7'.repeat(32),xRatio:.25})).keysSent,32);
  assert.deepEqual(long.sent.slice(1).map(x=>x.payload.text.length),[20,12]);
  assert.equal(long.sent[2].payload.point,undefined);assert.equal(long.sent[2].payload.continue,true);
  const old=serviceFixture();
  await old.service.action({action:'press',selectorId:'s',key:'ARROW_UP'});
  assert.deepEqual(old.sent.map(x=>x.type),['press']);
});

test('real click uses existing risk classification (moderate submit and hard-denied payment)',async()=>{
  const click=serviceFixture(meta({tag:'button',role:'button',type:'submit',name:'Submit',formAssociated:true}));
  await assert.rejects(click.service.action({action:'press',selectorId:'s',key:'ARROW_UP',xRatio:.5}),/requires an active task-scoped authorization/i);
  assert.equal(click.sent.length,0);
  const pay=serviceFixture(meta({tag:'button',role:'button',name:'Pay now'}));
  await assert.rejects(pay.service.action({action:'press',selectorId:'s',key:'ARROW_UP',xRatio:.5}),/PAYMENT_BLOCKED/i);
  assert.equal(pay.sent.length,0);
});

const extension=new URL('../browser-extension/chat-health/',import.meta.url);
const bg=readFileSync(new URL('background.js',extension),'utf8');
const dom=readFileSync(new URL('dom-bridge.js',extension),'utf8');
const src=bg.slice(bg.indexOf('const REAL_KEY_MAP ='),bg.indexOf('async function executeBackgroundCommand('));

test('debugger real key and mouse dispatch mapping; verified active target; detach on every attached exit',async()=>{
  for(const mode of ['success','focus-success','busy','stale','changed','focus-changed','active-changed','dispatch-error','enable-error','disable-error']){
    const calls=[];
    const tab={id:7,url,discarded:false,active:false,focused:false,visibilityState:'hidden'};
    const focusMode=mode.startsWith('focus-');
    let emulated=false;
    const chrome={windows:{update:async()=>{calls.push(['window-update']);throw Error('unexpected window activation');}},tabs:{update:async()=>{calls.push(['tab-update']);throw Error('unexpected tab activation');},get:async()=>mode==='stale'?{...tab,url:'https://other.example/'}:tab,sendMessage:async(_id,m)=>{
      calls.push(['guard',m.command.payload.phase]);
      const phase=m.command.payload.phase;
      const ok=emulated&&mode!=='changed'&&!(mode==='focus-changed'&&phase==='focus')&&!(mode==='active-changed'&&phase==='active');
      return {id:m.command.id,ok,result:{ok}};
    }},debugger:{
      attach:async(target,version)=>{calls.push(['attach',target.tabId,version]);if(mode==='busy')throw Error('Another debugger is already attached');},
      detach:async()=>calls.push(['detach']),
      sendCommand:async(_target,method,args)=>{
        calls.push([method,args]);
        if(method==='Emulation.setFocusEmulationEnabled'){
          if(args.enabled&&mode==='enable-error')throw Error('emulation unavailable');
          if(!args.enabled&&mode==='disable-error')throw Error('cleanup failed');
          emulated=args.enabled;
        }
        if(mode==='dispatch-error'&&method==='Input.dispatchKeyEvent')throw Error('ambiguous');
        if(method==='Runtime.evaluate')return {result:{value:{tag:'input',value:'0'}}};
        return {};
      }
    }};
    const context=vm.createContext({chrome,protectTab:async()=>async()=>calls.push(['release']),sleep:async()=>{}});
    const run=vm.runInContext(src+'\nexecuteRealKeys',context);
    const spec=vm.runInContext('realKeySpec',context);
    assert.equal(spec('DIGIT_0')[0].windowsVirtualKeyCode,48);assert.equal(spec('DIGIT_0')[0].code,'Digit0');
    assert.equal(spec('ARROW_UP')[0].windowsVirtualKeyCode,38);assert.equal(spec('ARROW_UP')[0].type,'rawKeyDown');
    assert.equal(spec('SHIFT_TAB')[0].modifiers,8);assert.equal(spec(':',true)[0].code,'Semicolon');assert.equal(spec(':',true)[0].modifiers,8);
    const r=await run({id:'cmd',expiresAt:Date.now()+60_000,payload:{expectedUrl:url,planId:'plan',keys:['DIGIT_0'],...(focusMode?{}:{point:{x:35,y:20}})}},7);
    if(['success','focus-success','disable-error'].includes(mode)){
      assert.equal(r.ok,true);assert.equal(r.after.value,'0');
      assert.deepEqual(calls.filter(x=>x[0]==='Input.dispatchMouseEvent').map(x=>x[1].type),focusMode?[]:['mouseMoved','mousePressed','mouseReleased']);
      assert.deepEqual(calls.filter(x=>x[0]==='Input.dispatchKeyEvent').map(x=>x[1].type),['keyDown','keyUp']);
      assert.equal(calls.filter(x=>x[0]==='Input.dispatchKeyEvent')[0][1].text,'0');
    }else assert.equal(r.ok,false);
    if(mode==='busy'){assert.equal(r.error,'debugger_busy');assert.ok(!calls.some(x=>x[0]==='detach'));}
    else if(mode!=='stale')assert.ok(calls.some(x=>x[0]==='detach'));
    if(['busy','stale','changed','focus-changed','enable-error'].includes(mode))assert.ok(!calls.some(x=>x[0]==='Input.dispatchKeyEvent'||x[0]==='Input.dispatchMouseEvent'));
    if(mode==='active-changed')assert.ok(!calls.some(x=>x[0]==='Input.dispatchKeyEvent'));
    if(['changed','focus-changed','active-changed'].includes(mode))assert.equal(r.error,'real_keys_target_changed');
    if(['dispatch-error','enable-error'].includes(mode))assert.equal(r.error,'real_keys_failed');
    const emulations=calls.filter(x=>x[0]==='Emulation.setFocusEmulationEnabled');
    const attach=calls.findIndex(x=>x[0]==='attach'),detach=calls.findIndex(x=>x[0]==='detach');
    assert.ok(!calls.some(x=>['tab-update','window-update'].includes(x[0])));
    if(['busy','stale'].includes(mode)){
      assert.equal(emulations.length,0);
    }else{
      const enable=calls.indexOf(emulations[0]);
      assert.equal(emulations[0][1].enabled,true);
      assert.equal(enable,attach+1);
      for(let i=0;i<calls.length;i++){
        if(calls[i][0]==='guard'||calls[i][0].startsWith('Input.dispatch'))assert.ok(enable<i);
      }
      if(mode==='enable-error'){
        assert.equal(emulations.length,1);assert.ok(enable<detach);
      }else{
        assert.equal(emulations.length,2);assert.equal(emulations[1][1].enabled,false);
        assert.equal(calls.indexOf(emulations[1])+1,detach);
      }
    }
  }
});
test('real extension uses top-frame identity and sensitive guards, detaches in finally and declares version',()=>{
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',extension),'utf8'));
  assert.equal(manifest.version,'0.5.21');assert.ok(manifest.permissions.includes('debugger'));
  assert.match(src,/finally\s*\{[\s\S]*?chrome\.debugger\.detach/);assert.match(src,/Input\.dispatchKeyEvent/);assert.match(src,/Input\.dispatchMouseEvent/);
  assert.match(dom,/real_keys_frame_unsupported/);assert.match(dom,/resolveSelector\(String\(payload\.selectorId\)\)/);assert.match(dom,/REAL_BLOCKED/);
});

test('real keys background focus emulation never activates tab or window',()=>{
  const run=src.slice(src.indexOf('async function executeRealKeys('),src.indexOf('// A native dialog'));
  assert.doesNotMatch(run,/chrome\.(?:tabs|windows)\.update\s*\(/);
  assert.doesNotMatch(run,/\b(?:active|focused)\s*:\s*true\b/);
});
