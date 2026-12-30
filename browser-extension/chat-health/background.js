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
  return { browserId, browser: await browserBrandPromise, browserLabel: String(stored.browserLabel || '').slice(0, 60), userAgent: (navigator.userAgent || '').slice(0, 300), extensionVersion: String(chrome.runtime.getManifest?.()?.version || '') };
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
  const agentWindow = agentTabMeta(tab, await getAgentWindow()).agentWindow;
  return jsonFetch('/api/coc-coc-bridge/pulse', { method: 'POST', body: JSON.stringify({ ...payload, agentWindow, tabId, windowId: Number.isInteger(tab?.windowId) ? tab.windowId : null, active: Boolean(tab?.active), title: tab?.title || payload?.pageTitle || '', url: tab?.url || payload?.pageUrl || '' }) });
}
async function sendDomResult(payload, imageResult = false) { return jsonFetch(imageResult ? '/api/coc-coc-bridge/image-result' : '/api/coc-coc-bridge/result', { method: 'POST', body: JSON.stringify(payload || {}) }); }
async function closeDomTab(tabId) { if (Number.isInteger(tabId)) { try { await jsonFetch('/api/coc-coc-bridge/tab-closed', { method: 'POST', body: JSON.stringify({ tabId }) }); } catch {} } }

function tabMeta(tab) { return { tabId: tab.id, windowId: tab.windowId, url: tab.url || '', title: tab.title || '', active: Boolean(tab.active), pinned: Boolean(tab.pinned), audible: Boolean(tab.audible), status: tab.status || '', incognito: Boolean(tab.incognito), discarded: Boolean(tab.discarded), ...(tab.frozen ? { frozen: true } : {}) }; }
async function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Fixed CDP operations for explicit media attachment; no caller-supplied script.
async function uploadPageOperation(operation, payload = {}) {
  // Self-contained: serialized by CDP or injected as a fixed function in MAIN world.
  const fail = (error, previewCount = 0) => ({ ok: false, verified: false, error, previewCount });
  const fresh = () => location.href === payload.expectedUrl && (!payload.expiresAt || payload.expiresAt > Date.now());
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const fileName = String(payload.fileName || '');
  const isVideo = /\.(mp4|mov|m4v|webm)$/i.test(fileName);
  const isImage = /\.(png|jpe?g|gif|webp)$/i.test(fileName);
  const videoLabel = /^(Thêm video|Add video|Tải video lên|Upload video)$/i;
  const desktopLabel = /^(Tải lên từ máy tính|Upload from desktop)$/i;
  const combinedLabel = /^(Thêm ảnh\/video|Add photo\/video)$/i;
  const acceptParts = node => String(node?.accept || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
  const acceptsVideo = node => {
    const parts = acceptParts(node);
    const ext = '.' + fileName.split('.').pop().toLowerCase();
    return !parts.length || parts.some(x => x === '*/*' || x.startsWith('video/') || x === ext);
  };
  const isFile = node => node?.type === 'file' && !node.disabled && node.getAttribute('aria-disabled') !== 'true';
  // A bare file-input selector means "the upload field", not one certain field.
  const genericInput = selector => /^input\[type=(["']?)file\1\](?:\[accept[^\]]*\])?$/i.test(String(selector).trim());
  function findUploadTarget(selector) {
    const isFile = node => node?.matches?.('input[type=file]') && !node.disabled && node.getAttribute('aria-disabled') !== 'true' && (!isVideo || acceptsVideo(node));
    if (selector !== 'auto') {
      const nodes = document.querySelectorAll(selector);
      // Several matches: only the enabled file inputs count, and there must be exactly one.
      if (nodes.length > 1 && !genericInput(selector)) { const usable = Array.from(nodes).filter(isFile); return usable.length === 1 ? usable[0] : null; }
      if (nodes.length > 1) return findUploadTarget('auto');
      if (nodes.length !== 1) return null;
      const node = nodes[0];
      if (node?.matches?.('input[type=file]')) return isFile(node) ? node : null;
      const matches = Array.from(node.querySelectorAll('input[type=file]')).filter(isFile);
      return matches.length === 1 ? matches[0] : null;
    }
    const inputs = Array.from(document.querySelectorAll('input[type=file]')).filter(isFile);
    const label = isVideo ? /Thêm ảnh\/video|Add photo\/video|Thêm video|Add video|Tải video lên|Upload video|Tải lên từ máy tính|Upload from desktop/i : /Thêm ảnh\/video|Thêm ảnh|Add photo\/video|Add photos/i;
    const score = input => {
      const parts = acceptParts(input);
      const media = isVideo ? (parts.some(x => x.startsWith('video/') || x === '.' + fileName.split('.').pop().toLowerCase()) ? 1000 : parts.includes('*/*') ? 500 : 0)
        : (isImage && parts.some(x => x.startsWith('image/')) ? 1000 : (/image|video/i.test(input.accept || '') ? 10 : 0));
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
  const visible = el => {
    const rect = el.getBoundingClientRect();
    if (!el.getClientRects().length || rect.width <= 0 || rect.height <= 0) return false;
    for (let node = el; node; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  const disabled = el => el.disabled || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true';
  const hasLabel = (el, label) => [el.innerText, el.getAttribute('aria-label')].some(value => label.test(String(value || '').trim()));
  async function captureUploadInput() {
    const label = /^(Thêm ảnh\/video|Thêm ảnh|Add photo\/video|Add photos?|Tải ảnh lên|Tải ảnh bìa lên|Upload photo|Upload cover photo)$/i;
    const controls = Array.from(document.querySelectorAll('button,[role=button],[role=menuitem]')).filter(visible);
    let buttons;
    if (isVideo) {
      const specific = controls.filter(el => hasLabel(el, videoLabel));
      const combined = controls.filter(el => hasLabel(el, combinedLabel));
      const desktop = controls.filter(el => hasLabel(el, desktopLabel));
      buttons = specific.length ? specific : combined.length ? combined : desktop;
    } else buttons = controls.filter(el => hasLabel(el, label));
    if (buttons.length !== 1 || disabled(buttons[0]) || !fresh()) return null;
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
      const candidate = captured.size === 1 ? [...captured][0] : null;
      return fresh() && candidate && (!isVideo || acceptsVideo(candidate)) ? candidate : null;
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
    // A generic file-input selector means "the upload field"; some pages (Business Suite)
    // only create it on click. A specific selector must match exactly as given.
    const generic = selector === 'auto' || genericInput(selector);
    // Do not click a picker when DOM file inputs exist but the target is ambiguous.
    if (!generic || document.querySelectorAll('input[type=file]').length) return null;
    const capturedInput = await captureUploadInput();
    return capturedInput ? { input: capturedInput, captured: true } : null;
  }
  // 0.5.50: why no field was picked. Several candidates: name each one and give a selector that fits only it.
  function explainTarget(selector) {
    let nodes;
    try { nodes = selector === 'auto' ? [] : Array.from(document.querySelectorAll(selector)); } catch { return { error: 'selector_invalid' }; }
    const all = selector === 'auto' || genericInput(selector) ? Array.from(document.querySelectorAll('input[type=file]'))
      : nodes.flatMap(node => node.matches('input[type=file]') ? [node] : Array.from(node.querySelectorAll('input[type=file]')));
    const found = [...new Set(all)].filter(node => isFile(node) && (!isVideo || acceptsVideo(node)));
    if (found.length < 2) return { error: 'file_input_not_found' };
    const pathOf = node => {
      const parts = [];
      for (let el = node; el && el !== document.body && el.parentElement; el = el.parentElement) {
        const id = el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1 ? '#' + CSS.escape(el.id) : '';
        if (id) { parts.unshift(id); break; }
        const same = Array.from(el.parentElement.children).filter(x => x.localName === el.localName);
        parts.unshift(CSS.escape(el.localName) + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(el) + 1) + ')' : ''));
      }
      const path = parts.join(' > ');
      return path.startsWith('#') ? path : 'body > ' + path;
    };
    const near = node => {
      const own = node.getAttribute('aria-label') || Array.from(node.labels || []).map(x => x.textContent).join(' ');
      if (own.trim()) return own;
      for (let el = node.parentElement, depth = 0; el && depth < 10; el = el.parentElement, depth++) {
        const box = el.querySelector('[contenteditable]:not([contenteditable="false"]),textarea');
        const text = (box && (box.getAttribute('aria-label') || box.getAttribute('aria-placeholder') || box.getAttribute('placeholder'))) || el.getAttribute('aria-label')
          || (el.querySelector('[aria-label]')?.getAttribute('aria-label') || '');
        if (text.trim()) return text + (box && (box.innerText || box.value || '').trim() ? ' (đang có chữ)' : '');
      }
      return '';
    };
    const shown = found.slice(0, 6).map(node => ({ near: near(node).replace(/\s+/g, ' ').trim().slice(0, 100), accept: String(node.accept || '').slice(0, 60), selector: pathOf(node) }))
      .filter(x => { try { return x.selector.length <= 2000 && document.querySelectorAll(x.selector).length === 1; } catch { return false; } });
    return { error: 'file_input_ambiguous', count: found.length, inputs: shown };
  }
  const media = () => Array.from(document.querySelectorAll('img,video'));
  const mediaSrc = el => String(el.currentSrc || el.src || '');
  // Profile cover previews can reuse an existing image node; snapshot its source, not only its identity.
  // A newly enabled, unique "Save changes" control is an additional Facebook Profile-only pending-preview signal.
  // Never click or submit it.
  const profileSaveControls = () => /^(?:www\.|m\.|web\.)?facebook\.com$/i.test(location.hostname || '')
    ? Array.from(document.querySelectorAll('button,[role=button]')).filter(el =>
        visible(el) && !disabled(el) && hasLabel(el, /^(Lưu thay đổi|Save changes)$/i))
    : [];
  const isVideoElement = el => String(el.tagName || '').toLowerCase() === 'video';
  const videoSources = el => [String(el.src || ''), String(el.currentSrc || '')].filter(Boolean);
  const metaBusiness = /^business\.facebook\.com$/i.test(location.hostname || '');
  const videoSignals = () => {
    if (!isVideo || !metaBusiness) return null;
    // Only a new explicit media-upload status is proof that the page is processing media.
    // Generic progress bars, filenames and editor controls can appear without upload.
    const uploadStatus = /^(?:Đang tải (?:file phương tiện|tệp phương tiện|video) lên|Uploading (?:media file|video file|media|video))(?:\s*(?:\.{1,3}|…|:|–|-))?(?:\s+\d{1,3}\s*%)?[\s.…]*$/i;
    return String(document.body?.innerText || '').split(/\r?\n/).some(line => uploadStatus.test(line.trim()));
  };
  const previewBaseline = () => ({
    media: new Map(media().map(el => [el, mediaSrc(el)])),
    saveCount: profileSaveControls().length,
    ...(isVideo ? { videoSources: new Set(media().filter(isVideoElement).flatMap(videoSources)), signals: videoSignals() } : {})
  });
  const previewResult = baseline => {
    const count = media().filter(el => visible(el) && (Number(el.naturalWidth) > 0 || Number(el.readyState) > 0) &&
      (!baseline.media.has(el) || (!!mediaSrc(el) && baseline.media.get(el) !== mediaSrc(el)))).length;
    if (isVideo) {
      // A new blob-backed video preview can precede metadata. For other sources
      // require loaded video data and visibility. Images, empty video shells and
      // rerenders of a video source already present at baseline are not evidence.
      const previewCount = media().filter(el => isVideoElement(el) &&
        videoSources(el).some(src => !baseline.videoSources.has(src) &&
          (/^blob:/i.test(src) || (visible(el) && Number(el.readyState) > 0)))).length;
      const signal = videoSignals() === true && baseline.signals === false;
      const evidence = previewCount > 0 ? 'video_preview' : signal ? 'media_upload_progress' : null;
      return { verified: evidence !== null, previewCount, ...(evidence ? { videoAccepted: true, evidence, status: 'confirmed' } : {}) };
    }
    const saveReady = baseline.saveCount === 0 && profileSaveControls().length === 1;
    return { verified: count > 0 || saveReady, previewCount: count };
  };
  if (!fresh()) return operation === 'datatransfer' ? fail('upload_target_changed') : null;
  if (operation === 'baseline') return previewBaseline();
  if (operation === 'preview') return previewResult(payload.baseline);
  const selector = String(payload.selector || 'auto');
  if (operation === 'target') return resolveTarget(selector);
  if (operation === 'explain') return JSON.stringify(explainTarget(selector));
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
  if (!target && !dropTarget) return { ...fail('file_input_not_found'), ...explainTarget(selector) };
  const before = previewBaseline();
  const input = target?.input;
  try {
    if (!fresh() || (input ? (!isFile(input) || (isVideo && !acceptsVideo(input)) || (!target.captured && !input.isConnected)) : !dropTarget.isConnected)) return fail('upload_target_changed');
    if (input) {
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      for (const type of ['dragenter','dragover','drop']) dropTarget.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
  } catch { return fail('upload_datatransfer_failed'); }
  const deadline = Date.now() + Math.max(0, Math.min(Number(payload.waitPreviewMs) || 0, isVideo ? 15000 : 60000));
  let count = 0;
  do {
    if (!fresh()) return fail('upload_target_changed', count);
    const preview = previewResult(before);
    count = preview.previewCount;
    if (preview.verified) return { ok: true, ...preview };
    if (Date.now() >= deadline) break;
    await sleep(Math.min(200, Math.max(0, deadline - Date.now())));
  } while (true);
  return { ...fail('preview_not_seen', count), ...(isVideo ? { status: 'unconfirmed', reason: 'page_acceptance_not_observed' } : {}) };
}
async function uploadWithDebugger(command, tab) {
  const p = command.payload || {};
  const target = { tabId: tab.id };
  const fail = (error, fallbackSafe = false, previewCount = 0) => ({ ok: false, verified: false, error, fallbackSafe, previewCount });
  let attached = false, ownSession = false, mutationStarted = false, resolvingTarget = false, selection;
  const fresh = () => !command.expiresAt || command.expiresAt > Date.now();
  const pagePayload = { expectedUrl: p.expectedUrl, selector: p.selector, expiresAt: command.expiresAt, fileName: p.fileName };
  const isVideo = /\.(mp4|mov|m4v|webm)$/i.test(String(p.fileName || ''));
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
    await ensureAgentVisibleIfOwned(tab.id);
    try { ownSession = await sharedDebuggerAttach(target); attached = true; }
    catch (error) {
      return fail(/already attached|another debugger|being debugged/i.test(String(error?.message || error)) ? 'debugger_busy' : 'debugger_unavailable', true);
    }
    const current = await chrome.tabs.get(tab.id);
    if (!fresh() || current.url !== p.expectedUrl || current.discarded) return fail('upload_target_changed');
    resolvingTarget = true;
    selection = await evaluate('target');
    resolvingTarget = false;
    if (!selection?.objectId || selection.subtype === 'null') {
      let why = null;
      try { why = JSON.parse((await evaluate('explain')).value); } catch {}
      // Trying the other method cannot settle which of several fields was meant.
      if (why?.error === 'file_input_ambiguous') return { ...fail(why.error), count: why.count, inputs: why.inputs };
      return fail('file_input_not_found', true);
    }
    const input = await call(selection.objectId, 'function(){return this.input;}', [], false);
    if (input.exceptionDetails || !input.result?.objectId || input.result.subtype === 'null') return fail('file_input_not_found', true);
    const baseline = await evaluate('baseline');
    if (!baseline?.objectId || !fresh()) return fail('upload_target_changed');
    const preflight = await call(selection.objectId, 'function(expectedUrl,isVideo,fileName){const input=this.input;const parts=String(input.accept||"").toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);const compatible=!isVideo||!parts.length||parts.some(x=>x==="*/*"||x.startsWith("video/")||x==="."+fileName.split(".").pop().toLowerCase());return location.href===expectedUrl && (input.isConnected || this.captured===true) && input.type==="file" && !input.disabled && input.getAttribute("aria-disabled")!=="true" && compatible;}', [{ value: p.expectedUrl }, { value: isVideo }, { value: p.fileName || '' }]);
    if (!valid(preflight) || !fresh() || (await chrome.tabs.get(tab.id)).url !== p.expectedUrl) return fail('upload_target_changed');
    // Observe native CDP events so a detached picker gets only missing events, never duplicates.
    const observe = await call(selection.objectId, 'function(){if(this.captured){this.seen=new Set();this.listener=e=>this.seen.add(e.type);for(const type of ["input","change"])this.input.addEventListener(type,this.listener,true);}return true;}');
    if (!valid(observe) || !fresh()) return fail('upload_target_changed');
    mutationStarted = true;
    await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', { files: [p.path], objectId: input.result.objectId });
    const events = await call(selection.objectId, 'function(expectedUrl,expiresAt){if(location.href!==expectedUrl || (expiresAt && Date.now()>=expiresAt))return false;if(this.captured){if(!this.seen.has("change")&&!this.input.files?.length)return false;for(const type of ["input","change"])if(!this.seen.has(type))this.input.dispatchEvent(new Event(type,{bubbles:true}));}return true;}', [{ value: p.expectedUrl }, { value: command.expiresAt || 0 }]);
    if (!valid(events)) return fail('upload_verification_failed');
    const deadline = Date.now() + Math.max(0, Math.min(Number(p.waitPreviewMs) || 0, isVideo ? 15000 : 60000));
    let count = 0;
    do {
      const check = await call(baseline.objectId,
        'function(expectedUrl,fileName,expiresAt){return (' + uploadPageOperation.toString() + ')("preview",{expectedUrl,fileName,expiresAt,baseline:this});}',
        [{ value: p.expectedUrl }, { value: p.fileName || '' }, { value: command.expiresAt || 0 }]);
      if (check.exceptionDetails) return fail('upload_verification_failed');
      const value = check.result?.value;
      if (!value) return fail('upload_target_changed');
      count = Number(value.previewCount) || 0;
      const videoEvidence = value.videoAccepted === true && value.status !== 'unconfirmed' &&
        ((value.evidence === 'video_preview' && Number.isSafeInteger(count) && count > 0) || value.evidence === 'media_upload_progress');
      if (value.verified && (!isVideo || videoEvidence)) return { ok: true, verified: true, previewCount: count,
        ...(isVideo ? { videoAccepted: true, evidence: value.evidence, status: 'confirmed' } : {}) };
      if (Date.now() >= deadline || !fresh()) break;
      await sleep(Math.min(200, Math.max(0, deadline - Date.now())));
    } while (true);
    return { ...fail('preview_not_seen', false, count), ...(isVideo ? { status: 'unconfirmed', reason: 'page_acceptance_not_observed' } : {}) };
  } catch {
    return fail(mutationStarted ? 'upload_debugger_failed' : 'upload_target_error', !mutationStarted && !resolvingTarget);
  } finally {
    if (attached) {
      if (selection?.objectId) await call(selection.objectId, 'function(){if(this.listener)for(const type of ["input","change"])this.input.removeEventListener(type,this.listener,true);return true;}').catch(() => {});
      if (!ownSession) await chrome.debugger.sendCommand(target, 'Runtime.releaseObjectGroup', { objectGroup: 'nhd-upload' }).catch(() => {});
      await sharedDebuggerDetach(target, ownSession);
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
  const staleReason = () => location.href !== payload.expectedUrl ? 'url_changed'
    : payload.expiresAt && payload.expiresAt <= Date.now() ? 'expired' : null;
  function collectImages() {
    const roots = [document];
    for (let i = 0; i < roots.length; i++) {
      for (const node of roots[i].querySelectorAll('*')) {
        if (node.shadowRoot && !roots.includes(node.shadowRoot)) roots.push(node.shadowRoot);
        if (String(node.tagName || '').toLowerCase() === 'iframe') {
          try { if (node.contentDocument && !roots.includes(node.contentDocument)) roots.push(node.contentDocument); } catch {}
        }
      }
    }
    return {roots, images: [...new Set(roots.flatMap(root => Array.from(root.querySelectorAll('img'))))]};
  }
  const srcOf = img => String(img?.currentSrc || img?.src || '');
  const loaded = img => img?.isConnected && img.complete !== false && img.naturalWidth > 0 && img.naturalHeight > 0 && !!srcOf(img);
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
    const matches = collectImages().images.filter(node => node.getAttribute(attr) === t.nonce);
    // Consume every matching marker synchronously before any validation/read.
    // Duplicate markers fail closed, and the same nonce can never be replayed.
    for (const node of matches) node.removeAttribute(attr);
    const stale = staleReason();
    if (stale) return fail('image_read_failed',stale);
    if (!matches.length) return fail('image_not_found','target_missing');
    if (matches.length !== 1) return fail('image_not_found','multiple_matches');
    img = matches[0];
    if (!img.isConnected) return fail('image_not_found','target_missing');
    if (srcOf(img) !== t.src) return fail('image_not_found','src_changed');
    if (String(img.getAttribute('alt')??'') !== t.alt || String(img.getAttribute('aria-label')??'') !== t.ariaLabel) return fail('image_not_found','identity_changed');
    if (!loaded(img)) return fail('image_not_found','not_loaded');
    candidates = 1;
  } else {
    const stale = staleReason();
    if (stale) return fail('image_read_failed',stale);
    const deadline = Math.min(Date.now() + 15000, payload.expiresAt || Infinity);
    const needle = String(payload.altContains ?? '').toLowerCase();
    let reason = 'target_missing';
    for (;;) {
      // Recollect roots and images because ChatGPT may insert/replace them while loading.
      const {roots, images} = collectImages();
      if (payload.selector !== undefined) {
        let matches;
        try { matches = [...new Set(roots.flatMap(root => Array.from(root.querySelectorAll(payload.selector))))]; }
        catch { return fail('image_not_found','target_missing'); }
        if (matches.length > 1) return fail('image_not_found','multiple_matches');
        const node = matches[0];
        if (String(node?.tagName || '').toLowerCase() === 'img' && node.isConnected) {
          if (loaded(node)) { img = node; candidates = 1; }
          else reason = 'not_loaded';
        } else reason = 'target_missing';
      } else {
        const matched = images.filter(node => node.isConnected && (!needle || [node.getAttribute('alt'),node.getAttribute('aria-label')].some(value => String(value || '').toLowerCase().includes(needle))));
        const ranked = matched.map(node => ({node, area: visibleArea(node)})).filter(item => item.area > 0).sort((a,b) => b.area - a.area);
        candidates = ranked.length;
        img = ranked[0]?.node;
        reason = matched.some(node => !loaded(node)) ? 'not_loaded' : 'target_missing';
        // In a background tab, a fully loaded image may have zero visible area.
        // Only an explicit alt query may select a hidden source; deduplicate copies by src.
        if (!img && needle) {
          const unique = new Map(matched.filter(loaded).map(node => [srcOf(node), node]));
          if (unique.size > 1) return fail('image_not_found','multiple_matches');
          if (unique.size === 1) { img = unique.values().next().value; candidates = 1; }
        }
      }
      const changed = staleReason();
      if (changed === 'url_changed') return fail('image_read_failed',changed);
      if (Date.now() >= deadline) return fail('image_not_found',reason);
      if (img) break;
      await new Promise(resolve => setTimeout(resolve, Math.min(500, Math.max(0, deadline - Date.now()))));
      if (location.href !== payload.expectedUrl) return fail('image_read_failed','url_changed');
      if (Date.now() >= deadline) return fail('image_not_found',reason);
    }
  }
  const src = srcOf(img);
  const kind = /^(blob|https|data):/i.exec(src)?.[1]?.toLowerCase();
  if (!kind) return fail('image_read_failed','unsupported_src');
  const naturalWidth = img.naturalWidth, naturalHeight = img.naturalHeight;
  const changedReason = () => staleReason() || (!img.isConnected || srcOf(img) !== src || img.naturalWidth !== naturalWidth || img.naturalHeight !== naturalHeight ? 'image_changed' : null);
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
    const changed = changedReason();
    if (changed) return fail('image_read_failed',changed);
    return {ok:true,base64,mime,naturalWidth,naturalHeight,src_kind:kind,method:'fetch',candidates};
  } catch {
    // Canvas fallback only for failed reads of the same image; tainted canvas
    // throws, and no alternate target is selected or clicked.
    try {
      const changed = changedReason();
      if (changed) return fail('image_read_failed',changed);
      if (naturalWidth * naturalHeight > 64 * 1024 * 1024) return fail('image_too_large');
      const canvas = img.ownerDocument.createElement('canvas');
      canvas.width = naturalWidth; canvas.height = naturalHeight;
      canvas.getContext('2d').drawImage(img,0,0);
      const data = canvas.toDataURL('image/png'), prefix = 'data:image/png;base64,';
      if (!data.startsWith(prefix)) return fail('image_read_failed','read_failed');
      const base64 = data.slice(prefix.length);
      if (base64.length > Math.ceil(max/3)*4) return fail('image_too_large');
      const afterRead = changedReason();
      if (afterRead) return fail('image_read_failed',afterRead);
      return {ok:true,base64,mime:'image/png',naturalWidth,naturalHeight,src_kind:kind,method:'canvas',candidates};
    } catch { return fail('image_read_failed',changedReason() || 'read_failed'); }
  }
}

async function executeSaveImage(command, tabId) {
  const p = command.payload || {}, fail = (error, reason) => ({ok:false,error,...(reason ? {reason} : {})});
  const reasons = ['selector_expired','identity_changed','not_img','src_changed','target_missing','not_loaded','multiple_matches'];
  let release, nonce;
  try {
    const tab = await chrome.tabs.get(tabId);
    const invalidTabReason = tab => tab.discarded ? 'tab_discarded' : !/^https?:\/\//i.test(tab.url || '') ? 'tab_not_http' : tab.url !== p.expectedUrl ? 'url_changed' : null;
    const invalid = invalidTabReason(tab) || (tab.frozen && await isAsleep(tab) ? 'tab_frozen' : null);
    if (invalid) return fail('image_read_failed',invalid);
    if (command.expiresAt && command.expiresAt <= Date.now()) return fail('image_read_failed','expired');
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
    const afterInvalid = invalidTabReason(after);
    if (afterInvalid) return fail('image_read_failed',afterInvalid);
    const result = results.length === 1 ? results[0].result : null;
    if (!result) return fail('image_read_failed','script_failed');
    if (result.ok && command.expiresAt && command.expiresAt <= Date.now()) return fail('image_read_failed','expired');
    return result;
  } catch { return fail('image_read_failed','script_failed'); }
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
  // A physical Enter also produces a keypress (char "\r"); rawKeyDown alone never
  // reaches keypress handlers or the default action (search boxes, form submit).
  const text=domKey==='Enter'?'\r':domKey.length===1?domKey:'';
  return [{...common,type:text?'keyDown':'rawKeyDown',...(text?{text,unmodifiedText:text}:{})},{...common,type:'keyUp'}];
}
function realKeysAfter(expectedUrl,limit=80){
  if(window!==top||location.href!==expectedUrl)return null;
  const el=document.activeElement;
  if(!el||el.ownerDocument!==document||['IFRAME','FRAME'].includes(el.tagName))return null;
  const tag=String(el.tagName||'').toLowerCase(),role=String(el.getAttribute('role')||'').slice(0,100);
  const hints=[el.type,el.name,el.id,el.getAttribute('autocomplete'),el.getAttribute('aria-label'),el.getAttribute('placeholder'),...Array.from(el.labels||[],l=>l.innerText)].join(' ');
  if(/\b(password|passcode|otp|cvv|cvc|card|bank|routing|secret|token|one-time-code|cc-number|cc-csc|current-password|new-password|file)\b/i.test(hints))return {tag,role,redacted:true};
  const bounded=value=>String(value??'').slice(0,Math.min(limit,5000));
  return {tag,role,type:String(el.type||'').toLowerCase(),contentEditable:Boolean(el.isContentEditable),'aria-valuenow':bounded(el.getAttribute('aria-valuenow')),'aria-valuetext':bounded(el.getAttribute('aria-valuetext')),
    ...('value' in el?{value:bounded(el.value)}:{}),innerText:['body','html'].includes(tag)?'':bounded(el.innerText),
    ...(el.closest?.('[role="application"]')?{widgetText:bounded(el.closest('[role="application"]').innerText).replace(/\s+/g,' ').trim()}:{})};
}
async function executeRealKeys(command,tabId){
  const p=command.payload||{},target={tabId};
  let attached=false,focusEmulated=false,release=null,sequence=0,why='',typed=false,frameMode=false,lastGuard=null;
  // The bare code stays the prefix; the suffix says which check failed. typed: did text or a key reach the page.
  const fail=error=>({ok:false,typed,error:error==='real_keys_target_changed'&&why?error+':'+why:error});
  try{
    if(typeof p.planId!=='string'||typeof p.expectedUrl!=='string'||!/^https?:\/\//i.test(p.expectedUrl))return fail('real_keys_failed');
    const native=p.insertText!==undefined;
    if(native&&(typeof p.insertText!=='string'||p.insertText.length<1||p.insertText.length>5000||/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(p.insertText)||p.text!==undefined||p.keys!==undefined||!p.point||p.continue===true))return fail('native_text_invalid');
    const search=native&&p.searchInput===true;
    const literal=p.text!==undefined;
    if(!native&&(literal?(typeof p.text!=='string'||p.text.length<1||p.text.length>20||/[^0-9A-Za-z :.\/-]/.test(p.text)||p.keys!==undefined):(!Array.isArray(p.keys)||p.keys.length!==1)))return fail('real_keys_failed');
    const keys=native?[]:literal?[...p.text]:p.keys;
    const events=keys.map(key=>realKeySpec(key,literal));
    if(events.length*2>40)return fail('real_keys_failed');
    const fresh=async()=>{
      const current=await chrome.tabs.get(tabId);
      return !current.discarded&&current.url===p.expectedUrl&&Number(command.expiresAt)>Date.now()&&(!native||isOwnedAgentTab(current,await getAgentWindow()));
    };
    if(!await fresh())return fail('real_keys_target_changed');
    const tab=await chrome.tabs.get(tabId);
    release=await protectTab(tab);
    await ensureAgentVisibleIfOwned(tabId);
    try {attached=await sharedDebuggerAttach(target);}
    catch(error){return fail(/already attached|another debugger|being debugged/i.test(String(error?.message||error))?'debugger_busy':'debugger_unavailable');}
    // Emulate page focus for background tabs without activating the tab/window.
    await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true });
    focusEmulated = true;
    const guard=async(phase,point)=>{
      if(!await fresh()){why='tab_url_changed_or_command_expired';return false;}
      const id=command.id+'-real-'+(++sequence);
      const response=await chrome.tabs.sendMessage(tabId,{type:'NHD_COC_COC_DOM_EXEC',command:{id,type:'real_target',expiresAt:command.expiresAt,payload:{phase,expectedUrl:p.expectedUrl,planId:p.planId,point}}},{frameId:0});
      if(response?.id===id&&response.ok===true&&response.result?.ok===true){lastGuard=response.result;if(lastGuard.frame===true)frameMode=true;return fresh();}
      why=String(response?.error||'').replace(/^real_keys_target_changed:?/,'');
      return false;
    };
    // 0.5.35: a control inside a frame. The browser routes the mouse and keys to the frame;
    // the page reports what the frame saw (phase 'after'), not Runtime.evaluate on the top page.
    const frameAfter=async limit=>{
      const id=command.id+'-real-'+(++sequence);
      const response=await chrome.tabs.sendMessage(tabId,{type:'NHD_COC_COC_DOM_EXEC',command:{id,type:'real_target',expiresAt:command.expiresAt,payload:{phase:'after',expectedUrl:p.expectedUrl,planId:p.planId,limit}}},{frameId:0});
      return response?.id===id&&response.ok===true&&response.result?.ok===true?response.result.after??null:null;
    };
    if(p.point){
      const {x,y}=p.point;
      if(!Number.isFinite(x)||!Number.isFinite(y)||!await guard('point',p.point))return fail('real_keys_target_changed');
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none'});
      if(!await guard('point',p.point))return fail('real_keys_target_changed');
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
      await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
      if(!await guard('active')){if(why)why='clicked_then_'+why;return fail('real_keys_target_changed');}
    }else{
      if(!await guard(p.continue===true?'active':'focus'))return fail('real_keys_target_changed');
      // A frame from another origin may refuse focus() from script: one trusted click on the control's centre.
      if(lastGuard?.needsClick===true){
        const cp=lastGuard.clickPoint;
        if(!cp||!Number.isFinite(cp.x)||!Number.isFinite(cp.y)||!await guard('focus_point',cp))return fail('real_keys_target_changed');
        await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseMoved',x:cp.x,y:cp.y,button:'none'});
        if(!await guard('focus_point',cp))return fail('real_keys_target_changed');
        await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mousePressed',x:cp.x,y:cp.y,button:'left',buttons:1,clickCount:1});
        await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',x:cp.x,y:cp.y,button:'left',buttons:0,clickCount:1});
        if(!await guard('active')){if(why)why='clicked_then_'+why;return fail('real_keys_target_changed');}
      }
    }
    if(native&&frameMode)return fail('native_text_frame_unsupported');
    if(native){
      if(!await guard('active'))return fail('real_keys_target_changed');
      const expression='('+realKeysAfter.toString()+')('+JSON.stringify(p.expectedUrl)+',5000)';
      const before=await chrome.debugger.sendCommand(target,'Runtime.evaluate',{expression,returnByValue:true});
      const field=before.result?.value;
      if(search){
        // Decided here too, never on the caller's flag alone: single-line search/text input only.
        if(before.exceptionDetails||!field||field.redacted||field.tag!=='input'||!['search','text'].includes(field.type)||typeof field.value!=='string')return fail('native_text_requires_search_input');
        if(!await guard('active'))return fail('real_keys_target_changed');
        // Selecting the old query makes the single trusted insertion replace it.
        if(field.value!=='')await chrome.debugger.sendCommand(target,'Runtime.evaluate',{expression:'document.activeElement.select()',returnByValue:true});
        if(!await guard('active'))return fail('real_keys_target_changed');
        typed='unknown';
        await chrome.debugger.sendCommand(target,'Input.insertText',{text:p.insertText});
        typed=true;
        await sleep(600);
        // Filtering legitimately re-renders the surroundings and may put the query in the
        // URL, so only the focused field itself and the page path are verified here.
        const current=await chrome.tabs.get(tabId),was=new URL(p.expectedUrl),now=new URL(current.url);
        if(now.origin!==was.origin||now.pathname!==was.pathname)return fail('real_keys_target_changed');
        const check=await chrome.debugger.sendCommand(target,'Runtime.evaluate',{expression:'('+realKeysAfter.toString()+')('+JSON.stringify(current.url)+',5000)',returnByValue:true});
        const filled=check.result?.value;
        if(check.exceptionDetails||!filled||filled.redacted||filled.tag!=='input'||filled.value!==p.insertText)return fail('native_text_mismatch');
        return {ok:true,after:filled,keysSent:p.insertText.length};
      }
      if(before.exceptionDetails||!field||field.redacted||field.contentEditable!==true||typeof field.innerText!=='string'||field.innerText.trim()!=='')return fail('native_text_requires_empty_contenteditable');
      if(!await guard('active'))return fail('real_keys_target_changed');
      typed='unknown';
      await chrome.debugger.sendCommand(target,'Input.insertText',{text:p.insertText});
      typed=true;
      await sleep(300);
      if(!await guard('active'))return fail('real_keys_target_changed');
      const after=await chrome.debugger.sendCommand(target,'Runtime.evaluate',{expression,returnByValue:true});
      const actual=after.result?.value;
      if(after.exceptionDetails||!actual||actual.redacted||actual.contentEditable!==true||actual.innerText!==p.insertText||!await fresh())return fail('native_text_mismatch');
      return {ok:true,after:actual,keysSent:p.insertText.length};
    }
    for(let i=0;i<events.length;i++){
      if(!await guard('active'))return fail('real_keys_target_changed');
      const [down,up]=events[i];
      if(!typed)typed='unknown';
      await chrome.debugger.sendCommand(target,'Input.dispatchKeyEvent',down);
      typed=true;
      await chrome.debugger.sendCommand(target,'Input.dispatchKeyEvent',up);
      if(i+1<events.length)await sleep(30);
    }
    if(!await fresh())return fail('real_keys_target_changed');
    if(frameMode){
      await sleep(150);
      const seen=await frameAfter(80);
      if(!seen||!await fresh())return fail('real_keys_target_changed');
      return {ok:true,after:seen,keysSent:keys.length,frame:true};
    }
    const after=await chrome.debugger.sendCommand(target,'Runtime.evaluate',{expression:'('+realKeysAfter.toString()+')('+JSON.stringify(p.expectedUrl)+')',returnByValue:true});
    if(after.exceptionDetails||!after.result?.value||!await fresh())return fail('real_keys_target_changed');
    return {ok:true,after:after.result.value,keysSent:keys.length};
  }catch(error){return {...fail('real_keys_failed'),detail:String(error?.message||error).slice(0,300)};}
  finally{
    if(focusEmulated&&!visibilityHolds.has(tabId))await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
    await sharedDebuggerDetach(target,attached);
    if(release)await release().catch(()=>{});
  }
}

// Page facts that tell whether a click did something. Never returns field values.
function realClickState(){
  const shown=sel=>[...document.querySelectorAll(sel)].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0;});
  const label=el=>String(el.getAttribute('aria-label')||'').slice(0,120),el=document.activeElement;
  const dialogs=shown('[role="dialog"],[role="alertdialog"],dialog[open],[aria-modal="true"]');
  return {url:location.href,title:document.title.slice(0,200),dialogs:dialogs.length,dialogLabels:dialogs.slice(0,3).map(label).filter(Boolean),
    menus:shown('[role="menu"],[role="listbox"]').length,focused:el?{tag:el.tagName.toLowerCase(),role:String(el.getAttribute('role')||'').slice(0,60)}:null,
    textChars:String(document.body?.innerText||'').length};
}
// One trusted left click inside the tab: no OS pointer, no tab/window activation, no keys.
// Everything is verified before the press. Afterwards focus may go anywhere (a row that
// opens a dialog), so nothing after the press can turn a delivered click into a failure.
async function executeRealClick(command,tabId){
  const p=command.payload||{},target={tabId};
  let attached=false,focusEmulated=false,release=null,sequence=0,pressed=false,why='';
  const fail=(error,detail)=>({ok:false,error,clicked:pressed?'unknown':false,...(detail?{detail:String(detail).slice(0,300)}:{})});
  // A native alert opened by the click blocks the renderer: never wait on it forever.
  const bounded=(promise,ms=3000)=>Promise.race([promise,sleep(ms).then(()=>{throw new Error('page_not_responding');})]);
  const send=(method,args)=>chrome.debugger.sendCommand(target,method,args);
  const state=async()=>{
    try{const r=await bounded(send('Runtime.evaluate',{expression:'('+realClickState.toString()+')()',returnByValue:true}));return r.exceptionDetails?null:r.result?.value??null;}
    catch{return null;}
  };
  try{
    const {x,y}=p.point||{};
    if(typeof p.planId!=='string'||typeof p.expectedUrl!=='string'||!/^https?:\/\//i.test(p.expectedUrl)||!Number.isFinite(x)||!Number.isFinite(y))return fail('real_click_invalid');
    const fresh=async()=>{
      const current=await chrome.tabs.get(tabId);
      why=current.discarded?'tab_discarded':current.url!==p.expectedUrl?'url_changed':Number(command.expiresAt)<=Date.now()?'command_expired':'';
      return !why;
    };
    if(!await fresh())return fail('real_click_not_sent:'+why);
    release=await protectTab(await chrome.tabs.get(tabId));
    await ensureAgentVisibleIfOwned(tabId);
    try{attached=await sharedDebuggerAttach(target);}
    catch(error){return fail(/already attached|another debugger|being debugged/i.test(String(error?.message||error))?'debugger_busy':'debugger_unavailable');}
    await send('Emulation.setFocusEmulationEnabled',{enabled:true});
    focusEmulated=true;
    const guard=async()=>{
      if(!await fresh())return false;
      const id=command.id+'-click-'+(++sequence);
      const response=await chrome.tabs.sendMessage(tabId,{type:'NHD_COC_COC_DOM_EXEC',command:{id,type:'real_target',expiresAt:command.expiresAt,payload:{phase:'point',expectedUrl:p.expectedUrl,planId:p.planId,point:p.point}}},{frameId:0});
      if(response?.id===id&&response.ok===true&&response.result?.ok===true)return fresh();
      why=String(response?.error||'target_check_failed').replace(/^real_keys_target_changed:?/,'')||'target_check_failed';
      return false;
    };
    if(!await guard())return fail('real_click_not_sent:'+why);
    const before=await state();
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none'});
    if(!await guard())return fail('real_click_not_sent:after_hover_'+why);
    pressed=true;
    await bounded(send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1}));
    let blocked=false;
    try{await bounded(send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1}));}
    catch(error){if(error?.message!=='page_not_responding')throw error;blocked=true;}
    if(!blocked)await sleep(600);
    const after=blocked?null:await state();
    const changed=before&&after?['url','title','dialogs','menus','focused','textChars'].filter(k=>JSON.stringify(before[k])!==JSON.stringify(after[k])):null;
    return {ok:true,clicked:true,changed,before,after,...(after?{}:{note:blocked?'page_not_responding: a native dialog may be open; use handle_dialog':'page state unreadable after click (navigating?)'})};
  }catch(error){return fail(pressed?'real_click_outcome_unknown':'real_click_failed',error?.message||error);}
  finally{
    if(focusEmulated&&!visibilityHolds.has(tabId))await bounded(send('Emulation.setFocusEmulationEnabled',{enabled:false})).catch(()=>{});
    await sharedDebuggerDetach(target,attached);
    if(release)await release().catch(()=>{});
  }
}

// 0.5.44: input by screenshot coordinates (Canva and other canvas apps). The image the AI sees is
// resized to the tab's CSS viewport, so one image pixel is one CSS pixel whatever the page zoom or
// Windows scaling. Mouse and keys go through the tab's debugger: no OS pointer, no focus change.
const POINT_MOD_BITS={ALT:1,CTRL:2,META:4,SHIFT:8};
const POINT_COMMANDS={'CTRL+Z':'undo','CTRL+Y':'redo','CTRL+SHIFT+Z':'redo','CTRL+A':'selectAll','CTRL+C':'copy','CTRL+X':'cut','CTRL+V':'paste'};
function pointKeyEvents(combo){
  const parts=String(combo||'').toUpperCase().split('+').map(s=>s.trim()).filter(Boolean);
  const base=parts.pop();let modifiers=0;
  for(const m of parts){if(!POINT_MOD_BITS[m])throw new Error('point_key_invalid');modifiers|=POINT_MOD_BITS[m];}
  let spec;
  if(Object.hasOwn(REAL_KEY_MAP,base))spec=REAL_KEY_MAP[base];
  else if(/^[A-Z]$/.test(base))spec=[base.toLowerCase(),'Key'+base,base.charCodeAt(0)];
  else if(/^[0-9]$/.test(base))spec=REAL_KEY_MAP['DIGIT_'+base];
  else if(/^F([1-9]|1[0-2])$/.test(base))spec=[base,base,111+Number(base.slice(1))];
  if(!spec)throw new Error('point_key_invalid');
  const [domKey,code,vk,extra=0]=spec;modifiers|=extra;
  const common={key:modifiers&8&&domKey.length===1?domKey.toUpperCase():domKey,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers};
  const plain=(modifiers&~8)===0;
  const text=domKey==='Enter'?'\r':plain&&domKey.length===1?common.key:'';
  const command=POINT_COMMANDS[parts.concat(base).join('+')];
  return [{...common,type:text?'keyDown':'rawKeyDown',...(text?{text,unmodifiedText:text}:{}),...(command?{commands:[command]}:{})},{...common,type:'keyUp'}];
}
// What sits under a point, in the page. Same-origin frames are entered; another origin is reported as such.
function pointProbe(points){
  const meta=el=>{
    const pick=el.closest?.('a,button,input,textarea,select,label,[role],[contenteditable="true"],[tabindex]')||el;
    const tag=String(pick.tagName||'').toLowerCase(),text=String(pick.innerText||pick.value||'').replace(/\s+/g,' ').trim();
    return {tag,role:String(pick.getAttribute?.('role')||''),name:String(pick.getAttribute?.('aria-label')||pick.getAttribute?.('name')||pick.getAttribute?.('title')||pick.getAttribute?.('placeholder')||'').slice(0,200),
      text:['body','html'].includes(tag)?'':text.slice(0,200),type:String(pick.type||'').toLowerCase().slice(0,40),href:String(pick.href||'').slice(0,500),value:'',
      disabled:Boolean(pick.disabled),formAssociated:Boolean(pick.form),download:Boolean(pick.hasAttribute?.('download')),contentEditable:Boolean(pick.isContentEditable),
      autocomplete:String(pick.getAttribute?.('autocomplete')||'').slice(0,60)};
  };
  const at=(doc,x,y,depth)=>{
    let el=doc.elementFromPoint(x,y);
    while(el&&el.shadowRoot&&depth<8){const inner=el.shadowRoot.elementFromPoint(x,y);if(!inner||inner===el)break;el=inner;depth++;}
    if(!el)return {tag:'',role:'',name:'',text:'',type:'',href:'',value:'',disabled:false,formAssociated:false,download:false,contentEditable:false,autocomplete:'',empty:true};
    if(/^(IFRAME|FRAME)$/.test(el.tagName)&&depth<4){
      const r=el.getBoundingClientRect();
      try{const d=el.contentDocument;if(d)return {...at(d,x-r.left-el.clientLeft,y-r.top-el.clientTop,depth+1),frame:true};}catch{}
      let host='';try{host=new URL(el.src,location.href).host;}catch{}
      return {...meta(el),frame:true,crossOrigin:true,frameHost:host};
    }
    return meta(el);
  };
  return {vw:innerWidth,vh:innerHeight,dpr:devicePixelRatio,url:location.href,targets:points.map(p=>at(document,p.x,p.y,0))};
}
// The focused field after a click, for the type guard. Another-origin frame: unknown, so refused.
function pointFocus(){
  let el=document.activeElement,depth=0;
  while(el&&/^(IFRAME|FRAME)$/.test(el.tagName)&&depth<4){try{const d=el.contentDocument;if(!d)return {frame:true};el=d.activeElement;depth++;}catch{return {frame:true};}}
  while(el&&el.shadowRoot&&el.shadowRoot.activeElement&&depth<12){el=el.shadowRoot.activeElement;depth++;}
  if(!el)return {none:true};
  const hints=[el.type,el.name,el.id,el.getAttribute?.('autocomplete'),el.getAttribute?.('aria-label'),el.getAttribute?.('placeholder')].join(' ');
  return {tag:String(el.tagName||'').toLowerCase(),editable:Boolean(el.isContentEditable||/^(INPUT|TEXTAREA)$/.test(el.tagName)),
    sensitive:/password|passcode|otp|cvv|cvc|card|bank|routing|secret|one-time-code|cc-number|cc-csc|cc-exp|file/i.test(hints)};
}
async function pointBlobBase64(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer());let s='';
  for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
  return btoa(s);
}
// One capture of the viewport, resized to CSS pixels.
async function pointCapture(send,bounded){
  const v=await bounded(send('Runtime.evaluate',{expression:'[innerWidth,innerHeight,devicePixelRatio,location.href]',returnByValue:true}));
  const [vw,vh,dpr,url]=v?.result?.value||[];
  if(!(vw>0&&vh>0))throw new Error('point_viewport_unreadable');
  const shot=await bounded(send('Page.captureScreenshot',{format:'png'}),8000);
  if(!shot?.data)throw new Error('point_capture_empty');
  const bmp=await createImageBitmap(await (await fetch('data:image/png;base64,'+shot.data)).blob());
  return {bmp,vw,vh,dpr,url,deviceW:bmp.width,deviceH:bmp.height};
}
function pointGray(cap,w,h){
  const c=new OffscreenCanvas(w,h),g=c.getContext('2d',{willReadFrequently:true});
  g.drawImage(cap.bmp,0,0,w,h);const d=g.getImageData(0,0,w,h).data,out=new Uint8Array(w*h);
  for(let i=0;i<w*h;i++)out[i]=(d[i*4]*3+d[i*4+1]*6+d[i*4+2])/10;
  return out;
}
// Where the page changed between two captures, in CSS pixels.
function pointDiff(a,b,points){
  const w=Math.max(16,Math.min(320,Math.round(a.vw/4))),h=Math.max(16,Math.round(w*a.vh/a.vw)),sx=a.vw/w,sy=a.vh/h;
  const ga=pointGray(a,w,h),gb=pointGray(b,w,h);
  let n=0,x0=w,y0=h,x1=-1,y1=-1;const near=points.map(()=>0);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(Math.abs(ga[y*w+x]-gb[y*w+x])<=18)continue;
    n++;if(x<x0)x0=x;if(y<y0)y0=y;if(x>x1)x1=x;if(y>y1)y1=y;
    points.forEach((p,i)=>{if(Math.hypot(x*sx-p.x,y*sy-p.y)<=60)near[i]++;});
  }
  return {thay_doi_pct:Math.round(n*10000/(w*h))/100,vung:n?{x:Math.round(x0*sx),y:Math.round(y0*sy),w:Math.round((x1-x0+1)*sx),h:Math.round((y1-y0+1)*sy)}:null,
    gan_diem:near.map(c=>c>0),doi:n>0};
}
// Draw the capture at CSS size, with an optional labelled grid and the points that were used.
async function pointImage(cap,grid,marks){
  const c=new OffscreenCanvas(cap.vw,cap.vh),g=c.getContext('2d');
  g.drawImage(cap.bmp,0,0,cap.vw,cap.vh);
  if(grid>=20){
    g.lineWidth=1;g.font='bold 11px sans-serif';
    for(let x=grid;x<cap.vw;x+=grid){g.strokeStyle='rgba(255,0,170,0.45)';g.beginPath();g.moveTo(x+0.5,0);g.lineTo(x+0.5,cap.vh);g.stroke();}
    for(let y=grid;y<cap.vh;y+=grid){g.strokeStyle='rgba(255,0,170,0.45)';g.beginPath();g.moveTo(0,y+0.5);g.lineTo(cap.vw,y+0.5);g.stroke();}
    const label=(t,x,y)=>{const w=g.measureText(t).width+4;g.fillStyle='rgba(255,255,255,0.85)';g.fillRect(x,y,w,13);g.fillStyle='#c00080';g.fillText(t,x+2,y+11);};
    for(let x=grid;x<cap.vw;x+=grid)label(String(x),x+2,1);
    for(let y=grid;y<cap.vh;y+=grid)label(String(y),1,y+2);
  }
  for(const p of marks||[]){
    g.strokeStyle='#ff2020';g.lineWidth=2;g.beginPath();g.arc(p.x,p.y,7,0,Math.PI*2);g.moveTo(p.x-12,p.y);g.lineTo(p.x+12,p.y);g.moveTo(p.x,p.y-12);g.lineTo(p.x,p.y+12);g.stroke();
  }
  return pointBlobBase64(await c.convertToBlob({type:'image/jpeg',quality:0.8}));
}
// 0.5.45: attaching the debugger shows Chrome's "is being debugged" bar, which shrinks the page and
// makes Canva re-layout. Keep our session for a short while between calls so the shot and the click
// see the same layout, and wait until the viewport stops changing after a fresh attach.
const pointHolds=new Map();
const POINT_HOLD_MS=45000;
async function pointAttach(target){
  const held=pointHolds.get(target.tabId);
  if(held){clearTimeout(held);pointHolds.delete(target.tabId);if(await ownsDebugger(target.tabId))return {attached:true,fresh:false};}
  try{return {attached:await sharedDebuggerAttach(target),fresh:true};}
  catch(error){if(await ownsDebugger(target.tabId))return {attached:true,fresh:false};throw error;}
}
function pointRelease(target,attached){
  if(!attached||visibilityHolds.has(target.tabId))return false;
  pointHolds.set(target.tabId,setTimeout(()=>{pointHolds.delete(target.tabId);if(!visibilityHolds.has(target.tabId))chrome.debugger.detach(target).catch(()=>{});},POINT_HOLD_MS));
  return true;
}
async function pointSettle(evaluate){
  let last='',same=0;
  for(let i=0;i<14;i++){const v=await evaluate('innerWidth+"x"+innerHeight');if(v===last){if(++same>=2)return;}else{same=0;last=v;}await sleep(110);}
}
async function executePointInput(command,tabId){
  const p=command.payload||{},target={tabId};
  let attached=false,focusEmulated=false,release=null,sent=false;
  const fail=(error,detail)=>({ok:false,error,da_gui:sent?'khong_ro':false,...(detail?{detail:String(detail).slice(0,300)}:{})});
  const bounded=(promise,ms=3000)=>Promise.race([promise,sleep(ms).then(()=>{throw new Error('page_not_responding');})]);
  const send=(method,args)=>chrome.debugger.sendCommand(target,method,args);
  const evaluate=async expr=>{const r=await bounded(send('Runtime.evaluate',{expression:expr,returnByValue:true}));if(r.exceptionDetails)throw new Error('point_eval_failed');return r.result?.value;};
  try{
    const op=String(p.op||'');
    if(typeof p.expectedUrl!=='string'||!/^https?:\/\//i.test(p.expectedUrl))return fail('point_invalid');
    const points=Array.isArray(p.points)?p.points:[];
    if(points.length>2||!points.every(q=>Number.isFinite(q?.x)&&Number.isFinite(q?.y)))return fail('point_invalid');
    const fresh=async()=>{const t=await chrome.tabs.get(tabId);return !t.discarded&&t.url===p.expectedUrl&&Number(command.expiresAt)>Date.now();};
    if(!await fresh())return fail('point_not_sent:url_changed_or_expired');
    release=await protectTab(await chrome.tabs.get(tabId));
    await ensureAgentVisibleIfOwned(tabId);
    let fresh_=false;
    try{const a=await pointAttach(target);attached=a.attached;fresh_=a.fresh;}
    catch(error){return fail(/already attached|another debugger|being debugged/i.test(String(error?.message||error))?'debugger_busy':'debugger_unavailable');}
    await send('Emulation.setFocusEmulationEnabled',{enabled:true});focusEmulated=true;
    if(fresh_)await pointSettle(evaluate);
    if(op==='probe')return {ok:true,...await evaluate('('+pointProbe.toString()+')('+JSON.stringify(points)+')')};
    const grid=Number.isFinite(p.grid)?Math.max(0,Math.min(400,Math.round(p.grid))):0;
    if(op==='shot'){
      const cap=await pointCapture(send,bounded);
      if(cap.url!==p.expectedUrl)return fail('point_not_sent:url_changed');
      return {ok:true,vw:cap.vw,vh:cap.vh,dpr:cap.dpr,deviceW:cap.deviceW,deviceH:cap.deviceH,data:await pointImage(cap,grid,[])};
    }
    // Same targets as the probe the server approved, and the same viewport as the screenshot.
    const now=await evaluate('('+pointProbe.toString()+')('+JSON.stringify(points)+')');
    if(now.vw!==p.vw||now.vh!==p.vh)return fail('point_not_sent:viewport_changed','chụp lại ảnh rồi chọn tọa độ mới');
    if(JSON.stringify(now.targets)!==JSON.stringify(p.targets))return fail('point_not_sent:target_changed','thứ dưới điểm bấm đã đổi; chụp lại');
    if(!await fresh())return fail('point_not_sent:url_changed_or_expired');
    const before=p.compare===false?null:await pointCapture(send,bounded);
    const mods=Array.isArray(p.modifiers)?p.modifiers.reduce((a,m)=>a|(POINT_MOD_BITS[String(m).toUpperCase()]||0),0):0;
    const mouse=(type,q,extra={})=>bounded(send('Input.dispatchMouseEvent',{type,x:q.x,y:q.y,modifiers:mods,...extra}));
    const click=async(q,button='left',count=1)=>{
      const bit=button==='right'?2:1;
      await mouse('mouseMoved',q,{button:'none'});
      for(let c=1;c<=count;c++){sent=true;await mouse('mousePressed',q,{button,buttons:bit,clickCount:c});await mouse('mouseReleased',q,{button,buttons:0,clickCount:c});}
    };
    if(op==='click')await click(points[0]);
    else if(op==='double_click')await click(points[0],'left',2);
    else if(op==='right_click')await click(points[0],'right');
    else if(op==='move'){sent=true;await mouse('mouseMoved',points[0],{button:'none'});}
    else if(op==='wheel'){sent=true;await mouse('mouseWheel',points[0],{deltaX:Number(p.deltaX)||0,deltaY:Number(p.deltaY)||0});}
    else if(op==='drag'){
      const [a,b]=points;if(!b)return fail('point_invalid');
      const steps=Math.max(4,Math.min(40,Math.round(Math.hypot(b.x-a.x,b.y-a.y)/12)));
      await mouse('mouseMoved',a,{button:'none'});sent=true;
      await mouse('mousePressed',a,{button:'left',buttons:1,clickCount:1});
      await sleep(60);
      for(let i=1;i<=steps;i++){await mouse('mouseMoved',{x:a.x+(b.x-a.x)*i/steps,y:a.y+(b.y-a.y)*i/steps},{button:'left',buttons:1});await sleep(12);}
      await sleep(60);
      await mouse('mouseReleased',b,{button:'left',buttons:0,clickCount:1});
    }else if(op==='type'||op==='key'){
      if(points[0]){await click(points[0]);await sleep(150);}
      const focus=await evaluate('('+pointFocus.toString()+')()');
      if(focus?.frame||focus?.sensitive)return fail('point_type_refused:'+(focus.frame?'frame_khac_nguon':'truong_nhay_cam'));
      if(op==='type'){
        const text=String(p.text||'');
        if(!text||text.length>2000||/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text))return fail('point_invalid');
        if(!focus?.editable)return fail('point_type_refused:khong_co_o_nhap','bấm (hoặc nháy đúp) vào ô chữ trước');
        sent=true;await bounded(send('Input.insertText',{text}),8000);
      }else{
        const events=pointKeyEvents(p.key),repeat=Math.max(1,Math.min(50,Number(p.repeat)||1));
        for(let i=0;i<repeat;i++)for(const ev of events){sent=true;await bounded(send('Input.dispatchKeyEvent',ev));}
      }
    }else return fail('point_invalid');
    await sleep(Math.max(100,Math.min(5000,Number(p.waitMs)||600)));
    const after=await pointCapture(send,bounded);
    const marks=op==='drag'?points:points.slice(0,1);
    return {ok:true,da_gui:true,url:after.url,vw:after.vw,vh:after.vh,dpr:after.dpr,
      so_sanh:before?pointDiff(before,after,marks):null,data:await pointImage(after,grid,p.mark===false?[]:marks)};
  }catch(error){return fail(sent?'point_outcome_unknown':'point_failed',error?.message||error);}
  finally{
    if(focusEmulated&&!visibilityHolds.has(tabId))await bounded(send('Emulation.setFocusEmulationEnabled',{enabled:false})).catch(()=>{});
    if(!pointRelease(target,attached))await sharedDebuggerDetach(target,attached);
    if(release)await release().catch(()=>{});
  }
}

// A native dialog is browser UI, not a DOM control. Never activate its tab.
function dialogMissing(error) {
  return /no (?:javascript )?dialog(?: is)? (?:showing|open)|no dialog/i.test(String(error?.message || error));
}

async function attachDialogDebugger(target) {
  try { return await sharedDebuggerAttach(target); }
  catch (error) {
    const busy = /already attached|another debugger|being debugged/i.test(String(error?.message || error));
    throw new Error(busy ? 'debugger_busy: dialog target already has a debugger.' : 'debugger_unavailable: ' + String(error?.message || error));
  }
}

async function executeHandleDialog(command, tabId) {
  const p = command.payload || {}, target = { tabId };
  const accept = p.accept === undefined ? false : p.accept;
  const promptText = p.promptText ?? p.prompt_text;
  if (typeof accept !== 'boolean' || (promptText !== undefined && typeof promptText !== 'string')) throw new Error('dialog_payload_invalid');
  const ownSession = await attachDialogDebugger(target);
  try {
    await chrome.debugger.sendCommand(target, 'Page.enable').catch(() => {});
    try {
      await chrome.debugger.sendCommand(target, 'Page.handleJavaScriptDialog', { accept, ...(promptText !== undefined ? { promptText } : {}) });
      return { ok: true, tabId, handled: true, dialogOpen: true, accept };
    } catch (error) {
      if (dialogMissing(error)) return { ok: true, tabId, handled: false, dialogOpen: false, reason: 'no_dialog_showing' };
      throw error;
    }
  } finally {
    await sharedDebuggerDetach(target, ownSession);
  }
}

async function executeTabWithDialog(command, tabId, action) {
  const p = command.payload || {}, target = { tabId };
  let preExistingDialogHandled = false, dialogHandled = false, dialogType, dialogMessage;
  let phase = 'before', pending = Promise.resolve(), eventError, registered = false, stopped = false;
  let blocked = false, timedOut = false, timer, stop;
  const stopSignal = new Promise(resolve => { stop = resolve; });
  const dialogFields = () => ({ dialogHandled, preExistingDialogHandled,
    ...(dialogType !== undefined ? { dialogType } : {}), ...(dialogMessage !== undefined ? { dialogMessage } : {}) });
  const blockedResult = () => ({ ok: false, tabId, ...dialogFields(), dialogHandled: false,
    operationCompleted: false, reason: 'non_beforeunload_dialog_blocked' });
  const timeoutResult = () => ({ ok: false, tabId, ...dialogFields(), operationCompleted: false,
    reason: 'dialog_unclassified_or_tab_action_timeout' });
  const listener = (source, method, params) => {
    if (stopped || blocked || timedOut || source?.tabId !== tabId || method !== 'Page.javascriptDialogOpening') return;
    dialogType = params?.type;
    dialogMessage = params?.message;
    // Never auto-accept an opaque or non-beforeunload modal. Do not retry it,
    // dismiss it, or claim the tab operation finished. The caller may use
    // explicit, task-authorized handle_dialog if appropriate.
    if (params?.type !== 'beforeunload') {
      blocked = true;
      dialogHandled = false;
      stop();
      return;
    }
    const preExisting = phase === 'before';
    pending = pending.then(async () => {
      if (blocked || stopped || timedOut) return;
      try {
        await chrome.debugger.sendCommand(target, 'Page.handleJavaScriptDialog', { accept: true });
        if (!blocked && !timedOut) {
          dialogHandled = true;
          if (preExisting) preExistingDialogHandled = true;
        }
      } catch (error) {
        if (!dialogMissing(error)) { eventError = error; stop(); }
      }
    });
  };
  const ownSession = await attachDialogDebugger(target);
  try {
    chrome.debugger.onEvent.addListener(listener); registered = true;
    // Bound a stalled tabs API / already-open dialog without blindly acting.
    // The remaining window includes the 1200ms post-action event grace period.
    timer = setTimeout(() => { timedOut = true; stop(); }, 8000);
    await Promise.race([chrome.debugger.sendCommand(target, 'Page.enable'), stopSignal]);
    await Promise.race([pending, stopSignal]);
    if (blocked) return blockedResult();
    if (timedOut) return timeoutResult();
    if (eventError) throw eventError;
    // No preflight Page.handleJavaScriptDialog call: only the verified event
    // listener above can send accept=true.
    phase = 'during';
    const operate = async () => {
      if (action === 'navigate_tab') {
        await chrome.tabs.update(tabId, { url: String(p.url || ''), active: p.active === true });
      } else if (action === 'reload_tab') {
        await chrome.tabs.reload(tabId);
      } else if (action === 'close_tab') {
        try { await chrome.tabs.remove(tabId); }
        catch (error) {
          if (!preExistingDialogHandled || !/no tab with id|tab not found/i.test(String(error?.message || error))) throw error;
        }
      } else { throw new Error('dialog_tab_action_invalid'); }
    };
    await Promise.race([operate(), stopSignal]);
    if (blocked) return blockedResult();
    if (timedOut) return timeoutResult();
    if (eventError) throw eventError;
    await Promise.race([sleep(1200), stopSignal]);
    await Promise.race([pending, stopSignal]);
    if (blocked) return blockedResult();
    if (timedOut) return timeoutResult();
    if (eventError) throw eventError;
    let result;
    if (action === 'navigate_tab') {
      const tab = await Promise.race([chrome.tabs.get(tabId), stopSignal]);
      if (blocked) return blockedResult();
      if (timedOut) return timeoutResult();
      if (eventError) throw eventError;
      result = { tab: tabMeta(tab) };
    } else result = { ok: true, tabId, ...(action === 'close_tab' ? { closed: true } : {}) };
    return { ...result, ...dialogFields() };
  } finally {
    stopped = true;
    clearTimeout(timer);
    if (registered) chrome.debugger.onEvent.removeListener(listener);
    // Do not hang waiting for a CDP command on a blocked target.
    await sharedDebuggerDetach(target, ownSession);
  }
}

// Agent-window tabs keep one debugger session with page focus emulation so
// Chrome treats them as visible even when the window is covered or behind the
// user's window. Only tabs created by openAgentTab get a hold; never a user tab.
const visibilityHolds = new Set();
// TargetInfo.extensionId names a background page's own extension, not the
// client that attached, so it cannot tell whose session a tab has. sendCommand
// only succeeds when THIS extension is attached: use it as the ownership probe.
async function ownsDebugger(tabId) {
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', { expression: '0', returnByValue: true });
    return true;
  } catch { return false; }
}
// Returns true when the caller created the session and must detach it.
async function sharedDebuggerAttach(target) {
  const pointHeld = typeof pointHolds !== 'undefined' ? pointHolds.get(target.tabId) : undefined;
  if (pointHeld) { clearTimeout(pointHeld); pointHolds.delete(target.tabId); if (!visibilityHolds.has(target.tabId) && await ownsDebugger(target.tabId)) return true; }
  if (visibilityHolds.has(target.tabId)) {
    if (await ownsDebugger(target.tabId)) return false;
    visibilityHolds.delete(target.tabId);
  }
  try { await chrome.debugger.attach(target, '1.3'); }
  catch (error) {
    // After a service-worker restart the hold set is empty but the agent tab's
    // session is still ours: adopt it instead of reporting debugger_busy.
    // Probe only agent tabs: a user tab never receives a debugger command here.
    const tab = await chrome.tabs.get(target.tabId).catch(() => null);
    const agent = tab ? await getAgentWindow().catch(() => null) : null;
    if (tab && isOwnedAgentTab(tab, agent) && await ownsDebugger(target.tabId)) { visibilityHolds.add(target.tabId); return false; }
    throw error;
  }
  return true;
}
async function sharedDebuggerDetach(target, owned) {
  if (owned && !visibilityHolds.has(target.tabId)) await chrome.debugger.detach(target).catch(() => {});
}
async function ensureAgentVisible(tabId) {
  const target = { tabId };
  if (!visibilityHolds.has(tabId) || !(await ownsDebugger(tabId))) {
    visibilityHolds.delete(tabId);
    try { await chrome.debugger.attach(target, '1.3'); }
    catch (error) {
      // Our own short-lived session (upload/keys) is fine; another client is not ours to touch.
      if (!(await ownsDebugger(tabId))) return { visibilityHold: false, reason: 'debugger_unavailable' };
    }
    visibilityHolds.add(tabId);
  }
  try {
    await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true });
    await chrome.debugger.sendCommand(target, 'Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    return { visibilityHold: true };
  } catch {
    visibilityHolds.delete(tabId);
    return { visibilityHold: false, reason: 'focus_emulation_failed' };
  }
}
async function ensureAgentVisibleIfOwned(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (isOwnedAgentTab(tab, await getAgentWindow())) return ensureAgentVisible(tabId);
  } catch {}
  return null;
}

// The local id is profile-scoped; the session marker prevents adopting a
// reused Chrome window id after a browser restart. Never adopt a user's window.
const AGENT_WINDOW_KEY = 'nhdAgentWindowId';
const AGENT_TAB_IDS_KEY = 'nhdAgentTabIds';
// 0.5.50: a window the harness left (a user's tab moved in) keeps its own tabs: { tabId: windowId }.
// Without this they turned into "user tabs", could not be closed and fell asleep in the background.
const AGENT_RETIRED_KEY = 'nhdAgentRetiredTabs';
let retiredAgentTabs = {};
let handoffOnce = null;
async function getAgentWindow() {
  // After this extension reloads itself, take the old window back before anyone opens a new one.
  if (typeof adoptAgentHandoff === 'function') await (handoffOnce ??= adoptAgentHandoff());
  const local = await chrome.storage.local.get([AGENT_WINDOW_KEY]);
  const id = local[AGENT_WINDOW_KEY];
  if (!Number.isInteger(id)) return null;
  const session = await chrome.storage.session.get([AGENT_WINDOW_KEY, AGENT_TAB_IDS_KEY, AGENT_RETIRED_KEY]);
  retiredAgentTabs = session[AGENT_RETIRED_KEY] || {};
  let win;
  try { win = await chrome.windows.get(id); } catch { return null; }
  if (session[AGENT_WINDOW_KEY] !== id) {
    // 0.5.27: after an extension reload the session marker is gone, but the kept-alive
    // agent window is still there holding only its parking tab. Adopt it rather than
    // open (and show) another window. A user's window never holds only parking tabs.
    if (win?.type !== 'normal' || win.incognito !== false) return null;
    const tabs = await chrome.tabs.query({ windowId: id });
    if (!tabs.length || !tabs.every(isParkTab)) return null;
    await chrome.storage.session.set({ [AGENT_WINDOW_KEY]: id, [AGENT_TAB_IDS_KEY]: tabs.map(t => t.id) });
    return { ...win, ownedTabIds: new Set(tabs.map(t => t.id)) };
  }
  if (win?.id !== id || win.type !== 'normal' || win.incognito !== false) return null;
  const ids = session[AGENT_TAB_IDS_KEY];
  return { ...win, ownedTabIds: new Set(Array.isArray(ids) ? ids.filter(Number.isInteger) : []) };
}
function isOwnedAgentTab(tab, win) {
  if (!tab || tab.incognito) return false;
  return Boolean(win && tab.windowId === win.id && win.ownedTabIds?.has(tab.id)) || (Number.isInteger(tab.windowId) && retiredAgentTabs[tab.id] === tab.windowId);
}
function agentTabMeta(tab, win) {
  return { ...tabMeta(tab), agentWindow: isOwnedAgentTab(tab, win) };
}
// Every change to the list of agent tabs runs in this queue: read, change, write back. Two jobs
// opening and closing tabs at the same moment used to overwrite each other's list.
let agentWindowQueue = Promise.resolve();
function inAgentQueue(change) {
  const work = agentWindowQueue.catch(() => {}).then(change);
  agentWindowQueue = work;
  return work;
}
async function retireAgentWindow(win, tabs) {
  const open = new Map((await chrome.tabs.query({})).map(t => [t.id, t.windowId]));
  const keep = Object.fromEntries(Object.entries(retiredAgentTabs).filter(([id, windowId]) => open.get(Number(id)) === windowId));
  for (const t of tabs) if (win.ownedTabIds.has(t.id)) keep[t.id] = win.id;
  retiredAgentTabs = keep;
  await chrome.storage.session.set({ [AGENT_RETIRED_KEY]: keep });
}
// A page in an agent tab may open another tab (link, popup): it belongs to the same job.
function adoptOpenedTab(tab) {
  if (!Number.isInteger(tab?.openerTabId)) return Promise.resolve(false);
  return inAgentQueue(async () => {
    const win = await getAgentWindow();
    if (!win || tab.incognito || tab.windowId !== win.id || !win.ownedTabIds.has(tab.openerTabId)) return false;
    await chrome.storage.session.set({ [AGENT_TAB_IDS_KEY]: [...win.ownedTabIds, tab.id] });
    return true;
  }).catch(() => false);
}
const closingAgentTabs = new Set();
// 0.5.27: never let the agent window close. Each new window flashes on screen and,
// when it closes, Windows may hand the foreground to the user's own Chrome window
// (seen 14/12 12:47 with withTab opening and closing a window every few seconds).
// Before the last agent tab closes, park a blank tab in the window so it stays.
const AGENT_PARK_URL = 'about:blank#nhd-agent';
function isParkTab(tab) { return (tab.url || tab.pendingUrl || '') === AGENT_PARK_URL; }
async function keepAgentWindowAlive(tabId) {
  closingAgentTabs.add(tabId);
  // A tab that stays open (unsent text) counts again after a while.
  void sleep(15000).then(() => closingAgentTabs.delete(tabId));
  const park = inAgentQueue(async () => {
    const tab = await chrome.tabs.get(tabId);
    const win = await getAgentWindow();
    if (!win || tab.windowId !== win.id || !isOwnedAgentTab(tab, win)) return;
    const others = (await chrome.tabs.query({ windowId: win.id })).filter(t => !closingAgentTabs.has(t.id));
    if (others.length) return;
    const parked = await chrome.tabs.create({ windowId: win.id, url: AGENT_PARK_URL, active: false });
    if (!Number.isInteger(parked?.id) || parked.windowId !== win.id) return;
    await chrome.storage.session.set({ [AGENT_TAB_IDS_KEY]: [...win.ownedTabIds, parked.id] });
  }).catch(() => { /* Tab or window already gone: nothing to keep. */ });
  await Promise.race([park, sleep(4000)]);
}
function openAgentTab(url) {
  return inAgentQueue(async () => {
    let win = await getAgentWindow();
    let tab;
    // Do not reuse a window containing any user-created or moved-in tab.
    if (win) {
      const existing = await chrome.tabs.query({ windowId: win.id });
      if (!existing.length) win = null;
      else if (existing.some(t => !isOwnedAgentTab(t, win))) { await retireAgentWindow(win, existing); win = null; }
      else win.ownedTabIds = new Set(existing.map(t => t.id));
    }
    if (!win) {
      // 0.5.26: never call windows.update({focused:false}) on it. On Windows that hands the
      // foreground to the next window in z-order, usually the user's own Chrome window,
      // which then jumps in front of them (seen 14/12 08:30). A new nonfocused window is
      // already placed behind the active app. Ask for minimized; Chrome may still show it.
      win = await chrome.windows.create({ url, focused: false, state: 'minimized' });
      if (!Number.isInteger(win?.id) || win.incognito !== false || win.type !== 'normal') throw new Error('agent_window_unconfirmed');
      // Trust only the tab returned by this creation call, never a later active-tab lookup.
      tab = win.tabs?.length === 1 ? win.tabs[0] : null;
      win = { ...win, ownedTabIds: new Set() };
    } else {
      // Never restore a minimized agent window: that pops it in front of the user.
      // Hidden tabs keep working through the debugger focus emulation hold.
      // 0.5.46: never create it with active: true. Chrome then gives the new page the input
      // focus, which on Windows raises this window over another Chrome window (any profile:
      // same process) the user is working in (seen 22/12 18:00). Selecting it afterwards only
      // changes the tab strip.
      tab = await chrome.tabs.create({ windowId: win.id, url, active: false });
      try { tab = await chrome.tabs.update(tab.id, { active: true }); }
      catch (error) { await chrome.tabs.remove(tab.id).catch(() => {}); throw error; }
    }
    if (!Number.isInteger(tab?.id) || tab.windowId !== win.id || !tab.active || tab.incognito) throw new Error('agent_window_unconfirmed');
    win.ownedTabIds.add(tab.id);
    await chrome.storage.local.set({ [AGENT_WINDOW_KEY]: win.id });
    await chrome.storage.session.set({ [AGENT_WINDOW_KEY]: win.id, [AGENT_TAB_IDS_KEY]: [...win.ownedTabIds] });
    const hold = await ensureAgentVisible(tab.id);
    return { tab: agentTabMeta(tab, win), ...hold };
  });
}

async function executeBackgroundCommand(command) {
  const payload = command.payload || {};
  if (command.type === 'screenshot') {
    const requested = Number(payload.tabId);
    const target = Number.isInteger(requested) ? await chrome.tabs.get(requested) : (await chrome.tabs.query({ lastFocusedWindow: true })).find(tab => tab.active);
    if (!Number.isInteger(target?.id) || !/^https?:\/\//i.test(target.url || '')) throw new Error('Screenshot target must be an HTTP/HTTPS Cốc Cốc tab.');
    const inactiveError = 'cần tab hiện: screenshot chỉ chụp được tab đang hiện; dùng snapshot/inspect cho tab nền';
    // A minimized window has nothing visible to capture: read the page through the debugger.
    let minimized = false;
    if (target.active) { try { minimized = (await chrome.windows.get(target.windowId)).state === 'minimized'; } catch {} }
    if (!target.active || minimized) {
      if (target.discarded) throw new Error('tab_discarded: reload the tab, then retry.');
      let dataUrl;
      try { dataUrl = await captureBackgroundTab(target); }
      catch (error) { throw new Error(inactiveError + ', hoặc save_image để lấy ảnh. (' + String(error?.message || error).slice(0, 200) + ')'); }
      if ((await chrome.tabs.get(target.id)).url !== target.url) throw new Error('url_changed: the tab navigated during capture.');
      return { dataUrl, tab: tabMeta(target), page: { title: target.title || '', url: target.url || '' } };
    }
    // 0.5.29: a visible tab in a window behind other apps can refuse captureVisibleTab (activeTab/<all_urls>);
    // read it through the debugger like a background tab instead of failing.
    let dataUrl;
    try { dataUrl = await chrome.tabs.captureVisibleTab(target.windowId, { format: 'jpeg', quality: 72 }); }
    catch (visibleError) {
      try { dataUrl = await captureBackgroundTab(target); }
      catch (error) { throw new Error(inactiveError + ', hoặc save_image để lấy ảnh. (' + String(visibleError?.message || visibleError).slice(0, 120) + ' / ' + String(error?.message || error).slice(0, 120) + ')'); }
      if ((await chrome.tabs.get(target.id)).url !== target.url) throw new Error('url_changed: the tab navigated during capture.');
      return { dataUrl, tab: tabMeta(target), page: { title: target.title || '', url: target.url || '' } };
    }
    const after = await chrome.tabs.get(target.id);
    if (!after.active || after.windowId !== target.windowId || after.url !== target.url) throw new Error(inactiveError);
    return { dataUrl, tab: tabMeta(target), page: { title: target.title || '', url: target.url || '' } };
  }
  if (command.type !== 'browser_command') throw new Error(`Unsupported background command ${command.type}`);
  const action = String(payload.action || '');
  if (action === 'list_tabs') { const win = await getAgentWindow(); return { tabs: (await chrome.tabs.query({})).map(tab => agentTabMeta(tab, win)) }; }
  if (action === 'create_tab') {
    if (payload.agentWindow === true) {
      const url = String(payload.url || '');
      if (!/^https?:\/\//i.test(url)) throw new Error('HTTP/HTTPS only');
      return openAgentTab(url);
    }
    return { tab: tabMeta(await chrome.tabs.create({ url: String(payload.url || ''), active: payload.active === true })) };
  }
  const tabId = Number(payload.tabId);
  if (!Number.isInteger(tabId)) throw new Error(`tabId is required for ${action}.`);
  if (action === 'upload_file') return executeFileUpload(command, tabId);
  if (action === 'save_image') return executeSaveImage(command, tabId);
  if (action === 'real_keys') return executeRealKeys(command, tabId);
  if (action === 'real_click') return executeRealClick(command, tabId);
  if (action === 'point_input') return executePointInput(command, tabId);
  if (action === 'handle_dialog') return executeHandleDialog(command, tabId);
  // Check current browser state immediately before any background mutation;
  // cached server state cannot authorize a moved or newly active host tab.
  let agentWin = null;
  if (payload.backgroundMode === true || (action === 'activate_tab' && payload.agentWindow === true)) {
    const tab = await chrome.tabs.get(tabId);
    const win = await getAgentWindow();
    if (isOwnedAgentTab(tab, win)) agentWin = win || { id: tab.windowId, ownedTabIds: new Set() };
    if (action === 'activate_tab' && (payload.agentWindow !== true || !agentWin)) throw new Error('not_in_agent_window');
    if (payload.backgroundMode === true && ['navigate_tab','reload_tab','back_tab','forward_tab','close_tab'].includes(action)) {
      // 0.5.50: ownTab = the server knows the harness opened this tab, or the user asked to close it.
      if (tab.active && !agentWin && payload.ownTab !== true) throw new Error('background_active_host_tab');
      if (action === 'navigate_tab' && agentWin) payload.active = Boolean(tab.active);
    }
  }
  if (action === 'close_tab') await keepAgentWindowAlive(tabId);
  if ((payload.acceptDialog === true || payload.accept_dialog === true) && ['navigate_tab','reload_tab','close_tab'].includes(action)) {
    const run = () => executeTabWithDialog(command, tabId, action);
    return payload.active === true ? run() : keepingActiveTab(tabId, run);
  }
  if (action === 'activate_tab') {
    if (payload.agentWindow === true) {
      await chrome.tabs.update(tabId, { active: true });
      return { tab: agentTabMeta(await chrome.tabs.get(tabId), agentWin) };
    }
    const tab = await chrome.tabs.get(tabId); await chrome.tabs.update(tabId, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); return { tab: tabMeta(await chrome.tabs.get(tabId)) };
  }
  if (action === 'navigate_tab') { await chrome.tabs.update(tabId, { url: String(payload.url || ''), active: payload.active === true }); const hold = agentWin ? await ensureAgentVisible(tabId) : {}; return { tab: agentTabMeta(await chrome.tabs.get(tabId), agentWin), ...hold }; }
  if (action === 'reload_tab') { await chrome.tabs.reload(tabId); return { ok: true, tabId }; }
  if (action === 'back_tab') { await chrome.tabs.goBack(tabId); return { ok: true, tabId }; }
  if (action === 'forward_tab') { await chrome.tabs.goForward(tabId); return { ok: true, tabId }; }
  if (action === 'close_tab') return keepingActiveTab(tabId, () => closeTabGuarded(tabId));
  throw new Error(`Unsupported browser command action: ${action}`);
}

// Chrome brings a tab to the front when its "Leave site?" dialog opens, and picks
// a neighbour once that tab closes. Give the user back the tab they were viewing.
async function keepingActiveTab(tabId, run) {
  const viewed = async windowId => (await chrome.tabs.query({ active: true, windowId }))[0];
  let before = null, raised = false;
  const restore = async () => {
    try { if ((await viewed(before.windowId))?.id !== before.id) await chrome.tabs.update(before.id, { active: true }); }
    catch { /* The viewed tab or window is gone. */ }
  };
  const onActivated = info => {
    if (info?.tabId === tabId) raised = true;
    else if (raised && info?.windowId === before.windowId && info.tabId !== before.id) restore();
  };
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active) before = await viewed(tab.windowId);
  } catch { /* Unknown tab: run() reports it. */ }
  if (!before) return run();
  chrome.tabs.onActivated.addListener(onActivated);
  try { return await run(); }
  finally {
    chrome.tabs.onActivated.removeListener(onActivated);
    if (raised) await restore();
  }
}

// Text typed into the page but not sent or saved. Unknown (blocked page, slow tab) counts as none.
async function tabHasUnsentText(tabId) {
  const probe = async () => {
    const frames = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => {
      const typed = el => el.isContentEditable ? Boolean((el.innerText || '').trim()) : el.value !== el.defaultValue && Boolean(el.value);
      return [...document.querySelectorAll('textarea,input:not([type]),input[type="text"],input[type="search"],[contenteditable]:not([contenteditable="false"])')].some(typed);
    } });
    return frames.some(frame => frame?.result === true);
  };
  try { return await Promise.race([probe(), sleep(1500).then(() => false)]); }
  catch { return false; }
}

// A page with unsent text may raise "Leave site?", which would hang the tab.
// Answer "stay" and report it; discarding needs an explicit accept_dialog.
const CLOSE_WAIT_MS = 5000;
async function closeTabGuarded(tabId) {
  const remove = () => Promise.race([
    chrome.tabs.remove(tabId).then(() => 'closed'),
    sleep(CLOSE_WAIT_MS).then(() => 'stuck')
  ]);
  const done = { ok: true, tabId, closed: true, da_dong: true };
  const stuck = () => new Error('close_not_confirmed: the tab is still open, probably waiting on a dialog. Retry with accept_dialog=true to discard unsent text.');
  if (!await tabHasUnsentText(tabId)) {
    if (await remove() === 'closed') return done;
    throw stuck();
  }
  const target = { tabId };
  const ownSession = await attachDialogDebugger(target);
  let keepOpen;
  const stayed = new Promise(resolve => { keepOpen = resolve; });
  const listener = (source, method, params) => {
    if (source?.tabId !== tabId || method !== 'Page.javascriptDialogOpening') return;
    if (params?.type !== 'beforeunload') { keepOpen('other_dialog'); return; }
    chrome.debugger.sendCommand(target, 'Page.handleJavaScriptDialog', { accept: false }).then(() => keepOpen('stayed'), () => keepOpen('stuck'));
  };
  try {
    chrome.debugger.onEvent.addListener(listener);
    await Promise.race([chrome.debugger.sendCommand(target, 'Page.enable'), sleep(1500)]);
    const outcome = await Promise.race([remove(), stayed]);
    if (outcome === 'closed') return done;
    if (outcome === 'stayed') throw new Error('unsaved_changes: the page has unsent text; the tab was kept open and nothing was discarded. Pass accept_dialog=true to discard it and close.');
    throw stuck();
  } finally {
    chrome.debugger.onEvent.removeListener(listener);
    await sharedDebuggerDetach(target, ownSession);
  }
}

// A hidden tab can be rendered for a capture without activating it or its window.
async function captureBackgroundTab(tab) {
  const target = { tabId: tab.id };
  let release = null, attached = false, focusEmulated = false;
  try {
    release = await protectTab(tab);
    attached = await sharedDebuggerAttach(target);
    await chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: true });
    focusEmulated = true;
    const shot = await Promise.race([
      chrome.debugger.sendCommand(target, 'Page.captureScreenshot', { format: 'jpeg', quality: 72 }),
      sleep(8000).then(() => { throw new Error('capture timed out'); })
    ]);
    if (!shot?.data) throw new Error('empty capture');
    return 'data:image/jpeg;base64,' + shot.data;
  } finally {
    if (focusEmulated && !visibilityHolds.has(tab.id)) await Promise.race([chrome.debugger.sendCommand(target, 'Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {}), sleep(1000)]);
    await sharedDebuggerDetach(target, attached);
    if (release) await release().catch(() => {});
  }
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
      const win = await getAgentWindow();
      const tabs = (await chrome.tabs.query({})).filter(tab => Number.isInteger(tab.id) && /^https?:\/\//i.test(tab.url || '')).map(tab => agentTabMeta(tab, win));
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

// 0.5.47: Chrome 132+ freezes background tabs. The page stays loaded but runs nothing, so a DOM
// command would only wait out its timeout. Agent tabs are woken through their own debugger hold;
// a user tab wakes only when the user opens it, so say so at once.
const FROZEN_TAB = 'tab_sleeping: Chrome đang cho tab này ngủ nên trang không trả lời. Mở lại địa chỉ đó bằng withTab(url, ...) rồi đọc, hoặc bỏ qua tab này.';
async function isAsleep(tab) { return !isOwnedAgentTab(tab, await getAgentWindow()); }

function commandError(error) {
  const message = String(error?.message || error);
  return /^(tab_sleeping|bridge_missing|page_slow|unsaved_changes|close_not_confirmed):/.test(message) ? message : 'page_slow: ' + message;
}

async function executeDomCommand(command) {
  const tabId = Number(command.tabId);
  let tab;
  try { tab = await chrome.tabs.get(tabId); }
  catch (error) { throw new Error('bridge_missing: ' + String(error?.message || error)); }
  if (tab.discarded) throw new Error('tab_sleeping: Cốc Cốc tab is discarded.');
  if (!/^https?:\/\//i.test(tab.url || '')) throw new Error('bridge_missing: Cốc Cốc DOM bridge accepts HTTP/HTTPS pages only.');
  if (tab.frozen && await isAsleep(tab)) {
    if (command.type !== 'page_info') throw new Error(FROZEN_TAB);
    return { id: command.id, ok: true, result: { title: tab.title || '', url: tab.url || '', readyState: tab.status || '', visibilityState: 'hidden', focused: false, frozen: true, agentWindow: false } };
  }
  const release = await protectTab(tab);
  await ensureAgentVisibleIfOwned(tabId);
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
    if (response.ok && response.result && (command.type === 'page_info' || (command.type === 'snapshot' && response.result.page))) {
      const agentWindow = agentTabMeta(await chrome.tabs.get(tabId), await getAgentWindow()).agentWindow;
      if (command.type === 'page_info') response.result = { ...response.result, agentWindow };
      else response.result = { ...response.result, page: { ...response.result.page, agentWindow } };
    }
    return response;
  } finally { await release().catch(() => {}); }
}

async function dispatchCommand(command) {
  let result;
  try {
    if (command.expiresAt && command.expiresAt <= Date.now()) {
      if (command.type === 'browser_command' && command.payload?.action === 'save_image') {
        result = {id:command.id,ok:true,result:{ok:false,error:'image_read_failed',reason:'expired'}};
      } else throw new Error('page_slow: Cốc Cốc DOM command expired.');
    }
    if (result) { /* expired image operation: do not dispatch */ }
    else if (command.type === 'screenshot' || command.type === 'browser_command') {
      result = { id: command.id, ok: true, result: await executeBackgroundCommand(command) };
    } else {
      result = await executeDomCommand(command);
      if (!result.ok) result = { ...result, error: commandError(result.error) };
    }
  } catch (error) {
    result = command.type === 'browser_command' && command.payload?.action === 'save_image'
      ? {id:command.id,ok:true,result:{ok:false,error:'image_read_failed',reason:'script_failed'}}
      : {id:command.id,ok:false,error:commandError(error)};
  }
  // A failed result POST must not cause a command to be replayed.
  await sendDomResult(result, command.type === 'browser_command' && command.payload?.action === 'save_image');
}

// 0.5.48: a page that hangs, or that Chrome freezes mid-command, never answers. One such tab used to hold its queue
// for good: it could not even be closed, and this extension never saw itself idle enough to load its own update.
// The server stops waiting at expiresAt, so a turn ends soon after that. Typing on a slow page may still be
// finishing then, hence the grace; closing the tab has nothing to collide with and goes at once.
const HUNG_GRACE_MS = 30000;
function settledBy(work, at) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, at - Date.now())); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
const tabQueues = new Map();
function queueCommand(command) {
  // Explicit native-dialog recovery can unblock a previously stalled command.
  // It has its own tab-scoped debugger attach and cannot activate a tab.
  if (command.type === 'browser_command' && command.payload?.action === 'handle_dialog') {
    return dispatchCommand(command).catch(() => {});
  }
  // Opening or listing tabs touches no tab: it must not wait behind the tab whose connection it borrows.
  const background = command.type === 'browser_command' || command.type === 'screenshot';
  const tabId = !background ? command.tabId : command.payload?.tabId == null ? 'browser' : Number(command.payload.tabId);
  const ahead = tabQueues.get(tabId);
  const expiresAt = Math.max(ahead?.expiresAt || 0, command.expiresAt || Date.now() + 60000);
  const closing = command.type === 'browser_command' && command.payload?.action === 'close_tab';
  const turn = !ahead ? Promise.resolve() : closing ? settledBy(ahead.work, ahead.expiresAt) : ahead.work;
  // A read changes nothing on the page, so whoever waits behind a read that ran out of time may go on at once.
  const reading = ['inspect', 'snapshot', 'page_info', 'wait_for'].includes(command.type);
  const work = turn.catch(() => {}).then(() => settledBy(dispatchCommand(command), expiresAt + (reading ? 0 : HUNG_GRACE_MS)));
  const entry = { work, expiresAt };
  tabQueues.set(tabId, entry);
  void work.catch(() => {}).finally(() => { if (tabQueues.get(tabId) === entry) tabQueues.delete(tabId); });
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

// 0.5.33: commands for controls inside frames. Only the top frame of a tab may ask; the answer
// comes from the frame's own copy of dom-bridge.js (all_frames), injected now if the frame predates it.
async function relayFrames(tabId, message) {
  const target = message.all ? { tabId, allFrames: true } : { tabId, frameIds: [Number(message.frameId)] };
  let probe = [];
  try { probe = await chrome.scripting.executeScript({ target, func: () => [location.href, typeof globalThis.__nhdFrameExec === 'function'] }); }
  catch (error) { if (!message.all) throw new Error('frame_gone: ' + String(error?.message || error)); return []; }
  const frames = probe.filter(r => r.frameId !== 0 && /^https?:/i.test(String(r.result?.[0] || ''))).slice(0, 30);
  const missing = frames.filter(r => r.result?.[1] !== true).map(r => r.frameId);
  if (missing.length) await Promise.allSettled(missing.map(frameId => chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: ['dom-bridge.js'] })));
  const limitMs = message.all ? 2500 : 7000;
  return Promise.all(frames.map(async r => {
    const url = String(r.result?.[0] || '');
    try {
      const run = chrome.scripting.executeScript({ target: { tabId, frameIds: [r.frameId] }, func: (command, frameId) => typeof globalThis.__nhdFrameExec === 'function' ? globalThis.__nhdFrameExec(command, frameId) : { ok: false, error: 'bridge_missing: frame bridge not loaded' }, args: [message.command, r.frameId] });
      const out = await Promise.race([run, new Promise(resolve => setTimeout(() => resolve(null), limitMs))]);
      if (!out) return { frameId: r.frameId, url, value: { ok: false, error: 'page_slow: the frame did not answer in time.' } };
      return { frameId: r.frameId, url, value: out[0]?.result ?? null };
    } catch (error) { return { frameId: r.frameId, url, value: { ok: false, error: String(error?.message || error) } }; }
  }));
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'NHD_COC_COC_FRAME_EXEC') {
    const tabId = sender.tab?.id;
    if (sender.id !== chrome.runtime.id || !Number.isInteger(tabId) || sender.frameId !== 0) { sendResponse({ ok: false, error: 'frame relay is only for the top frame' }); return false; }
    relayFrames(tabId, message).then(results => sendResponse({ ok: true, results }), error => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  }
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
chrome.tabs.onCreated.addListener(tab => { void adoptOpenedTab(tab).then(() => syncTabs()).catch(() => {}); });
// Unpacked extensions do not pick up new files until reloaded. When the manifest
// on disk carries a newer version and no DOM command is in flight, reload once so
// a harness release reaches Chrome without a manual click in chrome://extensions.
async function reloadIfDiskVersionChanged() {
  try {
    // Every command holds one of these two until it ends or its time is up.
    if (pulseReleases.size || tabQueues.size) return;
    const response = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const disk = await response.json();
    const loaded = chrome.runtime.getManifest().version;
    if (disk?.version && disk.version !== loaded) {
      // storage.session is wiped by reload: hand the agent window's tab ids to
      // the next instance (one-shot, 2 minutes, same window only).
      const s = await chrome.storage.session.get([AGENT_WINDOW_KEY, AGENT_TAB_IDS_KEY, AGENT_RETIRED_KEY]);
      if (Number.isInteger(s[AGENT_WINDOW_KEY]) && Array.isArray(s[AGENT_TAB_IDS_KEY])) {
        await chrome.storage.local.set({ [AGENT_HANDOFF_KEY]: { windowId: s[AGENT_WINDOW_KEY], tabIds: s[AGENT_TAB_IDS_KEY].filter(Number.isInteger), retired: s[AGENT_RETIRED_KEY] || {}, at: Date.now() } });
      }
      chrome.runtime.reload();
    }
  } catch {}
}
const AGENT_HANDOFF_KEY = 'nhdAgentReloadHandoff';
// Adopt only tabs that are still in the same normal, non-incognito agent window.
// Consumed once; a browser restart drops it (onStartup) so reused ids never match.
async function adoptAgentHandoff(maxAgeMs = 120000) {
  try {
    const local = await chrome.storage.local.get([AGENT_HANDOFF_KEY]);
    const h = local[AGENT_HANDOFF_KEY];
    if (!h) return null;
    await chrome.storage.local.remove(AGENT_HANDOFF_KEY);
    if (!Number.isInteger(h.windowId) || !Array.isArray(h.tabIds) || !(Date.now() - Number(h.at) <= maxAgeMs && Date.now() >= Number(h.at))) return null;
    const session = await chrome.storage.session.get([AGENT_WINDOW_KEY]);
    if (Number.isInteger(session[AGENT_WINDOW_KEY])) return null;
    const local2 = await chrome.storage.local.get([AGENT_WINDOW_KEY]);
    if (local2[AGENT_WINDOW_KEY] !== h.windowId) return null;
    const win = await chrome.windows.get(h.windowId);
    if (win?.type !== 'normal' || win.incognito !== false) return null;
    const present = new Set((await chrome.tabs.query({ windowId: h.windowId })).map(t => t.id));
    const tabIds = h.tabIds.filter(id => Number.isInteger(id) && present.has(id));
    if (!tabIds.length) return null;
    await chrome.storage.session.set({ [AGENT_WINDOW_KEY]: h.windowId, [AGENT_TAB_IDS_KEY]: tabIds, [AGENT_RETIRED_KEY]: h.retired || {} });
    return tabIds;
  } catch { return null; }
}
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === POLL_ALARM) {
    void reloadIfDiskVersionChanged();
    void syncTabs().catch(() => {});
    void pollCommands();
  } else if (alarm.name.startsWith(DISCARD_ALARM_PREFIX)) {
    const tabId = Number(alarm.name.slice(DISCARD_ALARM_PREFIX.length));
    if (Number.isInteger(tabId)) void restoreDiscardable(tabId).catch(() => {});
  }
});
chrome.debugger?.onDetach?.addListener(source => { if (Number.isInteger(source?.tabId)) visibilityHolds.delete(source.tabId); });
chrome.tabs.onRemoved?.addListener(tabId => { visibilityHolds.delete(tabId); });
chrome.runtime.onInstalled.addListener(() => { void (handoffOnce ??= adoptAgentHandoff()); void injectScriptsIntoOpenTabs(); startBridge(); });
chrome.runtime.onStartup.addListener(() => { void chrome.storage.local.remove(AGENT_HANDOFF_KEY).catch(() => {}); void injectScriptsIntoOpenTabs(); startBridge(); });
void injectScriptsIntoOpenTabs();
startBridge();
