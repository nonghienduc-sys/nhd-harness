## 0.48.4 (02/01/2027)

Mạng hay rơi gói thì hai máy vẫn hỏi được nhau người dùng đang ngồi ở đâu.

- Mạng di động có lúc làm một kết nối kẹt mấy giây. Trước đây câu hỏi sang máy kia gặp đúng lúc ấy thì chờ hết 4 giây rồi bỏ, và AI phải dựa vào lần chạm cũ. Nay sau 1,2 giây chưa có lời đáp thì Harness hỏi thêm một câu qua kết nối khác, tối đa ba câu, lời đáp nào về trước thì dùng. Mạng tốt thì vẫn đúng một câu, máy kia tắt thì vẫn biết ngay.
- Câu mở một thứ cho người dùng xem ở máy kia vẫn chỉ gửi đúng một lần, để họ không thấy hai cửa sổ.

## 0.48.3 (02/01/2027)

Hỏi tệp vừa lưu bằng tên nào của thư mục cũng ra.

- `fs_recent` với `root` là một lối tắt trỏ sang ổ khác, là nơi thật của thư mục đã dời, hay gõ khác chữ hoa thì trước đây trả về không có tệp nào, dù tệp vẫn còn đủ. Nay nó tìm đúng chỗ chỉ mục đã ghi, và nêu tệp theo đúng tên thư mục được hỏi. Hỏi cả ổ thì có cả tệp trong thư mục đã dời sang ổ ấy.
- Thư mục không nằm trong các nơi được theo dõi, như ổ mạng, thì `fs_recent` nói thẳng như vậy thay vì khuyên bớt chữ.
- Lưu ảnh từ trang web vào thư mục đã dời thì kết quả nêu chỗ cũ mà người dùng biết, không nêu nơi thật ở ổ kia.

## 0.48.2 (02/01/2027)

Thư mục đã dời sang ổ khác thì dùng như chưa hề dời.

- Windows cho dời cả Downloads sang ổ khác và để lại một lối tắt (junction) ở chỗ cũ. Harness từng coi nơi thật của nó là chỗ lạ, nên không tải lên được gì từ Downloads và không lưu ảnh vào đó được (`path_not_allowed`), dù đó đúng là thư mục được phép. Nay nơi thật của Downloads và Videos cũng được tính. Lối tắt nằm bên trong mà dẫn ra ngoài thì vẫn bị chặn.
- `fs_list` liệt kê cả thư mục đã dời sang ổ khác, và tìm theo tên thì tìm cả trong đó. Trước đây nó bỏ qua mà không nói gì, nên AI tưởng máy không có Downloads. Lối tắt cùng ổ của chính Windows vẫn được giấu, và `fs_delete_many` gom tệp để xóa thì không đi theo lối tắt nào.
- `fs_recent` nêu tệp trong thư mục đã dời đúng một lần, theo chỗ cũ mà người dùng biết, thay vì hai lần.
- Mở ứng dụng trên máy đã kết nối thì vào thẳng bảng điều khiển, không hiện trang kết nối ChatGPT.
- Thiếu thư mục của một quy trình (skill) thì các quy trình khác vẫn liệt kê và tìm được. Trước đây `skills_registry` hỏng hết cả danh mục, và máy cài từ bộ Lite gặp đúng chuyện này vì bộ cài bỏ ra `van-ban-theo-mau`. Nay bộ Lite có đủ mọi quy trình, bước kiểm gói so lại với danh mục, và trạng thái "degraded" nêu tên quy trình đang thiếu.
- `van-ban-theo-mau`: bước kiểm tệp Word gọi theo `rootPath` của chính quy trình thay vì thư mục của một máy, nên chạy được ở mọi máy. Thiếu thư viện Python thì nó in ra đúng lệnh cài.

## 0.48.1 (02/01/2027)

Trí nhớ dài hạn sau hai ngày dùng thật: sửa những chỗ trả lời "không có gì" dù có, giấu nhầm việc và gán nhầm tệp.

- Hỏi một chuỗi từ khóa gom nhiều điều thì không mục nào đủ cả, nên trước đây nhận câu "không có gì". Nay câu ấy được hỏi lại từng khúc; khúc nào khớp chắc thì đưa mục đứng đầu và nói rõ chỉ khúc ấy có. Câu hỏi khớp nhiều chữ hiếm mà chưa đủ chắc thì đưa mục ra kèm lời "chưa chắc". Không có thật thì vẫn nói không có, kèm nhiều nhất một đoạn gần nhất.
- Trên 141 câu các AI đã hỏi thật, 29 câu từng chỉ nhận "không có gì". Nay còn 7, và 19 câu kèm một đoạn gần nhất với lời dặn rằng đoạn ấy có thể là chuyện khác. 398 câu trong bộ đo riêng không câu nào kém đi, số câu trả lời chắc mà sai không tăng. Mỗi câu trả lời dài thêm khoảng 5%.
- Tên ghép như "CapCut" chỉ tính là một chữ. Trước đây nó được tính ba lần, nên một tên lạ làm hỏng cả câu hỏi. Viết "capcut" hay "Cap Cut" cũng tìm ra.
- Dòng có ngày trong sổ (bảng lỗi, bảng kinh nghiệm) nay là một mục riêng, mang ngày của chính nó. Dòng "ĐÃ SỬA" đi kèm đúng lỗi của nó, kể cả khi nằm dưới tiêu đề khác.
- Việc bị coi nhầm là đã có nhật ký nay được kể. Trước đây một mục dài kể nhiều việc có thể gom đủ chữ của một việc nó không hề nhắc tới, và dòng trong sổ lỗi cũng được tính là nhật ký. Nay chữ trong tên việc phải nằm gần nhau, và mục phải viết sau khi việc bắt đầu.
- Lượt chỉ gọi công cụ đọc thì không còn nhận tệp của việc khác lưu cùng lúc.

## 0.48.0 (01/01/2027)

Biết người dùng đang ngồi ở máy nào, và hiện cho họ xem ở đúng máy đó.

- Người dùng có hai máy, mỗi máy một Harness. Bản 0.46.1 cho AI biết nó đang làm trên máy nào, nhưng không cho biết họ ngồi ở đâu: một trang đăng nhập có mã QR đã mở ở laptop bỏ không hơn hai tiếng, trong khi họ ngồi ở máy bàn. Nay hai Harness hỏi nhau lần cuối có người chạm chuột hay bàn phím ở từng máy. Việc AI làm ngầm không đổi số này. Mỗi lần đo mất dưới 0,1 giây, không có tiến trình nào chạy nền để theo dõi.
- `brain_start` có thêm dòng "CHỖ NGỒI": họ đang ngồi máy nào, máy kia bỏ không bao lâu, và thứ họ phải nhìn hay bấm thì mở ở đâu. Họ đổi máy giữa chừng thì kết quả script kế tiếp báo một dòng.
- `office_open_for_user` nhận thêm địa chỉ https:// và tự mở ở máy họ đang ngồi. Tệp sang máy kia là một bản chép chỉ đọc, đi qua thư mục chung của hai máy nếu có, không thì gửi thẳng (tới 25 MB); bản chép tự dọn sau bảy ngày. Cửa sổ vừa mở được đặt lên trên mà không lấy bàn phím. Cần đúng trình duyệt đã đăng nhập thì nêu `browser` (tên hồ sơ hay tên trình duyệt); không thấy hồ sơ ấy thì báo, không mở nhầm sang hồ sơ khác.
- Lệnh làm hiện trang web, tệp, thư mục hay cửa sổ ra một máy mà họ chắc chắn không ngồi thì dừng trước khi chạy (`WRONG_SCREEN`) và chỉ cách mở đúng chỗ. Mở trình duyệt để làm ngầm, chạy chương trình, hay lúc không chắc họ ngồi đâu thì vẫn chạy như cũ. Họ bảo cứ mở ở máy này: thêm dòng ghi chú `HIEN O MAY NAY: lý do` trong script.
- Ghép hai máy: PATCH /api/config với `peer` ở mỗi máy (`url`, `connector`, `secret` chung từ 32 ký tự, thêm `name`, `drop`, `guard` nếu cần); `null` là bỏ ghép. Chưa ghép thì mọi thứ chạy như 0.47.0. Hai máy hỏi nhau qua địa chỉ sẵn có của connector, mỗi câu ký bằng khóa chung và chỉ dùng được một lần; sai chữ ký thì nhận 404. Xem đang nhận ra gì ở `/api/user-seat`.
- Mô tả `code_run` nói tên máy cả khi AI thấy mọi công cụ.
- Câu hỏi sai định dạng gửi tới địa chỉ công khai nay chỉ nhận mã lỗi. Trước đây trang lỗi in kèm đường dẫn tệp trên máy.

## 0.47.0 (01/01/2027)

Một PowerShell được mở sẵn để chờ lệnh.

- Trước đây mỗi lệnh `terminal_execute` phải đợi Windows khởi động một `powershell.exe` mới rồi mới chạy. Nay một tiến trình được mở sẵn; lệnh tới thì chạy ngay, và một tiến trình khác được mở để chờ lệnh sau. Lệnh nhiều dòng cũng dùng được.
- Mỗi tiến trình chỉ chạy đúng một lệnh rồi tắt: biến, thư mục đang đứng hay chỗ treo không lẫn sang lệnh sau. Chương trình đọc bàn phím nhận ngay "hết dữ liệu" thay vì chờ tới hết giờ.
- Chưa có tiến trình nào sẵn, lệnh sai cú pháp, hay tiến trình chết trước khi chạy lệnh thì chạy theo cách cũ. Lệnh đã bắt đầu chạy thì không bao giờ được chạy lại.
- Luật chặn, giới hạn giờ, hủy lệnh và nhật ký giữ nguyên. `ps_script_run` và lệnh có biến môi trường riêng vẫn mở tiến trình mới.
- Công tắc: `warmShell.spare` (PATCH /api/config, 0 đến 3, mặc định 1, 0 là tắt), có tác dụng ngay. RAM trống dưới 600 MB thì không mở sẵn. Xem số lần dùng ở `/api/background-turbo/status`.

## 0.46.1 (31/12/2026)

Mỗi bản Harness nói rõ nó nằm trên máy nào.

- Khi người dùng cắm Harness của hai máy, bản nào cũng tự nhận là "máy Windows của người dùng", nên AI đã in và cài lại driver trên laptop trong khi máy in cắm ở máy bàn. Nay câu đầu mô tả `code_run`, câu đầu hướng dẫn, mô tả và kết quả `brain_start` đều nêu loại máy (laptop hay máy bàn) và tên máy, kèm lời dặn: việc của máy khác thì dùng connector của máy đó, chưa rõ máy nào thì đừng in, cài hay gỡ.
- Loại máy tự nhận từ Windows ở lần chạy đầu. Câu dặn riêng, ví dụ máy in nằm ở máy nào, đặt ở `machine.note` (PATCH /api/config), có tác dụng ngay ở lượt sau.
- Máy in tắt hoặc không có thì báo luôn vừa hỏi trên máy nào và nhắc đừng cài lại driver khi chưa rõ máy.
- `device_commit_files` ghi vào máy đang mở ứng dụng Claude, có thể không phải máy của Harness: hướng dẫn nay nhắc xem `get_device_info` trước.

## 0.46.0 (31/12/2026)

Bốn lỗi còn lại trong sổ lỗi, đều quanh Chrome.

- Công cụ mới `coc_coc_save_as`: khi Chrome bật "hỏi chỗ lưu trước khi tải", mỗi lượt tải mở một hộp "Save As" của Windows mà Harness không với tới. Nay xem được hộp nào đang mở, ghi đúng chỗ lưu rồi lưu, hoặc hủy. Chỉ đụng hộp lưu tệp của trình duyệt có đúng tên tệp được nêu, không ghi đè, không dùng chuột hay bàn phím, và chỉ báo xong khi thấy tệp ở đúng chỗ. Cửa sổ trình duyệt vẫn không điều khiển được như trước.
- Tab do Harness mở nay luôn đóng được. Trước đây khi có tab lạ lọt vào cửa sổ làm việc, Harness sang cửa sổ mới và các tab còn ở cửa sổ cũ bị coi là tab của người dùng: đóng thì báo `background_active_host_tab`, để nền thì ngủ. Tab mà trang tự mở ra cũng được tính cho việc ấy. Tiện ích 0.5.50.
- Lệnh đọc trang chờ tới 20 giây thay cho 8 giây (đọc thông tin trang 12 giây thay cho 5). Đo lúc máy vừa xuất phim vừa mở sáu trang nhóm: một lượt đọc mất tới 7 giây, sáu lượt hụt hạn cũ. Lệnh đọc hết hạn không còn giữ tab thêm 30 giây.
- Trang có nhiều ô chọn tệp: báo `file_input_ambiguous` kèm từng ô, chữ ở gần ô và selector riêng của nó, thay cho "không thấy ô chọn tệp". Selector khớp nhiều phần tử mà chỉ một ô dùng được thì dùng ô ấy.

## 0.45.0 (31/12/2026)

Sổ lỗi chung thành một phần của Harness, và luật chặn thanh toán thôi bắt nhầm.

- Công cụ mới `so_loi`: AI nào đang làm việc cũng ghi được một lỗi của Harness bằng một dòng (`ghi`), và biết ngay lỗi ấy đã gặp mấy lần, lần trước tránh bằng cách nào. `xem` trả các lỗi còn mở, lỗi lặp nhiều đứng trước; `xong` đánh dấu đã sửa. Tệp chữ vẫn là bản gốc, chỉ nối thêm; mục ghi tay kiểu cũ vẫn được đọc. Nơi để tệp: `errorLogPath` (PATCH /api/config), trống thì nằm trong thư mục dữ liệu.
- Công cụ vừa hỏng vì lý do của nó (trình duyệt không trả lời, đọc lại không khớp, bị chặn nhầm) thì câu trả lời nhắc AI ghi sổ, một lần cho một chat. Sai tham số hay sai đường dẫn thì không nhắc.
- Chuỗi base64 dài (ảnh, tệp nén) không còn bị đọc thành từ "pay". Base64 mà giải ra chữ thì vẫn bị đọc như thường, nên lệnh giấu trong đó vẫn bị chặn.
- Mã Python chỉ tính toán và ghi tệp thì chữ trong chuỗi là dữ liệu: ghi nhật ký có nhắc "thanh toán", soạn hợp đồng, danh sách tên tệp đều chạy. Chỉ áp dụng khi mọi thư viện được gọi nằm trong danh sách thư viện tệp và mã không gọi mạng, chương trình khác hay công cụ nào của Harness; còn lại chặn như cũ.
- Tìm một từ trong mã nguồn (`git grep`, `findstr`, `Select-String`, `rg`) không còn bị chặn vì chính từ đang tìm.

## 0.44.1 (30/12/2026)

Sửa những chỗ kể chưa chuẩn của 0.44.0, thấy khi đọc lại các việc thật trong ngày. Bộ câu hỏi đo trí nhớ không tụt câu nào.

- Xóa bản cũ rồi xuất lại đúng tệp ấy thì kể là đã lưu, không kể là "đã xóa". Tệp đã xóa hay chuyển đi thì thôi kể ở chỗ cũ.
- Hai việc chạy cùng lúc trong một thư mục: tệp mà việc kia gọi đúng tên thì là của việc kia, trừ khi nó mang tên việc này. Trước đây khoảng 3 trên 100 tệp bị nhận nhầm.
- Nhắc tới một thứ trong `C:\Users\<tên>` không còn kéo theo mọi tệp vừa lưu ở nơi khác trong thư mục người dùng.
- Tệp AI chép vào máy giữa hai lượt chạy (thường là bản Word soạn trên mây) nay được tính cho việc ấy khi lượt sau gọi đúng tên: chín ngày có 83 tệp như thế, gần hết là sản phẩm của chính việc đó. Script chép vào để chạy và tệp trong Downloads thì không tính.
- Việc đã ghi nhật ký vẫn giữ tên những tệp nó làm ra, để việc khác có tên giống khỏi nhận nhầm.
- Lỗi mà lượt sau đã chạy qua được thì thôi kể, dù lượt sau không trả về chữ nào.
- Dòng mã nguồn, mã băm, tệp máy tự đặt tên bằng mã băm, trang quy trình máy tự viết theo tên việc và ba lượt mẫu của Harness sau khi khởi động không còn bị coi là kết quả.
- Việc chỉ để lại script thì kể thêm tài liệu nó để ở chỗ tạm. Hỏi bằng chính tên việc thì câu kể vẫn mở từ đầu, nơi có tệp đáng nói nhất.

## 0.44.0 (30/12/2026)

Việc không AI nào ghi nhật ký nay nhớ được cả kết quả. Từ 0.43.0 Harness giữ lời nhờ, giờ làm và tệp nhắc tới của những việc ấy, nên hỏi "xong chưa, ra gì" thì chịu. Đo bằng câu hỏi soạn từ việc thật: bộ 42 câu dùng để chỉnh từ đúng 36% lên 90%, bộ 24 câu chưa dùng để chỉnh từ 38% lên 96% ngay lần chạy đầu. Các bộ câu hỏi cũ không tụt câu nào.

- Harness giữ điều nó thấy: lệnh ghi, xuất, in, tải, chuyển, xóa đã báo thành công; nút làm thay đổi thật đã bấm ("Đăng", "Lên lịch", "Gửi", "Lưu"); tệp lưu đúng lúc việc chạy; vài dòng đáng giữ của ba lượt cuối.
- Điều chưa chắc thì nói là chưa chắc. Tệp chỉ giống tên việc ghi "Có lẽ là kết quả". Lời AI tự báo ghi "chưa ai kiểm". Câu AI viết sẵn trong script như `return "Đã xong"` thì không tính là điều đã thấy. Không thấy gì thì nói là không thấy.
- AI báo kết quả bằng một dòng `// KQ: ...` trong script đằng nào cũng chạy, không tốn thêm lượt. Chat đã sáu lượt mà chưa ghi kết luận ở đâu thì được nhắc, trước là mười lượt.
- Lượt đọc tin nhắn, hộp thư, bình luận, danh sách khách thì không giữ chữ nào, chỉ giữ việc đã làm. Số điện thoại, căn cước, số tài khoản, thư điện tử và khóa bí mật bị che trước khi ghi.
- Việc một hai lượt mà có để lại kết quả cũng được nhớ, trước đây phải từ năm lượt.
- Câu hỏi nêu đúng tên một việc thì việc ấy đứng ngang mục nhật ký, không bị xếp sau các mục chỉ trùng vài chữ.

Bảng `memory_jobs` tự thêm cột khi mở, không phải làm gì. Bản cũ vẫn đọc được bảng ấy. Xem `docs/LONG_MEMORY.md`.

## 0.43.1 (30/12/2026)

- Chat mới không còn được kể "việc đang làm dở" đã cũ. Dòng "NHD context" lấy từ điểm lưu của dự án mở gần nhất; trên máy đang dùng, nó vẫn kể một kế hoạch của 0.24.33 lưu từ 18 ngày trước cho mọi chat mở ra, mỗi lần khoảng 170 token. Nay điểm lưu quá ba ngày mà không còn task nào mở thì bỏ dòng ấy; việc cũ đã có `context_recall` và `brain_start`. Tắt trí nhớ dài hạn thì dòng ấy hiện như trước.
- Trang quy trình `ghi_nhat_ky_chung.md` sửa được bằng `fs_edit`: trước đây tên có chữ "nhat_ky" nên bị coi là nhật ký chỉ được nối thêm.

## 0.43.0 (30/12/2026)

Trí nhớ dài hạn. Trước bản này, muốn biết một việc cũ AI phải đọc cả nhật ký chung: 10.000 ký tự cuối tốn gần 3.900 token mà chỉ có 31% câu trả lời, còn `context_recall` chỉ tìm trong dự án mở gần nhất nên gần như không bao giờ trúng.

- `context_recall({query})` tìm một lượt trong mọi nhật ký chung, trang luật, ghi nhớ và quy trình, trả đúng đoạn đã ghi. Đo bằng câu hỏi soạn từ nhật ký thật: hai bộ 54 câu chưa từng dùng để chỉnh đều đúng 91% ngay lần chạy đầu, bộ 188 câu dùng để chỉnh đúng 96%, trung bình 460 tới 530 token một lần.
- Không có thì nói không có, chỉ gần giống thì nói "Not certain", kèm chữ nào trong câu hỏi không thấy ở đâu cả.
- Hỏi được tới năm dòng một lượt: nhiều cách hỏi cho một điều thì gộp lại, hai điều khác nhau thì mỗi điều một phần trả lời (ghép đôi 256 câu hỏi khác nhau, 95% vẫn được trả lời đúng).
- Hỏi có dấu, không dấu, Telex hay viết tắt đều ra. Hỏi "hôm qua", "20/12", "còn dở gì" cũng được. `id` đọc trọn một mục, `source` và `since` kể các mục mới nhất.
- `brain_start` tự kèm một hai đoạn nhật ký khi yêu cầu khớp chắc với một việc cũ, khoảng 240 token. Câu ngắn và việc chạy lặp lại hằng ngày thì không kèm.
- Việc không ai ghi nhật ký cũng còn dấu vết. Đếm nửa tháng: 295 việc từ 8 lượt trở lên thì 71 việc (24%) không có mục nào. Harness nay tự giữ lời nhờ, giờ làm và đường dẫn tệp của những việc ấy (nguồn `chua_ghi_nhat_ky`), lấy luôn từ sổ lượt chạy cũ. 30 câu hỏi về chúng: từ đúng 27% lên 100%.
- Chat đã mười lượt mà chưa nối mục nào vào nhật ký chung thì được nhắc một lần, kèm đúng chỗ ghi.
- Tệp nhật ký vẫn là bản gốc duy nhất: không tóm tắt, không gọi mô hình. Khóa bí mật và số căn cước lỡ nằm trong nhật ký thì bị che khi trả ra.
- Khai nhật ký ở `longMemory.sources`; `{"longMemory":{"enabled":false}}` quay về cách cũ ngay, không cần khởi động lại. Nêu `root` thì vẫn tìm trong nội dung đã lưu của riêng dự án ấy như trước. Xem `docs/LONG_MEMORY.md`.
- Phần nhớ theo dự án: "đ" và "d" nay được coi là một khi so không dấu, và chỗ bị cắt hiện "…" thay cho ký tự lỗi.

## 0.42.12 (29/12/2026)

Gửi tệp .zip qua Zalo bị chặn: ứng dụng nhắn tin dùng chung luật "chỉ ảnh và video" với phần tải ảnh lên Facebook.

- Tệp chọn trong Zalo và các ứng dụng nhắn tin khác nay được mọi định dạng: zip, docx, xlsx, pdf, bản vẽ, tệp cài đặt..., tối đa 1 GB, một hay nhiều tệp một lượt.
- Giữ như cũ: tệp phải nằm trong Downloads hoặc Videos, và tệp mang tên mật khẩu, token, cookie thì không gửi. Tải lên web (Facebook, Business Suite) vẫn chỉ nhận ảnh và video.
- Câu báo lỗi nói rõ là sai thư mục, không có tệp hay quá cỡ, và việc cần làm tiếp.

## 0.42.11 (29/12/2026)

Đối chiếu tên trường mà 242 lệnh trả ra với tên tham số mà các lệnh nhận: 68 tên lệch cách viết, như coc_coc_inspect trả `selectorId` còn coc_coc_click nhận `selector_id`. Lệnh vẫn chạy vì Harness sửa ngầm, nên không bài thử nào thấy. Bản này sửa tận gốc.

- Kết quả vào script (JS và Python) hiện đúng tên mà tham số nhận nó đang dùng: `selector_id`, `tab_id`, `action_id`, `confirmation_token`, `task_run_id`... Danh sách tên lấy từ lược đồ các công cụ đang đăng ký, nên công cụ mới tự khớp.
- Script đã lưu đọc tên cũ vẫn chạy: `c.selectorId`, `t.tabId` đọc được ở mọi tầng, chỉ không hiện khi in ra. Một ngoại lệ: chép cả dòng bằng `{...c}` rồi mới đọc tên cũ thì không thấy nữa, phải đọc tên mới.
- Python: `r.get('selector_id')` trước đây im lặng trả None khi kết quả mang tên cũ, nay đọc được cả hai cách viết.
- Tham số ở tầng trong (condition, steps, nodes) cũng viết kiểu `selector_id`, `timeout_ms`; cách viết cũ vẫn nhận, cả khi gọi lệnh trực tiếp không qua code_run.
- Mã lấy từ danh sách trả `{id}` đi thẳng vào `session_id`, `run_id`, `lock_id`...; `browserId` đi thẳng vào `browser`.
- Vài câu báo lỗi dạy sai tên tham số (`agentWindow:true`) đã sửa thành tên đúng.
- Bài thử mới `test/v04211-khop-ten.test.mjs` đọc lược đồ và kiểu trả về của mọi công cụ, hỏng ngay và chỉ ra chỗ lệch khi có tên mới không khớp.

## 0.42.10 (28/12/2026)

Cửa sổ nhật ký của Harness hiện đi hiện lại dòng "Sửa tham số coc_coc_click: selectorId→selector_id". Dòng này không báo lỗi: coc_coc_inspect trả mỗi ô với tên `selectorId`, AI chép y tên ấy vào coc_coc_click, còn coc_coc_click nhận `selector_id`, nên Harness tự đổi rồi bấm đúng. Mỗi cú bấm trong vòng lặp lại ghi thêm một dòng.

- Đổi tên chỉ khác cách viết (selectorId→selector_id, tabId→tab_id) vẫn làm như cũ nhưng không ghi nhật ký nữa.
- Đổi sang tên khác hẳn (content→text) vẫn ghi, nhưng mỗi kiểu chỉ một lần trong một lượt code_run.

## 0.42.9 (27/12/2026)

Đo lại các lệnh có sẵn trên Zalo thật sau khi 0.42.8 chạy thì lộ ra một chỗ hỏng có từ trước: Zalo đang bị cửa sổ khác che thì cuộn theo tọa độ không có tác dụng, mà cũng không ai báo.

- Cuộn theo tọa độ (`w.scroll(dy, {at: {x, y}})`, `desktop_act` scroll) nay chạy cả khi ứng dụng Chromium, hay trang web đặt trong cửa sổ, đang bị che hoặc đang thu nhỏ. Chromium hỏi Windows cửa sổ nào nằm ở chỗ ấy rồi mới nhận nấc lăn chuột; thấy cửa sổ của ứng dụng khác thì nó vứt nấc lăn đi, nên AI tưởng danh sách đã tới cuối. Bộ điều khiển nay tìm khung cuộn nằm dưới điểm ấy và đặt thẳng chỗ cuộn của nó, đúng số điểm ảnh, rồi trả phần trăm đã tới (percent).
- Khung bên trong đã hết đường thì khung bao nó chạy, như khi lăn chuột thật.
- Chỗ chỉ nghe nấc lăn mà không có khung cuộn, như bản đồ hay bảng vẽ: chờ chuột của người dùng nằm yên, đưa cửa sổ lên trên ở dạng trong suốt trong chốc lát để trang nhận nấc lăn, rồi trả về chỗ cũ. Không làm được thì báo lỗi HIDDEN thay vì im lặng.
- Màn hình phóng 125% hay 150%: chỉ thanh cuộn của trang dài ra, ngắn lại sau cú bấm thì không còn bị kể là có một chỗ vừa được vẽ khác đi (a spot at x, y). Trước đây phần trừ ra cho thanh cuộn tính theo cỡ 100%, nên một nửa thanh cuộn lọt ra ngoài.

## 0.42.8 (27/12/2026)

Người dùng nhờ mở Zalo: AI báo đã mở mà trên màn hình không thấy gì, rồi mỗi lệnh trên Zalo đứng chờ hơn 2 giây. Cả hai chỗ ấy đã sửa.

- w.show() đưa cửa sổ ra trước cho người dùng xem. Nó chỉ trả `{shown: true}` khi họ thật sự nhìn thấy cửa sổ, còn bị che hay nằm ngoài màn hình thì nói vì sao. Chỗ họ đang gõ giữ nguyên, và các lệnh khác vẫn chạy ngầm phía sau như trước.
- Zalo bị cửa sổ khác che thì mỗi lệnh nhanh hơn khoảng 2 giây. Ứng dụng Electron như Zalo, Discord, Figma bị che kín vẫn dựng trang như thường, nên nay được đọc và bấm ngay ở chỗ nó đang nằm. Trước đây bộ điều khiển nâng cửa sổ lên rồi chờ khung chứa trang hiện lại, mà ở Zalo khung ấy đã ẩn một lần thì không bao giờ hiện lại nữa.
- Zalo đang thu nhỏ cũng không còn phải chờ dấu hiệu ấy.
- Ứng dụng cùng kiểu mà làm bằng Electron đời 37 trở về trước thì sau một lần thu nhỏ, cửa sổ thành ra trống trơn trong mắt bộ điều khiển. Nay đọc được.
- Cửa sổ mang một độ mờ chung, như Zalo sau lần đầu hiện lại từ khay, được mở ra ở dạng trong suốt rồi trả lại đúng độ mờ cũ. Ứng dụng tự đổi độ mờ giữa chừng thì cửa sổ không lóe lên trước mặt người dùng và cũng không biến mất sau đó.
- Mở Harness lúc máy bận không còn chạy thêm một bộ giám sát đường hầm thứ hai rồi ghi nhầm là đường hầm không khởi động được.

## 0.42.7 (26/12/2026)

Trang tự viết thường chỉ đổi màu nền, gắn thêm một tên lớp, hay vẽ một dấu tích cho mục vừa được chọn. Cây giao diện của Windows không kể những điều đó, nên AI bấm đúng một xã trong tờ khai mà chỉ thấy "không có gì đổi", rồi mất thêm 13 lượt để chụp ảnh và bấm lại (Antigravity, đo cùng ngày). Nay bộ điều khiển đọc được màu nền, tên lớp, những thứ vẽ cạnh chữ, và so hình của cửa sổ trước với sau cú bấm.

- w.click nói mục vừa bấm nay trông khác lúc trước ở điểm nào: `"Xã Đông Hải" looks different now: background #ffffff → #1f7a55, class "" → "chon"`, hoặc có thứ gì vừa được vẽ ra hay vừa mất đi bên cạnh nó. Chỉ nói khi chữ trên trang không có gì đổi.
- Màu nền và tên lớp không nói lên điều gì thì so hình: `"Thẻ hai" is drawn differently now, so is "Thẻ một"`, hay chỗ khác trên trang vừa được vẽ khác đi. Hình tự quay, con trỏ nhấp nháy, thanh cuộn và chữ chỉ được vẽ mịn khác đi thì không tính.
- Cửa sổ y như trước cú bấm thì nói thẳng: `1.6 s after the click the window still looks exactly as before: a picture would show nothing new`, và cú bấm đã tới nơi hay chưa. Trước đó Antigravity chụp ảnh từ hai tới năm lần để xem lại; có câu này thì nó làm tiếp luôn.
- Phần mềm trả lời chậm thì cú bấm tự chờ thêm rồi mới kể: chưa có gì khác hay chỉ có vòng quay thì tới 1,6 giây, đang ghi "Đang lưu…" thì tới 3 giây, có câu mới là trả lời ngay. Câu "Đã lưu" vì thế nằm sẵn trong `changes`; trước đó Antigravity mất ba lượt đi tìm một câu hiện ra nửa giây sau cú bấm.
- Script chờ rồi đọc lại (`await wait(700); w.form()`) thì luôn thấy cửa sổ lúc ấy. Trước đây lần đọc chưa quá một giây được dùng lại, nên chờ dưới một giây là vẫn thấy nội dung cũ, còn câu báo đến muộn bị tính cho cú bấm sau.
- Bấm vào mục đã chọn sẵn thì kết quả có thêm `highlighted: true`, để AI không tưởng cú bấm bị rơi.
- w.form() có thêm một dòng kể những mục trang đang tô khác các mục đứng cạnh: mục của thanh bên, thẻ đang mở, dòng đang chọn trong bảng. Bảng kẻ sọc và cả nhóm cùng màu thì không tính.
- Ô nhiều dòng trong ứng dụng Windows được kể lại kèm chỗ xuống dòng, để AI khỏi đọc lại xem chữ có dính liền không.
- Ảnh so chỉ nằm trong bộ nhớ của bộ điều khiển, mỗi ô 8 điểm ảnh còn hai con số, không lưu ra đĩa và không gửi cho AI. Ứng dụng Windows thường không bị ảnh hưởng.

## 0.42.6 (26/12/2026)

Ngay sau khi 0.42.5 chạy, cho Antigravity làm việc thật trên một phần mềm quản lý thử (nhập phiếu thu, tra kho, điền tờ khai). Nó vấp những chỗ mà bộ thử trước đó không thấy, vì bộ thử gọi thẳng bộ điều khiển chứ không đi qua lớp cổng chặn an toàn như khi AI dùng.

- Ô kiểu số, thanh trượt điền được. Windows đưa giá trị của những ô ấy dưới dạng con số, và lớp cổng chặn hỏng ngay khi đọc nó ("replace is not a function"), nên từ 0.42.0 w.fill luôn dừng ở thanh trượt của mọi ứng dụng và ở ô số đang trống của trang web.
- Ô số đang trống trên trang web được đọc là trống. Trước đây w.form() ghi là 0, nên AI tưởng ô ấy đã có số.
- openApp vẫn không chạy mã (Python, Java, tệp .bat), nhưng khi từ chối thì đưa luôn câu lệnh mở đúng và cách lấy cửa sổ của nó. Trước đây AI tự nghĩ ra cách mở, có lần dùng `cmd /c start` nên lệnh đứng chờ hết 120 giây rồi phần mềm bị tắt theo. Script nào còn vấp chỗ ấy thì được nhắc một lần trong mỗi cuộc trò chuyện.
- useApp('chữ trên tiêu đề', {ms: 15000}) chờ một cửa sổ đang khởi động hiện ra. Không ghi ms thì vẫn trả lời ngay như trước.
- Cuộn ngang qua một phần đang gập thì không còn kể chữ của phần ấy là vừa mất (removed) hay vừa hiện ra (changes).
- Thanh trượt vẽ trong trang web kéo được bằng w.fill. Nó tự nhận là có giá trị chữ nên trước đây Harness gõ chữ vào, và không có gì đổi.
- Lời nhắc trang vẽ trong một ô soạn đang trống ("Ghi chú cho kho…") không còn bị coi là bản nháp của người dùng: AI điền được ngay, và w.form() ghi nó là hint. Ô thật sự có gì thì vẫn không bị ghi đè. Một thẻ nhắc tên ("@Người nhận") trông y như lời nhắc, nên trước khi ghi, bộ điều khiển thử chọn hết ô rồi xem vùng chọn: chữ vẽ bằng CSS không bao giờ vào đó.
- Ô soạn nằm dưới khung nhìn của trang được đọc cả chữ, và ô chỉ có hình không còn bị kể là trống. Trước đây hai trường hợp ấy lọt qua lớp giữ bản nháp.
- Chữ nằm trong một ô soạn là nội dung của nó, không còn bị lấy làm tên cho ô nằm ngay dưới.
- Ứng dụng tự vẽ: w.click('Tải lại', {waitText: 'Xong'}) có lúc chỉ kể "Đang tải" trong changes dù đã chờ được chữ "Xong", khi chữ ấy hiện ra đúng giữa hai lần đọc hình. Nay nhìn lại rồi mới kể.
- Bộ thử nay đi đúng đường của một lệnh thật: tham số khai báo của tool, lớp cổng chặn, rồi mới tới bộ điều khiển.

## 0.42.5 (26/12/2026)

Phần mềm quản lý tự viết mà giao diện là một trang web đặt trong cửa sổ Windows (pywebview, WebView2) giờ dùng được như ứng dụng thường: lần nhìn đầu đã đủ nút, bấm trúng chỗ, bảng nghìn dòng đọc hết trong vài giây. Đo trên ứng dụng thử cùng kiểu: đọc bảng 1.000 dòng từ 53,6 giây xuống 5,5 giây, bấm một dòng ở bất kỳ đâu trong bảng khoảng 1,6 giây, điền tờ khai 12 ô dài hơn cửa sổ 2,5 giây.

- Cú bấm, phím gõ và ngày tháng tới được trang nằm trong cửa sổ. Khung chứa trang tự khai là để chuột đi xuyên qua, nên trước đây cú bấm rơi vào cửa sổ ngoài: không có gì xảy ra mà cũng không ai báo lỗi.
- Lần nhìn đầu chờ trang dựng xong cây giao diện. Chromium đưa chữ và ô ra trước, một phần tư giây sau mới có những khối bấm được và lời nhắc, nên trước đây AI tưởng cửa sổ thiếu nút. Khung trống hiện ra trước, trang tới sau cả giây thì cũng chờ.
- Những thứ trang tự làm được gọi bằng tên. Ô chọn và công tắc là khối trơn thì điền như ô thật: w.fill({'Loại': 'Đặt cọc', 'Đã thu đủ': true}). Menu thả xuống được kể từng mục. Nút không tên trong từng dòng, từng thẻ: w.click('PT0002 > Xóa'), w.click('Ván HDF 12 ly > Chi tiết'). Ô nhập trong dòng: w.fill({'Bàn ăn 6 ghế > Số lượng': 3}). w.form() nói luôn cách gọi; không chắc nút ấy thuộc về dòng nào thì không bấm, chỉ kể những nút ở gần.
- Hộp thoại của trang và hộp hỏi của trình duyệt (confirm, alert) là hộp thoại: chỉ phần trong hộp dùng được, bấm Lưu mà còn thiếu ô thì kể đúng câu trang vừa báo, hộp đóng thì nói một câu.
- Trang dài hơn cửa sổ được đọc trọn ngay lần đầu, và mọi lệnh tự cuộn tới chỗ cần bấm, cần điền. Thứ trang đang giấu (ngăn nằm ngoài lề, phần đang gập) thì ghi (hidden) và không bị bấm nhầm qua chỗ của thứ khác.
- Trang có hiệu ứng trượt, cuộn từ từ: Chromium chỉ báo chỗ đứng mới khi hiệu ứng xong, nên bấm ngay là trúng mục nằm cạnh. Nay cú bấm chờ đủ 0,6 giây kể từ thao tác trước. Chỗ ở xa được đưa vào khung nhìn bằng lệnh cuộn thẳng, 0,02 giây thay vì hơn 1 giây, và chữ ở đó được đọc lại trước khi bấm.
- w.table() và w.click('chữ của dòng') trên bảng web dài dùng cả những dòng trang dựng sẵn ngoài khung nhìn, nhận ra từng dòng theo chỗ đứng của nó nên các dòng giống hệt nhau không bị lẫn; bảng xếp theo một cột thì nhảy vào giữa để tìm. Bảng đổi chiều cao dòng, bảng tải dần, bảng giữ lại dòng đang chọn đều qua: 2.900 bảng ngẫu nhiên, không lần nào thiếu dòng mà không nói.
- w.table('Số phiếu') gọi một bảng bằng tên cột của nó. Không ghi tên thì kết quả kể thêm những bảng còn lại (also).
- Nút "＋ Thêm phiếu", "Lưu ✓" gọi bằng chữ, khỏi chép ký hiệu trang trí. Chỉ áp dụng cho cửa sổ ứng dụng; trên Chrome cách khớp nhãn giữ nguyên.
- Cửa sổ loại này đang thu nhỏ thì được mở ra trong suốt để đọc rồi thu nhỏ lại; trước đây nó đọc ra một cửa sổ trống.
- Lệnh có sẵn (scripts.ten) gọi kèm max_calls từ 200 trở lên thì chạy được tới 1.000 thao tác. Sáng 26/12/2026 hai lượt hẹn bài video đặt đúng 200 nên bị cắt ngay sau khi đã bấm Lên lịch.
- fs_delete_many không xóa được một mục thì nói tệp nào đang mở và chương trình nào đang giữ nó.
- Harness không còn giữ mở những tệp .asar mà nó chỉ mới xem qua. Trước đây ứng dụng Electron nào nằm trong thư mục nó từng đọc thì không ai xóa hay cập nhật được cho tới khi Harness khởi động lại.

## 0.42.4 (26/12/2026)

Việc đã làm được một lần thì lần sau chạy lại bằng một lệnh, danh sách dài trong ứng dụng được đọc đủ hoặc nói rõ là chưa đủ, và cửa sổ bị kẹt trên màn hình được tự gỡ. Đo với Antigravity trên bốn việc nhập liệu và nhắn tin trong ứng dụng thử, mỗi lần số liệu khác và một chat mới: tự viết mã từ đầu mất trung bình 68 giây một việc, gọi lệnh đã lưu mất 43 giây, tám trên tám lượt đúng.

- scripts.save('ten_viec', {ghi_chu, tham_so}) lưu ngay script vừa chạy đạt thành lệnh dùng chung mà AI không phải gõ lại mã: những chữ của lần chạy ấy nêu trong tham_so (tên khách, ngày) thành tham số. Ngày viết kiểu khác (26/12/2026, 2026-12-26, 26-12-2026) cũng được đổi theo. Số, true, false có mặt khắp nơi trong mã nên được tìm theo nhãn hay tên biến đứng ngay trước: 'Có lắp đặt': true thành tham số lap_dat. Chỗ nào không đổi chắc chắn được, như tên khách nằm trong một từ dài hơn, hay hai nhãn cùng giống một tên, thì từ chối và nói rõ; ngày còn viết cứng thì kể ra. Thử với 9.264 script có thật: hơn 47.000 lần đổi, không có giá trị nào sai chỗ hay bị bỏ sót trong im lặng.
- scripts.list('đơn') trả những lệnh mang đúng chữ ấy, khớp trong tên đứng trước, và cách gọi nằm riêng ở trường goi, chép lại là chạy. Trước đây "don" khớp cả "đóng", "dòng" nên ra 11 lệnh, kết quả dài quá bị cắt đúng chỗ kể tham số: đo với Antigravity, 6 trên 8 lượt nó thấy đúng tên lệnh mà vẫn tự viết lại từ đầu.
- openApp gọi lại đúng ứng dụng, đúng tham số mà việc ấy vừa mở để xem, chưa bấm hay gõ gì, thì dùng luôn cửa sổ đang có thay vì mở thêm một cửa sổ nữa. Tệp của nó đã đổi từ lần xem cuối thì vẫn mở mới; cần hai cửa sổ thì openApp(…, {fresh:true}).
- Antigravity nhận trọn mô tả của code_run nên được thấy đủ tên các lệnh có sẵn và cách lưu một lệnh mới. Trước đây danh sách tên bị cắt ở 200 ký tự cho mọi ứng dụng, năm lệnh cuối bảng chữ cái không bao giờ hiện ra. Claude Code vẫn giữ mức ấy vì nó cắt mô tả ở 2.048 ký tự.
- Ngay sau lượt chạy đầu, Harness nhắc đúng một lần trong mỗi cuộc trò chuyện rằng việc này trước đây đã dùng lệnh có sẵn nào, kèm luôn cách gọi. AI đặt tên việc hơi khác ("Tìm khách nhóm Facebook sáng", "… tối") vẫn được nhận ra. Chỉ kể lệnh mà chính việc ấy từng dùng thật, vì chỉ nhầm còn hại hơn không chỉ. Việc đã lặp lại nhiều ngày mà chưa có lệnh thì nhắc lưu. Lần đầu lấy luôn từ sổ các lượt chạy cũ.
- Yêu cầu gõ khi chưa bật bộ gõ ("ddocj toafn booj tin nhaawsn") được hiểu khi chọn quy trình và kiến thức cho việc. Câu tiếng Anh và câu đã có dấu thì giữ nguyên.
- w.table() với danh sách dài đọc từ đầu tới cuối theo từng trang có dòng chung, nối đúng chỗ rồi trả danh sách về vị trí cũ. Đủ thì có total; không chắc thì trả incomplete kèm lý do, không bao giờ im lặng bỏ sót hay lặp dòng. Trước đây danh sách đang cuộn dở thì mất những dòng phía trên, dừng sau 60 lần cuộn mà vẫn báo total, và bảng WPF có cột đầu trùng tên dòng thì mất cột ấy. Bảng không có tên gọi được bằng loại của nó: w.table('list'), w.table('list#2').
- Bảng kiểu cũ (WinForms, Win32) hàng nghìn dòng không còn báo SLOW: lấy 200 dòng đầu trong khoảng 2 giây kèm tổng số dòng thật, w.table({rows:3000}) lấy hết. w.form() nói danh sách còn bao nhiêu dòng khuất, để AI không đếm nhầm những dòng đang thấy là tất cả.
- Đọc cửa sổ WPF nhanh hơn 17 tới 25%: hành động mặc định chỉ hỏi lúc sắp bấm, thuộc tính của trang web chỉ hỏi cửa sổ có trang web.
- Cửa sổ bị kẹt trong suốt hay luôn nằm trên mà không còn dấu vết của bộ điều khiển đã mượn nó (từ 0.42.2 trở về trước) được nhận ra và trả lại như cũ. Kẹt kiểu ấy thì cửa sổ phủ lên tất cả, bấm biểu tượng nào trên thanh tác vụ cũng không thấy gì hiện ra.
- fs_delete_many đưa cả nhóm vào Thùng rác trong một lệnh của Windows: 30 tệp mất 0,35 giây thay vì 3 giây. Từng mục được xem lại trên ổ đĩa rồi mới báo; mục còn kẹt được kể kèm lý do, và ổ không có Thùng rác thì dừng chứ không xóa hẳn.

## 0.42.3 (25/12/2026)

Cửa sổ của người dùng luôn trở lại đúng như cũ, phím tắt không bị rơi khi máy chậm, và vài chỗ chưa mượt thấy được khi dùng 0.42.2 với Zalo thật, với tệp Excel tải từ mạng và với mô hình Gemini Helium.

- Cửa sổ Chromium (Zalo, Discord...) bị che hay thu nhỏ được làm trong suốt trong lúc AI đọc nó. Trước đây bộ điều khiển bị tắt ngang đúng lúc ấy thì cửa sổ kẹt lại trong suốt: bấm vào thanh tác vụ mà không thấy gì. Nay hình dạng cũ được ghi ngay trên cửa sổ, và bộ điều khiển chạy sau trả lại đúng chỗ, đúng cỡ trong khoảng một giây. Harness thấy bộ điều khiển tắt bất thường thì gọi việc này ngay, mỗi lần khởi động cũng kiểm một lần.
- Cửa sổ đang thu nhỏ thì làm xong được thu nhỏ lại, kể cả khi nó vốn phóng to. Trước đây nó bị mở ra rồi nằm lại sau các cửa sổ khác. Người dùng tự bấm mở giữa chừng thì cửa sổ hiện ngay và để yên như vậy.
- Người dùng đóng hay thu nhỏ cửa sổ đang dùng thì Windows không còn đưa cửa sổ AI đang đọc lên trước mặt họ.
- Cửa sổ AI đã gõ vào rồi bị thu nhỏ thì lần AI mở lại sau đó không còn nhảy lên trước. Gõ ở nền làm luồng của ứng dụng coi cửa sổ ấy là đang hoạt động, và Windows đưa nó lên trước dù lệnh mở là lệnh không kích hoạt; nay xong việc thì trạng thái ấy được gỡ hẳn, đúng như khi người dùng chuyển sang ứng dụng khác.
- Phím Ctrl, Shift, Alt được giữ tới khi ứng dụng đã lấy phím đi kèm. Trước đây Excel, Word lúc máy chậm lấy phím sau khi Ctrl đã nhả, nên Ctrl+S thành gõ chữ "S" và tài liệu không được lưu mà không ai báo; Shift+Enter trong ô soạn tin cũng có thể mất Shift. Ứng dụng bận quá 20 giây thì báo BUSY và chưa gửi phím nào.
- Tin nhiều dòng trong Zalo giờ đủ dòng. Mỗi lần xuống dòng, Zalo bỏ khung soạn cũ và dựng khung mới sau khoảng 0,15 giây; chữ gõ vào khung cũ mất hết mà không báo gì, nên trước đây chỉ còn dòng đầu. Nay bộ điều khiển đợi khung mới có con trỏ rồi mới gõ tiếp, và đọc lại đúng khung mới.
- Ứng dụng chậm thì chờ nó nhận xong chữ, đo bằng mức bận của chính nó, thay vì gõ lại đè lên phần đang vào. Người dùng thu nhỏ cửa sổ giữa lúc AI đang gõ thì vẫn gõ đủ. Rơi mất một dòng ở giữa thì gõ lại cả tin và đợi lâu hơn ở mỗi chỗ xuống dòng. Các dòng đầu đã vào ô rồi biến mất thì báo rằng ứng dụng có thể đã gửi chúng, không gõ lại.
- Đoạn chữ dài trên 10.000 ký tự được gõ từng phần, vì hàng đợi của một cửa sổ Windows chỉ chứa 10.000 thông điệp, quá thì rơi.
- Bấm vào một ứng dụng web đang bận thì chờ nó làm xong rồi mới kể thay đổi, không còn báo "không có gì đổi" quá sớm.
- w.keys('CTRL+S') trong Excel, Word tự kiểm lại và trả saved. Phím không ăn thì lưu thẳng qua ứng dụng.
- Xóa bản nháp trong ô soạn tin (w.fill({'Nội dung': ''})) không còn báo lỗi oan khi ô trống lại mang tên khác.
- Bấm Enable Editing xong thì cửa sổ mới của Excel, Word vẫn là cửa sổ của AI nên AI tự đóng được, và máy chậm thì được chờ tới 15 giây. Trước đây cửa sổ cũ biến mất trước khi script hỏi tới, và cửa sổ thay nó bị coi là của người dùng.
- Ứng dụng trả lời chậm sau một cú bấm (Office đang thay cửa sổ) mà đã có cửa sổ đóng hay mở ra thì tính là đã bấm, không còn báo "chưa chắc".
- Hộp hỏi xác nhận mở ra đúng lúc bộ điều khiển đang đọc cửa sổ thì được đọc lại và kể là dialog. Trước đây lần đầu trong một ứng dụng WPF vừa mở, chữ của hộp ấy nằm lẫn trong changes nên AI không biết phải trả lời nó.
- help('window'), help('app'), help('w') trả cách dùng openApp; help('tab'), help('t') trả cách dùng withTab. Trước đây các tên ấy bị báo là không có công cụ.

## 0.42.2 (25/12/2026)

Excel và Word đọc, ghi được cả tài liệu đang mở trong một lệnh, openApp mở được mọi ứng dụng Microsoft Store, và Antigravity thấy luật của Harness mà không mất lượt AI nào để mở tệp hướng dẫn.

- Excel đang mở: w.table('Tên trang') trả cả trang tính chứ không chỉ những ô đang hiện, w.fill({B2:3, D5:'=SUM(D2:D4)', A7:[[...],[...]]}) ghi nhiều ô rồi đọc lại hết, trả cả nội dung cũ trong was. Trước đây ghi ô qua giao diện của Windows là lỗi câm: Excel báo xong, đọc lại cũng thấy số mới, mà bảng tính không đổi và tệp lưu ra không có. Nay ghi thẳng qua mô hình đối tượng của chính Excel, vẫn ở chế độ nền: 3 ô và một công thức 0,13 giây, trang 300 dòng 0,12 giây.
- Chữ ghi vào ô được hiểu theo kiểu Việt Nam: 05/12/2026, 5-12-26 và 2026-12-05 đều là ngày 5 tháng 12, 15.000.000 và 1,5 là số, 0012345 giữ số 0 đầu. Chữ mà Excel tự đổi nghĩa (1/2 thành 2 tháng 1, 1E5 thành 100000, "- Gỗ MDF" thành công thức) thì ô giữ đúng chữ đã giao. Chữ "500.000" đọc được hai kiểu, 500000 hay 500, nên lệnh dừng và đòi ghi bằng số, không ghi sai 1.000 lần trong im lặng. Khối ô đang có nội dung thì không ghi đè nếu chưa có replace:true. Công thức lỗi, ô bị khóa, sai tên trang thì báo đúng ô nào.
- Word đang mở: w.edit([{old:'chữ đang có', new:'chữ mới'}]) thay đúng một chỗ, giữ định dạng quanh nó, tìm cả đầu trang, chân trang, khung chữ; có một đoạn không thấy hay thấy ở nhiều chỗ thì chưa sửa gì. w.read() trả cả văn bản.
- Tệp tải từ mạng về mở ở chế độ chỉ xem vẫn đọc được. Bấm Enable Editing thì Office đóng cửa sổ ấy và mở cửa sổ khác: w tự đi tiếp với cửa sổ mới của đúng tài liệu ấy, không báo cửa sổ đã đóng. Màn đăng nhập nhường cho cửa sổ chính cũng vậy.
- Mở lại một tài liệu đang mở trong Excel, Word thì trả ngay cửa sổ ấy (vài phần nghìn giây, trước là 3,5 giây), nhận theo đường dẫn chứ không chỉ theo tên. Hai tệp Word cùng tên ở hai thư mục không còn lẫn vào nhau; Excel không mở được hai tệp cùng tên thì báo ngay tệp nào đang mở. Cửa sổ do chính việc ấy mở lúc trước không còn bị gọi là cửa sổ của người dùng.
- Một nút biến mất đúng lúc bấm không còn bị bấm lần nữa. Có hộp thoại hay cửa sổ vừa đóng thì coi là đã bấm, không có dấu hiệu nào thì nói là chưa chắc.
- w.click('Font > Bold') bấm đúng nút nằm trong ngăn vừa bung ra. Trước đây ngăn bị đóng ngay trước cú bấm nên báo đã bấm mà không có gì xảy ra.
- Ứng dụng Microsoft Store được gọi bằng lệnh của Windows có trả về đúng tiến trình. Photos (chạy bằng OneDrive.App, nằm ngoài thư mục của Store) mở xong nhận ra ngay; ứng dụng đang mở sẵn như Clock thì trả lại đúng cửa sổ ấy thay vì chờ hết giờ rồi báo lỗi.
- openApp chạy qua một chương trình trung gian không còn nhận nhầm cửa sổ. Trước đây sau 0,5 giây nó nhận luôn một cửa sổ khác cùng chương trình, và một trang vừa đổi tên thành "(1) Facebook" bị coi là tài liệu tên "1". Nay còn tiến trình con thì chờ, mở một tài liệu thì chỉ nhận cửa sổ mang tên nó, số trong tham số không phải tên tệp. Ứng dụng đời cũ (Delphi, VB6) có cửa sổ chính thuộc về một cửa sổ vô hình cũng được nhận ra.
- Mở một tài liệu mà chương trình vừa chạy còn sống nhưng chưa có cửa sổ thì chờ thêm tới 40 giây. Gặp khi trong máy còn một Excel kẹt lại không cửa sổ: lần mở sau mất gần 40 giây, trước đây hết 20 giây là báo lỗi.
- Chương trình vừa chạy đã tắt vì lỗi của chính nó thì báo sau vài giây kèm mã lỗi, không chờ hết 20 giây. Màn chào của Office không còn bị nhận nhầm là cửa sổ tài liệu.
- Antigravity không đưa hướng dẫn của máy chủ vào ngữ cảnh mà ghi ra tệp instructions.md để AI tự mở. Đo trên 128 việc: 74 việc không mở nên không thấy luật nào, 50 việc mở kèm script đầu, 4 việc mất riêng một lượt AI. Nay những luật việc gì cũng cần nằm ngay trong mô tả code_run, bản đầy đủ lấy bằng await help('rules'). Claude, ChatGPT và client khác vẫn nhận hướng dẫn như cũ.

## 0.42.1 (25/12/2026)

Dùng được cả ứng dụng tự vẽ giao diện mà không phải gửi ảnh cho AI, bớt một lượt AI ở đầu mỗi việc, và hết hai chỗ làm cả Harness đứng nhiều giây.

- Chữ nằm trong hình: chỗ nào cây giao diện của Windows không kể gì thì đọc từ hình của cửa sổ bằng bộ nhận chữ có sẵn của Windows, ngay trên máy. w.form() in chữ ấy theo hàng, w.click('Duyệt đơn') tìm rồi bấm vào giữa nó, w.waitText và w.read cũng thấy, w.shot() kèm tọa độ của từng chữ. Trước đây AI phải chụp ảnh, nhìn, rồi đoán tọa độ: hai lượt AI cho mỗi cú bấm.
- Bộ nhận chữ của Windows chưa có tiếng Việt nên phép so chữ riêng (src/drawn-text.ts) cho chữ có dấu được sai, còn chữ không dấu và chữ số phải đúng: "Ô 5" không nhận nhầm "Ô 6", "Đồng ý" không nhận nhầm "Đóng", nút "Duyệt đơn" không nhận nhầm câu "Chưa duyệt đơn nào". 650 nhãn thử đủ màu nền và cỡ chữ: tìm đúng 95%, bấm nhầm 0.
- Mỗi hình đọc hai lượt chạy cùng lúc rồi ghép; không thấy nhãn thì đọc thêm hai cỡ khác. Sau lần đầu chỉ đọc lại phần hình vừa đổi: 0,1 giây thay vì 0,5 giây. Một cú bấm trong ứng dụng tự vẽ mất 0,2 đến 0,6 giây.
- Cổng chặn thanh toán xét cả chữ trong hình tại điểm sắp bấm.
- openApp chỉ nhận cửa sổ chắc chắn của lần mở ấy: của chính tiến trình vừa chạy, con cháu nó, đúng gói ứng dụng Microsoft Store, hoặc có tên tài liệu trên tiêu đề. Trước đây một cửa sổ khác hiện ra đúng lúc đang chờ có thể bị nhận nhầm rồi bị gõ vào. Không chắc thì báo lỗi kèm những cửa sổ vừa hiện chứ không đoán. Màn chờ lúc khởi động không còn bị coi là cửa sổ chính, và ứng dụng nặng còn đang nạp thì được chờ thêm.
- Mở ứng dụng Microsoft Store theo tên (Máy tính) đã nhận ra cửa sổ của nó; trước đây cửa sổ mở rồi mà vẫn báo không thấy.
- Cửa sổ đang dùng đã đóng thì lỗi kể luôn ứng dụng ấy còn những cửa sổ nào.
- Mô tả code_run nói rõ script đầu tiên mở luôn ứng dụng, trang hay tệp cần xem. Đo trước đó: 8 trên 10 việc trong ứng dụng Windows, script đầu chỉ để hỏi cách dùng. Antigravity không cắt mô tả nên nhận sẵn cách dùng các lệnh ấy (khoảng 120 token), khỏi gọi help trước. w.shot() nhắc rằng chữ trong hình bấm được luôn, khỏi mở ảnh ra xem.
- Phần tự dọn tệp tạm đọc và xóa qua luồng phụ của Node. Trước đây xóa 1.456 thư mục tạm làm cả Harness đứng 7 giây.
- Mã nhận dạng của bản đang chạy được băm một lần cho cả tiến trình, không băm lại cho từng kết nối (0,3 giây mỗi lần, lúc ổ đĩa bận tới 5,6 giây).

## 0.42.0 (25/12/2026)

Dùng ứng dụng Windows ngay trong code_run, không chụp màn hình từng bước và không dùng chuột, bàn phím của người dùng. Hướng làm rút ra từ OpenAI Skydive và các nghiên cứu cùng lúc: 75 đến 94% thời gian của computer use kiểu cũ là chờ AI nghĩ giữa hai cú bấm, nên bớt lượt AI thì lợi hơn bấm nhanh. Cách dùng và các lớp: docs/COMPUTER_USE.md.

- openApp("tên hoặc tệp"), useApp("chữ trên tiêu đề"), apps() trong script. Cửa sổ được đọc thành chữ: w.form() trả ô, nút, thẻ, menu, bảng, danh sách trong vài trăm ký tự; w.fill({'Nhãn':giá trị}) điền nhiều ô rồi đọc lại hết; w.click('Nút') bấm đúng một lần rồi trả về những dòng vừa đổi và hộp thoại vừa mở. Cùng tên lệnh với t của một tab Chrome, dùng chung mã tìm nhãn và kiểm lại.
- w.click('Xóa',{confirm:'chữ phải có trong câu hỏi'}) bấm luôn nút đồng ý của câu hỏi hiện ra sau đó, chỉ khi câu hỏi đúng là về thứ ấy.
- Bộ điều khiển nền mới (workers/desktop-worker.cs): một tiến trình chạy sẵn, đọc cả cửa sổ bằng một lượt UI Automation. WinForms, Win32, WPF, Electron và Chromium; ô ngày giờ, danh sách nghìn dòng, menu chuột phải, hộp mở và lưu tệp.
- Chạy ở nền: cửa sổ mở ra nằm sau cửa sổ đang dùng, ứng dụng tự nhảy lên trước thì bị đưa về sau. Người dùng đang gõ trong chính cửa sổ đó thì lệnh chờ.
- Ứng dụng nhắn tin kiểu Electron: đọc đúng danh sách trò chuyện, tin nhắn, chỗ soạn tự khóa khi mất tiêu điểm; gõ xong thì báo cho ứng dụng là không ai đang nhìn nó, để tin mới vẫn hiện thông báo.
- Cổng chặn nằm ở máy chủ (src/desktop-apps.ts), không nằm trong script: nút, menu, điểm trên ảnh, phím ENTER dẫn tới thanh toán đều bị từ chối; ô mật khẩu, OTP, số thẻ chỉ người dùng nhập; chữ đang soạn dở và cửa sổ có từ trước không bị ghi đè hay đóng; trình duyệt, ứng dụng AI, cửa sổ dòng lệnh, trình quản lý mật khẩu và chính Harness đứng ngoài.
- w.shot() chụp được cửa sổ đang bị che, đúng cỡ cả với ứng dụng đời cũ mà Windows phải kéo giãn; w.click({x,y},{label}) bấm theo ảnh đó cho chỗ ứng dụng tự vẽ.
- Bộ điều khiển đi cùng bản phát hành: thư mục workers/ được chép vào release và tính vào mã nhận dạng bản.
- Mô tả code_run vẫn dưới 2.048 ký tự.
- npm test chạy trong thư mục tạm riêng rồi xóa nó (scripts/run-tests.mjs). Trước đây mỗi lượt để lại hơn 300 thư mục trong Temp của Windows; phần tự dọn sau 24 giờ chỉ nhận ra một phần tên, số còn lại nằm đó mãi.
- Đo bằng Antigravity trên bốn việc giống hệt nhau (nhập đơn, sửa kho, ứng dụng tự vẽ, nhắn tin), máy tự chấm, hai kiểu đều đúng cả bốn: chụp màn hình từng bước 232 giây, 34 lượt AI, 231.000 token quy đổi mỗi việc; đọc thành chữ 65 giây, 4,5 lượt, 67.000 token. Khoảng 80% thời gian còn lại là AI nghĩ.

## 0.41.3 (25/12/2026)

- Chat Antigravity dài thì hiện dưới câu trả lời một câu nhắc người dùng gõ /compact (scripts/antigravity-long-chat.mjs, chạy bằng hook của Antigravity). Mỗi lượt gửi lại cả chat nên đây là chỗ tốn nhất: trên 79 chat thật, 15 chat vượt 150.000 token chiếm 74% chi phí. Câu nhắc chỉ người dùng thấy, mô hình không nhận nên không tốn token. Cách bật ghi ở đầu tệp.
- Hai việc cùng dùng Chrome không còn chen vào chữ của nhau. Mỗi phím gõ thật là một lệnh riêng nên việc khác bấm được vào giữa hai phím: sáng 25/12 script hẹn bài gõ 11:30 ra 11:00 vì một cú bấm 7,5 giây của việc khác chen giữa số 3 và số 0 (script đọc lại thấy sai nên tự dừng, không hẹn nhầm). Nay sau mỗi phím, hàng gõ giữ chỗ 1,5 giây cho phím kế tiếp của đúng việc đó; việc khác chờ tối đa 10 giây rồi vẫn tới lượt. Từ 10/12 có 155 phút hai việc cùng gõ hay bấm thật.
- Chụp trang, mở tab, liệt kê tab không còn hỏng khi việc khác đóng một tab. Các lệnh này mượn đường của một tab bất kỳ đang mở; tab đó đóng thì lệnh báo "tab closed before the DOM command completed" dù Tiện ích vẫn làm xong. Tiện ích 0.5.49 cũng không bắt lệnh mở và liệt kê tab chờ sau lệnh đang chạy của tab cho mượn đường.
- brain_start đưa trọn phần "Hay sai ở đâu" của quy trình. Việc tự học mỗi đêm chèn lên đầu một dòng lỗi mới chọn theo tên công cụ, thường không dính gì tới việc đang làm: ở 14 trên 26 quy trình dòng đó chiếm khoảng 210 trên 300 ký tự, còn điều hay sai bị cắt giữa chữ.
- Tệp làm trong máy ảo của Claude được gửi thẳng sang máy thay vì gõ lại thành base64. Từ 10/12 có 129 script gõ kiểu đó; riêng 13 lượt dựng phim 3D ngày 22 và 23/12 gõ 402.000 ký tự, khoảng 300.000 token đầu ra, và có lần sai một ký tự phải dò lại. Hướng dẫn máy chủ nay dặn trước: dùng device_commit_files vào một thư mục đã nối với phiên. Script base64 đầu tiên của mỗi chat cũng được mách cách đó: thư mục đã nối nào cũng nhận được, rồi chép sang chỗ cần.
- npm test không chạy khi máy đang xuất phim. Sáng 25/12 bộ thử chạy cùng lúc làm máy cạn bộ nhớ ảo, phim đứng giữa chừng và phải xuất lại từ đầu. Cần chạy gấp thì đặt NHD_TEST_KHI_XUAT_PHIM=1.
- Mô tả code_run gửi cho Claude dài 2.096 ký tự từ bản 0.41.1, quá mức 2.048 nên có thể mất phần đuôi là danh sách script đã lưu. Nay rút lời, dài nhất 2.047.
- Tệp PDF đầu tiên sau khi khởi động không còn làm cả Harness đứng. Thư viện đọc PDF nạp lần đầu ngay trên luồng chính: sáng 25/12, lúc máy đang xuất phim, một tệp 190 KB bắt mọi AI chờ 4,4 giây. Nay Harness nạp sẵn một phút sau khi khởi động (src/pdf-js.ts).
- Chỉ mục tài liệu bỏ qua thư mục nháp _tmp ở mọi tầng, không chỉ ở tầng đầu của dự án. Có dự án 299 trên 1.474 tệp trong chỉ mục là tệp nháp dựng phim; từ 14/12 loại này chiếm 500 trên 3.405 lần nạp nền và hơn nửa số lần nạp hỏng. Lần đồng bộ đầu tiên gỡ chúng khỏi chỉ mục, tệp gốc giữ nguyên.
- Sổ code_run và dashboard ghi đúng số chữ AI nhận. Từ 0.41.0 câu trả lời là chữ thuần nhưng sổ vẫn đếm theo JSON của bản cũ nên cao hơn thật khoảng 1,5 lần (đo lại trên 142 lượt thật: 470.127 ký tự JSON, AI nhận 304.735).
- coc_coc_tab nhận action "new" và "create" như "open". Lời mách về cách bấm theo nhãn không còn hiện khi script chỉ nhắc tên công cụ trong chữ.

## 0.41.2 (24/12/2026)

- Một tab Chrome treo giữa lệnh không còn kẹt mãi. Trước đây hàng đợi của tab đó chờ câu trả lời không bao giờ tới: lệnh đóng tab cũng xếp sau nên tab nằm lại, và Tiện ích tưởng mình đang bận nên không tự nạp bản mới. Gặp thật ngày 24/12: một tab tìm kiếm kẹt từ 11:41, tới đêm Tiện ích của hồ sơ Chrome đó vẫn ở bản cũ. Nay lệnh đóng chạy ngay khi lệnh trước hết hạn, lệnh khác chờ thêm 30 giây để không chen vào chữ đang gõ dở. Tiện ích 0.5.48.
- wait(ms) chờ đúng số mili giây được xin, miễn còn trong giờ của script (timeout_ms, tối đa 10 phút). Trước đây quá 60 giây thì lặng lẽ cắt còn 60 giây, nên script đọc trang khi trang chưa xong. Trong 2.407 lần chờ thật có 5 lần bị cắt như vậy.
- Lệnh PowerShell có chữ tiếng Việt chạy nhanh hơn 2 đến 5 giây và không còn làm cả Harness đứng theo. Trước đây lệnh có dấu đi bằng -EncodedCommand; gặp lệnh kiểu này lần đầu thì Windows giữ lại để quét, mà Harness mở tiến trình ngay trên luồng chính nên mọi AI khác cũng phải chờ. Đo trên máy: 16 lệnh có dấu chặn tổng cộng 80 giây, nay dưới 6 giây, kết quả giống hệt. Từ 10/12 tới nay có 454 lệnh như vậy. Lệnh có dấu dài trên khoảng 12.000 ký tự trước đây không mở được (ENAMETOOLONG), nay chạy được. Sửa tệp Word, Excel đang mở cũng đi đường mới.
- Script đọc được kết quả công cụ dưới vài tên AI hay đoán: content cho text, exitCode cho code, matches cho passages, result cho ket_qua. Trước đây nhận undefined mà không có báo gì.

## 0.41.1 (24/12/2026)

Sửa các lỗi lộ ra khi thử lại mọi nhóm tool trên bản 0.41.0, và một hướng mới để Claude khỏi tốn lượt hỏi thăm việc dài.

- Claude tự nhận kết quả của script dài (src/mcp-modern.ts, tắt sẵn). Trước đây script chạy quá 50 giây chỉ trả job_id, rồi AI phải gọi code_job_wait trung bình hai lượt để hỏi, mỗi lượt đọc lại cả cuộc trò chuyện. Harness nay nói được bản giao thức MCP 2026-07-28 cùng phần mở rộng tasks: script dài trả về một "task", ứng dụng tự hỏi thăm mà không dùng tới AI, xong thì đưa thẳng kết quả. Bấm Dừng thì script dừng thật, kể cả qua tunnel. Kết quả giữ 8 ngày, đọc lại được sau khi Harness khởi động lại. Đã thử bằng client chính thức 2.6.0 và bộ kiểm chính thức của MCP. Bật nóng: PATCH /api/config {clientProfile:{tasks:true}}; tắt bằng false để chat đang chạy không đứt; chưa bật thì Harness trả lời y như trước. GET /api/harnesses, mục modern, cho biết ứng dụng nào đã hỏi bản mới.
- Cổng MCP trên máy (39104) từ chối yêu cầu mang Origin của trang web lạ. Cổng này không có mật khẩu vì chỉ nghe trên máy, nhưng một trang web trỏ tên miền của nó về 127.0.0.1 vẫn gọi tới được. Cầu stdio, tunnel và script trên máy không gửi Origin nên không đổi gì.
- Tab Chrome để nền lâu bị đóng băng không còn làm lệnh đọc trang, chụp hay bấm treo tới hết giờ: Tiện ích đánh thức tab trước khi làm. Tiện ích 0.5.47.
- Tệp không có: lỗi nói rõ đường dẫn, thư mục nào có thật gần nhất và tên gần giống trong đó, thay cho câu ENOENT trần. fs_stat vẫn báo lỗi như cũ khi tệp không có, vì nhiều script đã lưu dựa vào đó.
- Ghi chú [incomplete] không còn hiện khi chính script xin ít (max_chars, limit nhỏ) hay khi đọc từng phần bằng t.read, t.readAll, t.waitText.
- retry(tools.fs_stat, args) chạy được; trước đây chỉ nhận tên tool dạng chữ. Lệnh ghi vẫn bị từ chối.
- Kết quả dài và nhật ký chạy nền do Harness tự đặt tên trong thư mục tạm được dọn vào Thùng rác sau 3 ngày. Tệp của người dùng và của AI ở cùng chỗ giữ nguyên.
- Kho nhớ dự án không còn nhận tệp nháp hoặc tệp nằm ngoài dự án; context_recall không chỉ rõ dự án thì ghi chú là đang đọc dự án nào.
- Tự đồng bộ chỉ mục tài liệu không đọc lại mãi các tệp không đọc được (PDF ảnh quét, tệp quá dài) sau mỗi lần khởi động.
- Đường tunnel đang chạy bằng khóa của lần trước: Harness nối vào để xem trạng thái ngay (attached) thay vì thử mở lại 15 giây rồi ghi start_failed; nút Dừng nay dừng được thật.

## 0.41.0 (24/12/2026)

Code mode đo lại bằng Antigravity thật trên 11 loại việc có đáp án sẵn (tệp, nhật ký dài, Excel, Word, PDF, sửa mã, tra web, lệnh chạy lâu, đường dẫn sai dấu, tài liệu dài, gộp biên bản). Bản 0.40.2 tốn token hơn cả cách gọi từng tool; các sửa dưới đây lấy từ chỗ tốn thật trong nhật ký.

- Trả lời AI bằng chữ thuần thay cho JSON bọc hai lớp: danh sách thành bảng, phần giống nhau nói một lần, lệnh máy chỉ còn chữ màn hình và mã thoát, lỗi chỉ đúng dòng của script và nói việc nào đã làm xong. ChatGPT, Codex, script trên máy (nhd-code-mode, node, Python) và client lạ vẫn nhận JSON như cũ; ChatGPT từng nhận về {} khi tool chỉ trả chữ, muốn thử thì thêm tên vào clientProfile.textClients. Tắt nóng: PATCH /api/config {clientProfile:{output:"json"}}.
- code_run nhận thẳng Python và PowerShell (lang py, ps); mã Python gọi được tool của harness bằng tools.fs_read(path=...), qua cùng các cổng chặn.
- Mô tả code_run có sẵn tham số và hình dạng kết quả của các tool hay dùng, cùng luật gọi brain_start ở script đầu tiên. Hướng dẫn máy chủ còn dưới 4.096 ký tự (Claude Code cắt ở mức này). Claude nạp sẵn code_run (_meta anthropic/alwaysLoad).
- Script chạy lâu trả lời trong một lượt: Antigravity chờ tới 150 giây, Claude tới 110 giây qua luồng SSE có nhịp giữ đường truyền; ChatGPT giữ 50 giây như cũ. Đổi nóng bằng clientProfile.answerMs và clientProfile.stream. Ứng dụng nối qua cầu stdio khai được thời hạn của chính nó bằng NHD_MCP_TIMEOUT_S trong env, đặt cạnh timeoutSeconds của Antigravity: khai 600 thì một việc 9 phút trả lời trong một lượt.
- Bấm Dừng trong ứng dụng dùng cầu stdio (Antigravity) thì script dừng thật. Trước đây lệnh hủy rơi mất và script làm tiếp sau lưng.
- last() trả lại kết quả các lượt vừa xong khi câu trả lời bị rơi trên đường truyền.
- Tham số sai tên hoặc vượt trần được đổi về đúng thay vì bị bỏ im lặng hay hỏng cả lượt; gọi thẳng một tool chỉ đọc thì chạy luôn thay vì từ chối.
- fs_edit mới: sửa vài chỗ trong tệp chữ mà không gửi lại cả tệp, giữ kiểu xuống dòng. fs_read, fs_list, office_read trong script không còn cắt âm thầm.
- brain_start xếp hạng quy trình theo cụm từ thay vì đếm từng âm tiết bỏ dấu (src/brain-rank.ts). Chấm trên 241 yêu cầu thật: đưa nhầm quy trình 62 lần còn 9; không chắc thì để trống và đưa danh sách gần giống.
- Bảng Excel dài không còn trả trăm dòng đầu rồi cắt: hai mươi dòng mẫu, hai dòng cuối, và mỗi cột một dòng (kiểu, khoảng giá trị, ô viết sai kiểu nằm ở dòng nào, ô trống) đọc từ mọi dòng (src/code-run-sheet.ts). Bản tả không đoán dòng tiêu đề; 12.000 bảng ngẫu nhiên có bộ đọc lại từng câu, không câu nào sai.
- Bớt đứng máy: không đếm lại cả kho nhớ ở mỗi lượt gọi, không dựng ảnh sức khỏe chat khi không ai xem, dò Word qua PowerShell chạy sẵn. Lệnh máy thứ tư xếp hàng thay vì bị từ chối.
- Hạn chót của script không còn bị mất khi đồng hồ Node reo sớm một mili giây.
- Kết quả script không còn bị rơi khi Harness đang bận ("Tiến trình mã thoát (0) trước khi trả kết quả"): tiến trình con chỉ thoát khi đã ghi xong lá thư cuối. Lòi ra khi thử bền với sáu client gọi cùng lúc; đo riêng trên Windows, kết quả từ 100.000 ký tự khi luồng chính bận từ 60 ms rơi 3 đến 6 trên 6 lượt, nay đủ 72/72. Cũng không rơi khi một lệnh không được chờ trả lời đúng lúc script vừa xong ("write EPIPE").
- Script mở nhiều lệnh rồi chờ từng cái: một lệnh hỏng trước lúc được await không còn làm tắt cả tiến trình và mất kết quả. Script tự nhận lỗi được thì đi tiếp; tới lệnh kế mà lỗi vẫn chưa ai nhận, hay script chỉ còn chờ chính việc đã hỏng, thì dừng và nói rõ, để không bấm nút sau một ô điền hỏng và không treo tới hết giờ. Map, Set, Error và BigInt trong giá trị trả về hay log ra chữ đọc được thay vì {}.
- Lỗi "Bad Gateway" lúc máy bận: Harness đóng kết nối rảnh sau 5 giây trong khi cloudflared dùng lại kết nối tới 90 giây, nên lượt gọi đến đúng lúc đó bị rơi. Nay giữ kết nối 95 giây.
- Harness không còn đứng 4 đến 65 giây mỗi 5 phút: phần tự đồng bộ chỉ mục tài liệu quét cả ba thư mục trong một mạch trên luồng chính (đo được 20 giây), và quét lại mỗi khi một thư mục nháp hay chính kho chỉ mục thay đổi. Nay đọc từng thư mục ở nền, tệp chưa đổi thì không kiểm đường dẫn lại, chỉ thư mục mới hoặc đổi tên mới phải quét lại; lần đứng lâu nhất còn 0,02 giây. Tệp tạm bị xóa cũng không còn gọi Python để gỡ khỏi chỉ mục.
- Làm việc với trang web theo chữ hiện trên trang (src/code-run-form.ts), có trong withTab, openTab và useTab: t.form() liệt kê ô và nút, t.fill({'Nhãn':giá trị}) điền nhiều ô rồi đọc lại hết, t.upload(tệp), t.click('Nút',{waitText}) bấm đúng một lần rồi chờ chữ mới hiện. Nhãn phải đúng cả nhãn, trùng nhãn thì từ chối và kể từng chỗ; giá trị trang tự đổi, cắt bớt hay trả lại thì báo khác thay vì báo xong. Đi qua lệnh trình duyệt như cũ nên các cổng chặn thanh toán, mật khẩu, chủ tab và tin nháp giữ nguyên. openTab mở tab và để mở cho script sau; câu trả lời nhắc tab nào còn mở. Đã thử điền trên trang soạn bài Business Suite thật (không lưu, không đăng): chữ, công tắc đặt lịch, ngày, giờ trong một lệnh 4,7 giây.
- coc_coc_upload_file và coc_coc_save_image bị từ chối thì nói luôn thư mục nào được phép và phải làm gì tiếp.
- Kết quả lệnh trình duyệt viết cho AI đọc bỏ khối trang chín dòng, mức rủi ro mặc định và các ô trống của từng điều khiển (src/code-run-tidy.ts). Script và client nhận JSON vẫn thấy đủ.
- Quên await trong giá trị trả về thì script chờ nốt thay vì trả {}; quên await ở chỗ khác thì câu trả lời nói rõ lệnh nào chưa kịp chạy.
- AI vừa xem một biểu mẫu mà chưa điền thì câu trả lời kèm một dòng cách điền, tải ảnh và bấm nút, đúng một lần cho mỗi cuộc trò chuyện; script tự soi trang rồi tự lọc selector để bấm, gõ cũng được chỉ cách theo nhãn một lần. In mã nguồn của một lệnh, như String(t.fill), hay hỏi help('fill') thì ra cách dùng. t.form() in giá trị nào cũng có ngoặc kép, bài dài thấy cả câu đầu lẫn câu cuối: đo thấy AI tự kiểm theo hai dấu hiệu này rồi mới dám bấm.
- t.read() trả chuỗi, và .text trên chuỗi đó vẫn đọc được: 169 trên 267 script thật viết như vậy, có script nhận về trang trống mà không báo lỗi.
- brain_start chưa chắc quy trình nào thì không kể cổng kiểm của các ứng viên (có lúc thêm 1.500 chữ không liên quan); tri_thuc op=get đưa đủ định nghĩa cổng của quy trình được chọn.
- AI gọi thẳng workstation_health nhận vài dòng nói cái gì đang hỏng thay cho cả bản kiểm 87.000 ký tự (khoảng 30.000 token mỗi lượt). Script trong code_run vẫn lấy được bản đầy đủ.
- outlook_search không có query thì trả thư mới nhất thay vì báo lỗi.
- Sửa thêm sau khi luồng khác soát lại mã: fs_edit không để lại ký tự \r thừa ở tệp Windows; Python gọi tool cũng bị giới hạn số lệnh, lệnh dở dang được nói rõ; việc chạy nền giữ danh sách lệnh đã xong; Excel quá lớn được rút gọn thay vì cắt ngang; lỗi trong script đã lưu chỉ đúng tệp và dòng.

## 0.40.2 (23/12/2026)

- Luật chặn thanh toán không còn chặn nhầm lệnh chỉ vì tên tài liệu có chữ "thanh_toan". Trước đây chuỗi đứng ngay sau dấu "(" trong mã (t("...thanh_toan.docx")) bị coi là tên lệnh. Nay tên tài liệu hoặc ảnh trong ngoặc của một hàm được coi là dữ liệu. Không miễn: tên hàm, script, trang web, đường dẫn máy chủ, và mọi đoạn mã có gọi mạng hay lái trình duyệt. Test: test/payment-file-name-argument.test.mjs.

## Tiện ích 0.5.46 (22/12/2026)

- Máy chủ không đổi (không cần khởi động lại): cửa sổ công cụ không còn nhảy lên đè cửa sổ Chrome khác khi mở thêm tab. Trước đây tab mới tạo với active: true nên Chrome trao tiêu điểm nhập cho trang mới; các hồ sơ Chrome chung một tiến trình nên Windows đưa cả cửa sổ lên trước. Nay tạo tab nền rồi mới chọn tab đó trong cửa sổ công cụ. Bài kiểm tự động đạt; đã thử trên máy thật 22/12 19:14: mở tab 5 lần khi cửa sổ Chrome khác đứng trước, cửa sổ công cụ không lên trước lần nào.

## 0.40.1 (19/12/2026)

- Tiện ích 0.5.45, máy chủ không đổi (không cần khởi động lại): thử coc_coc_point trên Canva thật thấy thanh "đang được gỡ lỗi" của trình duyệt hiện ra khi gắn debugger làm khung trang co 559 → 503 px giữa lúc chụp và lúc bấm, Canva dàn lại nên điểm bấm lệch. Nay coc_coc_point giữ phiên debugger thêm 45 giây giữa các lần gọi (thanh không bật tắt liên tục, ảnh và cú bấm cùng một bố cục) và mới gắn thì chờ khung trang đứng yên rồi mới chụp/bấm. Lệnh khác cần debugger trên tab đó tự nhận lại phiên. Đã thử trên Canva: bấm chọn chữ, kéo chữ 40 px, CTRL+Z hoàn tác, nháy đúp vào chữ, gõ " Thử ✓" (Unicode), ESCAPE, CTRL+Z trả về như cũ; chụp ~0,6 s, mỗi thao tác ~1 s kèm ảnh sau.

## 0.40.0 (19/12/2026)

- coc_coc_point mới (tiện ích 0.5.44): chụp tab rồi bấm, nháy đúp, chuột phải, kéo thả, lăn chuột, gõ chữ Unicode hoặc phím (CTRL+Z, DELETE...) đúng tọa độ trên ảnh, cho Canva và trang vẽ trên canvas. Ảnh được thu về đúng cỡ CSS của trang nên tỉ lệ phóng to/Windows scaling không làm lệch điểm; mỗi tọa độ gắn shot_id, trang đổi địa chỉ hay đổi khung thì từ chối trước khi bấm. Chạy qua debugger của tab, không đụng chuột/bàn phím thật. Sau mỗi lần làm trả ảnh sau, shot_id mới và so_sanh (có đổi không, % đổi, vùng đổi, có đổi gần điểm bấm không). Thứ nằm dưới điểm bấm vẫn qua đủ luật chặn cũ; gõ vào ô nhạy cảm hoặc ô trong khung khác nguồn bị từ chối. grid:100 vẽ lưới có số để chọn tọa độ.
- Gộp luôn các sửa tiện ích 0.5.38–0.5.43 (dom-bridge.js) trước đây chưa commit.

## 0.39.4 (19/12/2026)

- Luật chặn thanh toán bớt bắt nhầm (19/12 không sửa được ô chữ Canva chỉ vì ô có chữ "Alipay"). Giờ chỉ chặn theo việc control làm: bấm nút/link thanh toán, đặt mua, chuyển tiền, xác nhận giao dịch; link tới cổng thanh toán; gõ vào ô số thẻ, CVV, số tài khoản, số tiền chuyển; ô mật khẩu/OTP như cũ. Chữ trong ô soạn, ô văn bản, thiết kế Canva (Alipay, WeChat Pay, MoMo, "thanh toán"...) không còn bị chặn. Tên cổng thanh toán trong lệnh terminal chỉ chặn khi lệnh gọi mạng, mở địa chỉ hay chạy chương trình (tìm chữ trong mã nguồn không còn bị chặn).

## 0.39.3 (19/12/2026)

- coc_coc_tab: chế độ nền không còn chặn đóng/chuyển trang tab do chính harness mở trong phiên này khi tab đó lỡ thành tab đang hiện của cửa sổ thường (19/12 Claude mở tab Business Suite bằng action=open, tab thành active và không đóng được). Tab mình bỏ quên từ phiên trước: close kèm allow_user_tab=true. Tab của người dùng vẫn được bảo vệ như cũ.

## 0.39.2

- bao_khi_xong, second real run on the Claude project chat: it pressed "Gửi phản hồi" (the feedback button at the top of the page) instead of the composer's "Gửi", because the Send pattern matched any label starting with "gửi" and also the "message actions" button of an old message whose text contained "gửi tin". Send is now only a button named exactly Send / Send prompt / Send message / Gửi / Gửi tin nhắn, within 150 px vertically of the composer, nearest first. Checked on the page: the composer's Gửi (x 781, y 453) is the one picked.

## 0.39.1

- bao_khi_xong, first real run on the Claude project chat: the message was pasted but Send was pressed 0.8 s later, before the page took the pasted text, so it stayed in the composer (reported loi_bao). Now it waits 1.5 s after pasting (6 s after reopening a tab), checks the left-most composer, and presses Send once more if the text is still there. Tried by hand on the same page: paste, 1.5 s, Send, composer empty and message posted.

## 0.39.0

- Harness now tells the AI when long work is done, so it stops asking. The logs showed AI clients re-checking unfinished work over and over: since 11/12, 173 code_run scripts called code_job_wait, 47 asked code_job status and 27 called tim_khach "xem", because one MCP call is cut at about 60-85 s and code_job_wait waits 45 s at most; a 20-minute tim_khach run cost ChatGPT a full turn every minute. New code_job op "bao": `code_job({op:'bao', job_id})` (a code_job or a detached code_run) or `code_job({op:'bao', tep, khi_co, doc, task})` (a script that runs its own process and writes a status file, matched by a regular expression on a write made after registering). The AI then ends its turn; when the work ends (or after het_gio_phut, default 3 h, max 12 h, reported as not finished) the harness pastes one message "[Harness báo] Việc "…" đã XONG lúc …. Đọc kết quả bằng: … (Tin tự động của harness NHD, không phải lệnh mới của anh Đức.)" into the chat and presses Send, in the background (coc_coc tools, agent window when the tab must be reopened, no OS mouse or keyboard). kenh "chatgpt" (default) finds the ChatGPT web conversation tab in Chrome at registration (the only one, or the only one still answering), or takes url; kenh "claude" takes a claude.ai url (the project chat). It waits up to 10 minutes while the AI in that tab is still answering, never overwrites text already in the composer (a draft of the user: reported loi_bao instead), sends once per watch and keeps the watch list in <dataDir>/bao-khi-xong.json so pending watches survive a restart. bao_ds lists, bao_huy {ma} cancels. The detached code_run note and every unfinished code_job_wait answer now point to op bao. The ChatGPT desktop app / Codex cannot receive such a message (no background input): use kenh claude there. Saved script tim_khach takes bao: 'chatgpt' or { kenh: 'claude', url } on viec 'chay'. Requested by Đức. 4 tests.

## 0.38.1

- Real keys and real clicks now reach controls inside frames (browser extension 0.5.37; the server is unchanged, so no restart). coc_coc_action type/press/click with real input used to stop with "real_keys_frame_unsupported" when the control sat in an iframe, for example the quantity and price cells of a VNPT Invoice line, which only take real keystrokes. Now: a same-origin frame is walked from the top page (frameElement chain, each document must have the next iframe under the point); a frame from another origin plans its own target and learns its place on the page from its parents by postMessage (a direct child of the top page is re-measured by the top page, so a page script cannot move the click), and the top page keeps the plan id and checks that the iframe is under the point, also through open shadow roots. The browser routes the CDP mouse and keys into the frame, still in the background (no OS mouse, keyboard or tab activation). After typing, the value is read by the frame's own bridge (after.inFrame: true). If focus() is refused inside a cross-origin frame, one trusted click on the control's centre gives it focus. A trusted mousemove that lands outside the planned control stops before the press (pointer_landed_elsewhere). insert_text (native text) stays top-frame only (native_text_frame_unsupported). Tried on MDN (cross-origin mdnplay iframes: 1250000 and 5472 typed into number inputs, with and without x_ratio), W3Schools tryit (same-origin iframe: type, press, BACKSPACE, real click) and ng.ant.design input-number with a $ formatter (value reformatted to "$ 10,050"). Test: test/v0381-real-keys-frame.test.mjs.

## 0.38.0

- Edit Word and Excel files while they are open. office_apply_edit used to fail with "EBUSY: resource busy or locked" when the file was open in Word or Excel, so AI clients asked the user to close it. Now, when the file is locked, the edit goes to that very document inside the running Office (found by its full path in the Running Object Table, not the document in front of the user), through COM, in the background: no Activate, no mouse, keyboard or clipboard. Word replace_text walks every story (body, headers, footers, text boxes), handles text that Word split into runs, is recorded as one undo step ("NHD: thay chữ", Ctrl+Z undoes it) and reports replacements and what is left. Excel set_cell writes Value2 (null clears). Unsaved typing is never lost: with save=auto (new optional field of office_preview_edit, default) the file is saved only when it had no unsaved changes; otherwise the edit stays in the window, unsaved, and the result says so (save=always saves both, save=never never saves). A busy Office (a cell being typed in, an open dialog) is retried for about 6 s and then reported instead of forced; read-only documents, a find text over Word's 255-character limit, a missing sheet and a file locked by something other than Word/Excel are reported with a code and nothing is changed. office_preview_edit says dang_mo: true when the file is open. A backup copy is still taken first. Tried on the machine with a document and a workbook open (about 1-4 s per edit). Requested by Đức. 4 tests.

## 0.37.1

- tinh_toan op cot: a formula cell with no saved result (file written by a script, never opened in Excel) is now listed as "=B2+B3 (công thức chưa có kết quả lưu: mở Excel, lưu lại)" among skipped cells instead of "[object Object]". Found on the first real run.

## 0.37.0

- New `tinh_toan`: an exact decimal calculator so AI clients stop writing arithmetic code in code_run or trusting JS floats (0.1 + 0.2 = 0.3 here). Numbers are BigInt with a decimal scale; division keeps 30 places and flags gan_dung when it had to cut. op bieu_thuc (default) takes one expression or lines, with `ten = ...` assignments and kq/kq1.. for earlier results: + - * / ^ (whole exponents) % ( ), functions lam_tron(x,n) (half away from zero, the usual Vietnamese accounting rule; n < 0 rounds to tens/thousands), lam_tron_len, lam_tron_xuong, cat, lam_tron_chan (banker's), abs, min, max, tong, tb, can, phan_tram(a,b), tang_giam(cu,moi). Values in Vietnamese or English notation ('1.234.567,5', '1,234,567.5', '(500.000)', '8%', '1.500 đ') go in bien; '1.500' alone is read as 1500 and reported in mo_ho. Every result has ket_qua (plain) and hien_thi (1.234.567,5). op vat adds or splits VAT, rounded to the dong. op phan_bo splits a total by ratios so the rounded parts add up exactly (remainder to the largest fractions). op lai: simple, compound, equal instalments (annuity) and declining-balance loans with a monthly schedule whose last month clears the balance. op khau_hao: straight line and declining balance with the Circular 45/2013/TT-BTC coefficients (1.5 / 2.0 / 2.5, switching to equal shares when that is larger), by year or month from bat_dau; the last period absorbs rounding so the total equals the depreciable amount. op cot: count, sum, mean, min, max of one or more columns of an .xlsx/.xlsm/.csv/.tsv (column letter or header text, accents optional), listing skipped and ambiguous cells. tool_search finds it from Vietnamese phrases (tính tiền, tính lãi, khấu hao, tổng cột excel...); server instructions are unchanged because their first 2,048 characters are full. Requested for the workshop and the HTX project.

## 0.36.5

- luat_hieu_luc on 55/2023/TT-BTC called it wholly repealed because 112/2025/TT-BTC names it in an article title "Thay thế, bãi bỏ một số quy định của Thông tư số 55/2023/TT-BTC": "một số điều/quy định/nội dung của ..." now marks the mention as partial (result: het_mot_phan). dia_danh("Hà Giang", 2026) answered "no record" for a province merged in 2025: a name that was merged now returns ton_tai false and the unit it joined (tỉnh Tuyên Quang), with the basis. The store now lets a re-read correct itself: when luat_hieu_luc re-reads a document, its old findings about the checked text are replaced, not merged (a wrong transitional clause from 81/2024/NQ-HĐND stayed in the store), and an expiry can be withdrawn when the very document it rested on was re-read and no longer says so (other re-reads still keep het_hieu_luc). luat_kiem_dan_chieu reports one finding once per passage instead of once per mention. 2 tests.

## 0.36.4

- luat_hieu_luc, third real run: 358/2025/NĐ-CP was read from Công báo and its transitional clause (Điều 57 khoản 2) found, but the repeal was missed because the verb sits on the lead-in line ("2. Bãi bỏ các quy định sau đây:") and the document is named on a listed point ("a) Nghị định số 27/2022/NĐ-CP ..."). A point now borrows the lead-in line ending with ":" for its verb; whole or partial is still judged on the point itself. 1 test.

## 0.36.3

- luat_hieu_luc opens every candidate by its number first and uses the search link only as a fallback: a provincial .gov.vn page counts as official but often holds only a scanned PDF (358/2025/NĐ-CP came from thanhtra.laichau.gov.vn as a scan, while Công báo has the DOCX).

## 0.36.2

- luat_hieu_luc, second real run on NĐ 27/2022/NĐ-CP: the replacing decree 358/2025/NĐ-CP was now found, but through a provincial page whose PDF is a scan, so it was not read in time. A candidate whose link is not an official source is now opened by its number first (Công báo, phapluat.gov.vn), the link only as a fallback. A resolution or decision of an HĐND or UBND can only refer to a decree, never amend, repeal or keep it: its mentions of a higher document count as references (new export capDiaPhuong). A hit with the same number and year but another type (27/2022/TT-BTC for 27/2022/NĐ-CP) is no longer read. 1 test.

## 0.36.1

- luat_hieu_luc found too little on a real run (NĐ 27/2022/NĐ-CP on 09/10/2026 came back as only partly amended; the decree that replaced it, 358/2025/NĐ-CP, was never read). A replacing document rarely names the old number in its title, so the search now also asks for the old document's short title (read under the document type, or cleaned from the page title) with the years after it, and ranks hits of the same type (NĐ-CP), newer and with a similar title higher. Classification is stricter: "thực hiện theo quy định tại ..." in an ordinary article is a reference, not a transitional clause (only "tiếp tục thực hiện/áp dụng", "chuyển tiếp" or an article titled chuyển tiếp count); an amendment needs "sửa đổi, bổ sung" just before the mention; expiry, repeal and replacement words close to the mention win. A mention outside any article shows as "phần mở đầu" instead of "Điều ?". New export tenVanBan; 2 tests.

## 0.36.0

- Vietnamese law, stages 2, 3 and 5 of the HTX project's request (16/12/2026, section 5b added 17/12). New `luat_hieu_luc({so_hieu, ngay_ap_dung})`: status of a document on the signing date of the paper being checked (con_hieu_luc, het_mot_phan, het_hieu_luc, chua_hieu_luc). It searches for texts that replace, repeal, amend or keep it (or takes van_ban_moi), reads them and quotes every article that names it, with the clause, the date it takes effect (the new text's effective date, or an explicit "hết hiệu lực kể từ ngày ..."), whole or partial, and transitional clauses (chuyển tiếp) listed apart. Conclusions come as ĐÃ CHỐT / CHƯA CHỐT / CHƯA RÕ; ĐÃ CHỐT needs verbatim text from an official source.

- Law store D:\NHD-LuatVN\kho_hieu_luc.json with four states. Expired documents are never deleted; a state changes only on a quoted clause, never goes back from het_hieu_luc to in force by itself, and when an official page says otherwise the entry is marked chua_ro instead. Every change adds one line to nhat_ky_hieu_luc.md. Documents expired for over five years that no transitional clause keeps are flagged luu_tru and still found.

- New `luat_trich`: one article verbatim, and with noi_dung a check that the cited article is about what the paper says (khop, can_xem, khong_khop). New `luat_kiem_dan_chieu({path})`: lists every legal citation in a .docx and reports a cited article whose content fits another article better (and names it), a missing article or clause, a wrong issue date, "Luật dân sự" for the Civil Code and its date, an agency code renamed in 2025 (UBDT to BDTTG and others), a basis expired or not yet in force on the signing date (with any transitional clause), and the Commercial Law cited with a private person as party. Offline with doi_chieu_nguon:false.

- New `dia_danh` and `co_quan`: province names after the 2025 mergers (Resolution 202/2025/QH15), no district level from 1/7/2025, ministries and departments after 1/3/2025; extra entries in dia_danh.json and co_quan.json. The HTX note that Bắc Ninh becomes a centrally run city on 20/9/2026 is included but marked not yet checked (CHƯA CHỐT).

- New `docx_doi_chieu`: comparison copy with the old words struck through in red, new words highlighted yellow right after them, places to fill in green, and a Word comment with the reason, legal basis and where a moved idea went; also a clean copy and a summary table. Nothing is written when a deletion has neither a reason why nor chuyen_toi, or a whole article or more than three paragraphs go without a specific reason.

- New `luat_kho_cap_nhat` (background job: new documents by topic, re-check of stored documents, HTX Word files citing expired texts; report bao_cao\RA_SOAT_<date>.md only when something changed), `luat_kho_trang_thai`, `luat_kho_anh_huong` (lists, never edits) and `luat_lich` (Windows Task Scheduler: daily 06:00, Monday, day 1 of each month, 1 January and 1 July).

- office_admin_nd30_audit measures every section: a landscape A4 appendix after the body is accepted with a warning instead of page-not-A4, and margins are reported for the body section. It now also checks, with Word, paragraphs whose last line has 1-2 words (RUNT_LINES); check_runts:false skips it.

## 0.35.2

- PDF text (pdf_document read/search and fs_read of a PDF) is now assembled from the position of each text run: a new line where the line changes, and a space only where there is a real gap. Before, every run was joined with a space and all line breaks were dropped, so Vietnamese words came out split around their accented letters ("Lu ậ t", "S ố"), searches such as "chuyển tiếp" found nothing and article headings were lost. Tested on the Công báo PDF of Thông tư 55/2023/TT-BTC: clean text, "Điều 21." at the start of its line.

- luat_doc: one call OCRs at most one scanned PDF; by so_hieu, a source that still needs OCR is kept as the last resort while sources with text are tried first. The cache records its format version, so texts cut with the old PDF joining are read again.

## 0.35.1

- luat_doc: the cache moves to D:\NHD-LuatVN\kho_van_ban, because the file tools refuse any path with a folder named cache, so downloading a Công báo DOCX or PDF failed on the live server ("Sensitive or excluded path is blocked").

- luat_doc by so_hieu skips a source whose text has no "Điều 1." line (a news item or summary page) and tries the next one; with an explicit url it still answers but adds canh_bao.

## 0.35.0

- Vietnamese law lookup, first stage of the HTX project's request (16/12/2026). New `luat_tim`: finds a legal document by number (358/2025/NĐ-CP, or just 358/2025) or keywords, with optional loai, co_quan, nam, dia_ban. It searches through web_search, adds a site search on congbao.chinhphu.vn, phapluat.gov.vn, vbpl.vn and chinhphu.vn when no official source came back, and ranks official sources first; thuvienphapluat.vn and luatvietnam.vn are marked as secondary. Each result has so_hieu, nguon, chinh_thong, khop_so_hieu, ngay_ban_hanh when the snippet gives it, and the access time.

- New `luat_doc`: the full text of a legal document by url or so_hieu (trying the next source when one blocks). It reads the page when it holds the articles (phapluat.gov.vn), otherwise the DOCX that Công báo offers, otherwise the PDF; scanned PDF pages are OCR'd in Vietnamese within about 100 s per call and the work is kept, so calling again carries on. Pages that refuse scripts (403) or need JavaScript are read in the user's Chrome, read only. Text is cached in D:\NHD-LuatVN\cache (NHD_LUAT_CACHE to change). Output: text by tu_ky_tu/so_ky_tu (up to 200,000) with con_tiep; or dieu (+khoan, diem) returns the article's exact wording and heading, skipping articles quoted inside another text and warning when a heading appears twice; or tim returns every place a phrase occurs (accents optional) with its article. Công báo pages also give ban_hanh, hieu_luc and the non-empty relation lists. Tested on Nghị định 358/2025/NĐ-CP: 157,000 characters from the Công báo DOCX, Điều 57 khoản 2 quoted, tim 'chuyển tiếp' finds Điều 57.

- web_search: when Google asks for a robot check, it now searches Bing in the same background Chrome window and rests Google for 30 minutes, instead of failing. A Google page with no results also tries Bing. As a last resort it reads Bing over HTTP, keeping only results that contain the query's words, because Bing answers repeated script requests with unrelated pages.

- web_read takes `from` to read on from a character offset and returns `next_from`; max_chars goes up to 200,000.

## 0.34.1

- Controls inside frames (extension 0.5.34, dom-bridge 0.4.13). dom-bridge.js now runs in every frame. Frames from another origin are read by inspect and snapshot through the background (chrome.scripting with frameId); their selector ids start with `cocsel-f<frameId>-`, and click, fill, select, focus, hover, press and scroll on such an id run in that frame. Snapshot text of those frames follows the page as `[khung <id>: <url>]`. Same-origin frames are still read by their parent, so nothing is listed twice. Real (debugger) keys and clicks stay top-frame only and say so. Found on a tax/VNPT lookup page whose date fields sit in an iframe; tested on MDN (cross-origin mdnplay.dev) and W3Schools (same-origin).

## 0.34.0

- A browser profile with no web tab open (only blank or chrome:// tabs) no longer fails with bridge_missing for tab listing, opening a tab or a screenshot. Those commands are run by the extension's background worker, which polls per browser, so the harness now sends them to the browser itself when it has no web tab. withTab(url, ...) and coc_coc_tab({action:'open', agentWindow:true}) therefore open a new tab in the background agent window of an empty profile and carry on. Commands that need a page still say how to open one first.

## 0.33.0

- Custom dropdowns and date pickers in Chrome (extension 0.5.32). `coc_coc_inspect` now lists dropdowns that are not a native select (ng-zorro nz-select, AntD, ng-select, Angular Material, Select2, Kendo, Element, PrimeNG, Choices) as one control with role `combobox`, type `custom-select`, the shown choice as `value` and its placeholder as text; inputs of date pickers get type `date-picker`. A field without a label is named after its form label or its table column. Queries ignore accents. Found on VNPT Invoice, where the "Hình thức đăng ký" cell could not be seen at all.

- `coc_coc_action {action:"select", selector_id, value}` now also works on these dropdowns: value is the option text, accents and case ignored. It opens the list (mousedown, click or ArrowDown, whichever the widget answers to), ignores options of other open dropdowns, types into a search box or scrolls a virtual list when needed, clicks the option and reads the shown value back (`chosen`, `displayed`, `verified`). No match: `option_not_found` with the options it saw, and the list is closed again. A disabled dropdown gives `control_disabled`.

- `coc_coc_fill` on a date picker types the date key by key, presses Enter, closes the panel with a click outside and checks the value is still there; a picker that refuses the date (wrong format) gives `not_persisted` instead of a value that Angular clears later.

- A button click now waits up to 0.9 s (not for links) and returns `thong_bao` with toasts that appeared (AntD message/notification, ngx-toastr, role=alert, SweetAlert, Material snack bar...) and `loi_form` when the click made fields invalid, so a Save that does nothing says why.

- Screenshots and `op:"observe"` of a tab whose window is behind other windows fall back to the debugger capture when `captureVisibleTab` is refused; the extension asks for `<all_urls>`.

- `coc_coc_tab open` with `active:true` in background mode now says `active_ignored:true` with a note, instead of opening the tab in the background silently.

- `help()` knows the script helpers (`withTab`, `useTab`, `chromeId`, `retry`, `wait`, `scripts`, `job`, `help`); help texts say to `await help(...)`, since a forgotten await returns `{}`. Errors from the page with the new codes keep their own prefix instead of `page_slow:`.

## 0.32.0

- Browser profiles per project. The browser profile file (`browserProfileAliasesPath`) takes `"duAn": [{"ten", "hoSo": "chrome:Default", "tuKhoa": [...]}]`. A code_run task whose name contains one of a project's keywords (accents and case ignored, first matching project wins) may only use that project's profile: with no `browser` it gets that profile, `browser:"chrome"` picks it among several Chrome profiles, and naming another browser, or a tab id of another browser, fails with `browser_sai_du_an` before anything is done. Tab lists without `browser` show only that profile's tabs. `coc_coc_browsers` inside such a task marks that profile `preferred` and adds `duAn` and `dungDuocChoViecNay`. Tasks matching no project keep the old behaviour. Rules are re-read within 5 s of a change; no restart needed.

## 0.31.0

- New `ke_toan_doc_chung_tu`: reads an accounting source document into one standard JSON table. Covers e-invoice XML (TT78), invoice PDF (embedded XML first, then text), bank statements in xlsx/csv/pdf with flexible column names, receipts and payment slips, and images through OCR. Every result has `trang_thai` (ok, nghi_ngo, can_nhap_tay, loi), `nghi_ngo` with reasons, and a sha256 of the file. It never posts anything.

- New `ke_toan_so`: an SQLite ledger for HTX bookkeeping on the chart of accounts of Thông tư 71/2024/TT-BTC. It is append-only: triggers refuse updates and deletes, so a wrong entry is fixed by a reversing or adjusting entry that names the original and a reason. It refuses unbalanced entries, accounts outside the chart, a second copy of the same invoice (seller tax code + symbol + number), posting into a locked period, and entries without a source document. It produces the general journal, ledgers, cash and bank books, trial balance, receivables/payables per party, stock and closing entries, and exports them to Excel. The `kiem_tra` check gate compares cash with a cash count, the bank account with the statement, party detail with control accounts, and debit with credit; a period cannot be locked, and an export is labelled draft, until it passes. The default ledger lives in the data folder, outside git.

- New `tool_search`: finds the right tool or saved script in Vietnamese (accents optional) or English and returns the top 5 with a one-line description and a call example. Inside code_run, `Object.keys(tools)` now lists every tool name. The START rule tells clients to call it when brain_start finds no workflow.

## 0.30.0

- `coc_coc_browsers` now tells browser profiles apart. Each NHD extension install keeps its browserId in the profile's extension storage on disk; the harness finds it there and reports the real browser (Cốc Cốc whose Client Hints said "Chrome" now shows as `coccoc`), the profile folder, the profile name and the signed-in account, under `profile`, plus `brandFromExtension` and `preferred`. The label becomes "<Browser> – <profile name>" unless the extension options page set a real label. Lookup is read-only, takes about 0.3 s for three browsers, runs in the background and is cached; `refresh:true` re-reads.

- Profile names and the default profile come from a small JSON file: `{"aliases": {"chrome:Profile 6": "Chrome – Work"}, "macDinh": "chrome:Profile 6"}`. Its path is the new config key `browserProfileAliasesPath` (settable with PATCH /api/config), or `<dataDir>/browser-profile-aliases.json`. When a command names no browser and several are connected, the `macDinh` profile is used instead of failing with browser_ambiguous; `chromeId()` in code_run does the same when there are several Chrome profiles.

- `browser` arguments also accept a profile name, an account, an alias, `chrome:Profile 6`, or a unique part of a label ("work").

## 0.29.0

- New `fs_recent`: finds files the user saved, without scanning a drive. With no query it lists files saved in the last 48 hours, newest first; with a query it matches words in the file or folder name, accents optional ("bao gia" finds "Báo giá"), with `ext`, `hours`, `root` and `*` patterns. It answers in under 0.1 s from a background index of Desktop, Documents, Downloads, Pictures, Videos, Music, OneDrive and drives D-H (about 107,000 files on this machine), kept current by a file watcher: a file saved in Downloads shows up within about 2 seconds. A file copied from elsewhere counts from when it arrived, not its old modified date. Temp, cache, code, backup and frame folders are skipped. The index lives in its own SQLite file in the data folder, is re-checked at start-up and every 6 hours, and reads names and dates only. `NHD_RECENT_FILES=off` turns it off; `NHD_RECENT_ROOTS` changes the folders.

- The instructions for every client say to call `fs_recent` first when looking for a file the user saved, before any drive scan.

## 0.28.7

- Rule against orphan words (chữ mồ côi) in Word files: a paragraph must not end in a line of only 1-2 words, as in a contract where "đốc" of "Giám đốc" fell onto a line of its own. `office_admin_release_prepare` now asks Word for such lines first and blocks with RUNT_LINES, listing page and text; `accept_runts:true` keeps them only when the user wants that.

- `office_fix_runts` gains `check_only:true`, which lists the lines and writes nothing, and now treats a last line of 2 words as too short (min_words default 3). The harness instructions tell every client to run it after writing a .docx.

## 0.28.6

- The clean-up no longer holds the harness while it sends files to the Recycle Bin. In 0.28.5 its first run blocked other calls for about 68 seconds while 1,878 old backups went to the Recycle Bin, and a long fs_delete_many op=xoa did the same.

## 0.28.5

- Rules against stray files left by AI work, in the harness instructions for every client. Scratch work goes in a folder per task under the scratch root (config `scratchRoot`, default D:\_nhd_tmp\viec), which the instructions name, and a task folder left alone for 3 days goes to the Recycle Bin.

- The harness cleans up after itself 3 minutes after start and every 6 hours: its own temp folders in %TEMP% older than 24 hours (mostly from test runs) are removed, and backups taken before an overwrite go to the Recycle Bin after 14 days. Each run is written to housekeeping/last.json.

- New `fs_delete_many`: op=xem lists what would be deleted and gives a code, op=xoa with that code sends them to the Recycle Bin. Terminal deletes with wildcards, -Recurse or a loop are refused outside temp folders, because a mistaken filter once deleted Godot scene files.

- Shared logs (NHAT_KY*, SO_LOI*) are append-only. New `fs_append` adds to the end; a write that drops old lines, a move or a delete of such a file is refused, as is Set-Content or > onto it in the terminal.

## 0.28.4

- video_understand no longer keeps the downloaded copy of an online video after it has taken the keyframes, and the downloaded audio was already removed. A later frame or context call fetches the video again.

## 0.28.3

- Online video (Facebook included) works when yt-dlp is installed at D:\NHD-Runtimes\yt-dlp\yt-dlp.exe or in WinGet Links, even if it is not on the PATH the harness started with.

## 0.28.2

- Four faults from the error log of 15/12. `fs_list({path, name, recursive:true})` finds files and folders by name in a whole drive, skips libraries and caches, and stops before the code_run time runs out with what it found (`timed_out`, `remaining_dirs`). All of D: takes about 18 s, where a recursive Get-ChildItem ran past the limit. A code_run that runs out of time while scanning says so.

- A command written as powershell -Command "..." lost $_ and every $name, because the PowerShell that runs terminal commands expanded them first. That wrapper is now removed and the inner command runs as written.

- A search results page (Google, Bing, DuckDuckGo, Cốc Cốc) is no longer blocked by the words searched for, so web_search for "vay vốn ... thanh toán" works. Every other address in the same text is still checked.

- withTab: t.read() still gives the first 20 000 characters but logs when the page is longer; t.read(n, {from}) reads on and t.readAll() reads the whole page. coc_coc_snapshot takes from and returns totalChars (extension 0.5.28).

## 0.28.1

- The payment block looks at the action, not at the name of a bank. A bank's name in a path, in code, in the text of a file or on a page no longer blocks, and a bank's public page opens. Payment words, payment gateways, card and account fields, a request to a bank, a bank's app and its online banking stay blocked.

- The amount and the receiving account of a transfer, the button that confirms a transaction, and any button on a page that asks for the OTP of a transaction are now blocked too.

- Every `PAYMENT_BLOCKED` error carries `rule_id` and the matched text.

## 0.28.0

- `office_admin_release_prepare({path, doc_kind, layout})` exports the PDF itself and knows five kinds of document (`admin`, `petition`, `contract`, `charter`, `state_form`) and a single-column header. The old spelling of tone marks, attachment and form-number lines, a word broken inside a table cell and ticked boxes no longer block. Every block lists `findings` with page, position in mm, text and the rule. The duty to look at every page, the hashes and the preview step are unchanged.

- `scripts/qa_admin_pdf_geometry.py` and the gate share `office/admin_geometry.py`. With `--docx` the script gives the verdict of the gate.

- Text with Vietnamese marks survives every step of code_run. A result over 15,000 characters is cut with `truncated: true` and the full text is in a file. Bridge failures have their own codes.

- A `code_job` runs longer than one call. `code_job_wait` waits up to 45 seconds at a time.

- `print_duplex_plan`, `print_pass` and `printer_status` print on both sides by hand, and stop when the printer is off or a page is blank.

- `fs_inbox_list`, `fs_inbox_take` and `fs_fetch_url` bring a file to its folder and compare size and SHA-256. `ps_script_run` runs a PowerShell script from a UTF-8 file, and `script_from_file` runs a saved code_run script.

## 0.27.0

- Word runs as a job: `office_word_job` exports a PDF or applies steps on a copy, in a hidden Word of its own with a deadline. A Word window that the user has open is never touched. A job that runs out of time stops only its own Word and answers `WORD_TIMEOUT` with the step. `office_word_job_status` waits for a job and `office_word_kill_mine` stops one.

- `office_fix_runts` pulls back last lines of one short word: a non-breaking space first, then up to 0.3 pt tighter. Word measures after each try, and a try is undone if the document grows or the signature block moves to another page. What it could not fix is listed for a person to look at.

- `docx_replace`, `docx_fill_signature`, `docx_keep_together`, `docx_fit_pages` and `docx_mail_merge` write a new file and report the pages that Word counts before and after. `docx_fit_pages` stays inside the Decree 30 margins and 13 pt.

- `pdf_pages_view` and `pdf_contact_sheet` return pages as images without OCR, with ranges counted from 1 and a crop in mm.

- `office_open_for_user` opens a document on the user's screen. A file marked as downloaded opens as an unblocked copy.

## 0.26.0

- `web_search({query})` returns titles, links and short snippets. It uses Tavily when a key is in `tavily-key.txt` in the data folder, and otherwise reads Google in the Chrome agent window and closes the tab. It stops when Google asks for a robot check.

- `web_read({url})` returns the main text of a public page over HTTP, without opening a browser. Private and local addresses are refused, also after a redirect. A page that needs sign-in or JavaScript says so.

## 0.25.7

- Reading a scanned PDF no longer ends in a timeout with nothing to show. `pdf_document` ocr reads page by page and answers before its time is up (`max_seconds`, default 45; code_run passes the time its script has left). The answer has `complete`, `unfinishedPages` and `failedPages`. Call again with `pages: unfinishedPages` to go on: the page that was running is collected, not read twice.

- ocr takes `pages`, a `start_page`/`end_page` range, or neither. With neither it reads every page that has no native text.

- OCR used to drop pages after the sixth without saying so when PaddleOCR or VietOCR did the reading. All pages are read now, and `render` lists `remainingPages` beyond its six.

- One bad page no longer loses the others. A PaddleOCR timeout is not run a second time in a new process. With little free memory, PaddleOCR is stopped only while VietOCR loads, not for every page.

- `read` names the scanned pages in `scannedPages`. `help('pdf_document')` gives the right field for the next pages and a `job()` example for long scans.

- Extension 0.5.26: the user's own Chrome window no longer jumps in front when a script opens the agent window (commit 7191942).

## 0.25.6

- OCR of Vietnamese scans keeps its letters. PaddleOCR's models have no ạ ả ấ ệ ộ ủ … (88 letters), dropped them and still reported about 98% confidence. PaddleOCR now only finds the lines and VietOCR reads them. On seven test images, character accuracy went from 86–90% to 98.6–100%; English stayed at 100%.

- Each VietOCR line is checked against PaddleOCR's reading: words that VietOCR invented are dropped, lost punctuation is put back, and lines where the two disagree are marked. `warnings` can hold `kiem_lai_so` (different digits) and `hai_bo_doc_lech_nhau`.

- A page that looks stripped of Vietnamese letters, from any engine, gets the warning `co_the_mat_dau` and at most 40 confidence.

- `pdf_document` ocr takes `engine: vietocr`. `auto` uses VietOCR for Vietnamese when it is installed, and keeps PaddleOCR's text with a warning if VietOCR fails. Both OCR workers stop after 5 idle minutes to free memory.

- The one-shot PaddleOCR fallback works again when Paddle prints notes before its answer.

- Commands are no longer refused because a file or folder path names a bank (commit 50a6456).

## 0.25.5

- code_run scripts can work in the background with `code_job`, run Python directly with `python_run`, search large files with `fs_grep`, and manage the film export queue with `video_queue`.

- `code_job` start returns a `job_id` at once; status, result, cancel and list follow it. It uses the same sandbox, gates, tab owner and dashboard panel as code_run. Two jobs at once, 2 hours each. In a script, `job(fn, {task, args})` starts one. State and the full result are kept in `code-jobs` in the data folder. After a restart an unfinished job reads `bi_ngat`; it is not resumed. A job cannot start another job.

- `python_run` takes code and JSON `args`, and returns `{code, stdout, stderr, json?}`. It needs open access and the terminal switch, stays inside the allowed roots for its working folder, and refuses payment commands.

- `fs_grep` returns only the matching passages of a file up to 64 MB, with line numbers and secrets redacted.

- `video_queue` has xem, them, bo, chay and han_dang. `han_dang` compares the estimated finish with the post time. It never waits for a film.

- `scripts.save(name, source, {thu_dat})` stores a code_run script only with the result of a trial run, writes the trial date into its notes, and moves the previous version to `_archive`.

- `brain_start` no longer fails when `max_chars` is too small. It trims the extras, keeps the base law and the process whole, and says it went over. It returns `quy_trinh: null` with candidates when the match is weak, or when the user asks for a review and the process only drafts.

- `pdf_document` ocr also reads a PNG, JPG, BMP or WEBP scan. `help()` explains PDF text, OCR and how `office_read` lays out Excel rows.

## 0.25.4

- Several threads can drive the same Chrome at once. A tab the harness opens belongs to the task that opened it: `task_run_id`, or the code_run `task` name. Another task can still read it, but clicking, typing, navigating or closing it fails with `tab_cua_viec_khac`, which names the owner. Nothing is sent. Ownership lapses after 60 minutes without use or when the task run ends. `coc_coc_tab list` shows `chu` and `cua_minh` for owned tabs.

- Closing a tab outside the agent window that the harness did not open fails with `tab_cua_nguoi_dung`, unless `allow_user_tab=true`.

- Real input waits its turn, per browser: real keys, real clicks, native text, file upload, and opening or activating an agent-window tab. Another thread can no longer switch the agent window's active tab in the middle of typing. A caller that waits more than 45 seconds gets `ban_phim_that_dang_ban`, which says who is typing; nothing was typed. A `debugger_busy` failure before anything reached the page is retried once after 1.5 seconds.

- When code_run runs out of time, the error and the Code mode panel say where it was stuck: which tool was still running and for how long, a pending `wait()`, or script code looping after the last tool. A `wait()` longer than the time left fails at once instead of running into the time limit.

## 0.25.3

- The Xuất video page labels each job as a workshop film or another video. Jobs without a saved `loai` are classified by folder name.

## 0.25.2

- `coc_coc_action` scroll moves the open dialog or the main scrolling area when the page itself does not scroll. With `selector_id` and a delta it moves the list, chat or panel that holds the item. It returns `moved`, `area` and `atEnd`. Page Up/Down, Home and End use the same logic, and inspect no longer lists scrollbars.

- Code mode scripts get `t.scroll(dy, {selectorId, times})`. The AI instructions say to scroll this way and never to click a scrollbar.

## 0.24.97

- Control Center warns on every page when the gatekeeper script is silent for over an hour during working hours, the video queue stands still for over two hours, or the daily backup failed or is older than 36 hours. Set `gatekeeperBeatPath` and `backupBeatPath` to the scripts' JSONL run logs.

- The token page groups usage by work stage, names the most expensive session and counts gatekeeper runs that called Claude. Stages come from `tokenStages` (`name`, `pattern`) and are matched against session titles and opening messages; only match counts are kept.

- `scripts/harness-guard.mjs` adds an edit lock shared by the AI clients, a generated status page, a local auto-commit after `verify` (secret and personal data scan, never pushes) and a restart gate. Cutover now requires the night window, an idle video queue and committed work, and runs three sample checks before and after the switch.

## 0.24.96

- Control Center adds a read-only Xuất video page for progress, estimated completion times and queue warnings. Set `videoQueueDir` to the video project root to enable it.

## 0.24.95

- Code mode restores up to 30 recent code_run entries from the audit database on startup. Restored entries show saved labels and call statuses without arguments, logs or results.

- Code mode lists Codex sessions, running status, tools and per-request token counts. Charts and rate limits continue to use token_count events.

## 0.24.94

- Health checks use a partial index to count active pending actions. Code mode labels untitled Claude sessions by folder and start time and displays tool names in Vietnamese.

- Code mode shows Claude token counts by session and request, including cache reads, cache writes and subagents.

- The dashboard no longer shows the SBCE board and task checklist pages; their files are kept in `dashboard/_archive/`.

## 0.24.93

- Code mode includes archived Codex sessions (`.jsonl.zst`) when the runtime supports Zstandard.

- Code mode groups runs by task, client and hashed session, with a task filter for runs and token estimates. Browser wait and verified click conditions also accept compatible aliases without changing the published schemas.

- Code mode charts estimated tokens returned and retained per run, local Claude and Codex usage, and recorded Codex limits. An on-demand worker reads incremental usage data.

## 0.24.92

- The dashboard’s Code mode shows live `code_run` calls, logs, timing and results, with redacted previews and recent runs held in memory.

## 0.24.91

- Open mode now guides clients to load `code_run` alongside `coc_coc_*` and use one script for three or more pages.

## 0.24.90

- Open mode now recommends one `code_run` script for reading three or more pages or files. Browser guidance covers closing only tabs opened by the script in `finally`.

## 0.24.89

- Browser guidance now identifies `coc_coc_*` as the tools for signed-in Google Chrome and Cốc Cốc sessions and explains when to refresh expired selectors.

## 0.24.88

- Open mode now supports browser actions, file writes, terminal and other registered tools in `code_run` with existing safeguards. Guarded mode stays read-only. Runs report partial progress and stop queued calls on exit.

## 0.24.87

- New `CODE MODE` guidance groups repeated reads into one script and keeps changes to one item at a time. In open mode, clients that truncate server instructions at 2,048 characters now see the full `START`, `CODE MODE`, `SAFETY` and `BRAIN ROLE` sections.

## 0.24.84

Extension 0.5.21.

- `coc_coc_fill mode=native` now also works on a search/filter input (same narrow recognition as 0.24.83): the text, including Vietnamese, arrives as one trusted browser insertion and replaces the previous query, then the field value is read back. Agent window and task authorization stay required; no compose lease, because a query is not a message. Before this, `replace` set the value with a synthetic event that a page may ignore, and real `type` only takes ASCII. Ordinary inputs, textareas, message boxes and sensitive fields are unchanged.

## 0.24.83

Incident 2026-12-11 (Business Suite: search box, schedule time, "page stuck"). Reproduced in a throw-away agent tab; nothing was scheduled, posted or deleted. Extension 0.5.20.

- Real keys on segmented time widgets (role=application, Business Suite schedule time "09 : 15"): the widget re-mounts or shifts when a segment takes focus or a validation message appears, which made every second keystroke and every click on the minute segment fail with real_keys_target_changed. The plan now follows the re-mounted widget only when it is the same control (same fingerprint, same kind of interactive ancestors, focus on one of its own spinbutton segments or same place on screen). Keys without selector_id reach the focused (transparent) segment, so hour, ARROW_RIGHT, minute works without re-inspecting. The result carries widgetText (for example "07 : 37").
- Real ENTER now also produces the keypress/char event of a physical Enter (it was a bare rawKeyDown). Enter keeps its moderate task authorization and the composer send check.
- A search/filter input (type=search, role=searchbox, or a single-line input whose label starts with Tìm/Search/Lọc/Filter) no longer needs a compose lease for fill or real typing; message boxes, textareas and contenteditable controls are unchanged.
- coc_coc_tab action=activate without agent_window=true on an agent-window tab still refuses (unchanged contract), but the error now says to retry with agent_window=true instead of the misleading host-tab message.
- Clearer errors when paste/edit_text is used on an input field (use coc_coc_fill mode=replace).

## 0.24.82

- Composer draft guard (opt-in through `config.composerDraftGuard`, legacy behaviour stays the default; live switch through `PATCH /api/config`). Incident 2026-12-11: an AI client filled the ChatGPT chat box while the user's unsent draft was in it and clicked Send; nothing in the fill/click path looked at what the box already held (paste clears silently, append keeps it, Send submits whatever is there). With `mode: "block"` on the guarded chat hosts (`chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com`, `copilot.microsoft.com`, `chat.deepseek.com`, `grok.com`; configurable `hosts`): `coc_coc_fill` / `coc_coc_edit_text` / `coc_coc_fill_verified` re-read the chat box live and refuse with `composer_has_draft` when it holds text the harness did not put there (nothing is typed or cleared); a Send/Submit click and Enter refuse with `composer_changed_before_send` unless the chat box holds exactly the last harness fill (`sendCheck`, default true). The harness may still replace or extend its own text. Reads use the ordinary `inspect` command, so no extension update is needed; previews are 500 characters, so text appended after the first 500 characters of a longer harness fill is not detected. Other hosts (Facebook, Business Suite, Canva, Zalo) are untouched. Blocks are audited as `composer_draft_guard`.

## 0.24.81

- `context_bootstrap` returns `handoff`: a deterministic card of at most 2,000 characters (how to resume, project, task, objective, next action, latest semantic checkpoint, working document, the newest visible user/assistant turns) built live from current state, so a fresh chat can resume without loading history. The automatic Chat Health handoff marker now points to `handoff.text`. With the bootstrap hard cap the card is the last field to be clipped.

## 0.24.80

- `context_bootstrap` without `root`: when the active/task root has no readable project state, fall back to the most recently opened project that does instead of failing with "Project has not been initialized". An explicit `root` keeps its strict behaviour.

## 0.24.79

- `PATCH /api/config` accepts `contextDiet` (merged with the current value and validated), so the context diet can be switched on or off live without a restart.

## 0.24.78

- Context diet (opt-in through `config.contextDiet`, legacy output stays the default): `coc_coc_inspect` gains `detail=compact|full`; compact rows drop empty fields, clip name/text/value/href, replace bounds with `box`, and stop at `inspectBudgetChars` (default 12,000) with `omittedByBudget` and a hint. With `browserReads: "compact"` the `coc_coc_snapshot` default `max_chars` becomes `snapshotDefaultMaxChars` (15,000) instead of 50,000; an explicit `max_chars` or `detail=full` always wins. The server-side selector cache and click/fill policy are unchanged.
- `context_bootstrap`: with `contextDiet.bootstrapHardCap` an explicit `max_chars` is enforced on the whole result. Resume state, active project, latest semantic checkpoint and working state are never trimmed; the result carries a `budget` block naming what was trimmed and how to hydrate it.
- MCP client identity is refreshed on use, kept for 7 days and persisted (hashed keys only) in `telemetry/mcp-client-identity.json`, so chats longer than two hours or continued after a backend restart keep structured-only output and the lightweight tool catalogue. Unknown clients fall back to the transport agent label. Disable persistence with `NHD_MCP_CLIENT_IDENTITY_PERSIST=0`.

## 0.24.76

- Fix `debugger_busy` on agent-window tabs (real keys after upload, repeated visibility holds): ownership of a tab's debugger session is now probed with `sendCommand` (which succeeds only for this extension's session) instead of `TargetInfo.extensionId`, which names a background page's own extension and is undefined for tabs. Sessions held by other clients (DevTools) are still never adopted.
- Extension self-reload hands the agent window's tab ids to the next instance (one-shot, 2 minutes, same normal non-incognito window, local window id must match; dropped on browser start), so an open composer tab stays an owned agent tab across the update. Minimum extension for `agent_window` is now 0.5.17. Extension 0.5.17.

## 0.24.75

- Agent window tabs hold one extension-owned debugger session with `Emulation.setFocusEmulationEnabled` so Chrome keeps them `visible` when the window is covered (fixes Business Suite `page_slow` stalls). Holds apply only to tabs the harness created and tracks by id; user tabs never get a debugger, and short-lived upload/keys sessions share the hold without detaching it.
- Draft.js / Lexical editors always use the paste path (select-all + Backspace, ClipboardEvent) for `fill`/`edit_text`; the execCommand replace path corrupted the Business Suite caption.
- Extension reports `extensionVersion`; the server refuses `agent_window` with `extension_outdated` before opening any tab when the extension is older than 0.5.16. The extension reloads itself when the manifest on disk changes and no command is in flight. Extension 0.5.16.

## 0.24.73

- Add an opt-in, profile-local agent work window with active tabs but no host window focus. Verify membership live before activation or background tab mutation; preserve task authorization, HTTP/HTTPS and existing hard denies. Report agent window and page visibility; extension 0.5.14.

## 0.24.72

- Require fresh video preview source or explicit new media-upload status; generic progress, image thumbnails, empty video shells, repeated sources, filenames and editor controls are not proof. The server requires an allowlisted evidence code, records evidence/reason, and returns status=unconfirmed with inspect-first guidance when acceptance cannot be verified. Never automatically replay ambiguous attachment. Acceptance is not completion. Extension 0.5.13.
- For `alt_contains`, prefer the largest loaded visible match; if none is visible, accept exactly one loaded distinct source (deduplicated by src), reject multiple distinct loaded sources with `multiple_matches`, and wait for unmatched/unloaded images within the 15-second selection deadline. Without an explicit selector or alt query, never guess a hidden image.

## 0.24.71

- Wait up to 15 seconds for a loaded page image on selector/alt_contains capture, polling fresh DOM roots every 500 ms within command expiry; reject ambiguous selectors immediately and preserve one-shot selector_id behavior.
- Return and audit allowlisted image capture failure reasons without page data; support background tabs without activating, reloading or replaying them. Extension 0.5.12.

## 0.24.70

- Enable CDP page focus emulation only while real_keys owns its debugger attachment, supporting background tabs without tab/window activation; disable in finally before detach. Existing target, sensitive-control, and key-length guards remain fail closed. Extension 0.5.11.

## 0.24.69

- Select compatible video inputs and unique video-specific pickers before combined media controls; reject image-only inputs for video.
- Verify new video sources and new Meta Business upload signals without waiting for metadata; video acceptance is not upload completion. Bound video preview waits to 15 seconds; preserve image behavior and debugger cleanup. Extension 0.5.10.

## 0.24.68

- Add explicit, task-scoped native JavaScript dialog handling via CDP Page.handleJavaScriptDialog, including accept/cancel/prompt text and no-dialog success. Default cancel; accepting requires explicit true.
- Opt in to verified beforeunload event recovery for navigate/reload/close without foreground activation; never blindly dismiss an existing or unclassified dialog, block all other dialog types, bound stalled operations, and remove listeners/detach on every exit. Background restrictions retained. Extension 0.5.9.

## 0.24.67

- Capture detached file inputs from a unique visible, enabled Upload photo / Tải ảnh lên menuitem, including cover-photo labels, without opening the native picker.
- Verify changed cover image sources and newly available Facebook Profile Save changes controls without clicking Save; preserve Composer preview checks. Extension 0.5.8.

## 0.24.66

- Fix selector_id image capture across isolated/MAIN DOM worlds: bind to the inspected image with a one-use nonce, consume and clean up the marker on all paths, and reject stale or changed targets without replay.
- Return bounded image_not_found reasons and add DOM/runtime regressions for duplicate alt text, shadow roots, reorder, expiry and cleanup. Extension 0.5.7.

## 0.24.65

- Add high-risk, task-scoped browser image saving from a single DOM image through MAIN-world fetch or canvas fallback, with a dedicated bounded result route, allowlisted local paths, signature/MIME/extension verification and atomic no-clobber publication.
- Update the shared Chrome/Cốc Cốc extension to 0.5.6 and add regression tests for authorization, selection, path containment and image integrity.

## 0.24.57

- Retry listener bind on EADDRINUSE (4 attempts, 1.5 s apart) with a single startup listener, then fail closed as before.
- Wait up to 15 s for the tunnel supervisor to become ready.
- Decode PowerShell CLIXML stderr into plain error text (generic _xHHHH_ escapes, numeric entities, truncated XML preserved).
- Release the terminal slot 5 s after a timeout even if taskkill fails; handle taskkill spawn errors; never audit a timed-out run as success.

## 0.24.56

- Record final external MCP tool payload dimensions in a rotating UTC JSONL ledger.
- Add a channel probe with separate random codes and hash-only diagnostic records.
- Add reporting and safe client-list configuration utilities with regression coverage.


### 0.24.54 - 2026-11-27

- Release the Cốc Cốc new-tab creation lock immediately after the transport returns, and retain task ownership of the actual tab until normal task-resource cleanup.
- Cover parallel task opens, cross-task mutation denial, and lock release using the real SQLite store.

### 0.24.52 - 2026-11-26

- Deliver Cốc Cốc DOM commands through service-worker long polling and direct messaging, with the legacy pulse as fallback and duplicate-command protection.
- Synchronize background tab inventory, re-inject a missing bridge on demand, and temporarily protect working tabs from automatic discard.
- Keep screenshots restricted to the already active tab and default tab opens and navigations to inactive without changing window focus.

### 0.24.51 - 2026-11-26

- Share private memory write previews across MCP server instances while retaining task, expiry, one-time apply, and destination checks.

### 0.24.50 - 2026-11-25

- Require fresh, real Harness page and visual checks for each Word artifact in completed receipts when the owner-configured page gate is active.
- Reject missing or stale checks before writing receipts or the time ledger; leave Lite and blocked receipts unchanged.

### 0.24.38 Word Live parallel acceptance hardening - 2026-11-17

- Moved Documents.Open outside the COM activation mutex; bounded mutex acquisition and handling of abandoned owners.
- Worker emits PID and StartTime immediately after creating a new WINWORD instance, before any slow Word properties or document opening.
- Pool durably registers early ownership, cancels late queued operations, bounds startup/requests/close, and verifies PID plus creation time before targeted process cleanup.
- Word Save alone is serialized across independent instances to avoid Office temporary-file contention; document edits still run in parallel.
- Added real regression for worker termination while holding the mutex and a 145-second independent watchdog with after/finally cleanup.
- Real test distinguishes concurrent user-visible Word windows from the specific test-owned processes.
- Production root and releases were not modified; no cutover or push.
### 0.24.38 - 2026-11-17

- Isolated path-scoped Word Live sessions: separate harness-owned WINWORD and PowerShell worker for each DOCX; up to four simultaneous sessions, per-path ordering, explicit close, idle and timeout cleanup.
- Added persistent PID/start-time registry, safe orphan reaping, FileShare.None lock checks and explicit stale owner-file handling without touching the user's Word windows.
- Added optional Word path/read_only/remove_stale_lock tool parameters, office_live_close/office_live_sessions, transaction routing and backward-compatible no-path behavior.
- Added unit tests, real four-file parallel COM regression tests, and Vietnamese operational documentation.


# Changelog

## 0.22.0 - 2026-10-10

- Replaced per-command isolated desktop PowerShell spawning with a persistent PowerShell UI Automation worker over bounded NDJSON stdin/stdout.
- Added persistent UIA window/selector caches, worker health telemetry, prewarm lifecycle, fail-closed timeout/disconnect semantics, and no replay after ambiguous delivery.
- Preserved Windows Sandbox isolation, host-foreground blocking, task-scoped risk authorization, sensitive-field blocking, and browser CDP behavior.
- Upgraded isolated guest Agent to 0.3.0.


## 0.21.0 - 2026-10-10

- Replaced the Windows Sandbox Isolated Agent realtime mapped-folder polling bus with a persistent Microsoft WinApp CLI stdin/stdout NDJSON transport. Mapped folders remain only for bootstrap heartbeat and artifacts.
- Added direct transport ready/heartbeat/response protocol, bounded stderr/status telemetry, startup and RTT metrics, and fail-closed pending-command rejection. Ambiguous/time-out commands are never replayed automatically.
- Upgraded guest Agent to 0.2.0 with `--bootstrap`, `--stdio`, and legacy `--file-bus` modes.
- Moved the isolated browser lane to dedicated headless Edge CDP port 9224 / profile-v2 so DOM and screenshots do not depend on the Sandbox interactive display.
- Normalized non-finite UI Automation bounds to null so desktop results remain valid JSON.
- Candidate benchmark on this workstation: ping avg 0.77 ms (p95 1.10), browser status 5.57 ms, snapshot 7.42 ms, inspect 5.70 ms, screenshot 43.84 ms, versus ~15–16 seconds command-bus tail latency in v0.20.0.
- Preserved Dual Execution Lanes isolation, task/risk authorization, sensitive-field blocking, no host-GUI fallback, and non-replay semantics.
## 0.20.0 - 2026-10-10

- Added dual execution architecture: Background host-session lane plus Windows Sandbox Isolated Agent lane, designed to run concurrently without sharing foreground input.
- Background now has a hard no-foreground policy: host desktop mutations are blocked, dedicated automation browser runs headless, Cốc Cốc cannot switch foreground tabs for Background work, and visual GUI escalation routes to Isolated Agent.
- Added deterministic per-step execution routing, lane scheduler/reservations (2 Background + 1 Isolated by default), TTL resource locks and task-scoped artifact handoffs under `D:\NHD-Agent-Exchange`.
- Added Windows Sandbox host service and guest companion with isolated Edge/CDP browser, deep DOM snapshot/inspect, task-scoped click/press, safe fill, browser screenshot, guest UI Automation, guest-only mouse/keyboard and desktop screenshot.
- Added isolated/execution MCP tools and local dashboard APIs. Isolation never weakens NHD risk policy: sensitive fields remain blocked, commit/sensitive actions require task authorization, command timeouts are never replayed automatically, and offline Isolated Agent never falls back to host GUI.
- Added Windows Sandbox setup script and dual-lane architecture documentation.

## 0.19.0 - 2026-10-10

- Upgraded the Cốc Cốc extension bridge to v0.4.0 comprehensive task-scoped browser control over the user's existing logged-in tabs.
- Added bounded deep page snapshots with visible text, headings, links, scroll/page state, open shadow roots and same-origin frame content.
- Added DOM scroll/focus/hover/select/approved-key actions plus machine-checkable wait conditions and exactly-once verified click/fill flows.
- Added extension-backed tab listing/open/activate and task-authorized navigate/reload/back/forward/close operations.
- Added viewport screenshots and combined DOM+visual observation for logged-in Cốc Cốc pages.
- Preserved mandatory safety boundaries: no arbitrary JavaScript execution, credential/file/payment-sensitive fields remain blocked, ordinary commits remain task-scoped, and high-risk actions still require matching high-risk authorization/objective scope.
- Extended browser-form Governor routing toward verified Cốc Cốc actions and kept live browser state uncached.

## 0.18.3 - 2026-10-09

- Added a backward-compatible Word Compatibility Fast Lane for ChatGPT conversations whose MCP connector schema was mounted before `office_live_append` / `office_live_insert_at_cursor` existed.
- Reuses the already-mounted `office_live_preview_edit` + `office_live_apply_edit` pair with an exact `NHD_WORD_DIRECT_V1:` base64url envelope; no `.mjs`, filesystem or Terminal hop is needed for routine rich Word append/insert in stale-schema chats.
- Compatibility payloads decode into the existing V2 `word_append` / `word_insert_at_cursor` operations and therefore retain fingerprinted preview/apply-once, exact text verification, per-block rich-format verification and visual QA.
- Ordinary `replace_selection` behavior is unchanged; malformed compatibility payloads fail closed before any Office call.
- No general capability was removed or hidden: filesystem, Terminal, Browser, PDF/OCR, Video, Cốc Cốc, Excel/PowerPoint and MCP-development paths retain their existing tool surface.
- Tool Governor reports the stale-schema compatibility route while continuing to prefer first-class Direct Word tools whenever the client exposes them.
- Added three regression tests for cached-schema rich append, unchanged legacy selection replacement, and malformed-envelope fail-closed behavior. Candidate full regression: 263/263 PASS before version finalization.
- Local `/api/health` now exposes the same immutable Governor Word Direct policy used by MCP `workstation_health`, so rollback-safe cutover verification cannot falsely fail because the local health surface omitted Governor state.
- Architecture note: `docs/WORD_COMPAT_FAST_LANE_v0.18.3.md`.

## 0.18.2 - 2026-10-09

- Enforced Word Live Direct Fast Lane for routine Word mutations that Office Live can express. Terminal preview now fails closed with `DIRECT_WORD_ROUTE_REQUIRED` before spawning PowerShell/COM for routine append/insert/text/font/paragraph work.
- Added `fontColorHex: #RRGGBB` to Word Live formatting and per-block verification, covering the TOEIC red/green/teal/dark-blue study format without PowerShell fallback.
- Blocked `Invoke-Expression` and alias `IEX` in Terminal commands and referenced `.ps1` content. Dynamic evaluation is no longer an allowed fallback path.
- Added hybrid UTF-8-safe PowerShell launch: ordinary ASCII commands retain low-latency `-Command`, while Unicode commands and standalone `.ps1` fallback use `-EncodedCommand`. Standalone scripts are read as UTF-8 by Node before PowerShell sees them.
- Added UTF-8 preamble for PowerShell stdin/stdout and default `PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8` in the safe Terminal environment.
- Standalone `.ps1` fallback must be argument-free; nested `powershell -File` and argument-bearing script invocation are blocked so Windows PowerShell 5.1 cannot reinterpret script-file encoding or introduce another quoting layer.
- Unsupported Word COM fallback remains available but its Terminal timeout is clamped to 30 seconds, preventing multi-minute stalls.
- Tool Governor status now reports the Word Direct hard-guard policy and Word/TOEIC profiles explicitly avoid all Terminal preview/session execution tools unless fallback is genuinely required.
- Added regression coverage for dynamic-evaluation blocking, Word Direct redirect, 30-second fallback clamp, UTF-8 no-BOM Vietnamese `.ps1`, generic Unicode PowerShell, and argument-bearing script rejection.
- Deterministic 5,000-iteration benchmark: Governor plan mean 0.077638 ms, Word Direct guard mean 0.525916 ms, Invoke-Expression guard mean 0.050057 ms.
- Architecture note: `docs/WORD_DIRECT_EXECUTION_POLICY_v0.18.2.md`.

## 0.18.1 - 2026-10-09

- Added first-class Word Live Direct Fast Lane tools: `office_live_append` and `office_live_insert_at_cursor`. Simple append/insert tasks no longer need Terminal/PowerShell/COM orchestration.
- Both direct tools keep the existing safety/quality contract internally: live target fingerprint, one-time preview/apply transaction, exact text verification, per-block formatting verification, bounded cursor placement, working-state update and mandatory visible Word QA capture.
- Added rich insertion blocks with optional Word formatting per block, enabling a single call to append headings/questions/body text with different bold/font/paragraph properties.
- Added `word_append` and `word_insert_at_cursor` to the generic Office Live V2 operation layer while preserving existing selection replacement and formatting operations as fallbacks.
- Updated Tool Governor so current-version task policy/recommended Direct Fast Lane tools outrank stale historical task recipes. Historical recipes remain advisory fallback evidence.
- TOEIC/Word profiles now prefer direct Word insertion primitives before generic preview/apply or Terminal fallback.
- Added direct-insert validation for 1-200 blocks, 20,000 total characters, collapsed cursor safety and optional bounded cursor offset.
- Expanded registry tests for the two new tools. Final regression passes 253/253 after visual-QA hardening.
- Hardened Office visual QA to fail closed when the active Office document identity does not match the visible window title, preventing a screenshot from another open Word/Excel/PowerPoint document from being treated as evidence.

## 0.18.0 - 2026-10-09

- Added `tool_governor`, a deterministic middle layer between ChatGPT Web tool requests and MCP handlers. It preserves full MCP capability awareness and Direct Fast Lane behavior instead of hiding tools or inserting a second LLM.
- Added project/task-aware planning with bounded Memory Resolver context from global preferences, project preferences, structured facts, confirmed decisions, similar durable tasks and learned task recipes. Broad chat-history dumps are deliberately excluded from routine planning.
- Added persistent preference history with current-value supersession and credential/secret rejection. Preferences may be global or project-scoped.
- Added learned Task Recipe memory keyed by project + task class. Successful checkpoint/completed-task flows record the actual compact tool workflow, call count and duration for later reuse as advisory guidance only.
- Added quality floors, soft tool budgets and progressive-escalation triggers for TOEIC grading, Word Live edits, financial-document work, OCR, research, browser forms, video/storyboard tasks, MCP development, MCP health and file management.
- Added exact duplicate-call telemetry and a conservative short-lived cache only for low-volatility meta reads such as skill discovery/validation and local AI status. Live Office, Browser, Cốc Cốc, filesystem, health and context reads remain uncached.
- Replaced ritual skill discovery guidance: obvious one-tool work stays direct; nontrivial/uncertain workflows call Governor once, and skill discovery is used only when it adds new capability/workflow evidence.
- Added Governor telemetry to workstation health and automatic cleanup of stale advisory plans/cache entries without affecting durable task state.
- Local deterministic benchmark: planning averaged 0.112313 ms for TOEIC, 0.096998 ms for CMC financial-fill and 0.080626 ms for MCP development; capability-map generation averaged 0.005674 ms. Benchmark excludes Office/browser/network/LLM latency.
- Added dedicated Governor tests and updated registry expectations; candidate regression passes 250/250.
- Unified OCR dispatcher remains production-ready: PaddleOCR primary, Tesseract fallback, explicit engine selection and normalized confidence metadata.


## 0.17.0 - 2026-10-09

- Preserved the original ChatGPT Web -> MCP -> Skill/Tool path as the Direct Fast Lane; Local AI is not inserted into every request.
- Added `local_ai_dispatch` to choose among `direct_tool`, `context_gate`, `local_text_worker`, and `cloud` without executing actions.
- Added `local_ai_text_worker`, a bounded advisory Qwen2.5-1.5B Q4_K_M worker for schema extraction, summarization, and rewrite only. It is loopback-only, cannot call tools, and cannot authorize workstation actions.
- Added on-demand llama.cpp startup with CPU-only settings and owned-process idle shutdown. Existing externally started loopback workers are reused but never killed by NHD.
- Local text-worker outputs are explicitly advisory; schema verification checks shape only, never factual correctness.
- NHD Task Runtime and Risk Policy remain the sole task-state and authorization authorities; ambiguous actions remain non-replayable.
- Current/deep/high-stakes tasks stay in the cloud lane; deterministic/search/tool workflows keep the direct path.

## 0.16.1 - 2026-10-09

- Benchmarked Local Intelligence routing on this workstation. A character-trigram Naive Bayes router substantially outperformed the v0.16.0 deterministic-only baseline on both synthetic bilingual and user-style holdouts while remaining sub-millisecond.
- Added a built-in tiny advisory router (`src/tiny-router.ts`) as a fallback only; it never executes tools, grants authorization, or overrides safety/currentness/context gates.
- Added a task/memory context gate for deictic commands such as `lÃ m Ä‘i`, `tiáº¿p tá»¥c`, and `xÃ¡c nháº­n...` so they are resolved from durable context rather than guessed from text alone.
- Reordered multi-step detection ahead of retrieval and expanded deterministic status/open/currentness detection.
- Installed and benchmarked llama.cpp + Qwen2.5-0.5B-Instruct Q4_K_M locally for research only. The 0.5B LLM is not enabled in production routing because cold-start latency and routing reliability were worse than the tiny classifier.
- Model invocation remains disabled; NHD Task Runtime/Risk Policy remain authoritative.

## 0.16.0 - 2026-10-09

- Added the NHD Local Intelligence Layer foundation: a lightweight Hermes-inspired advisory layer that reuses NHD Task Runtime, Risk Policy, Memory and existing tool execution instead of duplicating a second agent state machine.
- Added `local_ai_status`, `local_ai_route`, `local_ai_verify`, and `local_ai_probe`. All four are read-only/advisory in v0.16.0 and cannot execute workstation actions or grant authorization.
- Added tiered fast-path routing across deterministic rules, semantic retrieval, tiny/small local-model candidates, optional local reasoning, and ChatGPT cloud escalation.
- Added a verifier gate that never replays ambiguous actions and explicitly defers side-effect authorization to the existing NHD policy system.
- Added loopback-only provider discovery/probing for Ollama, LM Studio/OpenAI-compatible endpoints and llama.cpp, plus Hermes Agent installation detection. External model endpoints are blocked by default in this foundation.
- Exposed Local Intelligence status in both `workstation_health` and local `/api/health`. Model invocation remains deliberately disabled until local latency/accuracy benchmarks justify enabling it.

## 0.15.0 - 2026-10-09

- Added incremental project file indexing with a debounced local watcher, single-path refresh/removal, watcher health telemetry, and automatic watch startup for the configured project workspace.
- Added `fs_index_watch` for watcher status/start/stop/refresh without weakening filesystem write protections.
- Exposed the same incremental watcher telemetry through local `/api/health`, keeping dashboard/deployment health checks consistent with `workstation_health`.
- Added a read-only MCP Tasks 2026 compatibility projection mapping durable NHD task state to `working`, `input_required`, `completed`, `failed`, and `cancelled`, including elicitation-shaped input requests for paused/confirmation states.
- Added `task_agent_cycle`, a deterministic step/verify/input/terminal coordinator that never executes tools or treats task metadata as authorization.
- Preserved existing preview/apply transactions, risk-based task authorization, no automatic replay after ambiguous actions, Emergency Stop, and current legacy MCP transport compatibility.
- Deliberately deferred the SDK v2 / 2026-07-28 transport cutover to a separate migration because the stable v2 SDK uses a split package/API surface and a modern handshake; v0.15.0 provides the backward-compatible runtime foundation first.

## 0.14.0 - 2026-09-29

- Added Video Intelligence with five MCP tools: `video_inspect`, `video_understand`, `video_search`, `video_frame`, and `video_context`.
- Added subtitle-first understanding for local and online video, including embedded subtitle extraction and yt-dlp remote/automatic caption retrieval before any speech recognition work.
- Added local `faster-whisper` ASR fallback with speed-oriented defaults: tiny (FAST), base (SMART), small (DEEP), using CPU int8 when CUDA is unavailable.
- Added sparse visual understanding: low-resolution URL visual caching, keyframe/scene sampling, exact on-demand frames, and multimodal MCP image returns without reading every frame.
- Added reusable source-fingerprint cache and timestamped semantic timelines so later questions can search or inspect only relevant time ranges.
- Added the `video-understanding` media skill and integrated Video readiness into workstation health/tool inventory.
- Added dedicated Video unit tests and an end-to-end synthetic video validation covering metadata, embedded subtitles, keyframes, timeline search, exact frame extraction, and ranged context.

## 0.13.0 - 2026-09-28

- Added project-per-task orchestration: a rootless new durable task automatically creates a persistent physical project folder under the configured project workspace root (default `D:\\NHD Projects`) and initializes its existing `.nhd` project state.
- Added durable task-to-project marker files and project references so task identity survives ChatGPT tab changes.
- Added explicit external artifact bindings: file/document references and working-state paths resolve back to the same project even when the file lives outside the project folder.
- Added automatic project-memory hooks for filesystem writes/moves and offline Office edits, complementing existing Office Live working-state hooks.
- Added a multi-project local API and dashboard project list showing project folders and their active/latest durable tasks.
- Preserved backward compatibility for existing manually initialized projects and explicit task roots.


## 0.12.0 - 2026-09-28

- Added a structured `resumeState` to context bootstrap so new chats can resume deterministically from the active durable step/task, semantic checkpoint, or idle project state.
- Active durable steps now outrank stale semantic/task next-action text, preventing a new chat from repeating an already executed restart or other completed transition.
- Exposed `runtimeVersion` from the package manifest as live runtime authority and added the authoritative package version to consolidated memory.
- Reclassified legacy project memory as historical/non-authoritative context and documented the full authority order used during resume.
- Updated `context_bootstrap` tool guidance and added regression coverage for stale semantic next-action conflicts.


## 0.11.3 - 2026-09-27

- Memory Reconciler now safely normalizes an `expired` task to `completed` only when every recorded terminal step is verified, no active step remains, and final evidence explicitly indicates completion.
- Added an auditable `reconcileExpiredCompletion` transition in Task Runtime; each repair appends a reconciliation checkpoint instead of silently rewriting history.
- Incomplete or ambiguous expired tasks remain expired; interrupted or failed terminal steps block automatic completion repair.
- Added regression coverage for both the successful repair path and the incomplete-task safety boundary.
- Full MCP regression passes 197/197 with zero failures or skips.
## 0.11.2 - 2026-09-27

- Fixed cross-chat resume state so a semantic checkpoint with no next action clears stale workspace.next_action.
- Completed-task lifecycle now moves terminal task identity to working.last_task.* and clears working.current_task.* when no active task remains.
- Added freshness classes and TTL expiry for transient runtime, Office, browser, operational and current-document facts while preserving durable/project facts.
- Added bounded automatic synchronization of the latest semantic checkpoint into each project's .nhd\memory.md without replacing user-maintained project memory.
- Added a Memory Reconciler that refreshes active task state, expires stale facts, clears stale objectives, and flags expired tasks that contain verified completion evidence without rewriting their audit state.
- Expanded context_checkpoint structured facts with optional freshness/TTL and explicit clear_facts.
- Added regression coverage for all five Memory reliability fixes; full production suite passes 195/195, including active-step resume precedence after restart.
## 0.6.0 - 2026-09-13

- Added deterministic planning-only `WorkstationRouter` and public `workstation_plan`, selecting structured APIs before Browser DOM, Windows UI Automation and verified visual fallback.
- Added runtime capability snapshots so planning reflects actual write lock, Emergency Stop, Office app readiness, Browser executable, Desktop Companion and intake/PDF readiness.
- Added first-class verification/recovery primitives: `WorkstationVerifier`, `RecoveryController`, `RecoveryStateMachine`, and structured action receipts.
- Added `browser_wait_for` for URL/title/text/value/no-navigation post-conditions.
- Added `browser_click_verified` and `browser_fill_verified`: each action executes once, requires machine-checkable verification and fresh DOM evidence, and never repeats automatically after an ambiguous outcome.
- Verified fill receipts record character count without echoing filled text.
- Added pre-action Browser selector identity checks; stale controls are rejected when tag/type/name/text/href identity changes.
- Rejected v0.6.0-rc1 after live validation exposed Edge `edge://sync-confirmation-dialog/` target drift. RC2 adds controlled-target affinity and avoids generic fallback to Edge/Chrome internal pages.
- Added six dedicated Browser target-affinity tests; final v0.6 suite contains 94 passing tests with zero failures/skips.
- Increased production MCP registry from 62 to 66 tools.
- RC2 candidate validation: SHA-256 manifest clean, 94/94 tests passed, candidate server reported 0.6.0/66 tools, and verified Browser live smoke passed on an isolated Edge profile/port.
- Deployed only `dist`, `package.json`, and `package-lock.json`; Office bridge and Electron launcher were intentionally unchanged.
- v0.6 cutover added pending-action=0 preflight gating and used the proven WMI-owned external helper with automatic rollback to v0.5.0.
- Production post-deploy verification: 0.6.0, 66 tools, tunnel Online at https://mcp.nhdmcp.io.vn, Office/Screen/Desktop companions connected, pending actions 0, 94/94 production tests passed, 74/74 deployment files matched RC2 hashes, and production Browser verified-action live smoke passed.
- Stable v0.5.0 rollback backup: `deploy-backups\v060-20260913-194518`.

## 0.5.0 - 2026-09-13

- Added dedicated Chromium Browser automation through CDP with isolated browser profile, explicit HTTP/HTTPS navigation, DOM inspection, safe text fill, bounded waits and viewport screenshots.
- Added semantic browser action safety. Dangerous labels remain blocked and controls are also blocked when their DOM semantics indicate form submission, file upload, download, external-protocol/script links, credentials or other sensitive actions.
- Browser end-to-end smoke verifies safe navigation/fill/click while blocking Delete, a harmless-labelled form submit (`Continue`), download controls and password fields.
- Added confirmation-protected Word Live Write: preview captures an exact active-selection fingerprint; apply fails when the selection changes, replaces only the confirmed selection and reads Word again to verify the result.
- Added Office Companion authentication on both `/status` and `/action` using the shared workstation companion secret. Electron's Office availability probe now sends the authenticated header as well.
- Office Live Write end-to-end validation replaced `beta` with `BETA_OK`, verified the resulting selected range, and confirmed one-time token reuse is rejected.
- Preserved v0.4.2 Terminal lifecycle protections and v0.4.1 tunnel watchdog behavior.
- Production MCP registry increased from 53 to 62 tools: 7 Browser tools plus 2 Office Live Write tools.
- Built immutable release candidate `release-candidates\v0.5.0-rc2` with SHA-256 manifest. Candidate changed 19 `dist` files versus v0.4.2 plus the Office bridge, Electron launcher and package manifests.
- Candidate validation: 29 passed, 0 failed, 0 skipped; Browser smoke passed; authenticated Office Live Write smoke passed; candidate server reported `0.5.0 / 62 tools` on isolated staging while production v0.4.2 remained Online.
- Deployed with a WMI-owned external cutover helper, automatic v0.4.2 rollback, clean Electron restart and mandatory version/tunnel/companion/tool verification.
- Production post-deploy verification: version `0.5.0`, Cloudflare Tunnel Online at `https://mcp.nhdmcp.io.vn`, 62 live tools, Office/Screen/Desktop companions connected, Browser runtime ready, release files matching the candidate 67/67, and full production regression 29 passed / 0 failed.
- Production Browser semantic smoke passed after deployment.
- ChatGPT connector note: the live `/api/tools` registry reports 62 tools, but a conversation whose connector schema was mounted before the upgrade can remain pinned to its original function list. This is a client/harness schema cache, not a server registry failure; a newly mounted connector session/chat is required to expose the new function schemas to the model.

## 0.4.2 - 2026-09-13

- Fixed TerminalService concurrency slots being held indefinitely when a PowerShell launcher exited but a long-lived descendant inherited stdout/stderr handles.
- Terminal runs now finish shortly after the PowerShell launcher emits `exit` instead of waiting forever for descendant-inherited pipe handles to close.
- Added stale PID pruning before terminal concurrency enforcement and while listing active runs, allowing the service to self-heal dead launcher entries without restarting MCP.
- Improved `terminal_cancel` reconciliation so a cancelled run is removed when its launcher PID is no longer alive.
- Added regression coverage for long-lived descendants, stale dead-launcher entries, and recovery when all three terminal slots are stale.
- Recovered three stuck v0.5 staging launcher slots without restarting production by identifying and stopping only the staging listeners on ports `39110`, `39112`, and `39113`; production port `39100` was left untouched.
- Backported only `terminal.js`, `terminal.d.ts`, and `terminal.js.map` onto the v0.4.1 baseline so Browser and Office Live Write v0.5 work did not leak into production.
- Preserved the current 53-tool production baseline, including `office_live_read`, while explicitly excluding Browser and Office Live Write v0.5 tools.
- Completed the cutover with an external WMI-owned helper so restart/recovery no longer depends on the MCP process that is being stopped.
- Post-cutover verification confirmed version `0.4.2`, Cloudflare Tunnel Online at `https://mcp.nhdmcp.io.vn`, 53 tools, and production TerminalService hash matching the staged candidate.
- Live smoke test: a PowerShell launcher that spawned an 8-second descendant returned in about 0.31 seconds, proving the inherited-pipe slot leak is fixed in the running production process.
- Production baseline regression after deployment: 26 passed, 0 failed, 2 intentionally skipped v0.5 Word Live Edit tests.

## 0.4.1 - 2026-09-13

- Hardened Cloudflare Tunnel recovery after observed `cloudflared` exits with Windows exit code `4294967295` (`-1`).
- Added a tunnel watchdog with bounded exponential backoff (`2s -> 5s -> 10s -> 30s -> 60s -> 120s -> 300s`) and automatic retry only while the owner still wants the tunnel running.
- Manual tunnel stop, Emergency Stop and intentional runtime shutdown suppress automatic restart so the watchdog never fights owner actions.
- Preserved the tail of `cloudflared` stdout/stderr and added audit events for start, stop, process error, scheduled restart and stable recovery.
- Reset retry backoff after a stable connection interval instead of continuously increasing delays after transient failures.
- Migrated legacy persisted `cloudflaredPath` values from the ChatCode runtime to the MCP-owned `runtime\cloudflared.exe`, removing an unnecessary cross-application dependency.
- Upgraded the production Cloudflare connector binary from `cloudflared 2026.8.2` to `2026.9.1`; production now uses the project-owned binary.
- Added regression coverage for crash recovery, retry backoff, manual-stop suppression and Emergency Stop suppression.
- Deployed through a backup-first cutover with automatic rollback support; post-cutover health verified version `0.4.1`, named tunnel Online at `https://mcp.nhdmcp.io.vn`, and `restartAttempt=0`.

## 0.4.0 - 2026-09-13

- Added Windows UI Automation based desktop navigation with short-lived selectors, bounded control inspection, safe text entry, approved navigation keys, window activation and action auditing.
- Added an owner-controlled visual click fallback for applications such as Chromium sidebars that do not expose their controls. Clicks use normalized coordinates constrained to the selected top-level window and must be verified by a subsequent observation.
- Added `AutomationElement.FromPoint()` preflight for visual clicks. The companion now rejects points outside/covered over the selected window, blocks recognizable dangerous controls, and returns hit-test metadata for post-action verification.
- Added approved read-only intake folders with recent-file discovery, temporary-download rejection, junction blocking, stable-size detection, MIME metadata and SHA-256 correlation.
- Added public PDF inspect/read/search/render/OCR actions. Native text extraction is always available; rendering and OCR report their actual local worker readiness.
- Added `desktop_document_intake` for application/conversation/latest-PDF workflows with resumable diagnostic stages.
- Expanded dashboard permissions and the Desktop & Intake view with live companion, inbox, PDF and OCR status. MCP registry now exposes 52 tools.
- Fixed companion lifecycle so the Electron-owned backend is stopped with the app and Screen/Desktop Companion starts on every app launch.
- Persisted the owner's tunnel Start/Stop choice across normal restarts, kept Emergency Stop authoritative, and removed the internal companion secret from the localhost dashboard configuration response.
- Added regression tests for intake boundaries, PDF extraction, desktop owner controls and the new MCP registry surface.

## 0.3.1 - 2026-09-12

- Added a dashboard **Tools** page and localhost `/api/tools` endpoint backed by the live MCP tool registry. It reports all 46 registered tools and effective status under current Skills, Screen, Terminal, write-lock and Emergency Stop settings.
- Made `package.json` the single source of version metadata for HTTP health, the `workstation_health` tool, and MCP protocol initialization.
- Fixed multi-DOCX node collisions by migrating `document_nodes` to the composite identity `(document_id, id)` and constraining FTS joins by both fields.
- Added paragraph nodes and kind-aware semantic ranges: paragraph, clause, article and chapter edits now stop at their correct structural boundary.
- Made context packs strictly budgeted with `usedTokens`, `remainingTokens`, omitted-item accounting and complete-semantic-block trimming.
- Made offline DOCX apply transactional: build and validate a temporary DOCX/map before replacement, then restore the original if map commit fails.
- Extended durable edit passes with affected nodes and lifecycle status, bounded project status, and projection correctness.
- Added QA for duplicate/missing articles and clauses plus invalid Article/Clause/Point references.
- Added regression coverage for multi-document isolation, range edits, context budgets, atomic failure injection, restart persistence, QA and a real DOCX-copy workflow.

## 0.3.0 - 2026-09-12

- Added adjacent `.nhd` project state with SQLite authority and readable projections.
- Added durable decision statuses, explicit confirmation, project source snapshots and state snapshots.
- Added structured DOCX chapter/article/clause mapping with stable OOXML anchors and dependency graph extraction.
- Added bounded context planning, edit sessions, semantic DOCX edit preview/apply and document consistency QA.
- Preserved all v0.2.2 security and compatibility behavior; added v0.3 regression coverage.

## 0.2.2

- Stabilized Screen Companion startup when another listener owns the port.


