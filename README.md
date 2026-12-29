# Happy Studio

Một agent viết bài và kịch bản từ đề bài. Bạn đưa đề bài, agent tự làm rõ yêu cầu, gom nội dung, đề xuất góc, viết, tự duyệt, rồi sửa theo góp ý của bạn cho đến khi bạn chấp nhận.

> Trạng thái: bộ test (52 test) đã chạy đạt trong container Python 3.12, và luồng đầy đủ đã chạy qua HTTP với provider `mock`. Chưa thử với model thật và chưa kiểm tra giao diện trên trình duyệt.

## Chạy

Cần Python 3.11 trở lên.

```
python -m venv .venv
.venv\Scripts\activate          # Windows. Trên macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn studio.api:app --host 127.0.0.1 --port 8000
```

Mở http://127.0.0.1:8000. Mặc định dùng provider `mock`: chạy trọn luồng mà không cần model, nội dung chỉ là văn bản giữ chỗ.

Để dùng model thật, chép `.env.example` thành `.env` rồi đặt một trong hai cấu hình.

OpenRouter:

```
PROVIDER=openrouter
LLM_API_KEY=sk-or-...
LLM_MODEL=openai/gpt-4o-mini
```

Google AI Studio (Gemini), khóa tạo tại https://aistudio.google.com/apikey:

```
PROVIDER=google
LLM_API_KEY=...
LLM_MODEL=gemini-2.5-flash
```

Máy chủ tương thích OpenAI bất kỳ:

```
PROVIDER=openai
LLM_BASE_URL=https://.../v1
LLM_MODEL=ten-model
LLM_API_KEY=...
```

Nếu model báo lỗi vì không hỗ trợ `response_format`, đặt `LLM_JSON_MODE=false`. Nếu mạng của bạn thay chứng chỉ HTTPS, đặt biến môi trường `SSL_CERT_FILE` trỏ tới file chứng chỉ gốc.

Chạy test: `pip install -r requirements-dev.txt` rồi `pytest`.

Ứng dụng không có đăng nhập, chỉ dành cho một người dùng trên máy cục bộ. Đừng mở cổng ra mạng.

## Cách agent làm việc

Mỗi lượt, agent lặp lại: hỏi model điều khiển "bước tiếp theo là gì", thực hiện bước đó, rồi hỏi tiếp. Lượt kết thúc khi agent cần người dùng.

| Hành động | Việc làm | Kết thúc lượt |
|---|---|---|
| `set_brief` | Ghi lại yêu cầu đã làm rõ: chủ đề, mục tiêu, độc giả, độ dài, giả định | |
| `ask_user` | Hỏi lại khi thiếu thông tin quan trọng (tối đa 3 lần mỗi phiên) | Có |
| `research` | Đặt 1–5 câu hỏi cho model, lưu câu trả lời thành ghi chú | |
| `propose_angles` | Đề xuất 2–4 góc để người dùng chọn | Có |
| `set_angle` | Tự chốt góc khi người dùng đã nêu rõ | |
| `write_draft` | Giao cho lời gọi "người viết" soạn toàn bộ bài (tối đa 2 lần mỗi lượt) | |
| `review_draft` | Giao cho lời gọi "người duyệt" chấm bài theo brief, góc và style | |
| `reply` | Nhắn cho người dùng | Có |

Model điều khiển chỉ trả về một JSON nhỏ. Các việc sinh văn bản dài là những lần gọi model riêng, trả văn bản thường. Mã nguồn kiểm tra điều kiện của từng hành động (ví dụ chưa có brief thì không viết được) và trả lỗi lại cho model để nó chọn bước khác. Mỗi lượt có tối đa `MAX_STEPS` bước.

Nội dung lấy từ kiến thức của model, không tra cứu web. Người nghiên cứu được yêu cầu đánh dấu `[cần kiểm chứng]` cho chi tiết không chắc, người viết không được dùng chi tiết đó, và người duyệt liệt kê các điểm bạn nên tự kiểm tra. Đây là biện pháp giảm rủi ro, không phải bảo đảm. Bạn có thể dán tài liệu của mình khi tạo bài, agent sẽ ưu tiên dùng.

## Style

Style là đoạn chỉ dẫn được ghép vào prompt. Có năm loại tùy chọn, mỗi phiên chọn tối đa một style cho mỗi loại:

- `format`: định dạng đầu ra (bài blog, kịch bản video ngắn…). Loại này quyết định agent viết bài hay kịch bản.
- `outline`: khung dàn ý (nghị luận, AIDA…).
- `voice`: giọng văn hoặc cách nhân vật đối thoại.
- `visual`: cách thể hiện hình ảnh và giữ tính liên tục (video).
- `pacing`: tốc độ dựng và khoảng lặng (video).

Với bài viết, chọn tối đa ba nhóm đầu. Với kịch bản, thử các tổ hợp sau, theo thứ tự năm cột trên.

| Định dạng | Dàn ý | Giọng | Hình ảnh | Nhịp dựng |
|---|---|---|---|---|
| Truyện kể minh họa | Manh mối và lời giải | Người kể bí ẩn | Minh họa nhất quán | Tăng dần căng thẳng |
| Phim dọc một tập | Xung đột và đảo chiều | Đối thoại có ẩn ý | Cận cảnh cảm xúc | Mở nhanh, chốt gọn |
| Video giải thích | Từ ngộ nhận đến cơ chế | Chuyên gia, điềm đạm | Minh họa trực quan | Khoảng thở tự sự |

Kịch bản dùng tiêu đề `### Cảnh 1 (00:00–00:05)` hoặc `Scene 1` trên dòng riêng. Chép cảnh lấy cả tiêu đề và nội dung. Sửa cảnh tạo bản mới từ bản gần nhất. Bản cũ vẫn xem và chép được. Để thêm, gộp hoặc tách cảnh, chọn Sửa tay. Bản không có tiêu đề cảnh đánh số hiển thị nguyên văn.

Lưu style với loại và tên đã có sẽ tạo phiên bản mới. Phiên bản cũ không đổi, nên phiên nào đã dùng nó vẫn giữ đúng nội dung cũ. Khi khởi động, ứng dụng bổ sung các mẫu còn thiếu trong bộ 23 style, giữ nguyên các mẫu đã sửa hoặc lưu trữ.

## Ghi nhớ theo chủ đề

Mỗi phiên thuộc một chủ đề (mặc định là "Chung"). Chủ đề giữ hai thứ:

- **Bài học:** các chỉ dẫn ngắn được đưa vào mọi bài sau của chủ đề. Bạn tự nhập được. Khi bạn chấp nhận một bài mà trong phiên có góp ý, có sửa tay, có nhận xét, hoặc điểm từ 3 trở xuống, agent rút bài học từ đó và cập nhật danh sách bài học do nó tạo (tối đa 10). Bài học bạn tự nhập không bao giờ bị thay.
- **Ghi chú nghiên cứu:** ghi chú của các bài trước cùng chủ đề được đưa vào ngữ cảnh để agent không hỏi lại.

## API

| Phương thức | Đường dẫn | Việc làm |
|---|---|---|
| POST | `/v1/sessions` | Tạo phiên: `{request, topic?, style_ids?, materials?}`. Agent chạy ngay |
| GET | `/v1/sessions` | Danh sách phiên |
| GET | `/v1/sessions/{id}` | Trạng thái hiện tại của phiên |
| POST | `/v1/sessions/{id}/actions` | Gửi một hành động của người dùng |
| GET | `/v1/sessions/{id}/drafts/{version}` | Một phiên bản bản nháp |
| GET | `/v1/sessions/{id}/calls` | Mọi lần gọi model của phiên (prompt, phản hồi, token, thời gian) |
| GET, POST | `/v1/styles` | Liệt kê, tạo style hoặc phiên bản mới |
| GET, DELETE | `/v1/styles/{id}` | Xem, lưu trữ style |
| GET | `/v1/topics`, `/v1/topics/{id}` | Chủ đề và bài học |
| POST | `/v1/topics/{id}/lessons` | Thêm bài học |
| DELETE | `/v1/lessons/{id}` | Bỏ bài học |

Trạng thái phiên gồm:

- `status`: `running` (agent đang làm), `waiting_user`, `failed`, `done`.
- `stage`: `clarify`, `research`, `angle`, `write`, `review`, `done`.
- `waiting_for`: `answers` (trả lời câu hỏi), `angle` (chọn góc), `feedback` (góp ý hoặc chấp nhận).
- `pending`: câu hỏi hoặc các góc đang chờ.
- `brief`, `angle`, `styles`, `notes`, `drafts`, `draft` (bản mới nhất), `events` (nhật ký từng bước), `error`.

Hành động (`type`):

| type | Trường | Điều kiện |
|---|---|---|
| `message` | `text` | Phiên không đang chạy. Dùng để trả lời câu hỏi, góp ý, hoặc mở lại phiên đã xong |
| `choose_angle` | `index` (từ 1), `note?` | Đang chờ chọn góc |
| `set_styles` | `style_ids` | Phiên không đang chạy. Có hiệu lực từ lần viết kế tiếp |
| `edit_draft` | `content`, `title?`, `base_version?` | Trả 409 nếu phiên bản gốc đã cũ. Lưu thành phiên bản mới, không chạy agent |
| `accept` | `rating?` (1–5), `comment?` | Đã có bản nháp |
| `retry` | | `status` là `failed` |
| `stop` | | `status` là `running` |

Khi phiên đang chạy, mọi hành động trừ `stop` trả về 409. Hãy gọi lại `GET /v1/sessions/{id}` cho đến khi `status` khác `running`.

## Thêm nhà cung cấp model

Viết một lớp kế thừa `studio.providers.Provider` với một hàm:

```python
async def complete(self, messages, *, purpose, json_mode=False) -> Completion
```

Đăng ký bằng `providers.register("ten", Lop)` và đặt `PROVIDER=ten`. Agent không dùng tính năng gọi công cụ của nhà cung cấp, nên chỉ cần model nhận tin nhắn và trả văn bản. Lỗi tạm thời thì ném `ProviderError(..., retryable=True)` để được tự thử lại.

## Cấu trúc

```
prompts/            Prompt cố định: controller, researcher, writer, reviewer, scenes, distill
studio/
  agent.py          Vòng lặp, các hành động và điều kiện của chúng, rút bài học
  context.py        Dựng prompt cho từng lần gọi từ dữ liệu của phiên
  llm.py            Gọi provider, thử lại, ghi nhật ký
  providers/        Giao diện provider, mock, OpenAI-compatible
  service.py        Nghiệp vụ: tạo phiên, hành động của người dùng, style, chủ đề
  runner.py         Tác vụ nền
  store.py, db.py   Truy vấn và lược đồ SQLite
  api.py            HTTP
  static/           Giao diện web
tests/
```

Dữ liệu nằm trong một file SQLite (`data/studio.db`): phiên, nhật ký bước, ghi chú, các phiên bản bản nháp, style, bài học, và mọi lần gọi model. Xóa file này để bắt đầu lại từ đầu.

## Giới hạn đã biết

- Chỉ chạy một tiến trình máy chủ (không dùng `--workers`), vì danh sách lượt đang chạy nằm trong bộ nhớ.
- Agent chạy trong tiến trình của máy chủ web. Khởi động lại máy chủ khi agent đang chạy sẽ đưa phiên về `failed`, bấm thử lại để chạy tiếp.
- Không có tìm kiếm web. Chỗ để thêm sau là hành động `research` trong `studio/agent.py`.
- Chủ đề khớp theo tên (không phân biệt hoa thường), không khớp theo nghĩa.
- Chưa có chức năng tạo style từ bài mẫu.
