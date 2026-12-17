import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isFileLockedForWrite, applyEditInOpenOffice, describeOpenEditResult, OPEN_EDIT_PS } from "../dist/office-open-edit.js";

test("v0.38.0: tệp bị chương trình khác giữ thì nhận ra là đang mở", { skip: process.platform !== "win32" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "nhd-dangmo-"));
  const file = join(dir, "a.docx");
  writeFileSync(file, "x");
  assert.equal(isFileLockedForWrite(file), false);
  const holder = spawn("powershell.exe", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${file}','Open','ReadWrite','Read'); 'held'; Start-Sleep 20`], { windowsHide: true });
  await new Promise((res) => holder.stdout.once("data", res));
  try { assert.equal(isFileLockedForWrite(file), true); } finally { holder.kill(); }
  await new Promise((res) => setTimeout(res, 500));
  rmSync(dir, { recursive: true, force: true });
});

test("v0.38.0: gửi đúng đường dẫn, thao tác và chế độ lưu cho PowerShell", async () => {
  let seen;
  const r = await applyEditInOpenOffice("D:\\x\\a.docx", { type: "replace_text", find: "Cụm 10", replace: "Cụm 13" }, {
    runner: async (script, b64) => { seen = JSON.parse(Buffer.from(b64, "base64").toString("utf8")); assert.equal(script, OPEN_EDIT_PS); return JSON.stringify({ ok: true, app: "word", replacements: 2, saved: false, had_unsaved_changes: true }); },
  });
  assert.deepEqual(seen, { path: "D:\\x\\a.docx", operation: { type: "replace_text", find: "Cụm 10", replace: "Cụm 13" }, save: "auto" });
  assert.equal(r.via, "office_dang_mo");
  assert.match(describeOpenEditResult(r), /CHƯA LƯU/);
  assert.match(describeOpenEditResult({ ok: true, via: "office_dang_mo", app: "excel", saved: true }), /Excel.*đã lưu/);
});

test("v0.38.0: script tìm theo đường dẫn (ROT), không theo tài liệu đang đứng trước, không chiếm chuột/clipboard", () => {
  assert.match(OPEN_EDIT_PS, /GetRunningObjectTable/);
  assert.doesNotMatch(OPEN_EDIT_PS, /ActiveDocument|ActiveWorkbook|\.Activate\(|SendKeys|Clipboard|\^c/);
  assert.match(OPEN_EDIT_PS, /StartCustomRecord/); // Ctrl+Z một lần là hoàn tác
  assert.match(OPEN_EDIT_PS, /\$wasSaved/);       // không lưu hộ phần Đức gõ dở
});

test("v0.38.0: office_apply_edit chuyển sang Office đang mở khi tệp bị khóa", () => {
  const src = readFileSync(new URL("../src/office.ts", import.meta.url), "utf8");
  assert.match(src, /isFileLockedForWrite\(path\)\)[\s\S]{0,200}applyEditInOpenOffice/);
  const reg = readFileSync(new URL("../src/mcp-registries/office-tools.ts", import.meta.url), "utf8");
  assert.match(reg, /save: z\.enum\(\["auto", "always", "never"\]\)/);
});
