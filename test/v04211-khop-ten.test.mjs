// 0.42.11: một thứ thì một tên. coc_coc_inspect từng trả selectorId còn coc_coc_click nhận selector_id; lệnh vẫn chạy vì tham số được sửa
// ngầm, nên không bài thử nào thấy. Tệp này đối chiếu tên của MỌI công cụ (đọc thẳng lược đồ và kiểu trả về), nên thêm công cụ mới mà đặt
// tên lệch là hỏng ngay ở đây, kèm chỗ lệch.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { z } from "zod";
import { OWN_ID, RETURNED_AS, repairToolArgs, respellToolArgs, toolArgSchema } from "../dist/code-run-args.js";
import { HELPER_DOCS, describeTools } from "../dist/code-run-helpers.js";
import { runCodeScript } from "../dist/code-run.js";
import { createWorkstationMcp } from "../dist/mcp.js";
import { camelKeys, camelName, paramNames, useParamNames } from "../dist/param-names.js";
import { resolveUserPython, runPython } from "../dist/python-run.js";
import { RULES_IN_DESCRIPTION, SERVER_INSTRUCTIONS_FOR } from "../dist/server-instructions.js";

const root = fileURLToPath(new URL("..", import.meta.url)), plain = name => name.replace(/[_-]/g, "").toLowerCase();

/** Đăng ký đủ mọi công cụ mà không chạy dịch vụ nào: dịch vụ giả trả chính nó cho mọi thuộc tính và lời gọi. */
function everyTool() {
  const dir = mkdtempSync(join(tmpdir(), "khop-ten-"));
  const stub = name => new Proxy(function () {}, { get: (_t, k) => k === Symbol.toPrimitive ? () => name : k === "then" ? undefined : k === "root" ? dir : stub(`${name}.${String(k)}`), apply: () => stub(name), construct: () => stub(name) });
  const on = { enabled: true }, flags = ["write", "terminal", "screen", "desktop", "browser", "visualDesktop", "intake", "office"].map(k => [`${k}Enabled`, true]);
  const dirs = ["dataDir", "stateDir", "tempDir", "backupDir", "projectWorkspaceRoot", "knowledgeLocalDir", "codeScriptsDir"].map(k => [k, dir]);
  const config = { roots: [dir], accessMode: { mode: "open" }, codeOnly: on, databasePath: join(dir, "a.sqlite"), ...Object.fromEntries([...flags, ...dirs]) };
  // Lúc đăng ký có dịch vụ mở sổ SQLite; Windows không cho xóa thư mục khi sổ còn mở, nên nhớ lại để đóng.
  const opened = new Set(), exec = DatabaseSync.prototype.exec;
  DatabaseSync.prototype.exec = function (sql) { opened.add(this); return exec.call(this, sql); };
  try { return createWorkstationMcp(new Proxy({}, { get: (_t, k) => k === "config" ? config : stub(String(k)), has: () => true }), {})._registeredTools; }
  finally {
    DatabaseSync.prototype.exec = exec;
    for (const db of opened) db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const tools = everyTool(), names = paramNames(tools);
const schemas = Object.fromEntries(Object.entries(tools).map(([tool, t]) => [tool, toolArgSchema(t.inputSchema)]));

/** Mọi tham số, cả ở tầng trong: tên → những chỗ nhận nó. */
const params = new Map();
/** Trường chỉ trùng chữ với một tham số khi bỏ gạch dưới, còn nghĩa thì khác. */
const OTHER_MEANING = new Set(["timeouts" /* số lần quá giờ, không phải timeout_s */, "outdir" /* gửi cho worker Python, không trả ra */]);
const collect = (schema, at) => {
  if (!schema || typeof schema !== "object") return;
  for (const s of [...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) collect(s, at);
  if (schema.items) collect(schema.items, `${at}[]`);
  for (const [name, p] of Object.entries(schema.properties ?? {})) { if (!params.has(name)) params.set(name, new Set()); params.get(name).add(`${at}.${name}`); collect(p, `${at}.${name}`); }
};
for (const [tool, schema] of Object.entries(schemas)) collect(schema, tool);

/** Thao tác Office trực tiếp có bộ tên riêng, chuyển nguyên cho phần chạy trong Word và Excel; cả hai cách viết đều nhận. */
const OFFICE_OPERATION = /^office_live_(read\.target|preview_edit\.operation|transaction\.operations\[\])\./;
const shared = [...params].filter(([, at]) => ![...at].every(p => OFFICE_OPERATION.test(p))).map(([name]) => name);

/** Tên trường mà mã nguồn khai: khóa của đối tượng, thuộc tính của kiểu. */
const program = (() => {
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile).config, ts.sys, root);
  return ts.createProgram(config.fileNames, config.options);
})();
const sources = program.getSourceFiles().filter(f => !f.isDeclarationFile && !f.fileName.includes("node_modules"));

/** Kiểu trả về của từng công cụ, đọc bằng trình biên dịch: tên trường → "công cụ.đường.dẫn". */
function returnedFields() {
  const check = program.getTypeChecker(), found = new Map(), seenTools = new Set();
  const walk = (type, at, seen) => {
    type = check.getNonNullableType(check.getAwaitedType(type) ?? type);
    if (seen.length > 8 || seen.includes(type)) return;
    if (type.isUnion()) return type.types.forEach(t => walk(t, at, seen));
    if (check.isArrayType(type) || check.isTupleType(type)) return check.getTypeArguments(type).forEach(t => walk(t, `${at}[]`, seen));
    if (!(type.flags & ts.TypeFlags.Object) && !type.isIntersection() || /^(Date|Map|Set|Buffer|Uint8Array|RegExp)$/.test(type.symbol?.name)) return;
    const values = check.getIndexTypeOfType(type, ts.IndexKind.String);
    if (values) walk(values, `${at}{}`, [...seen, type]);
    for (const p of check.getPropertiesOfType(type)) {
      const from = p.valueDeclaration ?? p.declarations?.[0];
      if (from?.getSourceFile().fileName.includes("node_modules")) continue;
      const t = check.getTypeOfSymbol(p);
      if (t.getCallSignatures().length) continue;
      if (!found.has(p.name)) found.set(p.name, new Set());
      found.get(p.name).add(`${at}.${p.name}`);
      walk(t, `${at}.${p.name}`, [...seen, type]);
    }
  };
  for (const file of sources) if (file.fileName.includes("/mcp-registries/")) (function visit(n) {
    const name = ts.isCallExpression(n) && n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text, handler = name && n.arguments.at(-1);
    if (name && tools[name] && n.arguments.length > 2) {
      const callee = n.expression.getText(), before = [...found.values()].reduce((s, v) => s + v.size, 0);
      if (/registerTool$/.test(callee)) (function inside(x) {
        if (ts.isCallExpression(x) && /^(result|compactResult|resultWithImages)$/.test(x.expression.getText()) && x.arguments[0]) walk(check.getTypeAtLocation(x.arguments[0]), name, []);
        else if (ts.isPropertyAssignment(x) && x.name.getText() === "structuredContent") { let e = x.initializer; while (ts.isAsExpression(e)) e = e.expression; walk(check.getTypeAtLocation(e), name, []); }
        ts.forEachChild(x, inside);
      })(handler);
      else for (const s of check.getTypeAtLocation(handler).getCallSignatures()) walk(s.getReturnType(), name, []);
      if ([...found.values()].reduce((s, v) => s + v.size, 0) > before) seenTools.add(name);
    }
    ts.forEachChild(n, visit);
  })(file);
  return { found, tools: seenTools.size };
}
const returned = returnedFields();

test("đọc được tên của mọi công cụ, không phải một phần nhỏ", () => {
  assert.ok(Object.keys(tools).length >= 240, `chỉ thấy ${Object.keys(tools).length} công cụ`);
  assert.deepEqual(Object.keys(schemas).filter(t => !schemas[t]), []);
  assert.ok(returned.tools >= 170, `chỉ đọc được kiểu trả về của ${returned.tools} công cụ`);
  // Mắt nhìn của bài thử còn đúng: các tên từng lệch vẫn thấy ở phía trong.
  for (const [camel, param] of [["selectorId", "selector_id"], ["tabId", "tab_id"], ["actionId", "action_id"], ["taskRunId", "task_run_id"]]) {
    assert.ok(returned.found.has(camel), camel);
    assert.equal(names.get(camel), param);
  }
});

test("mỗi tham số chỉ có một cách viết, và viết kiểu selector_id", () => {
  const spellings = new Map();
  for (const name of shared) spellings.set(plain(name), [...(spellings.get(plain(name)) ?? []), name]);
  const where = name => `${name} (${[...params.get(name)].slice(0, 3).join(", ")})`;
  assert.deepEqual([...spellings.values()].filter(s => s.length > 1).map(s => s.map(where)), [], "cùng một tham số mà hai cách viết");
  assert.deepEqual(shared.filter(n => /[A-Z-]/.test(n)).map(where), [], "tham số viết liền: đổi sang kiểu selector_id");
});

test("trường trả về nào trùng nghĩa với một tham số thì hiện ra đúng tên tham số đó", () => {
  const byPlain = new Map(shared.map(n => [plain(n), n]));
  const wrong = [...returned.found].flatMap(([field, at]) => {
    const param = byPlain.get(plain(field)), shown = names.get(field) ?? field;
    return param && shown !== param && !OTHER_MEANING.has(field) ? [`${field} hiện ra là ${shown}, lệnh nhận ${param}: ${[...at].slice(0, 3).join(", ")}`] : [];
  });
  assert.deepEqual(wrong, []);
});

test("trường khai ở bất cứ đâu trong mã nguồn cũng không viết kiểu thứ ba (tabID, selectorid)", () => {
  // Công cụ trả kiểu any thì trình biên dịch không thấy trường, nên soát thêm mọi tên khóa trong src.
  const byPlain = new Map(shared.filter(n => n.includes("_")).map(n => [plain(n), n])), wrong = new Set();
  for (const file of sources) (function visit(n) {
    if ((ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isPropertySignature(n)) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name))) {
      const field = n.name.text, param = byPlain.get(plain(field));
      if (param && /^[A-Za-z_]+$/.test(field) && field !== param && field !== camelName(param) && field !== field.toUpperCase() && !OTHER_MEANING.has(field)) wrong.add(`${field} (lệnh nhận ${param}): ${file.fileName.split("/").pop()}`);
    }
    ts.forEachChild(n, visit);
  })(file);
  assert.deepEqual([...wrong], []);
});

test("mã nào lệnh đòi (…_id, …_token, …_hash) cũng có lệnh trả ra đúng tên đó, hoặc nằm trong bảng đã khai", () => {
  const out = new Set([...returned.found.keys()].map(f => names.get(f) ?? f));
  const declared = new Set([...OWN_ID, ...Object.values(RETURNED_AS)]);
  const lost = shared.filter(n => /_(id|ids|token|hash)$/.test(n) && !out.has(n) && !out.has(n.replace(/s$/, "")) && !declared.has(n));
  assert.deepEqual(lost.map(n => `${n}: ${[...params.get(n)].slice(0, 3).join(", ")}`), [], "không lệnh nào trả ra tên này: đặt lại tên, hoặc thêm vào OWN_ID / RETURNED_AS");
  assert.deepEqual([...declared].filter(n => !params.has(n)), [], "bảng khai còn tên mà không lệnh nào nhận");
});

const old = new Set(shared.map(camelName).filter(n => /[A-Z]/.test(n)));
const oldNames = text => [...String(text ?? "").matchAll(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g)].map(m => m[0]).filter(n => old.has(n));

test("mô tả công cụ, tool_describe, help(), kỹ năng và hướng dẫn chung không dạy tên cũ", () => {
  // Lựa chọn của hàm có sẵn trong script (t.read(maxChars), t.upload(tệp, {waitMs})) không phải tham số công cụ; thao tác Office có bộ tên riêng.
  const own = where => where.includes("office_live_") ? ["cursorOffset"] : ["maxChars", "waitMs"];
  const wrong = [], look = (where, text) => wrong.push(...oldNames(text).filter(n => !own(where).includes(n)).map(n => `${where}: ${n}`));
  const described = (at, s) => { if (s && typeof s === "object") for (const [k, v] of Object.entries(s)) if (k === "description" && typeof v === "string") look(at, v); else described(at, v); };
  const list = Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: schemas[name] }));
  for (const t of list) { look(t.name, t.description); described(t.name, t.inputSchema); look(`tool_describe ${t.name}`, describeTools(list, [t.name], { maxChars: 20_000 }).join("\n")); }
  for (const [name, text] of Object.entries(HELPER_DOCS)) look(`help('${name}')`, text);
  for (const codeOnly of [true, false]) look("hướng dẫn chung", SERVER_INSTRUCTIONS_FOR({ accessMode: { mode: "open" } }, codeOnly));
  look("luật trong mô tả", RULES_IN_DESCRIPTION({}));
  for (const file of readdirSync(join(root, "skills"), { recursive: true }).map(String).filter(f => f.endsWith(".md") && !/UPSTREAM/.test(f))) look(`skills/${file}`, readFileSync(join(root, "skills", file), "utf8"));
  assert.deepEqual(wrong, []);
});

test("câu báo lỗi chỉ dẫn bằng đúng tên tham số", () => {
  // Gói tin của tiện ích Chrome, yêu cầu nội bộ và thao tác Office trực tiếp có tên trường riêng.
  const own = /bridge pulse requires|^Subject\/documentId|cursorOffset must be/, wrong = [];
  for (const file of sources) (function visit(n) {
    // bounded(giá trị, 256, "task_run_id") ghép tên đó vào câu báo lỗi.
    if (ts.isNewExpression(n) && /Error$/.test(n.expression.getText(file)) || ts.isCallExpression(n) && n.expression.getText(file) === "bounded") (function texts(x) {
      if ((ts.isStringLiteralLike(x) || ts.isTemplateHead(x) || ts.isTemplateMiddleOrTemplateTail(x)) && !own.test(x.text)) wrong.push(...oldNames(x.text).map(name => `${file.fileName.split("/").pop()}: ${name} trong "${x.text.slice(0, 80)}"`));
      ts.forEachChild(x, texts);
    })(n);
    ts.forEachChild(n, visit);
  })(file);
  assert.deepEqual(wrong, []);
});

// Từ đây là lúc chạy thật.
const NAMES = new Map([["selectorId", "selector_id"], ["tabId", "tab_id"], ["browserId", "browser_id"]]);
const PAGE = { page: { tabId: 7 }, controls: [{ selectorId: "s1", name: "Lưu", box: { selectorId: "trong" } }] };
const deps = (seen, value = PAGE) => ({
  checkTool: async () => null, paramNames: () => NAMES, toolSchema: name => tools[name]?.inputSchema,
  callTool: async (name, args) => { seen.push([name, args]); return { structuredContent: name === "coc_coc_inspect" ? value : { ok: true }, content: [] }; },
});
const run = (code, seen = [], value) => runCodeScript({ code, timeoutMs: 20_000 }, deps(seen, value));

test("script thật: chép tên thấy được sang lệnh bấm là chạy, tên cũ vẫn đọc được ở mọi tầng", async () => {
  const seen = [], r = await run(`const r = await tools.coc_coc_inspect({ browser: "b1", tab_id: 7 }), c = r.controls[0];
    await tools.coc_coc_click({ selector_id: c.selector_id }); await tools.coc_coc_click({ selector_id: c.selectorId });
    return { keys: Object.keys(c), text: JSON.stringify(r), old: [r.page.tabId, c.selectorId, c.box.selectorId], now: [r.page.tab_id, c.box.selector_id], spread: { ...c }.selector_id }`, seen);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value, { keys: ["selector_id", "name", "box"], text: '{"page":{"tab_id":7},"controls":[{"selector_id":"s1","name":"Lưu","box":{"selector_id":"trong"}}]}', old: [7, "s1", "trong"], now: [7, "trong"], spread: "s1" });
  assert.deepEqual(seen.slice(1).map(([, a]) => a), [{ selector_id: "s1" }, { selector_id: "s1" }]);
  assert.equal(PAGE.controls[0].selectorId, "s1", "kết quả gốc của dịch vụ không bị sửa");
});

test("script Python cũng vậy", async t => {
  let python; try { python = resolveUserPython(); } catch { return t.skip("máy không có Python"); }
  const seen = [], code = `r = tools.coc_coc_inspect(tab_id=7); c = r.controls[0]
tools.coc_coc_click(selector_id=c.selector_id)
print([list(c), c['selectorId'], c.get('selectorId'), c.selectorId, 'selectorId' in c, r.page.tabId, c.get('khong'), c.box['selectorId']])`;
  const r = await runPython({ code, cwd: tmpdir(), python, callTool: async (name, args) => { seen.push([name, args]); return { ok: true, value: useParamNames(PAGE, NAMES).value }; } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), "[['selector_id', 'name', 'box'], 's1', 's1', 's1', True, 7, None, 'trong']");
  assert.deepEqual(seen[1], ["coc_coc_click", { selector_id: "s1" }]);
});

test("đổi tên không đụng dữ liệu của người dùng, không gộp hai thứ khác nhau, không đổi thì trả chính nó", () => {
  const same = { a: [1, { b: 2 }] };
  assert.equal(useParamNames(same, NAMES).value, same);
  assert.deepEqual(useParamNames({ json: { tabId: 1 }, ket_qua: { tabId: 2 }, properties: { tabId: {} } }, NAMES), { value: { json: { tabId: 1 }, ket_qua: { tabId: 2 }, properties: { tabId: {} } } });
  assert.deepEqual(useParamNames({ tabId: 1, tab_id: 2 }, NAMES).value, { tabId: 1, tab_id: 2 });
  assert.deepEqual(useParamNames({ tabId: 1, tab_id: 1 }, NAMES), { value: { tab_id: 1 }, old: { tab_id: "tabId" } });
  assert.deepEqual(camelKeys({ kind: "value", selector_id: "s", all: [{ timeout_ms: 5 }] }), { kind: "value", selectorId: "s", all: [{ timeoutMs: 5 }] });
});

test("mã lấy từ danh sách {id} hay browserId đi đúng vào tham số cần nó", () => {
  assert.equal(repairToolArgs("terminal_session_execute", { id: "x", command: "dir" }, tools.terminal_session_execute.inputSchema).args.session_id, "x");
  assert.equal(repairToolArgs("coc_coc_inspect", { browserId: "b1", tab_id: 7 }, tools.coc_coc_inspect.inputSchema).args.browser, "b1");
  assert.equal(repairToolArgs("coc_coc_inspect", { browser_id: "b1", tab_id: 7 }, tools.coc_coc_inspect.inputSchema).args.browser, "b1");
});

test("lệnh gọi thẳng và tham số tầng trong nhận cả hai cách viết; bảng tự do và lệnh đúng sẵn thì giữ nguyên", () => {
  const schema = z.object({ selector_id: z.string(), steps: z.array(z.object({ timeout_ms: z.number() })), values: z.record(z.string(), z.string()) }).partial();
  assert.deepEqual(respellToolArgs({ selectorId: "s", steps: [{ timeoutMs: 5 }], values: { selectorId: "cột" } }, schema), { selector_id: "s", steps: [{ timeout_ms: 5 }], values: { selectorId: "cột" } });
  const right = { selector_id: "s", steps: [{ timeout_ms: 5 }], values: { tabId: "x" } };
  assert.equal(respellToolArgs(right, schema), right);
  assert.deepEqual(respellToolArgs({ selectorId: "a", selector_id: "b" }, schema), { selectorId: "a", selector_id: "b" });
});
