(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const panel = byId("code-run"), menu = byId("crMenu");
  if (!panel || !menu) return;
  const list = byId("crList"), terminal = byId("crTerminal"), connection = byId("crConnection");
  const filter = byId("crFilter"), filterBar = byId("crFilterBar"), scope = byId("crScope");
  const collapsed = new Set();
  let taskKey = "", optionsKey = "";
  const groupKey = r => JSON.stringify([r.task, r.client, r.session]);
  const hasTaskFields = r => r && Object.hasOwn(r, "task") && Object.hasOwn(r, "session") && Object.hasOwn(r, "client");
  function caller(run) {
    const raw = run.client || "AI chưa xác định";
    const name = /codex/i.test(raw) ? "Codex" : /claude|anthropic/i.test(raw) ? "Claude" :
      /chatgpt|openai-mcp/i.test(raw) ? "ChatGPT" : raw.slice(0, 42);
    return run.session ? name + " · phiên " + run.session : name;
  }
  function taskTitle(run) {
    return run.task || ["Chưa đặt tên", run.hint].filter(Boolean).join(" · ");
  }
  const api = "/api/code-run/";
  const labels = { running: "Đang chạy", ok: "Xong", error: "Lỗi", timeout: "Quá giờ",
    queued: "Chờ", unfinished: "Chưa xong", not_started: "Chưa chạy", err: "Lỗi" };
  const symbols = { queued: "⏳", running: "▶", ok: "✓", err: "✗", unfinished: "◷", not_started: "–" };
  const clock = new Intl.DateTimeFormat("vi-VN", { timeStyle: "medium" });
  const duration = ms => ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + " s";
  const active = () => panel.classList.contains("active") && !document.hidden;
  let runs = [], selected = null, stream = null, following = true, request = 0, probing = false;
  function node(tag, text, cls = "") {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function timer(item) {
    const el = node("span", duration(item.ms ?? item.elapsedMs), "cr-time");
    if (item.status === "running") el.dataset.since = item.startedAt;
    return el;
  }
  function tick() {
    if (!active()) return;
    for (const el of panel.querySelectorAll("[data-since]"))
      el.textContent = duration(Math.max(0, Date.now() - Number(el.dataset.since)));
  }
  function follow(enabled) {
    following = enabled;
    byId("crLive").disabled = enabled && !taskKey;
  }
  terminal.addEventListener("scroll", () => {
    if (terminal.scrollHeight - terminal.clientHeight - terminal.scrollTop > 12) follow(false);
  });
  byId("crLive").onclick = () => {
    taskKey = "";
    if (runs.length) collapsed.delete(groupKey(runs[0]));
    follow(true);
    list.scrollTop = 0;
    refresh();
  };
  if (filter) filter.onchange = () => {
    taskKey = filter.value;
    selected = null;
    follow(!taskKey);
    list.scrollTop = 0;
    refresh();
  };
  function draw(run) {
    const same = terminal.dataset.run === run.id;
    const top = same ? terminal.scrollTop : 0;
    const fold = node("details", "");
    fold.open = same && !!terminal.querySelector("details[open]");
    fold.append(node("summary", "Mã nguồn · " + run.code.length + " ký tự"), node("div", run.code, "cr-code"));
    const title = node("div", "$ code_run  ·  " + clock.format(run.startedAt) + "  ·  ", "cr-title");
    if (hasTaskFields(run) && !byId("crMetrics").hidden) {
      title.textContent = "";
      title.append(node("strong", taskTitle(run)), node("div", caller(run) + " · " + clock.format(run.startedAt)), "$ code_run · ");
    }
    const statusClass = { running: "cr-running", ok: "cr-ok", error: "cr-err", timeout: "cr-err" };
    title.append(node("span", labels[run.status], statusClass[run.status]), "  ", timer(run));
    if (!byId("crMetrics").hidden && Number.isFinite(run.returnedChars)) title.append(estimate(run));
    const body = document.createDocumentFragment();
    body.append(title, fold);
    for (const step of [...run.calls, ...run.logs].sort((a, b) => a.order - b.order)) {
      if ("text" in step) {
        body.append(node("div", clock.format(step.at) + "  › " + step.text, "cr-log"));
        continue;
      }
      const row = node("div", "", "cr-line");
      row.append(node("span", symbols[step.status] + " " + step.name, "cr-" + step.status));
      if (step.argsPreview) row.append(node("span", "  " + step.argsPreview));
      row.append(node("span", "  " + labels[step.status]));
      if (Number.isFinite(step.ms)) row.append(" · ", timer(step));
      if (step.error) row.append(node("div", step.error, "cr-err"));
      body.append(row);
    }
    if (run.error) body.append(node("div", "✗ " + run.error, "cr-err"));
    if (run.restored) body.append(node("small", "Kết quả, tham số và nhật ký của lần này không được lưu."));
    else if (run.status === "ok") body.append(node("div", "✓ Kết quả" + (run.truncated ? " (đã rút gọn)" : "") + "\n" + run.resultPreview, "cr-ok"));
    terminal.dataset.run = run.id;
    terminal.replaceChildren(body);
    tick();
    terminal.scrollTop = following ? terminal.scrollHeight : top;
  }
  let loading, dirty = false;
  async function detail(id) {
    if (loading === id) { dirty = true; return; }
    loading = id;
    dirty = false;
    const seq = ++request;
    if (terminal.dataset.run !== id) terminal.textContent = "Đang tải lần chạy…";
    try {
      const res = await fetch(api + "runs/" + encodeURIComponent(id), { cache: "no-store" });
      if (!res.ok) throw Error();
      const { run } = await res.json();
      if (seq === request && active() && run.id === selected) draw(run);
    } catch {
      if (seq === request) terminal.textContent = "Không tải được chi tiết lần chạy.";
    } finally {
      if (seq === request) {
        loading = null;
        if (dirty && active() && selected === id) detail(id);
      }
    }
  }
  function badge() {
    const count = runs.filter(r => r.status === "running").length;
    byId("crCount").hidden = !count;
    byId("crCount").textContent = String(count);
  }
  function estimate(run) {
    return " · ~" + Math.ceil(run.returnedChars / 4).toLocaleString("vi-VN") + " token (ước tính)";
  }
  function filtered(grouped) {
    if (!filter) return runs;
    filterBar.hidden = !grouped;
    if (!grouped) taskKey = "";
    const tasks = new Set(runs.map(r => JSON.stringify(r.task ?? null)));
    if (taskKey) tasks.add(taskKey);
    const key = JSON.stringify([...tasks]);
    if (grouped && optionsKey !== key) {
      optionsKey = key;
      const items = [node("option", "Tất cả task")];
      items[0].value = "";
      for (const value of tasks) {
        const option = node("option", JSON.parse(value) ?? "Chưa đặt tên");
        option.value = value;
        items.push(option);
      }
      filter.replaceChildren(...items);
    }
    filter.value = taskKey;
    scope.hidden = !taskKey;
    scope.textContent = taskKey ? "Đang lọc Code mode theo task “" + (JSON.parse(taskKey) ?? "Chưa đặt tên") +
      "”. Claude và Codex vẫn tính toàn máy." : "";
    return taskKey ? runs.filter(r => JSON.stringify(r.task) === taskKey) : runs;
  }
  function groupNode(key, items) {
    const box = node("details", "", "cr-group");
    box.open = !collapsed.has(key);
    const heading = node("summary", "");
    const running = items.filter(r => r.status === "running").length;
    const complete = items.filter(r => Number.isFinite(r.returnedChars));
    const amount = complete.reduce((sum,r) => sum + Math.ceil(r.returnedChars / 4), 0);
    heading.append(node("strong", items[0].task || "Chưa đặt tên"),
      node("small", caller(items[0]) + " · " + items.length + " lần chạy" +
        (complete.length ? " · ~" + amount.toLocaleString("vi-VN") + " token (ước tính)" : "")));
    if (running) heading.append(node("small", "▶ " + running + " đang chạy", "cr-state-running"));
    heading.onclick = e => {
      e.preventDefault();
      box.open = !box.open;
      if (box.open) collapsed.delete(key);
      else collapsed.add(key);
    };
    box.append(heading);
    return box;
  }
  function refresh(changed) {
    badge();
    const grouped = !byId("crMetrics").hidden && runs.length > 0 && runs.every(hasTaskFields);
    const visible = filtered(grouped);
    window.crTokensView?.runs(visible, taskKey ? JSON.parse(taskKey) ?? "Chưa đặt tên" : "");
    const previous = selected;
    if (following || !visible.some(r => r.id === selected)) selected = visible[0]?.id;
    const scroll = list.scrollTop;
    const entries = document.createDocumentFragment();
    if (!selected) {
      ++request;
      loading = null;
      list.textContent = taskKey ? "Không còn lần chạy của task này." :
        "Chưa có lần chạy code_run nào. Thao tác gọi từng công cụ lẻ và chay_python không hiện ở đây.";
      terminal.textContent = "Khi code_run chạy, bạn sẽ thấy mã nguồn, từng lệnh, nhật ký và kết quả tại đây.";
      return;
    }
    const groups = new Map();
    for (const r of visible) {
      const key = grouped ? groupKey(r) : "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    const retained = new Set(runs.map(groupKey));
    for (const key of collapsed) if (!retained.has(key)) collapsed.delete(key);
    for (const [key, members] of groups) {
      const parent = grouped ? groupNode(key, members) : entries;
      if (grouped) entries.append(parent);
      for (const run of members) {
        const button = node("button", "", "cr-entry");
        button.type = "button";
        button.setAttribute("aria-pressed", String(selected === run.id));
        button.append(node("strong", clock.format(run.startedAt)), node("span", labels[run.status], "cr-state-" + run.status),
          node("span", run.callCount + " lệnh"), timer(run));
        if (!byId("crMetrics").hidden && Number.isFinite(run.returnedChars))
          button.append(node("span", estimate(run).slice(3), "cr-estimate"));
        if (grouped && !run.task && run.hint) button.append(node("small", run.hint, "cr-hint"));
        if (run.restored) button.append(node("small", "khôi phục sau khi khởi động lại", "cr-hint"));
        button.onclick = () => { follow(false); selected = run.id; refresh(); };
        parent.append(button);
      }
    }
    list.replaceChildren(entries);
    list.scrollTop = grouped ? scroll : following ? 0 : scroll;
    tick();
    if (!changed || changed === selected || previous !== selected) detail(selected);
  }
  function connect() {
    if (stream || !active() || menu.hidden) return;
    window.crTokensView?.start(refresh);
    connection.textContent = "Đang kết nối…";
    const source = stream = new EventSource(api + "stream");
    source.addEventListener("ready", e => {
      if (source !== stream) return;
      runs = JSON.parse(e.data).runs;
      connection.textContent = "Đã kết nối";
      refresh();
    });
    source.addEventListener("run", e => {
      if (source !== stream) return;
      const { run } = JSON.parse(e.data);
      runs = [run, ...runs.filter(r => r.id !== run.id)].sort((a, b) => b.startedAt - a.startedAt);
      while (runs.length > 30) {
        const i = runs.findLastIndex(r => r.status !== "running");
        if (i < 0) break;
        runs.splice(i, 1);
      }
      refresh(run.id);
    });
    source.onerror = () => {
      if (source !== stream) return;
      connection.textContent = "Mất kết nối · Đang nối lại…";
      source.close();
      stream = null;
      setTimeout(connect, 3000);
    };
  }
  async function probe() {
    if (probing || document.hidden || stream) return;
    probing = true;
    try {
      const res = await fetch(api + "runs", { cache: "no-store" });
      if (res.status !== 200) return;
      const data = await res.json();
      if (stream || !Array.isArray(data?.runs) || !data.runs.every(r =>
        typeof r?.id === "string" && ["running", "ok", "error", "timeout"].includes(r.status)
        && Number.isFinite(r.startedAt) && Number.isFinite(r.elapsedMs) && Number.isInteger(r.callCount))) return;
      runs = data.runs;
      menu.hidden = false;
      badge();
      connect();
    } catch { /* Backend cũ chưa hỗ trợ trang này. */ }
    finally { probing = false; }
  }
  function sync() {
    if (active()) return menu.hidden ? probe() : connect();
    window.crTokensView?.stop();
    stream?.close();
    stream = null;
    loading = null;
    request++;
  }
  new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", sync);
  setInterval(() => { if (!active()) probe(); }, 10000);
  setInterval(tick, 250);
  probe();
})();
