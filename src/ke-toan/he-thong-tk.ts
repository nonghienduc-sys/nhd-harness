// 0.31.0: Hệ thống tài khoản kế toán hợp tác xã theo Phụ lục I, Thông tư 71/2024/TT-BTC (07/10/2024),
// áp dụng từ năm tài chính bắt đầu 01/01/2025, thay Thông tư 24/2017/TT-BTC.
// Nguồn đối chiếu: luatvietnam.vn (văn bản), amis.misa.vn (danh mục). Hai nguồn trùng khớp; chưa soát với PDF gốc.
// tinh_chat: N = dư Nợ, C = dư Có, L = lưỡng tính, K = không có số dư cuối kỳ (kết chuyển).
// Tính chất số dư theo thông lệ chế độ kế toán; văn bản chỉ nói rõ cho TK 131.

export type TinhChat = "N" | "C" | "L" | "K";
export type TaiKhoan = { so: string; ten: string; cap: number; cha?: string; tinh_chat: TinhChat; ngoai_bang?: boolean };

export const NGUON_HE_THONG_TK = {
  van_ban: "Thông tư 71/2024/TT-BTC, Phụ lục I",
  ngay_ban_hanh: "2024-10-07",
  ap_dung: "Năm tài chính bắt đầu từ 01/01/2025; thay Thông tư 24/2017/TT-BTC",
  nguon: [
    "https://luatvietnam.vn/tai-chinh/thong-tu-71-2024-tt-btc-cua-bo-tai-chinh-huong-dan-che-do-ke-toan-hop-tac-xa-lien-hiep-hop-tac-xa-368386-d1.html",
    "https://amis.misa.vn/224079/he-thong-tai-khoan-ke-toan-hop-tac-xa/",
  ],
  ghi_chu: "Danh mục đối chiếu hai nguồn, chưa soát với PDF gốc. Tính chất số dư theo thông lệ.",
};

// [số, tên, tính chất, ...TK cấp 2 dạng "số|tên"]
const CAP1: Array<[string, string, TinhChat, ...string[]]> = [
  ["111", "Tiền mặt", "N", "1111|Tiền Việt Nam", "1112|Ngoại tệ"],
  ["112", "Tiền gửi Ngân hàng", "N", "1121|Tiền Việt Nam", "1122|Ngoại tệ"],
  ["121", "Đầu tư tài chính", "N", "1211|Tiền gửi có kỳ hạn", "1218|Đầu tư tài chính khác"],
  ["131", "Phải thu của khách hàng", "L"],
  ["132", "Phải thu của hoạt động cho vay nội bộ", "N", "1321|Phải thu hoạt động cho vay nội bộ", "1322|Phải thu hoạt động cho vay nội bộ khác"],
  ["133", "Thuế GTGT được khấu trừ", "N", "1331|Thuế GTGT được khấu trừ của hàng hóa, dịch vụ", "1332|Thuế GTGT được khấu trừ của TSCĐ"],
  ["136", "Phải thu giữa các đơn vị nội bộ trong HTX", "L", "1361|Vốn kinh doanh ở đơn vị trực thuộc", "1368|Phải thu khác giữa các đơn vị nội bộ"],
  ["138", "Phải thu khác", "L"],
  ["141", "Tạm ứng", "N"],
  ["151", "Hàng mua đang đi đường", "N"],
  ["152", "Vật liệu, dụng cụ", "N"],
  ["154", "Chi phí sản xuất, kinh doanh dở dang", "N"],
  ["156", "Thành phẩm, hàng hóa", "N"],
  ["157", "Hàng gửi đi bán", "N"],
  ["211", "Tài sản cố định", "N", "2111|TSCĐ hữu hình", "2113|TSCĐ vô hình", "2114|TSCĐ thuê tài chính", "2117|Bất động sản đầu tư"],
  ["212", "Tài sản chung không chia", "N"],
  ["214", "Hao mòn tài sản cố định", "C", "2141|Hao mòn TSCĐ hữu hình", "2142|Hao mòn tài sản chung không chia", "2143|Hao mòn TSCĐ vô hình", "2144|Hao mòn TSCĐ thuê tài chính", "2147|Hao mòn bất động sản đầu tư"],
  ["229", "Dự phòng tổn thất tài sản", "C"],
  ["242", "Tài sản khác", "N", "2421|Chi phí chờ phân bổ", "2422|Xây dựng cơ bản dở dang"],
  ["331", "Phải trả cho người bán", "L"],
  ["332", "Phải trả của hoạt động tín dụng nội bộ", "C", "3321|Phải trả từ hoạt động đi vay của thành viên", "3322|Phải trả hoạt động tín dụng nội bộ khác"],
  ["333", "Thuế và các khoản phải nộp nhà nước", "L", "3331|Thuế giá trị gia tăng phải nộp", "3334|Thuế thu nhập doanh nghiệp", "3338|Thuế khác, phí, lệ phí và các khoản khác phải nộp Nhà nước"],
  ["334", "Phải trả người lao động", "C"],
  ["335", "Các khoản phải nộp theo lương", "C"],
  ["336", "Phải trả giữa các đơn vị nội bộ trong HTX", "L", "3361|Phải trả nội bộ về vốn kinh doanh", "3368|Phải trả khác giữa các đơn vị nội bộ"],
  ["338", "Phải trả khác", "L"],
  ["341", "Phải trả nợ vay", "C"],
  ["342", "Khoản hỗ trợ của Nhà nước phải hoàn lại", "C"],
  ["353", "Quỹ khen thưởng phúc lợi", "C", "3531|Quỹ khen thưởng", "3532|Quỹ phúc lợi", "3533|Quỹ phúc lợi đã hình thành TSCĐ"],
  ["411", "Vốn đầu tư của chủ sở hữu", "C", "4111|Vốn góp của thành viên", "4118|Vốn khác"],
  ["418", "Các quỹ thuộc vốn chủ sở hữu", "C"],
  ["421", "Lợi nhuận sau thuế chưa phân phối", "L", "4211|Lợi nhuận sau thuế chưa phân phối của giao dịch bên ngoài", "4212|Lợi nhuận sau thuế chưa phân phối của giao dịch nội bộ"],
  ["442", "Quỹ chung không chia của HTX", "C", "4421|Quỹ chung không chia", "4422|Nguồn hình thành tài sản chung không chia"],
  ["511", "Doanh thu từ giao dịch bên ngoài", "K", "5111|Doanh thu bán hàng hóa", "5112|Doanh thu bán sản phẩm", "5113|Doanh thu cung cấp dịch vụ", "5118|Doanh thu khác"],
  ["512", "Doanh thu từ giao dịch nội bộ", "K", "5121|Doanh thu bán sản phẩm, vật tư", "5122|Doanh thu cung cấp dịch vụ", "5123|Doanh thu hoạt động cho vay nội bộ", "5128|Doanh thu khác"],
  ["521", "Các khoản giảm trừ doanh thu", "K"],
  ["558", "Thu nhập khác", "K"],
  ["611", "Giá vốn hàng bán của giao dịch bên ngoài", "K", "6111|Giá vốn hàng hóa", "6112|Giá vốn sản phẩm", "6113|Giá vốn cung cấp dịch vụ", "6118|Giá vốn khác"],
  ["612", "Chi phí của giao dịch nội bộ", "K", "6121|Giá vốn sản phẩm, vật tư", "6122|Giá vốn cung cấp dịch vụ", "6123|Chi phí hoạt động cho vay nội bộ", "6128|Chi phí khác"],
  ["642", "Chi phí quản lý kinh doanh", "K"],
  ["658", "Chi phí khác", "K"],
  ["659", "Chi phí thuế thu nhập doanh nghiệp", "K"],
  ["911", "Xác định kết quả kinh doanh", "K", "9111|Xác định kết quả kinh doanh từ giao dịch bên ngoài", "9112|Xác định kết quả kinh doanh từ giao dịch nội bộ"],
];

const NGOAI_BANG: Array<[string, string]> = [
  ["001", "Tài sản thuê ngoài"],
  ["002", "Vật tư, hàng hóa, TSCĐ nhận giữ hộ, nhận gia công"],
  ["003", "Hàng hóa nhận bán hộ, nhận ký gửi"],
  ["004", "Nợ khó đòi đã xử lý"],
  ["005", "Công cụ dụng cụ lâu bền đang sử dụng"],
  ["006", "Tài sản đảm bảo khoản vay"],
  ["007", "Ngoại tệ các loại"],
  ["008", "Lãi cho vay quá hạn khó có khả năng thu được"],
];

export const HE_THONG_TK_TT71: TaiKhoan[] = [
  ...CAP1.flatMap(([so, ten, tinh_chat, ...con]) => [
    { so, ten, cap: 1, tinh_chat },
    ...con.map((item) => { const [s, t] = item.split("|"); return { so: s, ten: t, cap: 2, cha: so, tinh_chat }; }),
  ]),
  ...NGOAI_BANG.map(([so, ten]) => ({ so, ten, cap: 1, tinh_chat: "N" as TinhChat, ngoai_bang: true })),
];

/** TK cấp 1 của một số hiệu bất kỳ (cấp 2, cấp 3 HTX tự mở). */
export function tkCap1(so: string): string {
  return so.slice(0, 3);
}
