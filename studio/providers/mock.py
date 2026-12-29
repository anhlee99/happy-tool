"""Provider mô phỏng: chạy trọn luồng mà không cần model, cho kết quả cố định.

Dùng để thử giao diện và API. Nội dung sinh ra chỉ là văn bản giữ chỗ.
"""

import json

from .. import context
from .base import Completion, Provider


def _json_after(text: str, header: str):
    """Đọc JSON object đầu tiên sau lần xuất hiện cuối cùng của `header`."""
    if header not in text:
        return None
    tail = text.rsplit(header, 1)[1]
    start = tail.find("{")
    if start < 0:
        return None
    try:
        value, _ = json.JSONDecoder().raw_decode(tail[start:])
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _section(text: str, header: str) -> str:
    if header not in text:
        return ""
    tail = text.split(header, 1)[1]
    return tail.split("\n## ", 1)[0].strip()


def _step(action: str, args: dict, thought: str) -> str:
    return json.dumps({"thought": thought, "action": action, "args": args}, ensure_ascii=False)


class MockProvider(Provider):
    name = "mock"

    async def complete(self, messages, *, purpose, json_mode=False):
        user = messages[-1]["content"]
        handler = getattr(self, "_" + purpose, None)
        if purpose == "writer":
            text = self._writer(user, messages[0]["content"])
        else:
            text = handler(user) if handler else "(mock) Không có nội dung."
        return Completion(text=text, model="mock", input_tokens=0, output_tokens=0)

    def _controller(self, doc: str) -> str:
        status = _json_after(doc, context.H_STATUS) or {}
        request = _section(doc, context.H_REQUEST)
        done = status.get("turn_actions", [])
        if not status.get("has_brief"):
            if len(request) < 25 and status.get("user_messages", 1) <= 1:
                return _step(
                    "ask_user",
                    {"questions": ["Bài viết dành cho ai?", "Bạn muốn người đọc làm gì sau khi đọc?"]},
                    "Đề bài quá ngắn, cần hỏi thêm.",
                )
            topic = request.splitlines()[0][:120] if request else "Đề bài"
            return _step(
                "set_brief",
                {
                    "topic": topic,
                    "goal": "Giúp người đọc hiểu vấn đề và biết nên làm gì tiếp theo.",
                    "audience": "Người đọc phổ thông",
                    "assumptions": ["Độc giả chưa biết nhiều về chủ đề."],
                },
                "Đã đủ thông tin để lập brief.",
            )
        if not status.get("notes") and "research" not in done:
            return _step(
                "research",
                {
                    "questions": [
                        "Bối cảnh và các khái niệm chính của chủ đề là gì?",
                        "Những hiểu lầm phổ biến về chủ đề này?",
                        "Ví dụ cụ thể nào minh họa tốt nhất?",
                    ]
                },
                "Cần gom nội dung trước khi chọn góc.",
            )
        if not status.get("angle_chosen"):
            return _step(
                "propose_angles",
                {
                    "angles": [
                        {"title": "Giải thích từ gốc", "summary": "Đi từ khái niệm đến ví dụ.",
                         "why": "Hợp với người mới."},
                        {"title": "Phá bỏ hiểu lầm", "summary": "Mở bằng hiểu lầm phổ biến rồi đính chính.",
                         "why": "Dễ gây tò mò."},
                        {"title": "Hướng dẫn thực hành", "summary": "Tập trung vào các bước làm được ngay.",
                         "why": "Hợp với người cần kết quả."},
                    ]
                },
                "Đề xuất ba góc khác nhau để người dùng chọn.",
            )
        if "write_draft" not in done:
            if not status.get("drafts"):
                instructions = "Viết bản nháp đầu tiên theo góc đã chọn."
            else:
                instructions = "Sửa theo góp ý: " + _last_user_line(doc)
            return _step("write_draft", {"instructions": instructions}, "Viết bản nháp.")
        if status.get("latest_draft_author") == "agent" and not status.get("latest_draft_reviewed"):
            return _step("review_draft", {}, "Tự kiểm tra bản nháp.")
        return _step(
            "reply",
            {"message": "Tôi đã viết xong bản nháp. Bạn xem và cho tôi biết cần sửa gì nhé."},
            "Báo cáo cho người dùng.",
        )

    def _research(self, doc: str) -> str:
        question = _section(doc, context.H_QUESTION)
        return (
            f"(mock) Ghi chú cho câu hỏi: {question}\n"
            "- Ý chính thứ nhất.\n- Ý chính thứ hai.\n- [cần kiểm chứng] Một con số minh họa."
        )

    def _writer(self, doc: str, system: str) -> str:
        brief = _json_after(doc, context.H_BRIEF) or {}
        style = next((line for line in system.splitlines()
                      if line.startswith("### Định dạng đầu ra:")), "")
        if ("### Cảnh" in system.partition("## Style đang áp dụng")[2] or
                any(name in style for name in ("Video", "Phim", "Truyện kể", "Phân cảnh", "Kịch bản")) or
                (not style and "kịch bản" in _section(doc, context.H_REQUEST).lower())):
            return (
                "# Kịch bản mô phỏng\n\n"
                "### Cảnh 1 (00:00–00:05)\n**Hình:** Một bàn tay mở phong bì cũ.\n"
                "**Lời:** Lá thư này đã đi đâu suốt mười năm?\n\n"
                "### Cảnh 2 (00:05–00:10)\n**Hình:** Cận cảnh con dấu trên bì thư.\n"
                "**Lời:** Hãy nhìn kỹ địa chỉ người gửi."
            )
        task = doc.rsplit("## Yêu cầu cho lần viết này", 1)[-1].strip()
        return (
            f"# {brief.get('topic', 'Bản nháp')}\n\n"
            "(Bản nháp mô phỏng do provider mock tạo.)\n\n"
            "## Mở đầu\nĐoạn mở đầu giới thiệu vấn đề và lý do người đọc nên quan tâm.\n\n"
            "## Nội dung chính\nĐoạn thân bài trình bày các ý chính kèm ví dụ minh họa.\n\n"
            "## Kết\nĐoạn kết tóm lại ý chính và gợi ý việc nên làm tiếp theo.\n\n"
            f"_Yêu cầu của lần viết này: {task[:300]}_"
        )

    def _reviewer(self, doc: str) -> str:
        return "KẾT LUẬN: ĐẠT\n- (mock) Bản nháp đủ các phần theo brief.\n\nĐiểm cần kiểm chứng:\n- Không có."

    def _distill(self, doc: str) -> str:
        feedback = _section(doc, context.H_FEEDBACK).splitlines()
        first = feedback[0].lstrip("- ").strip() if feedback else ""
        if first == context.NONE:
            first = ""
        lesson = f"(mock) Lưu ý từ phản hồi: {first[:200]}" if first else "(mock) Giữ cách viết hiện tại."
        return json.dumps({"lessons": [lesson]}, ensure_ascii=False)


def _last_user_line(doc: str) -> str:
    chat = _section(doc, context.H_CHAT)
    lines = [line for line in chat.splitlines() if line.startswith("Người dùng: ")]
    return lines[-1][len("Người dùng: "):][:300] if lines else ""
