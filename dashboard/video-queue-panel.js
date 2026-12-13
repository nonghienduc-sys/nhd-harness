(() => {
  const tab = document.getElementById("video-queue");
  const menu = document.getElementById("videoMenu");
  const list = document.getElementById("videoList");
  const notice = document.getElementById("videoNotice");
  const number = n => n.toLocaleString("vi-VN");
  const clock = iso => {
    const at = new Date(iso), time = at.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
    return at.toDateString() === new Date().toDateString() ? time : time + " ngày " + at.getDate() + "/" + (at.getMonth() + 1);
  };
  const duration = minutes => minutes < 60 ? minutes + " phút" :
    Math.floor(minutes / 60) + " giờ" + (minutes % 60 ? " " + minutes % 60 + " phút" : "");
  const sample = v => v.samples == null ? "chưa rõ mức mẫu" :
    "mức mẫu " + v.samples + (v.sampleDefault ? " (mặc định)" : "");
  function add(parent, tag, text, style = "") {
    const el = document.createElement(tag);
    el.className = style;
    el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  // Nhãn nằm trong phần tử tên phim, sau chữ, để tên phim vẫn là nội dung chính.
  const kind = (name, v) => v.loai && add(name, "span", v.loai === "khac" ? "Video khác" : "Phim xưởng",
    "badge ms-2 " + (v.loai === "khac" ? "bg-azure-lt" : "bg-green-lt"));
  function render(data) {
    list.replaceChildren();
    if (data.stalled) add(list, "p", "Đã hơn 20 phút chưa có tiến độ mới. Hãy kiểm tra máy xuất video.", "text-warning");
    if (data.waitingForRunner) add(list, "p", "Có video đang chờ nhưng máy chưa bắt đầu xuất.", "text-warning");
    if (data.skipped) add(list, "p", "Không đọc được thông tin của " + data.skipped + " video.", "text-warning");
    if (!data.videos.length) return add(list, "p", data.skipped ? "Chưa có thông tin để hiển thị." : "Hàng đợi đang trống.");
    const waiting = [], history = [];
    for (const v of data.videos) {
      if (v.trang_thai === "cho") { waiting.push(v); continue; }
      if (!["dang_xuat", "dang_ghep"].includes(v.trang_thai)) { history.push(v); continue; }
      const card = add(list, "article", "", "card");
      kind(add(card, "h3", v.phim, "mt-0"), v);
      if (v.trang_thai === "dang_ghep") add(card, "div", "Đang ghép tiếng và kiểm video");
      else if (!v.ms_khung || v.khung < 60) add(card, "div", "Đang chuẩn bị, chưa có tiến độ");
      else {
        const bar = add(card, "progress", v.percent + "%");
        bar.setAttribute("aria-label", "Tiến độ xuất " + v.phim);
        bar.max = v.so_khung;
        bar.value = v.khung;
        add(card, "strong", number(v.khung) + "/" + number(v.so_khung) + " khung · " + v.percent + "%");
        add(card, "div", (v.ms_khung / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 }) + " giây/khung");
        if (v.eta) {
          const minutes = Math.ceil((Date.parse(v.eta) - Date.now()) / 60000);
          add(card, "div", (minutes > 0 ? "còn khoảng " + duration(minutes) + " · " : "") + "dự kiến xong " + clock(v.eta));
        }
      }
      add(card, "div", sample(v), "text-secondary");
    }
    add(list, "h3", "Đang chờ");
    if (!waiting.length) add(list, "p", "Không có video đang chờ.");
    for (const v of waiting) {
      const card = add(list, "article", "", "card");
      kind(add(card, "strong", v.phim), v);
      add(card, "div", number(v.so_khung) + " khung · " + sample(v) +
        (v.eta ? " · ước tính xong " + clock(v.eta) : " · chưa ước tính được giờ xong"));
    }
    if (history.length) add(list, "h3", "Đã xong và lỗi");
    const finished = v => Date.parse(v.xong_luc || v.updatedAt);
    for (const v of history.sort((a,b) => finished(b) - finished(a)).slice(0, 20)) {
      const card = add(list, "article", "", "card");
      kind(add(card, "strong", v.phim + " · " + ({ xong: "Đã xong", loi: "Có lỗi", huy: "Đã hủy" })[v.trang_thai]), v);
      add(card, "div", new Date(finished(v)).toLocaleString("vi-VN") +
        (v.tep ? " · " + v.tep : "") + (!v.dung_luong_mb ? "" : " · " + number(v.dung_luong_mb) + " MB"));
      if (v.kiem) add(card, "div", v.kiem);
      if (v.loi) add(card, "div", v.loi, "text-danger");
    }
  }

  let busy = false, timer, discovered = false;
  const active = () => tab.classList.contains("active") && !document.hidden;
  async function refresh() {
    if (busy || document.hidden || (discovered && !active())) return;
    busy = true;
    try {
      const response = await fetch("/api/video-queue", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!response.ok && response.status !== 404) throw new Error();
      const data = response.status === 404 ? { configured: false } : await response.json();
      discovered = true;
      menu.hidden = !data.configured;
      if (menu.hidden) {
        if (tab.classList.contains("active")) document.querySelector('[data-tab="overview"]').click();
        return;
      }
      notice.textContent = "";
      render(data);
    } catch {
      menu.hidden = false;
      notice.textContent = "Không thể cập nhật. Số liệu hiển thị có thể đã cũ.";
    } finally { busy = false; }
  }
  function sync() {
    clearInterval(timer);
    if (!discovered || active()) void refresh();
    if (active()) timer = setInterval(refresh, 5000);
  }
  new MutationObserver(sync).observe(tab, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", sync);
  sync();
})();
