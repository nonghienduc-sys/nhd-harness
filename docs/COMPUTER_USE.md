# Dùng ứng dụng Windows trong code_run (0.42.8)

Computer use kiểu cổ điển chụp màn hình, gửi ảnh cho AI, AI nghĩ, bấm một cái, rồi chụp lại. Phần lớn thời gian là AI nghĩ, và mỗi cú bấm tốn một lượt đọc lại cả cuộc trò chuyện. Ở đây cửa sổ được đọc thành chữ (nhãn, giá trị ô, nút, bảng, menu), nên AI viết cả việc trong một script; mỗi lệnh tự kiểm rồi trả về những gì vừa đổi. Chỗ ứng dụng tự vẽ thì chữ được đọc từ hình ngay trên máy, không gửi ảnh cho AI.

```js
const w = await openApp("D:/x/app.exe", { args: "..." }); // hoặc openApp("Calculator"), openApp("D:/a.docx"), useApp("chữ trên tiêu đề")
await w.form();                                           // cả cửa sổ là chữ: ô, nút, thẻ, menu, bảng, danh sách
await w.fill({ "Tên khách": "Chị Mai", "Ngày giao": "20/01/2027", "Có lắp đặt": true }); // điền rồi đọc lại hết
await w.click("Thêm đơn");                                // { clicked, changes: ["DH3 | Chị Mai | ..."], dialog? }
await w.click("Anh Nam"); await w.click("Xóa dòng chọn", { confirm: "Anh Nam" }); // bấm luôn Yes của câu hỏi, chỉ khi câu hỏi có chữ "Anh Nam"
await w.click("Tệp > Lưu ra tệp..."); await w.choose("D:/x/don.txt");
await w.table();                                          // { columns, rows, total }: 200 dòng đầu, w.table({ rows: 3000 }) lấy nhiều hơn
```

`help('openApp')` liệt kê các lệnh còn lại (`keys`, `type`, `read`, `waitText`, `waitGone`, `scroll`, `shot`, `show`, `close`).

`w.fill`, `w.click` và `w.keys` tự chờ cửa sổ yên rồi mới trả về, nên không cần `wait()` hay `w.form()` sau mỗi lệnh: cả việc nằm trong một script, cuối script trả về bằng chứng (`w.table()`, `changes`). Nhiều cửa sổ cùng khớp thì `useApp` lấy cái mà chính việc này mở sau cùng; trùng tên hẳn thì chọn bằng mã: `apps()` rồi `useApp(id)`. Phần mềm vừa được mở bằng một lệnh thì cửa sổ chưa có ngay: `useApp('tiêu đề', {ms: 15000})` chờ nó.

Việc hay lặp lại thì lưu script vừa chạy đạt thành một lệnh, khỏi gõ lại mã:

```js
await scripts.save("nhap_don", { ghi_chu: "Nhập một đơn. Trả về tổng cộng.", tham_so: { khach: "Chị Mai", ngay: "20/01/2027", lap_dat: true } });
// lần sau, trong một cuộc trò chuyện khác:
await scripts.list("đơn");                                // [{ name, goi: 'scripts.nhap_don({"khach":"Chị Mai",…})', notes }]
await scripts.nhap_don({ khach: "Anh Long", ngay: "05/02/2027", lap_dat: false });
```

`tham_so` là những giá trị viết thẳng trong script mà lần sau sẽ khác. Chữ thì được thay ở mọi chỗ; số, `true`, `false` thì tìm theo nhãn đứng trước (`'Có lắp đặt': true` là `lap_dat`). `openApp` trong lệnh ấy dùng luôn cửa sổ mà việc này đã mở để xem, nếu chưa ai bấm hay gõ gì vào đó và tệp của nó chưa đổi; cần thêm một cửa sổ nữa thì `openApp(…, { fresh: true })`.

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

## Excel và Word

Trên cửa sổ Excel chỉ có những ô đang hiện, và ghi vào ô qua UI Automation là lỗi câm: Excel báo xong, đọc lại cũng thấy số mới, mà bảng tính không đổi, tệp lưu ra không có. Vì vậy với Excel và Word bộ điều khiển lấy mô hình đối tượng của chính ứng dụng từ mã cửa sổ (`AccessibleObjectFromWindow`), nên luôn đúng tài liệu ấy và vẫn chạy ở nền:

```js
const x = await openApp("D:/kho/so_kho.xlsx");
await x.table("Bảng giá");                                  // cả trang tính, kể cả dòng chưa cuộn tới: { sheet, columns: ["#","A","B"], rows }
await x.fill({ B2: 3, D5: "=SUM(D2:D4)", "'Bảng giá'!C3": "05/12/2026", A7: [["Ghế", 4], ["Sofa", 1]] }); // ghi, đọc lại, trả nội dung cũ trong was
await x.click("A1:D1"); await x.click("Font > Bold"); await x.keys("CTRL+S");
const d = await openApp("D:/kho/bao_gia.docx");
await d.read(); await d.edit([{ old: "khách hàng", new: "chị Mai" }]); // đúng một chỗ khớp, giữ định dạng
```

- Ghi kiểu này làm Excel xóa danh sách Hoàn tác, nên nội dung cũ luôn được trả về trong `was`.
- Excel tự đọc chữ theo kiểu Mỹ nên bộ điều khiển đổi trước khi ghi: `05/12/2026`, `5-12-26`, `2026-12-05` là ngày 5 tháng 12; `15.000.000`, `1.500,5`, `1,5` là số; `0012345` giữ số 0 đầu; chữ bắt đầu bằng `-`, `+`, `@` không thành công thức. Chữ nào ghi xong mà Excel vẫn hiểu thành thứ khác (`1/2` thành 2 tháng 1, `1E5` thành 100000, `MAR1` thành ngày) thì ghi lại đúng chữ đã giao. `500.000` đọc được hai kiểu nên báo `NUMBER` và chưa ghi gì: ghi bằng số.
- Ô đang để kiểu chữ (`@`) thì giữ nguyên từng chữ, công thức ghi vào đó vẫn được tính. Ngày ghi vào ô để kiểu số thì đổi kiểu ô; ô đang hiện ngày kiểu Mỹ thì kết quả nói rõ cả hai: `05/01/2027 (ô hiện 1/5/2027)`.
- Xong mỗi lệnh thì buông hết đối tượng của Excel, Word (`Office.Free`). Còn giữ dù chỉ một cái thì cửa sổ đóng rồi mà tiến trình vẫn nằm lại không cửa sổ, và lần mở tệp sau, kể cả do người dùng bấm, phải chờ gần 40 giây.
- Khối ô đang có nội dung: cần `{replace:true}`. Công thức lỗi, ô bị khóa, sai tên trang: báo đúng ô và chưa ghi gì, hoặc kể ô nào đang sai.
- Công thức gọi chương trình khác (`=cmd|...`) bị chặn.
- Tệp tải từ mạng về mở ở chế độ chỉ xem (Protected View): đọc được, muốn sửa thì `w.click('Enable Editing')`. Office đóng cửa sổ ấy và mở cửa sổ khác; `w` tự đi tiếp với cửa sổ mới của đúng tài liệu đó.
- Người dùng đang gõ dở một ô hay đang mở hộp thoại thì Excel từ chối mọi lời gọi: lệnh chờ 4 giây rồi báo `BUSY`.
- Chỉ sửa nội dung tệp, không cần nhìn trên màn hình thì `office_read`, `excel_ghi`, Python vẫn nhanh hơn. Đường này dành cho tài liệu đang mở sẵn, hoặc việc cần chính Excel, Word tính lại.

## Các lớp

| Lớp | Tệp | Việc |
| --- | --- | --- |
| Bộ điều khiển | `workers/desktop-worker.cs`, `.ps1` | Tiến trình PowerShell chạy sẵn, biên dịch C# lúc mở, tự tắt sau 10 phút rảnh. Đọc cả cửa sổ bằng một lượt UI Automation, bấm và gõ bằng mẫu điều khiển hoặc tin nhắn cửa sổ. |
| Nhận chữ trong hình | `workers/desktop-ocr.cs` | Gọi bộ nhận chữ của Windows. Chỉ được biên dịch khi lần đầu cần tới; máy không có thì mọi thứ khác vẫn chạy. |
| Dịch vụ và cổng chặn | `src/desktop-apps.ts` | Tool `desktop_look`, `desktop_act`. Mọi luật an toàn nằm ở đây, không nằm trong script. |
| Lệnh cho AI | `src/code-run-app.ts`, `src/drawn-text.ts` | `openApp`, `useApp`, `apps` và các lệnh của `w`. Tìm nhãn, điền rồi đọc lại dùng chung mã với biểu mẫu Chrome (`src/code-run-form.ts`). |

## Chạy nền

Không dùng chuột, bàn phím thật và không giành cửa sổ đang dùng. Cửa sổ mở ra nằm sau cửa sổ của người dùng; ứng dụng tự nhảy lên trước thì bị đưa về sau ngay. Người dùng đang gõ trong chính cửa sổ đó thì lệnh chờ, quá lâu thì báo `USER_ACTIVE`.

Người dùng bảo mở cho họ xem ("mở Zalo lên") thì gọi `w.show()`: cửa sổ ra trước mọi cửa sổ thường, đang thu nhỏ thì mở ra, còn chỗ họ đang gõ vẫn giữ nguyên. Nó đếm 64 điểm của cửa sổ xem người dùng thấy bao nhiêu rồi mới trả `{shown: true}`; bị một cửa sổ luôn nằm trên cùng che, nằm ngoài màn hình hay ở màn hình ảo khác thì trả thêm `seen` và `why`.

Vài ứng dụng chỉ nhận cú bấm khi chỗ bấm không bị che (nhãn, ảnh, nút trong ô bảng của WinForms, nhiều chỗ của WPF): cửa sổ được làm gần trong suốt, đưa tạm lên trong tích tắc, bấm xong trả về chỗ cũ.

Ứng dụng Electron (Zalo, Discord, Figma) bị che kín vẫn dựng trang như thường, nên được đọc và bấm ngay ở chỗ nó đang nằm. Bộ điều khiển nhận ra chúng nhờ tệp khởi động V8 cạnh tệp chạy (`v8_context_snapshot.bin`, chữ `-electron` sau số đời).

Riêng nấc lăn chuột thì không gửi thẳng vào chỗ bị che được. Trước khi nhận, Chromium hỏi Windows cửa sổ nào đang nằm ở điểm ấy ([mouse_wheel_util.cc](https://github.com/chromium/chromium/blob/main/ui/base/win/mouse_wheel_util.cc)): là cửa sổ của ứng dụng khác thì nó vứt nấc lăn đi mà không báo gì. Cửa sổ đang mở ra ở dạng trong suốt cũng bị tính là không có ở đó, vì chuột đi xuyên qua nó. Vì vậy cuộn theo tọa độ thì bộ điều khiển đi từ thứ nằm trên cùng ở điểm ấy ra ngoài, tìm khung cuộn đầu tiên còn đường theo hướng cần cuộn, rồi đặt thẳng chỗ cuộn của nó. Khung bé bằng một dòng chữ hay chỉ thừa vài điểm ảnh là khung để cắt chữ, không tính. Chỗ không có khung nào mà chỉ nghe nấc lăn (bản đồ, bảng vẽ) thì chờ chuột của người dùng nằm yên 0,6 giây, cho cửa sổ nằm trên cùng, trong suốt mà chuột chạm được, vừa đủ để trang nhận nấc lăn.

Thu nhỏ thì trang ngừng dựng, hoặc chỗ đứng của các nút không còn đúng. Trong lúc làm việc, cửa sổ ấy được mở ra ở dạng trong suốt, đặt trên cùng, chuột đi xuyên qua và không nhận tiêu điểm; ba giây sau lệnh cuối thì thu nhỏ lại như cũ. Ứng dụng Chromium khác, như loại làm bằng CEF, có thể ngừng dựng trang cả khi bị che: cũng được nâng lên theo cách ấy rồi trả về chỗ cũ. Ứng dụng thường đang thu nhỏ thì được mở ra ở dưới cùng và thu nhỏ lại sau một phút không dùng. Người dùng tự mở cửa sổ đó giữa chừng thì nó hiện ngay và để yên.

Mở ra rồi còn phải biết trang đã sẵn sàng chưa. Dấu hiệu thường dùng là cửa sổ con `Chrome_RenderWidgetHostHWND` hiện lại. Zalo tắt chế độ tiết kiệm khi chạy nền (`backgroundThrottling: false`), và với loại ấy cửa sổ con đã ẩn một lần là không bao giờ hiện lại dù trang vẫn chạy: chờ nó thì mỗi lệnh mất thêm 2,4 giây. Phân biệt bằng một điều nhìn thấy được: đang thu nhỏ mà cửa sổ con ấy vẫn còn trong cửa sổ thì trang chưa hề ngủ, khỏi chờ. Ứng dụng lạ nào đã một lần chờ hết mức mà không thấy thì từ sau chỉ chờ chừng 0,2 giây. Electron đời 43 thì Windows vẫn đọc được trang khi cửa sổ con ấy ẩn; đời 37 trở về trước thì không, nên bộ điều khiển cho nó hiện lại, đúng như ở một cửa sổ vừa mở.

Cửa sổ mang một độ mờ chung (`SetLayeredWindowAttributes`) cũng mượn được, xong thì trả đúng số cũ. Zalo mang kiểu ấy từ lần đầu hiện lại từ khay hay sau khi máy mở khóa: mỗi lần hiện ra nó để độ mờ 0 rồi 0,1 giây sau đặt lại 255. Đúng lúc đang mượn mà ứng dụng làm vậy thì cửa sổ sẽ lóe ra trước mặt người dùng, còn trả lại số 0 thì nó biến mất hẳn. Vì vậy trong lúc mượn, một luồng riêng xem lại độ mờ khoảng 60 lần mỗi giây, giữ cửa sổ trong suốt và nhớ số sau cùng ứng dụng muốn để trả. Cửa sổ tự vẽ độ trong suốt cho từng điểm (`UpdateLayeredWindow`) thì không mượn được: đọc cái đang có, không đứng chờ.

Hình dạng cũ được ghi ngay trên cửa sổ (thuộc tính `NhdEx`, `NhdAt`, `NhdFade`, `NhdSmall`, `NhdAwake`) kèm mã tiến trình đang mượn, và có một tệp `nhd-cua-so-<mã>.txt` trong thư mục tạm. Bộ điều khiển bị tắt ngang thì bộ chạy sau đọc lại các dấu ấy và trả cửa sổ về đúng như cũ, trong khoảng một giây. Thiếu bước này, một cửa sổ có thể kẹt lại trong suốt: bấm vào thanh tác vụ mà không thấy gì.

Ứng dụng làm bằng trang web cũng cần biết mình đang có tiêu điểm thì mới nhận chữ: có ứng dụng nhắn tin khóa hẳn chỗ soạn khi mất tiêu điểm. Trước khi gõ, bộ điều khiển báo cho riêng cửa sổ đó là nó đang có tiêu điểm; 3 giây sau lệnh cuối thì báo thôi. Bỏ bước báo thôi là ứng dụng cứ tưởng người dùng đang nhìn vào nó, tin mới đến sẽ bị tính là đã xem và không hiện thông báo.

Báo thôi phải là thật. Mỗi luồng giao diện của Windows giữ một "cửa sổ đang hoạt động" riêng, kể cả khi ứng dụng nằm ở nền, và gõ vào cửa sổ nào là luồng ấy nhận cửa sổ đó. Còn để vậy mà cửa sổ bị thu nhỏ thì `ShowWindow(SW_SHOWNOACTIVATE)` lần sau vẫn đưa nó lên trước mặt người dùng. `SetActiveWindow(NULL)` không có tác dụng, nên `Win.Calm` nối vào luồng ấy, trao trạng thái cho một cửa sổ ẩn của bộ điều khiển rồi tách ra. Mọi lần mở một cửa sổ đang thu nhỏ đều làm bước này trước.

Chữ cũng đi bằng tin nhắn cửa sổ, nên ứng dụng nhận xong lúc nào là tùy nó. Bộ điều khiển theo dõi mức dùng CPU của cả nhóm tiến trình thuộc ứng dụng: còn bận thì chờ, đã nghỉ mà ô chưa đúng thì mới gõ lại. Trong ô soạn tin, xuống dòng là Shift+Enter; Zalo dựng lại cả khung soạn sau mỗi lần xuống dòng và bỏ mọi chữ gõ trong khoảng 0,15 giây ấy, nên bộ điều khiển đợi khung thay thế (cùng mã, nằm chồng lên chỗ cũ) có con trỏ rồi mới gõ dòng tiếp theo. Đọc lại mà thiếu chữ thì gõ lại cả tin, đợi mỗi chỗ xuống dòng tới 2,5 giây, tối đa ba lần. Riêng khi dòng đầu đã vào ô rồi biến mất thì dừng và báo `UNSURE`: có ứng dụng coi xuống dòng là gửi, gõ lại sẽ gửi hai lần. Ô đang giữ sẵn đúng từng dòng cần điền thì không gõ lại.

Phím tắt đi bằng tin nhắn cửa sổ, còn trạng thái Ctrl, Shift, Alt đi bằng bảng phím của luồng ứng dụng. Ứng dụng bận lấy phím chậm, nên các phím ấy được giữ tới khi một dấu mốc gửi sau phím đã được ứng dụng xử lý. `w.keys('CTRL+S')` trong Excel, Word còn đọc lại xem tài liệu đã lưu chưa (`saved`).

## Danh sách dài

Ứng dụng WPF, Electron và trang web thường chỉ dựng những dòng gần chỗ đang xem, nên cây giao diện không hề nói tới các dòng còn lại. `w.table()` cuộn về đầu bằng `ScrollPattern`, đi từng trang chưa tới một khung nhìn để hai lần đọc luôn có dòng chung, nối ở đúng chỗ chung ấy, rồi trả danh sách về vị trí cũ. Chỗ khớp phải gần với quãng vừa cuộn, vì danh sách có thể lặp lại. Chỉ những dòng đang hiện được dùng để nối: WPF giữ lại vài khung dòng cũ mang chữ cũ sau khi nhảy xa.

Đủ thì kết quả có `total`. Không chắc thì có `incomplete` kèm lý do (chỉ xin N dòng đầu, có thể sót hoặc lặp sau dòng nào, quá 60 giây). Bộ thử `test/v0424-danh-sach-dai.test.mjs` dựng 500 danh sách ngẫu nhiên (dòng cao thấp, dòng trùng nhau, ứng dụng vẽ trễ) và chỉ chấp nhận hai kết quả: đúng hết, hoặc có nói là chưa đủ.

WinForms và Win32 kể đủ mọi dòng và tự nói có bao nhiêu dòng, khỏi cuộn, nhưng mỗi dòng ba cột mất khoảng 5 ms. Danh sách quá 120 dòng thì `w.form()` chỉ đọc những dòng đang hiện, còn `w.table()` đọc từng dòng tới đủ số cần lấy; `total` vẫn là số dòng thật.

Danh sách trên trang web thì khác: trang kể đúng chỗ đứng của từng dòng, kể cả những dòng nó dựng sẵn ngoài khung nhìn. Mỗi dòng vì vậy được nhận ra theo chỗ của nó trong cả danh sách, chữ chỉ để kiểm lại, và mỗi lần cuộn đi được xa hơn một khung nhìn (`rulerOf`, `wholeWeb` trong `src/code-run-app.ts`). Chỗ nào còn trống là biết ngay ở đó có dòng chưa dựng. Tìm một dòng trong bảng đã xếp theo một cột thì nhảy vào giữa, bỏ đi một nửa. `test/v0425-danh-sach-web.test.mjs` dựng các kiểu hay gặp: khung chỉ ôm vừa những dòng đang dựng, chiều cao đoán trước rồi đo lại sau, tải thêm khi cuộn tới cuối, giữ lại dòng đang chọn dù nó đã khuất rất xa.

## Cửa sổ chứa trang web

Phần mềm quản lý tự viết hay là một trang web đặt trong một cửa sổ Windows thường (pywebview, WebView2, CEF). Người dùng thấy nút, ô chọn, bảng; Windows thì chỉ thấy những khối trơn, vì người viết trang tự vẽ lấy. Các lệnh vẫn như với ứng dụng thường:

```js
await w.fill({ "Người nộp": "Chị Mai", "Loại": "Đặt cọc", "Đã thu đủ": true }); // ô chọn và công tắc do trang tự làm cũng điền như ô thật
await w.click("PT0002 > Xóa", { confirm: "PT0002" });     // nút trong đúng dòng ấy; hộp hỏi của trình duyệt cũng là hộp thoại
await w.click("Ván HDF 12 ly > Chi tiết");                // nút của đúng thẻ ấy
await w.fill({ "Bàn ăn 6 ghế > Số lượng": 3 });           // ô nằm trong dòng của bảng
await w.table("Số phiếu");                                // nhiều bảng thì gọi bằng tên một cột
```

- Nút, ô thuộc về chữ nào thì chung với chữ ấy cái khung nhỏ nhất. Thẻ hàng nằm phẳng, không có khung riêng trong cây giao diện, thì so theo chỗ đứng. Không chắc thì không bấm mà kể những nút ở gần: bấm nhầm Xóa là mất một dòng khác.
- Khung chứa trang khai là để chuột đi xuyên qua, nên phải tự tìm ra cửa sổ `Chrome_WidgetWin_1` bên trong rồi gửi cú bấm tới đó. Gửi tới cửa sổ ngoài thì không có gì xảy ra mà cũng không báo lỗi.
- Chromium chỉ dựng cây giao diện khi có người hỏi, và dựng thành nhiều đợt: chữ và ô trước, khối bấm được và lời nhắc sau đó khoảng một phần tư giây. Lần nhìn đầu chờ tới khi số ấy đứng yên.
- Sau một cú bấm, cây giao diện đổi theo từng đợt: đợt đầu khoảng 200 ms, rồi cứ 160 ms một lần. Hiệu ứng trượt (`transform`) thì chỉ báo một lần khi đã xong, khoảng 560 ms; trước đó mọi tọa độ đều là chỗ cũ. Vì vậy cú bấm chuột chờ đủ 600 ms kể từ thao tác trước, còn `w.form()`, `w.table()` ngay sau một thao tác chờ 650 ms. Lần đọc cũ hơn 0,3 giây không được dùng lại, để script chờ trang trả lời rồi đọc thì thấy đúng trang lúc ấy.
- `ScrollIntoView` trên trang cuộn từ từ (`scroll-behavior: smooth`) mất hơn 1 giây mới báo đúng chỗ. Đặt thẳng phần trăm cuộn của từng khung (`SetScrollPercent`) thì xong ngay, nên đây là cách dùng trước. Trang chỉ báo chỗ mới mỗi 500 ms một lần khi không vẽ lại gì.
- Danh sách dùng lại khối cũ cho dòng mới: đưa một dòng vào khung nhìn xong thì đọc lại chữ của nó trước khi bấm, đã khác thì báo `STALE`.
- Thứ nằm ngoài khung nhìn chia làm hai: cuộn trang là thấy (`far`) thì đọc và bấm như thường; trang đang giấu (ngăn nằm ngoài lề, phần gập lại) thì `w.form()` ghi `(hidden)`, và bấm chuột vào đó bị từ chối vì chỗ ấy đang là của thứ khác.
- Hộp thoại của trang (`aria-modal`) mở ra thì chỉ phần trong hộp được xét. Hộp của `confirm`, `alert` nằm ngoài trang và khi nó mở thì cả trang biến mất khỏi cây.
- Lời nhắc vẽ bằng CSS (`:empty::before`) nằm lẫn trong chữ của ô soạn. Chromium ghi nó là `readonly` trong khi ô thì gõ được, nhưng một thẻ `contenteditable="false"` như "@Người nhận" cũng ghi đúng như vậy. Muốn biết chắc thì chọn hết ô (`TextRange.Select`) rồi đọc vùng chọn sau khoảng 30 ms: lời nhắc không chọn được, thẻ nhắc tên thì có. Phép thử này chỉ chạy ngay trước khi ghi đè một ô như thế.
- Mục đang chọn (thẻ, mục menu, xã trong tờ khai) thường chỉ khác các mục kia ở màu nền, ở tên lớp hay ở một dấu tích vẽ cạnh chữ. Cây giao diện không kể màu, nhưng `TextPattern` thì có: `GetAttributeValue(40001)` trả màu nền dưới chữ, khoảng 1 ms mỗi mục, và đổi theo ngay khi trang tô lại. Nút và ô của bảng không có chữ con, phải hỏi trang bằng `RangeFromChild`. Màu chữ (40008) thì đứng yên sau khi trang đổi lớp nên không dùng. Tên lớp của khối trơn đọc qua raw view.
  - `w.click` nhớ dáng vẻ của thứ sắp bấm, sau cú bấm mà chữ không đổi gì thì so lại: `"Xã Đông Hải" looks different now: background #ffffff → #1f7a55`. Mục đã chọn sẵn thì có `highlighted: true`.
  - `w.form()` kể những mục đứng thành hàng, thành cột mà được tô khác số còn lại (`Highlighted by the page`): theo tên lớp trước (`active`, `selected`, `chon`…), không có thì theo màu nền của nhiều nhất một phần ba số mục.
  - Màu nền, tên lớp không nói lên điều gì thì so hình của cửa sổ (`PrintWindow`, chụp được cả khi bị che) ngay trước cú bấm với lúc nhìn lại, chừng 0,7 giây sau. Mỗi ô 8 điểm ảnh giữ một mã băm và màu trung bình. Không ô nào khác thì `note` nói cửa sổ y như trước; có khác thì gom thành từng vùng và gọi tên chữ mà vùng ấy trùm lên, hay chữ đứng gần nhất.
  - Hình đổi trước, cây giao diện theo sau tới 0,2 giây. Có chỗ vẽ khác đi, hay còn đang trượt vào, thì chờ 0,22 giây rồi đọc lại chữ, vì chỗ ấy có khi là câu "Đã lưu". Con số giây trong `note` tính từ lúc cú bấm được gửi đi, không kể thời gian cuộn trước đó.
  - Trang trả lời chậm: chưa có gì khác, hay chỉ có hình đang chuyển động (vòng quay), thì chờ tiếp tới 1,6 giây sau cú bấm; mới có chữ kết thúc bằng dấu ba chấm ("Đang lưu…"), kể cả trong một hộp không có nút, thì chờ tới 3 giây. Chờ theo sự kiện của trang nên có gì mới là kể ngay. Hết giờ mà hình vẫn chuyển động thì `note` nói trang có thể còn đang tải. Phím ENTER trên trang web cũng được chờ như vậy.
  - Vùng còn đang đổi ở lần chụp thứ hai (cách 90 ms) là hình tự chuyển động: bỏ. Viền của ô hay nút vừa mất con trỏ, con trỏ nhấp nháy, thanh cuộn: bỏ. Trang vừa có hình chuyển động thì Chromium đổi cách làm mịn chữ của cả những chỗ khác, màu trung bình của ô lệch tới 9 trên 255: dưới 16 thì coi như mắt không thấy. Bỏ hết mà không còn vùng nào thì không nói gì, cũng không nói là y như trước.
- Cửa sổ loại này đang thu nhỏ thì cây giao diện rỗng: nó được mở ra trong suốt rồi thu nhỏ lại như cũ.

## Mở ứng dụng

`openApp` chỉ nhận cửa sổ chắc chắn là của lần mở ấy, vì lệnh sau sẽ gõ vào đó: cửa sổ của chính tiến trình vừa chạy hay con cháu nó, đúng gói ứng dụng Microsoft Store, hoặc có tên tài liệu trên tiêu đề. Tiến trình vừa chạy đã thoát vì ứng dụng chỉ cho chạy một bản (Zalo, Word) thì mới nhận cửa sổ của bản đang có. Mở một tài liệu thì cửa sổ có từ trước phải mang tên tài liệu ấy; tiến trình vừa chạy để lại tiến trình con thì chờ cửa sổ của nó. Tài liệu đang mở sẵn trong Excel, Word thì trả ngay cửa sổ ấy, nhận theo đường dẫn: hai tệp cùng tên ở hai thư mục là hai tệp khác nhau, và Excel không mở được cả hai cùng lúc nên báo luôn tệp nào đang mở. Cửa sổ của lần mở khác hay của người dùng hiện ra cùng lúc không bao giờ được nhận; hết giờ chờ thì báo lỗi kèm những cửa sổ vừa hiện để AI tự chọn bằng `useApp`.

Ứng dụng Microsoft Store được gọi bằng `ActivateApplication`, lệnh này trả về đúng tiến trình của nó, kể cả khi chương trình nằm ngoài thư mục WindowsApps (Photos chạy bằng `OneDrive.App.exe`) hay đang chạy sẵn. Chương trình vừa chạy đã tắt vì lỗi thì báo ngay kèm mã lỗi.

Màn chờ lúc khởi động (cửa sổ không viền, ứng dụng còn đang bận nạp) được bỏ qua cho tới khi cửa sổ chính hiện ra. Hết giờ chờ mà ứng dụng nặng vẫn đang bận nạp thì chờ thêm tới 40 giây.

## Cổng chặn

- Trình duyệt, ứng dụng AI, cửa sổ dòng lệnh, trình quản lý mật khẩu và chính Harness: không điều khiển được bằng đường này.
- Nút, menu, điểm trên ảnh hay phím ENTER dẫn tới thanh toán, chuyển tiền: từ chối. Ô mật khẩu, mã OTP, số thẻ: chỉ người dùng nhập.
- Chữ người dùng đang soạn dở hoặc tài liệu đang mở: không ghi đè nếu không có `replace:true`. Ô soạn chỉ có một thẻ nhắc tên, chỉ có hình, hay nằm dưới khung nhìn cũng tính là đang soạn dở; chỉ có lời nhắc của trang thì không.
- Cửa sổ có từ trước: không đóng, trừ khi người dùng bảo (`asked:true`).
- Hộp chọn tệp: không nhận tệp bí mật; tệp gửi đi trong ứng dụng nhắn tin phải nằm ở Downloads hoặc Videos.
- Outlook chỉ đọc. Hai việc không cùng bấm một cửa sổ (`BUSY`).
- Sổ audit ghi tên ứng dụng và loại lệnh, không ghi chữ đã gõ.

## Giới hạn đã biết

- Trong ứng dụng tự vẽ: `w.fill` không điền được ô, phải bấm rồi gõ; nhãn một hai chữ đứng một mình như "Có" hay bị bộ nhận chữ bỏ qua; nội dung tiếng Việt đọc ra mất dấu.
- LibreOffice Calc không kể ô nào cho Windows nên chỉ đọc được từ hình: số ở hai ô sát nhau có thể dính vào nhau. Cần số đúng thì đọc tệp bằng `office_read`.
- Kéo thả, vẽ tay, trò chơi: chưa hỗ trợ.
- Ứng dụng chạy bằng quyền quản trị thì Harness thường không với tới được.
