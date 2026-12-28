# Content Studio · happy-tool

Công cụ biên tập tiếng Việt cho một người trên máy phát triển. Nhập chủ đề hoặc tài liệu, chọn góc kể, đọc bài viết, sửa lời thoại và duyệt storyboard có dẫn chứng. Mặc định AI chạy bằng dữ liệu mẫu. PostgreSQL, n8n, Redis, worker ARQ và FastAPI đều chạy thật.

## Mở ứng dụng

Cần Docker Desktop hoặc Docker Engine có Compose v2 trở lên, Python 3.9+ trên máy để tạo cấu hình và Make nếu muốn dùng lệnh rút gọn. Các container Python dùng 3.12. Lần đầu cần Internet để tải image và thư viện.

~~~sh
make dev
~~~

Mở [Studio](http://localhost:8000/studio) và bấm **Chạy thử dự án mẫu**. Bạn cũng có thể mở [Swagger](http://localhost:8000/docs), [trạng thái sẵn sàng](http://localhost:8000/health/ready) và [n8n](http://localhost:5678). Chỉ hai cổng 8000 và 5678 được mở trên 127.0.0.1. API không có đăng nhập, chỉ dùng trên máy cá nhân.

### Không dùng Make, kể cả trên Windows PowerShell

~~~powershell
py -3 scripts/init_env.py
docker compose config --quiet
docker compose up -d postgres redis n8n
docker compose up -d --build
docker compose exec -T api python -m scripts.ready
docker compose exec -T api python -m scripts.routes
docker compose exec -T api python -m scripts.demo A
docker compose exec -T api python -m pytest -q -p no:cacheprovider tests
py -3 scripts/integration.py
~~~

Trên macOS/Linux thay `py -3` bằng `python3`. Có thể bỏ lệnh khởi động riêng hạ tầng. `make dev` chạy cấu hình, build, khởi động, bootstrap và kiểm tra readiness. `make stop` hoặc `docker compose stop` dừng dịch vụ và giữ dữ liệu. Giữ lại `.env` và các volume `pg-data`, `redis-data`, `n8n-data`. Script chỉ tạo `.env` khi chưa có, không tự thay đổi mật khẩu hoặc khóa cũ. Nếu dùng cấu hình cũ, đối chiếu với `.env.example`. Không chia sẻ `.env`, bản in đầy đủ của `docker compose config` hay dữ liệu credential.

## Mốc 1 · Biên tập mẫu

1. Chọn **Chạy thử dự án mẫu**. Sau khi phân tích 4 tài liệu, ứng dụng dừng ở bước chọn góc. Xem từng câu hỏi, lý do và **Dẫn chứng**. Chọn A để kể câu chuyện tổng quan.
2. Chờ hai bước viết chạy song song và Reviewer nhận xét v1. Mở **Bài viết** hoặc **Lời thoại**. Ở L2, bản mẫu cố ý suy diễn từ mốc ghi nhận lịch sử. Thay lời thoại đó bằng câu dưới đây.

   > Đến năm 336, người Kitô hữu ở Rome đã mừng Chúa Giêsu giáng sinh vào ngày 25 tháng 12.

3. Bấm **Lưu bản v2**, xem **Lịch sử sửa**, sau đó **Duyệt v2**. Mở dẫn chứng cảnh 2 để truy về đoạn nguồn và phạm vi nhận định. Sửa sau khi hoàn tất sẽ tạo thêm bản nháp, giữ nguyên storyboard và bản đã duyệt. Các sửa tay kế thừa liên kết theo mã dòng, người biên tập cần kiểm tra lại ý nghĩa.
4. Để tự động chạy cả hai lần duyệt qua HTTP, dùng một trong các lệnh sau. Mỗi demo tạo dự án mới, dùng khóa `noel-demo-A`, `noel-demo-B` hoặc `noel-demo-C` trong phạm vi dự án.

~~~sh
make demo
make demo ANGLE=B
make demo ANGLE=C
make inspect
~~~

Mỗi ca cần 8 agent thành công, 4 nguồn, 8 đoạn, 8 nhận định, 3 góc trong 9 sản phẩm, 10 phiên bản và 5 cảnh tổng 45 giây. Reviewer trỏ tới v1, storyboard trỏ tới v2. B nhấn mạnh sự khác biệt giữa khởi đầu và phổ biến cây trang trí. C phân biệt số thiệp in với số đã bán. Các ca chạy lại đều được lưu, xem **Lịch sử** để mở dự án cũ.

## Mốc 2 · Thử prompt

Sửa `prompts/script_writer.md` hoặc `prompts/common.md`. File được gắn trực tiếp vào container. Mở bước **Viết lời thoại** trong phần **Tiến độ**, chọn **Thử prompt hiện tại** hoặc **Thử prompt gốc**. So sánh hai đầu ra, phiên bản prompt, model, token, thời gian và chi phí. Mỗi lần thử có workflow riêng, sao chép đầu vào theo đúng thứ tự, không tạo bản chính hay chạy bước kế. Mock có thể cho ra nội dung giống nhau dù phiên bản prompt thay đổi.

~~~sh
# Thay UUID bằng workflow mẫu đã hoàn tất
make replay WORKFLOW=UUID
# Kiểm tra tự động có sửa tạm và khôi phục file prompt
python3 scripts/check_prompt.py UUID
# Sau khi đổi mã Python của worker
make restart-worker
~~~

API tự reload khi sửa Python. `make replay` kiểm tra bản gốc và bản hiện tại. Script `check_prompt.py` chỉ nên chạy với demo mock và khi bạn không đồng thời sửa file đó. Với tác vụ lỗi kỹ thuật, dùng **Thử lại bước lỗi** trên lần lỗi mới nhất sau khi hết retry tự động. Lệnh này giữ release và tạo attempt mới trong cùng workflow.

## Mốc 3 · Dữ liệu riêng và live

- Chủ đề mẫu là **Lịch sử ngày lễ Giáng sinh**. Với chủ đề khác và không có nguồn, mock sẽ yêu cầu bổ sung tài liệu. Với văn bản khác, mock chỉ trích đoạn để minh họa luồng.
- Để viết bằng mô hình thật, đặt `AI_MODE=live`, `LLM_BASE_URL` (đến tiền tố API, ví dụ kết thúc bằng `/v1`), `LLM_MODEL` và `LLM_API_KEY` trong `.env`. Chạy lại `make dev` rồi tạo dự án mới với tài liệu. Provider phải hỗ trợ `POST /chat/completions` và `response_format=json_object`. Prompt có JSON Schema riêng, đầu ra được kiểm tra lại bằng Pydantic. Nếu thiếu cấu hình, lỗi `MissingProvider` sẽ hiển thị ở bước xử lý. Không tự chuyển về mock. Chi phí không biết được để NULL.
- Chế độ live gửi brief, dữ liệu nguồn và nội dung liên quan tới nhà cung cấp bạn cấu hình, có thể phát sinh phí kể cả khi retry hoặc replay. Không có bộ tìm kiếm mặc định. Nếu chỉ có chủ đề, hoặc kết quả là `needs_source`, hãy thêm tài liệu ở **Bổ sung**. Ứng dụng phân tích lại trên cùng workflow trong một lượt tạo mới, bảo toàn sản phẩm cũ.
- API nhận tối đa 8 nguồn/lần, tổng 100.000 ký tự đã trích xuất, 200 đoạn/nguồn. Văn bản giữ số dòng. Blog lấy nội dung HTML tĩnh và số đoạn. PDF giữ số trang, tối đa 5 MB và 60 trang, cần lớp văn bản, không hỗ trợ OCR. URL dùng HTTP(S) trên cổng chuẩn, kiểm tra địa chỉ công khai ở từng lần chuyển hướng, tối đa 3 chuyển hướng. Tải và phân tích một yêu cầu có ngân sách 25 giây.
- Với YouTube, nhập từng dòng theo mẫu `[00:12] Nội dung` hoặc `01:02:03 Nội dung`. Để dùng link công khai, đặt `TRANSCRIPT_ENDPOINT` trỏ đến dịch vụ tin cậy nhận `POST {"url":"https://youtu.be/…"}` và trả `{"transcript":"[00:00] …"}`. `TRANSCRIPT_TOKEN` là Bearer token tùy chọn. Khi thiếu quyền, dán transcript.
- MVP dừng ở storyboard. Chưa có render video, TTS, nhiều tài khoản, vector database hoặc fine-tuning.

## API mẫu

Chạy với shell kiểu Bash. Các giá trị trong dấu góc thay bằng trường trả về từ lệnh trước. Sử dụng `seq` mới nhất tại đúng bước chờ. Cùng khóa tạo workflow và cùng dữ liệu trả lại workflow cũ. Dùng lại khóa với dữ liệu khác trả HTTP 409. Khóa duyệt được lưu theo workflow.

~~~sh
API=http://localhost:8000/v1
curl -sS -X POST "$API/projects" -H 'Content-Type: application/json' \
  -d '{"title":"Biên tập tháng 12"}'
P='<id>'
curl -sS -X POST "$API/projects/$P/workflows" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: noel-demo-A' -d '{"topic":"Lịch sử ngày lễ Giáng sinh","target_seconds":45}'
W='<workflow_id>'
curl -sS "$API/workflows/$W"
# Xem sự kiện ở terminal khác, Ctrl+C để ngắt
curl -N "$API/workflows/$W/events" -H 'Last-Event-ID: 0'
curl -sS -X POST "$API/workflows/$W/approve-angle" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: angle-A' -d '{"version_id":"<latest_id góc A>","expected_seq":14}'
curl -sS "$API/workflows/$W"
A='<artifact_id của script>'
curl -sS "$API/artifacts/$A/versions"
# edit.json chứa parent_no và payload.lines đầy đủ, giữ nguyên id và thứ tự
curl -sS -X POST "$API/artifacts/$A/versions" -H 'Content-Type: application/json' --data-binary @edit.json
curl -sS "$API/workflows/$W"
curl -sS -X POST "$API/workflows/$W/approve-script" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: script-v2' -d '{"version_id":"<id của v2>","expected_seq":32}'
curl -sS "$API/versions/<id của v2>/evidence?block_key=L2"
R='<agent_run_id>'
curl -sS "$API/agent-runs/$R"
curl -sS -X POST "$API/agent-runs/$R/replay" -H 'Content-Type: application/json' -d '{"prompt":"latest"}'
~~~

Để chạy một ví dụ tự động tạo bản sửa tương đương qua API, xem [scripts/demo.py](scripts/demo.py). Khi có nguồn sẵn, thêm `sources` vào JSON tạo workflow. Ví dụ với `{"topic":"Cây thông","sources":[{"kind":"text","title":"Ghi chú","content":"Thông là cây lá kim."}]}`, n8n chuyển trực tiếp sang Analyst. `POST /v1/workflows/{id}/sources` yêu cầu `expected_seq` và `sources`. Xem thêm tại [OpenAPI](http://localhost:8000/openapi.json).

## Vận hành và kiểm thử

| Lệnh | Phạm vi |
|---|---|
| `make dev` | Tạo env nếu thiếu, migrate, seed, khởi động và kiểm tra DB, Redis, nhịp worker, webhook production |
| `make routes` | 11 ca gốc, 5 nhánh bổ sung và từ chối request không có Header Auth |
| `make test` | Hợp đồng 8 vai trò, fixture, xử lý nguồn, HTTP giả lập, JSON sai và địa chỉ nội bộ |
| `make integration` | PostgreSQL tạm trên tmpfs, nâng cấp từ schema gốc có dữ liệu, n8n thật, lỗi mạng, hai writer, rollback, retry, needs_source và live giả lập |
| `docker compose exec -T api python -m scripts.sse` | Kiểm tra heartbeat và Last-Event-ID sau demo |
| `python3 scripts/check_bootstrap.py` | Khởi động lại n8n hai lần, đối chiếu ID bản nháp và bản đã xuất bản |
| `python3 scripts/check_ui.py` | Tùy chọn, cần Playwright Python và Google Chrome trên máy. Tự tạo demo mock và kiểm tra giao diện |
| `make export` | Xuất workflow hiện tại trong n8n về `n8n/route.json`, rà soát git diff trước khi commit |

Chạy `make dev` trước các ca dùng container. Kiểm thử mặc định không gọi AI có phí. `make integration` kết nối n8n cục bộ và tách PostgreSQL kiểm thử khỏi dữ liệu phát triển. Một số ca dùng cổng đóng để tạo lỗi kết nối và đặt thời gian chờ bằng 0 để mô phỏng worker chết. Có thể kiểm tra bằng tay với `docker compose restart worker`. Dùng `docker compose ps -a` và `docker compose logs --tail 50 api worker n8n` khi cần chẩn đoán.

### n8n và dữ liệu

- [compose.yaml](compose.yaml) dùng PostgreSQL 16, Redis 7 với AOF và n8n 3.7.6 regular mode. Hai database `content_studio` và `n8n` có role riêng. [scripts/postgres.sh](scripts/postgres.sh) chạy lại được trên volume cũ. [Alembic](migrations/versions) đối chiếu cấu trúc trước khi nhận schema v1 chưa có version và thêm outbox ở 002. Sao lưu dữ liệu trước khi áp dụng cho DB có sẵn.
- [n8n/start.sh](n8n/start.sh) khởi tạo khóa nội bộ, nhập Header Auth từ file tạm và publish `StudioRouteFlow1` khi chưa có workflow. Không cần tài khoản owner để chạy demo. Để chỉnh trong giao diện, tạo owner cục bộ khi n8n hiển thị màn hình thiết lập, mở **Content Studio · Điều phối v1**, sửa Switch hoặc Edit Fields, chọn **Publish**, rồi chạy `make routes`. Nếu bootstrap bị ngắt sau khi import, kiểm tra bản nháp trước khi Publish. Xem [CLI n8n](https://docs.n8n.io/hosting/cli-commands/) về import, export và publish. Script giữ nguyên bản đã lưu trên những lần khởi động sau.
- Webhook thật là `http://n8n:5678/webhook/studio/route-v1` trong mạng Compose. Không cần Listen for test event. `N8N_ENCRYPTION_KEY` phải giữ ổn định. Nếu chủ động đổi `ROUTE_TOKEN`, cập nhật credential **Studio Header** cho header `X-Studio-Token` rồi tạo lại container bằng `make dev`. Tránh ghi token vào node. n8n 3.7.6 đưa ra cảnh báo hỗ trợ tương thích với PostgreSQL 16 và thiếu Python runner nội bộ. Workflow này chỉ dùng các node có sẵn, Python chạy trong API và worker riêng.
- FastAPI chốt đầu vào, prompt và trạng thái trong PostgreSQL. Outbox chỉ gửi metadata điều phối đã commit. Lệnh bị kiểm tra ID, schema và điều kiện trước khi tạo job. Redis vận chuyển job có ID ổn định. Worker nhận bằng cập nhật có điều kiện, ghi kết quả và các liên kết nguồn trong cùng transaction. Các trigger giữ lịch sử. Khi hai writer cùng lượt hoàn tất, khóa workflow và khóa duy nhất đảm bảo chỉ có một `writers.ready`.
- Sự kiện giao lỗi được thử tối đa 5 lần với thời gian chờ tăng dần, sau đó có nút **Gửi lại sự kiện**. Job chưa nhận được quét lại tối đa 6 lần mỗi attempt. Worker quá 120 giây sẽ bị đánh dấu lỗi và bỏ qua kết quả muộn. Mặc định tối đa 3 attempt tự động, sau đó chờ người dùng. Nhà cung cấp có thể nhận nhiều yêu cầu khi lỗi mạng.
