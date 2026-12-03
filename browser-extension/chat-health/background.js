const DEFAULT_ENDPOINT = 'http://127.0.0.1:39100';
const TAB_MAP_KEY = 'nhdChatHealthTabMap';

async function endpoint() {
  const stored = await chrome.storage.local.get(['endpoint']);
  return String(stored.endpoint || DEFAULT_ENDPOINT).replace(/\/$/, '');
}

function buildTabKey(tabId, conversationId) { return `${Number.isInteger(tabId) ? tabId : 'unknown'}:${conversationId || 'unknown'}`; }
async function detectBrand() {
  const hints = navigator.userAgentData;
  const normalize = brand => String(brand || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const names = entries => Array.isArray(entries) ? entries.map(item => normalize(item?.brand)) : [];
  const vendor = brands => {
    if (brands.some(name => name.includes('coccoc'))) return 'coccoc';
    if (brands.some(name => name.includes('microsoftedge'))) return 'edge';
    if (brands.some(name => name.includes('opera'))) return 'opera';
    if (brands.some(name => name.includes('vivaldi'))) return 'vivaldi';
    if (brands.some(name => name.includes('brave'))) return 'brave';
    if (brands.some(name => name === 'firefox')) return 'firefox';
    return null;
  };
  let brands = names(hints?.brands);
  const lowVendor = vendor(brands);
  if (lowVendor) return lowVendor;
  // The abbreviated list can omit the real vendor. Never mistake Chromium for Chrome.
  if (typeof hints?.getHighEntropyValues === 'function') {
    try {
      const full = await hints.getHighEntropyValues(['fullVersionList']);
      brands = [...brands, ...names(full?.fullVersionList)];
    } catch {} // Older browsers or restricted Client Hints: use the available list.
  }
  const fullVendor = vendor(brands);
  if (fullVendor) return fullVendor;
  if (brands.includes('googlechrome')) return 'chrome';
  if (brands.includes('chromium')) return 'chromium';
  // Legacy UA fallback when Client Hints do not provide a recognizable brand.
  const ua = navigator.userAgent || '';
  if (/coc_coc_browser|coccoc/i.test(ua)) return 'coccoc';
  if (/Edg\//.test(ua)) return 'edge';
  if (/OPR\//.test(ua)) return 'opera';
  if (/Vivaldi/i.test(ua)) return 'vivaldi';
  if (typeof navigator.brave !== 'undefined') return 'brave';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Chromium\//.test(ua)) return 'chromium';
  if (!brands.length && /Chrome\//.test(ua)) return 'chrome';
  return 'unknown';
}
let browserIdPromise = null;
let browserBrandPromise = null;
async function browserIdentity() {
  // Sync, poll, and pulse can start at once; persist exactly one identity.
  if (!browserIdPromise) browserIdPromise = (async () => {
    const stored = await chrome.storage.local.get(['browserId']);
    let browserId = String(stored.browserId || '');
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(browserId)) {
      browserId = 'b-' + crypto.randomUUID().replace(/-/g, '').slice(0, 24);
      await chrome.storage.local.set({ browserId });
    }
    return browserId;
  })().catch(error => { browserIdPromise = null; throw error; });
  const browserId = await browserIdPromise;
  const stored = await chrome.storage.local.get(['browserLabel']);
  // Brand is stable for the worker lifetime; the editable label is read afresh on every request.
  if (!browserBrandPromise) browserBrandPromise = detectBrand().catch(error => { browserBrandPromise = null; throw error; });
  return { browserId, browser: await browserBrandPromise, browserLabel: String(stored.browserLabel || '').slice(0, 60), userAgent: (navigator.userAgent || '').slice(0, 300) };
}
async function withIdentity(path, init) {
  if (!path.startsWith('/api/coc-coc-bridge/') || typeof init.body !== 'string') return init;
  // Never silently impersonate the legacy bridge if storage/identity fails.
  return { ...init, body: JSON.stringify({ ...JSON.parse(init.body), ...(await browserIdentity()) }) };
}
async function jsonFetch(path, rawInit = {}) {
  const base = await endpoint();
  const init = await withIdentity(path, rawInit);
  const response = await fetch(`${base}${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
  if (!response.ok) throw new Error(`NHD MCP returned HTTP ${response.status}`);
  return response.json();
}
async function sendTelemetry(payload) { return jsonFetch('/api/chat-health/report', { method: 'POST', body: JSON.stringify(payload) }); }
async function sendDomPulse(payload, tab) {
  const tabId = Number.isInteger(tab?.id) ? tab.id : null;
  if (!Number.isInteger(tabId)) return { ok: false, commands: [] };
  return jsonFetch('/api/coc-coc-bridge/pulse', { method: 'POST', body: JSON.stringify({ ...payload, tabId, windowId: Number.isInteger(tab?.windowId) ? tab.windowId : null, active: Boolean(tab?.active), title: tab?.title || payload?.pageTitle || '', url: tab?.url || payload?.pageUrl || '' }) });
}
async function sendDomResult(payload, imageResult = false) { return jsonFetch(imageResult ? '/api/coc-coc-bridge/image-result' : '/api/coc-coc-bridge/result', { method: 'POST', body: JSON.stringify(payload || {}) }); }
async function closeDomTab(tabId) { if (Number.isInteger(tabId)) { try { await jsonFetch('/api/coc-coc-bridge/tab-closed', { method: 'POST', body: JSON.stringify({ tabId }) }); } catch {} } }

function tabMeta(tab) { return { tabId: tab.id, windowId: tab.windowId, url: tab.url || '', title: tab.title || '', active: Boolean(tab.active), pinned: Boolean(tab.pinned), audible: Boolean(tab.audible), status: tab.status || '', incognito: Boolean(tab.incognito), discarded: Boolean(tab.discarded) }; }
async function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Fixed CDP operations for explicit media attachment; no caller-supplied script.
async function uploadPageOperation(operation, payload = {}) {
  // Self-contained: serialized by CDP or injected as a fixed function in MAIN world.
  const fail = (error, previewCount = 0) => ({ ok: false, verified: false, error, previewCount });
  const fresh = () => location.href === payload.expectedUrl && (!payload.expiresAt || payload.expiresAt > Date.now());
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const isFile = node => node?.type === 'file' && !node.disabled && node.getAttribute('aria-disabled') !== 'true';
  function findUploadTarget(selector) {
    const isFile = node => node?.matches?.('input[type=file]') && !node.disabled && node.getAttribute('aria-disabled') !== 'true';
    if (selector !== 'auto') {
      const nodes = document.querySelectorAll(selector);
      if (nodes.length !== 1) return null;
      const node = nodes[0];
      if (isFile(node)) return node;
      const matches = Array.from(node.querySelectorAll('input[type=file]')).filter(isFile);
      return matches.length === 1 ? matches[0] : null;
    }
    const inputs = Array.from(document.querySelectorAll('input[type=file]')).filter(isFile);
    const label = /Thêm ảnh\/video|Thêm ảnh|Add photo\/video|Add photos/i;
    const score = input => {
      const media = /image|video/i.test(input.accept || '') ? 10 : 0;
      if (Array.from(input.labels || []).some(el => label.test(el.getAttribute('aria-label') || el.textContent || ''))) return 100 + media;
      let parent = input.parentElement;
      for (let depth = 0; parent && depth < 5; depth++, parent = parent.parentElement) {
        if (Array.from(parent.querySelectorAll('button,[role=button],[aria-label],label')).some(el =>
          label.test(el.getAttribute('aria-label') || el.textContent || ''))) return 100 - 15 * depth + media;
      }
      return media;
    };
    const candidates = inputs.map(input => ({ input, rank: score(input) })).sort((a,b) => b.rank-a.rank);
    // A non-unique best target is ambiguous; never attach to a guessed input.
    return candidates.length && (candidates.length===1 || candidates[0].rank>candidates[1].rank) ? candidates[0].input : null;
  }
  async function captureUploadInput() {
    const label = /^(Thêm ảnh\/video|Thêm ảnh|Add photo\/video|Add photos?)$/i;
    const buttons = Array.from(document.querySelectorAll('button,[role=button]')).filter(el =>
      [el.innerText, el.getAttribute('aria-label')].some(value => label.test(String(value || '').trim())));
    if (buttons.length !== 1 || buttons[0].disabled || buttons[0].getAttribute('aria-disabled') === 'true' || !fresh()) return null;
    const proto = HTMLInputElement.prototype;
    const originalClick = HTMLInputElement.prototype.click;
    const originalPicker = HTMLInputElement.prototype.showPicker;
    const clickDescriptor = Object.getOwnPropertyDescriptor(proto, 'click');
    const pickerDescriptor = Object.getOwnPropertyDescriptor(proto, 'showPicker');
    const captured = new Set();
    const intercept = input => { if (isFile(input)) captured.add(input); };
    const captureClick = event => {
      if (event.target?.type === 'file') { event.preventDefault(); intercept(event.target); }
    };
    let listenerAttached = false;
    try {
      proto.click = function(...args) {
        if (this.type === 'file') { intercept(this); return; }
        return Reflect.apply(originalClick, this, args);
      };
      proto.showPicker = function(...args) {
        if (this.type === 'file') { intercept(this); return; }
        return Reflect.apply(originalPicker, this, args);
      };
      document.addEventListener('click', captureClick, true);
      listenerAttached = true;
      buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      const deadline = Date.now() + 2000;
      while (!captured.size && fresh() && Date.now() < deadline) await sleep(Math.min(50, Math.max(0, deadline - Date.now())));
      return fresh() && captured.size === 1 ? [...captured][0] : null;
    } finally {
      try {
        if (clickDescriptor) Object.defineProperty(proto, 'click', clickDescriptor);
        else delete proto.click;
      } finally {
        try {
          if (pickerDescriptor) Object.defineProperty(proto, 'showPicker', pickerDescriptor);
          else delete proto.showPicker;
        } finally {
          if (listenerAttached) document.removeEventListener('click', captureClick, true);
        }
      }
    }
  }
  async function resolveTarget(selector) {
    const input = findUploadTarget(selector);
    if (input) return { input, captured: false };
    // Do not click a picker when DOM file inputs exist but the target is ambiguous.
    if (selector !== 'auto' || document.querySelectorAll('input[type=file]').length) return null;
    const capturedInput = await captureUploadInput();
    return capturedInput ? { input: capturedInput, captured: true } : null;
  }
  const media = () => Array.from(document.querySelectorAll('img,video'));
  const previewCount = baseline => media().filter(el => !baseline.includes(el) && el.getClientRects().length > 0 &&
    (Number(el.naturalWidth) > 0 || Number(el.readyState) > 0)).length;
  if (!fresh()) return operation === 'datatransfer' ? fail('upload_target_changed') : null;
  if (operation === 'baseline') return media();
  if (operation === 'preview') {
    const count = previewCount(payload.baseline);
    return { verified: count > 0, previewCount: count };
  }
  const selector = String(payload.selector || 'auto');
  if (operation === 'target') return resolveTarget(selector);
  if (operation !== 'datatransfer') return fail('upload_method_invalid');
  const mime = { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', mp4:'video/mp4', mov:'video/quicktime', m4v:'video/x-m4v', webm:'video/webm' };
  const name = String(payload.fileName || ''), ext = name.split('.').pop().toLowerCase();
  if (!name || /[\\/:]/.test(name) || !Object.hasOwn(mime, ext) || typeof payload.base64 !== 'string' ||
      !Number.isSafeInteger(payload.size) || payload.size < 0 || payload.size > 25*1024*1024 ||
      payload.base64.length > 4*Math.ceil(25*1024*1024/3)) return fail('upload_payload_invalid');
  let transfer;
  try {
    const decoded = atob(payload.base64);
    if (decoded.length !== payload.size) return fail('upload_payload_invalid');
    transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(decoded, char => char.charCodeAt(0))], name, { type: mime[ext] }));
  } catch { return fail('upload_payload_invalid'); }
  let target, dropTarget;
  try {
    target = await resolveTarget(selector);
    if (!target && selector !== 'auto') {
      const nodes = document.querySelectorAll(selector);
      const custom = nodes.length === 1 ? nodes[0] : null;
      if (custom && !custom.matches('input,textarea,select,button,a') && !custom.querySelector('input[type=file]') && custom.getAttribute('aria-disabled') !== 'true') dropTarget = custom;
    }
  } catch { return fail('file_input_not_found'); }
  if (!target && !dropTarget) return fail('file_input_not_found');
  const before = media();
  const input = target?.input;
  try {
    if (!fresh() || (input ? (!isFile(input) || (!target.captured && !input.isConnected)) : !dropTarget.isConnected)) return fail('upload_target_changed');
    if (input) {
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      for (const type of ['dragenter','dragover','drop']) dropTarget.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  } catch { return fail('upload_datatransfer_failed'); }
  const deadline = Date.now() + Math.max(0, Math.min(Number(payload.waitPreviewMs) || 0, 60000));
  let count = 0;
  do {
    if (!fresh()) return fail('upload_target_changed', count);
    count = previewCount(before);
    if (count > 0) return { ok: true, verified: true, previewCount: count };
    if (Date.now() >= deadline) break;
    await sleep(Math.min(200, Math.max(0, deadline - Date.now())));
  } while (true);
  return fail('preview_not_seen', count);
}
async function uploadWithDebugger(command, tab) {
  const p = command.payload || {};
  const target = { tabId: tab.id };
  const fail = (error, fallbackSafe = false, previewCount = 0) => ({ ok: false, verified: false, error, fallbackSafe, previewCount });
  let attached = false, mutationStarted = false, resolvingTarget = false, selection;
  const fresh = () => !command.expiresAt || command.expiresAt > Date.now();
  const pagePayload = { expectedUrl: p.expectedUrl, selector: p.selector, expiresAt: command.expiresAt };
  const evaluate = async (op) => {
    const response = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
      expression: '(' + uploadPageOperation.toString() + ')(' + JSON.stringify(op) + ',' + JSON.stringify(pagePayload) + ')',
      awaitPromise: true, objectGroup: 'nhd-upload'
    });
    if (response.exceptionDetails) throw new Error('upload_target_error');
    return response.result;
  };
  const call = (objectId, functionDeclaration, args = [], returnByValue = true) =>
    chrome.debugger.sendCommand(target, 'Runtime.callFunctionOn', { objectId, functionDeclaration, arguments: args, returnByValue, awaitPromise: true, objectGroup: 'nhd-upload' });
  const valid = result => !result.exceptionDetails && result.result?.value === true;
  try {
    try { await chrome.debugger.attach(target, '1.3'); attached = true; }
    catch (error) {
      return fail(/already attached|another debugger|being debugged/i.test(String(error?.message || error)) ? 'debugger_busy' : 'debugger_unavailable', true);
    }
    const current = await chrome.tabs.get(tab.id);
    if (!fresh() || current.url !== p.expectedUrl || current.discarded) return fail('upload_target_changed');
    resolvingTarget = true;
    selection = await evaluate('target');
    resolvingTarget = false;
    if (!selection?.objectId || selection.subtype === 'null') return fail('file_input_not_found', true);
    const input = await call(selection.objectId, 'function(){return this.input;}', [], false);
    if (input.exceptionDetails || !input.result?.objectId || input.result.subtype === 'null') return fail('file_input_not_found', true);
    const baseline = await evaluate('baseline');
    if (!baseline?.objectId || !fresh()) return fail('upload_target_changed');
    const preflight = await call(selection.objectId, 'function(expectedUrl){const input=this.input;return location.href===expectedUrl && (input.isConnected || this.captured===true) && input.type==="file" && !input.disabled && input.getAttribute("aria-disabled")!=="true";}', [{ value: p.expectedUrl }]);
    if (!valid(preflight) || !fresh() || (await chrome.tabs.get(tab.id)).url !== p.expectedUrl) return fail('upload_target_changed');
    // Observe native CDP events so a detached picker gets only missing events, never duplicates.
    const observe = await call(selection.objectId, 'function(){if(this.captured){this.seen=new Set();this.listener=e=>this.seen.add(e.type);for(const type of ["input","change"])this.input.addEventListener(type,this.listener,true);}return true;}');
    if (!valid(observe) || !fresh()) return fail('upload_target_changed');
    mutationStarted = true;
    await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', { files: [p.path], objectId: input.result.objectId });
    const events = await call(selection.objectId, 'function(expectedUrl,expiresAt){if(location.href!==expectedUrl || (expiresAt && Date.now()>=expiresAt))return false;if(this.captured){if(!this.seen.has("change")&&!this.input.files?.length)return false;for(const type of ["input","change"])if(!this.seen.has(type))this.input.dispatchEvent(new Event(type,{bubbles:true}));}return true;}', [{ value: p.expectedUrl }, { value: command.expiresAt || 0 }]);
    if (!valid(events)) return fail('upload_verification_failed');
    const deadline = Date.now() + Math.max(0, Math.min(Number(p.waitPreviewMs) || 0, 60000));
    let count = 0;
    do {
      const check = await call(baseline.objectId,
        'function(expectedUrl){return (' + uploadPageOperation.toString() + ')("preview",{expectedUrl,baseline:this});}',
        [{ value: p.expectedUrl }]);
      if (check.exceptionDetails) return fail('upload_verification_failed');
      const value = check.result?.value;
      if (!value) return fail('upload_target_changed');
      count = Number(value.previewCount) || 0;
      if (value.verified) return { ok: true, verified: true, previewCount: count };
      if (Date.now() >= deadline || !fresh()) break;
      await sleep(Math.min(200, Math.max(0, deadline - Date.now())));
    } while (true);
    return fail('preview_not_seen', false, count);
  } catch {
    return fail(mutationStarted ? 'upload_debugger_failed' : 'upload_target_error', !mutationStarted && !resolvingTarget);
  } finally {
    if (attached) {
      if (selection?.objectId) await call(selection.objectId, 'function(){if(this.listener)for(const type of ["input","change"])this.input.removeEventListener(type,this.listener,true);return true;}').catch(() => {});
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
}

async function executeFileUpload(command, tabId) {
  const p = command.payload || {};
  const fail = error => ({ ok: false, verified: false, previewCount: 0, error });
  if (p.method !== 'debugger' && p.method !== 'datatransfer') return fail('upload_method_invalid');
  const tab = await chrome.tabs.get(tabId);
  if (tab.discarded || !/^https?:\/\//i.test(tab.url || '') || tab.url !== p.expectedUrl) return fail('upload_target_changed');
  if (command.expiresAt && command.expiresAt <= Date.now()) return fail('upload_target_changed');
  const release = await protectTab(tab);
  try {
    if (p.method === 'debugger') {
      if (typeof p.path !== 'string' || !p.path || !Number.isSafeInteger(p.size) || p.size < 0 || p.size > 1024 * 1024 * 1024) return fail('upload_payload_invalid');
      return await uploadWithDebugger(command, tab);
    }
    // Never retry a MAIN-world action after an ambiguous response.
    const results = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN',
      func: uploadPageOperation, args: ['datatransfer', { ...p, expiresAt: command.expiresAt || 0 }] });
    return results.length === 1 && results[0].result ? results[0].result : fail('upload_failed');
  } catch { return fail('upload_failed'); }
  finally { await release().catch(() => {}); }
}

// Fixed MAIN-world image capture, not arbitrary caller JavaScript.
async function saveImagePageOperation(payload = {}) {
  const max = 25 * 1024 * 1024;
  const fail = (error, reason) => ({ ok: false, error, ...(reason ? {reason} : {}) });
  const fresh = () => location.href === payload.expectedUrl && (!payload.expiresAt || payload.expiresAt > Date.now());
  const roots = [document];
  for (let i = 0; i < roots.length; i++) {
    for (const node of roots[i].querySelectorAll('*')) {
      if (node.shadowRoot && !roots.includes(node.shadowRoot)) roots.push(node.shadowRoot);
      if (String(node.tagName || '').toLowerCase() === 'iframe') {
        try { if (node.contentDocument && !roots.includes(node.contentDocument)) roots.push(node.contentDocument); } catch {}
      }
    }
  }
  const images = [...new Set(roots.flatMap(root => Array.from(root.querySelectorAll('img'))))];
  const srcOf = img => String(img?.currentSrc || img?.src || '');
  const loaded = img => img?.isConnected && img.naturalWidth > 0 && img.naturalHeight > 0 && !!srcOf(img);
  function visibleArea(img) {
    if (!loaded(img)) return 0;
    try {
      let el = img, view = img.ownerDocument.defaultView, rect = img.getBoundingClientRect();
      let area = Infinity;
      while (view) {
        const style = view.getComputedStyle(el); for(let ancestor=el.parentElement||el.getRootNode?.()?.host;ancestor;ancestor=ancestor.parentElement||ancestor.getRootNode?.()?.host){const s=view.getComputedStyle(ancestor);if(s.display==='none'||s.visibility!=='visible'||Number(s.opacity)===0)return 0;}
        if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return 0;
        const width = Math.max(0, Math.min(rect.right, view.innerWidth) - Math.max(rect.left, 0));
        const height = Math.max(0, Math.min(rect.bottom, view.innerHeight) - Math.max(rect.top, 0));
        area = Math.min(area, width * height);
        if (view === window) return area;
        el = view.frameElement;
        if (!el) return 0;
        rect = el.getBoundingClientRect(); view = el.ownerDocument.defaultView;
      }
    } catch {}
    return 0;
  }
  let img, candidates = 0;
  if (payload.target) {
    const t = payload.target, attr = 'data-nhd-save-image-target';
    if (typeof t.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(t.nonce)) return fail('image_not_found','target_missing');
    const matches = images.filter(node => node.getAttribute(attr) === t.nonce);
    // Consume every matching marker synchronously before any validation/read.
    // Duplicate markers fail closed, and the same nonce can never be replayed.
    for (const node of matches) node.removeAttribute(attr);
    if (!fresh()) return fail('image_read_failed');
    if (!matches.length) return fail('image_not_found','target_missing');
    if (matches.length !== 1) return fail('image_not_found','multiple_matches');
    img = matches[0];
    if (!img.isConnected) return fail('image_not_found','target_missing');
    if (srcOf(img) !== t.src) return fail('image_not_found','src_changed');
    if (String(img.getAttribute('alt')??'') !== t.alt || String(img.getAttribute('aria-label')??'') !== t.ariaLabel) return fail('image_not_found','identity_changed');
    if (!loaded(img)) return fail('image_not_found','not_loaded');
    candidates = 1;
  } else if (!fresh()) return fail('image_read_failed');
  else if (payload.selector !== undefined) {
    let matches;
    try { matches = [...new Set(roots.flatMap(root => Array.from(root.querySelectorAll(payload.selector))))]; } catch { return fail('image_not_found'); }
    if (matches.length !== 1 || String(matches[0].tagName || '').toLowerCase() !== 'img' || !loaded(matches[0])) return fail('image_not_found');
    img = matches[0]; candidates = 1;
  } else {
    const needle = String(payload.altContains ?? '').toLowerCase();
    const matches = images.filter(node => !needle || [node.getAttribute('alt'),node.getAttribute('aria-label')].some(value => String(value || '').toLowerCase().includes(needle)))
      .map(node => ({ node, area: visibleArea(node) })).filter(item => item.area > 0).sort((a,b) => b.area - a.area);
    candidates = matches.length;
    img = matches[0]?.node;
    if (!img) return fail('image_not_found');
  }
  const src = srcOf(img);
  const kind = /^(blob|https|data):/i.exec(src)?.[1]?.toLowerCase();
  if (!kind) return fail('image_read_failed');
  const naturalWidth = img.naturalWidth, naturalHeight = img.naturalHeight;
  const unchanged = () => fresh() && img.isConnected && srcOf(img) === src && img.naturalWidth === naturalWidth && img.naturalHeight === naturalHeight;
  const readBlob = blob => new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('image_read_failed'));
    reader.onload = () => {
      const data = String(reader.result || ''), marker = data.indexOf(';base64,');
      if (marker < 0) reject(new Error('image_read_failed')); else resolve(data.slice(marker+8));
    };
    reader.readAsDataURL(blob);
  });
  try {
    const response = await img.ownerDocument.defaultView.fetch(src);
    if (!response.ok) throw new Error('fetch_failed');
    if (Number(response.headers.get('content-length')) > max) return fail('image_too_large');
    let blob;
    if (response.body?.getReader) {
      const reader = response.body.getReader(), pieces = []; let size = 0;
      try {
        for (;;) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > max) { await reader.cancel().catch(()=>{}); return fail('image_too_large'); }
          pieces.push(value);
        }
      } finally { reader.releaseLock(); }
      blob = new Blob(pieces, {type:String(response.headers.get('content-type') || '').split(';')[0]});
    } else blob = await response.blob();
    if (blob.size > max) return fail('image_too_large');
    if (!blob.size) throw new Error('fetch_failed');
    const mime = blob.type.toLowerCase().split(';')[0];
    if (!['image/png','image/jpeg','image/webp','image/gif'].includes(mime)) return fail('image_type_mismatch');
    const base64 = await readBlob(blob);
    if (!unchanged()) return fail('image_read_failed');
    return {ok:true,base64,mime,naturalWidth,naturalHeight,src_kind:kind,method:'fetch',candidates};
  } catch {
    // Canvas fallback only for failed reads of the same image; tainted canvas
    // throws, and no alternate target is selected or clicked.
    try {
      if (!unchanged()) return fail('image_read_failed');
      if (naturalWidth * naturalHeight > 64 * 1024 * 1024) return fail('image_too_large');
      const canvas = img.ownerDocument.createElement('canvas');
      canvas.width = naturalWidth; canvas.height = naturalHeight;
      canvas.getContext('2d').drawImage(img,0,0);
      const data = canvas.toDataURL('image/png'), prefix = 'data:image/png;base64,';
      if (!data.startsWith(prefix)) return fail('image_read_failed');
      const base64 = data.slice(prefix.length);
      if (base64.length > Math.ceil(max/3)*4) return fail('image_too_large');
      if (!unchanged()) return fail('image_read_failed');
      return {ok:true,base64,mime:'image/png',naturalWidth,naturalHeight,src_kind:kind,method:'canvas',candidates};
    } catch { return fail('image_read_failed'); }
  }
}

async function executeSaveImage(command, tabId) {
  const p = command.payload || {}, fail = (error, reason) => ({ok:false,error,...(reason ? {reason} : {})});
  const reasons = ['selector_expired','identity_changed','not_img','src_changed','target_missing','not_loaded','multiple_matches'];
  let release, nonce;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.discarded || !/^https?:\/\//i.test(tab.url || '') || tab.url !== p.expectedUrl || (command.expiresAt && command.expiresAt <= Date.now())) return fail('image_read_failed');
    release = await protectTab(tab);
    let target;
    if (p.selectorId) {
      nonce = crypto.randomUUID().replace(/-/g,'');
      const id=command.id+'-image-target';
      let prepared;
      try {
        prepared=await chrome.tabs.sendMessage(tabId,{type:'NHD_COC_COC_DOM_EXEC',command:{id,type:'image_target',payload:{selectorId:p.selectorId,expectedUrl:p.expectedUrl,nonce,expiresAt:command.expiresAt},expiresAt:command.expiresAt}},{frameId:0});
      } catch { return fail('image_not_found','target_missing'); }
      if (prepared?.id!==id) return fail('image_not_found','target_missing');
      if (prepared.ok!==true || prepared.result?.ok!==true) {
        const reason=prepared.result?.reason;
        return fail('image_not_found',reasons.includes(reason)?reason:((command.expiresAt && command.expiresAt<=Date.now())?'selector_expired':'target_missing'));
      }
      if (prepared.result.nonce!==nonce) return fail('image_not_found','target_missing');
      target=prepared.result;
    }
    const results = await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:saveImagePageOperation,args:[{selector:p.selector,altContains:p.altContains,expectedUrl:p.expectedUrl,expiresAt:command.expiresAt||0,target}]});
    const after = await chrome.tabs.get(tabId);
    if (after.url !== p.expectedUrl || after.discarded) return fail('image_read_failed');
    return results.length === 1 && results[0].result ? results[0].result : fail('image_read_failed');
  } catch { return fail('image_read_failed'); }
  finally {
    // This removes only our marker, even on injection/response failure. It is
    // not a retry of the capture; content-script expiry is the fallback.
    if (nonce) {
      try { await chrome.tabs.sendMessage(tabId,{type:'NHD_COC_COC_DOM_EXEC',command:{id:command.id+'-image-cleanup',type:'image_target_cleanup',payload:{nonce}}},{frameId:0}); } catch {}
    }
    if (release) await release().catch(()=>{});
  }
}

// Real keyboard input is bounded to the inspected top-frame plan; no replay.
const REAL_KEY_MAP = {
  DIGIT_0:['0','Digit0',48], DIGIT_1:['1','Digit1',49], DIGIT_2:['2','Digit2',50], DIGIT_3:['3','Digit3',51], DIGIT_4:['4','Digit4',52],
  DIGIT_5:['5','Digit5',53], DIGIT_6:['6','Digit6',54], DIGIT_7:['7','Digit7',55], DIGIT_8:['8','Digit8',56], DIGIT_9:['9','Digit9',57],
  ARROW_UP:['ArrowUp','ArrowUp',38], ARROW_DOWN:['ArrowDown','ArrowDown',40], ARROW_LEFT:['ArrowLeft','ArrowLeft',37], ARROW_RIGHT:['ArrowRight','ArrowRight',39],
  ENTER:['Enter','Enter',13], TAB:['Tab','Tab',9], SHIFT_TAB:['Tab','Tab',9,8], ESCAPE:['Escape','Escape',27],
  BACKSPACE:['Backspace','Backspace',8], DELETE:['Delete','Delete',46], HOME:['Home','Home',36], END:['End','End',35],
  PAGE_UP:['PageUp','PageUp',33], PAGE_DOWN:['PageDown','PageDown',34], SPACE:[' ','Space',32]
};
function realKeySpec(key, literal=false) {
  let spec;
  if(!literal&&Object.hasOwn(REAL_KEY_MAP,key))spec=REAL_KEY_MAP[key];
  else if(literal){
    if(/^[0-9]$/.test(key))spec=REAL_KEY_MAP['DIGIT_'+key];
    else if(/^[A-Za-z]$/.test(key))spec=[key,'Key'+key.toUpperCase(),key.toUpperCase().charCodeAt(0),/^[A-Z]$/.test(key)?8:0];
    else spec=({' ':REAL_KEY_MAP.SPACE,':':[':','Semicolon',186,8],'.':['.','Period',190],'/':['/','Slash',191],'-':['-','Minus',189]})[key];
  }
  if(!spec)throw new Error('real_keys_failed');
  const [domKey,code,vk,modifiers=0]=spec;
  const common={key:domKey,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers};
  return [{...common,type:domKey.length===1?'keyDown':'rawKeyDown',...(domKey.length===1?{text:domKey,unmodifiedText:domKey}:{})},{...common,type:'keyUp'}];
}
function realKeysAfter(expectedUrl){
  if(window!==top||location.href!==expectedUrl)return null;
  const el=document.activeElement;
  if(!el||el.ownerDocument!==document||['IFRAME','FRAME'].includes(el.tagName))return null;
  const tag=String(el.tagName||'').toLowerCase(),role=String(el.getAttribute('role')||'').slice(0,100);
  const hints=[el.type,el.name,el.id,el.getAttribute('autocomplete'),el.getAttribute('aria-label'),el.getAttribute('placeholder'),...Array.from(el.labels||[],l=>l.innerText)].join(' ');
  if(/\b(password|passcode|otp|cvv|cvc|card|bank|routing|secret|token|one-time-code|cc-number|cc-csc|current-password|new-password|file)\b/i.test(hints))return {tag,role,redacted:true};
  const bounded=value=>String(value??'').slice(0,80);
  return {tag,role,'aria-valuenow':bounded(el.getAttribute('aria-valuenow')),'aria-valuetext':bounded(el.getAttribute('aria-valuetext')),
    ...('value' in el?{value:bounded(el.value)}:{}),innerText:['body','html'].includes(tag)?'':bounded(el.innerText)};
}
async function executeRealKeys(command,tabId){
  const p=command.payload||{},target={tabId},fail=error=>({ok:false,error});
  let attached=false,release=null,sequence=0;
  try{
    if(typeof p.planId!=='string'||typeof p.expectedUrl!=='string'||!/^https?:\/\//i.test(p.expectedUrl))return fail('real_keys_failed');
    const literal=p.text!==undefined;
    if(literal?(typeof p.text!=='string'||p.text.length<1||p.text.length>20||/[^0-9A-Za-z :.\/-]/.test(p.text)||p.keys!==undefined):(!Array.isArray(p.keys)||p.keys.length!==1))return fail('real_keys_failed');
    const keys=literal?[...p.text]:p.keys;
    const events=keys.map(key=>realKeySpec(key,literal));
    if(events.length*2>40)return fail('real_keys_failed');
    const fresh=async()=>{
      const current=await chrome.tabs.get(tabId);
      return !current.discarded&&current.url===p.expectedUrl&&Number(command.expiresAt)>Date.now();
    };
    if(!await fresh())return fail('real_keys_target_changed');
    const tab=await chrome.tabs.get(tabId);
    release=await protectTab(tab);
    try {await chrome.debugger.attach(target,'1.3');attached=true;}
    catch(error){return fail(/already attached|another debugger|being debugged/i.test(String(error?.message||error))?'debugger_busy':'debugger_unavailable');}
    const guard=async(phase,point)=>{
      if(!await fresh())return false;
      const id=command.id+'-real-'+(++sequence);
      const response=await chrome.tabs.sendMessage(tabId,{type:'NHD_COC_COC_DOM_EXEC',command:{id,type:'real_target',expiresAt:command.expiresAt,payload:{phase,expectedUrl:p.expectedUrl,planId:p.planId,point}}},{frameId:0});
      return response?.id===id&&response.ok===true&&response.result?.ok===true&&await fresh();
    };
    if(p.point){
      const {x,y}=p.point;
      if(!Number.isFinite(x)||!Number.isFinite(y)||!await guard('point',p.point))return fail('real_keys_target_changed');
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none'});
      if(!await guard('point',p.point))return fail('real_keys_target_changed');
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
      if(!await guard('active'))return fail('real_keys_target_changed');
    }else if(!await guard(p.continue===true?'active':'focus'))return fail('real_keys_target_changed');
    for(let i=0;i<events.length;i++){
      if(!await guard('active'))return fail('real_keys_target_changed');
      const [down,up]=events[i];
      await chrome.debugger.sendCommand(target,'Input.dispatchKeyEvent',down);
      await chrome.debugger.sendCommand(target,'Input.dispatchKeyEvent',up);
      if(i+1<events.length)await sleep(30);
    }
    if(!await fresh())return fail('real_keys_target_changed');
    const after=await chrome.debugger.sendCommand(target,'Runtime.evaluate',{expression:'('+realKeysAfter.toString()+')('+JSON.stringify(p.expectedUrl)+')',returnByValue:true});
    if(after.exceptionDetails||!after.result?.value||!await fresh())return fail('real_keys_target_changed');
    return {ok:true,after:after.result.value,keysSent:keys.length};
  }catch{return fail('real_keys_failed');}
  finally{
    if(attached)await chrome.debugger.detach(target).catch(()=>{});
    if(release)await release().catch(()=>{});
  }
}

async function executeBackgroundCommand(command) {
  const payload = command.payload || {};
  if (command.type === 'screenshot') {
    const requested = Number(payload.tabId);
    const target = Number.isInteger(requested) ? await chrome.tabs.get(requested) : (await chrome.tabs.query({ lastFocusedWindow: true })).find(tab => tab.active);
    if (!Number.isInteger(target?.id) || !/^https?:\/\//i.test(target.url || '')) throw new Error('Screenshot target must be an HTTP/HTTPS Cốc Cốc tab.');
    const inactiveError = 'cần tab hiện: screenshot chỉ chụp được tab đang hiện; dùng snapshot/inspect cho tab nền';
    if (!target.active) throw new Error(inactiveError);
    const dataUrl = await chrome.tabs.captureVisibleTab(target.windowId, { format: 'jpeg', quality: 72 });
    const after = await chrome.tabs.get(target.id);
    if (!after.active || after.windowId !== target.windowId || after.url !== target.url) throw new Error(inactiveError);
    return { dataUrl, tab: tabMeta(target), page: { title: target.title || '', url: target.url || '' } };
  }
  if (command.type !== 'browser_command') throw new Error(`Unsupported background command ${command.type}`);
  const action = String(payload.action || '');
  if (action === 'list_tabs') return { tabs: (await chrome.tabs.query({})).map(tabMeta) };
  if (action === 'create_tab') return { tab: tabMeta(await chrome.tabs.create({ url: String(payload.url || ''), active: payload.active === true })) };
  const tabId = Number(payload.tabId);
  if (!Number.isInteger(tabId)) throw new Error(`tabId is required for ${action}.`);
  if (action === 'upload_file') return executeFileUpload(command, tabId);
  if (action === 'save_image') return executeSaveImage(command, tabId);
  if (action === 'real_keys') return executeRealKeys(command, tabId);
  if (action === 'activate_tab') {
    const tab = await chrome.tabs.get(tabId); await chrome.tabs.update(tabId, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); return { tab: tabMeta(await chrome.tabs.get(tabId)) };
  }
  if (action === 'navigate_tab') { await chrome.tabs.update(tabId, { url: String(payload.url || ''), active: payload.active === true }); return { tab: tabMeta(await chrome.tabs.get(tabId)) }; }
  if (action === 'reload_tab') { await chrome.tabs.reload(tabId); return { ok: true, tabId }; }
  if (action === 'back_tab') { await chrome.tabs.goBack(tabId); return { ok: true, tabId }; }
  if (action === 'forward_tab') { await chrome.tabs.goForward(tabId); return { ok: true, tabId }; }
  if (action === 'close_tab') { await chrome.tabs.remove(tabId); return { ok: true, tabId, closed: true }; }
  throw new Error(`Unsupported browser command action: ${action}`);
}

const POLL_ALARM = 'nhd-coc-coc-poll';
const DISCARD_ALARM_PREFIX = 'nhd-coc-coc-discard:';
const DISCARD_IDLE_MS = 5 * 60 * 1000;
const protectedTabs = new Map();
let syncPending = null;
let syncAgain = false;
let pollRunning = false;
let lastSync = 0;

// Serialize inventories so an older response cannot erase a newer tab list.
function syncTabs() {
  if (syncPending) { syncAgain = true; return syncPending; }
  syncPending = (async () => {
    do {
      syncAgain = false;
      const tabs = (await chrome.tabs.query({})).filter(tab => Number.isInteger(tab.id) && /^https?:\/\//i.test(tab.url || '')).map(tabMeta);
      await jsonFetch('/api/coc-coc-bridge/sync-tabs', { method: 'POST', body: JSON.stringify({ tabs }) });
      lastSync = Date.now();
    } while (syncAgain);
  })().finally(() => { syncPending = null; });
  return syncPending;
}

async function protectTab(tab) {
  const name = DISCARD_ALARM_PREFIX + tab.id;
  let state = protectedTabs.get(tab.id);
  if (!state) {
    // An alarm persists across service-worker suspension. Do not change a
    // tab already marked non-discardable for a reason other than this bridge.
    state = { count: 0, owned: false, ready: null };
    state.ready = chrome.alarms.get(name).then(alarm => { state.owned = Boolean(alarm) || tab.autoDiscardable !== false; });
    protectedTabs.set(tab.id, state);
  }
  state.count++;
  try {
    await state.ready;
    if (state.owned) {
      await chrome.alarms.create(name, { when: Date.now() + DISCARD_IDLE_MS });
      await chrome.tabs.update(tab.id, { autoDiscardable: false });
    }
    return async () => {
      state.count--;
      if (state.count === 0) {
        if (state.owned) await chrome.alarms.create(name, { when: Date.now() + DISCARD_IDLE_MS });
        else protectedTabs.delete(tab.id);
      }
    };
  } catch (error) {
    state.count--;
    if (state.count === 0 && !state.owned) protectedTabs.delete(tab.id);
    throw error;
  }
}

// The legacy pulse path may win delivery during a poll interruption.
const pulseReleases = new Map();
async function protectPulseCommand(command, tab) {
  if (tab.discarded) throw new Error('tab_sleeping: Cốc Cốc tab is discarded.');
  const release = await protectTab(tab);
  let timer;
  const finish = async () => {
    if (pulseReleases.get(command.id)?.finish !== finish) return;
    pulseReleases.delete(command.id);
    clearTimeout(timer);
    await release().catch(() => {});
  };
  pulseReleases.set(command.id, { tabId: tab.id, finish });
  // Release even if the page disappears or returns no result.
  timer = setTimeout(() => { void finish(); }, Math.max(0, (command.expiresAt || Date.now() + 30000) - Date.now() + 1000));
}

async function restoreDiscardable(tabId) {
  const name = DISCARD_ALARM_PREFIX + tabId;
  const state = protectedTabs.get(tabId);
  if (state?.count > 0) {
    await chrome.alarms.create(name, { when: Date.now() + DISCARD_IDLE_MS });
    return;
  }
  try { await chrome.tabs.update(tabId, { autoDiscardable: true }); }
  catch { /* Closed tab. */ }
  protectedTabs.delete(tabId);
}

function commandError(error) {
  const message = String(error?.message || error);
  return /^(tab_sleeping|bridge_missing|page_slow):/.test(message) ? message : 'page_slow: ' + message;
}

async function executeDomCommand(command) {
  const tabId = Number(command.tabId);
  let tab;
  try { tab = await chrome.tabs.get(tabId); }
  catch (error) { throw new Error('bridge_missing: ' + String(error?.message || error)); }
  if (tab.discarded) throw new Error('tab_sleeping: Cốc Cốc tab is discarded.');
  if (!/^https?:\/\//i.test(tab.url || '')) throw new Error('bridge_missing: Cốc Cốc DOM bridge accepts HTTP/HTTPS pages only.');
  const release = await protectTab(tab);
  const message = { type: 'NHD_COC_COC_DOM_EXEC', command };
  const ensureFresh = () => {
    if (command.expiresAt && command.expiresAt <= Date.now()) throw new Error('page_slow: Cốc Cốc DOM command expired.');
  };
  const send = async () => {
    ensureFresh();
    return chrome.tabs.sendMessage(tabId, message);
  };
  try {
    let response;
    try { response = await send(); }
    catch (error) {
      // Only retry a proven missing receiver, never an ambiguous response
      // after an action may already have happened.
      if (!/receiving end does not exist|could not establish connection/i.test(String(error?.message || error))) throw error;
      try {
        const current = await chrome.tabs.get(tabId);
        if (current.discarded) throw new Error('tab_sleeping: Cốc Cốc tab is discarded.');
        ensureFresh();
        await chrome.scripting.executeScript({ target: { tabId }, files: ['dom-bridge.js'] });
        response = await send();
      } catch (retryError) {
        const detail = commandError(retryError);
        if (detail.startsWith('tab_sleeping:') || detail.includes('command expired.')) throw new Error(detail);
        throw new Error('bridge_missing: ' + String(retryError?.message || retryError));
      }
    }
    if (!response || response.id !== command.id || typeof response.ok !== 'boolean') throw new Error('page_slow: Cốc Cốc DOM command did not return a valid response.');
    return response;
  } finally { await release().catch(() => {}); }
}

async function dispatchCommand(command) {
  let result;
  try {
    if (command.expiresAt && command.expiresAt <= Date.now()) throw new Error('page_slow: Cốc Cốc DOM command expired.');
    if (command.type === 'screenshot' || command.type === 'browser_command') {
      result = { id: command.id, ok: true, result: await executeBackgroundCommand(command) };
    } else {
      result = await executeDomCommand(command);
      if (!result.ok) result = { ...result, error: commandError(result.error) };
    }
  } catch (error) { result = { id: command.id, ok: false, error: commandError(error) }; }
  // A failed result POST must not cause a command to be replayed.
  await sendDomResult(result, command.type === 'browser_command' && command.payload?.action === 'save_image');
}

const tabQueues = new Map();
function queueCommand(command) {
  const tabId = command.type === 'browser_command' || command.type === 'screenshot' ? Number(command.payload?.tabId ?? command.tabId) : command.tabId;
  const previous = tabQueues.get(tabId) || Promise.resolve();
  const work = previous.catch(() => {}).then(() => dispatchCommand(command));
  tabQueues.set(tabId, work);
  void work.catch(() => {}).finally(() => { if (tabQueues.get(tabId) === work) tabQueues.delete(tabId); });
  return work;
}

async function pollOnce() {
  const response = await jsonFetch('/api/coc-coc-bridge/next', { method: 'POST', body: JSON.stringify({ timeoutMs: 15000 }) });
  for (const command of response?.commands || []) queueCommand(command);
}
async function pollCommands() {
  if (pollRunning) return;
  pollRunning = true;
  try {
    for (;;) {
      try {
        if (Date.now() - lastSync >= 15000) await syncTabs();
        await pollOnce();
      } catch { await sleep(1000); }
    }
  } finally { pollRunning = false; }
}

function startBridge() {
  void chrome.alarms.create(POLL_ALARM, { periodInMinutes: 0.5 });
  void syncTabs().catch(() => {});
  void pollCommands();
}

async function injectScriptsIntoOpenTabs() {
  let chatTabs = [], webTabs = [];
  try { chatTabs = await chrome.tabs.query({ url: 'https://chatgpt.com/*' }); } catch {}
  try { webTabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }); } catch {}
  for (const tab of chatTabs) if (Number.isInteger(tab?.id)) { try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js', 'stream-speed-core.js', 'stream-speed-observer.js'] }); } catch {} }
  for (const tab of webTabs) if (Number.isInteger(tab?.id)) { try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['dom-bridge.js'] }); } catch {} }
}
async function archiveTab(tabKey) { if (tabKey) { try { await jsonFetch(`/api/chat-health/tabs/${encodeURIComponent(tabKey)}/archive`, { method: 'POST', body: '{}' }); } catch {} } }
async function getTabMap() { const data = await chrome.storage.session.get([TAB_MAP_KEY]); return data[TAB_MAP_KEY] || {}; }
async function rememberTab(tabId, tabKey) { if (!Number.isInteger(tabId)) return; const map = await getTabMap(); const previous = map[String(tabId)]; if (previous && previous !== tabKey) await archiveTab(previous); map[String(tabId)] = tabKey; await chrome.storage.session.set({ [TAB_MAP_KEY]: map }); }
async function forgetTab(tabId) { const map = await getTabMap(); const key = map[String(tabId)]; if (key) await archiveTab(key); delete map[String(tabId)]; await chrome.storage.session.set({ [TAB_MAP_KEY]: map }); }

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'NHD_COC_COC_DOM_PULSE') {
    (async () => {
      try {
        const result = await sendDomPulse(message.payload || {}, sender.tab || null);
        const domCommands = [];
        for (const command of result.commands || []) {
          if (command.type === 'browser_command' && command.payload?.action === 'save_image') {
            try { await dispatchCommand(command); } catch {} // Never replay even if the result POST fails.
          } else if (command.type === 'browser_command' || command.type === 'screenshot') {
            try { const bgResult = await executeBackgroundCommand(command); await sendDomResult({ id: command.id, ok: true, result: bgResult }); }
            catch (error) { await sendDomResult({ id: command.id, ok: false, error: String(error?.message || error) }); }
          } else {
            try {
              await protectPulseCommand(command, sender.tab);
              domCommands.push(command);
            } catch (error) { await sendDomResult({ id: command.id, ok: false, error: commandError(error) }); }
          }
        }
        sendResponse({ ok: true, commands: domCommands });
      } catch (error) { sendResponse({ ok: false, commands: [], error: String(error?.message || error) }); }
    })();
    return true;
  }
  if (message?.type === 'NHD_COC_COC_DOM_RESULT') {
    const release = pulseReleases.get(message.payload?.id);
    sendDomResult(message.payload || {}).then(result => sendResponse({ ok: true, result })).catch(error => sendResponse({ ok: false, error: error.message })).finally(() => { if (release) void release.finish(); });
    return true;
  }
  if (message?.type !== 'NHD_CHAT_HEALTH_REPORT') return false;
  const tab = sender.tab || null;
  const conversationId = String(message.payload?.conversationId || message.payload?.pagePath || 'unknown');
  const tabId = Number.isInteger(tab?.id) ? tab.id : null;
  const tabKey = buildTabKey(tabId, conversationId);
  const payload = { ...message.payload, tabKey, tabId, windowId: Number.isInteger(tab?.windowId) ? tab.windowId : null, pageTitle: tab?.title || null, url: tab?.url || null };
  rememberTab(tabId, tabKey).then(() => sendTelemetry(payload)).then(result => {
    const badgeArgs = { text: String(result.score ?? '') }; if (Number.isInteger(tabId)) badgeArgs.tabId = tabId; chrome.action.setBadgeText(badgeArgs);
    const colorArgs = { color: result.score >= 80 ? '#18a66b' : result.score >= 65 ? '#d7a311' : result.score >= 50 ? '#e99a22' : '#d94c45' }; if (Number.isInteger(tabId)) colorArgs.tabId = tabId; chrome.action.setBadgeBackgroundColor(colorArgs);
    sendResponse({ ok: true, score: result.score, tabKey: result.tabKey, flushRequested: result.flushRequested === true, handoffReady: Boolean(result.automation?.handoffReady) });
  }).catch(error => { const badgeArgs = { text: '!' }; if (Number.isInteger(tabId)) badgeArgs.tabId = tabId; chrome.action.setBadgeText(badgeArgs); const colorArgs = { color: '#d94c45' }; if (Number.isInteger(tabId)) colorArgs.tabId = tabId; chrome.action.setBadgeBackgroundColor(colorArgs); sendResponse({ ok: false, error: error.message }); });
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  void forgetTab(tabId); void closeDomTab(tabId);
  for (const record of pulseReleases.values()) if (record.tabId === tabId) {
    void record.finish().finally(() => chrome.alarms.clear(DISCARD_ALARM_PREFIX + tabId));
  }
  protectedTabs.delete(tabId);
  void chrome.alarms.clear(DISCARD_ALARM_PREFIX + tabId);
  void syncTabs().catch(() => {});
});
chrome.tabs.onUpdated.addListener(() => { void syncTabs().catch(() => {}); });
chrome.tabs.onActivated.addListener(() => { void syncTabs().catch(() => {}); });
chrome.tabs.onCreated.addListener(() => { void syncTabs().catch(() => {}); });
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === POLL_ALARM) {
    void syncTabs().catch(() => {});
    void pollCommands();
  } else if (alarm.name.startsWith(DISCARD_ALARM_PREFIX)) {
    const tabId = Number(alarm.name.slice(DISCARD_ALARM_PREFIX.length));
    if (Number.isInteger(tabId)) void restoreDiscardable(tabId).catch(() => {});
  }
});
chrome.runtime.onInstalled.addListener(() => { void injectScriptsIntoOpenTabs(); startBridge(); });
chrome.runtime.onStartup.addListener(() => { void injectScriptsIntoOpenTabs(); startBridge(); });
void injectScriptsIntoOpenTabs();
startBridge();
