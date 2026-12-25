# Dùng ứng dụng Windows trong code_run (0.42.0)

Computer use kiểu cổ điển chụp màn hình, gửi ảnh cho AI, AI nghĩ, bấm một cái, rồi chụp lại. Phần lớn thời gian là AI nghĩ, và mỗi cú bấm tốn một lượt đọc lại cả cuộc trò chuyện. Ở đây cửa sổ được đọc thành chữ (nhãn, giá trị ô, nút, bảng, menu), nên AI viết cả việc trong một script; mỗi lệnh tự kiểm rồi trả về những gì vừa đổi. Ảnh chỉ dùng cho chỗ ứng dụng tự vẽ.

```js
const w = await openApp("D:/x/app.exe", { args: "..." }); // hoặc openApp("Calculator"), openApp("D:/a.docx"), useApp("chữ trên tiêu đề")
await w.form();                                           // cả cửa sổ là chữ: ô, nút, thẻ, menu, bảng, danh sách
await w.fill({ "Tên khách": "Chị Mai", "Ngày giao": "20/01/2027", "Có lắp đặt": true }); // điền rồi đọc lại hết
await w.click("Thêm đơn");                                // { clicked, changes: ["DH3 | Chị Mai | ..."], dialog? }
await w.click("Anh Nam"); await w.click("Xóa dòng chọn", { confirm: "Anh Nam" }); // bấm luôn Yes của câu hỏi, chỉ khi câu hỏi có chữ "Anh Nam"
await w.click("Tệp > Lưu ra tệp..."); await w.choose("D:/x/don.txt");
await w.table();                                          // { columns, rows, total }
```

`help('openApp')` liệt kê các lệnh còn lại (`keys`, `type`, `read`, `waitText`, `waitGone`, `scroll`, `shot`, `close`).

`w.fill`, `w.click` và `w.keys` tự chờ cửa sổ yên rồi mới trả về, nên không cần `wait()` hay `w.form()` sau mỗi lệnh: cả việc nằm trong một script, cuối script trả về bằng chứng (`w.table()`, `changes`). Nhiều cửa sổ cùng khớp thì `useApp` lấy cái mà chính việc này mở sau cùng; trùng tên hẳn thì chọn bằng mã: `apps()` rồi `useApp(id)`.

## Các lớp

| Lớp | Tệp | Việc |
| --- | --- | --- |
| Bộ điều khiển | `workers/desktop-worker.cs`, `.ps1` | Tiến trình PowerShell chạy sẵn, biên dịch C# lúc mở, tự tắt sau 10 phút rảnh. Đọc cả cửa sổ bằng một lượt UI Automation, bấm và gõ bằng mẫu điều khiển hoặc tin nhắn cửa sổ. |
| Dịch vụ và cổng chặn | `src/desktop-apps.ts` | Tool `desktop_look`, `desktop_act`. Mọi luật an toàn nằm ở đây, không nằm trong script. |
| Lệnh cho AI | `src/code-run-app.ts` | `openApp`, `useApp`, `apps` và các lệnh của `w`. Tìm nhãn, điền rồi đọc lại dùng chung mã với biểu mẫu Chrome (`src/code-run-form.ts`). |

## Chạy nền

Không dùng chuột, bàn phím thật và không giành cửa sổ đang dùng. Cửa sổ mở ra nằm sau cửa sổ của người dùng; ứng dụng tự nhảy lên trước thì bị đưa về sau ngay. Người dùng đang gõ trong chính cửa sổ đó thì lệnh chờ, quá lâu thì báo `USER_ACTIVE`.

Vài ứng dụng chỉ nhận cú bấm khi chỗ bấm không bị che (nhãn, ảnh, nút trong ô bảng của WinForms, nhiều chỗ của WPF): cửa sổ được làm gần trong suốt, đưa tạm lên trong tích tắc, bấm xong trả về chỗ cũ.

Ứng dụng làm bằng trang web (Electron, WebView2) cần biết mình đang có tiêu điểm thì mới nhận chữ: có ứng dụng nhắn tin khóa hẳn chỗ soạn khi mất tiêu điểm. Trước khi gõ, bộ điều khiển báo cho riêng cửa sổ đó là nó đang có tiêu điểm; 3 giây sau lệnh cuối thì báo thôi. Bỏ bước báo thôi là ứng dụng cứ tưởng người dùng đang nhìn vào nó, tin mới đến sẽ bị tính là đã xem và không hiện thông báo.

## Cổng chặn

- Trình duyệt, ứng dụng AI, cửa sổ dòng lệnh, trình quản lý mật khẩu và chính Harness: không điều khiển được bằng đường này.
- Nút, menu, điểm trên ảnh hay phím ENTER dẫn tới thanh toán, chuyển tiền: từ chối. Ô mật khẩu, mã OTP, số thẻ: chỉ người dùng nhập.
- Chữ người dùng đang soạn dở hoặc tài liệu đang mở: không ghi đè nếu không có `replace:true`.
- Cửa sổ có từ trước: không đóng, trừ khi người dùng bảo (`asked:true`).
- Hộp chọn tệp: không nhận tệp bí mật; tệp gửi đi trong ứng dụng nhắn tin phải nằm ở Downloads hoặc Videos.
- Outlook chỉ đọc. Hai việc không cùng bấm một cửa sổ (`BUSY`).
- Sổ audit ghi tên ứng dụng và loại lệnh, không ghi chữ đã gõ.

## Giới hạn đã biết

- Ứng dụng tự vẽ toàn bộ (không có cây UI Automation) chỉ dùng được bằng `w.shot()` rồi `w.click({x,y},{label})`.
- Kéo thả, vẽ tay, trò chơi: chưa hỗ trợ.
- Ứng dụng chạy bằng quyền quản trị thì Harness thường không với tới được.
