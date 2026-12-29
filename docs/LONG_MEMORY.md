# Trí nhớ dài hạn

Từ 0.43.0, `context_recall` trả lời một câu hỏi về việc cũ bằng đúng đoạn đã ghi, lấy từ mọi nhật ký chung, trang luật, ghi nhớ và quy trình cùng lúc. Trước đó AI phải đọc cả nhật ký rồi tự tìm.

## Đọc từ đâu

- `<knowledgeLocalDir>/memory/*.md` và `<knowledgeLocalDir>/quy_trinh/*.md`: luôn đọc.
- `longMemory.sources` trong cấu hình: đường dẫn đầy đủ, `*` thay cho một phần tên, ví dụ `D:\NhatKy\*\NHAT_KY.md` (trong JSON mỗi dấu `\` viết hai lần). Tên bắt đầu bằng `_` hay `.` bị bỏ qua, trừ khi mẫu ghi rõ tên ấy.

Tệp là bản gốc duy nhất. Harness giữ bản đọc sẵn trong bộ nhớ, mỗi lần được hỏi chỉ xem tệp nào vừa đổi rồi đọc lại mục mới. Không tóm tắt, không gọi mô hình. Muốn sửa điều đã nhớ thì sửa tệp.

### Việc không ai ghi nhật ký

Mỗi lượt `code_run` có tên việc được cộng vào bảng `memory_jobs` của `workstation.sqlite`: lời người dùng nhờ (từ `brain_start`), lúc bắt đầu, lúc xong, số lượt và đường dẫn các tệp nhắc tới. Lần đầu bảng được lấp từ sổ lượt chạy đã có. Việc từ năm lượt trở lên, đã xong nửa giờ mà không có mục nhật ký nào quanh lúc ấy mang tên nó thì thành một mục nhớ, nguồn `chua_ghi_nhat_ky`: biết đã làm hôm nào, được nhờ gì, tệp ở đâu, không biết kết quả. Có mục nhật ký rồi thì dấu vết ấy thôi hiện.

Chat đã chạy mười lượt mà chưa nối mục nào vào nhật ký chung thì nhận một lời nhắc, một lần.

## Dùng

```js
await tools.context_recall({ query: "giá trà gừng hiện nay" })              // câu hỏi, đúng lời người dùng
await tools.context_recall({ query: "giá trà gừng\ntrà gừng bao nhiêu một ly" }) // nhiều cách hỏi một điều, mỗi dòng một cách
await tools.context_recall({ query: "giá trà gừng\ncòn bao nhiêu đàn ong" })    // hai điều khác nhau trong một lượt
await tools.context_recall({ source: "quan tra", since: "hôm qua" })        // các mục mới nhất của một nhật ký
await tools.context_recall({ id: "ab12cd" })                                // đọc trọn một mục
await tools.context_recall({ root: "D:/Du_an/A", query: "..." })            // cách cũ: nội dung đã lưu của riêng dự án ấy
```

Trả về `{ note?, results: [{ id, date, source, title, text }] }`. `note` chỉ có khi cần cẩn thận: "Not certain" là vài mục gần giống nhất, "Nothing about this" là không có, kèm chữ nào trong câu hỏi không thấy ở đâu cả.

Hỏi nhiều dòng (tối đa năm): các dòng cùng trỏ về một chỗ được coi là nhiều cách hỏi một điều và cộng điểm lại; dòng khác hẳn thì có phần trả lời riêng, dòng nào không có hay chưa chắc thì `note` nói đúng dòng ấy.

`brain_start` tự kèm tối đa hai mục (khoảng 700 ký tự) khi yêu cầu khớp chắc với một việc cũ, ở trường `tri_nho`. Câu ngắn như "sửa đi" và việc chạy lặp lại hằng ngày thì không kèm.

## Cách tìm

1. `memory-entries.ts` tách tệp thành mục theo tiêu đề có ngày, mỗi mục gồm nhiều ý nguyên văn dưới khoảng 320 ký tự. Khóa bí mật và số căn cước bị che ngay ở đây.
2. `memory-text.ts` đưa các cách viết về một dạng: có dấu, không dấu, Telex, ngày, giờ, tiền, từ viết tắt.
3. `memory-index.ts` chấm từng ý theo độ hiếm của chữ và cặp chữ, ưu tiên mục mới và trang còn được sửa, gộp các mục giống nhau, trả mục đứng đầu rộng hơn các mục sau, kèm ý có đúng loại điều được hỏi (con số, ngày giờ, đường dẫn), và thêm mục mới nhất nếu điều ấy có thể đã đổi.
4. `memory-jobs.ts` giữ dấu vết của từng việc.
5. `long-memory.ts` theo dõi tệp, nhận câu hỏi và gói kết quả trong `maxChars` (mặc định 1.800) ký tự.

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
