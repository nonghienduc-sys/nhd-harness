import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const bg = readFileSync(new URL('../browser-extension/chat-health/background.js', import.meta.url), 'utf8');
const src = bg.slice(bg.indexOf('function dialogMissing('), bg.indexOf('const POLL_ALARM'));
const plain = value => JSON.parse(JSON.stringify(value));
function fixture({ existing=false, existingType, opening=false, openingType='beforeunload', late=false, stallUnclassified=false, busy=false, enableError=false, handleError=false, tabError=false }={}) {
  const calls=[], listeners=new Set();
  let dialog=existing || existingType !== undefined, waiting, resolveWait;
  const emit=(tabId=41,type='beforeunload',message='Leave site?')=>{
    calls.push(['event',tabId,type]);
    for(const fn of [...listeners]) fn({tabId},'Page.javascriptDialogOpening',{type,message});
  };
  const tabOperation=async(action,id,options)=>{
    calls.push([action,id,options]);
    if(tabError) throw Error('tab failure');
    if(stallUnclassified) return new Promise(()=>{});
    if(opening && !late) {
      dialog=true;
      waiting=new Promise(r=>resolveWait=r);
      emit(777);
      emit(41,openingType);
      await waiting;
    }
  };
  const chrome={
    tabs:{
      get:async id=>({id,url:'https://example.test/',active:false}),
      update:async(id,options)=>tabOperation('update',id,options),
      reload:async id=>tabOperation('reload',id),
      remove:async id=>tabOperation('remove',id),
    },
    debugger:{
      attach:async (target,version)=>{calls.push(['attach',target.tabId,version]);if(busy)throw Error('Another debugger is already attached');},
      detach:async target=>calls.push(['detach',target.tabId]),
      onEvent:{ addListener:fn=>{calls.push(['addListener']);listeners.add(fn);},removeListener:fn=>{calls.push(['removeListener']);listeners.delete(fn);} },
      sendCommand:async(target,method,params)=>{
        calls.push([method,target.tabId,plain(params??{})]);
        if(method==='Page.enable'){ if(enableError)throw Error('enable failed');if(existingType!==undefined)emit(41,existingType);return {}; }
        assert.equal(method,'Page.handleJavaScriptDialog');
        if(handleError)throw Error('CDP permission refused');
        if(!dialog)throw Error('No dialog is showing');
        dialog=false;resolveWait?.();return {};
      },
    },
  };
  const sleep=async ms=>{if(ms>=1500)return new Promise(r=>setTimeout(r,ms).unref());calls.push(['sleep',ms]);if(late){dialog=true;emit(41,openingType);}await Promise.resolve();};
  const run=vm.runInContext(src+'\nexecuteBackgroundCommand',vm.createContext({chrome,tabMeta:t=>({tabId:t.id,active:t.active}),sleep,setTimeout:(fn,ms)=>setTimeout(fn,stallUnclassified?10:ms),clearTimeout}));
  return {calls,listeners,run:(action,payload={})=>run({type:'browser_command',payload:{action,tabId:41,...payload}})};
}
const handles=f=>f.calls.filter(c=>c[0]==='Page.handleJavaScriptDialog');
const assertCleanup=f=>{
  assert.equal(f.listeners.size,0);
  assert.equal(f.calls.filter(c=>c[0]==='detach').length,1);
  assert.equal(f.calls.at(-1)[0],'detach');
};

test('handle_dialog defaults cancel, supports explicit accept/cancel, prompt aliases and empty prompt',async()=>{
  for(const [payload,params] of [
    [{},{accept:false}],
    [{accept:true},{accept:true}],
    [{accept:false},{accept:false}],
    [{accept:true,prompt_text:'Việt Nam'},{accept:true,promptText:'Việt Nam'}],
    [{promptText:''},{accept:false,promptText:''}],
  ]){
    const f=fixture({existing:true});
    const r=plain(await f.run('handle_dialog',payload));
    assert.deepEqual(r,{ok:true,tabId:41,handled:true,dialogOpen:true,accept:params.accept});
    assert.deepEqual(handles(f),[['Page.handleJavaScriptDialog',41,params]]);
    assert.deepEqual(f.calls[0],['attach',41,'1.3']);
    assertCleanup(f);
  }
});

test('idle dialog is a successful no-op; detach on enable failure or handling error, not on failed attach',async()=>{
  const idle=fixture();
  assert.deepEqual(plain(await idle.run('handle_dialog')),{ok:true,tabId:41,handled:false,dialogOpen:false,reason:'no_dialog_showing'});
  assertCleanup(idle);
  const enable=fixture({existing:true,enableError:true});
  assert.equal((await enable.run('handle_dialog')).handled,true);assertCleanup(enable);
  const denied=fixture({handleError:true});
  await assert.rejects(denied.run('handle_dialog'),/permission refused/);assertCleanup(denied);
  const busy=fixture({busy:true});
  await assert.rejects(busy.run('handle_dialog'),/debugger_busy/);
  assert.deepEqual(busy.calls,[['attach',41,'1.3']]);
  const invalid=fixture();
  await assert.rejects(invalid.run('handle_dialog',{accept:'true'}),/dialog_payload_invalid/);
  assert.equal(invalid.calls.length,0);
});

for(const action of ['navigate_tab','reload_tab','close_tab']){
  test(action+' opt-in handles an existing native dialog and a newly opened same-tab beforeunload',async()=>{
    const f=fixture({existingType:'beforeunload',opening:true});
    const r=plain(await f.run(action,{accept_dialog:true,url:'https://example.test/new'}));
    assert.equal(r.preExistingDialogHandled,true);assert.equal(r.dialogHandled,true);
    assert.equal(r.dialogType,'beforeunload');assert.equal(r.dialogMessage,'Leave site?');
    assert.deepEqual(handles(f),[
      ['Page.handleJavaScriptDialog',41,{accept:true}],
      ['Page.handleJavaScriptDialog',41,{accept:true}],
    ]);
    const op={navigate_tab:'update',reload_tab:'reload',close_tab:'remove'}[action];
    assert.ok(f.calls.findIndex(c=>c[0]==='Page.handleJavaScriptDialog')<f.calls.findIndex(c=>c[0]===op));
    assert.ok(f.calls.some(c=>c[0]==='removeListener'));
    if(action==='navigate_tab')assert.equal(f.calls.find(c=>c[0]==='update')[2].active,false);
    assertCleanup(f);
  });
  test(action+' opt-in waits for delayed event and handles no preexisting dialog',async()=>{
    const f=fixture({late:true});
    const r=plain(await f.run(action,{acceptDialog:true,url:'https://example.test/new'}));
    assert.equal(r.preExistingDialogHandled,false);assert.equal(r.dialogHandled,true);
    assert.equal(r.dialogType,'beforeunload');assert.equal(handles(f).length,1);
    assert.ok(f.calls.some(c=>c[0]==='sleep'&&c[1]===1200));
    assertCleanup(f);
  });
  test(action+' blocks confirm/prompt/alert/unknown dialogs without any CDP accept',async()=>{
    for(const openingType of ['confirm','prompt','alert','unexpected',null]){
      const f=fixture({opening:true,openingType});
      const r=plain(await f.run(action,{accept_dialog:true,url:'https://example.test/new'}));
      assert.equal(r.ok,false);
      assert.equal(r.operationCompleted,false);
      assert.equal(r.dialogHandled,false);
      assert.equal(r.dialogType,openingType);
      assert.equal(r.dialogMessage,'Leave site?');
      assert.equal(r.reason,'non_beforeunload_dialog_blocked');
      assert.equal(handles(f).length,0);
      assert.equal(r.closed,undefined);
      assertCleanup(f);
    }
    const preexisting=fixture({existingType:'confirm'});
    const result=plain(await preexisting.run(action,{accept_dialog:true,url:'https://example.test/new'}));
    assert.equal(result.reason,'non_beforeunload_dialog_blocked');
    assert.equal(handles(preexisting).length,0);
    assert.ok(!preexisting.calls.some(c=>['update','reload','remove'].includes(c[0])));
    assertCleanup(preexisting);
    const late=fixture({late:true,openingType:'prompt'});
    assert.equal((await late.run(action,{accept_dialog:true,url:'https://example.test/new'})).reason,'non_beforeunload_dialog_blocked');
    assert.equal(handles(late).length,0);assertCleanup(late);
  });
  test(action+' never blindly handles an existing unclassified dialog or an idle tab',async()=>{
    const idle=fixture();
    const r=plain(await idle.run(action,{accept_dialog:true,url:'https://example.test/new'}));
    assert.equal(r.dialogHandled,false);assert.equal(r.preExistingDialogHandled,false);
    assert.equal(handles(idle).length,0);assertCleanup(idle);
    const stalled=fixture({existing:true,stallUnclassified:true});
    const blocked=plain(await stalled.run(action,{accept_dialog:true,url:'https://example.test/new'}));
    assert.equal(blocked.ok,false);assert.equal(blocked.dialogHandled,false);
    assert.equal(blocked.reason,'dialog_unclassified_or_tab_action_timeout');
    assert.equal(handles(stalled).length,0);assertCleanup(stalled);
  });
  test(action+' defaults to prior behavior, with no debugger; cleanup also on API failure',async()=>{
    for(const payload of [{},{accept_dialog:false}]){
      const f=fixture();
      const r=plain(await f.run(action,{...payload,url:'https://example.test/new'}));
      assert.equal(r.dialogHandled,undefined);
      assert.equal(f.calls.some(c=>c[0]==='attach'),false);
      assert.equal(f.listeners.size,0);
    }
    const f=fixture({tabError:true});
    await assert.rejects(f.run(action,{acceptDialog:true,url:'https://example.test/new'}),/tab failure/);
    assertCleanup(f);
    const enable=fixture({enableError:true});
    await assert.rejects(enable.run(action,{acceptDialog:true,url:'https://example.test/new'}),/enable failed/);
    assertCleanup(enable);
  });
}

test('MCP schemas route dialog options and preserve Background restrictions',async()=>{
  const registered={},calls=[];
  const bridge={
    action:async input=>{calls.push(['action',input]);return {ok:true};},
    tabAction:async input=>{calls.push(['tab',input]);return {ok:true};},
    targetTab:id=>({active:id===99}),
  };
  registerBrowserTools({server:{registerTool(name,config,fn){registered[name]={config,fn};}},runtime:{cocCocBridge:bridge,executionLanes:{}}});
  const action=registered.coc_coc_action, tab=registered.coc_coc_tab;
  const parsed=action.config.inputSchema.safeParse({action:'handle_dialog',tab_id:41,accept:false,prompt_text:'text',task_run_id:'t'});
  assert.equal(parsed.success,true);
  assert.equal(action.config.inputSchema.safeParse({action:'handle_dialog'}).success,false);
  assert.equal(action.config.inputSchema.safeParse({action:'handle_dialog',tab_id:41,selector_id:'x'}).success,false);
  assert.equal(action.config.inputSchema.safeParse({action:'handle_dialog',tab_id:41,accept:'true'}).success,false);
  assert.equal(action.config.inputSchema.safeParse({action:'scroll',accept:true}).success,false);
  await action.fn(parsed.data);
  assert.equal(calls[0][1].tabId,41);assert.equal(calls[0][1].accept,false);assert.equal(calls[0][1].promptText,'text');
  for(const a of ['navigate','reload','close']){
    const input={action:a,tab_id:41,accept_dialog:true,active:true,task_run_id:'t',...(a==='navigate'?{url:'https://example.test/'}:{})};
    assert.equal(tab.config.inputSchema.accept_dialog.safeParse(true).success,true);
    await tab.fn(input);
    assert.equal(calls.at(-1)[1].acceptDialog,true);
    assert.equal(calls.at(-1)[1].active,false);
  }
  const before=calls.length;
  await tab.fn({action:'activate',tab_id:41});
  await tab.fn({action:'back',tab_id:99});
  await tab.fn({action:'reload',tab_id:99,accept_dialog:true});
  assert.equal(calls.length,before);
});

function serviceFixture() {
  const run={id:'task-dialog',objective:'Handle native dialog and navigate selected tab',state:'running'},sent=[],audits=[];
  const service=new CocCocBridgeService({audit:(...v)=>audits.push(v),db:{prepare:()=>({get:id=>id===run.id?run:undefined})}},{allows:()=>true,active:()=>({id:'grant'})});
  service.pulse({tabId:7,url:'https://example.test/',title:'Example',active:false,visible:false,focused:false,bridgeVersion:'0.5.9'});
  service.guardTabMutation=()=>({releaseEphemeral(){}});
  service.issue=async (id,type,payload)=>{
    sent.push({id,type,payload});
    return {ok:true,result:{ok:true,tabId:payload.tabId,handled:true,dialogHandled:true}};
  };
  return {service,run,sent,audits};
}
test('service routes native dialog via owning browser transport to explicit tab, with task authorization',async()=>{
  const {service,run,sent,audits}=serviceFixture();
  await assert.rejects(service.action({action:'handle_dialog',tabId:41}),/requires an active task-scoped authorization/);
  assert.equal(sent.length,0);
  const result=await service.action({action:'handle_dialog',tabId:41,accept:false,promptText:'abc',taskRunId:run.id});
  assert.equal(result.handled,true);
  assert.deepEqual(sent[0],{id:7,type:'browser_command',payload:{action:'handle_dialog',tabId:41,accept:false,promptText:'abc'}});
  assert.equal(JSON.stringify(audits).includes('abc'),false);
  await service.action({action:'handle_dialog',tabId:41,taskRunId:run.id});
  assert.deepEqual(sent[1].payload,{action:'handle_dialog',tabId:41,accept:false});
  await service.action({action:'handle_dialog',tabId:41,accept:true,taskRunId:run.id});
  assert.deepEqual(sent[2].payload,{action:'handle_dialog',tabId:41,accept:true});
  await assert.rejects(service.action({action:'handle_dialog',taskRunId:run.id}),/explicit tab_id/);
  for(const action of ['navigate','reload','close']){
    await service.tabAction({action,tabId:41,url:action==='navigate'?'https://example.test/new':undefined,acceptDialog:true,allowUserTab:true,taskRunId:run.id});
    assert.equal(sent.at(-1).type,'browser_command');
    assert.equal(sent.at(-1).payload.action,action+'_tab');
    assert.equal(sent.at(-1).payload.tabId,41);
    assert.equal(sent.at(-1).payload.acceptDialog,true);
  }
  await service.tabAction({action:'reload',tabId:41,taskRunId:run.id});
  assert.equal(sent.at(-1).payload.acceptDialog,undefined);
  await assert.rejects(service.tabAction({action:'back',tabId:41,acceptDialog:true,taskRunId:run.id}),/only supported/);
});

test('service surfaces blocked tab operation and audits failure without logging dialog message',async()=>{
  const {service,run,audits}=serviceFixture();
  service.issue=async()=>({ok:true,result:{ok:false,tabId:41,dialogHandled:false,dialogType:'confirm',dialogMessage:'private dialog text',reason:'non_beforeunload_dialog_blocked'}});
  const result=await service.tabAction({action:'reload',tabId:41,acceptDialog:true,taskRunId:run.id});
  assert.equal(result.ok,false);assert.equal(result.reason,'non_beforeunload_dialog_blocked');
  assert.equal(audits.at(-1)[0],'coc_coc_tab');assert.equal(audits.at(-1)[1],'failure');
  assert.equal(JSON.stringify(audits).includes('private dialog text'),false);
});
test('explicit handle_dialog still requires policy authorization and uses scoped confirm capability for accept true',async()=>{
  const {service,run,sent,audits}=serviceFixture();
  const checked=[];
  service.consumeTabCapabilityIfApplicable=(id,risk,task)=>{checked.push({id,risk,task});if(risk.capabilityAction==='confirm')throw Error('confirm lease blocked');};
  await assert.rejects(service.action({action:'handle_dialog',tabId:41,accept:true,taskRunId:run.id}),/confirm lease blocked/);
  assert.equal(sent.length,0);
  assert.equal(checked[0].risk.capabilityAction,'confirm');
  assert.equal(audits.at(-1)[1],'failure');
  await service.action({action:'handle_dialog',tabId:41,taskRunId:run.id});
  assert.equal(sent[0].payload.accept,false);
  assert.equal(checked[1].risk.capabilityAction,undefined);
});
