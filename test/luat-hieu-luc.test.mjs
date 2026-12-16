import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Document, Packer, Paragraph } from "docx";
import {
  docKho, doKhop, hopNhatKho, luatHieuLuc, luatKhoAnhHuong, luatKhoCapNhat, luatKhoTrangThai, luatKiemDanChieu, luatLich, luatTrich,
  capDiaPhuong, ngayHieuLucTrongVanBan, phanTichNhac, tenVanBan, timChoDan, trangThaiTai,
} from "../dist/luat-hieu-luc.js";
import { coQuan, diaDanh, kiemKyHieu } from "../dist/luat-danh-muc.js";

const local = { isAllowed: address => address === "127.0.0.1" };
const tmp = () => mkdtempSync(join(tmpdir(), "luat-hl-"));
const pad = "\n" + "Phần đệm cho đủ dài. ".repeat(80);

const ND27 = [
  "CHÍNH PHỦ", "Số: 27/2022/NĐ-CP", "Hà Nội, ngày 19 tháng 4 năm 2022", "NGHỊ ĐỊNH", "Quy định cơ chế quản lý, tổ chức thực hiện các chương trình mục tiêu quốc gia",
  "Điều 1. Phạm vi điều chỉnh", "Nghị định này quy định cơ chế quản lý.",
  "Điều 22. Hỗ trợ phát triển sản xuất cộng đồng", "1. Dự án hỗ trợ phát triển sản xuất cộng đồng do cộng đồng dân cư đề xuất.", "2. Hồ sơ đề nghị dự án gồm kế hoạch.",
  "Điều 24. Hỗ trợ phát triển sản xuất đặc thù", "1. Hỗ trợ theo chuỗi giá trị cho doanh nghiệp đầu tư vùng đặc thù.",
  "Điều 40. Hiệu lực thi hành", "Nghị định này có hiệu lực thi hành kể từ ngày ký.",
].join("\n") + pad;

const ND358 = [
  "CHÍNH PHỦ", "Số: 358/2025/NĐ-CP", "Hà Nội, ngày 31 tháng 12 năm 2025", "NGHỊ ĐỊNH", "Quy định cơ chế quản lý chương trình mục tiêu quốc gia",
  "Điều 1. Phạm vi điều chỉnh", "Nghị định này quy định cơ chế quản lý.",
  "Điều 57. Quy định chuyển tiếp", "1. Văn bản đã phê duyệt tiếp tục thực hiện.",
  "2. Đối với vốn năm 2021-2025 được kéo dài thì tiếp tục thực hiện theo Nghị định số 27/2022/NĐ-CP ngày 19 tháng 4 năm 2022 của Chính phủ.", "3. Các trường hợp khác.",
  "Điều 58. Hiệu lực thi hành", "1. Nghị định này có hiệu lực thi hành từ ngày 01 tháng 01 năm 2026.",
  "2. Nghị định số 27/2022/NĐ-CP ngày 19 tháng 4 năm 2022 và Nghị định số 38/2023/NĐ-CP hết hiệu lực kể từ ngày Nghị định này có hiệu lực thi hành, trừ trường hợp quy định tại khoản 2 Điều 57.",
  "3. Bãi bỏ Điều 5 của Nghị định số 11/2020/NĐ-CP.",
  "Nơi nhận:", "- Như trên;",
].join("\n") + pad;

const TT60 = [
  "BỘ TÀI CHÍNH", "Số: 60/2026/TT-BTC", "Hà Nội, ngày 10 tháng 4 năm 2026", "THÔNG TƯ", "Quy định quản lý vốn",
  "Điều 1. Phạm vi", "Thông tư này quy định.",
  "Điều 21. Điều khoản chuyển tiếp", "1. Vốn kéo dài được tiếp tục áp dụng theo Thông tư số 55/2023/TT-BTC.",
  "Điều 22. Hiệu lực thi hành", "1. Thông tư này có hiệu lực từ ngày 01 tháng 6 năm 2026.", "2. Thông tư số 55/2023/TT-BTC hết hiệu lực kể từ ngày 31 tháng 5 năm 2026.",
].join("\n") + pad;

const page = (title, text) => `<html><head><title>${title}</title></head><body><article>${text.split("\n").map(l => `<p>${l}</p>`).join("")}</article></body></html>`;
async function site(t, routes) {
  const server = createServer((req, res) => { const body = routes[req.url]; if (body) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(body); } else { res.statusCode = 404; res.end(); } });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}
const hit = (title, url, snippet = "") => ({ title, url, snippet });

test("phanTichNhac finds expiry with its date, a transitional clause and a partial repeal", () => {
  const moi = { so_hieu: "358/2025/NĐ-CP", url: "https://congbao.chinhphu.vn/x", chinh_thong: true, hieu_luc: ngayHieuLucTrongVanBan(ND358), truy_cap: "t" };
  assert.equal(moi.hieu_luc, "2026-01-01");
  const sk = phanTichNhac(ND358, "27/2022/NĐ-CP", moi);
  const het = sk.find(k => k.loai === "het_hieu_luc"), ct = sk.find(k => k.loai === "chuyen_tiep");
  assert.equal(het.dieu, "58"); assert.equal(het.khoan, "2"); assert.equal(het.toan_bo, true); assert.equal(het.tu_ngay, "2026-01-01");
  assert.equal(ct.dieu, "57"); assert.equal(ct.khoan, "2"); assert.match(ct.nguyen_van, /^2\. Đối với vốn/);
  const motPhan = phanTichNhac(ND358, "11/2020/NĐ-CP", moi)[0];
  assert.equal(motPhan.loai, "bai_bo"); assert.equal(motPhan.toan_bo, false);
  assert.equal(phanTichNhac(ND358, "127/2022/NĐ-CP", moi).length, 0);
  const tt = phanTichNhac(TT60, "55/2023/TT-BTC", { ...moi, so_hieu: "60/2026/TT-BTC", hieu_luc: ngayHieuLucTrongVanBan(TT60) });
  assert.equal(tt.find(k => k.loai === "het_hieu_luc").tu_ngay, "2026-05-31", "explicit end date wins over the new text's start");
  assert.equal(tt.find(k => k.loai === "chuyen_tiep").dieu, "21");
  assert.equal(ngayHieuLucTrongVanBan(ND27), "2022-04-19", "từ ngày ký = date in the header");
});

test("trangThaiTai: not yet, in force, partly amended and expired depend on the date", () => {
  const ev = (loai, tu_ngay, toan_bo = true) => ({ loai, tu_ngay, toan_bo, van_ban: "x", dieu: "1", khoan: null, tieu_de_dieu: null, nguyen_van: "...", url: "u", chinh_thong: true, truy_cap: "t" });
  const muc = { hieu_luc_tu: "2023-07-01", su_kien: [ev("sua_doi", "2024-01-01", false), ev("het_hieu_luc", "2026-05-31")] };
  assert.equal(trangThaiTai(muc, "2023-01-01").trang_thai, "chua_hieu_luc");
  assert.equal(trangThaiTai(muc, "2023-08-01").trang_thai, "con_hieu_luc");
  assert.equal(trangThaiTai(muc, "2025-01-01").trang_thai, "het_mot_phan");
  const h = trangThaiTai(muc, "2026-10-09");
  assert.equal(h.trang_thai, "het_hieu_luc"); assert.equal(h.het_tu, "2026-05-31");
});

test("luat_hieu_luc finds the replacing decree, quotes the transitional clause and updates the store", async t => {
  const base = await site(t, { "/nd27": page("Nghị định 27/2022/NĐ-CP", ND27), "/nd358": page("Nghị định 358/2025/NĐ-CP", ND358) });
  const search = async q => ({ source: "bing_chrome", results: /358/.test(q) ? [hit("Nghị định 358/2025/NĐ-CP", `${base}/nd358`)] : [hit("Nghị định 27/2022/NĐ-CP", `${base}/nd27`), hit("Nghị định 358/2025/NĐ-CP thay thế Nghị định 27/2022/NĐ-CP", `${base}/nd358`, "hết hiệu lực")] });
  const cacheDir = join(tmp(), "kho_van_ban");
  const deps = { search, callTool: async () => ({}), cacheDir, web: local, now: () => new Date("2026-12-16T10:00:00Z") };
  const r = await luatHieuLuc({ so_hieu: "27/2022/NĐ-CP", ngay_ap_dung: "2026-10-09" }, deps);
  assert.equal(r.trang_thai, "het_hieu_luc");
  assert.equal(r.het_tu, "2026-01-01");
  assert.equal(r.thay_the_bai_bo[0].van_ban, "358/2025/NĐ-CP");
  assert.match(r.chuyen_tiep[0].nguyen_van, /kéo dài thì tiếp tục thực hiện theo Nghị định số 27\/2022/);
  assert.equal(r.chuyen_tiep[0].dieu, "57");
  assert.ok(r.phan_loai["CHƯA CHỐT"].some(s => /Chuyển tiếp/.test(s)));
  const before = await luatHieuLuc({ so_hieu: "27/2022/NĐ-CP", ngay_ap_dung: "2025-06-01" }, deps);
  assert.equal(before.trang_thai, "con_hieu_luc", "same facts, earlier signing date");
  const kho = await docKho(join(tmp(), "khong"));
  assert.deepEqual(kho.van_ban, {});
  const st = await luatKhoTrangThai({ so_hieu: "27/2022/NĐ-CP" }, deps, join(cacheDir, ".."));
  assert.equal(st.trang_thai, "het_hieu_luc");
  assert.ok(st.lich_su.some(l => /→ het_hieu_luc/.test(l)));
  assert.ok(existsSync(join(cacheDir, "..", "nhat_ky_hieu_luc.md")));
});

test("kho never deletes and never turns an expired document back into force", async () => {
  const root = tmp(), now = () => new Date("2026-12-16T00:00:00Z");
  const ev = { loai: "het_hieu_luc", tu_ngay: "2026-05-31", toan_bo: true, van_ban: "60/2026/TT-BTC", dieu: "22", khoan: "2", tieu_de_dieu: "Điều 22. Hiệu lực", nguyen_van: "Thông tư 55 hết hiệu lực", url: "https://vbpl.vn/x", chinh_thong: true, truy_cap: "t" };
  await hopNhatKho(root, { so_hieu: "55/2023/TT-BTC", su_kien: [] }, { now });
  assert.equal((await docKho(root)).van_ban["55/2023/TT-BTC"].trang_thai, "con_hieu_luc");
  const { doi } = await hopNhatKho(root, { so_hieu: "55/2023/TT-BTC", su_kien: [ev] }, { now });
  assert.equal(doi.thanh, "het_hieu_luc");
  const again = await hopNhatKho(root, { so_hieu: "55/2023/TT-BTC", su_kien: [], tinh_trang_nguon: "Còn hiệu lực" }, { now });
  assert.equal(again.muc.trang_thai, "het_hieu_luc");
  const log = readFileSync(join(root, "nhat_ky_hieu_luc.md"), "utf8");
  assert.equal(log.split("\n").filter(l => l.includes("55/2023/TT-BTC")).length, 1);
  const conflict = await hopNhatKho(root, { so_hieu: "1/2024/TT-BTC", su_kien: [ev], tinh_trang_nguon: "Còn hiệu lực" }, { now });
  assert.equal(conflict.muc.trang_thai, "con_hieu_luc"); assert.match(conflict.muc.chua_ro, /CHƯA RÕ/);
});

test("doKhop and luat_trich flag a citation of the wrong article", async t => {
  const base = await site(t, { "/nd27": page("Nghị định 27/2022/NĐ-CP", ND27) });
  const deps = { search: async () => ({ results: [] }), callTool: async () => ({}), cacheDir: tmp(), web: local };
  const sai = await luatTrich({ url: `${base}/nd27`, dieu: 24, noi_dung: "dự án hỗ trợ phát triển sản xuất cộng đồng do cộng đồng dân cư đề xuất" }, deps);
  const dung = await luatTrich({ url: `${base}/nd27`, dieu: 22, noi_dung: "dự án hỗ trợ phát triển sản xuất cộng đồng do cộng đồng dân cư đề xuất" }, deps);
  assert.equal(dung.kiem.ket_qua, "khop");
  assert.notEqual(sai.kiem.ket_qua, "khop");
  assert.ok(sai.kiem.ty_le < dung.kiem.ty_le);
  const none = await luatTrich({ url: `${base}/nd27`, dieu: 99 }, deps);
  assert.match(none.loi, /Không có Điều 99/);
  assert.equal(doKhop("", "x").ty_le, 1);
});

test("timChoDan reads article, clause, point, number and stated date", () => {
  const c = timChoDan("Căn cứ điểm a khoản 2 Điều 22 Nghị định số 27/2022/NĐ-CP ngày 19 tháng 4 năm 2022 của Chính phủ;\nCăn cứ NĐ 38/2023 về sửa đổi; số 12/2025 là ngày.");
  assert.equal(c.length, 2);
  assert.deepEqual([c[0].diem, c[0].khoan, c[0].dieu, c[0].so_hieu, c[0].ngay_ghi], ["a", "2", "22", "27/2022/NĐ-CP", "2022-04-19"]);
  assert.equal(c[1].day_du, false);
});

test("dia_danh and co_quan follow the 2025 mergers and the signing date", () => {
  const dir = tmp();
  assert.equal(diaDanh({ ten: "Bắc Ninh", ngay: "2026-09-15" }, dir).ten_dung, "tỉnh Bắc Ninh");
  const tp = diaDanh({ ten: "tỉnh Bắc Ninh", ngay: "2026-09-20" }, dir);
  assert.equal(tp.ten_dung, "thành phố Bắc Ninh"); assert.equal(tp.phan_loai, "CHƯA CHỐT", "date from the HTX request, not yet checked");
  assert.equal(diaDanh({ ten: "Bắc Giang", ngay: "2025-06-30" }, dir).ten_dung, "tỉnh Bắc Giang");
  const bg = diaDanh({ ten: "Bắc Giang", ngay: "2025-07-01" }, dir);
  assert.equal(bg.ton_tai, false);
  assert.match(diaDanh({ ten: "huyện Yên Thế", ngay: "2026-01-01" }, dir).ghi_chu, /không còn cấp huyện/);
  writeFileSync(join(dir, "dia_danh.json"), JSON.stringify([{ ten: "Thử Nghiệm", loai: "xã", tu: "2025-07-01", can_cu: "NQ thử", da_kiem: true }]));
  assert.equal(diaDanh({ ten: "Thử Nghiệm", ngay: "2026-01-01" }, dir).ten_dung, "xã Thử Nghiệm");
  const ub = coQuan({ ten: "UBDT", ngay: "2025-06-01" }, dir);
  assert.equal(ub.ten_dung, "Bộ Dân tộc và Tôn giáo"); assert.equal(ub.ky_hieu_dung, "BDTTG");
  assert.equal(coQuan({ ten: "Ủy ban Dân tộc", ngay: "2024-06-01" }, dir).con_ton_tai, true);
  assert.equal(kiemKyHieu("05/2025/TT-UBDT", dir).ky_hieu_moi, "BDTTG");
  assert.equal(kiemKyHieu("05/2023/TT-UBDT", dir), null);
  assert.equal(kiemKyHieu("05/2026/TT-UBDT", dir).chac, true);
});

async function hopDong(path, lines) {
  writeFileSync(path, await Packer.toBuffer(new Document({ sections: [{ children: lines.map(l => new Paragraph(l)) }] })));
}

test("luat_kiem_dan_chieu catches the wrong article, the old agency code, the civil code date and an expired basis", async t => {
  const base = await site(t, { "/nd27": page("Nghị định 27/2022/NĐ-CP", ND27), "/nd358": page("Nghị định 358/2025/NĐ-CP", ND358) });
  const search = async q => ({ source: "bing_chrome", results: /27\/2022/.test(q) ? [hit("Nghị định 27/2022/NĐ-CP", `${base}/nd27`)] : [] });
  const dir = tmp(), cacheDir = join(dir, "kho_van_ban"), file = join(dir, "17_QD_PHE_DUYET_DU_AN.docx");
  const deps = { search, callTool: async () => ({}), cacheDir, web: local, now: () => new Date("2026-12-16T10:00:00Z") };
  await hopNhatKho(join(dir), { so_hieu: "49/2022/NQ-HĐND", su_kien: [{ loai: "het_hieu_luc", toan_bo: true, tu_ngay: "2025-12-31", van_ban: "1/2025/NQ-HĐND", dieu: "3", khoan: null, tieu_de_dieu: null, nguyen_van: "hết hiệu lực", url: "https://bacninh.gov.vn/x", chinh_thong: true, truy_cap: "t" }] }, deps);
  await hopDong(file, [
    "ỦY BAN NHÂN DÂN", "Bắc Ninh, ngày 09 tháng 10 năm 2026", "QUYẾT ĐỊNH", "Phê duyệt dự án hỗ trợ phát triển sản xuất cộng đồng",
    "Căn cứ Điều 24 Nghị định số 27/2022/NĐ-CP ngày 19 tháng 4 năm 2022 về dự án hỗ trợ phát triển sản xuất cộng đồng do cộng đồng dân cư đề xuất;",
    "Căn cứ Thông tư số 05/2025/TT-UBDT;", "Căn cứ Nghị quyết số 49/2022/NQ-HĐND của HĐND tỉnh Bắc Giang;",
    "Căn cứ Luật dân sự kí ngày 24 tháng 1 năm 2015;",
  ]);
  const r = await luatKiemDanChieu({ path: file }, deps, dir);
  const loai = r.loi.map(l => l.loai);
  assert.equal(r.ngay_ky, "2026-10-09");
  assert.ok(loai.includes("nghi_sai_dieu"), JSON.stringify(r.loi));
  assert.ok(loai.includes("ky_hieu_co_quan"));
  assert.ok(loai.includes("sai_ten_luat"));
  assert.ok(loai.includes("sai_ngay_ban_hanh"));
  assert.ok(loai.includes("het_hieu_luc_tai_ngay_ky"));
  for (const k of ["ĐÃ CHỐT", "CHƯA CHỐT", "CHƯA RÕ"]) assert.ok(Array.isArray(r.phan_loai[k]));
  // Offline: no source reading, store and tables only.
  const off = await luatKiemDanChieu({ path: file, doi_chieu_nguon: false }, { ...deps, search: async () => { throw new Error("không tìm"); } }, dir);
  assert.ok(!off.loi.some(l => l.loai === "nghi_sai_dieu"));
  assert.ok(off.loi.some(l => l.loai === "het_hieu_luc_tai_ngay_ky"));
  // Files citing expired documents.
  const ah = await luatKhoAnhHuong({ thu_muc: dir }, deps, dir);
  assert.equal(ah.tep.length, 1); assert.equal(ah.tep[0].van_ban[0].so_hieu, "49/2022/NQ-HĐND");
});

test("luat_kho_cap_nhat re-checks the store, keeps expired texts and writes a report only on change", async t => {
  const base = await site(t, { "/tt55": page("Thông tư 55/2023/TT-BTC", "BỘ TÀI CHÍNH\nSố: 55/2023/TT-BTC\nHà Nội, ngày 15 tháng 8 năm 2023\nĐiều 1. Phạm vi\nQuy định.\nĐiều 30. Hiệu lực\nThông tư này có hiệu lực từ ngày 01 tháng 10 năm 2023." + pad), "/tt60": page("Thông tư 60/2026/TT-BTC", TT60) });
  const search = async q => ({ source: "bing_chrome", results: /55\/2023/.test(q) ? [hit("Thông tư 55/2023/TT-BTC", `${base}/tt55`), hit("Thông tư 60/2026/TT-BTC thay thế Thông tư 55/2023/TT-BTC", `${base}/tt60`)] : [] });
  const dir = tmp(), cacheDir = join(dir, "kho_van_ban");
  const deps = { search, callTool: async () => ({}), cacheDir, web: local, now: () => new Date("2026-12-16T10:00:00Z") };
  await hopNhatKho(dir, { so_hieu: "55/2023/TT-BTC", su_kien: [] }, deps);
  const k0 = await docKho(dir); k0.van_ban["55/2023/TT-BTC"].kiem_luc = "2026-11-01T00:00:00Z"; writeFileSync(join(dir, "kho_hieu_luc.json"), JSON.stringify(k0));
  const r = await luatKhoCapNhat({ che_do: "hieu_luc", cho: true }, deps, dir, { nghiMs: 0 });
  assert.equal(r.trang_thai, "xong", r.loi);
  assert.equal(r.ket_qua.doi_trang_thai[0].thanh, "het_hieu_luc");
  const kho = await docKho(dir);
  assert.equal(kho.van_ban["55/2023/TT-BTC"].trang_thai, "het_hieu_luc", "kept, not deleted");
  assert.ok(kho.van_ban["55/2023/TT-BTC"].su_kien.some(k => k.loai === "chuyen_tiep" && k.dieu === "21"));
  assert.ok(existsSync(r.ket_qua.bao_cao));
  const md = readFileSync(r.ket_qua.bao_cao, "utf8");
  assert.match(md, /## 2\. Văn bản hết hiệu lực/); assert.match(md, /### ĐÃ CHỐT/);
  const r2 = await luatKhoCapNhat({ che_do: "hieu_luc", cho: true }, deps, dir, { nghiMs: 0 });
  assert.equal(r2.ket_qua.bao_cao, null, "nothing changed, no report");
  const st = await luatKhoTrangThai({ job_id: r.job_id }, deps, dir);
  assert.equal(st.trang_thai, "xong");
  assert.ok(existsSync(join(dir, "chu_de.json")));
});

test("luat_lich writes the runner and one schtasks entry per schedule", async () => {
  const dir = tmp(), calls = [];
  const r = await luatLich({ tan_suat: "tat_ca" }, dir, async args => { calls.push(args); return { code: 0, out: "SUCCESS" }; });
  assert.equal(calls.length, 4);
  assert.ok(calls.every(a => a[0] === "/create" && a.includes("/f")));
  assert.ok(calls[0].join(" ").includes("luat_ra_soat.mjs\" moi"));
  assert.ok(existsSync(r.runner));
  const one = await luatLich({ tan_suat: "ngay", gio: "05:30" }, dir, async args => { calls.push(args); return { code: 0, out: "" }; });
  assert.ok(calls.at(-1).includes("05:30")); assert.equal(one.lich.length, 1);
});

test("phanTichNhac: 'thực hiện theo quy định tại' in an ordinary article is a reference, amendment needs the verb near the mention", () => {
  const moi = { so_hieu: "81/2024/NQ-HĐND", url: "https://congbao.chinhphu.vn/x", chinh_thong: true, hieu_luc: "2024-12-20", truy_cap: "2026-12-17" };
  const vb = [
    "Điều 3. Nội dung hỗ trợ",
    "1. Thực hiện theo quy định tại khoản 6 Điều 20 Nghị định số 27/2022/NĐ-CP ngày 19 tháng 4 năm 2022 của Chính phủ.",
    "Điều 4. Sửa đổi, bổ sung một số điều của Nghị quyết số 10/2023/NQ-HĐND",
    "1. Sửa đổi khoản 2 Điều 1 Nghị quyết số 10/2023/NQ-HĐND như sau:",
  ].join("\n");
  const sk = phanTichNhac(vb, "27/2022/NĐ-CP", moi);
  assert.equal(sk.length, 1);
  assert.equal(sk[0].loai, "dan_chieu");
  const sd = phanTichNhac(vb, "10/2023/NQ-HĐND", moi);
  assert.ok(sd.some(k => k.loai === "sua_doi"), JSON.stringify(sd.map(k => k.loai)));
});

test("tenVanBan reads the short title under the document type, or cleans the page title", () => {
  const vb = "CHÍNH PHỦ\nSố: 27/2022/NĐ-CP\nHà Nội, ngày 19 tháng 4 năm 2022\nNGHỊ ĐỊNH\nQuy định cơ chế quản lý, tổ chức thực hiện\ncác chương trình mục tiêu quốc gia\nCăn cứ Luật Tổ chức Chính phủ ngày 19 tháng 6 năm 2015;";
  assert.equal(tenVanBan(vb, "", "27/2022/NĐ-CP"), "Nghị định quy định cơ chế quản lý, tổ chức thực hiện các chương trình mục tiêu quốc gia");
  assert.equal(tenVanBan("không có", "Nghị định 27/2022/NĐ-CP quy định cơ chế quản lý các chương trình mục tiêu quốc gia", "27/2022/NĐ-CP"), "Nghị định quy định cơ chế quản lý các chương trình mục tiêu quốc gia");
});

test("capDiaPhuong marks HĐND and UBND documents", () => {
  assert.equal(capDiaPhuong("81/2024/NQ-HĐND"), true);
  assert.equal(capDiaPhuong("12/2025/QĐ-UBND"), true);
  assert.equal(capDiaPhuong("358/2025/NĐ-CP"), false);
});

test("phanTichNhac: a listed point takes its verb from the lead-in line above", () => {
  const moi = { so_hieu: "358/2025/NĐ-CP", url: "https://congbao.chinhphu.vn/x", chinh_thong: true, hieu_luc: "2025-12-31", truy_cap: "2026-12-17" };
  const vb = [
    "Điều 59. Hiệu lực thi hành",
    "1. Nghị định này có hiệu lực thi hành kể từ ngày ký ban hành.",
    "2. Bãi bỏ các quy định sau đây:",
    "a) Nghị định số 27/2022/NĐ-CP ngày 19 tháng 4 năm 2022 của Chính phủ quy định cơ chế quản lý.",
    "b) Khoản 2 Điều 5 Nghị định số 125/2025/NĐ-CP ngày 11 tháng 6 năm 2025 của Chính phủ.",
  ].join("\n");
  const a = phanTichNhac(vb, "27/2022/NĐ-CP", moi);
  assert.equal(a.length, 1);
  assert.equal(a[0].loai, "bai_bo");
  assert.equal(a[0].toan_bo, true);
  assert.equal(trangThaiTai({ hieu_luc_tu: "2022-04-19", su_kien: a }, "2026-10-09").trang_thai, "het_hieu_luc");
  const b = phanTichNhac(vb, "125/2025/NĐ-CP", moi);
  assert.equal(b[0].loai, "bai_bo");
  assert.equal(b[0].toan_bo, false);
});

test("phanTichNhac: 'bãi bỏ một số quy định của Thông tư số ...' is partial; dia_danh follows a merged province", () => {
  const moi = { so_hieu: "112/2025/TT-BTC", url: "https://vbpl.vn/x", chinh_thong: true, hieu_luc: "2025-11-28", truy_cap: "2026-12-17" };
  const vb = [
    "Điều 2. Thay thế, bãi bỏ một số quy định của Thông tư số 55/2023/TT-BTC như sau:",
    "1. Bãi bỏ quy định tại khoản 2 Điều 20 Thông tư số 55/2023/TT-BTC.",
  ].join("\n");
  const sk = phanTichNhac(vb, "55/2023/TT-BTC", moi);
  assert.ok(sk.length >= 1);
  assert.ok(sk.every(k => !k.toan_bo), JSON.stringify(sk.map(k => [k.loai, k.toan_bo])));
  assert.equal(trangThaiTai({ hieu_luc_tu: "2023-10-01", su_kien: sk }, "2026-10-09").trang_thai, "het_mot_phan");
  const hg = diaDanh({ ten: "Hà Giang", ngay: "2026-10-09" });
  assert.equal(hg.ton_tai, false);
  assert.equal(hg.ten_dung, "tỉnh Tuyên Quang");
});

test("kho: re-reading the very document that was the basis corrects a wrong expiry; other re-reads do not", async () => {
  const root = tmp(), now = () => new Date("2026-12-16T00:00:00Z");
  const sai = { loai: "bai_bo", tu_ngay: "2025-11-28", toan_bo: true, van_ban: "112/2025/TT-BTC", dieu: "2", khoan: null, tieu_de_dieu: "Điều 2.", nguyen_van: "Thay thế, bãi bỏ một số quy định của Thông tư số 55/2023/TT-BTC", url: "https://vbpl.vn/x", chinh_thong: true, truy_cap: "t" };
  await hopNhatKho(root, { so_hieu: "55/2023/TT-BTC", su_kien: [sai] }, { now });
  assert.equal((await docKho(root)).van_ban["55/2023/TT-BTC"].trang_thai, "het_hieu_luc");
  const khac = await hopNhatKho(root, { so_hieu: "55/2023/TT-BTC", su_kien: [], doc_lai: ["97/2026/TT-BTC"] }, { now });
  assert.equal(khac.muc.trang_thai, "het_hieu_luc");
  const dung = { ...sai, toan_bo: false, khoan: "1" };
  const sua = await hopNhatKho(root, { so_hieu: "55/2023/TT-BTC", su_kien: [dung], doc_lai: ["112/2025/TT-BTC"] }, { now });
  assert.equal(sua.muc.trang_thai, "het_mot_phan");
  assert.equal(sua.muc.su_kien.length, 1);
});
