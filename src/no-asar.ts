// Harness chạy dưới electron.exe (ELECTRON_RUN_AS_NODE), mà fs của Electron coi tệp .asar là một thư mục và giữ nó mở cho tới khi thoát.
// Gặp ngày 26/12/2026: Harness chỉ mới xem qua thư mục của một ứng dụng Electron khác mà sau đó không ai xóa hay cập nhật được ứng dụng ấy nữa.
// Bản đóng gói của Harness không dùng asar nên tắt hẳn được. server.ts nhập tệp này đầu tiên, trước mọi lần đọc đĩa.
(process as NodeJS.Process & { noAsar?: boolean }).noAsar = true;
// Các tiến trình con cũng chạy bằng electron.exe thì đọc biến này; ứng dụng Electron của người dùng thì không.
process.env.ELECTRON_NO_ASAR = "1";
