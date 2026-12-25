/**
 * Chạy bộ thử trong một thư mục tạm riêng, xong thì xóa cả thư mục đó.
 * Trước 0.42.0 mỗi lượt để lại hơn 300 thư mục trong Temp của người dùng, và phần tự dọn sau 24 giờ (src/housekeeping.ts) chỉ nhận ra một phần tên.
 * Lượt bị ngắt giữa chừng thì phần tự dọn đó xóa nốt: tên thư mục theo đúng mẫu của nó.
 * Dùng: node scripts/run-tests.mjs [tùy chọn của node --test] [tệp thử], mặc định là cả bộ.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2), temp = mkdtempSync(join(tmpdir(), "nhd-thu-"));
const files = args.some(arg => !arg.startsWith("-")) ? args : [...args, "test/*.test.mjs"];
const { status } = spawnSync(process.execPath, ["--test", "--test-concurrency=4", ...files], { stdio: "inherit", env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } });
try { rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.error(`Chưa xóa được ${temp}: còn tiến trình giữ tệp trong đó.`); }
process.exit(status ?? 1);
