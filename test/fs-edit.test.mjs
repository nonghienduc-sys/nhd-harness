// fs_edit: sửa vài chỗ mà không gửi lại cả tệp. Phần không sửa phải giữ nguyên từng byte.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { applyEdits, readEditable } from "../dist/fs-edit.js";

test("giữ kiểu xuống dòng của tệp, dù AI viết đoạn cũ và mới bằng \\n", () => {
  const { text, changes } = applyEdits("một\r\nhai\r\nba\r\n", [{ old: "một\nhai", new: "1\n2\n2b" }]);
  assert.equal(text, "1\r\n2\r\n2b\r\nba\r\n");
  assert.deepEqual(changes, [{ line: 1, count: 1, now: "1\n2\n2b" }]);
  assert.equal(applyEdits("một\nhai\n", [{ old: "hai", new: "2\r\n3" }]).text, "một\n2\n3\n");
});

test("nhiều chỗ sửa chạy lần lượt, số dòng báo về là của tệp sau khi sửa", () => {
  const { text, changes } = applyEdits("a\nb\nc\nd\n", [{ old: "c", new: "C" }, { old: "a", new: "x\ny\na" }, { old: "d", new: "D" }]);
  assert.equal(text, "x\ny\na\nb\nC\nD\n");
  assert.deepEqual(changes.map(c => c.line), [5, 1, 6]);
});

test("không thấy hoặc thấy nhiều chỗ thì không sửa gì và nói cách làm trúng", () => {
  const source = "tên: Tủ bếp\ngiá: 10\ngiá: 10\n";
  assert.throws(() => applyEdits(source, [{ old: "tên: Tủ  bếp gỗ", new: "x" }]), /chưa sửa gì.*dòng 1: "tên: Tủ bếp"/);
  assert.throws(() => applyEdits(source, [{ old: "giá: 10", new: "giá: 12" }]), /có ở 2 chỗ \(dòng 2, 3\)/);
  assert.throws(() => applyEdits(source, [{ old: "", new: "x" }]), /old rỗng/);
  assert.throws(() => applyEdits(source, [{ old: "tên", new: "Tên" }, { old: "không có", new: "x" }]), /Chỗ sửa 2/);
  const all = applyEdits(source, [{ old: "giá: 10", new: "giá: 1200", all: true }]);
  assert.equal(all.text, "tên: Tủ bếp\ngiá: 1200\ngiá: 1200\n");
  assert.equal(all.changes[0].count, 2);
});

test("chữ Việt dạng tổ hợp trong tệp vẫn khớp với chữ dựng sẵn mà AI gõ", () => {
  assert.equal(applyEdits("Đơn giá gỗ sồi\n".normalize("NFD"), [{ old: "gỗ sồi", new: "gỗ óc chó" }]).text, "Đơn giá ".normalize("NFD") + "gỗ óc chó\n");
});

test("tệp nhị phân, UTF-16 hay không phải UTF-8 bị từ chối thay vì ghi hỏng; BOM được giữ", () => {
  const dir = mkdtempSync(join(tmpdir(), "fs-edit-")), file = join(dir, "a.txt");
  for (const bytes of [Buffer.from("chữ", "utf16le"), Buffer.from([0x43, 0x61, 0x66, 0xe9])]) {
    writeFileSync(file, bytes);
    assert.throws(() => readEditable(file), /UTF-8/);
    assert.deepEqual(readFileSync(file), bytes);
  }
  writeFileSync(file, "\ufeffmột\r\n");
  assert.equal(applyEdits(readEditable(file), [{ old: "một", new: "hai" }]).text, "\ufeffhai\r\n");
});
