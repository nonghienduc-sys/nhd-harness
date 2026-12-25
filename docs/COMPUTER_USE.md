# Dùng ứng dụng Windows trong code_run (0.42.1)

Computer use kiểu cổ điển chụp màn hình, gửi ảnh cho AI, AI nghĩ, bấm một cái, rồi chụp lại. Phần lớn thời gian là AI nghĩ, và mỗi cú bấm tốn một lượt đọc lại cả cuộc trò chuyện. Ở đây cửa sổ được đọc thành chữ (nhãn, giá trị ô, nút, bảng, menu), nên AI viết cả việc trong một script; mỗi lệnh tự kiểm rồi trả về những gì vừa đổi. Chỗ ứng dụng tự vẽ thì chữ được đọc từ hình ngay trên máy, không gửi ảnh cho AI.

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

## Chữ nằm trong hình

Có ứng dụng tự vẽ giao diện (trò chơi, một số ứng dụng nhắn tin, vùng vẽ trong phần mềm thiết kế): cây giao diện của Windows không kể gì ở đó. Bộ điều khiển báo những khung như vậy, rồi `w.form()`, `w.click('chữ')`, `w.waitText('chữ')`, `w.read()` đọc chữ trong hình bằng bộ nhận chữ có sẵn của Windows. AI không phải nhìn ảnh, không phải đoán tọa độ:

```js
await w.click("Duyệt đơn");            // tìm chữ ấy trong hình rồi bấm vào giữa nó: { clicked, drawn: "Duyet dan", changes }
await w.click("Sửa#2");                // nhiều chỗ giống nhau thì ghi rõ chỗ thứ mấy, tính từ trên xuống
await w.click("Tìm đơn hàng"); await w.type("Hoa"); // ô nhập do ứng dụng tự vẽ thì bấm vào rồi gõ
```

- Bộ nhận chữ của Windows chưa có tiếng Việt: chữ không dấu và chữ số đọc đúng, chữ có dấu ra chữ khác ("đơn" thành "dan"). Lúc tìm thì chữ có dấu được sai, chữ không dấu và chữ số phải đúng (`src/drawn-text.ts`). Đo trên 650 nhãn đủ màu nền và cỡ chữ: tìm đúng 95%, không bấm nhầm chỗ nào; nhãn còn lại thì báo không thấy và kể những chữ đang có trong hình.
- Mỗi hình được đọc hai lượt, cỡ thường và cỡ lớn đảo màu, rồi ghép lại. Không thấy nhãn thì đọc thêm hai cỡ khác. Lần đầu mất 0,3 đến 1,6 giây tùy cỡ cửa sổ; sau đó chỉ đọc lại phần hình vừa đổi, khoảng 0,1 giây.
- Chữ chỉ nằm giữa một câu thì không coi là nút. Cần bấm đúng chỗ đó thì ghi `'Đăng ký#1'`.
- Cổng chặn thanh toán đọc cả chữ trong hình ngay tại điểm sắp bấm, nên ghi sai tên cho một điểm cũng không bấm được nút trả tiền.
- Biểu tượng không có chữ thì vẫn dùng `w.shot()` rồi `w.click({x,y},{label})`. Ảnh kèm tọa độ của mọi chữ trong hình.

## Các lớp

| Lớp | Tệp | Việc |
| --- | --- | --- |
| Bộ điều khiển | `workers/desktop-worker.cs`, `.ps1` | Tiến trình PowerShell chạy sẵn, biên dịch C# lúc mở, tự tắt sau 10 phút rảnh. Đọc cả cửa sổ bằng một lượt UI Automation, bấm và gõ bằng mẫu điều khiển hoặc tin nhắn cửa sổ. |
| Nhận chữ trong hình | `workers/desktop-ocr.cs` | Gọi bộ nhận chữ của Windows. Chỉ được biên dịch khi lần đầu cần tới; máy không có thì mọi thứ khác vẫn chạy. |
| Dịch vụ và cổng chặn | `src/desktop-apps.ts` | Tool `desktop_look`, `desktop_act`. Mọi luật an toàn nằm ở đây, không nằm trong script. |
| Lệnh cho AI | `src/code-run-app.ts`, `src/drawn-text.ts` | `openApp`, `useApp`, `apps` và các lệnh của `w`. Tìm nhãn, điền rồi đọc lại dùng chung mã với biểu mẫu Chrome (`src/code-run-form.ts`). |

## Chạy nền

Không dùng chuột, bàn phím thật và không giành cửa sổ đang dùng. Cửa sổ mở ra nằm sau cửa sổ của người dùng; ứng dụng tự nhảy lên trước thì bị đưa về sau ngay. Người dùng đang gõ trong chính cửa sổ đó thì lệnh chờ, quá lâu thì báo `USER_ACTIVE`.

Vài ứng dụng chỉ nhận cú bấm khi chỗ bấm không bị che (nhãn, ảnh, nút trong ô bảng của WinForms, nhiều chỗ của WPF): cửa sổ được làm gần trong suốt, đưa tạm lên trong tích tắc, bấm xong trả về chỗ cũ.

Ứng dụng làm bằng trang web (Electron, WebView2) cần biết mình đang có tiêu điểm thì mới nhận chữ: có ứng dụng nhắn tin khóa hẳn chỗ soạn khi mất tiêu điểm. Trước khi gõ, bộ điều khiển báo cho riêng cửa sổ đó là nó đang có tiêu điểm; 3 giây sau lệnh cuối thì báo thôi. Bỏ bước báo thôi là ứng dụng cứ tưởng người dùng đang nhìn vào nó, tin mới đến sẽ bị tính là đã xem và không hiện thông báo.

## Mở ứng dụng

`openApp` chỉ nhận cửa sổ chắc chắn là của lần mở ấy, vì lệnh sau sẽ gõ vào đó: cửa sổ của chính tiến trình vừa chạy hay con cháu nó, đúng gói ứng dụng Microsoft Store, hoặc có tên tài liệu trên tiêu đề. Tiến trình vừa chạy đã thoát vì ứng dụng chỉ cho chạy một bản (Zalo, Word) thì mới nhận cửa sổ của bản đang có. Cửa sổ của lần mở khác hay của người dùng hiện ra cùng lúc không bao giờ được nhận; hết giờ chờ thì báo lỗi kèm những cửa sổ vừa hiện để AI tự chọn bằng `useApp`.

Màn chờ lúc khởi động (cửa sổ không viền, ứng dụng còn đang bận nạp) được bỏ qua cho tới khi cửa sổ chính hiện ra. Hết giờ chờ mà ứng dụng nặng vẫn đang bận nạp thì chờ thêm tới 40 giây.

## Cổng chặn

- Trình duyệt, ứng dụng AI, cửa sổ dòng lệnh, trình quản lý mật khẩu và chính Harness: không điều khiển được bằng đường này.
- Nút, menu, điểm trên ảnh hay phím ENTER dẫn tới thanh toán, chuyển tiền: từ chối. Ô mật khẩu, mã OTP, số thẻ: chỉ người dùng nhập.
- Chữ người dùng đang soạn dở hoặc tài liệu đang mở: không ghi đè nếu không có `replace:true`.
- Cửa sổ có từ trước: không đóng, trừ khi người dùng bảo (`asked:true`).
- Hộp chọn tệp: không nhận tệp bí mật; tệp gửi đi trong ứng dụng nhắn tin phải nằm ở Downloads hoặc Videos.
- Outlook chỉ đọc. Hai việc không cùng bấm một cửa sổ (`BUSY`).
- Sổ audit ghi tên ứng dụng và loại lệnh, không ghi chữ đã gõ.

## Giới hạn đã biết

- Trong ứng dụng tự vẽ: `w.fill` không điền được ô, phải bấm rồi gõ; nhãn một hai chữ đứng một mình như "Có" hay bị bộ nhận chữ bỏ qua; nội dung tiếng Việt đọc ra mất dấu.
- Kéo thả, vẽ tay, trò chơi: chưa hỗ trợ.
- Ứng dụng chạy bằng quyền quản trị thì Harness thường không với tới được.
