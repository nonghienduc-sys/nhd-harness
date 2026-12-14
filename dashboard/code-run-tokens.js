(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const section = byId("crTokens"), cards = byId("crMetrics"), status = byId("crScan");
  if (!section || !cards) return;
  const fmt = n => n.toLocaleString("vi-VN");
  const date = t => new Date(t).toLocaleString("vi-VN");
  const token = n => Math.ceil(n / 4);
  const names = { sent: "Trả về AI", kept: "Giữ lại trong script", input: "Vào", write: "Ghi cache",
    read: "Đọc cache", output: "Ra", percent: "Hạn mức" };
  function node(tag, text = "", cls = "") {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function svg(tag, attrs, text = "") {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    el.textContent = text;
    return el;
  }
  function metric(label) {
    const box = node("article"), title = node("div", label), amount = node("strong"), note = node("small");
    const meter = node("progress");
    meter.max = 100;
    meter.hidden = true;
    box.append(title, amount, meter, note);
    cards.append(box);
    return (value, detail = "", heading = label, percent) => {
      title.textContent = heading;
      amount.textContent = value;
      note.textContent = detail;
      meter.hidden = percent == null;
      if (!meter.hidden) { meter.value = percent; meter.setAttribute("aria-label", heading); }
    };
  }
  const code = metric("Code mode trả về AI"), claude = metric("Claude"), codex = metric("Codex, hạn mức");
  const compact = n => {
    for (const [base, suffix] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]])
      if (n >= base) return fmt(Number((n / base).toFixed(1))) + suffix;
    return fmt(n);
  };
  function chart(title, keys, labels = keys.map(k => names[k])) {
    const line = keys[0] === "percent";
    const box = node("article"), plot = node("div", "", "cr-plot"), tip = node("div", "", "cr-tip");
    const table = node("table"), details = node("details"), scroll = node("div", "", "cr-scroll");
    const empty = node("p");
    box.append(node("h3", title));
    if (keys.length > 1) {
      const legend = node("div", "", "cr-legend");
      keys.forEach((k,i) => {
        const entry = node("span", labels[i]);
        entry.style.setProperty("--swatch", "var(--cr-" + k + ")");
        legend.append(entry);
      });
      box.append(legend);
    }
    scroll.append(table);
    details.append(node("summary", "Xem bảng số"), scroll);
    tip.hidden = true;
    plot.append(tip);
    box.append(empty, plot, details);
    section.append(box);
    let rows = [], signature, width, selected;
    const display = v => v == null ? "Không có dữ liệu" : fmt(v) + (line ? "%" : "");
    const description = r => [r.full, ...r.values.map((v,i) => labels[i] + " · " + display(v))].join("\n");
    const hide = () => { tip.hidden = true; selected = undefined; };
    function render() {
      width = plot.clientWidth;
      if (!width || !rows.length || plot.hidden) return;
      const left = 52, step = (width - left - 6) / rows.length, h = line ? 94 : 172;
      const base = h + 12, bar = Math.min(24, step * .76);
      const peak = Math.max(1, ...rows.map(r => r.values.reduce((a,b) => a + b, 0)));
      const unit = 10 ** Math.floor(Math.log10(peak / 4));
      const tick = line ? 25 : Math.max(1, [1,2,2.5,5,10].find(n => n * unit * 4 >= peak) * unit);
      const scale = h / (tick * 4);
      const graph = svg("svg", { width, height: base + 27, "aria-label": title });
      const focused = plot.contains(document.activeElement);
      for (let i = 0; i <= 4; i++) {
        const y = base - i * h / 4;
        graph.append(svg("line", { x1: left, x2: width, y1: y, y2: y, stroke: "currentColor", opacity: .14 }),
          svg("text", { x: left - 7, y: y + 4, "text-anchor": "end" }, compact(tick * i) + (line ? "%" : "")));
      }
      let previous, activeHit;
      const hits = svg("g", {});
      rows.forEach((r,i) => {
        const x = left + step * (i + .5);
        if (i % Math.max(1, Math.ceil(54 / step)) === 0 && x < width - 17)
          graph.append(svg("text", { x, y: base + 19, "text-anchor": "middle" }, r.short));
        if (line) {
          const v = r.values[0], y = base - v * scale;
          if (v != null) {
            if (previous) graph.append(svg("line", { x1: previous.x, y1: previous.y, x2: x, y2: y,
              stroke: "var(--cr-input)", "stroke-width": 2 }));
            graph.append(svg("circle", { cx: x, cy: y, r: 3, fill: "var(--cr-input)" }));
          }
          previous = v == null ? null : { x, y };
        } else {
          let bottom = base;
          const last = r.values.findLastIndex(v => v > 0);
          r.values.forEach((v,j) => {
            if (!v) return;
            const top = bottom - v * scale, y = top + (j === last ? 0 : Math.min(2, v * scale * .5));
            const rad = j === last ? Math.min(4, bar / 2, bottom - y) : 0;
            const a = x - bar/2, b = x + bar/2;
            graph.append(svg("path", { fill: "var(--cr-" + keys[j] + ")",
              d: `M${a} ${bottom} V${y+rad} Q${a} ${y} ${a+rad} ${y} H${b-rad} Q${b} ${y} ${b} ${y+rad} V${bottom} Z` }));
            bottom = top;
          });
        }
        const hit = svg("rect", { x: x-step/2, y: 0, width: step, height: base+4, fill: "transparent",
          tabindex: 0, role: "img", "aria-label": description(r) });
        const show = () => {
          selected = r.key;
          tip.hidden = false;
          tip.textContent = description(r);
          tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, x + 9)) + "px";
        };
        hit.onpointerenter = hit.onpointerdown = hit.onfocus = show;
        hit.onpointerleave = e => { if (e.pointerType === "mouse" && document.activeElement !== hit) hide(); };
        hit.onblur = hide;
        hit.onkeydown = e => { if (e.key === "Escape") hide(); };
        hits.append(hit);
        if (r.key === selected) activeHit = { hit, show };
      });
      graph.append(hits);
      plot.replaceChildren(graph, tip);
      if (activeHit) {
        activeHit.show();
        if (focused) activeHit.hit.focus({ preventScroll: true });
      } else hide();
    }
    new ResizeObserver(() => { if (width !== plot.clientWidth) render(); }).observe(plot);
    return (data, message = "") => {
      const next = JSON.stringify([data, message]);
      if (signature === next) return;
      signature = next;
      rows = data;
      const available = rows.some(r => r.values.some(v => v != null && (line || v > 0)));
      empty.hidden = available;
      empty.textContent = message || "Không có dữ liệu trong khoảng này.";
      plot.hidden = details.hidden = !available;
      if (!available) { hide(); return; }
      const makeRow = (tag, values) => {
        const tr = node("tr");
        tr.append(...values.map(v => node(tag, v)));
        return tr;
      };
      table.replaceChildren(makeRow("th", ["Thời gian", ...labels]),
        ...rows.map(r => makeRow("td", [r.full, ...r.values.map(display)])));
      render();
    };
  }
  const historyLabel = "Code mode · token ước tính theo lần chạy";
  const history = chart(historyLabel, ["sent","kept"]);
  const historyTitle = section.lastElementChild.querySelector("h3");
  const fresh = chart("Claude · Vào, Ghi cache và Ra", ["input","write","output"]);
  const read = chart("Claude · token đọc cache", ["read"]);
  const usage = chart("Codex · token", ["input","read","output"], ["Vào (không cache)", "Cache", "Ra"]);
  const limit = chart("Codex · hạn mức đã dùng khi ghi nhận", ["percent"]);
  function runs(items, task = "") {
    if (section.hidden) return;
    const rows = items.filter(r => Number.isFinite(r.returnedChars) && Number.isFinite(r.innerChars))
      .map(r => ({ key: r.id, full: date(r.startedAt) + (Object.hasOwn(r, "task") ?
          " · " + (r.task || ["Chưa đặt tên", r.hint].filter(Boolean).join(" · ")) : ""),
        short: new Date(r.startedAt).toTimeString().slice(0,5),
        values: [token(r.returnedChars), token(Math.max(0, r.innerChars - r.returnedChars))] }));
    const sum = i => fmt(rows.reduce((s,r) => s + r.values[i], 0));
    code(rows.length ? "~" + sum(0) + " token" : "Chưa có dữ liệu",
      rows.length ? "Ước tính · giữ lại " + sum(1) + " token không đưa vào chat" : "",
      "Code mode trả về AI" + (task ? " · " + task : ""));
    historyTitle.textContent = historyLabel + (task ? " · " + task : "");
    history(rows.slice(0,30).reverse(), "Chưa có lần chạy hoàn tất.");
  }
  let hours = 24, timer, controller, refresh, shown, resetTimer;
  const active = () => byId("code-run").classList.contains("active") && !document.hidden;
  function groupName(g, isCodex) {
    if (g.title) return g.title;
    const d = new Date(g.firstAt), pad = n => String(n).padStart(2, "0");
    const name = isCodex ? "Phiên Codex chưa đặt tên" : g.folder ? "Luồng ở " + g.folder : "Luồng chưa đặt tên";
    return name + ", bắt đầu " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + " " +
      pad(d.getDate()) + "/" + pad(d.getMonth() + 1);
  }
  const toolNames = {
    CommandExecution: "Chạy lệnh", FileChange: "Sửa tệp", ImageView: "Xem ảnh", Extension: "Tìm trên web",
    Bash: "Chạy lệnh", PowerShell: "Chạy lệnh", Read: "Đọc tệp", Edit: "Sửa tệp", Write: "Ghi tệp",
    Grep: "Tìm trong tệp", Glob: "Tìm trong tệp", ToolSearch: "Tìm công cụ", code_run: "Chạy code mode",
    code_job: "Chạy script nền", python_run: "Chạy Python", fs_grep: "Tìm trong tệp", web_search: "Tìm trên web", web_read: "Đọc trang web", video_queue: "Hàng đợi video",
    post_message: "Gửi trả lời", update_progress_checklist: "Cập nhật tiến độ",
    no_reply_needed: "Kết thúc lượt, không cần trả lời", ai_submit_task: "Giao việc cho Codex",
    ai_task_continue: "Giao việc cho Codex", ai_task_status: "Xem việc Codex", ai_task_result: "Xem việc Codex"
  };
  function workLabel(work, isCodex) {
    const parts = [];
    let previous, count = 0;
    for (const raw of work.split(" · ")) {
      const name = raw.replace(/^mcp__.+?__/, "");
      const known = Object.hasOwn(toolNames, name);
      if (!isCodex && parts.length && name === raw && !known) {
        parts.push(raw);
        previous = undefined;
        continue;
      }
      const label = known ? toolNames[name] : name.replaceAll("_", " ");
      if (label === previous) {
        parts[parts.length - 1] = label + " ×" + (++count);
      } else {
        parts.push(label);
        previous = label;
        count = 1;
      }
    }
    return parts.join(" · ");
  }
  function panel(source, key, fields, labels) {
    return { detail: byId(key), list: byId(key + "Groups"), more: byId(key + "More"), all: false, groups: new Map(), isCodex: source === "codex",
      endpoint: () => "/api/code-run/tokens/" + source + "?hours=" + hours, fields, labels,
      totalOf: r => fields.reduce((n,k) => n + r[k], 0),
      breakdown: r => fields.map((k,i) => labels[i] + " " + fmt(r[k])) };
  }
  const threads = panel("claude", "crClaude", ["input","cacheWrite","cacheRead","output"], ["Vào","Ghi cache","Đọc cache","Ra"]);
  const sessions = panel("codex", "crCodex", ["input","cached","output"], ["Vào","Cache","Ra"]);
  const panels = [threads, sessions];
  const TOP = 5;
  function trim({ groups, list, more, all }) {
    [...list.children].forEach((box, i) => { box.hidden = !all && i >= TOP; });
    more.hidden = groups.size <= TOP;
    more.textContent = all ? "Thu gọn" : "Xem thêm " + (groups.size - TOP) + " luồng";
  }
  for (const view of panels) view.more.onclick = () => { view.all = !view.all; trim(view); };
  function makeGroup(id, { endpoint, fields, labels, totalOf, breakdown, isCodex }) {
    const box = node("details"), summary = node("summary"), title = node("strong"), info = node("small");
    const actions = node("div", "", "cr-actions"), notice = node("span"), scroll = node("div", "", "cr-scroll");
    const table = node("table"), head = node("thead"), body = node("tbody"), header = node("tr");
    const button = label => {
      const b = node("button", label, "btn");
      b.type = "button";
      return b;
    };
    const latest = button("Mới nhất"), costly = button("Tốn nhất"), more = button("Xem thêm");
    notice.setAttribute("role", "status");
    scroll.tabIndex = 0;
    scroll.setAttribute("aria-label", "Bảng token từng request");
    header.append(...["Giờ", "Việc gì", "Model", ...labels, "Tổng"].map(v => node("th", v)));
    head.append(header);
    table.append(head, body);
    scroll.append(table);
    actions.append(latest, costly, notice);
    summary.append(title, info);
    const full = node("small");
    more.hidden = true;
    box.append(summary, actions, scroll, more, full);
    let sort = "time", task, signature, loaded = 0, revision;
    function row(r) {
      const tr = node("tr"), work = node("td");
      if (r.subagent) work.append(node("small", "agent con", "cr-child"));
      work.title = r.work;
      work.append(node("span", workLabel(r.work, isCodex)));
      tr.append(node("td", date(r.at)), work, node("td", r.model),
        ...[...fields.map(k => r[k]), totalOf(r)].map(n => node("td", fmt(n))));
      return tr;
    }
    function cancel() {
      if (task) signature = undefined;
      task?.abort();
      task = null;
    }
    async function load(append = false, preserve = false) {
      cancel();
      const req = task = new AbortController();
      let offset = append ? loaded : 0;
      const target = preserve ? Math.max(loaded, 1) : offset + 1;
      const rows = [];
      more.disabled = true;
      notice.textContent = "Đang tải…";
      latest.setAttribute("aria-pressed", String(sort === "time"));
      costly.setAttribute("aria-pressed", String(sort === "tokens"));
      try {
        let total;
        do {
          const res = await fetch(endpoint() + "&group=" + id + "&sort=" + sort + "&offset=" + offset,
            { cache: "no-store", signal: req.signal });
          if (!res.ok) throw Error();
          const page = await res.json();
          if (task !== req) return;
          if (page.scanning || page.generatedAt !== revision) {
            signature = undefined;
            notice.textContent = "Đang cập nhật…";
            setTimeout(poll, 1500);
            return;
          }
          total = page.total;
          rows.push(...page.requests.map(row));
          offset += page.requests.length;
          if (!page.requests.length) break;
        } while (offset < total && offset < target);
        const top = scroll.scrollTop, left = scroll.scrollLeft;
        if (append) body.append(...rows);
        else body.replaceChildren(...rows);
        scroll.scrollTop = append || preserve ? top : 0;
        scroll.scrollLeft = left;
        loaded = offset;
        more.hidden = loaded >= total;
        notice.textContent = fmt(loaded) + " / " + fmt(total) + " request";
      } catch {
        if (task === req) {
          signature = undefined;
          notice.textContent = "Chưa tải được. Bấm nút xếp để thử lại.";
        }
      } finally {
        if (task === req) { task = null; more.disabled = false; }
      }
    }
    box.ontoggle = () => box.open ? load(false, true) : cancel();
    latest.onclick = () => { sort = "time"; load(); };
    costly.onclick = () => { sort = "tokens"; load(); };
    more.onclick = () => load(true);
    return { box, cancel, update(g, at, name) {
      revision = at;
      title.textContent = name;
      const next = JSON.stringify(isCodex ? [g, at] : g);
      if (next === signature) return;
      signature = next;
      info.textContent = [...(isCodex && g.running ? ["đang chạy"] : []), compact(totalOf(g)) + " token",
        new Date(g.lastAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })].join(" · ");
      full.textContent = ["Bắt đầu " + date(g.firstAt), fmt(g.requests) + " request",
        fmt(totalOf(g)) + " token", ...breakdown(g)].join(" · ");
      if (box.open) load(false, true);
    }};
  }
  function clearGroups(view) {
    const { groups, list, detail } = view;
    for (const g of groups.values()) g.cancel();
    groups.clear();
    list.replaceChildren();
    detail.hidden = true;
    view.count = undefined;
    view.running = false;
  }
  async function showGroups(data, request, view) {
    const { groups, list, detail, endpoint, isCodex } = view;
    const res = await fetch(endpoint(), { cache: "no-store", signal: request.signal });
    if (request !== controller) return;
    if (!res.ok) throw Error();
    const result = await res.json();
    if (request !== controller) return;
    if (result.scanning || result.generatedAt !== data.generatedAt) return true;
    const ids = new Set(result.groups.map(g => g.id));
    for (const [id, g] of groups) if (!ids.has(id)) {
      g.cancel(); g.box.remove(); groups.delete(id);
    }
    view.count = 0;
    view.running = isCodex && result.groups.some(g => g.running);
    const focus = document.activeElement;
    const occurrences = new Map();
    result.groups.forEach((g,i) => {
      view.count += g.requests;
      const item = groups.get(g.id) || makeGroup(g.id, view);
      groups.set(g.id, item);
      const name = groupName(g, isCodex);
      const n = (occurrences.get(name) || 0) + 1;
      occurrences.set(name, n);
      item.update(g, data.generatedAt, !g.title && n > 1 ? name + " (" + n + ")" : name);
      if (list.children[i] !== item.box) list.insertBefore(item.box, list.children[i] || null);
    });
    trim(view);
    if (focus?.isConnected && list.contains(focus) && focus !== document.activeElement) focus.focus({ preventScroll: true });
    detail.hidden = false;
  }
  function reset(message) {
    claude(message); codex(message);
    for (const draw of [fresh, read, usage, limit]) draw([], message);
  }
  function update(data) {
    const error = s => s === "missing" ? "Không tìm thấy thư mục nguồn." : s === "error" ? "Lỗi đọc nguồn." : "";
    const a = error(data.sources.claude), b = error(data.sources.codex);
    const rows = pick => data.buckets.map(r => ({ key: r.start, full: date(r.start),
      short: hours === 24 ? new Date(r.start).getHours() + "h" :
        new Date(r.start).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" }), values: pick(r) }));
    const c = data.totals.claude;
    const { count, totalOf, breakdown } = threads;
    claude(a || (count == null ? fmt(totalOf(c)) + " token" : fmt(count) + " request"), a ? "" : breakdown(c).join("\n"));
    const l = data.codexLimit;
    clearTimeout(resetTimer);
    if (b || !l) codex(b || "Không có dữ liệu");
    else {
      const w = l.windowMinutes;
      const remaining = l.resetsAt - Date.now();
      const expired = l.reset || remaining <= 0;
      if (!expired && remaining < 2147483647) resetTimer = setTimeout(() => update(data), remaining + 1);
      codex(expired ? "Đã làm mới" : fmt(l.usedPercent) + "%",
        (expired ? "Đã làm mới " : "Làm mới ") + date(l.resetsAt) + " · Ghi nhận " + date(l.recordedAt),
        "Codex, hạn mức " + (w === 10080 ? "tuần" : w % 60 ? w + " phút" : w/60 + " giờ"),
        expired ? undefined : l.usedPercent);
    }
    fresh(a ? [] : rows(({claude:c}) => [c.input,c.cacheWrite,c.output]), a);
    read(a ? [] : rows(r => [r.claude.cacheRead]), a);
    usage(b ? [] : rows(({codex:c}) => [c.input,c.cached,c.output]), b);
    limit(b ? [] : rows(r => [r.codexPercent]), b);
  }
  const stageBox = byId("crStages"), stageTable = byId("crStageTable"), topLine = byId("crTop");
  function showStages({ stages, top }) {
    if (!stageBox) return;
    stageBox.hidden = !Array.isArray(stages);
    if (stageBox.hidden) return;
    const row = (tag, cells) => {
      const tr = node("tr");
      tr.append(...cells.map(text => node(tag, text)));
      return tr;
    };
    stageTable.replaceChildren(row("th", ["Khâu", "Luồng", "Request", "Token mới", "Đọc cache"]),
      ...stages.filter(s => s.requests).sort((a,b) => b.fresh - a.fresh)
        .map(s => row("td", [s.name, fmt(s.sessions), fmt(s.requests), fmt(s.fresh), fmt(s.cached)])));
    topLine.textContent = top ? "Luồng tốn nhất: " + (top.title || "chưa có tên, mở lúc " + date(top.firstAt)) +
      " (" + (top.source === "codex" ? "Codex" : "Claude") + ", khâu " + top.stage + "), " +
      fmt(top.fresh) + " token mới và " + fmt(top.cached) + " token đọc cache qua " + fmt(top.requests) + " request." : "";
  }
  function stop() {
    for (const { groups } of panels) for (const g of groups.values()) g.cancel();
    clearTimeout(timer);
    clearTimeout(resetTimer);
    controller?.abort();
    controller = null;
  }
  async function poll() {
    if (!active() || controller) return;
    clearTimeout(timer);
    const request = controller = new AbortController();
    let delay = 60000;
    try {
      const res = await fetch("/api/code-run/tokens?hours=" + hours, { cache: "no-store", signal: request.signal });
      if (res.status === 404 && request === controller && !section.hidden) {
        section.hidden = cards.hidden = true;
        panels.forEach(clearGroups);
        shown = undefined;
        clearTimeout(resetTimer);
        refresh();
      }
      if (!res.ok) throw Error();
      const data = await res.json();
      if (!active() || request !== controller) return;
      const valid = o => o && ["claude","codex"].every(k =>
        ["input","output", ...(k === "claude" ? ["cacheRead","cacheWrite"] : ["cached"])].every(f => Number.isFinite(o[k]?.[f])));
      if (data.hours !== hours || (data.scanning !== true && (!Number.isFinite(data.generatedAt) || !valid(data.totals) ||
        !["claude","codex"].every(k => ["ok","missing","error"].includes(data.sources?.[k])) ||
        !Array.isArray(data.buckets) || data.buckets.length !== (hours === 24 ? 24 : 7) ||
        !data.buckets.every(r => valid(r) && Number.isFinite(r.start) && (r.codexPercent === null || Number.isFinite(r.codexPercent))) ||
        !(data.codexLimit === null || ["usedPercent","windowMinutes","recordedAt","resetsAt"].every(k => Number.isFinite(data.codexLimit?.[k]))))))
        throw Error();
      if (section.hidden) {
        section.hidden = cards.hidden = false;
        refresh();
      }
      if (data.scanning) {
        delay = 1500;
        status.textContent = "Đang quét dữ liệu token…";
        if (shown !== hours) reset("Đang quét…");
      } else {
        const retry = await Promise.all(panels.map(async view => {
          try { return await showGroups(data, request, view); }
          catch { if (request === controller) clearGroups(view); }
        }));
        if (retry.some(Boolean)) delay = 1500;
        else if (sessions.running) delay = 30000;
        if (request !== controller || !active()) return;
        update(data);
        showStages(data);
        shown = hours;
        status.textContent = "Cập nhật " + date(data.generatedAt);
      }
    } catch {
      if (request !== controller) return;
      if (!section.hidden) {
        status.textContent = "Lỗi tải dữ liệu token.";
        if (shown !== hours) reset(status.textContent);
      }
    } finally {
      if (request === controller) {
        controller = null;
        if (active()) timer = setTimeout(poll, delay);
      }
    }
  }
  const buttons = section.querySelectorAll("[data-hours]");
  for (const button of buttons) button.onclick = () => {
    if (hours === Number(button.dataset.hours)) return;
    stop();
    panels.forEach(clearGroups);
    hours = Number(button.dataset.hours);
    shown = undefined;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b === button));
    poll();
  };
  window.crTokensView = { runs, start(fn) { refresh = fn; poll(); }, stop };
})();
