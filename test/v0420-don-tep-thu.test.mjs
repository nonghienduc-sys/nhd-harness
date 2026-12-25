import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { isHarnessTempName } from "../dist/housekeeping.js";

const runner = join(import.meta.dirname, "..", "scripts", "run-tests.mjs");

test("npm test không để lại thư mục tạm, mã thoát vẫn theo kết quả thử", t => {
  const temp = mkdtempSync(join(tmpdir(), "don-tep-thu-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const run = ok => {
    const file = join(temp, "mau.test.mjs");
    writeFileSync(file, `import test from "node:test"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { basename, join } from "node:path";
test("để lại tệp", () => { writeFileSync(join(mkdtempSync(join(tmpdir(), "bo-lai-")), "a.txt"), "x"); console.log("tạm: " + basename(tmpdir())); if (!${ok}) throw new Error("hỏng"); });`);
    return spawnSync(process.execPath, [runner, file], { encoding: "utf8", env: { ...env, TEMP: temp, TMP: temp, TMPDIR: temp } });
  };
  const good = run(true);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.equal(run(false).status, 1);
  assert.deepEqual(readdirSync(temp), ["mau.test.mjs"]);
  // Lượt bị ngắt giữa chừng: phần tự dọn sau 24 giờ của Harness phải nhận ra tên thư mục.
  assert.ok(isHarnessTempName(/tạm: (\S+)/.exec(good.stdout)[1]));
});
