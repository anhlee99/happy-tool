"""Vòng lặp của agent: mỗi bước hỏi model một hành động, thực hiện, rồi lặp lại.

Model điều khiển chỉ trả về một JSON nhỏ chọn hành động. Các việc sinh văn bản dài
(nghiên cứu, viết, duyệt) là những lần gọi model riêng trả về văn bản thường, nên
không phụ thuộc vào việc model có viết đúng JSON dài hay không.
"""

import asyncio
import json
import logging
import re
import unicodedata
from dataclasses import dataclass
from typing import Annotated

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from . import config, context, db, llm, store
from .providers import ProviderError

log = logging.getLogger("studio.agent")

MAX_PROTOCOL_ERRORS = 3
MAX_ASK_ROUNDS = 3
MIN_DRAFT_WORDS = 20
VERDICT_LABELS = {"pass": "ĐẠT", "revise": "CẦN SỬA", "unknown": "KHÔNG RÕ"}
_VERDICT = re.compile(
    unicodedata.normalize("NFC", r"KẾT LUẬN\s*:[\s*_]*(CẦN SỬA|ĐẠT)"), re.IGNORECASE
)
_REVISE = unicodedata.normalize("NFC", "CẦN SỬA")


class ProtocolError(Exception):
    """Model điều khiển trả lời không đúng định dạng."""


class AgentError(Exception):
    """Lượt chạy không thể tiếp tục."""


@dataclass
class Step:
    action: str
    args: dict
    thought: str = ""


@dataclass
class Outcome:
    observation: str
    ok: bool = True
    end: bool = False


# ---------- Đọc phản hồi của model ----------


def extract_json(text: str) -> dict:
    """Lấy JSON object đầu tiên trong văn bản, bỏ qua chữ thừa và hàng rào ```."""
    decoder = json.JSONDecoder()
    start = text.find("{")
    while start >= 0:
        try:
            value, _ = decoder.raw_decode(text[start:])
        except ValueError:
            value = None
        if isinstance(value, dict):
            return value
        start = text.find("{", start + 1)
    raise ProtocolError("Phản hồi không chứa JSON object hợp lệ.")


def parse_step(text: str) -> Step:
    data = extract_json(text)
    action = data.get("action")
    if not isinstance(action, str) or not action.strip():
        raise ProtocolError('JSON thiếu trường "action".')
    args = data.get("args")
    if args is None:
        args = {}
    if not isinstance(args, dict):
        raise ProtocolError('Trường "args" phải là một JSON object.')
    thought = data.get("thought")
    return Step(action.strip(), args, thought.strip() if isinstance(thought, str) else "")


def parse_verdict(text: str) -> str:
    match = _VERDICT.search(unicodedata.normalize("NFC", text))
    if not match:
        return "unknown"
    return "revise" if match.group(1).upper() == _REVISE else "pass"


def split_title(text: str, fallback: str) -> tuple[str, str]:
    """Tách dòng tiêu đề `# ...` khỏi nội dung bài."""
    text = text.strip()
    if text.startswith("```"):
        lines = text.splitlines()[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    lines = text.splitlines()
    if lines and lines[0].startswith("# "):
        return lines[0][2:].strip() or fallback, "\n".join(lines[1:]).strip()
    return fallback, text


# ---------- Tham số của từng hành động ----------


class Args(BaseModel):
    model_config = ConfigDict(
        extra="ignore", str_strip_whitespace=True, coerce_numbers_to_str=True
    )

    @model_validator(mode="before")
    @classmethod
    def _drop_nulls(cls, data):
        """Nhiều model ghi null cho trường trống. Coi như không truyền."""
        if isinstance(data, dict):
            return {key: value for key, value in data.items() if value is not None}
        return data


Line = Annotated[str, StringConstraints(min_length=1, max_length=2000)]


class BriefArgs(Args):
    topic: Line
    goal: Line
    audience: str = ""
    format: str = ""
    length: str = ""
    key_points: list[Line] = Field(default_factory=list, max_length=20)
    constraints: list[Line] = Field(default_factory=list, max_length=20)
    assumptions: list[Line] = Field(default_factory=list, max_length=20)


class AskArgs(Args):
    questions: list[Line] = Field(min_length=1, max_length=4)


class ResearchArgs(Args):
    questions: list[Line] = Field(min_length=1, max_length=5)


class Angle(Args):
    title: Line
    summary: Line
    why: str = ""


class AnglesArgs(Args):
    angles: list[Angle] = Field(min_length=2, max_length=4)


class SetAngleArgs(Args):
    title: Line
    summary: Line


class DraftArgs(Args):
    instructions: Annotated[str, StringConstraints(max_length=6000)] = ""
    outline: list[Line] = Field(default_factory=list, max_length=30)


class NoArgs(Args):
    pass


class ReplyArgs(Args):
    message: Annotated[str, StringConstraints(min_length=1, max_length=8000)]


def _errors(exc: ValidationError) -> str:
    items = [f"{'.'.join(str(x) for x in e['loc'])}: {e['msg']}" for e in exc.errors()[:5]]
    return "; ".join(items)


def _fail(message: str) -> Outcome:
    return Outcome(message, ok=False)


# ---------- Thực hiện hành động ----------


def _end_turn(session_id, state, payload, waiting_for, *, pending=None, stage=None):
    fields = {"status": "waiting_user", "waiting_for": waiting_for, "pending": pending, "error": None}
    if stage:
        fields["stage"] = stage
    with db.tx() as con:
        store.add_event(con, session_id, state["session"]["turn"], "agent", payload)
        store.update_session(con, session_id, **fields)


async def _set_brief(session_id, state, args: BriefArgs) -> Outcome:
    with db.tx() as con:
        store.update_session(
            con, session_id, brief=args.model_dump(), title=args.topic[:80], stage="clarify"
        )
    return Outcome("Đã lưu brief.")


async def _ask_user(session_id, state, args: AskArgs) -> Outcome:
    asked = sum(
        1
        for e in state["events"]
        if e["kind"] == "agent" and e["payload"].get("kind") == "questions"
    )
    if asked >= MAX_ASK_ROUNDS:
        return _fail(
            f"Bạn đã hỏi người dùng {asked} lần. Hãy tự đặt giả định, ghi vào "
            "brief.assumptions và làm tiếp. Nếu vẫn cần hỏi, nêu trong reply."
        )
    payload = {"kind": "questions", "questions": args.questions}
    _end_turn(session_id, state, payload, "answers", pending=payload, stage="clarify")
    return Outcome("Đã gửi câu hỏi, chờ người dùng trả lời.", end=True)


async def _research(session_id, state, args: ResearchArgs) -> Outcome:
    session = state["session"]
    if not session["brief"]:
        return _fail("Chưa có brief. Hãy gọi set_brief trước.")
    known = {store.slug(note["question"]) for note in state["notes"]}
    questions = []
    for question in args.questions:
        if store.slug(question) not in known:
            known.add(store.slug(question))
            questions.append(question)
    if not questions:
        return _fail("Các câu hỏi này đã có trong ghi chú. Hãy dùng ghi chú hiện có.")
    room = config.settings.max_notes - len(state["notes"])
    if room <= 0:
        return _fail("Đã đạt giới hạn số ghi chú của phiên. Hãy viết với ghi chú hiện có.")
    questions = questions[:room]
    results = await asyncio.gather(
        *[
            llm.call(session_id, session["turn"], "research", context.research_messages(state, q))
            for q in questions
        ],
        return_exceptions=True,
    )
    failures = [r for r in results if isinstance(r, BaseException)]
    saved = [(q, r) for q, r in zip(questions, results) if isinstance(r, str) and r.strip()]
    if not saved:
        if failures:
            raise failures[0]
        return _fail("Không nhận được nội dung nào cho các câu hỏi này.")
    with db.tx() as con:
        for question, answer in saved:
            store.add_note(con, session_id, question, answer.strip())
        store.update_session(con, session_id, stage="research")
    observation = f"Đã lưu {len(saved)} ghi chú."
    if len(saved) < len(questions):
        observation += f" {len(questions) - len(saved)} câu hỏi không có kết quả."
    return Outcome(observation)


async def _propose_angles(session_id, state, args: AnglesArgs) -> Outcome:
    if not state["session"]["brief"]:
        return _fail("Chưa có brief. Hãy gọi set_brief trước.")
    payload = {"kind": "angles", "angles": [angle.model_dump() for angle in args.angles]}
    _end_turn(session_id, state, payload, "angle", pending=payload, stage="angle")
    return Outcome("Đã gửi các góc, chờ người dùng chọn.", end=True)


async def _set_angle(session_id, state, args: SetAngleArgs) -> Outcome:
    if not state["session"]["brief"]:
        return _fail("Chưa có brief. Hãy gọi set_brief trước.")
    angle = {"title": args.title, "summary": args.summary, "why": ""}
    with db.tx() as con:
        store.update_session(con, session_id, angle=angle, stage="angle")
    return Outcome(f"Đã chốt góc: {args.title}.")


async def _write_draft(session_id, state, args: DraftArgs) -> Outcome:
    session = state["session"]
    if not session["brief"]:
        return _fail("Chưa có brief. Hãy gọi set_brief trước.")
    if not session["angle"]:
        return _fail(
            "Chưa có góc. Hãy gọi propose_angles để người dùng chọn. Chỉ gọi set_angle "
            "nếu người dùng đã nêu rõ góc hoặc cho phép bạn tự chọn."
        )
    limit = config.settings.max_drafts_per_turn
    if context.status(state)["drafts_this_turn"] >= limit:
        return _fail(f"Đã viết {limit} bản nháp trong lượt này. Hãy reply để người dùng xem.")
    text = await llm.call(
        session_id,
        session["turn"],
        "writer",
        context.writer_messages(state, args.instructions, args.outline),
    )
    title, content = split_title(text, session["brief"]["topic"])
    words = context.word_count(content)
    if words < MIN_DRAFT_WORDS:
        return _fail("Người viết trả về nội dung quá ngắn. Hãy gọi lại với chỉ dẫn rõ hơn.")
    with db.tx() as con:
        version = store.add_draft(
            con,
            session_id,
            author="agent",
            title=title[:300],
            content=content,
            instructions=args.instructions,
        )
        store.update_session(con, session_id, stage="write")
    return Outcome(f"Đã lưu bản nháp phiên bản {version}: «{title[:120]}», {words} chữ.")


async def _review_draft(session_id, state, args: NoArgs) -> Outcome:
    draft = context.latest_draft(state)
    if not draft:
        return _fail("Chưa có bản nháp để review.")
    if draft["review"]:
        return _fail("Bản nháp mới nhất đã được review. Hãy write_draft để sửa, hoặc reply.")
    text = await llm.call(
        session_id, state["session"]["turn"], "reviewer", context.review_messages(state)
    )
    verdict = parse_verdict(text)
    with db.tx() as con:
        store.set_review(con, session_id, draft["version"], text.strip(), verdict)
        store.update_session(con, session_id, stage="review")
    return Outcome(f"Kết luận: {VERDICT_LABELS[verdict]}.\n{context.clip(text.strip(), 2500)}")


async def _reply(session_id, state, args: ReplyArgs) -> Outcome:
    status = context.status(state)
    unreviewed = (
        "write_draft" in status["turn_actions"]
        and status["latest_draft_author"] == "agent"
        and not status["latest_draft_reviewed"]
    )
    if unreviewed and status["steps_left"] > 1:
        return _fail("Bản nháp vừa viết chưa được review. Hãy gọi review_draft trước khi reply.")
    _end_turn(session_id, state, {"kind": "reply", "message": args.message}, "feedback")
    return Outcome("Đã gửi tin nhắn, chờ người dùng phản hồi.", end=True)


ACTIONS = {
    "set_brief": (BriefArgs, _set_brief),
    "ask_user": (AskArgs, _ask_user),
    "research": (ResearchArgs, _research),
    "propose_angles": (AnglesArgs, _propose_angles),
    "set_angle": (SetAngleArgs, _set_angle),
    "write_draft": (DraftArgs, _write_draft),
    "review_draft": (NoArgs, _review_draft),
    "reply": (ReplyArgs, _reply),
}


async def _execute(session_id: str, state: dict, step: Step) -> Outcome:
    spec = ACTIONS.get(step.action)
    if not spec:
        return _fail(f"Không có hành động '{step.action}'. Chỉ dùng: {', '.join(ACTIONS)}.")
    previous = context.turn_steps(state)
    if previous:
        last = previous[-1]["payload"]
        if last.get("action") == step.action and last.get("args") == step.args:
            return _fail("Bạn vừa gọi đúng hành động này với cùng tham số. Hãy chọn bước khác.")
    model, handler = spec
    try:
        args = model.model_validate(step.args)
    except ValidationError as exc:
        return _fail("Tham số không hợp lệ: " + _errors(exc))
    return await handler(session_id, state, args)


async def _run_step(session_id: str, state: dict, step: Step) -> Outcome:
    """Ghi bước vào nhật ký trước khi chạy để giao diện thấy việc đang làm."""
    payload = {
        "action": step.action,
        "args": step.args,
        "thought": step.thought,
        "observation": None,
        "ok": None,
    }
    with db.tx() as con:
        event_id = store.add_event(con, session_id, state["session"]["turn"], "step", payload)
    try:
        outcome = await _execute(session_id, state, step)
    except BaseException as exc:
        stopped = isinstance(exc, asyncio.CancelledError)
        payload.update(ok=False, observation="Đã dừng." if stopped else f"Lỗi: {exc}")
        with db.tx() as con:
            store.update_event(con, event_id, payload)
        raise
    payload.update(ok=outcome.ok, observation=outcome.observation)
    with db.tx() as con:
        store.update_event(con, event_id, payload)
    return outcome


async def _loop(session_id: str) -> None:
    protocol_errors = 0
    for _ in range(config.settings.max_steps):
        state = context.load(session_id)
        turn = state["session"]["turn"]
        raw = await llm.call(
            session_id, turn, "controller", context.controller_messages(state), json_mode=True
        )
        try:
            step = parse_step(raw)
        except ProtocolError as exc:
            protocol_errors += 1
            payload = {
                "action": "invalid",
                "args": {},
                "thought": "",
                "observation": f"{exc} Bạn đã trả lời: {context.clip(raw, 300)}",
                "ok": False,
            }
            with db.tx() as con:
                store.add_event(con, session_id, turn, "step", payload)
            if protocol_errors >= MAX_PROTOCOL_ERRORS:
                raise AgentError(
                    f"Model trả lời sai định dạng {MAX_PROTOCOL_ERRORS} lần liên tiếp."
                ) from None
            continue
        protocol_errors = 0
        outcome = await _run_step(session_id, state, step)
        if outcome.end:
            return
    state = context.load(session_id)
    message = (
        f"Tôi đã dùng hết {config.settings.max_steps} bước của lượt này nên tạm dừng. "
        "Bạn xem kết quả hiện có và cho tôi biết nên làm gì tiếp."
    )
    _end_turn(session_id, state, {"kind": "reply", "message": message}, "feedback")


async def run_turn(session_id: str) -> None:
    """Chạy một lượt của agent cho đến khi nó dừng để chờ người dùng, hoặc lỗi."""
    try:
        await _loop(session_id)
    except asyncio.CancelledError:
        with db.tx() as con:
            session = store.session(con, session_id)
            store.add_event(con, session_id, session["turn"], "note", {"text": "Đã dừng theo yêu cầu."})
            store.update_session(con, session_id, status="waiting_user", waiting_for="feedback")
        raise
    except Exception as exc:  # mọi lỗi đều phải đưa phiên về trạng thái thử lại được
        if isinstance(exc, (ProviderError, AgentError)):
            message = str(exc)
        else:
            log.exception("Lượt chạy của phiên %s bị lỗi", session_id)
            message = f"{type(exc).__name__}: {exc}"
        with db.tx() as con:
            session = store.session(con, session_id)
            store.add_event(con, session_id, session["turn"], "error", {"message": message})
            store.update_session(con, session_id, status="failed", waiting_for=None, error=message)


# ---------- Rút bài học sau khi người dùng chấp nhận bài ----------


def _has_signal(state: dict) -> bool:
    session = state["session"]
    if context.user_messages(state, "message"):
        return True
    if any(draft["author"] == "user" for draft in state["drafts"]):
        return True
    if session["rating_comment"]:
        return True
    return session["rating"] is not None and session["rating"] <= 3


async def distill(session_id: str) -> None:
    """Cập nhật bài học của chủ đề từ phản hồi trong phiên. Lỗi ở đây không làm hỏng phiên."""
    try:
        state = context.load(session_id)
        if not _has_signal(state):
            return
        session = state["session"]
        raw = await llm.call(
            session_id, session["turn"], "distill", context.distill_messages(state), json_mode=True
        )
        items = extract_json(raw).get("lessons")
        if not isinstance(items, list):
            raise ProtocolError('JSON thiếu danh sách "lessons".')
        lessons = []
        for item in items:
            if isinstance(item, str) and item.strip() and item.strip() not in lessons:
                lessons.append(item.strip()[:300])
        lessons = lessons[:10]
        if not lessons:
            return
        text = f"Đã cập nhật {len(lessons)} bài học cho chủ đề «{state['topic']['name']}»."
        with db.tx() as con:
            store.replace_agent_lessons(con, session["topic_id"], session_id, lessons)
            store.add_event(con, session_id, session["turn"], "note", {"text": text})
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        log.warning("Không rút được bài học cho phiên %s: %s", session_id, exc)
        with db.tx() as con:
            session = store.session(con, session_id)
            if session:
                store.add_event(
                    con, session_id, session["turn"], "note",
                    {"text": f"Không rút được bài học: {exc}"},
                )
