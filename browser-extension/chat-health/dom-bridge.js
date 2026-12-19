(() => {
  // Retain the legacy pulse protocol version; the script revision is separate.
  const BRIDGE_VERSION = '0.4.1';
  const SCRIPT_VERSION = '0.4.22';
  if ((location.hostname === '127.0.0.1' || location.hostname === 'localhost') && location.port === '39100') return;
  const root = document.documentElement;
  if (!root || globalThis.__nhdCocCocDomBridgeVersion === SCRIPT_VERSION) return;
  globalThis.__nhdCocCocDomBridgeVersion = SCRIPT_VERSION;
  root.dataset.nhdCocCocDomBridgeVersion = SCRIPT_VERSION;
  const PULSE_MS = 600, SELECTOR_TTL_MS = 5 * 60 * 1000;
  const selectors = new Map(); let pulseInFlight = false;
  const safeText = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function openRoots() {
    const roots = [document], docs = [document];
    for (let cursor = 0; cursor < roots.length; cursor += 1) {
      const current = roots[cursor]; let nodes = [];
      try { nodes = [...current.querySelectorAll('*')]; } catch {}
      for (const node of nodes) {
        if (node.shadowRoot && !roots.includes(node.shadowRoot)) roots.push(node.shadowRoot);
        if (String(node.tagName || '').toLowerCase() === 'iframe') {
          try { const doc = node.contentDocument; if (doc && !docs.includes(doc)) { docs.push(doc); roots.push(doc); } } catch {}
        }
      }
    }
    return { roots, docs };
  }
  function deepQueryAll(selector) { const seen = new Set(), found = []; for (const current of openRoots().roots) { let nodes=[]; try { nodes=[...current.querySelectorAll(selector)]; } catch {} for (const node of nodes) if (!seen.has(node)) { seen.add(node); found.push(node); } } return found; }
  // v0.4.17: a background tab in a minimized/hidden window has a 0x0 viewport, so block-level controls
  // (ng-zorro nz-select, ng-select, ...) lay out with width 0 and were dropped as invisible; only inputs
  // with an intrinsic width survived. With a collapsed viewport, a rendered element (it has client rects
  // and no hidden ancestor) counts as visible.
  function viewportCollapsed() { try { return (window.innerWidth||0)<2 || (window.innerHeight||0)<2; } catch { return false; } }
  function visible(el) { try { const style=getComputedStyle(el); if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity||1)<=0)return false; const rect=el.getBoundingClientRect(); if(rect.width>0&&rect.height>0)return true; if(!viewportCollapsed()||!el.getClientRects().length)return false; for(let n=el.parentElement;n&&n!==document.body;n=n.parentElement){ const ps=getComputedStyle(n); if(ps.display==='none'||ps.visibility==='hidden'||Number(ps.opacity||1)<=0&&!/cdk-overlay|ant-select-dropdown|dropdown/i.test(String(n.className||'')))return false; } return true; } catch { return false; } }
  // v0.4.13: frames. The top frame is the only one the harness talks to; a frame from another
  // origin answers through the background (frameId), and its selector ids carry that frame: cocsel-f<id>-.
  const IS_TOP = (() => { try { return !window.top || window === window.top; } catch { return true; } })();
  const canRelay = () => IS_TOP && typeof chrome?.runtime?.sendMessage === 'function';
  const FRAME_SELECTOR = /^cocsel-f(\d+)-/;
  const FRAME_ROUTED = new Set(['click','fill','edit_text','select','focus','hover','press','scroll']);
  let selectorPrefix = 'cocsel-';
  // A frame its parent can open (same origin) is already read by that parent.
  function reachableFromParent() { try { return Boolean(window.frameElement); } catch { return false; } }
  function withTimeout(promise, ms, fallback) { return Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(fallback), ms))]); }
  async function frameRelay(command, frameId) {
    const response = await chrome.runtime.sendMessage({ type:'NHD_COC_COC_FRAME_EXEC', command, ...(frameId==null ? { all:true } : { frameId }) });
    if (!response?.ok) throw new Error(response?.error || 'frame_relay_failed');
    return Array.isArray(response.results) ? response.results : [];
  }
  async function inspectAll(payload={}) {
    const local=inspect(payload);
    if(!canRelay()||payload.frames===false)return local;
    let results=[]; try { results=await withTimeout(frameRelay({id:'fi-'+randomSelectorId(),type:'inspect',payload:{query:payload.query,limit:payload.limit}}),4000,[]); } catch { return local; }
    const limit=Math.max(1,Math.min(Number(payload.limit||200),500)), frames=[], inFrames=[];
    for(const r of results){ const v=r?.value; if(!v?.ok||!v.result||v.result.skip)continue; const controls=Array.isArray(v.result.controls)?v.result.controls:[]; frames.push({frameId:r.frameId,url:safeText(r.url,300),controls:controls.length,total:Number(v.result.total||0)}); for(const c of controls)inFrames.push({...c,frame:r.frameId}); local.total+=Number(v.result.total||0); }
    if(!frames.length)return local;
    // Keep room for frame controls even when the page itself fills the limit.
    const fromFrames=inFrames.slice(0,Math.max(Math.ceil(limit/2),limit-local.controls.length));
    const keep=Math.max(0,limit-fromFrames.length);
    if(local.controls.length>keep||inFrames.length>fromFrames.length)local.truncated=true;
    local.controls=[...local.controls.slice(0,keep),...fromFrames];
    local.frames=frames;
    return local;
  }
  async function frameTextChunks() {
    if(!canRelay())return [];
    let results=[]; try { results=await withTimeout(frameRelay({id:'ft-'+randomSelectorId(),type:'frame_text',payload:{}}),4000,[]); } catch { return []; }
    return results.filter(r=>r?.value?.ok&&r.value.result?.text).map(r=>`[khung ${r.frameId}: ${safeText(r.url,200)}]\n${r.value.result.text}`);
  }
  function randomSelectorId() { const bytes=new Uint8Array(12); crypto.getRandomValues(bytes); return selectorPrefix+[...bytes].map(v=>v.toString(16).padStart(2,'0')).join(''); }
  function pruneSelectors() { const now=Date.now(); for (const [key,item] of selectors) if (item.expiresAt<now || !item.element?.isConnected) selectors.delete(key); }
  function controlMeta(el, selectorId) {
    const rect=el.getBoundingClientRect(), tag=String(el.tagName||'').toLowerCase(), type=String(('type' in el ? el.type : el.getAttribute?.('type'))||'').toLowerCase(), role=safeText(el.getAttribute?.('role'),100), name=safeText(el.getAttribute?.('aria-label')||el.getAttribute?.('alt')||el.getAttribute?.('title')||el.getAttribute?.('name')||el.getAttribute?.('placeholder'),300), text=safeText(el.innerText||el.textContent,500), href=safeText(el.href||'',5000);
    const sensitive=type==='password'||type==='file'||/\b(password|passcode|otp|cvv|cvc|card|bank|routing|secret|token)\b/i.test(`${name} ${text}`); const value=sensitive?'':safeText(('value' in el ? el.value : ''),500);
    const custom=isCustomSelect(el), picker=!custom&&tag==='input'&&datePickerOf(el), toggle=(type==='checkbox'||type==='radio')?toggleWrapper(el):null;
    return { selectorId,tag,role:custom&&!role?'combobox':role,name:(custom||picker)?(fieldLabel(el,false)||name):(toggle&&!name?safeText(toggle.innerText||toggle.textContent,300):name),text,type:custom&&!type?'custom-select':(picker&&(!type||type==='text')?'date-picker':type),href,value:custom?displayedChoice(el):((type==='checkbox'||type==='radio')?(el.checked?'checked':'unchecked'):value),disabled:Boolean(el.disabled||el.getAttribute?.('aria-disabled')==='true'||(custom&&customDisabled(el))),formAssociated:Boolean('form' in el&&el.form),download:Boolean(el.hasAttribute?.('download')),contentEditable:Boolean(el.isContentEditable),bounds:{x:rect.x,y:rect.y,width:rect.width,height:rect.height} };
  }

  // v0.4.18: VNPT Invoice uses an ng-zorro fork (vnpt-select / .oneui-select-*), added to the lists below.
  // v0.4.12: custom dropdowns (ng-zorro/AntD/ng-select/Material/Select2/Kendo/Element/PrimeNG), date pickers,
  // and toasts that vanish before anyone reads them.
  const fold = value => String(value||'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/\s+/g,' ').trim();
  const CUSTOM_SELECT_ROOTS = 'nz-select,.ant-select,vnpt-select,.oneui-select,ng-select,.ng-select,mat-select,.mat-mdc-select,.mat-select,.select2-container,.k-dropdown,.k-dropdownlist,.k-combobox,.el-select,.v-select,.p-dropdown,.p-select,.choices';
  const CUSTOM_SELECT_TRIGGER = '.ant-select-selector,.oneui-select-selector,.ng-select-container,.mat-mdc-select-trigger,.mat-select-trigger,.select2-selection,.k-input-inner,.k-input,.el-select__wrapper,.el-input__inner,.p-dropdown-label,.p-select-label,.vs__dropdown-toggle,.choices__inner';
  const SELECTED_ITEM = '.ant-select-selection-item,.oneui-select-selection-item,.ng-value,.mat-mdc-select-value-text,.mat-select-value-text,.select2-selection__rendered,.k-input-value-text,.el-select__selected-item,.el-select__placeholder:not(.is-transparent),.p-dropdown-label:not(.p-placeholder),.p-select-label:not(.p-placeholder),.vs__selected,.choices__item--selectable';
  const OPTION_SELECTOR = '[role="option"],.ant-select-item-option,nz-option-item,.oneui-select-item-option,vnpt-option-item,.ng-option,mat-option,.mat-mdc-option,.select2-results__option,.k-list-item,.el-select-dropdown__item,.p-dropdown-item,.p-select-option,.choices__item--choice,.vs__dropdown-option';
  const DATE_ROOTS = '.ant-picker,nz-date-picker,nz-range-picker,nz-time-picker,nz-month-picker,nz-year-picker,.k-datepicker,.k-dateinput,.k-datetimepicker,.el-date-editor,.react-datepicker__input-container,.p-calendar,.p-datepicker,.mat-datepicker-input,[class*="datepicker"],[class*="date-picker"]';
  const TOAST_SELECTOR = '.ant-message-notice,.ant-notification-notice,.ngx-toastr,.toast,.toast-message,#toast-container>div,[role="alert"],[role="status"],[aria-live="assertive"],.el-message,.el-notification,.swal2-popup,.Toastify__toast,.mat-mdc-snack-bar-container,.mat-snack-bar-container,.p-toast-message,.notyf__toast,.noty_bar,.iziToast,.jq-toast-single,.k-notification';
  const FORM_ERROR_SELECTOR = '.ant-form-item-explain-error,.invalid-feedback,.mat-mdc-form-field-error,.mat-error,.el-form-item__error,.field-validation-error,.p-error,.error-message,.text-danger,[class*="error-msg"]';
  const INVALID_SELECTOR = 'input.ng-invalid.ng-touched,input.ng-invalid.ng-dirty,textarea.ng-invalid.ng-touched,select.ng-invalid.ng-touched,nz-select.ng-invalid.ng-touched,nz-date-picker.ng-invalid.ng-touched,ng-select.ng-invalid.ng-touched,.ant-select-status-error,.ant-picker-status-error,.ant-input-status-error,.ant-form-item-has-error input,[aria-invalid="true"],.is-invalid';
  function customSelectRoot(el) { try { return el?.closest?.(CUSTOM_SELECT_ROOTS) || null; } catch { return null; } }
  function isCustomSelect(el) { try { return Boolean(el?.matches?.(CUSTOM_SELECT_ROOTS)) && !el.matches('.select2-container--open .select2-dropdown'); } catch { return false; } }
  function customDisabled(el) { return /(^|\s)[\w-]*(?:select|dropdown|picker)[\w-]*-?disabled(\s|$)|(^|\s)(?:is-)?disabled(\s|$)/i.test(String(el.className?.baseVal ?? el.className ?? '')) || el.getAttribute?.('aria-disabled')==='true' || el.hasAttribute?.('disabled'); }
  function displayedChoice(root) { try { const items=[...root.querySelectorAll(SELECTED_ITEM)].filter(visible); return safeText(items.map(item=>item.getAttribute('title')||item.innerText||item.textContent).join(', '),300); } catch { return ''; } }
  function datePickerOf(el) {
    if (String(el?.tagName||'').toLowerCase()!=='input' || ['date','time','datetime-local','month','week','checkbox','radio','hidden'].includes(String(el.type||'').toLowerCase())) return null;
    try { return el.closest(DATE_ROOTS) || (el.matches('[matdatepicker],[bsdatepicker],[ngbdatepicker],[data-provide="datepicker"],.flatpickr-input,.hasDatepicker') ? el : null); } catch { return null; }
  }
  function mouseSeq(el, types) { const r=el.getBoundingClientRect(),x=r.left+Math.min(r.width/2,Math.max(4,r.width-12)),y=r.top+r.height/2; for (const type of types) { try { const init={bubbles:true,cancelable:true,composed:true,view:window,clientX:x,clientY:y,button:0,buttons:/down/.test(type)?1:0}; el.dispatchEvent(type.startsWith('pointer')?new PointerEvent(type,{...init,pointerId:1,pointerType:'mouse',isPrimary:true}):new MouseEvent(type,init)); } catch {} } }
  function keySeq(el, key, types=['keydown','keypress','keyup']) { const code={Enter:13,Escape:27,ArrowDown:40,Tab:9}[key]; for (const type of types) { try { const ev=new KeyboardEvent(type,{key,code:key.length===1?undefined:key,bubbles:true,cancelable:true,composed:true}); if(code){Object.defineProperty(ev,'keyCode',{get:()=>code});Object.defineProperty(ev,'which',{get:()=>code});} el.dispatchEvent(ev); } catch {} } }
  function setNativeValue(el, value) { const proto=Object.getPrototypeOf(el),descriptor=Object.getOwnPropertyDescriptor(proto,'value'); if(descriptor?.set)descriptor.set.call(el,value); else el.value=value; }
  function optionText(o) { return safeText(o.getAttribute?.('title')||o.innerText||o.textContent,300); }
  function optionDisabled(o) { return o.getAttribute?.('aria-disabled')==='true' || /(^|\s)[\w-]*(?:option|item)[\w-]*-?disabled(\s|$)|(^|\s)(?:is-)?disabled(\s|$)/i.test(String(o.className||'')); }
  function openOptions(root) {
    const own=root?[...root.querySelectorAll(OPTION_SELECTOR)].filter(o=>visible(o)&&!o.closest(CUSTOM_SELECT_TRIGGER+','+SELECTED_ITEM)&&o.tagName!=='OPTION'):[];
    if (own.length) return own;
    const ids=[root,...(root?.querySelectorAll?.('[aria-controls],[aria-owns]')||[])].flatMap(n=>[n?.getAttribute?.('aria-controls'),n?.getAttribute?.('aria-owns')]).filter(Boolean).flatMap(v=>v.split(/\s+/));
    const scoped=ids.map(id=>document.getElementById(id)).filter(Boolean).flatMap(scope=>[...scope.querySelectorAll(OPTION_SELECTOR)]).filter(visible);
    if (scoped.length) return scoped;
    return deepQueryAll(OPTION_SELECTOR).filter(o=>visible(o)&&o.tagName!=='OPTION');
  }
  // Another dropdown may still be open: only options that appeared after this one opened count.
  function freshOptions(root, before) { const all=openOptions(root); const fresh=before?all.filter(o=>!before.has(o)):all; return fresh.length?fresh:(before&&isOpen(root)?all:[]); }
  async function waitOptions(root, ms, before) { const until=Date.now()+ms; for(;;){ const found=freshOptions(root,before); if(found.length||Date.now()>=until)return found; await sleep(80); } }
  function isOpen(root) { try { return /(^|\s)[\w-]*(?:select|dropdown)[\w-]*-(?:open|opened)(\s|$)/i.test(String(root.className||'')) || root.getAttribute('aria-expanded')==='true' || Boolean(root.querySelector('[aria-expanded="true"]')); } catch { return false; } }
  function closeDropdown(root, input, trigger) { keySeq(input||trigger,'Escape',['keydown','keyup']); if(isOpen(root)||openOptions(root).length)mouseSeq(document.body,['pointerdown','mousedown','pointerup','mouseup','click']); }
  function matchOption(options, wanted) {
    const w=fold(wanted); const live=options.filter(o=>!optionDisabled(o));
    const exact=live.filter(o=>fold(optionText(o))===w); if(exact.length)return {match:exact[0]};
    const starts=live.filter(o=>fold(optionText(o)).startsWith(w)); if(starts.length===1)return {match:starts[0]};
    const part=live.filter(o=>fold(optionText(o)).includes(w)); if(part.length===1)return {match:part[0]};
    if(starts.length>1||part.length>1)return {ambiguous:(starts.length>1?starts:part).map(optionText).slice(0,20)};
    return {};
  }
  async function chooseCustom(payload, root) {
    const wanted=String(payload.value??'').trim(); if(!wanted)throw new Error('select needs value: the option text to choose.');
    if(customDisabled(root))throw new Error('control_disabled: this dropdown is disabled.');
    const trigger=root.querySelector(CUSTOM_SELECT_TRIGGER)||root;
    root.scrollIntoView?.({block:'center',inline:'center',behavior:'instant'});
    const before=new Set(openOptions(null));
    let options=isOpen(root)?openOptions(root):[];
    if(!options.length){ mouseSeq(trigger,['pointerdown','mousedown']); options=await waitOptions(root,250,before); mouseSeq(trigger,['pointerup','mouseup']); }
    if(!options.length){ mouseSeq(trigger,['click']); options=await waitOptions(root,700,before); }
    const input=root.querySelector('input:not([type="hidden"])');
    if(!options.length){ (input||trigger).focus?.(); keySeq(input||trigger,'ArrowDown',['keydown','keyup']); options=await waitOptions(root,700,before); }
    if(!options.length){
      // v0.4.20: an open list with no options (ng-zorro/oneui "Trống", ng-select "No items found") is not a click failure.
      const empty=deepQueryAll('.ant-select-item-empty,.oneui-select-item-empty,nz-embed-empty,vnpt-embed-empty,.ng-dropdown-panel .ng-option-disabled,.select2-results__message,.el-select-dropdown__empty,.p-dropdown-empty-message,.k-nodata,.vs__no-options').find(visible);
      if(empty||isOpen(root)){ closeDropdown(root,input,trigger); throw new Error('dropdown_empty: the list opened but has no options'+(empty?' ("'+safeText(empty.innerText,80)+'")':'')+'; the site has nothing to choose here yet.'); }
      throw new Error('dropdown_not_opened: the list did not open; inspect again and retry once, or ask the user.');
    }
    let found=matchOption(options,wanted); const initialTexts=options.map(optionText).filter(Boolean);
    if(!found.match&&!found.ambiguous&&input&&!input.readOnly&&visible(input)!==false){ input.focus?.(); setNativeValue(input,wanted); try{input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:wanted}));}catch{input.dispatchEvent(new Event('input',{bubbles:true}));} await sleep(450); options=freshOptions(root,before); found=matchOption(options,wanted); }
    if(!found.match&&!found.ambiguous&&options.length){
      // Virtual lists render only what is on screen: scroll the list and look again.
      let box=null; for(let n=options[0].parentElement;n&&n!==document.body;n=n.parentElement){ if(n.scrollHeight-n.clientHeight>2&&/auto|scroll|overlay/.test(getComputedStyle(n).overflowY)){box=n;break;} }
      const seen=new Set(options.map(optionText));
      for(let i=0;box&&i<30&&!found.match&&!found.ambiguous;i+=1){ const top=box.scrollTop; box.scrollTop=top+Math.max(80,box.clientHeight-20); box.dispatchEvent(new Event('scroll',{bubbles:true})); await sleep(90); options=freshOptions(root,before); options.forEach(o=>seen.add(optionText(o))); found=matchOption(options,wanted); if(box.scrollTop===top)break; }
      if(!found.match&&!found.ambiguous)options=[...seen].map(text=>({text}));
    }
    if(!found.match){ const typed=options.map(o=>o.text||optionText(o)).filter(Boolean); const list=found.ambiguous||(typed.length?typed:initialTexts).slice(0,40); closeDropdown(root,input,trigger); throw new Error((found.ambiguous?'option_ambiguous':'option_not_found')+': "'+safeText(wanted,100)+'". Options: '+list.join(' | ')); }
    const chosen=optionText(found.match);
    found.match.scrollIntoView?.({block:'nearest'});
    mouseSeq(found.match,['pointerover','mouseover','mouseenter','mousemove','pointerdown','mousedown','pointerup','mouseup','click']);
    await sleep(300);
    let displayed=displayedChoice(root)||safeText(root.innerText,300);
    let verified=fold(displayed).includes(fold(chosen));
    if(!verified){ keySeq(found.match,'Enter'); await sleep(250); displayed=displayedChoice(root)||safeText(root.innerText,300); verified=fold(displayed).includes(fold(chosen)); }
    return {ok:true,selectorId:String(payload.selectorId||''),custom:true,chosen,displayed,verified,...(verified?{}:{note:'Đã bấm mục nhưng ô chưa hiện giá trị đó: inspect lại để kiểm.'})};
  }
  function sameDateText(a, b) { const da=String(a||'').match(/\d+/g)||[], db=String(b||'').match(/\d+/g)||[]; if(!da.length)return fold(a)===fold(b); const norm=list=>list.map(Number).sort((x,y)=>x-y).join(','); return norm(da)===norm(db); }
  async function fillDatePicker(el, value) {
    const typeInto=async(progressive)=>{
      el.scrollIntoView?.({block:'center',inline:'center',behavior:'instant'}); el.focus?.();
      mouseSeq(el,['pointerdown','mousedown','pointerup','mouseup','click']); await sleep(250);
      setNativeValue(el,''); try{el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteContentBackward'}));}catch{}
      if(progressive){ for(let i=1;i<=value.length;i+=1){ const ch=value[i-1]; keySeq(el,ch,['keydown','keypress']); setNativeValue(el,value.slice(0,i)); try{el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:ch}));}catch{el.dispatchEvent(new Event('input',{bubbles:true}));} keySeq(el,ch,['keyup']); } }
      else { setNativeValue(el,value); try{el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));}catch{el.dispatchEvent(new Event('input',{bubbles:true}));} }
      await sleep(150); keySeq(el,'Enter'); await sleep(250);
      el.dispatchEvent(new Event('change',{bubbles:true}));
      el.blur?.(); try{el.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));}catch{}
      // A click outside closes the panel: a picker that did not take the date puts its old value back now.
      mouseSeq(document.body,['pointerdown','mousedown','pointerup','mouseup','click']);
      await sleep(600);
      return String(el.value??'');
    };
    let now=await typeInto(true), strategy='date-picker-keys-v1';
    if(!sameDateText(now,value)){ now=await typeInto(false); strategy='date-picker-set-v1'; }
    const persisted=sameDateText(now,value);
    if(!persisted)return {ok:false,error:'not_persisted: the date picker cleared or changed the value (now "'+safeText(now,60)+'"). Check the date format the field shows, or pick the date in its calendar.',value:safeText(now,60)};
    return {ok:true,characters:value.length,value:safeText(now,200),semantic:false,verified:true,persisted:true,datePicker:true,strategy};
  }
  const transientMessages=[]; let transientObserver=null, transientUntil=0;
  function toastKind(el) { const c=String(el.className||'')+' '+String(el.innerHTML||'').slice(0,400); return /error|danger|fail|invalid/i.test(c)?'loi':/success/i.test(c)?'thanh_cong':/warn/i.test(c)?'canh_bao':'thong_bao'; }
  function recordTransient(ms=8000) {
    transientUntil=Math.max(transientUntil,Date.now()+ms);
    if(transientObserver)return;
    const stop=()=>{ if(Date.now()<transientUntil){setTimeout(stop,transientUntil-Date.now()+50);return;} transientObserver?.disconnect(); transientObserver=null; };
    transientObserver=new MutationObserver(mutations=>{
      for(const m of mutations){ const nodes=m.type==='childList'?[...m.addedNodes]:[m.target]; for(const n of nodes){ const el=n.nodeType===1?n:n.parentElement; if(!el)continue; let hit=null; try{hit=el.closest(TOAST_SELECTOR)||el.querySelector?.(TOAST_SELECTOR);}catch{} if(!hit)continue; const text=safeText(hit.innerText||hit.textContent,400); if(!text)continue; const at=Date.now(); if(!transientMessages.some(t=>t.text===text&&at-t.at<3000))transientMessages.push({text,at,kind:toastKind(hit)}); } }
      if(transientMessages.length>30)transientMessages.splice(0,transientMessages.length-30);
    });
    try{transientObserver.observe(document.documentElement,{childList:true,subtree:true,characterData:true});}catch{transientObserver=null;return;}
    setTimeout(stop,ms+50);
  }
  function recentMessages(since) { return transientMessages.filter(t=>t.at>=since).map(t=>({text:t.text,kind:t.kind,ms:t.at-since})); }
  // A field's label: its own attributes, its form label, or the header of its table column.
  function fieldLabel(e, fallbackText=true) {
    const own=e.getAttribute?.('aria-label')||e.getAttribute?.('placeholder')||e.querySelector?.('input[placeholder]')?.getAttribute('placeholder');
    if(own)return safeText(own,120);
    // v0.4.20: the visible form label beats formcontrolname/name (VNPT: "Loại hóa đơn" instead of "type").
    try { const item=e.closest('.ant-form-item,.oneui-form-item,.form-group,.mat-mdc-form-field,.el-form-item,.p-field'); const label=item?.querySelector('label,.ant-form-item-label,.oneui-form-item-label,.label-text'); if(label&&!label.contains(e)&&safeText(label.innerText,120))return safeText(label.innerText,120).replace(/\s*\*$/,''); } catch {}
    const key=e.getAttribute?.('formcontrolname')||e.getAttribute?.('name');
    if(key)return safeText(key,120);
    try { const cell=e.closest('td,[role="gridcell"],[role="cell"]'), table=cell?.closest('table,[role="grid"],[role="table"]'); if(cell&&table){ const row=cell.parentElement; const index=[...row.children].indexOf(cell); const head=table.querySelector('thead tr:last-child')||table.querySelector('[role="row"]'); const th=head?.children?.[index]; if(th&&th!==cell)return safeText('cột '+th.innerText,120); } } catch {}
    return fallbackText?safeText(e.innerText,80):'';
  }
  function formState() { return {errors:new Set(deepQueryAll(FORM_ERROR_SELECTOR).filter(visible).map(e=>safeText(e.innerText,200)).filter(Boolean)),invalid:new Set(deepQueryAll(INVALID_SELECTOR).filter(e=>visible(e)&&!e.matches('form,ng-form')))}; }
  // Only problems that appeared with this click: a page that always shows a red demo field is not news.
  function formProblems(before) {
    const now=formState(); const errors=[...now.errors].filter(t=>!before?.errors.has(t)).slice(0,10); const added=[...now.invalid].filter(e=>!before?.invalid.has(e));
    if(!errors.length&&!added.length)return null;
    const sample=[...now.invalid].slice(0,10).map(e=>{ const r=e.getBoundingClientRect(); return {tag:String(e.tagName||'').toLowerCase(),name:fieldLabel(e),x:Math.round(r.x),y:Math.round(r.y)}; });
    return {loi:errors,o_khong_hop_le:now.invalid.size,o_moi_bi_loi:added.length,mau:sample};
  }
  // v0.4.17: read-only DOM outline for diagnosing unknown widgets: inspect query "@dom <visible text>" returns
  // the tag/class/role skeleton around the deepest element containing that text (chunks in href).
  function domOutline(payload={}) {
    const wanted=fold(String(payload.query||'').slice(4)), up=Math.max(0,Math.min(Number(payload.limit)||3,8));
    const hits=deepQueryAll('body *').filter(el=>!['SCRIPT','STYLE'].includes(el.tagName)&&fold(el.textContent).includes(wanted));
    const deepest=hits.filter(el=>![...el.children].some(c=>hits.includes(c))).slice(0,3);
    const line=(el,d)=>{ const cls=String(el.className?.baseVal??el.className??'').trim().replace(/\s+/g,'.'); const attrs=['role','aria-expanded','aria-haspopup','formcontrolname','placeholder','title','type','tabindex'].map(a=>el.getAttribute?.(a)!=null?`${a}=${safeText(el.getAttribute(a),40)}`:'').filter(Boolean).join(' '); const own=[...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' '); return '  '.repeat(d)+el.tagName.toLowerCase()+(cls?'.'+cls.slice(0,120):'')+(attrs?` [${attrs}]`:'')+(safeText(own,60)?` "${safeText(own,60)}"`:''); };
    const walk=(el,d,out)=>{ if(out.length>400||d>12)return; out.push(line(el,d)); for(const c of el.children)if(!['SCRIPT','STYLE','svg'].includes(c.tagName))walk(c,d+1,out); };
    const controls=[];
    for(const hit of deepest){ let top=hit; for(let i=0;i<up&&top.parentElement&&top.parentElement!==document.body;i+=1)top=top.parentElement; const out=[]; walk(top,0,out); const text=out.join('\n'); for(let i=0;i<text.length&&controls.length<20;i+=4900){ const selectorId=randomSelectorId(); selectors.set(selectorId,{element:top,expiresAt:Date.now()+SELECTOR_TTL_MS,identity:{tag:'dom-outline',type:'',name:'',href:''}}); controls.push({selectorId,tag:'dom-outline',role:'',name:safeText(hit.tagName,60),text:'',type:'',href:text.slice(i,i+4900),value:'',disabled:true,formAssociated:false,download:false,contentEditable:false,bounds:null}); } }
    return {page:pageInfo(),controls,total:controls.length,truncated:false};
  }
  // v0.4.22: styled checkboxes/radios (ant/oneui/Material): the real input is transparent or 0-size and
  // the visible part is its wrapper. Keep the input as the control, named by the wrapper text.
  function toggleWrapper(el) { try { if(String(el.tagName).toLowerCase()!=='input'||!/^(checkbox|radio)$/i.test(el.type||''))return null; const w=el.closest('label,.ant-checkbox-wrapper,.oneui-checkbox-wrapper,.ant-radio-wrapper,.oneui-radio-wrapper,.mat-mdc-checkbox,.mat-checkbox,.el-checkbox,.p-checkbox,[role="checkbox"]'); return w&&visible(w)?w:null; } catch { return null; } }
  function inspect(payload={}) {
    if(String(payload.query||'').startsWith('@dom '))return domOutline(payload);
    pruneSelectors(); const query=safeText(payload.query,500).toLowerCase(), limit=Math.max(1,Math.min(Number(payload.limit||200),500)); const nodes=deepQueryAll('a,button,input,textarea,select,[role],[contenteditable="true"],[tabindex],img,[aria-haspopup],'+CUSTOM_SELECT_ROOTS).filter(el=>el.getAttribute('role')!=='scrollbar'&&(visible(el)||toggleWrapper(el))).slice(0,2500); const matches=[], fq=fold(query);
    for (const el of nodes) { const selectorId=randomSelectorId(), meta=controlMeta(el,selectorId), searchable=`${meta.tag} ${meta.role} ${meta.name} ${meta.text} ${meta.type} ${meta.href} ${meta.value}`.toLowerCase(); if (query&&!searchable.includes(query)&&!fold(searchable).includes(fq)) continue; selectors.set(selectorId,{element:el,expiresAt:Date.now()+SELECTOR_TTL_MS,identity:{tag:meta.tag,type:meta.type,name:meta.name,href:meta.href,imageSrc:meta.tag==='img'?String(el.currentSrc||el.src||''):undefined}}); matches.push(meta); if(matches.length>=limit)break; }
    return { page:pageInfo(),controls:matches,total:query?matches.length:nodes.length,truncated:query?false:nodes.length>matches.length };
  }
  function resolveSelector(selectorId) { pruneSelectors(); const cached=selectors.get(String(selectorId||'')); if(!cached?.element?.isConnected)throw new Error('Cốc Cốc selector expired; inspect the tab again.'); const current=controlMeta(cached.element,String(selectorId)); if(current.tag!==cached.identity.tag||current.type!==cached.identity.type||(cached.identity.href&&current.href!==cached.identity.href)||(cached.identity.name&&current.name!==cached.identity.name)){selectors.delete(String(selectorId));throw new Error('Cốc Cốc selector identity changed; inspect the tab again.');} return cached.element; }
  // A marker on the exact inspected DOM node bridges isolated and MAIN worlds.
  // Never identify it by index in two independently enumerated DOM snapshots.
  const IMAGE_TARGET_ATTR = 'data-nhd-save-image-target';
  const markedImages = new Map();
  function cleanupImageTarget(payload={}) {
    const nonce=payload.nonce, marked=markedImages.get(nonce);
    if (marked) {
      clearTimeout(marked.timer);
      markedImages.delete(nonce);
      if (marked.element.getAttribute(IMAGE_TARGET_ATTR)===nonce) marked.element.removeAttribute(IMAGE_TARGET_ATTR);
    }
    return {ok:true};
  }
  function imageTarget(payload={}) {
    const fail=reason=>({ok:false,error:'image_not_found',reason});
    if (location.href!==payload.expectedUrl) return fail('target_missing');
    const selectorId=String(payload.selectorId||''), cached=selectors.get(selectorId);
    if (!cached || cached.expiresAt<=Date.now()) { selectors.delete(selectorId); return fail('selector_expired'); }
    if (!cached.element?.isConnected) { selectors.delete(selectorId); return fail('target_missing'); }
    let el;
    try { el=resolveSelector(selectorId); } catch { return fail('identity_changed'); }
    if (String(el.tagName||'').toLowerCase()!=='img') return fail('not_img');
    const src=String(el.currentSrc||el.src||'');
    if (cached.identity.imageSrc!==src) return fail('src_changed');
    if (!(el.naturalWidth>0 && el.naturalHeight>0 && src)) return fail('not_loaded');
    const nonce=payload.nonce;
    if (typeof nonce!=='string'||!/^[a-f0-9]{32}$/.test(nonce)||markedImages.has(nonce)||el.hasAttribute(IMAGE_TARGET_ATTR)) return fail('target_missing');
    const ttl=Math.min(90000,Number(payload.expiresAt)-Date.now());
    if (!(ttl>0)) return fail('selector_expired');
    // Keep the element reference for cleanup even if it is detached or the
    // MAIN injection fails; the bounded timer covers lost messages/navigation.
    el.setAttribute(IMAGE_TARGET_ATTR,nonce);
    const timer=setTimeout(()=>cleanupImageTarget({nonce}),ttl);
    markedImages.set(nonce,{element:el,timer});
    return {ok:true,nonce,src,alt:String(el.getAttribute('alt')??''),ariaLabel:String(el.getAttribute('aria-label')??'')};
  }
  async function click(payload={}) {
    const selectorId=String(payload.selectorId||''),el=resolveSelector(selectorId); el.scrollIntoView?.({block:'center',inline:'center'});
    // Links navigate away: answer at once as before. Buttons wait briefly for a toast or validation message.
    const watch=!el.closest?.('a[href]')&&payload.watch!==false; const since=Date.now(), formBefore=watch?formState():null; let leaving=false; const onLeave=()=>{leaving=true;};
    if(watch){recordTransient(8000);addEventListener('beforeunload',onLeave);addEventListener('pagehide',onLeave);}
    el.click(); selectors.clear();
    if(!watch)return {ok:true,page:pageInfo(),selectorId};
    try{ for(const until=since+900;Date.now()<until&&!leaving&&!transientMessages.some(t=>t.at>=since);)await sleep(100); if(!leaving&&transientMessages.some(t=>t.at>=since))await sleep(150); }
    finally{removeEventListener('beforeunload',onLeave);removeEventListener('pagehide',onLeave);}
    const messages=recentMessages(since), problems=leaving?null:formProblems(formBefore);
    return {ok:true,page:pageInfo(),selectorId,...(messages.length?{thong_bao:messages}:{}),...(problems?{loi_form:problems}:{})};
  }
  function editableText(el) { return String(el?.innerText ?? el?.textContent ?? '').replace(/\r\n/g,'\n').trim(); }
  function findSemanticEditable(el, expected='') {
    if (el?.isContentEditable && visible(el)) return el;
    const wanted = String(expected || editableText(el)).trim();
    try { const direct = [...(el?.querySelectorAll?.('[contenteditable="true"]') || [])].find(visible); if (direct) return direct; } catch {}
    const active = document.activeElement;
    if (active?.isContentEditable && visible(active)) return active;
    const candidates = deepQueryAll('[contenteditable="true"]').filter(visible);
    if (!candidates.length) return null;
    const exact = candidates.find(node => editableText(node) === wanted); if (exact) return exact;
    const fuzzy = wanted && candidates.find(node => { const t=editableText(node); return t && (t.includes(wanted)||wanted.includes(t)); }); if (fuzzy) return fuzzy;
    let parent=el?.parentElement||null;
    for(let depth=0;parent&&depth<8;depth+=1,parent=parent.parentElement){ const local=candidates.find(node=>parent.contains(node)); if(local)return local; }
    if(candidates.length===1)return candidates[0];
    try { const r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2; return candidates.map(node=>{const q=node.getBoundingClientRect();const dx=(q.left+q.width/2)-cx,dy=(q.top+q.height/2)-cy;return{node,d:dx*dx+dy*dy};}).sort((a,b)=>a.d-b.d)[0]?.node||null; } catch { return null; }
  }
  function dispatchMouse(el,type,detail=1){ try{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;el.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,view:window,clientX:x,clientY:y,detail,button:0,buttons:type==='mousedown'?1:0}));}catch{} }
  async function enterCanvaTextEditor(el, expected='') {
    let target=findSemanticEditable(el,expected); if(target)return target;
    el.scrollIntoView?.({block:'center',inline:'center',behavior:'auto'}); el.focus?.();
    try{el.click?.();}catch{} await sleep(35); target=findSemanticEditable(el,expected); if(target)return target;
    dispatchMouse(el,'mousedown',1); dispatchMouse(el,'mouseup',1); dispatchMouse(el,'click',1); dispatchMouse(el,'mousedown',2); dispatchMouse(el,'mouseup',2); dispatchMouse(el,'click',2); dispatchMouse(el,'dblclick',2);
    await sleep(90); target=findSemanticEditable(el,expected); if(target)return target;
    try{el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));el.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));}catch{}
    await sleep(75); return findSemanticEditable(el,expected);
  }
  function replaceEditableText(target,value) {
    target.focus?.(); const doc=target.ownerDocument||document; let inserted=false;
    try{const selection=doc.getSelection?.(),range=doc.createRange?.();if(selection&&range){range.selectNodeContents(target);selection.removeAllRanges();selection.addRange(range);inserted=Boolean(doc.execCommand?.('insertText',false,value));}}catch{}
    if(!inserted){try{target.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertReplacementText',data:value}));}catch{} target.textContent=value; try{target.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText',data:value}));}catch{target.dispatchEvent(new Event('input',{bubbles:true}));}}
    try{target.dispatchEvent(new Event('change',{bubbles:true}));}catch{}
    return editableText(target);
  }
  function boundedEditText(value) {
    const original=String(value??'');
    // UTF-16 transport limit; do not leave a split surrogate at the boundary.
    let text=original.slice(0,5000);
    if (original.length>5000 && /[\uD800-\uDBFF]$/.test(text)) text=text.slice(0,-1);
    return text;
  }
  function normalizePasteText(value) {
    // Compare LF, ordinary spaces, no trailing line whitespace, at most
    // one blank line (Lexical can split empty paragraphs), and trimmed edges.
    return String(value??'').replace(/\r\n?/g,'\n').replace(/\u00a0/g,' ')
      .split('\n').map(line=>line.trimEnd()).join('\n').replace(/\n{3,}/g,'\n\n').trim();
  }
  function readPasteText(node) {
    if (node.nodeType===3) return node.nodeValue??'';
    const children=Array.from(node.childNodes||[]);
    const tag=child=>String(child.tagName||'').toUpperCase();
    if (children.length===1 && tag(children[0])==='BR') return '';
    let value='', previousBlock=false;
    for (let i=0;i<children.length;i+=1) {
      const child=children[i], block=/^(P|DIV)$/.test(tag(child));
      if (i>0 && (block||previousBlock)) value+='\n';
      value+=tag(child)==='BR'?'\n':readPasteText(child);
      previousBlock=block;
    }
    return value;
  }
  function escapeSuggestions(target) {
    const doc=target.ownerDocument||document, view=doc.defaultView||window;
    const active=doc.activeElement;
    const receivers=active&&active!==target?[target,active]:[target];
    for (const receiver of receivers) {
      for (const type of ['keydown','keyup']) receiver.dispatchEvent(new view.KeyboardEvent(type,{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true}));
    }
  }
  function hasVisibleSuggestions(doc) {
    return Array.from(doc.querySelectorAll('[role="listbox"], [role="option"]')).some(el=>el.offsetParent!=null);
  }
  function selectPasteContents(target, collapse=false) {
    const doc=target.ownerDocument||document, selection=doc.getSelection(), range=doc.createRange();
    range.selectNodeContents(target);
    if (collapse) range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }
  async function pasteEditableText(target,value,clearFirst=true) {
    const doc=target.ownerDocument||document, view=doc.defaultView||window;
    const strategy='contenteditable-paste-v1';
    target.focus?.();
    escapeSuggestions(target);
    const shouldClear=clearFirst||value==='';
    const original=readPasteText(target);
    const expected=normalizePasteText((shouldClear?'':original)+value);
    let clearMethod=null, editorHandledPaste=false;
    const clearFailed=()=>({ok:false,error:'clear_failed',verified:false,strategy,clearMethod,pasteMethod:null,editorHandledPaste,suggestionsClosed:!hasVisibleSuggestions(doc)});
    if (shouldClear) {
      // Give Draft.js time to synchronize its selection with its own EditorState.
      selectPasteContents(target);
      await sleep(200);
      const down=new view.KeyboardEvent('keydown',{key:'Backspace',code:'Backspace',keyCode:8,which:8,bubbles:true,cancelable:true});
      target.dispatchEvent(down);
      target.dispatchEvent(new view.KeyboardEvent('keyup',{key:'Backspace',code:'Backspace',keyCode:8,which:8,bubbles:true,cancelable:true}));
      clearMethod='backspace-key';
      await sleep(250);
      if (down.defaultPrevented) {
        // A consumed key may update the editor model before React renders the DOM.
        for (let i=0;i<20&&normalizePasteText(readPasteText(target));i+=1) await sleep(100);
        // Never hide a failed model-aware clear behind a DOM-only deletion.
        if (normalizePasteText(readPasteText(target))) return clearFailed();
      } else if (normalizePasteText(readPasteText(target))) {
        selectPasteContents(target);
        doc.execCommand('delete',false);
        clearMethod='exec-delete';
        await sleep(250);
      }
      if (normalizePasteText(readPasteText(target))) return clearFailed();
    }
    selectPasteContents(target,true);
    await sleep(200);
    // A DOM-only fallback can be undone by a later controlled-editor render.
    if (shouldClear&&normalizePasteText(readPasteText(target))) return clearFailed();
    const baseline=readPasteText(target);
    let pasteMethod='clipboard-event';
    if (value!=='') {
      let event=null;
      try {
        const data=new view.DataTransfer();
        data.setData('text/plain',value);
        event=new view.ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});
        target.dispatchEvent(event);
      } catch { /* Some editors cannot handle a synthetic paste. */ }
      editorHandledPaste=event?.defaultPrevented===true;
      if (editorHandledPaste) {
        // The editor owns the paste; wait for its asynchronous render, never fall back.
        for (let i=0;i<20&&normalizePasteText(readPasteText(target))!==expected;i+=1) await sleep(100);
      } else {
        await sleep(150);
        if (readPasteText(target)===baseline) {
          // One whole-string insertion only, never retype or replay a consumed paste.
          selectPasteContents(target,true);
          doc.execCommand('insertText',false,value);
          pasteMethod='insert-text';
        }
      }
    }
    await sleep(250);
    escapeSuggestions(target);
    // Allow asynchronous menu updates, then retry Escape at most three times.
    await sleep(150);
    for (let retry=0;retry<3&&hasVisibleSuggestions(doc);retry+=1) {
      escapeSuggestions(target);
      await sleep(150);
    }
    const suggestionsClosed=!hasVisibleSuggestions(doc);
    const actual=normalizePasteText(readPasteText(target));
    let firstDiffIndex=null;
    if(expected!==actual){
      firstDiffIndex=0;
      while(firstDiffIndex<expected.length && firstDiffIndex<actual.length && expected[firstDiffIndex]===actual[firstDiffIndex]) firstDiffIndex+=1;
    }
    const verified=firstDiffIndex===null;
    const comparison={ok:verified,verified,expected,actual,firstDiffIndex,strategy,clearMethod,pasteMethod,editorHandledPaste,suggestionsClosed};
    if(!verified){
      const start=Math.max(0,firstDiffIndex-40),end=firstDiffIndex+40;
      const diff={expected:expected.slice(start,end),actual:actual.slice(start,end)};
      return {...comparison,diff,error:'paste_mismatch: firstDiffIndex='+firstDiffIndex+' expected='+JSON.stringify(diff.expected)+' actual='+JSON.stringify(diff.actual)};
    }
    return comparison;
  }
  async function editText(payload={}) {
    const selectorId=String(payload.selectorId||''),value=boundedEditText(payload.text),el=resolveSelector(selectorId);
    const type=String(('type'in el?el.type:el.getAttribute?.('type'))||'').toLowerCase();
    if(type==='password'||type==='file')throw new Error('Sensitive field is blocked by the Cốc Cốc bridge.');
    if(!el.isContentEditable&&!/(^|\.)canva\.com$/i.test(location.hostname))throw new Error('Semantic text editing is currently limited to contenteditable controls and Canva.');
    const before=editableText(el); const target=el.isContentEditable?el:await enterCanvaTextEditor(el,before);
    if(!target)throw new Error('Canva text element was selected but text-edit mode could not be entered without visual fallback.');
    // Draft.js / Lexical keep text in their own state; execCommand edits only the DOM and
    // corrupts the editor (Business Suite caption). Route them through the paste path.
    const managedEditor=Boolean(target.closest?.('.DraftEditor-root,.public-DraftEditor-content,[data-contents="true"],[data-lexical-editor="true"]'))
      // Facebook editors also keep their own state: a DOM-only replace looks done but is not saved.
      ||(target.isContentEditable&&/(^|\.)(facebook|messenger)\.com$/i.test(location.hostname));
    if(payload.mode==='paste'||managedEditor)return {selectorId,characters:value.length,semantic:true,...(managedEditor&&payload.mode!=='paste'?{forcedPaste:'managed-editor'}:{}),...await pasteEditableText(target,value,payload.mode==='paste'?payload.clear_first!==false:true)};
    let current=replaceEditableText(target,value); await sleep(40);
    const refreshed=findSemanticEditable(el,value); if(refreshed)current=editableText(refreshed);
    const verified=current===value || editableText(el)===value;
    return {ok:true,selectorId,characters:value.length,value:current,semantic:true,verified,strategy:'contenteditable-semantic-v2'};
  }
  async function fill(payload={}) {
    const selectorId=String(payload.selectorId||''),value=boundedEditText(payload.text),el=resolveSelector(selectorId),type=String(('type'in el?el.type:el.getAttribute?.('type'))||'').toLowerCase(),tag=String(el.tagName||'').toLowerCase();
    if(type==='password'||type==='file')throw new Error('Sensitive field is blocked by the Cốc Cốc bridge.');
    if(el.isContentEditable||!['input','textarea','select'].includes(tag))return editText({...payload,selectorId,text:value});
    if(payload.mode==='paste')throw new Error('Paste mode requires a contenteditable control.');
    if(tag==='input'&&datePickerOf(el)&&value)return {selectorId,...await fillDatePicker(el,value)};
    el.focus?.(); if(tag==='select'){el.value=value;}else{const proto=Object.getPrototypeOf(el),descriptor=Object.getOwnPropertyDescriptor(proto,'value');if(descriptor?.set)descriptor.set.call(el,value);else el.value=value;}
    try{el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));}catch{el.dispatchEvent(new Event('input',{bubbles:true}));} el.dispatchEvent(new Event('change',{bubbles:true}));
    return {ok:true,selectorId,characters:value.length,value:boundedEditText(el.value),semantic:false,verified:String(el.value??'')===value};
  }
  function pageInfo(){return{title:document.title,url:location.href,readyState:document.readyState,visibilityState:document.visibilityState,viewportCollapsed:viewportCollapsed(),focused:document.hasFocus(),viewport:{width:innerWidth,height:innerHeight},scroll:{x:scrollX,y:scrollY,maxY:Math.max(0,document.documentElement.scrollHeight-innerHeight)}};}
  function snapshot(payload={}) { const maxChars=Math.max(1000,Math.min(Number(payload.maxChars||50000),100000)), opened=openRoots(); const chunks=[]; for(const [i,doc] of opened.docs.entries()){try{const text=String(doc.body?.innerText||'').replace(/\n{3,}/g,'\n\n').trim(); if(text)chunks.push(`${i?`[frame ${i}]\n`:''}${text}`);}catch{}} for(const extra of Array.isArray(payload.extraChunks)?payload.extraChunks:[])if(extra)chunks.push(String(extra)); const all=chunks.join('\n\n'), from=Math.max(0,Math.floor(Number(payload.from)||0)), joined=all.slice(from,from+maxChars); const headings=deepQueryAll('h1,h2,h3,h4,h5,h6').filter(visible).slice(0,200).map(el=>({level:String(el.tagName||'').toLowerCase(),text:safeText(el.innerText||el.textContent,1000)})); const links=deepQueryAll('a[href]').filter(visible).slice(0,300).map(el=>({text:safeText(el.innerText||el.textContent,500),href:safeText(el.href,5000)})); return{page:pageInfo(),text:joined,textChars:joined.length,totalChars:all.length,from,headings,links,documents:opened.docs.length}; }
  // Runs in the page, so nothing on the host moves. Without a selector the page scrolls; an open
  // modal or an app shell whose page cannot move hands over to its largest scrollable area.
  function canScroll(el,axis='y') { const style=getComputedStyle(el), y=axis==='y'; return /auto|scroll|overlay/.test(y?style.overflowY:style.overflowX)&&(y?el.scrollHeight-el.clientHeight:el.scrollWidth-el.clientWidth)>1; }
  function scrollParent(el,axis) { for(let node=el;node;node=node.parentElement||node.getRootNode?.().host||null){if(node===document.body||node===document.documentElement)return null;if(canScroll(node,axis))return node;} return null; }
  function scrollArea(axis) {
    const size=el=>{const r=el.getBoundingClientRect();return Math.max(0,Math.min(r.right,innerWidth)-Math.max(r.left,0))*Math.max(0,Math.min(r.bottom,innerHeight)-Math.max(r.top,0));};
    const largest=nodes=>nodes.filter(el=>el!==document.body&&el!==document.documentElement&&el.clientHeight>80&&visible(el)&&canScroll(el,axis)).map(el=>({el,area:size(el)})).filter(x=>x.area>0).sort((a,b)=>b.area-a.area)[0]?.el||null;
    for(const modal of deepQueryAll('[aria-modal="true"]').filter(visible).reverse()){const found=largest([modal,...modal.querySelectorAll('*')])||scrollParent(modal,axis);if(found)return found;}
    const root=document.scrollingElement||document.documentElement, y=axis==='y';
    const locked=[document.documentElement,document.body].some(el=>el&&/hidden|clip/.test(y?getComputedStyle(el).overflowY:getComputedStyle(el).overflowX));
    if(!locked&&(y?root.scrollHeight-innerHeight:root.scrollWidth-innerWidth)>1)return null;
    return largest(deepQueryAll('div,main,section,ul,ol,nav,aside,article,table,tbody,form'));
  }
  function scrollAction(payload={}) {
    const selectorId=String(payload.selectorId||''), dx=Number(payload.deltaX||0), dy=Number(payload.deltaY||0), axis=dy||!dx?'y':'x';
    const el=selectorId?resolveSelector(selectorId):null;
    if(el&&!dx&&!dy){el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});return{ok:true,page:pageInfo(),selectorId};}
    const box=el?scrollParent(el,axis):scrollArea(axis), target=box||document.scrollingElement||document.documentElement;
    const x=target.scrollLeft, y=target.scrollTop;
    (box||window).scrollBy({left:dx,top:dy,behavior:'instant'});
    const moved={x:Math.round(target.scrollLeft-x),y:Math.round(target.scrollTop-y)};
    return{ok:true,page:pageInfo(),selectorId:selectorId||null,area:box?safeText(box.getAttribute?.('aria-label')||box.getAttribute?.('role')||box.tagName,100).toLowerCase():'page',moved,atEnd:Math.abs(axis==='y'?moved.y:moved.x)<Math.abs(axis==='y'?dy:dx)-1};
  }
  function focusAction(payload={}) { const el=resolveSelector(String(payload.selectorId||'')); el.scrollIntoView?.({block:'center',inline:'center'});el.focus?.();return{ok:true,focused:true}; }
  function hoverAction(payload={}) { const el=resolveSelector(String(payload.selectorId||''));el.scrollIntoView?.({block:'center',inline:'center'});for(const type of ['mouseover','mouseenter','mousemove'])el.dispatchEvent(new MouseEvent(type,{bubbles:true,view:window}));return{ok:true,hovered:true}; }
  async function selectAction(payload={}) { const selectorId=String(payload.selectorId||''),wanted=String(payload.value??''),el=resolveSelector(selectorId); if(String(el.tagName||'').toLowerCase()!=='select'){ const root=isCustomSelect(el)?el:(customSelectRoot(el)||(el.getAttribute?.('role')==='combobox'?el:null)); if(!root)throw new Error('Select action requires a native select or a dropdown (combobox) control.'); recordTransient(4000); return await chooseCustom({...payload,selectorId},root); } const options=[...el.options],match=options.find(o=>o.value===wanted)||options.find(o=>String(o.textContent||'').trim()===wanted)||options.find(o=>fold(o.textContent)===fold(wanted)); if(!match)throw new Error('option_not_found: "'+safeText(wanted,100)+'". Options: '+options.map(o=>safeText(o.textContent,80)).slice(0,40).join(' | ')); el.value=match.value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,selectorId,value:el.value,selectedText:String(match.textContent||'').trim().slice(0,500)}; }
  function focusTraversal(reverse=false){const nodes=deepQueryAll('a[href],button,input,textarea,select,[contenteditable="true"],[tabindex]').filter(el=>visible(el)&&!el.disabled&&Number(el.getAttribute?.('tabindex')||0)>=0);if(!nodes.length)return;const idx=nodes.indexOf(document.activeElement),next=reverse?(idx<=0?nodes.length-1:idx-1):(idx<0||idx===nodes.length-1?0:idx+1);nodes[next]?.focus?.();}
  // Plan real input in the isolated world, retaining the exact live elements.
  // The server classifies every control on the hit path before any real click.
  const realPlans = new Map();
  const REAL_BLOCKED = /\b(password|passcode|otp|cvv|cvc|card\s*number|credit\s*card|bank\s*account|routing\s*number|upload|attach|one-time-code|cc-number|cc-csc|current-password|new-password|secret|token)\b/i;
  function realMeta(el) {
    const m=controlMeta(el,'');
    const hints=[el.getAttribute?.('name'),el.getAttribute?.('id'),el.getAttribute?.('autocomplete'),el.getAttribute?.('aria-label'),el.getAttribute?.('placeholder'),...Array.from(el.labels||[],l=>l.innerText)].filter(Boolean).join(' ');
    m.name=safeText([m.name,hints].join(' '),1500);
    if(el===el.ownerDocument?.body||el===el.ownerDocument?.documentElement||el.isContentEditable||m.role==='textbox')m.text='';
    if(REAL_BLOCKED.test([m.type,m.name,m.text,hints].join(' '))||m.type==='file')throw new Error('real_keys_sensitive_field');
    m.value='';
    return m;
  }
  function realFingerprint(el) {
    const m=realMeta(el);
    // The displayed time/value may change after each keystroke. Do not
    // disregard arbitrary label changes on ordinary controls.
    const text=/^[0-9 :./-]*$/.test(m.text)?'':m.text.replace(/[0-9]+/g,'#');
    return JSON.stringify([m.tag,m.role,m.name,text,m.type,m.href,m.disabled,m.formAssociated,m.download,m.contentEditable]);
  }
  function realEditable(el) {
    const type=String(el.type||'').toLowerCase();
    return Boolean(el.isContentEditable||el.tagName==='TEXTAREA'||(el.tagName==='INPUT'&&['','text','search','number','tel','url','email','date','time','datetime-local','month','week'].includes(type))||['textbox','spinbutton','application'].includes(el.getAttribute?.('role')));
  }
  // Interactive ancestors are classified too, so a nested span cannot disguise a
  // submit button, link, or sensitive control.
  function realInteractiveAncestors(target) {
    const found=[];
    for(let node=target.parentElement;node&&node!==target.ownerDocument.body;node=node.parentElement){
      if(node.matches('a[href],button,input,textarea,select,[contenteditable],[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="menuitem"],[role="tab"],[role="option"],[role="spinbutton"],[role="textbox"],[tabindex]'))found.push(node);
    }
    return found;
  }
  // Segmented time widgets (role=application, e.g. Business Suite "09 : 15") re-mount
  // their node when a segment takes focus or a digit lands. Follow the plan to the
  // re-mounted widget only when it is the same control: same fingerprint, same
  // interactive ancestors, same place on screen. Anything else stays a changed target.
  function realShape(el) {
    const m=realMeta(el);
    return JSON.stringify([m.tag,m.role,m.type,m.href,m.disabled,m.formAssociated,m.download,m.contentEditable]);
  }
  function realReanchorWidget(plan) {
    const fail=()=>{throw new Error('real_keys_target_changed:widget_remounted_elsewhere');};
    const active=document.activeElement;
    const at=plan.point?document.elementFromPoint(plan.point.x,plan.point.y):null;
    // Keyboard focus on one of the widget's own segments identifies it even when a
    // validation message shifted the layout; without focus the place must match.
    const viaFocus=active?.matches?.('input[role="spinbutton"]')?active.closest('[role="application"]'):null;
    const cand=plan.target.isConnected?plan.target:(viaFocus||at?.closest?.('[role="application"]')||null);
    if(!cand||!cand.isConnected||cand.ownerDocument!==document||cand.getRootNode()!==document||!visible(cand))fail();
    if(cand!==viaFocus){
      const r=cand.getBoundingClientRect();
      if(Math.abs(r.left-plan.rect.left)>24||Math.abs(r.top-plan.rect.top)>24||Math.abs(r.height-plan.rect.height)>12)fail();
      if(plan.point&&(plan.point.x<r.left-2||plan.point.x>r.right+2||plan.point.y<r.top-2||plan.point.y>r.bottom+2))fail();
    }
    if(realFingerprint(cand)!==plan.targetFingerprint)fail();
    // Ancestor text may gain a validation message; the kind of each ancestor may not change.
    const ancestors=realInteractiveAncestors(cand),shapes=ancestors.map(realShape);
    if(shapes.length!==plan.ancestorShapes.length||shapes.some((p,i)=>p!==plan.ancestorShapes[i]))fail();
    plan.target=cand;plan.hit=cand;plan.path=[cand,...ancestors];plan.fingerprints=[plan.targetFingerprint,...ancestors.map(realFingerprint)];
  }
  // v0.4.14: real input inside frames. Same-origin frames are walked from here (frameElement chain);
  // a frame from another origin plans its own target and learns its place on the page from its
  // parents (postMessage, answered by this script in each parent). The top frame keeps the plan id
  // the harness sees and checks the iframe element under the point; the frame checks its own target.
  const realFrameMode = { on: false };
  let realLastMove = null;
  document.addEventListener('mousemove', e => { if (e.isTrusted) realLastMove = { target: e.target, t: Date.now() }; }, true);
  function frameContentOffset(fe) {
    const r=fe.getBoundingClientRect(), cs=(fe.ownerDocument.defaultView||window).getComputedStyle(fe);
    return { x: r.left+fe.clientLeft+(parseFloat(cs.paddingLeft)||0), y: r.top+fe.clientTop+(parseFloat(cs.paddingTop)||0) };
  }
  // Iframe elements from this document down to doc (same origin only).
  function frameChain(doc) {
    const chain=[]; let d=doc;
    while(d&&d!==document){ let fe=null; try{fe=d.defaultView?.frameElement;}catch{} if(!fe)throw new Error('real_keys_frame_unsupported:frame_not_reachable'); chain.unshift(fe); d=fe.ownerDocument; }
    return chain;
  }
  // An iframe inside an open shadow root (web components) is under the point only from that root.
  function deepElementFromPoint(doc,x,y) {
    let el=doc.elementFromPoint(x,y);
    for(let i=0;i<16&&el?.shadowRoot;i++){ const inner=el.shadowRoot.elementFromPoint(x,y); if(!inner||inner===el)break; el=inner; }
    return el;
  }
  function chainOffset(chain) { let x=0,y=0; for(const fe of chain){ const o=frameContentOffset(fe); x+=o.x; y+=o.y; } return {x,y}; }
  const offsetWaiters=new Map(), offsetGiven=new Map();
  function askParentOffset(token) {
    return new Promise(resolve => {
      offsetWaiters.set(token,resolve);
      setTimeout(()=>{ if(offsetWaiters.delete(token))resolve(null); },1500);
      try { window.parent.postMessage({ __nhdRealOffsetReq:true, token },'*'); } catch { offsetWaiters.delete(token); resolve(null); }
    });
  }
  window.addEventListener('message', e => {
    const d=e.data; if(!d||typeof d!=='object'||typeof d.token!=='string'||!/^[a-f0-9]{24}$/.test(d.token))return;
    if(d.__nhdRealOffsetReq===true){
      let fe=null; for(const f of deepQueryAll('iframe,frame')){ try{ if(f.contentWindow===e.source){fe=f;break;} }catch{} }
      if(!fe)return;
      const o=chainOffset([...frameChain(fe.ownerDocument),fe]);
      for(const [k,v] of offsetGiven)if(v.t<Date.now()-60000)offsetGiven.delete(k);
      offsetGiven.set(d.token,{iframe:fe,x:o.x,y:o.y,t:Date.now()});
      const reply=(x,y)=>{ try{ e.source.postMessage({ __nhdRealOffsetRes:true, token:d.token, x, y },'*'); }catch{} };
      if(IS_TOP)reply(o.x,o.y); else askParentOffset(d.token).then(p=>{ if(p)reply(o.x+p.x,o.y+p.y); });
      return;
    }
    if(d.__nhdRealOffsetRes===true&&e.source===window.parent&&Number.isFinite(d.x)&&Number.isFinite(d.y)){
      const w=offsetWaiters.get(d.token); if(w){ offsetWaiters.delete(d.token); w({x:d.x,y:d.y}); }
    }
  });
  function deepActive(doc) {
    let el=doc.activeElement;
    for(let i=0;i<8&&el&&['IFRAME','FRAME'].includes(el.tagName);i++){ let inner=null; try{inner=el.contentDocument;}catch{} if(!inner)break; el=inner.activeElement; }
    return el;
  }
  // Same facts as background realKeysAfter(), read from the focused control of the plan's document.
  function realAfterInfo(el, limit=80) {
    if(!el||['IFRAME','FRAME'].includes(el.tagName))return null;
    const tag=String(el.tagName||'').toLowerCase(),role=String(el.getAttribute('role')||'').slice(0,100);
    const hints=[el.type,el.name,el.id,el.getAttribute('autocomplete'),el.getAttribute('aria-label'),el.getAttribute('placeholder'),...Array.from(el.labels||[],l=>l.innerText)].join(' ');
    if(/\b(password|passcode|otp|cvv|cvc|card|bank|routing|secret|token|one-time-code|cc-number|cc-csc|current-password|new-password|file)\b/i.test(hints))return {tag,role,redacted:true};
    const bounded=value=>String(value??'').slice(0,Math.min(limit,5000));
    return {tag,role,type:String(el.type||'').toLowerCase(),contentEditable:Boolean(el.isContentEditable),'aria-valuenow':bounded(el.getAttribute('aria-valuenow')),'aria-valuetext':bounded(el.getAttribute('aria-valuetext')),
      ...('value' in el?{value:bounded(el.value)}:{}),innerText:['body','html'].includes(tag)?'':bounded(el.innerText),inFrame:true};
  }
  async function realTarget(payload={}) {
    const frameMode=payload.frameMode===true&&!IS_TOP;
    if(!IS_TOP&&!frameMode)throw new Error('real_keys_frame_unsupported');
    if(!frameMode&&location.href!==payload.expectedUrl)throw new Error('real_keys_target_changed:url_changed');
    const now=Date.now();
    for(const [id,plan] of realPlans)if(plan.expiresAt<=now||(!plan.remote&&!plan.target.isConnected&&!plan.widget))realPlans.delete(id);
    const phase=payload.phase||'prepare';
    const remoteFrame=IS_TOP&&phase==='prepare'?FRAME_SELECTOR.exec(String(payload.selectorId||'')):null;
    if(remoteFrame)return realPrepareRemote(payload,Number(remoteFrame[1]));
    if(phase==='prepare'){
      const focused=payload.selectorId?null:deepActive(document);
      // A focused segment of a time widget (transparent spinbutton input) stands for its visible widget.
      const segmentWidget=focused?.matches?.('input[role="spinbutton"]')?focused.closest('[role="application"]'):null;
      const target=payload.selectorId?resolveSelector(String(payload.selectorId)):(segmentWidget||focused);
      if(!target||['IFRAME','FRAME'].includes(target.tagName))throw new Error('real_keys_frame_unsupported');
      const doc=target.ownerDocument;
      if(target.getRootNode()!==doc)throw new Error('real_keys_frame_unsupported:shadow_root');
      const chain=frameChain(doc);
      if(payload.selectorId)target.scrollIntoView?.({block:'center',inline:'center',behavior:(chain.length||frameMode)?'instant':'auto'});
      const off=chainOffset(chain),view=doc.defaultView||window;
      const r=target.getBoundingClientRect(),local={left:r.left,top:r.top,width:r.width,height:r.height};
      const rect={left:r.left+off.x,top:r.top+off.y,width:r.width,height:r.height};
      if(!visible(target))throw new Error('real_keys_target_changed:target_not_visible');
      let point=null,localPoint=null,hit=target;
      if(payload.xRatio!=null){
        if(typeof payload.xRatio!=='number'||!Number.isFinite(payload.xRatio)||payload.xRatio<0||payload.xRatio>1)throw new Error('real_keys_target_changed:x_ratio_invalid');
        localPoint={x:local.left+local.width*payload.xRatio,y:local.top+local.height/2};
        point={x:rect.left+rect.width*payload.xRatio,y:rect.top+rect.height/2};
        if(localPoint.x<0||localPoint.y<0||localPoint.x>=view.innerWidth||localPoint.y>=view.innerHeight||(frameMode&&(point.x<0||point.y<0||point.x>=innerWidth||point.y>=innerHeight)))throw new Error('real_keys_target_changed:point_outside_viewport');
        if(!frameMode&&(point.x<0||point.y<0||point.x>=innerWidth||point.y>=innerHeight))throw new Error('real_keys_target_changed:point_outside_viewport');
        if(chain.length&&!realChainHits(chain,point))throw new Error('real_keys_target_changed:point_covered_by_other_element');
        hit=doc.elementFromPoint(localPoint.x,localPoint.y);
        if(!hit||!target.contains(hit)||['IFRAME','FRAME'].includes(hit.tagName))throw new Error('real_keys_target_changed:point_covered_by_other_element');
      }
      const path=[];
      for(let node=hit;node;node=node.parentElement){
        path.push(node);
        if(node===target)break;
      }
      if(path.at(-1)!==target)throw new Error('real_keys_target_changed:point_outside_target');
      if(payload.editableOnly===true&&!path.some(realEditable))throw new Error('real_keys_target_changed:target_not_editable');
      // Include interactive ancestors so a nested span cannot disguise a
      // submit button, link, or sensitive control.
      const ancestors=realInteractiveAncestors(target);
      path.push(...ancestors);
      const controls=path.map(realMeta);
      if(controls.some(m=>m.disabled))throw new Error('real_keys_target_changed:control_disabled');
      const planId=randomSelectorId(),fingerprints=path.map(realFingerprint);
      const widget=!chain.length&&!frameMode&&target.getAttribute?.('role')==='application';
      // In a frame without x_ratio the frame keeps a centre point too, in case focus() alone does not reach it.
      const focusPoint=frameMode&&!point?{x:rect.left+rect.width/2,y:rect.top+rect.height/2}:null;
      realPlans.set(planId,{target,hit,path,fingerprints,point,localPoint,focusPoint,doc,chain,offset:off,created:now,expiresAt:now+30000,editableOnly:payload.editableOnly===true,explicitSelector:Boolean(payload.selectorId),widget,rect,targetFingerprint:realFingerprint(target),ancestorShapes:ancestors.map(realShape)});
      if(frameMode){
        const token=randomSelectorId().slice(-24);
        const parentOffset=await askParentOffset(token);
        if(!parentOffset)throw new Error('real_keys_frame_unsupported:frame_position_unknown');
        let parentIsTop=false; try{parentIsTop=window.parent===window.top;}catch{}
        return {ok:true,planId,url:location.href,rect,point,focusPoint,controls,token,parentOffset,parentIsTop};
      }
      return {ok:true,planId,url:location.href,rect,point,controls,...(chain.length?{frame:true}:{})};
    }
    const plan=realPlans.get(String(payload.planId||''));
    if(!plan||plan.expiresAt<=now)throw new Error('real_keys_target_changed:plan_expired_or_target_removed');
    if(plan.remote)return realRemotePhase(plan,phase,payload);
    if(phase==='after')return {ok:true,frame:true,after:realAfterInfo(plan.doc.activeElement,Number(payload.limit)||80)};
    if(plan.widget&&phase!=='point'&&plan.path.some((el,i)=>!el.isConnected||realFingerprint(el)!==plan.fingerprints[i]))realReanchorWidget(plan);
    if(plan.path.some(el=>!el.isConnected))throw new Error('real_keys_target_changed:target_removed');
    if(plan.path.some((el,i)=>realFingerprint(el)!==plan.fingerprints[i]))throw new Error('real_keys_target_changed:target_label_changed');
    const doc=plan.doc||document,inFrame=Boolean(plan.chain?.length)||frameMode,tag=inFrame?{frame:true}:{};
    if(phase==='point'){
      const p=plan.point;
      if(!frameMode&&(!p||p.x!==payload.point?.x||p.y!==payload.point?.y))throw new Error('real_keys_target_changed:point_mismatch');
      if(!p)throw new Error('real_keys_target_changed:point_mismatch');
      if(plan.chain?.length){
        const off=chainOffset(plan.chain);
        if(Math.abs(off.x-plan.offset.x)>0.5||Math.abs(off.y-plan.offset.y)>0.5)throw new Error('real_keys_target_changed:frame_moved');
        if(!realChainHits(plan.chain,p))throw new Error('real_keys_target_changed:element_under_point_changed');
      }
      const lp=plan.localPoint||p;
      if(doc.elementFromPoint(lp.x,lp.y)!==plan.hit)throw new Error('real_keys_target_changed:element_under_point_changed');
      // The pointer the browser moved must have landed on this target (frames only: proves the page offset).
      if(inFrame&&realLastMove&&realLastMove.t>=plan.created&&!plan.target.contains(realLastMove.target))throw new Error('real_keys_target_changed:pointer_landed_elsewhere');
      return {ok:true,...tag};
    }
    if(phase==='focus'&&plan.explicitSelector&&!plan.point)plan.target.focus?.();
    if(phase==='focus'||phase==='active'){
      if(plan.chain?.length){
        let ok=realActiveIs(plan.chain[0]);
        for(let i=1;ok&&i<plan.chain.length;i++)ok=plan.chain[i-1].contentDocument?.activeElement===plan.chain[i];
        if(!ok)throw new Error('real_keys_target_changed:keyboard_focus_elsewhere');
      }
      if(frameMode&&!doc.hasFocus()&&phase==='focus'&&plan.focusPoint)return {ok:true,frame:true,needsClick:true};
      const active=doc.activeElement;
      const segment=plan.widget&&plan.target.contains(active)&&active?.matches?.('input[role="spinbutton"]');
      if(!active||active.ownerDocument!==doc||active.getRootNode()!==doc||!plan.path.includes(active)&&!segment||!plan.target.contains(active)||['IFRAME','FRAME'].includes(active.tagName)){
        if(frameMode&&phase==='focus'&&plan.focusPoint)return {ok:true,frame:true,needsClick:true};
        throw new Error('real_keys_target_changed:keyboard_focus_elsewhere');
      }
      realMeta(active);
      if(plan.editableOnly&&!realEditable(active))throw new Error('real_keys_target_changed:focused_element_not_editable');
      return {ok:true,...tag};
    }
    throw new Error('real_keys_target_changed:unknown_phase');
  }
  // Each document on the way down must have the next iframe under the point.
  function realActiveIs(el) {
    let a=document.activeElement;
    for(let i=0;i<16&&a&&a!==el&&a.shadowRoot?.activeElement;i++)a=a.shadowRoot.activeElement;
    return a===el;
  }
  function realChainHits(chain,point) {
    let x=point.x,y=point.y,doc=document;
    for(const fe of chain){
      if(deepElementFromPoint(doc,x,y)!==fe)return false;
      const o=frameContentOffset(fe); x-=o.x; y-=o.y; doc=fe.contentDocument;
      if(!doc)return false;
    }
    return true;
  }
  async function realFrameAsk(frameId,payload) {
    const [r]=await frameRelay({id:'rt-'+randomSelectorId(),type:'real_target',payload:{...payload,frameMode:true}},frameId);
    const v=r?.value;
    if(!v)throw new Error('frame_gone: the frame of this selector is gone or did not answer; inspect again.');
    if(!v.ok)throw new Error(v.error||'real_keys_target_changed:frame_check_failed');
    return v.result||{};
  }
  async function realPrepareRemote(payload,frameId) {
    let fr=null,given=null;
    for(let attempt=0;attempt<2;attempt++){
      fr=await realFrameAsk(frameId,{phase:'prepare',selectorId:payload.selectorId,xRatio:payload.xRatio,editableOnly:payload.editableOnly});
      given=offsetGiven.get(String(fr.token||''));
      if(!given)throw new Error('real_keys_frame_unsupported:frame_position_unknown');
      const o=fr.parentOffset;
      // A direct child: the offset it was told must be the one this script measured.
      if(fr.parentIsTop&&(Math.abs(o.x-given.x)>0.5||Math.abs(o.y-given.y)>0.5))throw new Error('real_keys_target_changed:frame_position_spoofed');
      const p=fr.point||fr.focusPoint;
      const top={x:(p?p.x:fr.rect.left)+o.x,y:(p?p.y:fr.rect.top)+o.y};
      if(top.x>=0&&top.y>=0&&top.x<innerWidth&&top.y<innerHeight)break;
      if(attempt)throw new Error('real_keys_target_changed:point_outside_viewport');
      given.iframe.scrollIntoView?.({block:'center',inline:'center',behavior:'instant'});
      await sleep(120);
    }
    const o=fr.parentOffset,lr=fr.rect;
    const rect={left:lr.left+o.x,top:lr.top+o.y,width:lr.width,height:lr.height};
    let point=null;
    if(payload.xRatio!=null){
      point={x:rect.left+rect.width*payload.xRatio,y:rect.top+rect.height/2};
      if(deepElementFromPoint(document,point.x,point.y)!==given.iframe)throw new Error('real_keys_target_changed:point_covered_by_other_element');
    }
    const focusPoint=fr.focusPoint?{x:fr.focusPoint.x+o.x,y:fr.focusPoint.y+o.y}:null;
    const planId=randomSelectorId(),now=Date.now();
    realPlans.set(planId,{remote:{frameId,planId:fr.planId},iframe:given.iframe,offset:{x:given.x,y:given.y},parentIsTop:fr.parentIsTop,point,focusPoint,created:now,expiresAt:now+30000});
    return {ok:true,planId,url:location.href,rect,point,controls:fr.controls,frame:true};
  }
  async function realRemotePhase(plan,phase,payload) {
    if(!plan.iframe.isConnected)throw new Error('real_keys_target_changed:frame_removed');
    if(plan.parentIsTop){ const o=frameContentOffset(plan.iframe); if(Math.abs(o.x-plan.offset.x)>0.5||Math.abs(o.y-plan.offset.y)>0.5)throw new Error('real_keys_target_changed:frame_moved'); }
    const ask=extra=>realFrameAsk(plan.remote.frameId,{phase,planId:plan.remote.planId,limit:payload.limit,...extra});
    if(phase==='point'||phase==='focus_point'){
      const p=phase==='point'?plan.point:plan.focusPoint;
      if(!p||p.x!==payload.point?.x||p.y!==payload.point?.y)throw new Error('real_keys_target_changed:point_mismatch');
      if(deepElementFromPoint(document,p.x,p.y)!==plan.iframe)throw new Error('real_keys_target_changed:element_under_point_changed');
      if(phase==='focus_point')return {ok:true,frame:true};
      await ask();
      return {ok:true,frame:true};
    }
    if(phase==='after'){ const r=await ask(); return {ok:true,frame:true,after:r.after??null}; }
    if(phase==='focus'||phase==='active'){
      const r=await ask();
      if(r.needsClick&&plan.focusPoint)return {ok:true,frame:true,needsClick:true,clickPoint:plan.focusPoint};
      if(!realActiveIs(plan.iframe))throw new Error('real_keys_target_changed:keyboard_focus_elsewhere');
      return {ok:true,frame:true};
    }
    throw new Error('real_keys_target_changed:unknown_phase');
  }
  function pressAction(payload={}) { const key=String(payload.key||'').toUpperCase(),selectorId=String(payload.selectorId||''),el=selectorId?resolveSelector(selectorId):document.activeElement; const map={ESCAPE:'Escape',ENTER:'Enter',TAB:'Tab',SHIFT_TAB:'Tab',ARROW_UP:'ArrowUp',ARROW_DOWN:'ArrowDown',ARROW_LEFT:'ArrowLeft',ARROW_RIGHT:'ArrowRight',PAGE_UP:'PageUp',PAGE_DOWN:'PageDown',HOME:'Home',END:'End',SPACE:' '}; const domKey=map[key];if(!domKey)throw new Error(`Unsupported key ${key}`); if(key==='TAB'||key==='SHIFT_TAB'){focusTraversal(key==='SHIFT_TAB');return{ok:true,key,focusedTag:String(document.activeElement?.tagName||'').toLowerCase()};} if(key==='PAGE_DOWN'||key==='PAGE_UP')return{...scrollAction({selectorId,deltaY:(key==='PAGE_UP'?-1:1)*Math.max(200,innerHeight*.8)}),key}; if((key==='HOME'||key==='END')&&!selectorId)return{...scrollAction({deltaY:key==='HOME'?-1e7:1e7}),key}; if(!el)throw new Error('No focused/selected element for key action.'); el.focus?.(); const tag=String(el.tagName||'').toLowerCase(),type=String(el.type||'').toLowerCase(); if(key==='ENTER'&&(tag==='button'||tag==='a'))el.click(); else if(key==='ENTER'&&tag==='input'&&el.form)el.form.requestSubmit?.(); else if(key==='SPACE'&&(tag==='button'||type==='checkbox'||type==='radio'))el.click(); else {el.dispatchEvent(new KeyboardEvent('keydown',{key:domKey,bubbles:true,shiftKey:key==='SHIFT_TAB'}));el.dispatchEvent(new KeyboardEvent('keyup',{key:domKey,bubbles:true,shiftKey:key==='SHIFT_TAB'}));} return{ok:true,key,selectorId:selectorId||null,page:pageInfo()}; }
  function conditionMatches(condition={}) { const kind=String(condition.kind||''); if(kind==='url'){return(!condition.equals||location.href===condition.equals)&&(!condition.contains||location.href.includes(condition.contains));} if(kind==='title'){return(!condition.equals||document.title===condition.equals)&&(!condition.contains||document.title.includes(condition.contains));} if(kind==='text'){const needle=String(condition.contains||'');return openRoots().docs.some(doc=>String(doc.body?.innerText||'').includes(needle));} if(kind==='value'){const el=resolveSelector(String(condition.selectorId||''));return String(el.value??el.innerText??el.textContent??'')===String(condition.equals??'');} if(kind==='ready')return condition.state==='interactive'?(document.readyState==='interactive'||document.readyState==='complete'):document.readyState==='complete'; if(kind==='no-navigation')return location.href===String(condition.url||''); throw new Error(`Unsupported wait condition: ${kind}`); }
  async function waitFor(payload={}) { const condition=payload.condition||{},timeoutMs=Math.max(100,Math.min(Number(payload.timeoutMs||5000),15000)),started=Date.now();let lastError='';while(Date.now()-started<=timeoutMs){try{if(conditionMatches(condition))return{ok:true,condition,page:pageInfo(),waitedMs:Date.now()-started};}catch(error){lastError=String(error?.message||error);}await sleep(100);}throw new Error(`Condition not met within ${timeoutMs} ms${lastError?`: ${lastError}`:''}`); }
  async function execute(command){try{let result;
    const routed=IS_TOP&&FRAME_ROUTED.has(command.type)?FRAME_SELECTOR.exec(String(command.payload?.selectorId||'')):null;
    if(routed){ const [r]=await frameRelay({id:command.id,type:command.type,payload:command.payload},Number(routed[1])); const v=r?.value; if(!v)throw new Error('frame_gone: the frame of this selector is gone or did not answer; inspect again.'); if(v.ok)return {id:command.id,ok:true,result:{...(v.result||{}),frame:{frameId:r.frameId,url:safeText(r.url,300)}}}; return {id:command.id,ok:false,error:v.error||'Frame command failed.',result:v.result}; }
    if(command.type==='frame_text'){ if(reachableFromParent())return {id:command.id,ok:true,result:{skip:true}}; const text=openRoots().docs.map(doc=>{try{return String(doc.body?.innerText||'');}catch{return '';}}).join('\n\n').replace(/\n{3,}/g,'\n\n').trim().slice(0,30000); return {id:command.id,ok:true,result:{text}}; }
    if(command.type==='inspect'&&!IS_TOP&&reachableFromParent())return {id:command.id,ok:true,result:{skip:true}};
    if(command.type==='inspect')result=await inspectAll(command.payload);else if(command.type==='click')result=await click(command.payload);else if(command.type==='fill')result=await fill(command.payload);else if(command.type==='edit_text')result=await editText(command.payload);else if(command.type==='image_target')result=imageTarget(command.payload);else if(command.type==='image_target_cleanup')result=cleanupImageTarget(command.payload);else if(command.type==='upload_file')throw new Error('upload_requires_main_world');else if(command.type==='page_info')result=pageInfo();else if(command.type==='snapshot')result=snapshot({...command.payload,extraChunks:await frameTextChunks()});else if(command.type==='scroll')result=scrollAction(command.payload);else if(command.type==='focus')result=focusAction(command.payload);else if(command.type==='hover')result=hoverAction(command.payload);else if(command.type==='select')result=await selectAction(command.payload);else if(command.type==='press')result=pressAction(command.payload);else if(command.type==='real_target')result=await realTarget(command.payload);else if(command.type==='wait_for')result=await waitFor(command.payload);else throw new Error(`Unsupported Cốc Cốc bridge command: ${command.type}`);if(result?.ok===false)return {id:command.id,ok:false,error:result.error||'DOM edit failed',result};return {id:command.id,ok:true,result};}catch(error){return {id:command.id,ok:false,error:String(error?.message||error)};}}
  const executed = new Map();
  function executeOnce(command) {
    if (!command || typeof command.id !== 'string') return Promise.resolve({id:command?.id,ok:false,error:'bridge_missing: invalid command'});
    const existing = executed.get(command.id);
    if (existing) return existing.promise;
    const now = Date.now();
    for (const [id, entry] of executed) {
      if (entry.done && entry.expiresAt <= now) executed.delete(id);
    }
    // Never evict a live id merely to make room for another command.
    if (executed.size >= 2048) return Promise.resolve({id:command.id,ok:false,error:'page_slow: DOM command cache is full'});
    const entry = { done: false, expiresAt: now + 5 * 60 * 1000, promise: null };
    entry.promise = Promise.resolve().then(() => {
      if (command.expiresAt && command.expiresAt <= Date.now()) return {id:command.id,ok:false,error:'page_slow: Cốc Cốc DOM command expired.'};
      return execute(command);
    }).finally(() => { entry.done = true; });
    executed.set(command.id, entry);
    return entry.promise;
  }
  // A frame only answers the background (through executeScript): no pulse, no message listener.
  if (!IS_TOP) {
    globalThis.__nhdFrameExec = (command, frameId) => { selectorPrefix = 'cocsel-f' + Number(frameId) + '-'; return executeOnce({ ...command, id: String(command?.id || randomSelectorId()) + '@' + Number(frameId) }); };
    return;
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'NHD_COC_COC_DOM_EXEC' || sender.id !== chrome.runtime.id) return false;
    executeOnce(message.command).then(sendResponse, error => sendResponse({id:message.command?.id,ok:false,error:String(error?.message||error)}));
    return true;
  });
  async function pulse(){if(pulseInFlight)return;pulseInFlight=true;try{const response=await chrome.runtime.sendMessage({type:'NHD_COC_COC_DOM_PULSE',payload:{bridgeVersion:BRIDGE_VERSION,pageUrl:location.href,pageTitle:document.title,visible:document.visibilityState==='visible',focused:document.hasFocus()}});for(const command of response?.commands||[]){const result=await executeOnce(command);await chrome.runtime.sendMessage({type:'NHD_COC_COC_DOM_RESULT',payload:result});}}catch{}finally{pulseInFlight=false;}}
  document.addEventListener('visibilitychange',()=>{void pulse();});window.addEventListener('focus',()=>{void pulse();});setTimeout(()=>{void pulse();},150);setInterval(()=>{void pulse();},PULSE_MS);
})();
