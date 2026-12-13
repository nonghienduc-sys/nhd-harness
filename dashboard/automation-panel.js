(() => {
  "use strict";
  const banner = document.getElementById("automationAlerts");
  const box = document.getElementById("crGatekeeper");
  if (!banner) return;
  const number = n => n.toLocaleString("vi-VN");
  function line(parent, text) {
    const el = document.createElement("div");
    el.textContent = text;
    parent.appendChild(el);
  }
  let shown = "", busy = false;
  function render(alerts) {
    const next = JSON.stringify(alerts);
    if (next === shown) return; // Avoid repeated screen reader announcements.
    shown = next;
    banner.replaceChildren();
    for (const alert of alerts) line(banner, alert.text);
    banner.hidden = !alerts.length;
  }
  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const response = await fetch("/api/automation", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      // A backend from before this page was added answers 404 or the dashboard HTML.
      if (response.status === 404 || (response.ok && !(response.headers.get("content-type") || "").includes("json"))) return;
      if (!response.ok) throw new Error();
      const data = await response.json();
      render(data.alerts);
      if (!box) return;
      box.hidden = !data.gatekeeper;
      box.replaceChildren();
      if (data.gatekeeper) for (const [label, p] of [["24 giờ", data.gatekeeper.day], ["7 ngày", data.gatekeeper.week]])
        line(box, "Gác cổng " + label + " qua: " + number(p.runs) + " lượt, " + number(p.paidRuns) +
          " lượt có gọi Claude, " + number(p.tokens) + " token. Không tính trong bảng trên.");
    } catch { render([{ id: "api", text: "Không kiểm được các script tự động. Cảnh báo có thể đã cũ." }]); }
    finally { busy = false; }
  }
  document.addEventListener("visibilitychange", refresh);
  setInterval(refresh, 60000);
  refresh();
})();
