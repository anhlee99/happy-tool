import asyncio
import json

from studio import runner, service
from studio.providers import Completion, Provider

LONG_REQUEST = "Viết bài giải thích vì sao nên ngủ đủ 8 tiếng mỗi đêm cho dân văn phòng."
DRAFT = "# Tiêu đề thử\n\n" + "Đây là nội dung của bản nháp dùng trong test. " * 5


def step(action, **args):
    return {"thought": "", "action": action, "args": args}


BRIEF = step("set_brief", topic="Giấc ngủ", goal="Thuyết phục người đọc ngủ đủ.")
ANGLE = step("set_angle", title="Góc thực hành", summary="Tập trung vào việc làm được ngay.")


class Scripted(Provider):
    """Provider trả lần lượt các bước đã soạn sẵn cho model điều khiển."""

    name = "scripted"

    def __init__(self, steps, **texts):
        self.steps = list(steps)
        self.texts = {
            "writer": DRAFT,
            "reviewer": "KẾT LUẬN: ĐẠT\n- Không có.",
            "research": "- Một ghi chú.",
            "distill": '{"lessons": []}',
            **texts,
        }
        self.calls = []

    async def complete(self, messages, *, purpose, json_mode=False):
        self.calls.append((purpose, messages))
        if purpose != "controller":
            return Completion(text=self.texts[purpose], model="scripted")
        if not self.steps:
            raise AssertionError("Kịch bản đã hết bước.")
        item = self.steps.pop(0)
        if isinstance(item, Exception):
            raise item
        text = item if isinstance(item, str) else json.dumps(item, ensure_ascii=False)
        return Completion(text=text, model="scripted")

    def prompts(self, purpose):
        return [messages for name, messages in self.calls if name == purpose]


class Hanging(Provider):
    """Provider không bao giờ trả lời, để thử dừng lượt đang chạy."""

    name = "hanging"

    async def complete(self, messages, *, purpose, json_mode=False):
        await asyncio.sleep(3600)


async def settle(session_id):
    """Chờ mọi việc nền xong rồi trả về trạng thái phiên."""
    await runner.idle()
    return service.state(session_id)


def steps_of(state):
    return [e["payload"] for e in state["events"] if e["kind"] == "step"]


def notes_of(state):
    return [e["payload"]["text"] for e in state["events"] if e["kind"] == "note"]
