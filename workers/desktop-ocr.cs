// 0.42.1: đọc chữ trong ảnh bằng bộ nhận chữ có sẵn của Windows 10 trở lên (Windows.Media.Ocr), ngay trên máy, khoảng 0,1 giây một cửa sổ.
// Tệp riêng vì nó cần siêu dữ liệu WinRT: bộ điều khiển (desktop-worker.cs) chỉ biên dịch tệp này khi có việc cần đọc chữ trong hình,
// nên máy thiếu bộ nhận chữ thì mọi việc khác vẫn chạy. Chỉ dùng cú pháp C# 5.
using System;
using System.Collections.Generic;
using System.Threading;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace NhdPc
{
    public static class Ocr
    {
        static readonly OcrEngine[] engines = new OcrEngine[2];
        /** Tiếng Việt nếu máy có, rồi tới ngôn ngữ của người dùng, rồi bất cứ bộ nào đang cài. */
        static OcrEngine Pick()
        {
            foreach (var l in OcrEngine.AvailableRecognizerLanguages) if (l.LanguageTag.StartsWith("vi", StringComparison.OrdinalIgnoreCase)) return OcrEngine.TryCreateFromLanguage(l);
            var own = OcrEngine.TryCreateFromUserProfileLanguages(); if (own != null) return own;
            foreach (var l in OcrEngine.AvailableRecognizerLanguages) { var any = OcrEngine.TryCreateFromLanguage(l); if (any != null) return any; }
            throw new Exception("OCR: máy này chưa cài bộ nhận chữ nào.");
        }
        /** Mỗi chữ một mục {dòng, chữ, x, y, rộng, cao}, tính theo điểm ảnh của ảnh BGRA đưa vào. Hai lượt đọc cùng lúc dùng hai bộ máy, slot 0 và 1. */
        public static List<object[]> Read(byte[] pixels, int width, int height, int slot)
        {
            var engine = engines[slot] ?? (engines[slot] = Pick()); IBuffer data;
            // AsBuffer và AsTask cần gói siêu dữ liệu gộp của bộ SDK, máy thường không có. DataWriter và vòng chờ thì chỉ cần những gì Windows có sẵn.
            using (var writer = new DataWriter()) { writer.WriteBytes(pixels); data = writer.DetachBuffer(); }
            using (var image = SoftwareBitmap.CreateCopyFromBuffer(data, BitmapPixelFormat.Bgra8, width, height, BitmapAlphaMode.Ignore))
            {
                var job = engine.RecognizeAsync(image); for (int i = 0; job.Status == AsyncStatus.Started; i++) { if (i > 4000) { job.Cancel(); throw new Exception("OCR: đọc chữ trong hình lâu quá 20 giây."); } Thread.Sleep(5); }
                if (job.Status != AsyncStatus.Completed) throw new Exception("OCR: không đọc được chữ trong hình. " + (job.ErrorCode == null ? "" : job.ErrorCode.Message));
                var all = new List<object[]>(); int line = 0;
                foreach (var l in job.GetResults().Lines) { foreach (var w in l.Words) all.Add(new object[] { line, w.Text, w.BoundingRect.X, w.BoundingRect.Y, w.BoundingRect.Width, w.BoundingRect.Height }); line++; }
                return all;
            }
        }
    }
}
