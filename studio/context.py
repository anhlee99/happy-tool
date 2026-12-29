"""Dựng ngữ cảnh cho từng lần gọi model từ dữ liệu của phiên.

Mỗi bước, agent không nhận lại toàn bộ lịch sử chat mà nhận một bản mô tả tình
trạng hiện tại được dựng lại từ cơ sở dữ liệu. Nhờ vậy độ dài ngữ cảnh có giới hạn
và nội dung gửi đi luôn khớp với dữ liệu đã lưu.
"""

import json

from . import config, db, store

H_REQUEST = "## Đề bài"
H_MATERIALS = "## Tài liệu người dùng cung cấp"
H_TOPIC = "## Chủ đề"
H_BRIEF = "## Brief"
H_NOTES = "## Ghi chú nghiên cứu"
H_ANGLE = "## Góc đã chọn"
H_DRAFT = "## Bản nháp mới nhất"
H_CHAT = "## Hội thoại"
H_STEPS = "## Các bước đã làm trong lượt này"
H_STATUS = "## Tình trạng"
H_QUESTION = "## Câu hỏi"
H_FEEDBACK = "## Phản hồi của người dùng"

KIND_LABELS = {
    "format": "Định dạng đầu ra",
    "outline": "Khung dàn ý",
    "voice": "Giọng văn",
    "visual": "Hình ảnh",
    "pacing": "Nhịp dựng",
}
NONE = "(chưa có)"

# Giới hạn ký tự cho từng phần của ngữ cảnh.
CONTROLLER_MATERIALS = 6_000
CONTROLLER_NOTE = 1_200
CONTROLLER_NOTES_TOTAL = 12_000
CONTROLLER_DRAFT = 6_000
CONTROLLER_KNOWLEDGE = 4_000
WRITER_MATERIALS = 30_000
WRITER_NOTE = 6_000
WRITER_NOTES_TOTAL = 30_000
WRITER_KNOWLEDGE = 8_000
KNOWLEDGE_ITEM = 800
REVIEW_TEXT = 4_000
CHAT_MESSAGES = 30
CHAT_MESSAGE = 3_000
STEP_ARGS = 400
STEP_OBSERVATION = 600


def clip(text: str, limit: int) -> str:
    text = text or ""
    if len(text) <= limit:
        return text
    return text[:limit] + f"\n…[đã cắt {len(text) - limit} ký tự]"


def json_block(value) -> str:
    return "```json\n" + json.dumps(value, ensure_ascii=False, indent=2) + "\n```"


def prompt(name: str) -> str:
    return (config.ROOT / "prompts" / f"{name}.md").read_text(encoding="utf-8").strip()


def word_count(text: str) -> int:
    return len((text or "").split())


# ---------- Nạp dữ liệu ----------


def load(session_id: str) -> dict:
    with db.tx() as con:
        session = store.session(con, session_id)
        if not session:
            raise KeyError(session_id)
        return {
            "session": session,
            "topic": store.topic(con, session["topic_id"]),
            "styles": store.session_styles(con, session["style_ids"]),
            "lessons": store.lessons(con, session["topic_id"]),
            "knowledge": store.topic_knowledge(con, session["topic_id"], session_id, 12),
            "notes": store.notes(con, session_id),
            "drafts": store.drafts(con, session_id),
            "events": store.events(con, session_id),
        }


def latest_draft(state: dict):
    return state["drafts"][-1] if state["drafts"] else None


def turn_steps(state: dict) -> list:
    turn = state["session"]["turn"]
    return [e for e in state["events"] if e["kind"] == "step" and e["turn"] == turn]


def user_messages(state: dict, via: str | None = None) -> list:
    found = [e["payload"] for e in state["events"] if e["kind"] == "user"]
    if via:
        found = [p for p in found if p.get("via") == via]
    return [p.get("text", "") for p in found]


def last_user_message(state: dict) -> str:
    messages = user_messages(state)
    return messages[-1] if messages else ""


def status(state: dict) -> dict:
    session = state["session"]
    latest = latest_draft(state)
    steps = turn_steps(state)
    done = [s["payload"]["action"] for s in steps if s["payload"].get("ok")]
    return {
        "has_brief": bool(session["brief"]),
        "notes": len(state["notes"]),
        "angle_chosen": bool(session["angle"]),
        "drafts": len(state["drafts"]),
        "latest_draft_author": latest["author"] if latest else None,
        "latest_draft_reviewed": bool(latest and latest["review"]),
        "latest_verdict": latest["verdict"] if latest else None,
        "user_messages": len(user_messages(state)),
        "turn_actions": done,
        "drafts_this_turn": done.count("write_draft"),
        "steps_left": max(config.settings.max_steps - len(steps), 0),
    }


# ---------- Các khối văn bản dùng chung ----------


def styles_block(state: dict) -> str:
    lines = ["## Style đang áp dụng"]
    if not state["styles"]:
        lines.append("(Không có. Tự chọn cách trình bày phù hợp với brief.)")
    for item in state["styles"]:
        lines.append(f"### {KIND_LABELS[item['kind']]}: {item['name']} (v{item['version']})")
        lines.append(item["body"].strip())
    return "\n".join(lines)


def lessons_block(state: dict) -> str:
    if not state["lessons"]:
        return ""
    lines = [f"## Bài học của chủ đề «{state['topic']['name']}»"]
    lines += [f"- {item['content']}" for item in state["lessons"]]
    return "\n".join(lines)


def knowledge_block(state: dict, total: int) -> str:
    lines, used = [], 0
    for item in state["knowledge"]:
        entry = f"- Hỏi: {item['question']}\n  Đáp: {clip(item['answer'], KNOWLEDGE_ITEM)}"
        if used + len(entry) > total:
            break
        lines.append(entry)
        used += len(entry)
    return "\n".join(lines)


def notes_block(state: dict, each: int, total: int) -> str:
    lines, used = [], 0
    for index, item in enumerate(state["notes"], 1):
        entry = f"[{index}] Hỏi: {item['question']}\nĐáp: {clip(item['answer'], each)}"
        if used + len(entry) > total:
            lines.append(f"…[còn {len(state['notes']) - index + 1} ghi chú chưa hiển thị]")
            break
        lines.append(entry)
        used += len(entry)
    return "\n\n".join(lines)


def angle_block(angle: dict) -> str:
    text = f"{angle.get('title', '')}\n{angle.get('summary', '')}"
    if angle.get("why"):
        text += f"\nLý do: {angle['why']}"
    return text.strip()


def _agent_line(payload: dict) -> str:
    kind = payload.get("kind")
    if kind == "questions":
        items = [f"{i}. {q}" for i, q in enumerate(payload.get("questions", []), 1)]
        return "Trợ lý hỏi:\n" + "\n".join(items)
    if kind == "angles":
        items = [
            f"{i}. {a.get('title', '')}: {a.get('summary', '')}"
            for i, a in enumerate(payload.get("angles", []), 1)
        ]
        return "Trợ lý đề xuất góc:\n" + "\n".join(items)
    return "Trợ lý: " + payload.get("message", "")


def transcript(state: dict) -> str:
    lines = []
    for event in state["events"]:
        payload = event["payload"]
        if event["kind"] == "user":
            lines.append("Người dùng: " + payload.get("text", ""))
        elif event["kind"] == "agent":
            lines.append(_agent_line(payload))
        elif event["kind"] == "note":
            lines.append("[Hệ thống] " + payload.get("text", ""))
    return "\n\n".join(clip(line, CHAT_MESSAGE) for line in lines[-CHAT_MESSAGES:])


def steps_block(state: dict) -> str:
    lines = []
    for index, step in enumerate(turn_steps(state), 1):
        payload = step["payload"]
        args = clip(json.dumps(payload.get("args") or {}, ensure_ascii=False), STEP_ARGS)
        result = "OK" if payload.get("ok") else "LỖI"
        observation = clip(payload.get("observation") or "", STEP_OBSERVATION)
        lines.append(f"{index}. {payload.get('action')} {args} → {result}: {observation}")
    return "\n".join(lines)


def _section(header: str, body: str) -> str:
    return f"{header}\n{body.strip() or NONE}"


def _topic_section(state: dict, knowledge_total: int) -> str:
    parts = [f"{H_TOPIC}: {state['topic']['name']}"]
    lessons = lessons_block(state)
    if lessons:
        parts.append(lessons.replace("## ", "### ", 1))
    knowledge = knowledge_block(state, knowledge_total)
    if knowledge:
        parts.append(
            "### Kiến thức đã có từ các bài trước cùng chủ đề (chỉ dùng nếu liên quan)\n"
            + knowledge
        )
    return "\n".join(parts)


def _draft_section(state: dict, limit: int) -> str:
    draft = latest_draft(state)
    if not draft:
        return _section(H_DRAFT, "")
    author = "trợ lý viết" if draft["author"] == "agent" else "người dùng tự sửa"
    head = f"Phiên bản {draft['version']}, {author}, {word_count(draft['content'])} chữ."
    body = f"{head}\n# {draft['title']}\n\n{clip(draft['content'], limit)}"
    if draft["review"]:
        body += f"\n\n### Nhận xét review\n{clip(draft['review'], REVIEW_TEXT)}"
    return _section(H_DRAFT, body)


# ---------- Tin nhắn cho từng loại lời gọi ----------


def controller_messages(state: dict) -> list:
    session = state["session"]
    parts = [
        _section(H_REQUEST, session["request"]),
        _section(H_MATERIALS, clip(session["materials"], CONTROLLER_MATERIALS)),
        _topic_section(state, CONTROLLER_KNOWLEDGE),
        _section(H_BRIEF, json_block(session["brief"]) if session["brief"] else ""),
        _section(H_NOTES, notes_block(state, CONTROLLER_NOTE, CONTROLLER_NOTES_TOTAL)),
        _section(H_ANGLE, angle_block(session["angle"]) if session["angle"] else ""),
        _draft_section(state, CONTROLLER_DRAFT),
        _section(H_CHAT, transcript(state)),
        _section(H_STEPS, steps_block(state)),
        _section(H_STATUS, json_block(status(state))),
        "Hãy trả về đúng một JSON object cho bước tiếp theo.",
    ]
    system = prompt("controller") + "\n\n" + styles_block(state)
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


def _system(name: str, state: dict) -> str:
    parts = [prompt(name)]
    if name in ("writer", "reviewer"):
        parts.append(prompt("scenes"))
    parts.extend([styles_block(state), lessons_block(state)])
    return "\n\n".join(part for part in parts if part)


def writer_messages(state: dict, instructions: str, outline: list) -> list:
    session = state["session"]
    parts = [
        _section(H_REQUEST, session["request"]),
        _section(H_BRIEF, json_block(session["brief"]) if session["brief"] else ""),
        _section(H_ANGLE, angle_block(session["angle"]) if session["angle"] else ""),
    ]
    if session["materials"]:
        parts.append(_section(H_MATERIALS, clip(session["materials"], WRITER_MATERIALS)))
    parts.append(_section(H_NOTES, notes_block(state, WRITER_NOTE, WRITER_NOTES_TOTAL)))
    knowledge = knowledge_block(state, WRITER_KNOWLEDGE)
    if knowledge:
        parts.append(
            "## Kiến thức từ các bài trước cùng chủ đề (chỉ dùng nếu liên quan)\n" + knowledge
        )
    if outline:
        parts.append("## Dàn ý cần theo\n" + "\n".join(f"{i}. {x}" for i, x in enumerate(outline, 1)))
    draft = latest_draft(state)
    if draft:
        author = "trợ lý viết" if draft["author"] == "agent" else "người dùng tự sửa"
        previous = f"## Bản nháp hiện tại (phiên bản {draft['version']}, {author})\n"
        previous += f"# {draft['title']}\n\n{draft['content']}"
        if draft["review"]:
            previous += f"\n\n### Nhận xét review\n{clip(draft['review'], REVIEW_TEXT)}"
        parts.append(previous)
        parts.append(_section("## Tin nhắn gần nhất của người dùng", last_user_message(state)))
    task = instructions.strip() or (
        "Sửa bản nháp hiện tại theo nhận xét và tin nhắn của người dùng."
        if draft
        else "Viết bản nháp đầu tiên."
    )
    if draft:
        task += "\nTrả về toàn bộ bài đã sửa, không chỉ phần thay đổi."
    parts.append("## Yêu cầu cho lần viết này\n" + task)
    return [
        {"role": "system", "content": _system("writer", state)},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


def review_messages(state: dict) -> list:
    session = state["session"]
    draft = latest_draft(state)
    feedback = user_messages(state, "message")
    parts = [
        _section(H_REQUEST, session["request"]),
        _section(H_BRIEF, json_block(session["brief"]) if session["brief"] else ""),
        _section(H_ANGLE, angle_block(session["angle"]) if session["angle"] else ""),
    ]
    if session.get("materials"):
        parts.append(_section(H_MATERIALS, clip(session["materials"], WRITER_MATERIALS)))
    if feedback:
        recent = "\n".join(f"- {clip(text, 1_000)}" for text in feedback[-5:])
        parts.append(f"{H_FEEDBACK} (bản nháp phải đáp ứng)\n{recent}")
    parts.append(f"## Bản nháp cần đánh giá\n# {draft['title']}\n\n{draft['content']}")
    return [
        {"role": "system", "content": _system("reviewer", state)},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


def research_messages(state: dict, question: str) -> list:
    session = state["session"]
    parts = [
        _section("## Bối cảnh", json_block(session["brief"]) if session["brief"] else ""),
        _section(H_MATERIALS, clip(session.get("materials"), CONTROLLER_MATERIALS)),
        _section(H_QUESTION, question),
    ]
    return [
        {"role": "system", "content": prompt("researcher")},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


def distill_messages(state: dict) -> list:
    session = state["session"]
    by_user = [item["content"] for item in state["lessons"] if item["source"] == "user"]
    by_agent = [item["content"] for item in state["lessons"] if item["source"] == "agent"]
    feedback = user_messages(state, "message")
    parts = [
        f"{H_TOPIC}: {state['topic']['name']}",
        _section(H_BRIEF, json_block(session["brief"]) if session["brief"] else ""),
        _section(
            "## Bài học do người dùng tự nhập (không được lặp lại hay mâu thuẫn)",
            "\n".join(f"- {text}" for text in by_user),
        ),
        _section(
            "## Bài học hiện có do bạn rút ra (hãy cập nhật danh sách này)",
            "\n".join(f"- {text}" for text in by_agent),
        ),
        _section(H_FEEDBACK, "\n".join(f"- {clip(text, 1_500)}" for text in feedback)),
    ]
    if session["rating"] is not None or session["rating_comment"]:
        parts.append(
            f"## Đánh giá bản cuối\nĐiểm: {session['rating'] or 'không chấm'}/5\n"
            f"Nhận xét: {session['rating_comment'] or '(không có)'}"
        )
    edited = [d for d in state["drafts"] if d["author"] == "user"]
    if edited:
        after = edited[-1]
        before = [d for d in state["drafts"] if d["version"] < after["version"]]
        if before:
            parts.append(
                "## Người dùng đã tự sửa bản nháp\n"
                f"### Trước khi sửa\n{clip(before[-1]['content'], 5_000)}\n\n"
                f"### Sau khi sửa\n{clip(after['content'], 5_000)}"
            )
    return [
        {"role": "system", "content": prompt("distill")},
        {"role": "user", "content": "\n\n".join(parts)},
    ]
