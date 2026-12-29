# Nhật ký thay đổi cho agent tiếp theo

Phiên làm việc ngày 2026-12-29. File này tóm tắt dự án đã đổi thế nào và vì sao, để một agent khác tiếp tục mà không cần đọc lại cuộc trò chuyện. Mô tả cách dùng và API nằm trong `README.md`, ở đây không lặp lại.

## Tóm tắt một đoạn

Dự án cũ (commit `5bd35b3`) là một pipeline 8 agent chạy trên PostgreSQL, Redis/ARQ, n8n và Alembic. Người dùng thấy nó quá phức tạp cho MVP và yêu cầu viết lại tại chỗ. Bây giờ dự án là **một agent duy nhất chạy vòng lặp**, kiểu "Claude Code cho người viết bài và kịch bản": một tiến trình FastAPI, một file SQLite, không còn hạ tầng nào khác. Gần như toàn bộ mã cũ đã bị xóa.

**Mọi thay đổi chưa được commit.** `git status` có 53 file xóa, 11 file sửa, 22 mục mới. Bản cũ vẫn nguyên ở `origin/main`.

## Diễn biến quyết định của người dùng

Thứ tự này giải thích vì sao thiết kế có hình dạng hiện tại:

1. Yêu cầu chấm điểm dự án cũ. Kết quả khoảng 6/10: hạ tầng tốt, nhưng chỉ nhập chủ đề thì không viết được bài (không có tìm kiếm, prompt chỉ 1–3 dòng, vòng viết lại là code chết).
2. Muốn nhiều agent có đầu vào và đầu ra cố định, n8n điều phối, thêm "style prompt" quản lý riêng.
3. Bỏ n8n, chuyển sang điều khiển bằng API: GET trạng thái, POST hành động.
4. Kết luận pipeline nhiều agent là "micro task". Chốt một agent bọc quanh LLM, tự quyết định bước tiếp theo.

Các điểm người dùng đã xác nhận:

- Style quyết định đầu ra là bài viết hay kịch bản. Agent không gắn cứng loại đầu ra.
- Nội dung lấy từ kiến thức của LLM, chấp nhận không có dẫn nguồn. Cho phép dán tài liệu kèm đề bài.
- Lưu dữ liệu để cải thiện theo thời gian và có ghi nhớ theo chủ đề.
- Một tiến trình FastAPI và SQLite.
- Sửa thẳng trên `main`, không tách nhánh.
- Nhà cung cấp model nằm sau một interface.

## Kiến trúc hiện tại

Mỗi lượt, `agent._loop` lặp tối đa `MAX_STEPS` (12) lần: dựng ngữ cảnh từ DB, hỏi model điều khiển, nhận một JSON `{"thought","action","args"}`, thực hiện, ghi kết quả. Lượt kết thúc khi agent cần người dùng.

| File | Vai trò |
|---|---|
| `studio/agent.py` | Vòng lặp, 8 hành động, điều kiện của từng hành động, `distill` (rút bài học) |
| `studio/context.py` | Dựng prompt cho từng loại lời gọi từ dữ liệu trong DB |
| `studio/llm.py` | Gọi provider, thử lại lỗi tạm thời, ghi mọi lần gọi vào `llm_calls` |
| `studio/providers/` | `base.py` (interface), `mock`, `openai_compat`, `openrouter`, `google`, sổ đăng ký trong `__init__.py` |
| `studio/service.py` | Nghiệp vụ: tạo phiên, hành động của người dùng, style, chủ đề. API và test đều gọi qua đây |
| `studio/runner.py` | Tác vụ asyncio nền, mỗi phiên tối đa một lượt đang chạy |
| `studio/store.py`, `studio/db.py` | Truy vấn và lược đồ SQLite |
| `studio/api.py` | Lớp HTTP mỏng |
| `studio/static/` | Giao diện JavaScript thuần: chat, bản nháp, quản lý style và bài học |
| `prompts/` | `controller`, `researcher`, `writer`, `reviewer`, `distill` |

Tám hành động của agent: `set_brief`, `ask_user`, `research`, `propose_angles`, `set_angle`, `write_draft`, `review_draft`, `reply`. Ba hành động kết thúc lượt là `ask_user`, `propose_angles`, `reply`.

## Quyết định thiết kế cần giữ

Đừng đổi các điểm sau nếu chưa hiểu lý do:

- **Model điều khiển chỉ trả JSON nhỏ. Văn bản dài là lời gọi riêng trả văn bản thường.** `research`, `write_draft`, `review_draft` mỗi cái gọi model một lần nữa với prompt riêng. Lý do: model hay làm hỏng JSON khi nhét cả bài viết vào một chuỗi.
- **Không dùng tính năng gọi công cụ của nhà cung cấp.** Provider chỉ cần "nhận tin nhắn, trả văn bản". Nhờ vậy thêm nhà cung cấp mới chỉ cần một lớp nhỏ.
- **Ngữ cảnh được dựng lại từ DB ở mỗi bước, không phát lại lịch sử chat.** `context.controller_messages` tạo một văn bản mô tả tình trạng (đề bài, brief, ghi chú, góc, bản nháp, hội thoại, các bước trong lượt, khối JSON "Tình trạng"). Hệ quả: độ dài ngữ cảnh có giới hạn, và một lượt lỗi giữa chừng có thể thử lại mà không mất việc đã làm.
- **Ràng buộc nằm trong mã, không chỉ trong prompt.** Ví dụ chưa có brief thì không `research`, chưa có góc thì không `write_draft`, viết xong phải `review_draft` rồi mới `reply`, tối đa 2 bản nháp mỗi lượt, tối đa 3 lần `ask_user` mỗi phiên, không lặp y hệt hành động vừa gọi. Vi phạm không làm hỏng lượt: lý do được trả lại cho model ở bước sau.
- **Ba lần trả lời sai định dạng liên tiếp thì lượt chuyển sang `failed`.** Người dùng bấm thử lại.
- **Style là dòng bất biến.** Lưu style cùng loại và tên tạo dòng mới với `version` tăng. Phiên trỏ tới `id` của dòng, nên luôn dùng đúng nội dung đã chọn. Ba loại: `format`, `outline`, `voice`, mỗi phiên một style cho mỗi loại.
- **Ghi nhớ theo chủ đề.** Chủ đề khớp theo tên đã chuẩn hóa (`store.slug`). Khi người dùng chấp nhận bài, `agent.distill` chạy nền nếu phiên có tín hiệu (góp ý, sửa tay, nhận xét, hoặc điểm từ 3 trở xuống). Nó thay toàn bộ bài học có `source='agent'` của chủ đề, tối đa 10. Bài học `source='user'` không bao giờ bị đụng. Danh sách rỗng hoặc JSON hỏng thì giữ nguyên bài học cũ.
- **Tin nhắn người dùng có nhãn `via`:** `request`, `answer` (trả lời câu hỏi làm rõ), `angle`, `message`. Chỉ `message` được coi là góp ý cho người duyệt và cho việc rút bài học.
- **Provider `mock` đọc khối JSON "Tình trạng" trong prompt để chọn bước.** Nếu đổi tên các tiêu đề `H_*` hoặc các khóa của `context.status`, phải sửa `providers/mock.py` theo.
- **Module đọc `config.settings` tại thời điểm dùng**, không `from config import settings`, để test thay được cấu hình.
- **Không dùng LangChain.** Người dùng nói "có thể tích hợp". Ghi nhớ hiện chỉ cần hai bảng và một lời gọi model. Nên xem lại khi cần tìm bài học theo nghĩa thay vì theo tên chủ đề.

## Dữ liệu

SQLite tại `data/studio.db` (trong `.gitignore`). Các bảng: `topics`, `styles`, `sessions`, `events`, `notes`, `drafts`, `lessons`, `llm_calls`. Lược đồ nằm trong hằng `SCHEMA` của `studio/db.py`. Chưa có cơ chế migration: đổi lược đồ thì xóa file DB hoặc tự viết bước nâng cấp.

`events` là nhật ký của phiên với năm loại: `user`, `agent`, `step`, `note`, `error`. Dòng `step` được ghi trước khi chạy (`ok: null`) rồi cập nhật sau khi xong.

## Nhà cung cấp model

`PROVIDER` nhận `mock`, `openai`, `openrouter`, `google`. Ba cái sau dùng chung `OpenAICompatProvider`:

- `openrouter`: địa chỉ mặc định `https://openrouter.ai/api/v1`, thêm header `X-Title`.
- `google`: Google AI Studio qua cổng tương thích OpenAI, `https://generativelanguage.googleapis.com/v1beta/openai`.
- Cả hai cần `LLM_API_KEY` và `LLM_MODEL`. `LLM_BASE_URL` nếu đặt sẽ ghi đè địa chỉ mặc định.
- Lỗi nằm trong thân phản hồi với HTTP 200 (kiểu OpenRouter) được nhận ra và báo đúng.

## Trạng thái kiểm chứng

Đã làm:

- `pytest`: 63 test đạt, chạy trong container Python 3.12 (fastapi 0.170, pydantic 2.14, httpx 0.29, pytest 9.2).
- Chạy trọn một phiên qua HTTP với provider `mock`: tạo bài, chọn góc, hai bản nháp, chấp nhận, có bài học. Log máy chủ không lỗi.
- `node --check studio/static/app.js` đạt.
- Từ container gọi được OpenRouter (danh sách model, HTTP 200) và cổng Gemini (HTTP 400 "Please pass a valid API key" với khóa giả).

Chưa làm:

- **Chưa gọi model thật lần nào.** Năm prompt trong `prompts/` chưa được kiểm chứng. Đây là rủi ro lớn nhất về chất lượng.
- **Chưa xem giao diện trên trình duyệt.** Chỉ xác nhận file được phục vụ và đúng cú pháp. Bộ lọc ở trang Style (lọc theo loại, tìm không dấu) cũng chưa được nhìn thấy chạy.
- Tên model `gemini-2.5-flash` trong ví dụ là theo trí nhớ, chưa đối chiếu với danh sách model hiện hành.

Cảnh báo còn lại khi chạy test: Starlette báo `httpx` với `TestClient` sắp bị loại bỏ và gợi ý `httpx2`. Chưa xử lý.

## Môi trường

Trên máy ở công ty không có Python, mạng chặn Docker Hub và thay chứng chỉ HTTPS. Vì vậy đã dùng image `mcr.microsoft.com/devcontainers/python:3.12`, cài thư viện với `pip --cert` trỏ tới bó chứng chỉ gốc xuất từ Windows, và chạy máy chủ trong container `happy-tool` ở cổng 8765 với `SSL_CERT_FILE`. Những thứ này chỉ tồn tại trên máy đó và không nằm trong repo.

Ở máy khác có Python 3.11 trở lên thì không cần Docker:

```
pip install -r requirements-dev.txt
pytest
uvicorn studio.api:app --host 127.0.0.1 --port 8000
```

Repo không có `Dockerfile` hay `compose.yaml`. Chúng đã bị xóa cùng hạ tầng cũ.

## Việc nên làm tiếp

Theo thứ tự giá trị:

1. Commit các thay đổi. Agent ở máy khác chỉ thấy mã mới sau khi commit và push.
2. Chạy với model thật (`PROVIDER=openrouter` hoặc `google`), đọc `GET /v1/sessions/{id}/calls` để xem prompt và phản hồi, rồi chỉnh `prompts/*.md`. Chú ý model điều khiển có trả đúng JSON và có đi đúng quy trình không.
3. Mở giao diện trên trình duyệt và sửa lỗi hiển thị.
4. Thêm tìm kiếm web vào hành động `research` trong `studio/agent.py` (hiện chỉ hỏi model).
5. Tạo style từ bài mẫu: người dùng đã nêu ý này nhưng chưa làm.

## Giới hạn đã biết

- Chỉ chạy một tiến trình máy chủ, vì danh sách lượt đang chạy nằm trong bộ nhớ (`runner._turns`).
- Khởi động lại máy chủ khi agent đang chạy đưa phiên về `failed` (xử lý trong `lifespan` của `api.py`).
- Không có đăng nhập. Chỉ dùng trên máy cục bộ. Có kiểm tra `Host` và `Origin` để chặn DNS rebinding và CSRF.
- Lời gọi model bị hủy bằng `stop` không được ghi vào `llm_calls`.
- Nội dung do model sinh có thể sai. Prompt yêu cầu đánh dấu `[cần kiểm chứng]` và người duyệt liệt kê điểm cần kiểm tra, nhưng không có bước xác minh nào trong mã.
