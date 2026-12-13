import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const panel = readFileSync(new URL("../dashboard/code-run-panel.js", import.meta.url), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));

test("Claude details load on demand, keep scroll and sort, and hide on legacy 404", async () => {
  const source = readFileSync(new URL("../dashboard/code-run-tokens.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /innerHTML/);
  class Element {
    children = [];
    style = { setProperty() {} };
    classList = { contains: () => true };
    get lastElementChild() { return this.children.at(-1); }
    append(...items) { this.children.push(...items); }
    insertBefore(item) { this.append(item); }
    replaceChildren(...items) { this.children = items; }
    setAttribute(key, val) { this[key] = val; }
    querySelector() { return this.children[0]; }
    querySelectorAll() { return []; }
  }
  const elements = {}, window = {}, urls = [];
  const get = id => elements[id] ??= new Element();
  const claude = { input: 1, cacheWrite: 2, cacheRead: 3, output: 4 };
  const totals = { claude, codex: { input: 0, cached: 0, output: 0 } };
  const firstAt = +new Date(2026, 11, 3, 8, 5);
  const group = { ...claude, id: "abc", requests: 2, firstAt, lastAt: firstAt, title: null, folder: "Demo" };
  const groups = [group];
  let work = "mcp__my_server__code_run · Đọc a_b · Read";
  const session = { ...totals.codex, id:"xyz", requests:1, firstAt, lastAt:firstAt, running:true };
  let legacy = false, tick, delay, codexError = 404;
  const data = { generatedAt: 1, hours: 24, totals, sources: {claude:"ok",codex:"ok"}, codexLimit:null,
    buckets: Array.from({length:24}, (_,start) => ({...totals, start, codexPercent:null})) };
  runInNewContext(source, { window, AbortController, ResizeObserver: class { observe() {} },
    document: {getElementById:get, createElement: () => new Element()},
    setTimeout(fn, ms) { tick = fn; delay = ms; }, clearTimeout() {},
    fetch: async url => {
      urls.push(url);
      if (url.includes("/codex")) {
        if (codexError) return {status:codexError, ok:false};
        const work = "CommandExecution · CommandExecution · FileChange · ImageView · Extension · code_run";
        return {ok:true, json:async () => url.includes("&group=")
          ? {generatedAt:1, total:1, requests:[{...totals.codex, at:firstAt, model:"test", work}]}
          : {generatedAt:1, groups:[session]}};
      }
      if (legacy && url.includes("/claude")) return {status:404};
      const result = url.includes("&group=") ? {generatedAt:1, total:2, requests:[
        {...claude, work, at:1, model:"fake", subagent:true}]} :
        url.includes("/claude") ? {generatedAt:1, groups} : data;
      return {ok:true, json: async () => result};
    } });
  window.crTokensView.start(() => {});
  await flush();
  assert.equal(urls.length, 3);
  assert.equal(get("crCodex").hidden, true);
  assert.equal(delay, 60000);
  const card = get("crMetrics").children[1];
  assert.equal(card.children[1].textContent, "2 request");
  assert.equal(card.children[3].textContent, "Vào 1\nGhi cache 2\nĐọc cache 3\nRa 4");
  const box = get("crClaudeGroups").children[0];
  const [summary, actions, scroll, more] = box.children;
  assert.equal(summary.children[0].textContent, "Luồng ở Demo, bắt đầu 08:05 03/12");
  group.folder = null;
  await tick();
  assert.equal(summary.children[0].textContent, "Luồng chưa đặt tên, bắt đầu 08:05 03/12");
  group.folder = "Demo";
  groups.push({ ...group, id: "def", firstAt: firstAt + 1000 });
  await tick();
  const second = get("crClaudeGroups").children[1].children[0].children[0];
  assert.equal(second.textContent, "Luồng ở Demo, bắt đầu 08:05 03/12 (2)");
  assert.notEqual(second.textContent, summary.children[0].textContent);
  const extra = Array.from({ length: 5 }, (_, i) => ({ ...group, id: "x" + i, title: "X" + i }));
  groups.push(...extra);
  await tick();
  const shownRows = () => [...new Set(get("crClaudeGroups").children)].filter(b => !b.hidden).length;
  assert.equal(shownRows(), 5);
  assert.equal(get("crClaudeMore").textContent, "Xem thêm 2 luồng");
  get("crClaudeMore").onclick();
  assert.equal(shownRows(), 7);
  assert.equal(get("crClaudeMore").textContent, "Thu gọn");
  box.open = true;
  await box.ontoggle();
  const body = scroll.children[0].children[1];
  assert.equal(body.children[0].children[1].children[0].textContent, "agent con");
  const cell = () => body.children[0].children[1];
  assert.equal(cell().title, work);
  assert.equal(cell().children[1].textContent, "Chạy code mode · Đọc a_b · Đọc tệp");
  for (const [raw, label] of [["Bash", "Chạy lệnh"], ["PowerShell", "Chạy lệnh"], ["Read", "Đọc tệp"],
    ["mcp__nhd__ai_task_result", "Xem việc Codex"], ["mcp__nhd__other_tool", "other tool"],
    ["mcp__hearthbot__update_progress_checklist · Bash · Mở bài khách", "Cập nhật tiến độ · Chạy lệnh · Mở bài khách"],
    ["mcp__x__coc_coc_click · mcp__x__coc_coc_tab · Read", "coc coc click · coc coc tab · Đọc tệp"],
    ["other_tool · mở a_b · mở a_b", "other tool · mở a_b · mở a_b"],
    ["Bash · PowerShell · mcp__x__Bash · file_name · Bash", "Chạy lệnh ×3 · file_name · Chạy lệnh"]]) {
    work = raw;
    actions.children[0].onclick();
    await flush();
    assert.equal(cell().title, raw);
    assert.equal(cell().children[1].textContent, label);
  }
  actions.children[1].onclick();
  await flush();
  await more.onclick();
  assert.match(urls.at(-1), /sort=tokens&offset=1/);
  assert.equal(body.children.length, 2);
  scroll.scrollTop = 50;
  group.title = "Updated";
  await tick();
  await flush();
  assert.equal(summary.children[0].textContent, "Updated");
  assert.equal(box.open, true);
  assert.equal(scroll.scrollTop, 50);
  assert.equal(body.children.length, 2);
  codexError = 500;
  await tick();
  assert.equal(get("crCodex").hidden, true);
  assert.equal(get("crClaude").hidden, false);
  codexError = 0;
  legacy = true;
  await tick();
  assert.equal(get("crClaude").hidden, true);
  assert.equal(get("crCodex").hidden, false);
  assert.equal(delay, 30000);
  const run = get("crCodexGroups").children[0];
  const [name, info] = run.children[0].children;
  assert.equal(name.textContent, "Phiên Codex chưa đặt tên, bắt đầu 08:05 03/12");
  assert.match(info.textContent, /đang chạy/);
  run.open = true;
  await run.ontoggle();
  const [head, rows] = run.children[2].children[0].children;
  assert.equal(head.children[0].children.map(c => c.textContent).join(), "Giờ,Việc gì,Model,Vào,Cache,Ra,Tổng");
  assert.equal(rows.children[0].children[1].children[0].textContent,
    "Chạy lệnh ×2 · Sửa tệp · Xem ảnh · Tìm trên web · Chạy code mode");
  session.running = false;
  await tick();
  assert.equal(delay, 60000);
  assert.doesNotMatch(info.textContent, /đang chạy/);
  assert.match(card.children[3].textContent, /Ghi cache 2/);
});

test("Code mode keeps task groups, selection, scope and scroll across SSE updates", async () => {
  class Element {
    children = [];
    dataset = {};
    classList = { contains: () => true };
    scrollTop = 0;
    append(...items) {
      for (const item of items) this.children.push(...(item.fragment ? item.children : [item]));
    }
    replaceChildren(...items) { this.children = []; this.append(...items); }
    addEventListener() {}
    setAttribute() {}
    querySelectorAll() { return []; }
    querySelector() { return null; }
  }
  const elements = {};
  const get = id => elements[id] ??= new Element();
  const document = {
    getElementById: get, createElement: () => new Element(), addEventListener() {},
    createDocumentFragment: () => Object.assign(new Element(), { fragment: true }),
  };
  const rows = ["A","B","A","A",null].map((task, i) => ({
    task, session: i === 3 ? "123abc" : "abcdef", client: "Claude Code", hint: task ? null : "read ×1",
    startedAt: 100-i, id: String(i), elapsedMs: 5, status: "ok", callCount: 0, returnedChars: 100,
    calls: [], logs: [], code: "return 1"
  }));
  const handlers = {};
  let chart, scope, details = 0;
  get("crMetrics").hidden = true;
  runInNewContext(panel, {
    document, setInterval() {}, MutationObserver: class { observe() {} },
    EventSource: class { addEventListener(name, fn) { handlers[name] = fn; } },
    window: { crTokensView: { start() {}, runs(items, task) { chart = items.length; scope = task; } } },
    fetch: async url => {
      if (url.endsWith("/runs")) return { status: 200, json: async () => ({ runs: rows }) };
      details++;
      return { ok: true, json: async () => ({ run: rows.find(r => url.endsWith("/" + r.id)) }) };
    },
  });
  await flush();
  const ready = runs => handlers.ready({ data: JSON.stringify({ runs }) });
  ready(rows.map(({task, client, session, ...old}) => old));
  await flush();
  const list = get("crList"), filter = get("crFilter");
  assert.equal(get("crFilterBar").hidden, true);
  assert.equal(list.children.length, 5);
  get("crMetrics").hidden = false;
  ready(rows);
  await flush();
  assert.equal(list.children.length, 4);
  assert.equal(list.children[0].children.length, 3);
  assert.equal(list.children[3].children[1].children.at(-1).textContent, "read ×1");
  filter.value = JSON.stringify("A");
  filter.onchange();
  await flush();
  assert.equal(chart, 3);
  assert.equal(scope, "A");
  assert.equal(list.children.length, 2);
  list.children[0].children[0].onclick({ preventDefault() {} });
  list.scrollTop = 48;
  const before = details;
  rows[1].startedAt = 200;
  handlers.run({ data: JSON.stringify({ run: rows[1] }) });
  await flush();
  assert.equal(details, before);
  assert.equal(get("crTerminal").dataset.run, "0");
  assert.equal(list.scrollTop, 48);
  assert.equal(list.children[0].open, false);
  assert.equal(filter.value, JSON.stringify("A"));
  get("crLive").onclick();
  await flush();
  assert.equal(filter.value, "");
  assert.equal(get("crTerminal").dataset.run, "1");
  assert.equal(chart, 5);
  const restored = { ...rows[0], id:"audit-1", restored:true, returnedChars:null, resultPreview:null,
    callCount:1, calls:[{name:"read",status:"ok",ms:null,argsPreview:"",order:0}] };
  rows.push(restored);
  ready([restored]);
  await flush();
  const text = el => typeof el === "string" ? el : [el.textContent,...el.children.map(text)].join(" ");
  assert.match(text(list), /khôi phục sau khi khởi động lại/);
  assert.match(text(get("crTerminal")), /Kết quả, tham số và nhật ký của lần này không được lưu\./);
  assert.doesNotMatch(text(list) + text(get("crTerminal")), /null|NaN|0 ms|ước tính|✓ Kết quả/);
  ready([]);
  assert.equal(list.textContent, "Chưa có lần chạy code_run nào. Thao tác gọi từng công cụ lẻ và chay_python không hiện ở đây.");
});
