// Hàm sẵn cho script code_run. Hàm chạy trong vùng cách ly, gọi tool qua callTool bình thường nên
// mọi cổng (chặn thanh toán, checkTool, governor) vẫn áp dụng. Đồng hồ chờ do tiến trình cha giữ.
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_BOOTSTRAP, APP_DOCS } from "./code-run-app.js";
import { FORM_BOOTSTRAP, TAB_DOCS } from "./code-run-form.js";
import { mediaFolderNames } from "./media-folders.js";
import { redactSecrets } from "./sbce-core.js";
import { redact } from "./security.js";
import { TOOL_FACADES } from "./tool-facades.js";

/** Tools that only read. retry() refuses anything else, because repeating a write can send twice. */
export const RETRYABLE_TOOLS = [
  "coc_coc_browsers", "coc_coc_status", "coc_coc_inspect", "browser_status", "browser_inspect",
  "fs_list", "fs_stat", "fs_read", "fs_search", "fs_grep", "office_read", "pdf_pages_view", "pdf_contact_sheet", "office_word_job_status", "fs_inbox_list", "web_search", "web_read", "luat_tim", "luat_doc", "luat_trich", "dia_danh", "co_quan", "luat_kho_trang_thai", "tinh_toan",
] as const;

/**
 * Runs inside the vm context after the base bootstrap. `ask(m)` sends a message to the parent
 * and resolves with its reply.
 */
export const HELPERS_BOOTSTRAP = String.raw`((ask, callTool) => {
  const READS = new Set(${JSON.stringify(RETRYABLE_TOOLS)});
  const TRANSIENT = /bridge_missing|page_slow|not.connected|tab_sleeping|timed? ?out|ECONN|temporar/i;
  const msg = (e) => String(e && e.message || e);
  const wait = (ms) => ask({ type: "wait", ms: Number(ms) || 0 });
  const help = (...names) => ask({ type: "help", names: names.flat().map(String) });
  const isRead = (name, args) => READS.has(name) || (name === "coc_coc_tab" && args && args.action === "list");
  // retry("fs_read", args) hoặc retry(tools.fs_read, args). mark là dấu riêng cho tiến trình cha, như ở open().
  const retry = async (tool, args = {}, { times = 4, delay = 700, mark } = {}) => {
    const name = typeof tool === "function" ? tool.toolName : tool;
    if (!name) throw new Error("retry() cần một tool đọc: retry('fs_read', {path}).");
    if (!isRead(name, args)) throw new Error("retry() chỉ dùng cho lệnh đọc; " + name + " có thể làm hai lần. Gọi một lần rồi đọc lại để kiểm.");
    const max = Math.min(10, Math.max(1, Number(times) || 1));
    for (let i = 1; ; i++) {
      try { return await callTool(name, args, mark); }
      catch (e) { if (i >= max || !TRANSIENT.test(msg(e))) throw e; }
      await wait(delay);
    }
  };
  let chrome;
  const chromeId = () => chrome ??= (async () => {
    const { fixed, majors } = await ask({ type: "chrome" });
    if (fixed) return fixed;
    const all = (await retry("coc_coc_browsers")).browsers || [];
    const ok = all.filter((b) => b.browserId && !/c[oố]c[\s_-]*c[oố]c/i.test([b.browser, b.label, b.userAgent].join(" "))
      && (!majors.length || majors.includes(Number((/\bChrome\/(\d+)/.exec(b.userAgent || "") || [])[1]))));
    if (ok.length === 1) return ok[0].browserId;
    // v0.30.0: several Chrome profiles: take the one marked preferred (macDinh).
    const marked = ok.filter((b) => b.preferred);
    if (marked.length === 1) return marked[0].browserId;
    chrome = undefined;
    throw new Error("Không xác định được đúng một Google Chrome (" + ok.length + " khớp). Truyền {browser: browserId}. Đang nối: " +
      JSON.stringify(all.map((b) => ({ browserId: b.browserId, ua: (/Chrome\/\d+/.exec(b.userAgent || "") || [])[0] }))));
  })().catch((e) => { chrome = undefined; throw e; });
  const makeForms = ${FORM_BOOTSTRAP}, withForms = makeForms(callTool, wait), { openApp, useApp, apps } = ${APP_BOOTSTRAP}(callTool, makeForms, wait);
  const tabOf = (tabId, browser) => {
    const inspect = (args) => retry("coc_coc_inspect", { tab_id: tabId, browser, ...args });
    // Ba hàm đọc trang tự báo hoặc tự lật phần còn lại, nên tiến trình cha không ghi [incomplete] cho chúng nữa.
    const page = (args) => retry("coc_coc_inspect", { tab_id: tabId, browser, op: "snapshot", ...args }, { mark: { paged: true } });
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v) || lo)));
    let warned = false;
    return withForms({
      tab_id: tabId, tabId, browser, inspect,
      // v0.28.2: read() is the first 20 000 chars and says so in the logs when the page is longer.
      read: async (maxChars = 20000, { from = 0 } = {}) => {
        const at = Math.max(0, Math.floor(Number(from) || 0));
        const r = await page({ max_chars: clamp(maxChars, 1000, 100000), ...(at ? { from: at } : {}) });
        if (at && r.from === undefined) throw new Error("Tiện ích Chrome chưa đọc tiếp từ giữa trang được (cần bản 0.5.28). Dùng t.read(100000) để lấy 100.000 ký tự đầu.");
        const text = String(r.text ?? "").slice(0, Math.max(0, maxChars));
        const total = Number(r.totalChars) || 0;
        if (!at && !warned && (total > text.length || (!total && text.length >= maxChars))) {
          warned = true;
          console.log("Trang " + (total ? "dài " + total + " ký tự" : "có thể dài hơn") + ", t.read() mới lấy " + text.length + ". Đọc hết: t.readAll(); đọc tiếp: t.read(n, {from: " + text.length + "}).");
        }
        return text;
      },
      readAll: async ({ max = 1000000 } = {}) => {
        let out = "";
        for (let i = 0; i < 100 && out.length < max; i++) {
          const r = await page({ max_chars: 100000, ...(out.length ? { from: out.length } : {}) });
          if (out.length && r.from === undefined) { console.log("Tiện ích Chrome cũ: chỉ đọc được " + out.length + " ký tự đầu."); break; }
          const part = String(r.text ?? "");
          out += part;
          if (!part || !(Number(r.totalChars) > out.length)) break;
        }
        return out.slice(0, max);
      },
      controls: async (query, limit = 200) => (await inspect({ op: "inspect", limit: clamp(limit, 1, 500), ...(query ? { query: String(query) } : {}) })).controls || [],
      // dy > 0 goes down. selector_id: any item inside the list or chat to move. Two stops in a row is the real end, because feeds load late.
      scroll: async (dy = 800, { selectorId, selector_id = selectorId, dx, times = 1, delay = 800 } = {}) => {
        let moved = 0, still = 0, last;
        for (let i = 0, n = clamp(times, 1, 50); i < n; i++) {
          if (i) await wait(delay);
          last = await callTool("coc_coc_action", { action: "scroll", tab_id: tabId, browser, delta_y: Number(dy) || 0, ...(dx ? { delta_x: Number(dx) } : {}), ...(selector_id ? { selector_id } : {}) });
          const step = last.moved ? (dy ? last.moved.y : last.moved.x) : 0;
          moved += step;
          still = last.moved && !step ? still + 1 : 0;
          if (still > 1) break;
        }
        return { moved, atEnd: last.atEnd, area: last.area };
      },
      waitText: async (text, ms = 15000) => {
        const until = Date.now() + ms, want = [text].flat(), hit = (s) => want.some((w) => w instanceof RegExp ? s.search(w) >= 0 : s.includes(String(w)));
        for (;;) {
          const s = String((await page({ max_chars: 100000 })).text ?? "");
          if (hit(s)) return s;
          if (Date.now() >= until) throw new Error("Chờ " + ms + " ms không thấy: " + want.join(" | ") + ". Đầu trang: " + s.slice(0, 300));
          await wait(700);
        }
      },
    });
  };
  // mark: own = the parent closes this tab when the script stops; keep = it stays open and the reply says so.
  const open = async (url, browser, mark) => {
    const id = browser || await chromeId();
    // "Resource is busy" is refused before the tab opens, so asking again cannot open two.
    let opened;
    for (let i = 1; !opened; i++) {
      try { opened = await callTool("coc_coc_tab", { action: "open", url: String(url), browser: id, active: false, agent_window: true }, mark); }
      catch (e) { if (i >= 12 || !/^Resource is busy:/.test(msg(e))) throw e; await wait(1500); }
    }
    if (typeof opened.tab_id !== "number") throw new Error("Mở tab không trả tab_id: " + JSON.stringify(opened).slice(0, 300));
    return tabOf(opened.tab_id, id);
  };
  const ready = async (t, { waitText, waitMs } = {}) => {
    await retry("coc_coc_inspect", { op: "page", tab_id: t.tabId, browser: t.browser }, { times: 10, delay: 1000 });
    if (waitText) await t.waitText(waitText, waitMs);
  };
  const openTab = async (url, options = {}) => { const t = await open(url, options.browser, { keep: true }); await ready(t, options); return t; };
  const withTab = async (url, fn, options = {}) => {
    const t = await open(url, options.browser, { own: true }), { tabId, browser: id } = t;
    let failed = false;
    try {
      await ready(t, options);
      return await fn(t);
    } catch (e) { failed = true; throw e; }
    finally {
      // A close can report an error after the tab is gone, so the tab list decides.
      let why = "";
      try { const r = await callTool("coc_coc_tab", { action: "close", tab_id: tabId, browser: id }); if (r && r.ok === false) why = String(r.reason); } catch (e) { why = msg(e); }
      for (let i = 0; why && i < 4; i++) {
        try { const r = await callTool("coc_coc_tab", { action: "list", browser: id }); if (Array.isArray(r.tabs) && !r.tabs.some((x) => x.tab_id === tabId)) { why = ""; break; } } catch {}
        await wait(1000);
      }
      if (why) console.log("CHƯA ĐÓNG tab " + tabId + (failed ? " (script lỗi)" : "") + ": " + why);
      else await ask({ type: "closed", tabId });
    }
  };
  const loaded = new Map();
  const load = (name) => {
    if (!loaded.has(name)) loaded.set(name, ask({ type: "script", name }).then((src) => (0, eval)("(async (args) => {" + src + "\n})\n//# sourceURL=" + name + ".js")));
    return loaded.get(name);
  };
  // "then" must stay undefined, or awaiting the object would look like a promise.
  const scripts = new Proxy({}, { get: (_t, name) => typeof name !== "string" || name === "then" ? undefined
    : name === "list" ? (query = "") => ask({ type: "scripts", query: String(query) })
    : name === "save" ? async (ten, given, evidence) => {
      if (typeof given === "function") throw new Error("Không nhận hàm: hàm có thể dùng biến ở ngoài nó. Muốn lưu script đang chạy: scripts.save(ten, {ghi_chu, tham_so, thu_dat: ketQua}).");
      // {ghi_chu, tham_so} thay cho mã: máy chủ lấy mã của script vừa chạy đạt, AI khỏi gõ lại.
      const { source, thu_dat, ...about } = typeof given === "string" ? { source: given } : await ask({ type: "script_reuse", ask: given });
      (0, eval)("(async (args) => {" + source + "\n})");
      const saved = await ask({ type: "script_save", name: String(ten), source, evidence: typeof given === "string" ? evidence : { thu_dat } });
      loaded.delete(ten);
      return typeof given === "string" ? saved : { ...saved, goi: "scripts." + ten + "(" + (given.tham_so ? JSON.stringify(given.tham_so) : "") + ")", ...about };
    }
    : async (args = {}) => (await load(name))(args) });
  const job = (fn, { args, ...options } = {}) => callTool("code_job", { op: "start",
    code: typeof fn === "string" ? fn : "return await (" + fn + ")(" + JSON.stringify(args === undefined ? {} : args) + ");", ...options });
  const last = () => ask({ type: "last" });
  Object.assign(globalThis, { scripts, job, wait, help, last, retry, chromeId, withTab, openTab, useTab: (tabId, browser) => tabOf(tabId, browser), openApp, useApp, apps });
})`;

/** What tools return and the traps a schema does not show. Parameters come from the live schema. */
const NOTES: Record<string, string> = {
  tinh_toan: "Exact decimals, never JS floats for money: tinh_toan({bieu_thuc:['a = 1250000*12','a*8%','lam_tron(a/7,-3)']}) -> {ket_qua:[{bieu_thuc,ten?,ket_qua:'1200000',hien_thi:'1.200.000',gan_dung?,loi?}],so_loi}; numbers like '1.234.567,5' go in bien:{gia:'1.234.567,5'}; % is /100; lam_tron(x,n) half-up, n<0 rounds to tens/thousands. op:'vat' {so_tien,thue_suat:8,loai:'da_thue'}; op:'phan_bo' {tong,ty_le:{A:2,B:1}} parts sum exactly; op:'lai' {goc,lai_suat_nam:12,so_thang:12,cach:'tra_gop_deu'|'du_no_giam_dan'|'don'|'kep'}; op:'khau_hao' {nguyen_gia,so_nam,cach:'duong_thang'|'so_du_giam_dan',theo:'thang',bat_dau:'2026-01'}; op:'cot' {path,cot:'Thành tiền'|'F',sheet?} -> dem,tong,tb,min,max,bo_qua,mo_ho (check samples).",
  coc_coc_point: "Canva/canvas by picture: s=await tools.coc_coc_point({op:'shot',tab_id,browser,grid:100}) -> {shot_id,rong,cao} + image (call code_run with images:true to see it; x,y = image pixels). Then {op:'click'|'double_click'|'right_click'|'move',tab_id,browser,shot_id,x,y}, {op:'drag',x,y,to_x,to_y}, {op:'type',text,x?,y?} (Unicode, clicks x,y first), {op:'key',key:'CTRL+Z'|'DELETE'|'ESCAPE',repeat?}, {op:'wheel',x,y,delta_y}. Each returns a new shot_id, after image and so_sanh {doi,thay_doi_pct,vung,gan_diem}. doi false: missed or not drawn yet, look before retrying. point_shot_stale: shoot again.",
  tool_search: "Returns {ket_qua:[{loai:'tool'|'script',ten,mo_ta,goi}]}, top 5. Vietnamese with or without accents. Object.keys(tools) lists every tool name.",
  ke_toan_doc_chung_tu: "Returns {loai,trang_thai,nghi_ngo,ly_do,bang:[{ngay,so_ct,ky_hieu,mst_ban,tien_truoc_thue,tien_thue,tong_tien,thu,chi,so_du,nghi_ngo}],hoa_don?,tom_tat?,sha256}. trang_thai can_nhap_tay or nghi_ngo: show the user, do not post blindly.",
  ke_toan_so: "ghi: but_toan {ngay:'YYYY-MM-DD', dien_giai, chung_tu:{loai:'hoa_don_vao',so,ky_hieu,mst_ban,tep}, dong:[{tk:'1561',no:1000000,vat_tu,so_luong},{tk:'1331',no:100000},{tk:'331',co:1100000,doi_tuong}]}. Amounts are integer dong. Wrong entry: dieu_chinh {tham_chieu,dao:true,ly_do}. Before any report: kiem_tra {tu,den,kiem_ke_quy,sao_ke_tep}; dat:false means list khac_biet, never call it done.",
  coc_coc_browsers: "Returns {browsers:[{browserId,browser,label,profile:{name,account},preferred}]}. browser is the real browser (chrome/coccoc). chromeId() picks the one Google Chrome, or the preferred profile when several.",
  coc_coc_tab: "list returns {tabs:[{tab_id,browserId,url,title}]}; open returns {tab_id,da_noi}. da_noi:false = wait and reuse tab_id, never open again. Use active:false, agent_window:true. close keeps a tab with unsent text (unsaved_changes) unless accept_dialog:true, which drops that text. A tab belongs to the task that opened it (list shows chu, cua_minh); other tasks get tab_cua_viec_khac on click/type/navigate/close. Closing a tab outside the agent window that the harness did not open needs allow_user_tab:true. Prefer withTab() or openTab().",
  coc_coc_inspect: "inspect returns {controls:[{selector_id,tag,role,name,text,value,href}]}, cut silently at limit; snapshot returns {text,totalChars,from}; from reads on past max_chars (100000). In withTab, t.read() is the first 20000 chars: t.read(n,{from}) or t.readAll() for long pages. Needs tab_id and browser. selector_id expires on redraw and after any click: inspect again. For a form use t.form(), t.fill({'Label':value}), t.click('Button') of openTab/withTab/useTab. Background tabs cannot take screenshots.",
  coc_coc_click: "By visible text: t.click('Button', {waitText}). Do not click again when clicked is true or unknown; inspect first. A button click waits up to 0.9 s and returns thong_bao:[{text,kind:loi|thanh_cong|canh_bao|thong_bao}] for toasts that vanish quickly, and loi_form {loi,o_khong_hop_le,o_moi_bi_loi,mau} when the click made fields invalid (Save that did nothing).",
  coc_coc_action: "scroll: delta_y > 0 goes down, selector_id = an item inside the list to move. click = one real background click. handle_dialog needs tab_id, accept is false by default. select: value is the option TEXT (accents/case ignored) for a native select or a dropdown control (inspect shows role combobox, type custom-select: nz-select, ng-select, mat-select, Select2...); it opens the list, scrolls/searches it, clicks the option and returns {chosen,displayed,verified}; option_not_found lists the options. press needs key; type is ASCII only; x_ratio needs selector_id, plus key when action is press. Do not repeat when the result is unknown.",
  coc_coc_fill: "Facebook/Draft.js editors: mode:paste, clear_first:true, then read the text back. Date pickers (inspect type date-picker): give the date in the format the field shows; fill types it, presses Enter, closes the panel and checks the value stayed (persisted:true); not_persisted means the picker refused it.",
  coc_coc_edit_text: "Facebook/Draft.js editors: mode:paste, clear_first:true, then read the text back.",
  coc_coc_upload_file: "path must be inside {folders}: copy the file there first. Short form: t.upload(path). Business Suite: method:'debugger' without selector. ok:false with preview_not_seen: the file may already be in the page, read the page before another try.",
  coc_coc_save_as: "After t.click on a download button no file shows up in Downloads: Chrome may be asking where to save. coc_coc_save_as({op:'list',wait_ms:8000}) returns {count,dialogs:[{name,page}]}; coc_coc_save_as({name:'<name shown in the box>',path:'D:/folder/file.mp4'}) saves, returns {path,state:'xong'|'dang_tai'}; {op:'cancel',name} closes the box. One box at a time.",
  coc_coc_save_image: "path must be inside {folders}; pick the image by selector_id, selector or alt_contains.",
  web_search: "Returns {source,results:[{title,url,snippet}],note?}. Takes 1-10 s. Use it instead of opening Google in a tab, then web_read the pages you need. Snippets can be old or wrong: read the page before quoting a number.",
  luat_tim: "Vietnamese law lookup without a Google tab: luat_tim({query:'358/2025/NĐ-CP'}) or keywords, optional loai, co_quan, nam, dia_ban. Returns {ket_qua:[{so_hieu,tieu_de,url,nguon,chinh_thong,khop_so_hieu,ngay_ban_hanh,trich_doan}],tim_bang,truy_cap,note?}, official sources first; thuvienphapluat/luatvietnam are only for finding the number. Snippets are not quotes: read with luat_doc.",
  luat_doc: "Full text of a legal document: luat_doc({so_hieu:'358/2025/NĐ-CP'}) or {url}. Takes the page text, the Công báo DOCX or the PDF (scanned pages OCR in Vietnamese, ~100 s per call; trang_chua_ocr = call again with the same args). Cached in D:\\NHD-LuatVN\\kho_van_ban. Returns {so_hieu,tieu_de,url,nguon,chinh_thong,ban_hanh,hieu_luc,lien_quan?,tong_ky_tu,day_du,truy_cap} plus: text with tu_ky_tu/so_ky_tu (default 40000, max 200000) and con_tiep for the next offset; or dieu:57 (+khoan:2, diem:'a') -> trich{tieu_de,nguyen_van,so_cho_khop?}; or tim:'chuyển tiếp' -> cho_khop[{vi_tri,dieu,tieu_de_dieu,doan}]. Never cite an article number from memory: quote it with dieu first.",
  luat_hieu_luc: "luat_hieu_luc({so_hieu:'27/2022/NĐ-CP', ngay_ap_dung:'2026-10-09'}) = status on the signing date of the paper being checked, never today by default when you know that date. Returns {trang_thai: con_hieu_luc|het_mot_phan|het_hieu_luc|chua_hieu_luc, het_tu, thay_the_bai_bo[], sua_doi[], chuyen_tiep[{van_ban,dieu,khoan,nguyen_van,url}], phan_loai{ĐÃ CHỐT,CHƯA CHỐT,CHƯA RÕ}, da_doc}. Knows the replacing text: van_ban_moi:['358/2025/NĐ-CP']. 30-120 s. Expired + chuyen_tiep = the old text may still apply: read the quoted clause.",
  luat_trich: "luat_trich({so_hieu, dieu, khoan?, diem?, noi_dung:'what the paper says it is about'}) -> {trich{tieu_de,nguyen_van}, kiem{ket_qua: khop|can_xem|khong_khop}}. Call it for every article a paper cites before writing it.",
  luat_kiem_dan_chieu: "luat_kiem_dan_chieu({path:'...docx', ngay_ky?}) lists every cited legal document and the problems: nghi_sai_dieu (with the better-matching article), khong_co_dieu/khoan, sai_ngay_ban_hanh, sai_ten_luat, ky_hieu_co_quan (renamed agency), het_hieu_luc_tai_ngay_ky, kiem_chu_the (Commercial Law with a private person). doi_chieu_nguon:false = offline, kiem_hieu_luc:true also runs luat_hieu_luc (slow). Returns {loi[],phan_loai,van_ban,doi_chieu}. Never edits the file.",
  docx_doi_chieu: "docx_doi_chieu({path, sua_list:[{tim:'Luật dân sự kí ngày 24 tháng 1 năm 2015', thay:'Bộ luật Dân sự số 91/2015/QH13 ngày 24 tháng 11 năm 2015', ly_do:'Sai tên và ngày', can_cu:'...'}, {tu_doan:'Điều 10.', den_doan:'3. Hai bên', ly_do:'...', chuyen_toi:'Điều 6 khoản 2'}]}) writes <name>_doi_chieu.docx, _ban_sach.docx, _bang_tong_hop.docx. DOI_CHIEU_CHAN lists what to fix in chan; nothing is written then.",
  dia_danh: "dia_danh({ten:'Bắc Ninh', ngay:'2026-09-15'}) -> {ten_dung:'tỉnh Bắc Ninh', phan_loai}. da_kiem:false = from the HTX note, not yet checked against the resolution: CHƯA CHỐT.",
  luat_kho_cap_nhat: "Starts a background review and returns job_id; poll luat_kho_trang_thai({job_id}). che_do moi|hieu_luc|anh_huong|day_du. Topics and HTX folders: chu_de.json in D:\\NHD-LuatVN. Report: D:\\NHD-LuatVN\\bao_cao\\RA_SOAT_<date>.md, only when something changed.",
  web_read: "Returns {title,url,text,chars,truncated,next_from?,note?}. from:N reads on from character N (max_chars up to 200000). Public pages only: for sign-in or JavaScript pages use withTab. Read several at once with Promise.allSettled, and return only the lines you need.",
  fs_recent: "Use FIRST to find a file the user saved or downloaded; never scan drives for it. fs_recent({}) = files saved in the last 48 h, newest first; fs_recent({query:'bao gia tu bep', ext:'docx,pdf'}) finds by name or folder words, accents optional, any date; query:'*.xlsx' with hours:24. Returns {hits:[{path,name,size,savedAt,ago}],note?} in under 0.1 s from a background index of Desktop, Documents, Downloads, Pictures, Videos, OneDrive and drive D (temp, cache, code and backup folders skipped). Nothing found: fs_list name+recursive on a narrow folder. op:'trang_thai' shows the index.",
  fs_edit: "fs_edit({path, edits:[{old,new,all?}]}) changes parts of a text file: old must match exactly once unless all:true. Keeps line endings and encoding. Returns {path,changed,changes:[{line,count,now}]}. On an error nothing was changed.",
  fs_apply_write: "fs_apply_write({path, content}) writes the whole file at once and creates its folders. To change part of a file use fs_edit.",
  fs_append: "fs_append({path, text}) adds text at the end of a file. Shared logs NHAT_KY*/SO_LOI* are append-only: fs_apply_write that drops old lines is refused.",
  so_loi: "A Harness tool or saved script misbehaves (not a mistake in your script): so_loi({cong_cu:'t.upload', loi:'exact message, what you did', boi_canh, cach_tam:'what worked instead', ai:'your name'}) returns {ma,da_gap?:{so_lan_truoc,cach_tam,tung_sua}}. so_loi({op:'xem',query?}) returns {loi_mo:[{so_lan,cong_cu,loi,cach_tam,ma}]}; so_loi({op:'xong',ma,cach_sua}) after a fix was tested. No customer names, phone numbers or secrets.",
  fs_delete_many: "Two steps: fs_delete_many({op:'xem', root, name:'*.tmp', recursive, older_than_days}) or ({op:'xem', paths:[...]}) returns {ma, so_luong, danh_sach}; check it, then fs_delete_many({op:'xoa', ma}). Everything goes to the Recycle Bin.",
  fs_list: "Returns {entries:[{name,path,type,size,modifiedAt}],truncated?,note?}. name:'*GDPX*' with recursive:true searches the whole tree by name and adds {timed_out,remaining_dirs}; it stops before code_run time runs out and keeps what it found.",
  fs_read: "Returns {text,redacted}: the whole file inside a script. start_line/end_line read a part. Never write back text with [REDACTED].",
  fs_search: "Returns {hits:[{path,excerpt}]} from an index that can be stale.",
  pdf_document: "Local PDFs. inspect returns {pages,scannedPages}. read takes start_page,end_page and returns {pages:[{page,text}],nextCursor:{start_page}|null,scannedPages?}. ocr is for scans: pages, or start_page/end_page, or neither = every scanned page; a PNG/JPG path needs no pages. It reads page by page, stops before the script's time runs out and returns {pages:[{page,text,confidence}],complete,unfinishedPages?,failedPages?}. A page takes 5-120 s. complete:false = call again with pages: r.unfinishedPages. Over 3 scanned pages use job: await job(async ({path}) => { const all = []; let pages; do { const r = await tools.pdf_document({action:'ocr', path, pages}); all.push(...r.pages); pages = r.unfinishedPages; } while (pages); return all; }, {task:'Đọc PDF scan', args:{path}}). Check names and numbers against the image.",
  office_read: "xlsx returns {sheets:[{name,rows}]}. rows[0] is row 1, row[1] is column A (row[0] is empty, blank rows are null): const s = (await tools.office_read({path})).sheets[0]; s.rows.filter(Boolean).map(r => [r[1], r[2]]). Formula cells are {formula,result}. docx returns {text,tables}.",
  office_word_job: "Takes .docx/.doc/.rtf. Runs in its own hidden Word, so the user's open Word is never touched. Returns {ok,status:'done',output,page_count}; status 'running' = ask office_word_job_status({job_id, wait_s:40}), never start again. An existing output name becomes _v2: use the returned output.",
  office_fix_runts: "check_only:true returns {checked,pages,runts:[{page,text,last_line_words}],short_lines} and writes nothing. Otherwise returns {fixed:[{page,text,how}],needs_review,pages_before,pages_after,out} and images of the changed pages (code_run images:true). Look at them, and at needs_review, before handing the file over.",
  pdf_pages_view: "Pages count from 1. Needs images:true on code_run to see them. Returns {page_count,images:[{page_no,width_mm,height_mm}],next_pages?}: pass pages: r.next_pages in the next code_run. crop is {x,y,w,h} from the top left in mm, or 0..1 of the page.",
  docx_replace: "out must differ from path; an existing out becomes _v2. Returns {replaced:[{find,count}],pages_before,pages_after,shapes_before,shapes_after,out}. A phrase with count 0 was not found. count_pages:false skips Word and takes under 1 s.",
  docx_fit_pages: "Returns {used,pages_before,pages_after,out}. FIT_IMPOSSIBLE gives min_pages and writes nothing.",
  docx_mail_merge: "Template fields {{ten}} or «ten»; {{stt}} is the row number. name_pattern such as 'Thư mời {{ten}}'. Returns {files,count,combined_pdf?,pages_each?}.",
  ps_script_run: "args is an array, one item per word: ['-Path', 'D:\\HTX\\Kế hoạch']. Returns {ok,exit_code,stdout,stderr}; a failing script gives ok:false and does not throw. background:true returns {run_id,log}: read the log later, its last line is [xong] with the exit code. Inside the script, $PSScriptRoot works, $MyInvocation does not.",
  script_from_file: "Use it instead of pasting a long script. A .py sees sys.argv, __file__ and its own folder for imports. Returns {ok,exit_code,stdout,stderr,json?}.",
  fs_inbox_take: "Two steps from Claude to disk: device_commit_files into the drop folder (only when get_device_info names this computer), then this. An existing name becomes _v2: use the returned path. Compare bytes and sha256 with what you sent.",
  fs_fetch_url: "Returns {path,bytes,sha256,content_type,host}. FETCH_GOT_PAGE = the address gives a sign-in or preview page. At most 45 s.",
  print_duplex_plan: "Returns {plan_id,paper_sheets,passes:[{pass,side,pages,sheets}],instructions}. Tell the user instructions.truoc_luot_1, then print_pass({plan_id, pass:1}), one pass per code_run: pass 2 only after the user says the paper is back in the tray. BLANK_PAGES names pages to remove first.",
  print_pass: "Returns tell_user: say it to the user as is. PRINTER_OFFLINE or PRINTER_BUSY = nothing was sent. PRINT_NOT_QUEUED or PASS_ALREADY_SENT = ask what came out before again:true.",
  fs_stat: "Returns {type,size,hash}.",
  terminal_execute: "Returns {code,stdout,stderr,timedOut}; a non-zero code does not throw. PowerShell 5.1: no && or ||. It is already PowerShell: write the command itself, not powershell -Command \"...\". Whole-drive name search: fs_list({path, name, recursive:true}). A program with a window: openApp, or Start-Process; cmd /c start waits until that program closes.",
  python_run: "Returns {code,stdout,stderr,json?}; json when stdout is JSON. args is a global in the code. The code can call tools too: tools.fs_read(path='D:/a.txt').text, call_many([(name, args), ...]) runs 4 at a time. Non-zero code does not throw. Isolated: sys.path.insert(0, dir) to import local modules.",
  fs_grep: "For files too long for fs_read. Returns {hitCount,returned,passages:[{from,to,hits,text}]}; each line of text starts with its number.",
  video_queue: "xem returns {videos:[{phim,trang_thai,percent,eta,loi}]}; them/bo need ten = film folder; han_dang gio_dang:[{ten,luc:'2026-12-14T19:30'}] returns {canh_bao}. Films take hours: never wait for one.",
  code_job_wait: "Returns {done,ket_qua:{ok,value}} when finished, else {done:false,so_lenh,dang_lam,logs}. One call per code_run, at most 45 s.",
  code_job: "Work known to take minutes: const {job_id} = await job(async (args) => {…}, {task, args}); later tools.code_job_wait({job_id}), or code_job({op:'status'|'cancel', job_id}). Same helpers inside; outside variables only through args. Max 2 at once, 2 h. Minutes-long: code_job({op:'bao', job_id}) once, then end the turn; harness posts '[Harness báo] ...' into the ChatGPT web chat that is answering (kenh:'claude', url:'https://claude.ai/...' for Claude) when it ends. A script that runs its own process: code_job({op:'bao', tep, khi_co:'^Trạng thái: *(xong|loi)', doc:'how to read', task}). bao_ds lists, bao_huy {ma}.",
};

const scalar = (s: any): string => {
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (Array.isArray(s.enum)) return s.enum.join("|");
  if (Array.isArray(s.anyOf ?? s.oneOf)) return (s.anyOf ?? s.oneOf).map(scalar).join(" | ");
  if (s.type === "array") return `[${scalar(s.items ?? {})}]`;
  if (s.type === "object" || s.properties) return s.properties ? `{${fields(s)}}` : "object";
  const low = s.minimum ?? (s.exclusiveMinimum === undefined ? undefined : `>${s.exclusiveMinimum}`);
  const big = (n: unknown) => typeof n === "number" && Math.abs(n) >= Number.MAX_SAFE_INTEGER;
  if (s.type === "integer" || s.type === "number") {
    const a = big(low) ? undefined : low, b = big(s.maximum) ? undefined : s.maximum;
    return (s.type === "integer" ? "int" : "num") + (a === undefined && b === undefined ? "" : ` ${a ?? ""}..${b ?? ""}`);
  }
  if (s.type === "string") return "str" + (s.maxLength ? `≤${s.maxLength}` : "");
  return String(s.type ?? "any");
};
const fields = (s: any, hidden?: ReadonlySet<string>): string => {
  const required = new Set<string>(Array.isArray(s.required) ? s.required : []);
  return Object.entries(s.properties ?? {}).filter(([k]) => !hidden?.has(k)).map(([k, v]) => `${k}${required.has(k) ? "" : "?"}: ${scalar(v)}`).join(", ");
};

/** Chỉ cần khi phải xem trước rồi mới áp dụng; ở chế độ mở thì chúng làm AI tưởng phải xin mã xác nhận. */
const PREVIEW_ONLY = new Set(["action_id", "command_hash", "confirmation_token", "critical_confirmation", "task_run_id"]);

/** Câu chỉ có nghĩa ở chế độ phải xin phép, hay khi gọi từng tool thay vì viết script. */
const NOT_IN_OPEN = /authoriz|one-time|previewed|\blease\b|Open access mode/i, NOT_IN_SCRIPT = /^3\+ pages:/;

/** One line per tool: "fs_read(path: str, start_line?: int 1..) — Read a file. Returns {text}". */
export function compactToolHelp(tool: { name: string; description?: string; inputSchema?: any }, { maxChars = 1_400, open = false } = {}): string {
  const brief = (tool.description ?? "").replace(/\s+/g, " ").trim().split(/(?<=\.)\s/).filter(s => !NOT_IN_SCRIPT.test(s) && !(open && NOT_IN_OPEN.test(s)));
  // Ghi chú không thay mô tả: bản nháp của 0.41.0 từng bỏ mô tả, mất luôn câu "ảnh phải nằm trong Downloads/Videos".
  const known = NOTES[tool.name], most = known ? 240 : 600;
  const about = brief.reduce((text, next) => text.length + next.length < most ? `${text} ${next}`.trim() : text, "") || (known ? "" : (brief[0] ?? "").slice(0, 700));
  const note = [about, known?.replace("{folders}", mediaFolderNames())].filter(Boolean).join(" ");
  // Bản đầy đủ mới cần trường xem trước: preview_* luôn trả action_id nên các tool áp dụng của chúng giữ nguyên.
  const direct = open && "path" in (tool.inputSchema?.properties ?? {}) || open && "command" in (tool.inputSchema?.properties ?? {});
  const signature = `${tool.name}(${fields(tool.inputSchema ?? {}, direct ? PREVIEW_ONLY : undefined)})`;
  const room = maxChars - note.length - 3;
  return `${signature.length > room ? signature.slice(0, room - 16) + "… tool_describe)" : signature}${note ? " — " + note : ""}`;
}

/** v0.33.0: script helpers are not tools, but help() is where people look for them. */
export const HELPER_DOCS: Record<string, string> = {
  withTab: "withTab(url, async t => {...}, {browser?, waitText?, waitMs?}) opens a background Chrome tab, runs the function, then closes the tab, also after an error. Without browser it uses chromeId(). "
    + Object.values(TAB_DOCS).join(". ") + ". Same label twice: 'Label#2'; no label: '#3' from t.form(). Raw ids: t.tab_id, t.browser.",
  openTab: "const t = await openTab(url, {browser?, waitText?, waitMs?}) is withTab without the closing: the tab stays for your next script, useTab(tab_id). Call t.close() when the job is done. Methods of t: help('withTab').",
  useTab: "useTab(tab_id, browser?) gives the t object of withTab for a tab that is already open; it does not close it. Methods of t: help('withTab').",
  openApp: "const w = await openApp('Calculator' | 'D:/a.docx' | 'D:/x/app.exe', {args?, waitText?, ms?}) opens a Windows app or document behind the user's windows, never using their mouse or keyboard. "
    + Object.values(APP_DOCS).join(". ") + ". Browsers, AI apps, terminals and password managers are refused.",
  useApp: "const w = await useApp('words of the window title, or the app name', {ms?}) takes a window that is already open; ms: wait that long for one that is still starting. It is the user's: w.close() is refused. Methods of w: help('openApp').",
  apps: "await apps() lists the open windows: [{title, app, minimized?, front?}]. Then useApp('title').",
  chromeId: "await chromeId() returns the browserId of the one Google Chrome, or of the preferred profile when several are connected.",
  retry: "await retry(name, args, {times=4, delay=700}) repeats a READ tool after a transient error (bridge_missing, page_slow, timeout). Refuses writes.",
  wait: "await wait(ms) pauses the script; it cannot wait past the code_run time left.",
  scripts: "await scripts.list('keyword') lists saved scripts; await scripts.ten_script(args) runs one. Keep a script that worked, without retyping it: await scripts.save('ten_viec', {ghi_chu:'What it does. What it returns.', tham_so:{khach:'Công ty A', ngay:'26/12/2026', so_luong:5, lap_dat:true}}) takes the newest script of this chat that worked and holds those values, and reads them from args next time. A number or true/false is found by the label or variable in front of it, so name the parameter after that: 'Có lắp đặt':true is lap_dat. Its openApp takes the window this task has opened but not touched yet. In the script itself: add thu_dat: its result. Check da_thay (places changed), trong_cau (sentences that hold a parameter) and con_ghi_cung (dates left fixed) in the reply. Other code: scripts.save(ten, source, {thu_dat}), source starts with // lines.",
  last: "await last() returns the results of your last 3 finished code_run calls. Use it when an answer was lost (Bad Gateway, timeout) before running a script again.",
  job: "await job(async (args) => {...}, {args}) runs a long script in the background (code_job); then code_job_wait({job_id}).",
  help: "await help('tool_name', ...) returns usage for tools or helpers. Always await it: without await the script returns {}. Facade tools list their op values (e.g. help('coc_coc_inspect')).",
};

/** Tên cũ vẫn gọi được nhưng không còn trong danh mục: coc_coc_page = coc_coc_inspect op page. */
const FOLDED = new Map(TOOL_FACADES.flatMap(f => Object.entries(f.members).filter(([, member]) => member !== f.name).map(([op, member]) => [member, { tool: f.name, op }] as const)));

/** Closest names first, so a wrong name costs no extra round trip. */
export function describeTools(tools: any[], names: string[], options?: { maxChars?: number; open?: boolean; rules?: string }): string[] {
  const list = names.length ? [...new Set(names)].slice(0, 12) : Object.keys(NOTES);
  return list.map(name => {
    if (name === "rules" && options?.rules) return options.rules;
    const folded = FOLDED.get(name);
    const tool = tools.find(t => t.name === (folded?.tool ?? name));
    if (tool) return (folded ? `${name} = ${folded.tool} with op:'${folded.op}'. ` : "") + compactToolHelp(tool, options);
    // help('upload'), help('t.fill'): lệnh của t trong withTab. help('w.fill'): lệnh của w trong openApp. help('window'), help('app'): AI quên tên lệnh.
    const helper = HELPER_DOCS[name] ?? (/^(?:w|app|window|desktop|computer)s?$/i.test(name) ? HELPER_DOCS.openApp : /^(?:t|tab|browser|chrome)s?$/i.test(name) ? HELPER_DOCS.withTab : undefined) ?? (/^w\./.test(name) ? APP_DOCS[name.slice(2)] ?? HELPER_DOCS.openApp : TAB_DOCS[name.replace(/^t\./, "")] ?? (/^t\./.test(name) ? HELPER_DOCS.withTab : APP_DOCS[name]));
    if (helper) return helper;
    const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1);
    const near = tools.map(t => ({ name: String(t.name), hit: words.filter(w => String(t.name).includes(w)).length }))
      .filter(t => t.hit > 0).sort((a, b) => b.hit - a.hit).slice(0, 8).map(t => t.name);
    return `${name}: không có công cụ này.${near.length ? " Gần giống: " + near.join(", ") : ""}`;
  });
}

/** Major versions installed on this machine; Cốc Cốc reports itself as another Chrome version. */
export async function installedChromeMajors(): Promise<number[]> {
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
    .filter((p): p is string => !!p).map(p => join(p, "Google", "Chrome", "Application"));
  const majors = new Set<number>();
  for (const root of roots) {
    const names = await readdir(root).catch(() => [] as string[]);
    if (!names.includes("chrome.exe")) continue;
    for (const name of names) if (/^\d+(\.\d+){3}$/.test(name)) majors.add(Number(name.split(".")[0]));
  }
  return [...majors];
}

/** Short outline of a value that went to a file. */
export function valueShape(value: unknown): string {
  if (typeof value === "string") return `string(${value.length})`;
  if (Array.isArray(value)) {
    const first = value[0];
    const inner = first && typeof first === "object" && !Array.isArray(first) ? `{${Object.keys(first).slice(0, 20).join(",")}}` : typeof first;
    return `array(${value.length})${value.length ? " of " + inner : ""}`;
  }
  if (value && typeof value === "object") return `{${Object.entries(value).slice(0, 20)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? `array(${v.length})` : typeof v === "string" ? `string(${v.length})` : typeof v}`).join(", ")}}`;
  return typeof value;
}

/** Writes one line per row (or plain text), so fs_read line ranges can page through it. */
export async function saveLongResult(dir: string, value: unknown, codeSha256: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 1);
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 17);
  const file = join(dir, `out_${stamp}_${codeSha256.slice(0, 8)}.${typeof value === "string" ? "txt" : "json"}`);
  await writeFile(file, redact(redactSecrets(text)), { encoding: "utf8", flag: "wx" });
  return file;
}
