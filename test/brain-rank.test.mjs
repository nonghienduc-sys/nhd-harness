// Chọn quy trình cho brain_start: thà để trống còn hơn đưa nhầm. Bộ quy trình dưới đây là dữ liệu bịa.
import assert from "node:assert/strict";
import test from "node:test";
import { chooseDoc, foldText, plainTelex, rankDocs } from "../dist/brain-rank.js";

const doc = (id, name, when, ...keys) => ({ item: id, keys, fields: [{ weight: 3, text: name }, { weight: 2, text: when }] });
const DOCS = [
  doc("dang_bai", "Soạn và lên lịch bài đăng", "khi cần viết bài đăng fanpage hoặc hẹn giờ đăng", "đăng bài", "lên lịch bài", "viết bài", "fanpage"),
  doc("soan_van_ban", "Soạn văn bản theo mẫu", "khi cần soạn đơn, thông báo, tờ trình từ mẫu có sẵn", "soạn văn bản", "tờ trình", "thông báo", "từ mẫu", "hợp tác xã"),
  doc("in_tai_lieu", "In tài liệu hai mặt", "khi cần in tệp Word hoặc PDF ra giấy", "in hai mặt", "in tài liệu", "máy in"),
  doc("tra_luat", "Tra cứu luật", "khi hỏi về luật, nghị định, thông tư còn hiệu lực", "tra luật", "nghị định", "còn hiệu lực"),
  doc("lam_video", "Dựng video ngắn", "khi cần cắt, ghép, thêm phụ đề cho video", "dựng video", "phụ đề", "cắt video"),
  doc("ra_soat_so", "Rà soát sổ kế toán", "khi cần kiểm tra bút toán lệch", "rà soát sổ", "kế toán", "bút toán"),
  doc("mo_ta_san_pham", "Viết mô tả sản phẩm trà", "khi cần mô tả sản phẩm trà để bán", "mô tả sản phẩm", "trà"),
];
const pick = query => chooseDoc(query, DOCS).best ?? null;

test("nêu rõ việc thì ra đúng quy trình, có dấu hay không dấu", () => {
  const asked = { dang_bai: "Viết bài đăng fanpage về tủ bếp rồi lên lịch bài lúc 8 giờ sáng mai", in_tai_lieu: "In hai mặt tệp này giúp tôi", tra_luat: "Tra luật xem nghị định 30 còn hiệu lực không", lam_video: "Dựng video ngắn từ các cảnh này, thêm phụ đề" };
  for (const [id, query] of Object.entries(asked)) {
    assert.equal(pick(query), id, query);
    assert.equal(pick(foldText(query)), id, foldText(query));
  }
});

test("việc không có trong kho thì để trống", () => {
  for (const query of ["Hôm nay thời tiết thế nào", "Tôi muốn làm nhanh hơn, có cách nào không", "Sửa lỗi đăng nhập trên máy chủ", "ok", ""]) assert.equal(pick(query), null, query);
});

test("chữ giống nhau khi bỏ dấu không kéo nhầm quy trình", () => {
  const [first] = rankDocs("Tra giúp tôi số điện thoại hỗ trợ của hãng máy in", DOCS);
  assert.notEqual(first.item, "mo_ta_san_pham");
  assert.equal(rankDocs("tra cứu đơn hàng", DOCS).find(r => r.item === "mo_ta_san_pham").diem, 0);
});

test("chủ đề nhắc thoáng qua, đường dẫn và liên kết không phải là việc cần làm", () => {
  assert.equal(pick("Gửi thư chúc mừng năm mới cho các thành viên hợp tác xã"), null);
  assert.equal(pick("Mở tệp D:\\In_Tai_Lieu\\in_hai_mat\\may_in\\a.docx"), null);
  assert.equal(pick("Đọc trang https://example.com/dung-video-phu-de-cat-video"), null);
});

test("nhờ rà lại một thứ thì không đưa quy trình soạn thứ đó", () => {
  assert.equal(pick("Soạn văn bản thông báo nghỉ tết từ mẫu của cơ quan"), "soan_van_ban");
  assert.equal(pick("Rà soát lại văn bản thông báo nghỉ tết soạn từ mẫu của cơ quan"), null);
  assert.equal(pick("Rà soát sổ kế toán tháng 11, tìm bút toán lệch"), "ra_soat_so");
});

test("không chọn được thì các mục gần nhất vẫn xếp theo thứ tự để AI tự chọn", () => {
  const { ranked } = chooseDoc("Xem giúp video và bài viết này", DOCS);
  assert.equal(ranked.length, DOCS.length);
  assert.ok(ranked.every((r, i) => !i || r.diem <= ranked[i - 1].diem));
  assert.deepEqual(rankDocs("!!!", DOCS), []);
});

test("gõ khi chưa bật bộ gõ thì chữ Telex được đọc thành chữ không dấu", () => {
  const asked = {
    "ddocj toafn booj tin nhaawsn voiws nong van dam": "doc toan bo tin nhan voi nong van dam",
    "cos tair duocwj file veef khoong ?": "co tai duoc file ve khong ?",
    "thuwr 2 file thoi": "thu 2 file thoi",
    "leen lichj baif vieets moiws": "len lich bai viet moi",
    // Ba thói quen gõ: dấu ngay sau nguyên âm, dấu ở cuối chữ, dấu mũ sau cùng.
    "ddieefu tieesng vieejt": "dieu tieng viet", "ddieeuf tieengs vieetj": "dieu tieng viet", "ddieuef tiengse vietej mauax": "dieu tieng viet mau",
    "nguwowif nguowif nhw tuwf quyeenf giof giuwax gif": "nguoi nguoi nhu tu quyen gio giua gif",
  };
  for (const [typed, plain] of Object.entries(asked)) assert.equal(plainTelex(typed), plain);
  // Không chắc là Telex thì giữ nguyên: câu có dấu, câu không dấu, câu tiếng Anh.
  for (const same of ["Đọc toàn bộ tin nhắn, xem file ddocj", "chi doc lien quan den du an", "test code mode with the new tree view", "list of files left before the last swap, sort rows by power", "xem google sheet user views"]) assert.equal(plainTelex(same), same);
});

test("quy trình vẫn được chọn đúng khi yêu cầu là chữ Telex", () => {
  assert.equal(pick("vieets baif ddawng fanpage veef tur beeps rooif leen lichj bafi lucs 8 giof sangs mai"), "dang_bai");
  assert.equal(pick("in hai mawtj teepj nafy giups tooi"), "in_tai_lieu");
  assert.equal(pick("tra luaatj xem nghij ddinhj 30 conf hieeuj luwcj khoong"), "tra_luat");
  assert.equal(pick("raf soats laij vawn banr thoong baos nghir teets soanj tuwf maaux cuar cow quan"), null);
  assert.equal(pick("hoom nay thowif tieets thees naof"), null);
});
