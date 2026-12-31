# Happy Studio v2

Xưởng làm video chạy trên máy của bạn: từ một video mẫu và một ý tưởng tới file MP4, qua năm bước có thể xem và sửa ở từng bước.

```
video mẫu ──► Blueprint ─┐
                         ├─► Kịch bản ─► Phân cảnh ─► Giọng đọc + footage ─► Dựng phim (MP4)
ý tưởng + kênh ──────────┘
```


## Chạy nhanh

Cần Node.js 22.19 trở lên.

```
npm ci
npm run setup:browser     # cài Chromium để dựng và kiểm thử
npm run start             # build giao diện và phục vụ tại http://127.0.0.1:8787
```

Không cần API key nào để thử: LLM mặc định ở chế độ `manual` (bạn dán câu trả lời từ ứng dụng chat bất kỳ vào trang Hộp thư LLM), giọng đọc chạy offline, footage lấy từ Wikimedia Commons và Openverse. Chép `.env.example` thành `.env` để đổi.

Piper là giọng mặc định. Vào **Kênh → Giọng đọc và nhạc** để nghe thử và so sánh. Muốn dùng VieNeu local, cài `uv` rồi chạy `npm run setup:vieneu`. VBee dùng `VBEE_APP_ID` và `VBEE_ACCESS_TOKEN` trong `.env`.

[Hướng dẫn sử dụng, thử giọng, thử prompt và đổi provider ảnh](docs/HUONG-DAN.md)

Lệnh khác: `npm test`, `npm run typecheck`, `npm run cli -- --help`, `npm run web` (giao diện ở chế độ phát triển, cổng 5173, cần `npm run server` chạy song song).

## Cấu trúc

```
skills/                 Prompt của từng bước, mỗi file một prompt (sửa được trong trang Prompt)
packages/core/          Lõi: không phụ thuộc công cụ cụ thể nào
  src/domain/           Cấu trúc dữ liệu, luật và phép kiểm tra thuần (dùng được cả trong trình duyệt)
  src/db/               SQLite: migrations, Store
  src/llm/              Provider LLM (manual, OpenAI-compatible), runSkill (gọi, kiểm tra, yêu cầu sửa)
  src/skills/           Đọc và render file prompt
  src/tools/types.ts    Hợp đồng cho mọi công cụ ngoài LLM
  src/pipeline/         Jobs và năm bước: extract, script, storyboard, assets, compose
packages/tools/         Công cụ cụ thể: giọng đọc, nguồn footage, YouTube
packages/renderer/      Remotion: composition, dựng MP4, ffmpeg (đo, thu nhỏ, kiểm tra bản dựng)
apps/server/            HTTP API (Hono) và CLI
apps/web/               Giao diện React
data/                   SQLite, mô hình giọng đọc, trình duyệt dựng phim (tự sinh)
workspace/              Media của từng kênh và dự án (tự sinh)
```

## Mở rộng

- **Thêm prompt hoặc sửa prompt:** sửa file trong `skills/`. Mỗi lần chạy được ghi lại kèm đúng phiên bản prompt đã dùng.
- **Thêm nguồn footage, giọng đọc, nguồn video mẫu:** viết một lớp theo `FootageProvider`, `TtsProvider` hoặc `ReferenceSource` trong `packages/core/src/tools/types.ts`, đăng ký trong `packages/tools/src/index.ts`.
- **Thêm LLM:** `studio.llm.register("tên", () => provider)`. Provider chỉ cần nhận tin nhắn và trả văn bản.
- **Thêm bước:** viết một `Stage` và đăng ký trong `packages/core/src/pipeline/stages/index.ts`.

Remotion miễn phí cho cá nhân và nhóm tới ba người; tổ chức lớn hơn cần giấy phép công ty của Remotion.
