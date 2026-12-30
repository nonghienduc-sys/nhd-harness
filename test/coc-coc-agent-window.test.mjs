import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
const dom=readFileSync(new URL('../browser-extension/chat-health/dom-bridge.js',import.meta.url),'utf8');
const src=bg.slice(bg.indexOf('const visibilityHolds'),bg.indexOf('const POLL_ALARM'));
const meta=bg.slice(bg.indexOf('function tabMeta('),bg.indexOf('async function sleep('));
const plain=x=>JSON.parse(JSON.stringify(x));
function fixture(){
  const local={},session={},calls=[],windows=new Map([[1,{id:1,type:'normal',incognito:false,state:'normal',focused:true}]]);
  const tabs=new Map([[1,{id:1,windowId:1,active:true,url:'https://example.test/user',incognito:false}]]);
  let nextTab=2,nextWin=2;
  const storage=obj=>({get:async()=>({...obj}),set:async values=>Object.assign(obj,values)});
  function newTab({windowId,url,active}) {
    if(active)for(const t of tabs.values())if(t.windowId===windowId)t.active=false;
    const t={id:nextTab++,windowId,url,active,incognito:false};tabs.set(t.id,t);return {...t};
  }
  const attached=new Set(),debuggerCalls=[];
  const chrome={
    runtime:{id:'nhd-ext'},
    debugger:{
      getTargets:async()=>[...attached].map(tabId=>({tabId,attached:true,type:'page'})),
      attach:async target=>{debuggerCalls.push(['attach',target.tabId]);if(attached.has(target.tabId))throw Error('Another debugger is already attached');attached.add(target.tabId);},
      detach:async target=>{debuggerCalls.push(['detach',target.tabId]);attached.delete(target.tabId);},
      sendCommand:async (target,method,params)=>{debuggerCalls.push(['send',target.tabId,method,plain(params||{})]);if(!attached.has(target.tabId))throw Error('Debugger is not attached to the tab with id: '+target.tabId);return {};},
      onDetach:{addListener(){}}
    },
    storage:{local:storage(local),session:storage(session)},
    windows:{
      get:async id=>{if(!windows.has(id))throw Error('No window');return {...windows.get(id)};},
      create:async opts=>{calls.push(['window.create',plain(opts)]);const w={id:nextWin++,type:'normal',incognito:false,state:'normal',focused:false};windows.set(w.id,w);return {...w,tabs:[newTab({windowId:w.id,url:opts.url,active:true})]};},
      update:async (id,opts)=>{calls.push(['window.update',id,plain(opts)]);Object.assign(windows.get(id),opts);return {...windows.get(id)};}
    },
    tabs:{
      query:async q=>[...tabs.values()].filter(t=>q.windowId===undefined||t.windowId===q.windowId).map(t=>({...t})),
      get:async id=>{if(!tabs.has(id))throw Error('No tab');return {...tabs.get(id)};},
      create:async opts=>{calls.push(['tab.create',plain(opts)]);return newTab({...opts,windowId:opts.windowId??1});},
      update:async (id,opts)=>{calls.push(['tab.update',id,plain(opts)]);const t=tabs.get(id);if(opts.active)for(const a of tabs.values())if(a.windowId===t.windowId)a.active=false;Object.assign(t,opts);return {...t};},
      reload:async id=>calls.push(['reload',id]),
      goBack:async id=>calls.push(['back',id]),
      goForward:async id=>calls.push(['forward',id]),
      remove:async id=>{calls.push(['close',id]);tabs.delete(id);},
      onRemoved:{addListener(){}},onActivated:{addListener(){},removeListener(){}}
    }
  };
  const api=vm.runInContext(meta+src+'\n({run:executeBackgroundCommand,ensureAgentVisibleIfOwned,sharedDebuggerAttach,sharedDebuggerDetach,visibilityHolds,adoptOpenedTab})',vm.createContext({chrome,sleep:ms=>new Promise(r=>setTimeout(r,ms).unref())}));
  const cmd=(action,opts={})=>api.run({type:'browser_command',payload:{action,...opts}});
  return {chrome,cmd,api,calls,tabs,windows,local,session,attached,debuggerCalls};
}
test('agent open creates a minimized nonfocused window, reuses it, never restores a minimized window',async()=>{
  const f=fixture(),url='https://example.test/agent';
  const first=(await f.cmd('create_tab',{agentWindow:true,url})).tab;
  assert.equal(first.agentWindow,true);assert.equal(first.active,true);assert.notEqual(first.windowId,1);
  assert.deepEqual(f.calls[0],['window.create',{url,focused:false,state:'minimized'}]);
  assert.equal(f.calls.some(c=>c[0]==='window.update'),false);
  assert.equal(f.local.nhdAgentWindowId,first.windowId);
  f.windows.get(first.windowId).state='minimized';
  const mark=f.calls.length;
  const second=(await f.cmd('create_tab',{agentWindow:true,url:url+'/2'})).tab;
  assert.equal(second.windowId,first.windowId);assert.equal(second.active,true);
  assert.deepEqual(f.calls.slice(mark),[['tab.create',{windowId:first.windowId,url:url+'/2',active:false}],['tab.update',second.tabId,{active:true}]]);
  assert.equal(f.windows.get(first.windowId).state,'minimized');
  assert.equal(f.tabs.get(1).active,true);assert.equal(f.windows.get(1).focused,true);
  const list=(await f.cmd('list_tabs')).tabs;
  assert.equal(list.find(t=>t.tabId===1).agentWindow,false);
  assert.equal(list.find(t=>t.tabId===first.tabId).agentWindow,true);
  assert.equal(list.find(t=>t.tabId===second.tabId).windowId,first.windowId);
  await f.cmd('activate_tab',{agentWindow:true,backgroundMode:true,tabId:first.tabId});
  assert.deepEqual(f.calls.at(-1),['tab.update',first.tabId,{active:true}]);
  assert.equal(f.tabs.get(1).active,true);
  assert.equal(f.calls.some(c=>c[0]==='window.update'&&c[2].focused===true),false);
});
test('stale window id after restart cannot adopt host window; missing window recreated',async()=>{
  const f=fixture();
  f.local.nhdAgentWindowId=1;
  const first=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/agent'})).tab;
  assert.notEqual(first.windowId,1);
  f.windows.delete(first.windowId);
  const next=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/new'})).tab;
  assert.notEqual(first.windowId,next.windowId);
});
test('extension rejects activating outside agent window and active host mutation, permits agent mutation',async()=>{
  const f=fixture();
  const a=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/agent'})).tab;
  const before=f.calls.length;
  await assert.rejects(f.cmd('activate_tab',{agentWindow:true,backgroundMode:true,tabId:1}),/not_in_agent_window/);
  await assert.rejects(f.cmd('activate_tab',{backgroundMode:true,tabId:a.tabId}),/not_in_agent_window/);
  for(const action of ['navigate_tab','reload_tab','back_tab','forward_tab','close_tab']){
    await assert.rejects(f.cmd(action,{backgroundMode:true,tabId:1,url:'https://example.test/other'}),/background_active_host_tab/);
  }
  assert.equal(f.calls.length,before);
  await f.cmd('navigate_tab',{backgroundMode:true,tabId:a.tabId,url:'https://example.test/new'});
  assert.deepEqual(f.calls.at(-1),['tab.update',a.tabId,{url:'https://example.test/new',active:true}]);
  for(const action of ['reload_tab','back_tab','forward_tab','close_tab'])await f.cmd(action,{backgroundMode:true,tabId:a.tabId});
  assert.equal(f.tabs.has(1),true);
});
test('registry defaults agent_window false and blocks ordinary background activation and host navigation',async()=>{
  const tools={},calls=[];
  registerBrowserTools({server:{registerTool(name,config,fn){tools[name]={config,fn};}},runtime:{executionLanes:{},cocCocBridge:{targetTab:id=>({active:true,agentWindow:id===2}),tabAction:async input=>{calls.push(input);return {ok:true};}}}});
  const t=tools.coc_coc_tab;
  assert.equal(t.config.inputSchema.agent_window.parse(undefined),false);
  assert.equal((await t.fn({action:'activate',tab_id:2})).isError,true);
  assert.equal((await t.fn({action:'activate',tab_id:1,agent_window:true})).isError,true);
  assert.equal((await t.fn({action:'navigate',tab_id:1,url:'https://example.test/'})).isError,true);
  assert.equal(calls.length,0);
  await t.fn({action:'activate',tab_id:2,agent_window:true});
  await t.fn({action:'navigate',tab_id:2,url:'https://example.test/',task_run_id:'task'});
  assert.equal(calls[0].agentWindow,true);
  assert.equal(calls[1].taskRunId,'task');assert.equal(calls[1].backgroundMode,true);
});
test('pageInfo and snapshot report DOM visibility and agent ownership, hint only for hidden agent',async()=>{
  const service=new CocCocBridgeService({audit(){}});
  service.syncTabs({tabs:[{tabId:2,windowId:3,active:true,agentWindow:true,url:'https://example.test/'}]});
  service.issue=async (_id,type)=>({ok:true,result:type==='snapshot'?{page:{visibilityState:'hidden'},text:'example'}:{visibilityState:'hidden'}});
  const page=await service.pageInfo(2);
  assert.equal(page.visibilityState,'hidden');assert.equal(page.agentWindow,true);assert.match(page.visibilityHint,/Cửa sổ làm việc/);
  assert.equal((await service.snapshot(2)).page.agentWindow,true);
  service.pulse({tabId:2,windowId:1,url:'https://example.test/',agentWindow:false});
  const host=await service.pageInfo(2);assert.equal(host.agentWindow,false);assert.equal(host.visibilityHint,undefined);
  assert.match(dom,/visibilityState:document\.visibilityState/);
});


test('user tab placed in agent window is never granted ownership or mutation exemption',async()=>{
  const f=fixture();
  const a=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/agent'})).tab;
  f.tabs.get(1).windowId=a.windowId;
  f.tabs.get(1).active=true;
  f.tabs.get(a.tabId).active=false;
  const list=(await f.cmd('list_tabs')).tabs;
  assert.equal(list.find(t=>t.tabId===1).agentWindow,false);
  assert.deepEqual(plain(f.session.nhdAgentTabIds),[a.tabId]);
  const before=f.calls.length;
  await assert.rejects(f.cmd('activate_tab',{agentWindow:true,backgroundMode:true,tabId:1}),/not_in_agent_window/);
  for(const action of ['navigate_tab','reload_tab','back_tab','forward_tab','close_tab']){
    await assert.rejects(f.cmd(action,{backgroundMode:true,tabId:1,url:'https://example.test/other'}),/background_active_host_tab/);
  }
  assert.equal(f.calls.length,before);
  const next=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/new'})).tab;
  assert.notEqual(next.windowId,a.windowId);
  assert.equal(f.tabs.get(1).active,true);
});
test('missing session tab ownership fails closed even with a valid agent window ID',async()=>{
  const f=fixture();
  const a=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/agent'})).tab;
  delete f.session.nhdAgentTabIds;
  assert.equal((await f.cmd('list_tabs')).tabs.find(t=>t.tabId===a.tabId).agentWindow,false);
  await assert.rejects(f.cmd('close_tab',{backgroundMode:true,tabId:a.tabId}),/background_active_host_tab/);
});

test('agent tab gets a focus-emulation visibility hold; the user active tab never gets a debugger',async()=>{
  const f=fixture();
  const opened=await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/agent'});
  const a=opened.tab;
  assert.equal(opened.visibilityHold,true);
  assert.ok(f.debuggerCalls.some(c=>c[0]==='send'&&c[1]===a.tabId&&c[2]==='Emulation.setFocusEmulationEnabled'&&c[3].enabled===true));
  assert.equal(f.attached.has(a.tabId),true);
  // The user's own active tab: no hold, no debugger, mutations still refused.
  assert.equal(await f.api.ensureAgentVisibleIfOwned(1),null);
  assert.equal(f.debuggerCalls.some(c=>c[1]===1),false);
  await assert.rejects(f.cmd('navigate_tab',{backgroundMode:true,tabId:1,url:'https://example.test/x'}),/background_active_host_tab/);
  await assert.rejects(f.cmd('close_tab',{backgroundMode:true,tabId:1}),/background_active_host_tab/);
  assert.equal(f.tabs.get(1).active,true);assert.equal(f.windows.get(1).focused,true);
  // Short-lived users (upload/keys) share the held session and must not detach it.
  const own=await f.api.sharedDebuggerAttach({tabId:a.tabId});
  assert.equal(own,false);
  await f.api.sharedDebuggerDetach({tabId:a.tabId},own);
  assert.equal(f.attached.has(a.tabId),true);
  // Repeated holds and later short-lived users (keys after upload) reuse the
  // session: never 'Another debugger is already attached' -> debugger_busy.
  for(let i=0;i<3;i++){
    assert.equal((await f.api.ensureAgentVisibleIfOwned(a.tabId)).visibilityHold,true);
    assert.equal(await f.api.sharedDebuggerAttach({tabId:a.tabId}),false);
  }
  // Service-worker restart: hold set lost, session still ours -> adopted, not busy.
  f.api.visibilityHolds.clear();
  assert.equal(await f.api.sharedDebuggerAttach({tabId:a.tabId}),false);
  // A session held by another client (DevTools) is not adopted.
  f.attached.add(99);f.tabs.set(99,{id:99,windowId:a.windowId,url:'https://example.test/other',active:false,incognito:false});
  await assert.rejects(f.api.sharedDebuggerAttach({tabId:99}),/already attached/);
  // A user tab moved into the agent window is still not owned: no hold.
  f.tabs.get(1).windowId=a.windowId;
  assert.equal(await f.api.ensureAgentVisibleIfOwned(1),null);
  assert.equal(f.attached.has(1),false);
});
test('server refuses agent_window before opening anything when the extension is outdated',async()=>{
  const { extensionAtLeast, MIN_AGENT_WINDOW_EXTENSION } = await import('../dist/coc-coc-bridge.js');
  assert.equal(extensionAtLeast('0.5.15',MIN_AGENT_WINDOW_EXTENSION),false);
  assert.equal(extensionAtLeast('',MIN_AGENT_WINDOW_EXTENSION),false);
  assert.equal(extensionAtLeast(MIN_AGENT_WINDOW_EXTENSION,MIN_AGENT_WINDOW_EXTENSION),true);
  assert.equal(extensionAtLeast('0.6.0',MIN_AGENT_WINDOW_EXTENSION),true);
  const service=new CocCocBridgeService({audit(){}});
  let issued=0;service.issueTransport=async()=>{issued++;return {ok:true,result:{}};};
  service.syncTabs({browserId:'b-testbrowser01',browser:'chrome',tabs:[{tabId:5,windowId:1,active:true,url:'https://example.test/'}]});
  await assert.rejects(service.tabAction({action:'open',url:'https://example.test/agent',agentWindow:true}),/extension_outdated/);
  assert.equal(issued,0);
  assert.equal(service.listBrowsers()[0].extensionVersion,null);
});
test('Draft.js and Lexical editors are routed to the paste path, never execCommand replace',()=>{
  assert.match(dom,/DraftEditor-root/);
  assert.match(dom,/managedEditor\)return/);
  assert.match(bg,/chrome\.runtime\.reload\(\)/);
  assert.match(bg,/extensionVersion: String\(chrome\.runtime\.getManifest/);
});
test('extension reload hands agent tab ownership to the next instance once, same window only',async()=>{
  const fn=bg.slice(bg.indexOf("const AGENT_HANDOFF_KEY"),bg.indexOf("chrome.alarms.onAlarm.addListener"));
  const make=({handoff,localWin=7,sessionWin,win={id:7,type:'normal',incognito:false},tabIds=[11,12]})=>{
    const local={nhdAgentWindowId:localWin,nhdAgentReloadHandoff:handoff},session=sessionWin?{nhdAgentWindowId:sessionWin}:{};
    const pick=(o,keys)=>Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(k=>k in o).map(k=>[k,o[k]]));
    const chrome={storage:{
      local:{get:async k=>pick(local,k),set:async o=>Object.assign(local,o),remove:async k=>{delete local[k];}},
      session:{get:async k=>pick(session,k),set:async o=>Object.assign(session,o)}},
      windows:{get:async id=>{if(!win||win.id!==id)throw Error('No window');return win;}},
      tabs:{query:async ({windowId})=>win&&windowId===win.id?tabIds.map(id=>({id,windowId})):[]}};
    const ctx=vm.createContext({chrome,AGENT_WINDOW_KEY:'nhdAgentWindowId',AGENT_TAB_IDS_KEY:'nhdAgentTabIds',AGENT_RETIRED_KEY:'nhdAgentRetiredTabs'});
    return {adopt:vm.runInContext(fn+'\nadoptAgentHandoff',ctx),local,session};
  };
  const now=Date.now();
  let f=make({handoff:{windowId:7,tabIds:[11,99],at:now}});
  assert.deepEqual(plain(await f.adopt()),[11]);
  assert.deepEqual(plain(f.session.nhdAgentTabIds),[11]);
  assert.equal('nhdAgentReloadHandoff' in f.local,false);
  assert.equal(await f.adopt(),null);
  for(const bad of [
    {handoff:{windowId:7,tabIds:[11],at:now-300000}},
    {handoff:{windowId:7,tabIds:[11],at:now+60000}},
    {handoff:{windowId:7,tabIds:[11],at:now},localWin:8},
    {handoff:{windowId:7,tabIds:[11],at:now},sessionWin:7},
    {handoff:{windowId:7,tabIds:[11],at:now},win:{id:7,type:'normal',incognito:true}},
    {handoff:{windowId:7,tabIds:[11],at:now},win:null},
  ]){f=make(bad);assert.equal(await f.adopt(),null);assert.equal('nhdAgentTabIds' in f.session,false);}
  assert.match(bg,/onStartup\.addListener\(\(\) => \{ void chrome\.storage\.local\.remove\(AGENT_HANDOFF_KEY\)/);
});
test('closing the last agent tab parks a blank tab so the window never closes; reused and re-adopted after reload',async()=>{
  const f=fixture(),url='https://example.test/agent';
  const first=(await f.cmd('create_tab',{agentWindow:true,url})).tab;
  await f.cmd('close_tab',{tabId:first.tabId,backgroundMode:true});
  const left=[...f.tabs.values()].filter(t=>t.windowId===first.windowId);
  assert.equal(left.length,1);assert.equal(left[0].url,'about:blank#nhd-agent');assert.equal(left[0].active,false);
  const creates=()=>f.calls.filter(c=>c[0]==='window.create').length;
  const second=(await f.cmd('create_tab',{agentWindow:true,url:url+'/2'})).tab;
  assert.equal(second.windowId,first.windowId);assert.equal(creates(),1);
  await f.cmd('close_tab',{tabId:second.tabId,backgroundMode:true});
  assert.equal([...f.tabs.values()].filter(t=>t.windowId===first.windowId).length,1);
  for(const k of Object.keys(f.session))delete f.session[k];
  const third=(await f.cmd('create_tab',{agentWindow:true,url:url+'/3'})).tab;
  assert.equal(third.windowId,first.windowId);assert.equal(third.agentWindow,true);assert.equal(creates(),1);
  assert.equal(f.calls.some(c=>c[0]==='window.update'),false);
  f.tabs.get(1).url='https://example.test/user';
  for(const k of Object.keys(f.session))delete f.session[k];
  f.local.nhdAgentWindowId=1;
  const fourth=(await f.cmd('create_tab',{agentWindow:true,url:url+'/4'})).tab;
  assert.notEqual(fourth.windowId,1);
});

test('two jobs opening and closing at the same moment keep every tab owned and closable',async()=>{
  const f=fixture(),url='https://example.test/agent';
  const first=(await f.cmd('create_tab',{agentWindow:true,url})).tab;
  // Slow storage: read-change-write from two commands would interleave without the queue.
  const {set}=f.chrome.storage.session;f.chrome.storage.session.set=async v=>{await new Promise(r=>setTimeout(r,5));return set(v);};
  for(let round=0;round<4;round++){
    const last=[...f.tabs.values()].filter(t=>t.windowId===first.windowId&&/^https/.test(t.url)).map(t=>t.id);
    const done=await Promise.all([...last.map(tabId=>f.cmd('close_tab',{backgroundMode:true,tabId})),f.cmd('create_tab',{agentWindow:true,url:url+'/a'+round}),f.cmd('create_tab',{agentWindow:true,url:url+'/b'+round})]);
    for(const x of done.slice(last.length)){assert.equal(x.tab.windowId,first.windowId);assert.ok(f.session.nhdAgentTabIds.includes(x.tab.tabId));}
  }
  assert.equal(f.windows.size,2);
});
test('two last tabs closed together still leave a parked tab, so the window stays',async()=>{
  const f=fixture(),url='https://example.test/agent';
  const a=(await f.cmd('create_tab',{agentWindow:true,url})).tab,b=(await f.cmd('create_tab',{agentWindow:true,url:url+'/2'})).tab;
  await Promise.all([a,b].map(t=>f.cmd('close_tab',{backgroundMode:true,tabId:t.tabId})));
  assert.deepEqual([...f.tabs.values()].filter(t=>t.windowId===a.windowId).map(t=>t.url),['about:blank#nhd-agent']);
});
test('a tab in a window the harness moved away from is still its own: awake, closable; the user tab there is not',async()=>{
  const f=fixture();
  const a=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/agent'})).tab;
  Object.assign(f.tabs.get(1),{windowId:a.windowId,active:false});
  const next=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/new'})).tab;
  assert.notEqual(next.windowId,a.windowId);
  assert.equal((await f.cmd('list_tabs')).tabs.find(t=>t.tabId===a.tabId).agentWindow,true);
  assert.equal((await f.api.ensureAgentVisibleIfOwned(a.tabId)).visibilityHold,true);
  assert.equal(await f.api.ensureAgentVisibleIfOwned(1),null);
  await f.cmd('close_tab',{backgroundMode:true,tabId:a.tabId});assert.equal(f.tabs.has(a.tabId),false);
  f.tabs.get(1).active=true;
  await assert.rejects(f.cmd('close_tab',{backgroundMode:true,tabId:1}),/background_active_host_tab/);
  // Unless the server vouches for it: opened by the harness, or the user asked to close it.
  await f.cmd('close_tab',{backgroundMode:true,ownTab:true,tabId:1});assert.equal(f.tabs.has(1),false);
});
test('a tab opened by an agent page joins the job; one opened by a user tab does not',async()=>{
  const f=fixture();
  const a=(await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/agent'})).tab;
  const popup={id:50,windowId:a.windowId,url:'https://example.test/p',active:true,incognito:false,openerTabId:a.tabId};
  f.tabs.set(50,popup);assert.equal(await f.api.adoptOpenedTab({...popup}),true);
  assert.equal((await f.cmd('create_tab',{agentWindow:true,url:'https://example.test/2'})).tab.windowId,a.windowId);
  assert.equal(await f.api.adoptOpenedTab({id:51,windowId:1,incognito:false,openerTabId:1}),false);
  assert.equal(await f.api.adoptOpenedTab({id:52,windowId:a.windowId,incognito:false}),false);
});
