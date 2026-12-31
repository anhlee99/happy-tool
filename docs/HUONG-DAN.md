# Làm video với Happy Studio

## So sánh giọng đọc

Trong **Kênh → Giọng đọc và nhạc**, nhập một câu và bấm **Nghe thử**. Đổi công cụ rồi bấm lại để nghe các mẫu cạnh nhau. Mỗi công cụ giữ mẫu mới nhất trong trang. Đổi câu sẽ xóa các mẫu. Bấm **Lưu kênh** khi đã chọn, sau đó chạy lại bước tạo giọng và dựng lại video. Nếu có nhân vật dùng giọng riêng, hãy cập nhật tên giọng của họ theo công cụ mới.

| Công cụ | Cách dùng |
| --- | --- |
| Piper (`sherpa`) | Mặc định, tải mô hình lần đầu rồi chạy trên máy. |
| VieNeu (`vieneu`) | Cài [uv](https://docs.astral.sh/uv/), chạy `npm run setup:vieneu` và tải lại trang. Lệnh cài Python 3.12 riêng cùng [VieNeu-TTS](https://github.com/pnnbao97/VieNeu-TTS) v3 Turbo ONNX trong thư mục dữ liệu, tải mô hình và thử đọc. Khi tạo giọng, máy chạy offline. Chọn tên có dấu trong danh sách hoặc để trống dùng `VIENEU_VOICE` (Phạm Tuyên). |
| VBee (`vbee`) | Điền `VBEE_APP_ID` và `VBEE_ACCESS_TOKEN` vào `.env` rồi khởi động lại máy chủ. Nhập mã giọng Realtime hoặc dùng `VBEE_VOICE` (Ngọc Huyền). [VBee Realtime](https://api-docs.vbee.vn/vbee-api/text-to-speech/realtime-api) nhận văn bản qua mạng, tối đa 300 ký tự mỗi cảnh và tốc độ tối đa 1,9×. Nghe thử cũng sử dụng hạn mức tài khoản. |
| Edge (`edge`) | Cần mạng. Có thể nhập `vi-VN-NamMinhNeural` hoặc để trống dùng `TTS_EDGE_VOICE`. |

`TTS_PROVIDER=sherpa` trong `.env` là lựa chọn chung cho các kênh để mặc định. Thay bằng mã công cụ trong bảng rồi khởi động lại nếu muốn đổi mặc định. Giữ khóa trong `.env` trên máy.

## Bắt đầu

1. Chạy `npm ci`, `npm run setup:browser` rồi `npm start`. Mở [Happy Studio](http://127.0.0.1:8787).
2. Tạo kênh. Chọn khung hình, màu, giọng, quy tắc viết và phong cách hình. Tải tối đa 8 ảnh mẫu JPEG hoặc PNG, mỗi ảnh tối đa 20 MB. Ghi tên, ngoại hình, giọng riêng của từng nhân vật và nhấn **Lưu kênh**.
3. Ở Blueprint, dán transcript hoặc thử liên kết YouTube. Nếu phụ đề không tải được, giữ liên kết và dán lời chép vào cùng biểu mẫu. Có thể thử với `examples/transcripts/vi-sao-ta-ngap.txt`.
4. Tạo dự án, nhập ý tưởng và số giây. Chọn blueprint nếu muốn học cấu trúc video mẫu.
5. Tạo kịch bản, rồi phân cảnh. Với chế độ `manual`, mở **Hộp thư LLM** khi ứng dụng chờ. Chép prompt, gửi kèm các ảnh mẫu hiển thị nếu có và dán JSON trả lời. Khi ứng dụng yêu cầu sửa, gửi lại toàn bộ JSON đã chỉnh. Có thể trả lời bằng tệp qua CLI.
6. Nếu một góp ý hữu ích cho mọi dự án, bấm **Ghi nhớ cho kênh** trước khi gửi yêu cầu sửa kịch bản. Chỉnh hoặc xóa bài học trong Kênh. Góp ý riêng của dự án chỉ áp dụng cho lần sửa đó.

## Tài nguyên

- **Tạo giọng đọc và tìm footage** dùng Piper trên máy và các kho ảnh khả dụng. Lần đầu cần mạng để tải giọng. Muốn dùng Pexels hoặc Pixabay, điền khóa tương ứng vào `.env` và khởi động lại máy chủ.
- **Dùng LLM chọn hình** là tùy chọn. Với mỗi cảnh cần tìm, model được xem tiêu đề, mô tả, liên kết, kích thước và thời lượng của tối đa 8 ứng viên trong nhóm đã xếp hạng. Gửi `{"choice":0,"reason":"Không có đúng chủ thể"}` để từ chối. Cảnh chưa có ảnh sẽ dùng thẻ chữ. Khi đổi ảnh thất bại, ảnh cũ được giữ lại.
- **Thay hình** nhận JPEG, PNG hoặc MP4 tối đa 100 MB. Studio tạo bản sao đã chuẩn hóa, video bỏ âm thanh và chỉ giữ phần đầu đủ dài cho cảnh cùng phần dự phòng. Mỗi thay đổi tạo một phiên bản tài nguyên.
- **Tạo ảnh · manual** chuẩn bị yêu cầu theo cảnh và ảnh mẫu. Mở Hộp thư, chép prompt và tải các ảnh tham chiếu sang công cụ bạn chọn. Gửi ảnh kết quả về cùng yêu cầu. Ảnh được gắn vào đúng cảnh. Nếu không còn muốn tạo, trở lại Tài nguyên và bấm **Dừng**. Không có ảnh nào tự gửi ra ngoài ở chế độ manual.
- **Tìm lại hình stock** giữ ảnh tự tải và ảnh tự tạo trên cùng phân cảnh. Nếu muốn thay riêng ảnh đó bằng stock, bấm **đổi hình** trên cảnh. Khi kịch bản thay đổi, cập nhật phân cảnh rồi tạo lại tài nguyên trước khi dựng.

## Thử và so sánh prompt

Trong **Prompt**, chọn mẫu rồi lưu phiên bản mới. Chọn một lần chạy và bấm **Thử lại lần đã chọn**. Lần thử dùng lại biến, tệp tham chiếu, provider và tiêu chí kiểm tra đã ghi nhận. Với model API, tên model sử dụng cấu hình hiện hành. Ảnh mẫu cần còn trên đĩa. Các lần chạy trước khi có dữ liệu này chỉ xem được lịch sử.

Kết quả thử chỉ nằm trong lịch sử. Bấm **So sánh** ở một lần khác có cùng đầu vào để xem hai kết quả, số lượt, lỗi, ghi chú và điểm sao cạnh nhau. Bản có lỗi kiểm tra vẫn được giữ để biên tập và được đánh dấu **cần sửa**. Nếu lượt sửa lỗi mạng, xem kết quả tốt nhất đã lưu và chi tiết lượt lỗi.

## Dựng và xuất bản

Mở **Dựng phim → Biên tập**. Di chuyển, bỏ cảnh hoặc đổi thời gian giữ hình. Với cảnh có lời, thời gian này là khoảng nghỉ sau lời đọc. Với cảnh không lời, đó là toàn bộ thời lượng cảnh. Để trống để tự tính. Bấm **Cập nhật bản xem trước** để lưu. Dựng MP4 dùng lại thứ tự đã lưu cho cùng phân cảnh.

Sau khi dựng, mở **Chuẩn bị xuất bản** bên dưới video. Dừng video tại khung muốn lấy làm ảnh bìa, tải JPEG và tệp văn bản gồm tiêu đề, mô tả, thẻ và ghi nguồn. Lưu nội dung đã sửa bằng nút tải trước khi rời trang. Kiểm tra giấy phép từng tài nguyên. Studio không đăng trực tiếp lên kênh.

## Đổi công cụ tạo ảnh

1. Tạo lớp triển khai `ImageGenerator` từ `@studio/core` trong `packages/tools/src/images/`. Xem `manual.ts` để biết cách triển khai.
2. Đăng ký đối tượng bằng `tools.images.register(...)` trong `packages/tools/src/index.ts`. Đặt `IMAGE_PROVIDER` trong `.env` bằng `id` của đối tượng rồi khởi động lại.
3. Phương thức `generate` nhận prompt đã điền, tỉ lệ, đường dẫn ảnh mẫu và `AbortSignal`. Trả về một `File` JPEG hoặc PNG tối đa 20 MB. Provider quản lý kết nối và hủy yêu cầu. Studio quản lý tệp, phiên bản, lưu lịch sử và so sánh. Nếu nhà cung cấp hoạt động qua mạng, xem lại những ảnh được gửi trước khi sử dụng.

## Kiểm tra và vận hành

- `npm run typecheck` kiểm tra cả mã kiểm thử trình duyệt. `npm test` chạy bộ kiểm thử Node. `npm run test:ui` build web, dùng Chromium và ffmpeg trong thư mục tạm. Bài thử sử dụng giọng giả lập, ảnh thử và câu trả lời manual đã soạn sẵn. Không cần API key.
- `MAX_JOBS=3` giới hạn tác vụ đồng thời trong mỗi tiến trình. Tác vụ chờ trả lời thủ công giữ một chỗ. Có thể dừng tác vụ trong hàng đợi. Renderer xếp hàng riêng. `RENDER_CONCURRENCY` giới hạn số luồng dựng.
- `npm run cli -- run assets --project <id> --review` bật chọn hình. Thêm `--refresh` để tìm lại stock. `npm run cli -- run assets --project <id> --illustrate b01` tạo ảnh cho cảnh đã có tài nguyên. Dùng `npm run cli -- inbox` và `npm run cli -- answer <id> <file>` để trả lời bằng JSON hoặc ảnh đúng loại.
- Sao lưu `data/studio.sqlite`, `workspace/` và `skills/` cùng nhau khi máy chủ đã dừng.
