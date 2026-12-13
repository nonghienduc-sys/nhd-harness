// Owner switch for code-only mode. Stays hidden when the backend has no such API.
(() => {
  "use strict";
  const card = document.getElementById("crCodeOnly"), box = document.getElementById("crCodeOnlySwitch");
  const note = document.getElementById("crCodeOnlyNote"), panel = document.getElementById("code-run");
  if (!card || !box || !note || !panel) return;
  function show(state) {
    card.hidden = false;
    box.checked = state.enabled;
    note.textContent = !state.enabled ? "Đang tắt: AI gọi thẳng được mọi công cụ."
      : state.active ? "Đang bật. Script nội bộ vẫn gọi thẳng: " + (state.exemptClients.join(", ") || "không có") + "."
      : "Đã bật nhưng chưa có tác dụng vì Harness không ở chế độ mở.";
  }
  async function load() {
    try {
      const res = await fetch("/api/code-only", { cache: "no-store" });
      const state = res.ok ? await res.json() : null;
      if (typeof state?.enabled === "boolean" && Array.isArray(state.exemptClients)) show(state);
    } catch { /* Backend cũ chưa có chế độ này. */ }
  }
  box.addEventListener("change", async () => {
    const enabled = box.checked;
    box.disabled = true;
    try {
      const res = await fetch("/api/code-only", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
      const state = await res.json();
      if (!res.ok) throw new Error(state.error || "Không lưu được.");
      show(state);
    } catch (error) { box.checked = !enabled; note.textContent = "Lưu không thành công: " + error.message; }
    finally { box.disabled = false; }
  });
  new MutationObserver(() => { if (panel.classList.contains("active")) load(); }).observe(panel, { attributes: true, attributeFilter: ["class"] });
  load();
})();
