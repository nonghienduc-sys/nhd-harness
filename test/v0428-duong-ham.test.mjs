import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { TunnelSupervisorClient } from "../dist/tunnel-client.js";

/** Đóng vai supervisor đang sống nhưng máy bận: những câu hỏi đầu trả lời sau 1,2 giây. */
async function busy(slow, answer, run) {
  const dataDir = mkdtempSync(join(tmpdir(), "nhd-0428-tunnel-")), events = [];
  let asked = 0;
  const server = createServer((request, response) => setTimeout(() => answer(request, response), ++asked <= slow ? 1_200 : 0)).listen(0, "127.0.0.1");
  await once(server, "listening");
  const controlPort = server.address().port;
  writeFileSync(join(dataDir, "tunnel-supervisor-status.json"), JSON.stringify({ running: true, desiredRunning: true, pid: process.pid, instanceId: "i1", url: "https://a.vn",
    supervisor: { running: true, pid: process.pid, controlPort }, updatedAt: new Date().toISOString() }));
  process.env.WORKSTATION_TUNNEL_SUPERVISOR_PORT = String(controlPort);
  const client = new TunnelSupervisorClient({ dataDir, port: 1, instanceId: "i1", companionSecret: "moi", tunnelEnabled: true, tunnelMode: "named", publicHostname: "a.vn" }, { audit: (...event) => events.push(event) });
  try { await run(client, events); }
  finally { delete process.env.WORKSTATION_TUNNEL_SUPERVISOR_PORT; client.close(); server.closeAllConnections(); server.close(); }
}
const reply = (response, code, body) => response.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));

test("lúc mở app máy bận: hỏi lại supervisor đang sống, không báo đường hầm hỏng sau 15 giây", { timeout: 30_000 }, async () => {
  await busy(2, (_request, response) => reply(response, 401, { error: "Unauthorized" }), async (client, events) => {
    const started = Date.now(), status = await client.start();
    assert.ok(Date.now() - started < 5_000, `mất ${Date.now() - started} ms`);
    assert.deepEqual([status.running, status.lastError ?? null], [true, null]);
    assert.deepEqual(events.map(([, what, detail]) => [what, detail.readOnly]), [["attached", true]]);
  });
});

test("supervisor nhận khóa mới mà trả lời chậm: vẫn dùng nó, không mở thêm", { timeout: 30_000 }, async () => {
  const paths = [];
  await busy(2, (request, response) => { paths.push(`${request.method} ${request.url}`); reply(response, 200, { running: true, desiredRunning: true, instanceId: "i1" }); }, async (client, events) => {
    const status = await client.start();
    assert.equal(status.running, true);
    assert.equal(paths.at(-1), "POST /start");
    assert.deepEqual(events, []);
  });
});
