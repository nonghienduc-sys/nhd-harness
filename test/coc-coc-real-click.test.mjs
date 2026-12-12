import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const url='https://example.test/scheduled';
const meta=(o={})=>({tag:'div',type:'',role:'row',name:'Bài viết',text:'',href:'',value:'',disabled:false,formAssociated:false,download:false,contentEditable:false,bounds:null,...o});
const extension=new URL('../browser-extension/chat-health/',import.meta.url);
const bg=readFileSync(new URL('background.js',extension),'utf8');
const src=bg.slice(bg.indexOf('// Page facts that tell'),bg.indexOf('// A native dialog is browser UI'));

test('click schema needs selector_id; press with x_ratio without key points to click',()=>{
  let schema;
  registerBrowserTools({server:{registerTool(name,config){if(name==='coc_coc_action')schema=config.inputSchema;}},runtime:{cocCocBridge:{}}});
  assert.equal(schema.safeParse({action:'click',selector_id:'s'}).success,true);
  assert.equal(schema.safeParse({action:'click',selector_id:'s',x_ratio:.2}).success,true);
  assert.equal(schema.safeParse({action:'click'}).success,false);
  assert.equal(schema.safeParse({action:'click',selector_id:'s',key:'ENTER'}).success,false);
  assert.match(JSON.stringify(schema.safeParse({action:'press',selector_id:'s',x_ratio:.5}).error.issues),/action=click/);
});

function fixture(control=meta(),outcome={ok:true,clicked:true,changed:['dialogs'],before:{dialogs:0},after:{dialogs:1}},liveControl=control){
  const sent=[],audits=[];
  const service=new CocCocBridgeService({audit:(...a)=>audits.push(a)});
  service.pulse({tabId:7,url,title:'Example',active:false,visible:false,focused:false,bridgeVersion:'0.4.1'});
  service.selectors.set('s',{tabId:7,expiresAt:Date.now()+60_000,meta:control});
  service.guardTabMutation=()=>({releaseEphemeral(){}});
  service.issue=async(id,type,payload)=>{
    sent.push({type,payload});
    if(type==='real_target')return {ok:true,result:{ok:true,planId:'cocsel-'+'a'.repeat(24),url,rect:{left:10,top:20,width:100,height:30},point:{x:10+100*payload.xRatio,y:35},controls:[liveControl]}};
    return outcome.transport??{ok:true,result:outcome};
  };
  return {service,sent,audits};
}

test('click sends exactly one real_click at the centre by default and no keys',async()=>{
  const f=fixture();
  const r=await f.service.action({action:'click',selectorId:'s'});
  assert.equal(r.clicked,true);assert.deepEqual(r.changed,['dialogs']);
  assert.deepEqual(f.sent.map(x=>x.type),['real_target','browser_command']);
  assert.equal(f.sent[0].payload.editableOnly,false);
  assert.equal(f.sent[1].payload.action,'real_click');assert.deepEqual(f.sent[1].payload.point,{x:60,y:35});
  assert.equal(f.sent[1].payload.keys,undefined);assert.equal(f.sent[1].payload.text,undefined);
});

test('click keeps payment, password and OTP blocks, on the cached and on the live control',async()=>{
  for(const [bad,re] of [[{role:'button',name:'Pay now'},/PAYMENT_BLOCKED/],[{role:'button',name:'Thanh toán'},/PAYMENT_BLOCKED/],[{tag:'input',type:'password',name:'password'},/blocked/i],[{tag:'input',type:'text',name:'OTP'},/blocked/i]]){
    const cached=fixture(meta(bad));
    await assert.rejects(cached.service.action({action:'click',selectorId:'s'}),re);assert.equal(cached.sent.length,0);
    const live=fixture(meta(),undefined,meta(bad));
    await assert.rejects(live.service.action({action:'click',selectorId:'s'}),re);
    assert.ok(!live.sent.some(x=>x.type==='browser_command'));
  }
});

test('click errors say whether the click happened; an old extension is named',async()=>{
  await assert.rejects(fixture(meta(),{ok:false,clicked:false,error:'real_click_not_sent:element_under_point_changed'}).service.action({action:'click',selectorId:'s'}),/element_under_point_changed.*Nothing was clicked/);
  await assert.rejects(fixture(meta(),{ok:false,clicked:'unknown',error:'real_click_outcome_unknown',detail:'gone'}).service.action({action:'click',selectorId:'s'}),/\(gone\).*do not repeat/);
  await assert.rejects(fixture(meta(),{transport:{ok:false,error:'Unsupported browser command action: real_click'}}).service.action({action:'click',selectorId:'s'}),/extension_update_required/);
});

test('extension click: background tab, one press, focus moving to a dialog is success, reasons are specific',async()=>{
  for(const mode of ['dialog','navigated','covered','hover-changed','stale','busy','press-error','release-hangs']){
    const calls=[];let released=false,guards=0;
    const chrome={windows:{},tabs:{get:async()=>({id:7,discarded:false,active:false,url:mode==='stale'||(mode==='navigated'&&released)?'https://example.test/other':url}),
      sendMessage:async(_id,m)=>{guards++;assert.equal(m.command.payload.phase,'point');
        const bad=mode==='covered'||(mode==='hover-changed'&&guards===2);
        return bad?{id:m.command.id,ok:false,error:'real_keys_target_changed:element_under_point_changed'}:{id:m.command.id,ok:true,result:{ok:true}};}},
      debugger:{sendCommand:async(_t,method,args)=>{calls.push([method,args]);
        if(args?.type==='mousePressed'&&mode==='press-error')throw Error('Detached');
        if(args?.type==='mouseReleased'){released=true;if(mode==='release-hangs')return new Promise(()=>{});}
        if(method==='Runtime.evaluate')return {result:{value:{url:released&&mode==='navigated'?'https://example.test/other':url,title:'t',dialogs:released?1:0,menus:0,focused:{tag:released?'h2':'body'},textChars:1}}};
        return {};}}};
    const context=vm.createContext({chrome,visibilityHolds:new Map(),protectTab:async()=>async()=>calls.push(['release']),ensureAgentVisibleIfOwned:async()=>{},
      sharedDebuggerAttach:async()=>{if(mode==='busy')throw Error('Another debugger is already attached');return true;},sharedDebuggerDetach:async()=>calls.push(['detach']),
      sleep:ms=>new Promise(r=>setTimeout(r,ms>=3000?40:0))});
    const run=vm.runInContext(src+'\nexecuteRealClick',context);
    const r=await run({id:'c',expiresAt:Date.now()+60_000,payload:{expectedUrl:url,planId:'p',point:{x:5,y:6}}},7);
    const mouse=calls.filter(x=>x[0]==='Input.dispatchMouseEvent').map(x=>x[1].type);
    assert.ok(!calls.some(x=>x[0]==='Input.dispatchKeyEvent'));assert.ok(mouse.filter(x=>x==='mousePressed').length<=1);
    if(mode==='dialog'){assert.equal(r.ok,true);assert.ok(r.changed.includes('dialogs')&&r.changed.includes('focused'));assert.deepEqual(mouse,['mouseMoved','mousePressed','mouseReleased']);}
    if(mode==='navigated'){assert.equal(r.ok,true);assert.ok(r.changed.includes('url'));}
    if(mode==='covered'){assert.equal(r.error,'real_click_not_sent:element_under_point_changed');assert.equal(r.clicked,false);assert.deepEqual(mouse,[]);}
    if(mode==='hover-changed'){assert.equal(r.error,'real_click_not_sent:after_hover_element_under_point_changed');assert.equal(r.clicked,false);assert.deepEqual(mouse,['mouseMoved']);}
    if(mode==='stale')assert.equal(r.error,'real_click_not_sent:url_changed');
    if(mode==='busy')assert.equal(r.error,'debugger_busy');
    if(mode==='press-error'){assert.equal(r.error,'real_click_outcome_unknown');assert.equal(r.clicked,'unknown');assert.equal(r.detail,'Detached');}
    if(mode==='release-hangs'){assert.equal(r.ok,true);assert.equal(r.clicked,true);assert.match(r.note,/native dialog/);}
    if(mode!=='stale')assert.ok(calls.some(x=>x[0]==='release'));
  }
});

test('every refusal in the in-page target check carries a reason',()=>{
  const dom=readFileSync(new URL('dom-bridge.js',extension),'utf8');
  assert.ok(!/throw new Error\('real_keys_target_changed'\)/.test(dom));
});
