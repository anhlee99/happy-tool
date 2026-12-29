"""Nghiệp vụ của ứng dụng. Lớp HTTP (api.py) và test đều gọi qua đây."""

from . import agent, context, db, runner, store


class NotFound(Exception):
    pass


class Conflict(Exception):
    """Hành động không hợp lệ với trạng thái hiện tại của phiên."""


class Invalid(Exception):
    """Dữ liệu gửi lên không hợp lệ."""


def _text(value, name: str, *, required: bool = True) -> str:
    text = (value or "").strip() if isinstance(value, str) or value is None else None
    if text is None:
        raise Invalid(f"Trường '{name}' phải là chuỗi.")
    if required and not text:
        raise Invalid(f"Thiếu trường '{name}'.")
    return text


# ---------- Trạng thái phiên ----------


def _draft_view(draft: dict, *, full: bool) -> dict:
    view = {
        "version": draft["version"],
        "author": draft["author"],
        "title": draft["title"],
        "words": context.word_count(draft["content"]),
        "verdict": draft["verdict"],
        "created_at": draft["created_at"],
    }
    if full:
        view.update(
            content=draft["content"], review=draft["review"], instructions=draft["instructions"]
        )
    return view


def state(session_id: str) -> dict:
    """Toàn bộ trạng thái hiện tại của phiên: đang ở bước nào, chờ gì, dữ liệu ra sao."""
    with db.tx() as con:
        session = store.session(con, session_id)
        if not session:
            raise NotFound("Không có phiên này.")
        topic = store.topic(con, session["topic_id"])
        styles = store.session_styles(con, session["style_ids"])
        drafts = store.drafts(con, session_id)
        events = store.events(con, session_id)
        notes = store.notes(con, session_id)
    return {
        "id": session["id"],
        "title": session["title"],
        "request": session["request"],
        "materials_chars": len(session["materials"]),
        "topic": {"id": topic["id"], "name": topic["name"]},
        "status": session["status"],
        "stage": session["stage"],
        "waiting_for": session["waiting_for"],
        "pending": session["pending"],
        "turn": session["turn"],
        "error": session["error"],
        "brief": session["brief"],
        "angle": session["angle"],
        "styles": [
            {"id": s["id"], "kind": s["kind"], "name": s["name"], "version": s["version"]}
            for s in styles
        ],
        "rating": session["rating"],
        "rating_comment": session["rating_comment"],
        "created_at": session["created_at"],
        "updated_at": session["updated_at"],
        "events": events,
        "notes": notes,
        "drafts": [_draft_view(draft, full=False) for draft in drafts],
        "draft": _draft_view(drafts[-1], full=True) if drafts else None,
    }


def list_sessions() -> list:
    with db.tx() as con:
        return store.sessions(con)


def get_draft(session_id: str, version: int) -> dict:
    with db.tx() as con:
        draft = store.draft(con, session_id, version)
    if not draft:
        raise NotFound("Không có bản nháp này.")
    return _draft_view(draft, full=True)


def list_calls(session_id: str) -> list:
    with db.tx() as con:
        if not store.session(con, session_id):
            raise NotFound("Không có phiên này.")
        return store.calls(con, session_id)


# ---------- Tạo phiên và hành động của người dùng ----------


async def create_session(request, topic="", style_ids=(), materials="") -> dict:
    request = _text(request, "request")
    materials = _text(materials, "materials", required=False)
    topic = _text(topic, "topic", required=False)
    with db.tx() as con:
        try:
            chosen = store.resolve_styles(con, style_ids or ())
        except ValueError as exc:
            raise Invalid(str(exc)) from None
        found = store.topic_get_or_create(con, topic or "Chung")
        session_id = store.create_session(
            con,
            topic_id=found["id"],
            title=request.splitlines()[0][:80],
            request=request,
            materials=materials,
            style_ids=chosen,
        )
        store.add_event(con, session_id, 1, "user", {"text": request, "via": "request"})
    runner.start(session_id)
    return state(session_id)


def _begin_turn(con, session: dict, text: str, via: str) -> None:
    turn = session["turn"] + 1
    store.add_event(con, session["id"], turn, "user", {"text": text, "via": via})
    store.update_session(
        con,
        session["id"],
        turn=turn,
        status="running",
        stage="write" if session["stage"] == "done" else session["stage"],
        waiting_for=None,
        pending=None,
        error=None,
    )


def _message(con, session, data) -> str:
    # Câu trả lời cho câu hỏi làm rõ không phải là góp ý về bài, nên được đánh dấu riêng.
    via = "answer" if session["waiting_for"] == "answers" else "message"
    _begin_turn(con, session, _text(data.get("text"), "text"), via)
    return "turn"


def _choose_angle(con, session, data) -> str:
    pending = session["pending"] or {}
    if pending.get("kind") != "angles":
        raise Conflict("Không có góc nào đang chờ chọn.")
    angles = pending["angles"]
    index = data.get("index")
    if not isinstance(index, int) or not 1 <= index <= len(angles):
        raise Invalid(f"'index' phải từ 1 đến {len(angles)}.")
    angle = angles[index - 1]
    store.update_session(con, session["id"], angle=angle)
    text = f"Chọn góc {index}: {angle['title']}."
    note = _text(data.get("note"), "note", required=False)
    if note:
        text += f" Ghi chú: {note}"
    _begin_turn(con, session, text, "angle")
    return "turn"


def _set_styles(con, session, data) -> None:
    style_ids = data.get("style_ids")
    if not isinstance(style_ids, list):
        raise Invalid("Thiếu danh sách 'style_ids'.")
    try:
        chosen = store.resolve_styles(con, style_ids)
    except ValueError as exc:
        raise Invalid(str(exc)) from None
    store.update_session(con, session["id"], style_ids=chosen)
    names = [
        f"{context.KIND_LABELS[s['kind']]} «{s['name']}»" for s in store.session_styles(con, chosen)
    ]
    text = "Đổi style thành: " + ", ".join(names) + "." if names else "Bỏ hết style."
    store.add_event(con, session["id"], session["turn"], "note", {"text": text})
    return None


def _retry(con, session, data) -> str:
    if session["status"] != "failed":
        raise Conflict("Chỉ thử lại được khi lượt trước bị lỗi.")
    turn = session["turn"] + 1
    store.add_event(con, session["id"], turn, "note", {"text": "Thử lại lượt bị lỗi."})
    store.update_session(
        con, session["id"], turn=turn, status="running", waiting_for=None, error=None
    )
    return "turn"


def _accept(con, session, data) -> str:
    drafts = store.drafts(con, session["id"])
    if not drafts:
        raise Conflict("Chưa có bản nháp để chấp nhận.")
    rating = data.get("rating")
    if rating is not None and (not isinstance(rating, int) or not 1 <= rating <= 5):
        raise Invalid("'rating' phải từ 1 đến 5.")
    comment = _text(data.get("comment"), "comment", required=False)
    store.update_session(
        con,
        session["id"],
        status="done",
        stage="done",
        waiting_for=None,
        pending=None,
        error=None,
        rating=rating,
        rating_comment=comment or None,
    )
    text = f"Người dùng chấp nhận bản nháp phiên bản {drafts[-1]['version']}."
    if rating is not None:
        text += f" Điểm: {rating}/5."
    store.add_event(con, session["id"], session["turn"], "note", {"text": text})
    return "distill"


def _edit_draft(con, session, data) -> None:
    drafts = store.drafts(con, session["id"])
    if not drafts:
        raise Conflict("Chưa có bản nháp để sửa.")
    if data.get("base_version") is not None and data["base_version"] != drafts[-1]["version"]:
        raise Conflict("Đã có bản mới hơn. Hãy sao chép phần đang sửa trước khi tải lại phiên.")
    content = _text(data.get("content"), "content")
    title = _text(data.get("title"), "title", required=False) or drafts[-1]["title"]
    version = store.add_draft(con, session["id"], author="user", title=title, content=content)
    if session["status"] == "done":
        store.update_session(con, session["id"], status="waiting_user", stage="review",
                             waiting_for="feedback", rating=None, rating_comment=None)
    text = f"Người dùng tự sửa bản nháp, lưu thành phiên bản {version}."
    store.add_event(con, session["id"], session["turn"], "note", {"text": text})
    return None


_ACTIONS = {
    "message": _message,
    "choose_angle": _choose_angle,
    "set_styles": _set_styles,
    "retry": _retry,
    "accept": _accept,
    "edit_draft": _edit_draft,
}


async def _stop(session_id: str) -> None:
    with db.tx() as con:
        session = store.session(con, session_id)
    if not session:
        raise NotFound("Không có phiên này.")
    if session["status"] != "running":
        raise Conflict("Phiên không đang chạy.")
    stopped = await runner.stop(session_id)
    with db.tx() as con:
        session = store.session(con, session_id)
        if session["status"] != "running":
            return  # lượt chạy đã tự cập nhật trạng thái khi bị hủy
        turn = session["turn"]
        if stopped:
            # Tác vụ bị hủy trước khi kịp bắt đầu nên chưa tự ghi trạng thái.
            store.add_event(con, session_id, turn, "note", {"text": "Đã dừng theo yêu cầu."})
            store.update_session(con, session_id, status="waiting_user", waiting_for="feedback")
        else:
            # Trạng thái ghi 'running' nhưng không còn tác vụ nào: cho phép thử lại.
            message = "Lượt chạy đã mất. Hãy thử lại."
            store.add_event(con, session_id, turn, "error", {"message": message})
            store.update_session(con, session_id, status="failed", error=message)


async def act(session_id: str, kind: str, data: dict | None = None) -> dict:
    """Thực hiện một hành động của người dùng rồi trả về trạng thái mới của phiên."""
    data = data or {}
    if kind == "stop":
        await _stop(session_id)
        return state(session_id)
    handler = _ACTIONS.get(kind)
    if not handler:
        raise Invalid(f"Không có hành động '{kind}'.")
    with db.tx() as con:
        if kind == "edit_draft":
            con.execute("BEGIN IMMEDIATE")
        session = store.session(con, session_id)
        if not session:
            raise NotFound("Không có phiên này.")
        if session["status"] == "running":
            raise Conflict("Agent đang chạy. Hãy chờ hoặc dừng lượt hiện tại.")
        followup = handler(con, session, data)
    if followup == "turn":
        runner.start(session_id)
    elif followup == "distill":
        runner.spawn(agent.distill(session_id))
    return state(session_id)


# ---------- Style ----------


def list_styles(kind: str | None = None) -> list:
    if kind and kind not in store.KINDS:
        raise Invalid(f"'kind' phải là một trong: {', '.join(store.KINDS)}.")
    with db.tx() as con:
        return store.styles(con, kind)


def get_style(style_id: str) -> dict:
    with db.tx() as con:
        found = store.style(con, style_id)
    if not found:
        raise NotFound("Không có style này.")
    return found


def save_style(name, kind, body, description="") -> dict:
    """Tạo style mới. Nếu đã có style cùng loại và tên thì tạo phiên bản kế tiếp."""
    name = _text(name, "name")
    body = _text(body, "body")
    description = _text(description, "description", required=False)
    if kind not in store.KINDS:
        raise Invalid(f"'kind' phải là một trong: {', '.join(store.KINDS)}.")
    with db.tx() as con:
        return store.save_style(con, name=name, kind=kind, body=body, description=description)


def archive_style(style_id: str) -> None:
    with db.tx() as con:
        if not store.archive_style(con, style_id):
            raise NotFound("Không có style này.")


# ---------- Chủ đề và bài học ----------


def list_topics() -> list:
    with db.tx() as con:
        return store.topics(con)


def get_topic(topic_id: str) -> dict:
    with db.tx() as con:
        topic = store.topic(con, topic_id)
        if not topic:
            raise NotFound("Không có chủ đề này.")
        return {"id": topic["id"], "name": topic["name"], "lessons": store.lessons(con, topic_id)}


def add_lesson(topic_id: str, content) -> dict:
    content = _text(content, "content")
    with db.tx() as con:
        if not store.topic(con, topic_id):
            raise NotFound("Không có chủ đề này.")
        store.add_lesson(con, topic_id, content, source="user")
    return get_topic(topic_id)


def remove_lesson(lesson_id: int) -> None:
    with db.tx() as con:
        if not store.deactivate_lesson(con, lesson_id):
            raise NotFound("Không có bài học này.")
