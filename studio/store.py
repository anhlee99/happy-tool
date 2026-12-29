"""Các truy vấn dữ liệu. Mọi hàm nhận kết nối `con` của giao dịch hiện tại."""

import json
import re

from . import db

KINDS = ("format", "outline", "voice", "visual", "pacing")
SESSION_COLUMNS = {
    "title",
    "status",
    "stage",
    "waiting_for",
    "pending",
    "brief",
    "angle",
    "style_ids",
    "error",
    "rating",
    "rating_comment",
    "turn",
}
SESSION_JSON = ("pending", "brief", "angle", "style_ids")


def row(con, sql, *args):
    found = con.execute(sql, args).fetchone()
    return dict(found) if found else None


def rows(con, sql, *args):
    return [dict(item) for item in con.execute(sql, args).fetchall()]


def _dump(value):
    return json.dumps(value, ensure_ascii=False)


# ---------- Chủ đề ----------


def slug(name: str) -> str:
    return re.sub(r"\s+", " ", name).strip().casefold()


def topic_get_or_create(con, name: str) -> dict:
    name = re.sub(r"\s+", " ", name).strip() or "Chung"
    found = row(con, "SELECT * FROM topics WHERE slug=?", slug(name))
    if found:
        return found
    topic_id = db.new_id()
    con.execute(
        "INSERT INTO topics(id,name,slug,created_at) VALUES(?,?,?,?)",
        (topic_id, name, slug(name), db.now()),
    )
    return row(con, "SELECT * FROM topics WHERE id=?", topic_id)


def topic(con, topic_id: str):
    return row(con, "SELECT * FROM topics WHERE id=?", topic_id)


def topics(con):
    return rows(
        con,
        """SELECT t.id, t.name,
             (SELECT count(*) FROM sessions s WHERE s.topic_id=t.id) AS sessions,
             (SELECT count(*) FROM lessons l WHERE l.topic_id=t.id AND l.active=1) AS lessons
           FROM topics t ORDER BY t.name""",
    )


# ---------- Style ----------


def styles(con, kind: str | None = None):
    """Phiên bản mới nhất của từng style chưa lưu trữ."""
    sql = """SELECT s.* FROM styles s
             WHERE s.archived=0
               AND s.version=(SELECT max(x.version) FROM styles x
                              WHERE x.kind=s.kind AND x.name=s.name)"""
    args = []
    if kind:
        sql += " AND s.kind=?"
        args.append(kind)
    return rows(con, sql + " ORDER BY s.kind, s.name", *args)


def style(con, style_id: str):
    return row(con, "SELECT * FROM styles WHERE id=?", style_id)


def save_style(con, *, name, kind, body, description="", source="user") -> dict:
    """Tạo style mới, hoặc phiên bản kế tiếp nếu đã có style cùng loại và tên."""
    last = row(
        con, "SELECT max(version) AS v FROM styles WHERE kind=? AND name=?", kind, name
    )
    version = (last["v"] or 0) + 1
    style_id = db.new_id()
    con.execute(
        """INSERT INTO styles(id,name,kind,version,description,body,source,created_at)
           VALUES(?,?,?,?,?,?,?,?)""",
        (style_id, name, kind, version, description, body, source, db.now()),
    )
    return style(con, style_id)


def archive_style(con, style_id: str) -> bool:
    found = style(con, style_id)
    if not found:
        return False
    con.execute(
        "UPDATE styles SET archived=1 WHERE kind=? AND name=?", (found["kind"], found["name"])
    )
    return True


def resolve_styles(con, style_ids) -> dict:
    """Đổi danh sách id thành {loại: id}. Mỗi loại chỉ được một style."""
    chosen = {}
    for style_id in style_ids:
        found = style(con, style_id)
        if not found:
            raise ValueError(f"Không có style {style_id}.")
        if found["kind"] in chosen:
            raise ValueError(f"Chỉ chọn một style cho loại '{found['kind']}'.")
        chosen[found["kind"]] = found["id"]
    return chosen


def session_styles(con, style_ids: dict):
    found = [style(con, style_ids[kind]) for kind in KINDS if style_ids.get(kind)]
    return [item for item in found if item]


# ---------- Phiên ----------


def _decode_session(item):
    if not item:
        return None
    for key in SESSION_JSON:
        item[key] = json.loads(item[key]) if item[key] else None
    item["style_ids"] = item["style_ids"] or {}
    return item


def session(con, session_id: str):
    return _decode_session(row(con, "SELECT * FROM sessions WHERE id=?", session_id))


def sessions(con, limit: int = 100):
    return rows(
        con,
        """SELECT s.id, s.title, s.status, s.stage, s.waiting_for, s.updated_at,
                  t.name AS topic
           FROM sessions s JOIN topics t ON t.id=s.topic_id
           ORDER BY s.updated_at DESC LIMIT ?""",
        limit,
    )


def create_session(con, *, topic_id, title, request, materials, style_ids) -> str:
    session_id = db.new_id()
    stamp = db.now()
    con.execute(
        """INSERT INTO sessions(id,topic_id,title,request,materials,style_ids,status,stage,
                                turn,created_at,updated_at)
           VALUES(?,?,?,?,?,?,'running','clarify',1,?,?)""",
        (session_id, topic_id, title, request, materials, _dump(style_ids), stamp, stamp),
    )
    return session_id


def update_session(con, session_id: str, **fields) -> None:
    unknown = set(fields) - SESSION_COLUMNS
    if unknown:
        raise KeyError(f"Cột không hợp lệ: {sorted(unknown)}")
    values = []
    for key, value in fields.items():
        if key in SESSION_JSON and value is not None:
            value = _dump(value)
        values.append(value)
    assignments = ", ".join(f"{key}=?" for key in fields)
    if assignments:
        assignments += ", "
    con.execute(
        f"UPDATE sessions SET {assignments}updated_at=? WHERE id=?",
        (*values, db.now(), session_id),
    )


def recover_running(con, message: str) -> int:
    """Đánh dấu lỗi cho các phiên còn 'running' sau khi máy chủ khởi động lại."""
    stuck = rows(con, "SELECT id, turn FROM sessions WHERE status='running'")
    for item in stuck:
        add_event(con, item["id"], item["turn"], "error", {"message": message})
        update_session(con, item["id"], status="failed", error=message)
    return len(stuck)


# ---------- Nhật ký ----------


def add_event(con, session_id: str, turn: int, kind: str, payload: dict) -> int:
    cursor = con.execute(
        "INSERT INTO events(session_id,turn,kind,payload,created_at) VALUES(?,?,?,?,?)",
        (session_id, turn, kind, _dump(payload), db.now()),
    )
    return cursor.lastrowid


def update_event(con, event_id: int, payload: dict) -> None:
    con.execute("UPDATE events SET payload=? WHERE id=?", (_dump(payload), event_id))


def events(con, session_id: str):
    found = rows(
        con,
        "SELECT id,turn,kind,payload,created_at FROM events WHERE session_id=? ORDER BY id",
        session_id,
    )
    for item in found:
        item["payload"] = json.loads(item["payload"])
    return found


# ---------- Ghi chú nghiên cứu ----------


def add_note(con, session_id: str, question: str, answer: str) -> None:
    con.execute(
        "INSERT INTO notes(session_id,question,answer,created_at) VALUES(?,?,?,?)",
        (session_id, question, answer, db.now()),
    )


def notes(con, session_id: str):
    return rows(
        con, "SELECT id,question,answer FROM notes WHERE session_id=? ORDER BY id", session_id
    )


def topic_knowledge(con, topic_id: str, exclude_session: str, limit: int):
    """Ghi chú của các phiên khác cùng chủ đề, mới nhất trước."""
    return rows(
        con,
        """SELECT n.question, n.answer FROM notes n
           JOIN sessions s ON s.id=n.session_id
           WHERE s.topic_id=? AND s.id<>? ORDER BY n.id DESC LIMIT ?""",
        topic_id,
        exclude_session,
        limit,
    )


# ---------- Bản nháp ----------


def drafts(con, session_id: str):
    return rows(con, "SELECT * FROM drafts WHERE session_id=? ORDER BY version", session_id)


def draft(con, session_id: str, version: int):
    return row(con, "SELECT * FROM drafts WHERE session_id=? AND version=?", session_id, version)


def add_draft(con, session_id: str, *, author, title, content, instructions="") -> int:
    last = row(con, "SELECT max(version) AS v FROM drafts WHERE session_id=?", session_id)
    version = (last["v"] or 0) + 1
    con.execute(
        """INSERT INTO drafts(session_id,version,author,title,content,instructions,created_at)
           VALUES(?,?,?,?,?,?,?)""",
        (session_id, version, author, title, content, instructions, db.now()),
    )
    return version


def set_review(con, session_id: str, version: int, review: str, verdict: str) -> None:
    con.execute(
        "UPDATE drafts SET review=?, verdict=? WHERE session_id=? AND version=?",
        (review, verdict, session_id, version),
    )


# ---------- Bài học theo chủ đề ----------


def lessons(con, topic_id: str):
    return rows(
        con,
        """SELECT id,source,content,created_at FROM lessons
           WHERE topic_id=? AND active=1 ORDER BY source DESC, id""",
        topic_id,
    )


def add_lesson(con, topic_id: str, content: str, *, source="user", session_id=None) -> int:
    cursor = con.execute(
        """INSERT INTO lessons(topic_id,session_id,source,content,created_at)
           VALUES(?,?,?,?,?)""",
        (topic_id, session_id, source, content, db.now()),
    )
    return cursor.lastrowid


def replace_agent_lessons(con, topic_id: str, session_id: str, items) -> None:
    """Thay toàn bộ bài học do agent rút ra. Bài học của người dùng được giữ nguyên."""
    con.execute(
        "UPDATE lessons SET active=0 WHERE topic_id=? AND source='agent' AND active=1",
        (topic_id,),
    )
    for content in items:
        add_lesson(con, topic_id, content, source="agent", session_id=session_id)


def deactivate_lesson(con, lesson_id: int) -> bool:
    cursor = con.execute("UPDATE lessons SET active=0 WHERE id=? AND active=1", (lesson_id,))
    return cursor.rowcount > 0


# ---------- Nhật ký gọi model ----------


def log_call(con, session_id, turn, purpose, provider, messages, *, model=None,
             response=None, input_tokens=None, output_tokens=None, latency_ms=0, error=None):
    con.execute(
        """INSERT INTO llm_calls(session_id,turn,purpose,provider,model,messages,response,
                                 input_tokens,output_tokens,latency_ms,error,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",
        (session_id, turn, purpose, provider, model, _dump(messages), response,
         input_tokens, output_tokens, latency_ms, error, db.now()),
    )


def calls(con, session_id: str):
    found = rows(con, "SELECT * FROM llm_calls WHERE session_id=? ORDER BY id", session_id)
    for item in found:
        item["messages"] = json.loads(item["messages"])
    return found
