# Trí nhớ dài hạn

Từ 0.43.0, `context_recall` trả lời một câu hỏi về việc cũ bằng đúng đoạn đã ghi, lấy từ mọi nhật ký chung, trang luật, ghi nhớ và quy trình cùng lúc. Trước đó AI phải đọc cả nhật ký rồi tự tìm.

## Đọc từ đâu

- `<knowledgeLocalDir>/memory/*.md` và `<knowledgeLocalDir>/quy_trinh/*.md`: luôn đọc.
- `longMemory.sources` trong cấu hình: đường dẫn đầy đủ, `*` thay cho một phần tên, ví dụ `D:\NhatKy\*\NHAT_KY.md` (trong JSON mỗi dấu `\` viết hai lần). Tên bắt đầu bằng `_` hay `.` bị bỏ qua, trừ khi mẫu ghi rõ tên ấy.

Tệp là bản gốc duy nhất. Harness giữ bản đọc sẵn trong bộ nhớ, mỗi lần được hỏi chỉ xem tệp nào vừa đổi rồi đọc lại mục mới. Không tóm tắt, không gọi mô hình. Muốn sửa điều đã nhớ thì sửa tệp.

### Việc không ai ghi nhật ký

Mỗi lượt `code_run` có tên việc được cộng vào bảng `memory_jobs` của `workstation.sqlite`: lời người dùng nhờ (từ `brain_start`), lúc bắt đầu, lúc chạy lần cuối, số lượt và đường dẫn các tệp nhắc tới. Lần đầu bảng được lấp từ sổ lượt chạy đã có.

Từ 0.44.0 còn giữ cả kết quả, và nói rõ độ chắc của từng điều:

| Câu trong trí nhớ | Lấy ở đâu | Chắc tới đâu |
| --- | --- | --- |
| `Đã thấy: xuất D:\...\a.pdf 14:05; bấm "Lên lịch" trong business.facebook.com 14:07` | lệnh ghi, xuất, in, tải, chuyển, xóa và cú bấm nút đã báo thành công (`run-witness.ts`) | Harness thấy |
| `Đã thấy tệp lưu trong lúc làm: ...` | chỉ mục tệp của `fs_recent`: tệp lưu đúng lúc một lượt chạy, mà script hay kết quả của lượt ấy có nhắc tới tên hay thư mục của nó; tệp chép vào máy giữa hai lượt (trừ Downloads và script) thì lượt sau phải gọi đúng tên; tệp mà một việc khác chạy cùng lúc gọi đúng tên, còn việc này chỉ nhắc tới thư mục, thì là của việc kia, trừ khi nó mang tên việc này; lượt chỉ gọi công cụ đọc thì script phải gọi đúng tên tệp mới tính | Harness thấy |
| `Lượt cuối 14:09 trả về: ...` | vài dòng đáng giữ của ba lượt cuối, bỏ những chữ AI viết sẵn trong script như `return "Đã xong"` | Harness thấy |
| `Có lẽ là kết quả, vì tên giống việc này: ...` | tệp mang gần đủ chữ trong tên việc, lưu trong lúc làm hay trong một giờ sau (việc chỉ xem, tìm, in thì mười phút), và chưa thấy là của việc khác: thường là bản AI giao trong khung chat rồi người dùng tải về | chưa chắc |
| `Đã thấy cất bản cũ của: ...` | tài liệu chép sang thư mục cất bản cũ (`99_BAN_CU`, `_BAN_GOC_truoc_...`, `_sao_luu`): việc ấy sắp sửa hay thay chính chúng | Harness thấy |
| `Đã thấy tệp để tạm, có thể nay đã xóa: ...` | tài liệu lưu ở thư mục tạm; chỉ kể khi việc không để lại gì khác, hoặc chỉ để lại script | Harness thấy lúc ấy |
| `AI báo lúc 14:10, chưa ai kiểm: ...` | dòng chú thích `// KQ: ...` (Python, PowerShell: `# KQ: ...`) trong script, hoặc `context_checkpoint` | lời AI |

Không thấy gì thì nói là không thấy. Không bao giờ tự suy ra "đã xong" từ việc một lượt chạy không báo lỗi.

Lượt nào đọc tin nhắn, hộp thư, bình luận hay danh sách khách thì không giữ chữ nào của nó, chỉ giữ việc đã làm (`nhấn ENTER trong Zalo`). Số điện thoại, căn cước, số tài khoản, thư điện tử và khóa bí mật bị che trước khi ghi vào sổ.

Việc từ năm lượt trở lên, hoặc ít lượt hơn mà có để lại thứ gì, nghỉ đã nửa giờ và không có mục nhật ký nào kể về nó thì thành một mục nhớ, nguồn `chua_ghi_nhat_ky`. Mục được coi là kể về nó khi viết từ lúc việc bắt đầu tới tám giờ sau lượt cuối, và có gần đủ chữ của tên việc ở tiêu đề hay trong hai ý liền nhau. Một dòng trong sổ lỗi không tính, vì nó chỉ chép tên việc đang làm lúc gặp lỗi. Có mục nhật ký rồi thì mục ấy thôi hiện, nhật ký kể thay; sổ chỉ còn giữ tên những tệp việc ấy làm ra, để việc khác có tên giống khỏi nhận nhầm.

Chat đã chạy sáu lượt mà chưa ghi kết luận ở đâu thì được nhắc một lần, tới lượt 24 vẫn chưa thì nhắc thêm một lần: nối một mục vào nhật ký chung, hoặc chỉ một dòng `// KQ:` trong script đằng nào cũng chạy.

## Dùng

```js
await tools.context_recall({ query: "giá trà gừng hiện nay" })              // câu hỏi, đúng lời người dùng
await tools.context_recall({ query: "giá trà gừng\ntrà gừng bao nhiêu một ly" }) // nhiều cách hỏi một điều, mỗi dòng một cách
await tools.context_recall({ query: "giá trà gừng\ncòn bao nhiêu đàn ong" })    // hai điều khác nhau trong một lượt
await tools.context_recall({ source: "quan tra", since: "hôm qua" })        // các mục mới nhất của một nhật ký
await tools.context_recall({ id: "ab12cd" })                                // đọc trọn một mục
await tools.context_recall({ root: "D:/Du_an/A", query: "..." })            // cách cũ: nội dung đã lưu của riêng dự án ấy
```

Trả về `{ note?, results: [{ id, date, source, title, text }] }`. `note` chỉ có khi cần cẩn thận: "Not certain" là vài mục gần giống nhất, "no entry covers the whole question, only ..." là chỉ khúc ấy của câu hỏi có mục trả lời, "Nothing about this" là không có, kèm chữ nào trong câu hỏi không thấy ở đâu cả. Khi nói không có mà vẫn kèm một đoạn ngắn thì đoạn ấy chỉ là chỗ gần nhất, thường là chuyện khác.

Hỏi nhiều dòng (tối đa năm): các dòng cùng trỏ về một chỗ được coi là nhiều cách hỏi một điều và cộng điểm lại; dòng khác hẳn thì có phần trả lời riêng, dòng nào không có hay chưa chắc thì `note` nói đúng dòng ấy.

`brain_start` tự kèm tối đa hai mục (khoảng 700 ký tự) khi yêu cầu khớp chắc với một việc cũ, ở trường `tri_nho`. Câu ngắn như "sửa đi" và việc chạy lặp lại hằng ngày thì không kèm.

## Cách tìm

1. `memory-entries.ts` tách tệp thành mục theo tiêu đề có ngày, mỗi mục gồm nhiều ý nguyên văn dưới khoảng 320 ký tự. Dòng có ngày trong sổ kiểu bảng (`- 21/11/2026 08:15 | máy in | ... | #L0a1b2c`) là một mục riêng; dòng `ĐÃ SỬA #L0a1b2c` viết sau đi kèm đúng lỗi ấy. Khóa bí mật và số căn cước bị che ngay ở đây.
2. `memory-text.ts` đưa các cách viết về một dạng: có dấu, không dấu, Telex, ngày, giờ, tiền, từ viết tắt. Tên ghép như "CapCut" chỉ tính là một chữ, viết liền hay viết rời đều khớp.
3. `memory-index.ts` chấm từng ý theo độ hiếm của chữ và cặp chữ, ưu tiên mục mới và trang còn được sửa, gộp các mục giống nhau, trả mục đứng đầu rộng hơn các mục sau, kèm ý có đúng loại điều được hỏi (con số, ngày giờ, đường dẫn), và thêm mục mới nhất nếu điều ấy có thể đã đổi.
4. `memory-jobs.ts` giữ dấu vết của từng việc, `memory-seen.ts` giữ kết quả của nó.
5. `long-memory.ts` theo dõi tệp, nhận câu hỏi và gói kết quả trong `maxChars` (mặc định 1.800) ký tự. Câu hỏi gom nhiều điều mà không mục nào đủ cả thì nó hỏi lại từng khúc, chia ở dấu phẩy, dấu chấm và chữ nối.

Trọng số nằm ở `INDEX_DEFAULTS`. Sửa trọng số thì đo lại bằng câu hỏi thật có đáp án, giữ riêng một bộ chưa từng dùng để chỉnh.

## Công tắc

`PATCH /api/config` có hiệu lực ngay ở lệnh kế tiếp:

```json
{ "longMemory": { "enabled": false } }
```

- `enabled: false`: `context_recall` và `brain_start` chạy y như 0.42.12.
- `brain: false`: chỉ thôi kèm mục cũ vào `brain_start`.
- `sources: []`: chỉ nhớ kho tri thức, không kể dấu vết việc nào; mô tả `code_run` và hướng dẫn máy chủ cũng y như 0.42.12.

`GET /api/long-memory` cho biết đang nhớ bao nhiêu tệp, mục, ý, bao nhiêu việc chưa có nhật ký, và tệp nào bị bỏ qua vì quá 4 MB.
