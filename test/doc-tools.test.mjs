import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runDocTool } from "../dist/doc-python.js";
import { DocTools } from "../dist/doc-tools.js";
import { copyBytes, freePath } from "../dist/word-job.js";

const PY = process.env.NHD_DOC_PYTHON || join(process.env.LOCALAPPDATA ?? "", "Programs", "Python", "Python312", "python.exe");
const python = { skip: existsSync(PY) ? false : "needs Python 3.12 with python-docx and PyMuPDF" };
// Word takes seconds per job and may be in use, so these run only when asked: NHD_WORD_TESTS=1.
const word = { skip: process.env.NHD_WORD_TESTS === "1" ? false : "set NHD_WORD_TESTS=1 to run Word itself", timeout: 180_000 };
const py = (code, ...args) => execFileSync(PY, ["-X", "utf8", "-I", "-c", code, ...args], { encoding: "utf8", windowsHide: true });

const SAMPLE = `
import sys
from docx import Document
from docx.shared import Pt, Cm
d=Document(); s=d.sections[0]; s.page_width=Cm(21); s.page_height=Cm(29.7); s.left_margin=Cm(3); s.right_margin=Cm(1.5); s.top_margin=s.bottom_margin=Cm(2.5)
n=d.styles['Normal']; n.font.name='Times New Roman'; n.font.size=Pt(14); n.paragraph_format.space_after=Pt(6)
p=d.add_paragraph('Kính gửi: '); p.add_run('Nguyễn ').bold=True; p.add_run('Văn').bold=True; p.add_run(' A').bold=True; p.add_run(' dự họp.')
for i in range(int(sys.argv[2])): d.add_paragraph(f'{i+1}. Hợp tác xã tổ chức thực hiện kế hoạch sản xuất kinh doanh theo nghị quyết của Đại hội thành viên và báo cáo kết quả với Hội đồng quản trị.')
for t in ['TM. HỘI ĐỒNG QUẢN TRỊ','CHỦ TỊCH','','Nguyễn Văn A']: d.add_paragraph(t)
d.save(sys.argv[1])`;
const TEMPLATE = `
import sys
from docx import Document
d=Document(); p=d.add_paragraph('Kính mời '); p.add_run('{{ho').bold=True; p.add_run('_ten}}').bold=True; d.add_paragraph('Lúc {{gio}}.'); d.save(sys.argv[1])`;
const PDF = `
import sys,fitz
d=fitz.open()
for i in range(int(sys.argv[2])):
    p=d.new_page(width=595.3,height=841.9); p.insert_text((90,90),f'Trang {i+1}')
d.save(sys.argv[1])`;

function fixture(over = {}) {
  const dir = mkdtempSync(join(tmpdir(), "doc-tools-")), root = join(dir, "Hồ sơ có dấu"), tempDir = join(dir, "tmp");
  mkdirSync(root); mkdirSync(tempDir);
  const config = { dataDir: dir, tempDir, writeEnabled: true, terminalEnabled: true, emergencyStop: false, accessMode: { mode: "open", credentialGuard: true }, ...over };
  return { dir, root, tempDir, docs: new DocTools(config, { resolvePath: p => p }) };
}
const code = expected => error => { assert.equal(error.code, expected, error.message); return true; };

test("a result never overwrites a file that is already there", () => {
  const { root } = fixture(), a = join(root, "Tờ trình.docx");
  assert.equal(freePath(a), a);
  writeFileSync(a, "1");
  assert.equal(freePath(a), join(root, "Tờ trình_v2.docx"));
  copyBytes(a, join(root, "Tờ trình_v2.docx"), "wx");
  assert.equal(freePath(a), join(root, "Tờ trình_v3.docx"));
  assert.throws(() => copyBytes(a, join(root, "Tờ trình_v2.docx"), "wx"), /EEXIST/);
});

test("doc tools refuse a wrong path, kind or output before starting Word", async () => {
  const { root, docs } = fixture(), a = join(root, "a.docx"), b = join(root, "b.txt");
  writeFileSync(a, "x"); writeFileSync(b, "x");
  await assert.rejects(docs.wordJob({ op: "export_pdf", input: join(root, "mất.docx") }), code("FILE_NOT_FOUND"));
  await assert.rejects(docs.wordJob({ op: "export_pdf", input: b }), code("FILE_KIND"));
  await assert.rejects(docs.edit("docx_replace", { path: a, out: a.toUpperCase().replace(".DOCX", ".docx"), pairs: [] }), code("OUT_SAME_AS_PATH"));
  await assert.rejects(docs.wordJob({ op: "run_steps", input: a }), code("STEPS_REQUIRED"));
  await assert.rejects(docs.openForUser({ path: join(root, "x.docm") }), code("FILE_NOT_FOUND"));
  await assert.rejects(docs.jobStatus("w0"), code("JOB_NOT_FOUND"));
});

test("doc tools obey the stop switches of the harness", async () => {
  for (const [over, expected] of [[{ emergencyStop: true }, "TERMINAL_DISABLED"], [{ terminalEnabled: false }, "TERMINAL_DISABLED"], [{ writeEnabled: false }, "WRITE_DISABLED"], [{ accessMode: { mode: "safe", credentialGuard: true } }, "OPEN_MODE_REQUIRED"]]) {
    const { root, docs } = fixture(over), a = join(root, "a.docx");
    writeFileSync(a, "x");
    await assert.rejects(docs.fixRunts({ path: a, out: join(root, "b.docx") }), code(expected));
  }
});

test("pdf_pages_view counts from 1, includes both ends and names the size of the file", python, async () => {
  const { root, docs } = fixture(), pdf = join(root, "Điều lệ.pdf");
  py(PDF, pdf, "12");
  const one = await docs.viewPages("pdf_pages_view", { path: pdf, start_page: 1, end_page: 1 });
  assert.deepEqual(one.images.map(i => i.page_no ?? i.page), [1]);
  const both = await docs.viewPages("pdf_pages_view", { path: pdf, start_page: 2, end_page: 3 });
  const list = await docs.viewPages("pdf_pages_view", { path: pdf, pages: [2, 3] });
  assert.deepEqual(both.images, list.images);
  const all = await docs.viewPages("pdf_pages_view", { path: pdf, pages: "all" });
  assert.equal(all.images.length, 8);
  await assert.rejects(docs.viewPages("pdf_pages_view", { path: pdf, start_page: 12, end_page: 13 }), error => code("PDF_PAGE_RANGE")(error) && /12/.test(error.message));
  const crop = await docs.viewPages("pdf_pages_view", { path: pdf, pages: [1], crop: { x: 0, y: 0, w: 210, h: 60, unit: "mm" } });
  assert.equal(crop.images.length, 1);
});

test("docx_replace finds text split into runs and keeps it bold", python, async () => {
  const { root } = fixture(), a = join(root, "a.docx"), b = join(root, "b.docx");
  py(SAMPLE, a, "1");
  await runDocTool("docx_replace", { path: a, out: b, pairs: [{ find: "Nguyễn Văn A", replace: "Trần Thị B" }] });
  const runs = JSON.parse(py("import sys,json;from docx import Document;d=Document(sys.argv[1]);print(json.dumps([[r.text,bool(r.bold)] for r in d.paragraphs[0].runs if r.text]))", b));
  assert.equal(runs.filter(r => r[1]).map(r => r[0]).join(""), "Trần Thị B");
  await assert.rejects(runDocTool("docx_replace", { path: a, out: join(root, "c.docx"), pairs: [{ find: "không có", replace: "x" }] }), code("REPLACE_NOT_FOUND"));
  assert.equal(existsSync(join(root, "c.docx")), false);
});

test("docx_mail_merge writes one file per row under its accented name", python, async () => {
  const { root, docs } = fixture(), template = join(root, "Mẫu thư mời.docx"), out_dir = join(root, "Thư mời");
  py(TEMPLATE, template);
  const done = await docs.mailMerge({ template, out_dir, rows: [{ ho_ten: "Trần Thị B", gio: "8 giờ" }, { ho_ten: "Lê Văn Cường", gio: "9 giờ" }], name_pattern: "Thư mời {{ho_ten}}" });
  assert.equal(done.ok, true, done.error_message);
  assert.deepEqual(readdirSync(out_dir).sort(), ["Thư mời Lê Văn Cường.docx", "Thư mời Trần Thị B.docx"]);
  assert.match(py("import sys;from docx import Document;print([p.text for p in Document(sys.argv[1]).paragraphs])", join(out_dir, "Thư mời Trần Thị B.docx")), /Kính mời Trần Thị B.*Lúc 8 giờ\./);
});

test("Word: exports from an accented folder, fits pages, and leaves no temp folder", word, async () => {
  const { root, tempDir, docs } = fixture(), a = join(root, "Quyết định.docx");
  py(SAMPLE, a, "31");
  const pdf = await docs.wordJob({ op: "export_pdf", input: a, output: join(root, "Quyết định.pdf") });
  assert.equal(pdf.ok, true, pdf.error_message);
  assert.equal(readFileSync(pdf.out).subarray(0, 4).toString(), "%PDF");
  const fit = await docs.fitPages({ path: a, out: join(root, "gọn.docx"), max_pages: pdf.page_count - 1 });
  assert.equal(fit.ok, true, fit.error_message);
  assert.ok(fit.pages_after < fit.pages_before && fit.used.font_pt >= 13);
  assert.deepEqual(readdirSync(tempDir), []);
});

test("Word: a job that runs out of time says so and takes its own Word with it", word, async () => {
  const { root, docs } = fixture(), a = join(root, "dài.docx");
  py(SAMPLE, a, "900");
  const job = await docs.fixRunts({ path: a, out: join(root, "ra.docx"), timeout_s: 8 });
  assert.equal(job.error_code, "WORD_TIMEOUT", JSON.stringify(job).slice(0, 300));
  assert.equal(existsSync(join(root, "ra.docx")), false);
});

test("docx_doi_chieu blocks an unexplained deletion and writes comparison, clean copy and table (0.36.0)", python, () => {
  const dir = mkdtempSync(join(tmpdir(), "doi-chieu-")), src = join(dir, "Hợp đồng.docx");
  py(`import sys
from docx import Document
d=Document()
for t in ["HỢP ĐỒNG GIA CÔNG","Căn cứ Luật dân sự kí ngày 24 tháng 1 năm 2015;","Điều 1. Nội dung","Bên B gia công theo mẫu.","Điều 10. Quyền và nghĩa vụ","1. Bên A trả tiền.","2. Bên B giao hàng.","Điều 11. Hiệu lực","Có hiệu lực từ ngày ký."]: d.add_paragraph(t)
d.save(sys.argv[1])`, src);
  const call = sua_list => JSON.parse(execFileSync(PY, ["-X", "utf8", join(process.cwd(), "office", "doc_tools.py")], { input: JSON.stringify({ action: "docx_doi_chieu", path: src, out: join(dir, "a.docx"), out_sach: join(dir, "b.docx"), out_bang: join(dir, "c.docx"), sua_list }), encoding: "utf8" }));
  const blocked = call([{ tu_doan: "Điều 10.", den_doan: "2. Bên B", ly_do: "bỏ" }]);
  assert.equal(blocked.ok, false); assert.equal(blocked.error_code, "DOI_CHIEU_CHAN");
  assert.ok(blocked.chan.some(c => /cả một Điều/.test(c.ly_do)));
  assert.ok(!existsSync(join(dir, "a.docx")), "nothing written when blocked");
  const ok = call([
    { tu_doan: "Điều 10.", den_doan: "2. Bên B", ly_do: "Quyền và nghĩa vụ đã ghi đủ ở Điều 6", chuyen_toi: "Điều 6 khoản 2" },
    { tim: "Luật dân sự kí ngày 24 tháng 1 năm 2015", thay: "Bộ luật Dân sự số 91/2015/QH13 ngày 24 tháng 11 năm 2015", ly_do: "Sai tên và ngày thông qua", can_cu: "BLDS 91/2015/QH13" },
    { tim: "theo mẫu", thay: "theo mẫu [[số bản vẽ]]", ly_do: "Cần ghi rõ bản vẽ kèm theo" },
  ]);
  assert.equal(ok.ok, true, ok.error_message); assert.equal(ok.so_cho_sua, 3);
  const text = f => py(`import sys,docx\nprint("\\n".join(p.text for p in docx.Document(sys.argv[1]).paragraphs))`, f);
  assert.doesNotMatch(text(join(dir, "b.docx")), /Điều 10|Luật dân sự kí|\[\[/);
  assert.match(text(join(dir, "b.docx")), /Bộ luật Dân sự số 91\/2015\/QH13/);
  assert.match(text(join(dir, "a.docx")), /Luật dân sự kí ngày 24 tháng 1 năm 2015Bộ luật Dân sự/);
  assert.match(py(`import sys,zipfile\nx=zipfile.ZipFile(sys.argv[1]).read("word/document.xml").decode()\nprint(x.count("<w:strike/>"), "yellow" in x, "green" in x)`, join(dir, "a.docx")), /^\d+ True True/);
});
