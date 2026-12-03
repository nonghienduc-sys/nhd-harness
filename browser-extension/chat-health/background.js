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
async function sendDomResult(payload) { return jsonFetch('/api/coc-coc-bridge/result', { method: 'POST', body: JSON.stringify(payload || {}) }); }
async function closeDomTab(tabId) { if (Number.isInteger(tabId)) { try { await jsonFetch('/api/coc-coc-bridge/tab-closed', { method: 'POST', body: JSON.stringify({ tabId }) }); } catch {} } }

function tabMeta(tab) { return { tabId: tab.id, windowId: tab.windowId, url: tab.url || '', title: tab.title || '', active: Boolean(tab.active), pinned: Boolean(tab.pinned), audible: Boolean(tab.audible), status: tab.status || '', incognito: Boolean(tab.incognito), discarded: Boolean(tab.discarded) }; }
async function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Fixed CDP operations for explicit media attachment; no caller-supplied script.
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
function uploadMedia() {
  const source = el => el.currentSrc || el.getAttribute('src') || el.querySelector('source[src]')?.getAttribute('src') || '';
  const media = Array.from(document.querySelectorAll('img,video')).filter(el => Boolean(source(el)));
  return { media, local: media.filter(el => /^(blob:|data:)/i.test(source(el))) };
}
async function uploadWithDebugger(command, tab) {
  const p = command.payload || {};
  const target = { tabId: tab.id };
  const fail = (error, fallbackSafe = false, previewCount = 0) => ({ ok: false, verified: false, error, fallbackSafe, previewCount });
  let attached = false, mutationStarted = false;
  const fresh = () => !command.expiresAt || command.expiresAt > Date.now();
  const evaluate = async expression => {
    const response = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', { expression, objectGroup: 'nhd-upload' });
    if (response.exceptionDetails) throw new Error('upload_target_error');
    return response.result;
  };
  try {
    // Never detach a different debugger session if attach fails.
    try { await chrome.debugger.attach(target, '1.3'); attached = true; }
    catch (error) {
      return fail(/already attached|another debugger|being debugged/i.test(String(error?.message || error)) ? 'debugger_busy' : 'debugger_unavailable', true);
    }
    const current = await chrome.tabs.get(tab.id);
    if (!fresh() || current.url !== p.expectedUrl || current.discarded) return fail('upload_target_changed');
    const selector = JSON.stringify(String(p.selector || 'auto'));
    const expectedUrl = JSON.stringify(p.expectedUrl);
    const input = await evaluate('(location.href === ' + expectedUrl + ' ? (' + findUploadTarget.toString() + ')(' + selector + ') : null)');
    if (!input?.objectId || input.subtype === 'null') return fail('file_input_not_found', true);
    const baseline = await evaluate('(' + uploadMedia.toString() + ')()');
    if (!baseline?.objectId || !fresh()) return fail('upload_target_changed');
    const preflight = await chrome.debugger.sendCommand(target, 'Runtime.callFunctionOn', {
      objectId: input.objectId, functionDeclaration: 'function(expectedUrl){return location.href===expectedUrl && this.isConnected && this.type==="file" && !this.disabled;}',
      arguments: [{ value: p.expectedUrl }], returnByValue: true
    });
    if (preflight.exceptionDetails || preflight.result?.value !== true || !fresh() || (await chrome.tabs.get(tab.id)).url !== p.expectedUrl) return fail('upload_target_changed');
    // The call can have mutated the page even when its response is missing.
    mutationStarted = true;
    await chrome.debugger.sendCommand(target, 'DOM.setFileInputFiles', { files: [p.path], objectId: input.objectId });
    const deadline = Date.now() + Math.max(0, Math.min(Number(p.waitPreviewMs) || 0, 60000));
    let previewCount = 0;
    do {
      const check = await chrome.debugger.sendCommand(target, 'Runtime.callFunctionOn', {
        objectId: baseline.objectId,
        functionDeclaration: 'function(input, expectedUrl) { if (location.href !== expectedUrl) return { changed:true }; const current = (' + uploadMedia.toString() + ')(); const newMedia = current.media.filter(el => !this.media.includes(el) && el.getClientRects().length); const selected = input.files?.length > 0; return { previewCount: current.local.length + (selected ? newMedia.filter(el => !current.local.includes(el)).length : 0), verified: current.local.length > this.local.length || (selected && newMedia.length > 0) }; }',
        arguments: [{ objectId: input.objectId }, { value: p.expectedUrl }],
        returnByValue: true
      });
      if (check.exceptionDetails) return fail('upload_verification_failed');
      const value = check.result?.value;
      if (!value || value.changed) return fail('upload_target_changed');
      previewCount = Number(value.previewCount) || 0;
      if (value.verified) return { ok: true, verified: true, previewCount };
      if (Date.now() >= deadline || !fresh()) break;
      await sleep(Math.min(200, Math.max(0, deadline - Date.now())));
    } while (true);
    return fail('preview_not_seen', false, previewCount);
  } catch {
    return fail(mutationStarted ? 'upload_debugger_failed' : 'upload_target_error', !mutationStarted);
  } finally {
    if (attached) { await chrome.debugger.detach(target).catch(() => {}); }
  }
}

async function executeFileUpload(command, tabId) {
  const p = command.payload || {};
  const fail = error => ({ ok: false, verified: false, previewCount: 0, error });
  if (p.method !== 'debugger' && p.method !== 'datatransfer') return fail('upload_method_invalid');
  const tab = await chrome.tabs.get(tabId);
  if (tab.discarded || !/^https?:\/\//i.test(tab.url || '') || tab.url !== p.expectedUrl) return fail('upload_target_changed');
  if (command.expiresAt && command.expiresAt <= Date.now()) return fail('upload_target_changed');
  if (p.method === 'debugger') {
    if (typeof p.path !== 'string' || !p.path || !Number.isSafeInteger(p.size) || p.size < 0 || p.size > 1024 * 1024 * 1024) return fail('upload_payload_invalid');
    const release = await protectTab(tab);
    try { return await uploadWithDebugger(command, tab); }
    finally { await release().catch(() => {}); }
  }
  const response = await executeDomCommand({ ...command, tabId, type: 'upload_file' });
  return response.result || fail(response.error || 'upload_failed');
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
  await sendDomResult(result);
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
          if (command.type === 'browser_command' || command.type === 'screenshot') {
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
