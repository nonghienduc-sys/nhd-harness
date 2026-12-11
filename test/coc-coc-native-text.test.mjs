import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';
const url='https://example.test/composer';
const message='Em chào anh/chị, em ở xưởng Kiến trúc nội thất Nhật Minh. Nội dung Unicode dài hơn tám mươi ký tự để kiểm tra việc đọc lại nguyên văn.';
const control={tag:'div',role:'textbox',type:'',name:'',text:'',href:'',value:'',disabled:false,formAssociated:false,download:false,contentEditable:true,bounds:{x:10,y:20,width:100,height:30}};
function fixture({agent=true,lease=true,authorized=true,sensitive=false,mismatch=false}={}){
 const sent=[],audit=[];
 const service=new CocCocBridgeService({audit:(...a)=>audit.push(a)});
 service.pulse({tabId:7,url,title:'Example',active:true,visible:true,focused:true,agentWindow:agent,bridgeVersion:'0.5.18'});
 const meta={...control,...(sensitive?{name:'password'}:{})};
 service.selectors.set('s',{tabId:7,expiresAt:Date.now()+60000,meta});
 service.tabs.get(7).agentWindow=agent;
 service.guardTabMutation=()=>({releaseEphemeral(){}});
 service.checkTabComposeCapabilityIfApplicable=()=>lease?{id:'lease',runId:'task-native'}:null;
 service.requireAuthorization=(risk)=>{if(risk.taskAuthorizationRequired&&!authorized)throw Error('authorization required');return risk.taskAuthorizationRequired?{id:'auth'}:null;};
 service.issue=async(id,type,payload)=>{
  sent.push({id,type,payload});
  if(type==='real_target')return {ok:true,result:{ok:true,planId:'cocsel-'+'a'.repeat(24),url,rect:{left:10,top:20,width:100,height:30},point:{x:60,y:35},controls:[meta]}};
  if(type==='browser_command')return {ok:true,result:{ok:true,keysSent:message.length,after:{innerText:mismatch?'':message}}};
  throw Error('unexpected route');
 };
 return {service,sent,audit};
}
test('native fill is an explicit one-shot Unicode insertion, requires authorization and scoped lease, and preserves ASCII type limits',async()=>{
 const f=fixture(); const r=await f.service.fill('s',message,'task-native','native');
 assert.equal(r.verified,true);assert.equal(r.actual,message);
 assert.deepEqual(f.sent.map(x=>x.type),['real_target','browser_command']);
 assert.equal(f.sent[1].payload.insertText,message);assert.equal(f.sent[1].payload.text,undefined);assert.equal(f.sent[1].payload.keys,undefined);
 for(const opts of [{agent:false},{lease:false},{authorized:false},{sensitive:true}]){
  const q=fixture(opts);await assert.rejects(q.service.fill('s',message,'task-native','native'));assert.equal(q.sent.length,0);
 }
 for(const value of ['', 'foo\nbar','foo\rbar','x'.repeat(5001)]){
  const q=fixture();await assert.rejects(q.service.fill('s',value,'task-native','native'));assert.equal(q.sent.length,0);
 }
 const q=fixture({mismatch:true});await assert.rejects(q.service.fill('s',message,'task-native','native'),/native_text_mismatch/);assert.equal(q.sent.filter(x=>x.type==='browser_command').length,1);
});
const bg=readFileSync(new URL('../browser-extension/chat-health/background.js',import.meta.url),'utf8');
const source=bg.slice(bg.indexOf('const REAL_KEY_MAP ='),bg.indexOf('// A native dialog'));
test('native CDP input rejects nonagent tabs, stale targets, nonempty or sensitive fields; inserts once, verifies exact text, never emits Enter',async()=>{
 for(const mode of ['ok','nonagent','stale','nonempty','sensitive','noteditable','mismatch','changed']){
  const calls=[];let value=mode==='nonempty'?'Existing':'';
  const tab={id:7,url,discarded:false,windowId:77};
  const chrome={tabs:{get:async()=>mode==='stale'?{...tab,url:'https://other.example/'}:tab,sendMessage:async(_id,m)=>{
    calls.push(['guard',m.command.payload.phase]);
    const ok=!(mode==='changed'&&m.command.payload.phase==='active');
    return {id:m.command.id,ok,result:{ok}};
  }},debugger:{sendCommand:async(_t,method,args)=>{
    calls.push([method,args]);
    if(method==='Runtime.evaluate')return {result:{value:{contentEditable:mode!=='noteditable',innerText:value,redacted:mode==='sensitive'}}};
    if(method==='Input.insertText')value=mode==='mismatch'?'':args.text;
    return {};
  }}};
  const context=vm.createContext({chrome,protectTab:async()=>async()=>calls.push(['release']),sleep:async()=>{},getAgentWindow:async()=>({id:77}),isOwnedAgentTab:()=>mode!=='nonagent',ensureAgentVisibleIfOwned:async()=>{},sharedDebuggerAttach:async()=>true,sharedDebuggerDetach:async()=>calls.push(['detach']),visibilityHolds:new Map()});
  const run=vm.runInContext(source+'\nexecuteRealKeys',context);
  const r=await run({id:'cmd',expiresAt:Date.now()+60000,payload:{expectedUrl:url,planId:'plan',insertText:message,point:{x:35,y:20}}},7);
  assert.equal(r.ok,mode==='ok',mode);
  assert.equal(calls.filter(x=>x[0]==='Input.insertText').length,['ok','mismatch'].includes(mode)?1:0,mode);
  assert.equal(calls.filter(x=>x[0]==='Input.dispatchKeyEvent').length,0,mode);
  if(mode==='ok')assert.equal(r.after.innerText,message);
 }
});
const caption='Tủ bếp gỗ công nghiệp có phải loại nào cũng sợ nước?';
const searchMeta={...control,tag:'input',role:'',type:'text',name:'Tìm theo ID hoặc phụ đề',contentEditable:false};
test('native fill accepts Vietnamese in a search input without a compose lease, but not an ordinary input, host tab or unauthorized task',async()=>{
 const build=(opts,meta)=>{
  const f=fixture({lease:false,...opts});f.service.selectors.get('s').meta=meta;
  f.service.issue=async(id,type,payload)=>{f.sent.push({id,type,payload});
   if(type==='real_target')return {ok:true,result:{ok:true,planId:'cocsel-'+'a'.repeat(24),url,rect:{left:10,top:20,width:100,height:30},point:{x:60,y:35},controls:[meta]}};
   return {ok:true,result:{ok:true,keysSent:caption.length,after:{tag:'input',value:opts.mismatch?'':caption,innerText:''}}};};
  return f;
 };
 const f=build({},searchMeta),r=await f.service.fill('s',caption,'task-native','native');
 assert.equal(r.strategy,'search-input-native-v1');assert.equal(r.actual,caption);
 assert.equal(f.sent[1].payload.insertText,caption);assert.equal(f.sent[1].payload.searchInput,true);
 for(const [opts,meta] of [[{},{...searchMeta,name:'Viết bình luận'}],[{agent:false},searchMeta],[{authorized:false},searchMeta]]){
  const q=build(opts,meta);await assert.rejects(q.service.fill('s',caption,'task-native','native'));assert.equal(q.sent.length,0);
 }
 await assert.rejects(build({mismatch:true},searchMeta).service.fill('s',caption,'task-native','native'),/native_text_mismatch/);
});
test('native CDP search insertion replaces the old query once, tolerates a query-string change and rejects other fields',async()=>{
 for(const mode of ['empty','replace','query','navigated','textarea','password','sensitive','ignored']){
  const calls=[];let value=mode==='replace'?'cũ':'',selected=false,current=url;
  const chrome={tabs:{get:async()=>({id:7,url:current,discarded:false,windowId:77}),sendMessage:async(_id,m)=>({id:m.command.id,ok:true,result:{ok:true}})},debugger:{sendCommand:async(_t,method,args)=>{
    calls.push([method,args]);
    if(method==='Runtime.evaluate'){
      if(args.expression.includes('.select()')&&!args.expression.includes('function')){selected=true;return {result:{}};}
      return {result:{value:{tag:mode==='textarea'?'textarea':'input',type:mode==='password'?'password':'text',contentEditable:false,innerText:'',value,redacted:mode==='sensitive'}}};
    }
    if(method==='Input.insertText'){
      if(mode!=='ignored')value=selected?args.text:value+args.text;
      if(mode==='query')current=url+'?q=1';
      if(mode==='navigated')current='https://example.test/other';
    }
    return {};
  }}};
  const context=vm.createContext({URL,chrome,protectTab:async()=>async()=>{},sleep:async()=>{},getAgentWindow:async()=>({id:77}),isOwnedAgentTab:()=>true,ensureAgentVisibleIfOwned:async()=>{},sharedDebuggerAttach:async()=>true,sharedDebuggerDetach:async()=>{},visibilityHolds:new Map()});
  const run=vm.runInContext(source+'\nexecuteRealKeys',context);
  const r=await run({id:'cmd',expiresAt:Date.now()+60000,payload:{expectedUrl:url,planId:'plan',insertText:caption,searchInput:true,point:{x:35,y:20}}},7);
  assert.equal(r.ok,['empty','replace','query'].includes(mode),mode);
  assert.equal(calls.filter(x=>x[0]==='Input.insertText').length,['textarea','password','sensitive'].includes(mode)?0:1,mode);
  if(r.ok)assert.equal(r.after.value,caption);
 }
});
