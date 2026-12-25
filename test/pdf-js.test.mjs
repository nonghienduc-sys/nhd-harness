import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { warmPdfJs } from "../dist/pdf-js.js";

test("nạp sẵn pdf.js: nạp luôn cả phần worker, là phần chỉ được đọc khi mở tệp PDF đầu tiên", async () => {
  assert.equal(globalThis.pdfjsWorker, undefined);
  await warmPdfJs();
  assert.equal(typeof globalThis.pdfjsWorker?.WorkerMessageHandler, "function");
});

test("mọi chỗ đọc PDF nạp pdf.js qua một cửa", () => {
  const direct = readdirSync("src", { recursive: true }).filter((name) => name.endsWith(".ts") && readFileSync(join("src", name), "utf8").includes("pdfjs-dist"));
  assert.deepEqual(direct, ["pdf-js.ts"]);
});
