import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isSearchInputMeta } from "../dist/coc-coc-bridge.js";

test("search inputs are recognised narrowly", () => {
  assert.equal(isSearchInputMeta({ tag: "input", type: "text", role: "", name: "Tìm theo ID hoặc phụ đề" }), true);
  assert.equal(isSearchInputMeta({ tag: "input", type: "search", role: "", name: "" }), true);
  assert.equal(isSearchInputMeta({ tag: "input", type: "text", role: "searchbox", name: "x" }), true);
  assert.equal(isSearchInputMeta({ tag: "input", type: "text", role: "", name: "Search Messenger" }), true);
  assert.equal(isSearchInputMeta({ tag: "input", type: "text", role: "", name: "Lọc theo tên" }), true);
});

test("message boxes and look-alikes still need a compose lease", () => {
  assert.equal(isSearchInputMeta({ tag: "div", type: "", role: "textbox", name: "Tìm kiếm", contentEditable: true }), false);
  assert.equal(isSearchInputMeta({ tag: "textarea", type: "textarea", role: "", name: "Search" }), false);
  assert.equal(isSearchInputMeta({ tag: "input", type: "text", role: "", name: "Viết bình luận" }), false);
  assert.equal(isSearchInputMeta({ tag: "input", type: "text", role: "", name: "Searching for a reply" }), false);
  assert.equal(isSearchInputMeta({ tag: "input", type: "password", role: "", name: "Search" }), false);
  assert.equal(isSearchInputMeta(null), false);
});

test("extension: real Enter carries its char and time widgets can be followed", () => {
  const bg = readFileSync(new URL("../browser-extension/chat-health/background.js", import.meta.url), "utf8");
  const dom = readFileSync(new URL("../browser-extension/chat-health/dom-bridge.js", import.meta.url), "utf8");
  assert.match(bg, /domKey==='Enter'\?'\\r'/);
  assert.match(dom, /function realReanchorWidget\(plan\)/);
  assert.match(dom, /realFingerprint\(cand\)!==plan\.targetFingerprint/);
  assert.match(dom, /shapes\.some\(\(p,i\)=>p!==plan\.ancestorShapes\[i\]\)/);
});
