import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { registerBrowserTools } from '../dist/mcp-registries/browser-tools.js';
import { CocCocBridgeService } from '../dist/coc-coc-bridge.js';

const source = readFileSync(new URL('../browser-extension/chat-health/dom-bridge.js',import.meta.url),'utf8');
const article = ['🌿 Bếp chữ L hay chữ U?','Bếp dài 3m','Gỗ sáng, căn hộ phố','🔥 Chọn theo diện tích','Phương án A','Phương án B','(Ảnh minh họa)','','#tubep #tubepchuL #tubepchuU #noithatnhatminh #dongtutheoyeucau #noithathanoi #nhapho'].join('\n');

// A minimal DOM that implements selection, execCommand, and the Lexical-style
// paste handler via real message dispatch. No code paths are replaced in dom-bridge.
function fixture({initial='',behavior='paste',failClear=false,menuRole=null,closeAfter=1,draft=false,stallClear=false}={}) {
  const counts={paste:0,delete:0,insertText:0,escape:0,activeEscape:0,menuKeydowns:0,backspaceDown:0,backspaceUp:0,modelPastes:0};
  // Draft-style independent model and deterministic virtual clock. Editor events
  // update state now, but React renders it into the DOM only 300ms later.
  let model=initial,clock=0,renderAt=null;
  function scheduleRender(){renderAt=clock+300;}
  function advance(ms){
    clock+=ms;
    if(renderAt!==null&&clock>=renderAt){
      renderAt=null;set(model);openSuggestions(model);
    }
  }
  const listbox={offsetParent:null}, option={offsetParent:null};
  const menu=menuRole==='option'?option:listbox;
  const menuFocus={
    dispatchEvent(event){
      if(event.key!=='Escape')return true;
      counts.activeEscape++;
      if(event.type==='keydown'&&event.keyCode===27&&event.which===27){
        counts.menuKeydowns++;
        if(counts.menuKeydowns>=closeAfter){menu.offsetParent=null;doc.activeElement=editor;}
      }
      return true;
    }
  };
  function openSuggestions(value){
    if(menuRole&&value.includes('#')){menu.offsetParent={};doc.activeElement=menuFocus;}
  }
  const textNode=value=>({nodeType:3,nodeValue:value});
  const paragraph=value=>({nodeType:1,tagName:'P',childNodes:value?[textNode(value)]:[{nodeType:1,tagName:'BR',childNodes:[]}]});
  const set=value=>{editor.childNodes=value.split('\n').map(paragraph);};
  const get=()=>editor.childNodes.map(p=>p.childNodes.map(n=>n.nodeValue??'').join('')).join('\n');
  class FakeEvent {
    constructor(type,opts={}){this.type=type;Object.assign(this,opts);}
    preventDefault(){this.defaultPrevented=true;}
  }
  class FakeTransfer {
    data=new Map();
    setData(type,value){this.data.set(type,value);}
    getData(type){return this.data.get(type)??'';}
  }
  let selection,listener,sequence=0;
  const view={KeyboardEvent:FakeEvent,ClipboardEvent:FakeEvent,DataTransfer:FakeTransfer,addEventListener(){}};
  const doc={
    defaultView:view,documentElement:{dataset:{},scrollHeight:550},title:'Mock Lexical',
    visibilityState:'visible',readyState:'complete',hasFocus:()=>true,addEventListener(){},
    querySelectorAll:selector=>selector.includes('[role="listbox"]')?[listbox,option]:[editor],createRange:()=>({selectNodeContents(el){this.target=el;},collapse(){this.collapsed=true;}}),
    getSelection:()=>({removeAllRanges(){selection=null;},addRange(range){selection=range;}}),
    execCommand(cmd,_ui,value){
      assert.equal(selection?.target,editor);
      if(cmd==='delete'){counts.delete++;assert.equal(selection.collapsed,undefined);if(!failClear){set('');if(draft)scheduleRender();}return !failClear;}
      if(cmd==='insertText'){counts.insertText++;set(selection.collapsed?get()+value:value);openSuggestions(value);if(draft)scheduleRender();return true;}
      throw new Error('Unexpected command '+cmd);
    }
  };
  const editor={
    nodeType:1,tagName:'DIV',isConnected:true,isContentEditable:true,ownerDocument:doc,childNodes:[],
    get innerText(){return get();},get textContent(){return get();},set textContent(value){set(value);},
    getAttribute:attr=>attr==='role'?'textbox':null,hasAttribute:()=>false,
    getBoundingClientRect:()=>({x:0,y:0,width:400,height:200}),
    focus(){doc.activeElement=this;},querySelectorAll:()=>[],
    dispatchEvent(event){
      if(event.key==='Escape'){counts.escape++;assert.equal(event.keyCode,27);assert.equal(event.which,27);}
      if(event.key==='Backspace'){
        assert.equal(event.keyCode,8);assert.equal(event.which,8);
        if(event.type==='keyup')counts.backspaceUp++;
        if(event.type==='keydown'){
          counts.backspaceDown++;
          assert.equal(selection.target,editor);assert.equal(selection.collapsed,undefined);
          if(draft){event.preventDefault();if(!stallClear){model='';scheduleRender();}}
        }
      }
      if(event.type==='paste'){
        counts.paste++;
        assert.equal(event.bubbles,true);assert.equal(event.cancelable,true);
        const value=event.clipboardData.getData('text/plain');
        if(behavior!=='ignore'){
          if(behavior!=='uncancelled-change')event.preventDefault();
          assert.equal(selection.target,editor);assert.equal(selection.collapsed,true);
          if(behavior!=='handled-stalled'){
            if(draft){model+=value;counts.modelPastes++;scheduleRender();}
            else {set(get()+value+(behavior==='corrupt'?'!':''));openSuggestions(value);}
          }
        }
      }
      return !event.defaultPrevented;
    }
  };
  set(initial);
  vm.runInNewContext(source,{
    window:view,document:doc,location:{hostname:'example.test',href:'https://example.test/',port:''},
    crypto:webcrypto,getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'}),
    innerWidth:569,innerHeight:550,scrollX:0,scrollY:0,
    Event:FakeEvent,InputEvent:FakeEvent,KeyboardEvent:FakeEvent,
    chrome:{runtime:{id:'mock',onMessage:{addListener(fn){listener=fn;}}}},
    setTimeout:(fn,ms)=>{queueMicrotask(()=>{advance(ms);fn();});},setInterval:()=>0,
  });
  const command=(type,payload)=>new Promise(resolve=>{
    assert.equal(listener({type:'NHD_COC_COC_DOM_EXEC',command:{id:'test-'+(++sequence),type,payload}},{id:'mock'},resolve),true);
  });
  const edit=async(text,mode,clear_first,type='edit_text')=>{
    const inspected=await command('inspect',{});
    assert.equal(inspected.ok,true);
    return command(type,{selectorId:inspected.result.controls[0].selectorId,text,mode,clear_first});
  };
  return {edit,counts,get,getModel:()=>model,isMenuVisible:()=>menu.offsetParent!==null};
}

test('whole 9-line emoji/hashtag article matches via one clipboard event',async()=>{
  const f=fixture();
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,true);assert.equal(r.result.verified,true);
  assert.equal(r.result.expected,article);assert.equal(r.result.actual,article);
  assert.equal(r.result.firstDiffIndex,null);assert.equal(r.result.pasteMethod,'clipboard-event');
  assert.equal(r.result.suggestionsClosed,true);assert.equal(r.result.editorHandledPaste,true);
  assert.equal(r.result.strategy,'contenteditable-paste-v1');assert.equal(f.counts.paste,1);
  assert.equal(f.counts.insertText,0);assert.equal(f.counts.escape,4);assert.equal(f.get(),article);
});
test('fill paste clears old words first; empty paste clears without inserting',async()=>{
  const f=fixture({initial:'old draft'});
  const r=await f.edit(article,'paste',undefined,'fill');
  assert.equal(r.ok,true);assert.equal(f.get(),article);assert.equal(f.counts.delete,1);
  assert.equal(r.result.clearMethod,'exec-delete');assert.equal(f.counts.backspaceDown,1);
  const clear=await f.edit('','paste');
  assert.equal(clear.ok,true);assert.equal(clear.result.actual,'');assert.equal(clear.result.verified,true);
  assert.equal(f.counts.paste,1);assert.equal(f.counts.insertText,0);assert.equal(f.get(),'');
});
test('ignored ClipboardEvent falls back once to insertText',async()=>{
  const f=fixture({initial:'old',behavior:'ignore'});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,true);assert.equal(r.result.actual,article);
  assert.equal(r.result.pasteMethod,'insert-text');assert.equal(r.result.editorHandledPaste,false);assert.equal(f.counts.paste,1);assert.equal(f.counts.insertText,1);
});
test('Draft clears EditorState by Backspace and awaits 300ms renders for a one-shot handled paste',async()=>{
  const f=fixture({initial:'old model text',draft:true});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,true);assert.equal(r.result.verified,true);
  assert.equal(r.result.clearMethod,'backspace-key');assert.equal(r.result.editorHandledPaste,true);
  assert.equal(r.result.pasteMethod,'clipboard-event');
  assert.equal(f.getModel(),article);assert.equal(f.get(),article);assert.equal(r.result.actual,article);
  assert.equal(f.counts.backspaceDown,1);assert.equal(f.counts.backspaceUp,1);assert.equal(f.counts.delete,0);
  assert.equal(f.counts.paste,1);assert.equal(f.counts.modelPastes,1);assert.equal(f.counts.insertText,0);
});
test('prevented paste that never renders fails without fallback or replay',async()=>{
  const f=fixture({behavior:'handled-stalled'});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,false);assert.match(r.error,/paste_mismatch/);assert.equal(r.result.verified,false);
  assert.equal(r.result.editorHandledPaste,true);assert.equal(r.result.pasteMethod,'clipboard-event');
  assert.equal(f.counts.paste,1);assert.equal(f.counts.insertText,0);
});
test('consumed Backspace that does not clear model fails closed without DOM-only deletion',async()=>{
  const f=fixture({initial:'old model text',draft:true,stallClear:true});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,false);assert.equal(r.error,'clear_failed');assert.equal(r.result.clearMethod,'backspace-key');
  assert.equal(f.getModel(),'old model text');assert.equal(f.get(),'old model text');
  assert.equal(f.counts.backspaceDown,1);assert.equal(f.counts.delete,0);assert.equal(f.counts.paste,0);
});
test('uncancelled paste that changes DOM does not invoke fallback',async()=>{
  const f=fixture({behavior:'uncancelled-change'});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,true);assert.equal(r.result.editorHandledPaste,false);
  assert.equal(r.result.pasteMethod,'clipboard-event');assert.equal(f.get(),article);
  assert.equal(f.counts.paste,1);assert.equal(f.counts.insertText,0);
});
test('hashtag listbox closes with keyCode/which 27 sent to the different active element, including bounded retry',async()=>{
  const f=fixture({behavior:'ignore',menuRole:'listbox',closeAfter:2});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,true);assert.equal(r.result.verified,true);
  assert.equal(r.result.pasteMethod,'insert-text');assert.equal(r.result.suggestionsClosed,true);
  assert.equal(f.isMenuVisible(),false);assert.equal(f.get(),article);assert.equal(r.result.actual,article);
  assert.equal(f.counts.menuKeydowns,2);assert.equal(f.counts.activeEscape,4);
  assert.equal(f.counts.paste,1);assert.equal(f.counts.insertText,1);
});
test('persistent visible option is reported without failing or replaying the verified paste',async()=>{
  const f=fixture({menuRole:'option',closeAfter:Infinity});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,true);assert.equal(r.result.verified,true);assert.equal(r.result.suggestionsClosed,false);
  assert.equal(f.isMenuVisible(),true);assert.equal(f.get(),article);
  assert.equal(f.counts.menuKeydowns,4);assert.equal(f.counts.activeEscape,8);
  assert.equal(f.counts.paste,1);assert.equal(f.counts.insertText,0);
});
test('corrupted text fails, reports diff, and is not replayed',async()=>{
  const f=fixture({behavior:'corrupt'});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,false);assert.match(r.error,/paste_mismatch/);assert.equal(r.result.verified,false);
  assert.equal(r.result.firstDiffIndex,article.length);assert.equal(r.result.actual,article+'!');
  assert.ok(r.result.diff.actual.endsWith('!'));assert.equal(f.counts.paste,1);assert.equal(f.counts.insertText,0);
});
test('clear failure tries Backspace then exec-delete once and refuses to paste',async()=>{
  const f=fixture({initial:'old',failClear:true});
  const r=await f.edit(article,'paste');
  assert.equal(r.ok,false);assert.equal(r.error,'clear_failed');assert.equal(f.counts.backspaceDown,1);assert.equal(f.counts.delete,1);
  assert.equal(f.counts.paste,0);assert.equal(f.counts.insertText,0);
});
test('default replace remains the previous one-shot semantic edit',async()=>{
  const f=fixture({initial:'old'});
  const r=await f.edit('new 🌿');
  assert.equal(r.ok,true);assert.equal(r.result.verified,true);
  assert.equal(r.result.strategy,'contenteditable-semantic-v2');assert.equal(f.get(),'new 🌿');
  assert.equal(f.counts.paste,0);assert.equal(f.counts.insertText,1);
});
test('paste normalization and clear_first=false append',async()=>{
  const f=fixture({initial:'before '});
  const r=await f.edit('🌿\r\nline\u00a0  \r\n\r\n\r\nlast','paste',false);
  assert.equal(r.ok,true);assert.equal(r.result.actual,'before 🌿\nline\n\nlast');assert.equal(f.counts.delete,0);
});
test('both registered tool schemas accept 5000 and reject 5001; DOM preserves 5000 units',async()=>{
  const schemas=new Map(), calls=[];
  const bridge={fill:(...args)=>{calls.push(args);return {ok:true};},editText:(...args)=>{calls.push(args);return {ok:true};}};
  registerBrowserTools({server:{registerTool(name,config,fn){schemas.set(name,{config,fn});}},runtime:{cocCocBridge:bridge}});
  for(const tool of ['coc_coc_fill','coc_coc_edit_text']){
    const {config,fn}=schemas.get(tool);const schema=config.inputSchema;
    assert.equal(schema.text.safeParse('x'.repeat(5000)).success,true);
    assert.equal(schema.text.safeParse('x'.repeat(5001)).success,false);
    assert.equal(schema.text.safeParse('').success,true);
    assert.equal(schema.mode.safeParse('paste').success,true);
    assert.equal(schema.mode.safeParse('replace').success,true);
    assert.equal(schema.mode.safeParse('invalid').success,false);
    assert.equal(schema.clear_first.safeParse(false).success,true);
    await fn({selector_id:'test',text:'🌿',task_run_id:'task',mode:'paste',clear_first:false});
    assert.deepEqual(calls.at(-1),['test','🌿','task','paste',false]);
  }
  const f=fixture();const value='x'.repeat(4998)+'🔥';
  const r=await f.edit(value,'paste');assert.equal(r.ok,true);assert.equal(r.result.actual,value);
});
test('server throws paste_mismatch, audits metadata only, releases guard and never replays',async()=>{
  const audits=[],issued=[];
  const service=new CocCocBridgeService({audit:(...args)=>audits.push(args)});
  service.resolveSelector=()=>({tabId:1,meta:{type:'',name:'Composer',text:'',tag:'div',role:'textbox',contentEditable:true}});
  service.checkTabComposeCapabilityIfApplicable=()=>null;
  let releases=0;
  service.guardTabMutation=()=>({releaseEphemeral(){releases++;}});
  service.issue=async(...args)=>{
    issued.push(args);
    return {ok:false,error:'paste_mismatch: firstDiffIndex=1',result:{verified:false,pasteMethod:'clipboard-event',strategy:'contenteditable-paste-v1'}};
  };
  for(const method of ['fill','editText']){
    await assert.rejects(service[method]('id','private article',undefined,'paste'),/paste_mismatch/);
    assert.equal(audits.at(-1)[2].mode,'paste');
    assert.equal(audits.at(-1)[2].pasteMethod,'clipboard-event');
    assert.equal(audits.at(-1)[2].verified,false);
    assert.ok(!JSON.stringify(audits.at(-1)).includes('private article'));
    assert.deepEqual(issued.at(-1)[2],{selectorId:'id',text:'private article',mode:'paste',clear_first:true});
  }
  assert.equal(issued.length,2);assert.equal(releases,2);
});
