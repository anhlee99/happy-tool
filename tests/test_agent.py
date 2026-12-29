import asyncio
import dataclasses

import pytest
from helpers import ANGLE, BRIEF, LONG_REQUEST, Hanging, Scripted, notes_of, settle, step, steps_of

from studio import config, db, providers, service, store
from studio.providers import ProviderError

WRITE = step("write_draft", instructions="Viết bản đầu.")
REVIEW = step("review_draft")
REPLY = step("reply", message="Xong, mời bạn xem.")


def run(coro):
    return asyncio.run(coro)


async def start(provider, **kwargs):
    providers.use(provider)
    created = await service.create_session(kwargs.pop("request", LONG_REQUEST), **kwargs)
    return await settle(created["id"])


# ---------- Luồng đầy đủ với provider mock ----------


def test_mock_runs_from_request_to_accepted_draft():
    async def scenario():
        created = await service.create_session(LONG_REQUEST, topic="Sức khỏe")
        assert created["status"] == "running"
        state = await settle(created["id"])
        assert (state["status"], state["waiting_for"]) == ("waiting_user", "angle")
        assert state["brief"]["topic"] and len(state["notes"]) == 3
        assert len(state["pending"]["angles"]) == 3

        state = await service.act(state["id"], "choose_angle", {"index": 2})
        assert state["status"] == "running" and state["pending"] is None
        state = await settle(state["id"])
        assert (state["status"], state["waiting_for"]) == ("waiting_user", "feedback")
        assert state["angle"]["title"] == "Phá bỏ hiểu lầm"
        assert state["draft"]["version"] == 1 and state["draft"]["verdict"] == "pass"

        state = await service.act(state["id"], "message", {"text": "Mở bài ngắn hơn."})
        state = await settle(state["id"])
        assert [d["version"] for d in state["drafts"]] == [1, 2]
        assert "Mở bài ngắn hơn." in state["draft"]["instructions"]

        state = await service.act(state["id"], "accept", {"rating": 4})
        assert (state["status"], state["stage"]) == ("done", "done")
        state = await settle(state["id"])
        topic = service.get_topic(state["topic"]["id"])
        assert [lesson["source"] for lesson in topic["lessons"]] == ["agent"]
        assert "Mở bài ngắn hơn." in topic["lessons"][0]["content"]

    run(scenario())


def test_mock_asks_when_request_is_too_short():
    async def scenario():
        created = await service.create_session("Viết về mèo")
        state = await settle(created["id"])
        assert (state["waiting_for"], state["pending"]["kind"]) == ("answers", "questions")
        assert state["brief"] is None
        state = await service.act(state["id"], "message", {"text": "Cho người mới nuôi mèo."})
        assert state["events"][-1]["payload"]["via"] == "answer"
        state = await settle(state["id"])
        assert state["brief"] and state["waiting_for"] == "angle"

    run(scenario())


# ---------- Ràng buộc của từng hành động ----------


def test_guards_report_errors_back_to_the_model():
    script = [
        step("write_draft", instructions="quá sớm"),  # chưa có brief
        BRIEF,
        step("write_draft", instructions="chưa có góc"),
        ANGLE,
        WRITE,
        REPLY,  # bản nháp chưa review
        REVIEW,
        REPLY,
    ]

    async def scenario():
        provider = Scripted(script)
        state = await start(provider)
        assert [s["ok"] for s in steps_of(state)] == [False, True, False, True, True, False, True, True]
        assert (state["status"], state["waiting_for"]) == ("waiting_user", "feedback")
        assert state["draft"]["verdict"] == "pass"
        # Lỗi của bước trước phải xuất hiện trong ngữ cảnh của bước sau.
        second_prompt = provider.prompts("controller")[1][-1]["content"]
        assert "Chưa có brief" in second_prompt

    run(scenario())


def test_unknown_action_invalid_args_and_repeats_are_rejected():
    script = [
        step("publish"),
        step("set_brief", topic="Chỉ có chủ đề"),  # thiếu goal
        BRIEF,
        BRIEF,  # lặp lại y hệt
        step("propose_angles", angles=[{"title": "Một", "summary": "Chỉ một góc"}]),  # cần ít nhất 2
        REPLY,
    ]

    async def scenario():
        state = await start(Scripted(script))
        steps = steps_of(state)
        assert [s["ok"] for s in steps] == [False, False, True, False, False, True]
        assert "Không có hành động" in steps[0]["observation"]
        assert "goal" in steps[1]["observation"]
        assert "cùng tham số" in steps[3]["observation"]

    run(scenario())


def test_at_most_two_drafts_per_turn():
    script = [
        BRIEF,
        ANGLE,
        WRITE,
        REVIEW,
        step("write_draft", instructions="Sửa lần một."),
        REVIEW,
        step("write_draft", instructions="Sửa lần hai."),
        REPLY,
    ]

    async def scenario():
        state = await start(Scripted(script, reviewer="KẾT LUẬN: CẦN SỬA\n- Mở bài yếu."))
        assert [d["verdict"] for d in state["drafts"]] == ["revise", "revise"]
        assert steps_of(state)[6]["ok"] is False

    run(scenario())


def test_research_skips_known_questions():
    script = [
        BRIEF,
        step("research", questions=["Ngủ ít hại gì?", "ngủ ít  hại gì?", "Ngủ bao lâu là đủ?"]),
        step("research", questions=["Ngủ ít hại gì?"]),
        REPLY,
    ]

    async def scenario():
        state = await start(Scripted(script))
        assert [n["question"] for n in state["notes"]] == ["Ngủ ít hại gì?", "Ngủ bao lâu là đủ?"]
        assert steps_of(state)[2]["ok"] is False

    run(scenario())


def test_ask_user_is_capped():
    ask = lambda n: step("ask_user", questions=[f"Câu hỏi {n}?"])  # noqa: E731

    async def scenario():
        state = await start(Scripted([ask(1)]))
        for n in (2, 3):
            providers.current().steps = [ask(n)]
            state = await service.act(state["id"], "message", {"text": "Trả lời."})
            state = await settle(state["id"])
            assert state["waiting_for"] == "answers"
        providers.current().steps = [ask(4), REPLY]
        state = await service.act(state["id"], "message", {"text": "Trả lời."})
        state = await settle(state["id"])
        assert steps_of(state)[-2]["ok"] is False
        assert state["waiting_for"] == "feedback"

    run(scenario())


# ---------- Lỗi, giới hạn bước, thử lại, dừng ----------


def test_three_malformed_answers_fail_the_turn_and_retry_recovers():
    async def scenario():
        provider = Scripted(["không phải json", "vẫn sai", "{]"])
        state = await start(provider)
        assert state["status"] == "failed" and "sai định dạng" in state["error"]
        assert [s["action"] for s in steps_of(state)] == ["invalid"] * 3
        with pytest.raises(service.Conflict):
            await service.act(state["id"], "choose_angle", {"index": 1})

        provider.steps = [BRIEF, REPLY]
        state = await service.act(state["id"], "retry")
        assert state["status"] == "running" and state["error"] is None
        state = await settle(state["id"])
        assert state["status"] == "waiting_user" and state["brief"]
        with pytest.raises(service.Conflict):
            await service.act(state["id"], "retry")

    run(scenario())


def test_one_malformed_answer_is_recoverable():
    async def scenario():
        state = await start(Scripted(["xin lỗi", BRIEF, REPLY]))
        assert state["status"] == "waiting_user"
        assert [s["ok"] for s in steps_of(state)] == [False, True, True]

    run(scenario())


def test_step_limit_ends_the_turn(monkeypatch):
    monkeypatch.setattr(config, "settings", dataclasses.replace(config.settings, max_steps=3))
    script = [step("set_brief", topic=f"Chủ đề {n}", goal="Mục tiêu") for n in range(5)]

    async def scenario():
        state = await start(Scripted(script))
        assert len(steps_of(state)) == 3
        assert (state["status"], state["waiting_for"]) == ("waiting_user", "feedback")
        assert "3 bước" in state["events"][-1]["payload"]["message"]

    run(scenario())


def test_provider_error_fails_turn_and_is_logged():
    async def scenario():
        state = await start(Scripted([ProviderError("Model hỏng.")]))
        assert state["status"] == "failed" and state["error"] == "Model hỏng."
        calls = service.list_calls(state["id"])
        assert calls[-1]["error"] == "Model hỏng." and calls[-1]["purpose"] == "controller"

    run(scenario())


def test_retryable_provider_error_is_retried(monkeypatch):
    monkeypatch.setattr(config, "settings", dataclasses.replace(config.settings, llm_retries=1))

    async def no_sleep(_):
        return None

    async def scenario():
        monkeypatch.setattr("studio.llm._sleep", no_sleep)
        flaky = ProviderError("Tạm lỗi.", retryable=True)
        state = await start(Scripted([flaky, BRIEF, REPLY]))
        assert state["status"] == "waiting_user"
        assert [c["error"] for c in service.list_calls(state["id"])][:2] == ["Tạm lỗi.", None]

    run(scenario())


def test_stop_cancels_running_turn_and_blocks_other_actions():
    async def scenario():
        providers.use(Hanging())
        # Dừng ngay khi tác vụ chưa kịp chạy bước nào vẫn phải đưa phiên về trạng thái chờ.
        early = await service.create_session(LONG_REQUEST)
        state = await service.act(early["id"], "stop")
        assert state["status"] == "waiting_user" and notes_of(state) == ["Đã dừng theo yêu cầu."]

        created = await service.create_session(LONG_REQUEST)
        await asyncio.sleep(0.01)
        with pytest.raises(service.Conflict):
            await service.act(created["id"], "message", {"text": "Chen ngang."})
        state = await service.act(created["id"], "stop")
        assert (state["status"], state["waiting_for"]) == ("waiting_user", "feedback")
        assert "Đã dừng theo yêu cầu." in notes_of(state)
        with pytest.raises(service.Conflict):
            await service.act(created["id"], "stop")

    run(scenario())


# ---------- Hành động của người dùng ----------


def test_user_actions_validate_state_and_input():
    async def scenario():
        state = await start(Scripted([BRIEF, REPLY]))
        sid = state["id"]
        with pytest.raises(service.Conflict):
            await service.act(sid, "choose_angle", {"index": 1})
        with pytest.raises(service.Conflict):
            await service.act(sid, "accept")
        with pytest.raises(service.Conflict):
            await service.act(sid, "edit_draft", {"content": "Nội dung"})
        with pytest.raises(service.Invalid):
            await service.act(sid, "message", {"text": "   "})
        with pytest.raises(service.Invalid):
            await service.act(sid, "nhay-mua")
        with pytest.raises(service.NotFound):
            await service.act("khong-co", "message", {"text": "Chào"})

    run(scenario())


def test_choose_angle_rejects_out_of_range_index():
    angles = [{"title": "A", "summary": "a"}, {"title": "B", "summary": "b"}]

    async def scenario():
        state = await start(Scripted([BRIEF, step("propose_angles", angles=angles)]))
        with pytest.raises(service.Invalid):
            await service.act(state["id"], "choose_angle", {"index": 3})
        providers.current().steps = [REPLY]
        state = await service.act(state["id"], "choose_angle", {"index": 1, "note": "Ngắn thôi."})
        assert state["angle"]["title"] == "A"
        assert state["events"][-1]["payload"] == {"text": "Chọn góc 1: A. Ghi chú: Ngắn thôi.", "via": "angle"}
        await settle(state["id"])

    run(scenario())


def test_edit_draft_saves_user_version_without_running_agent():
    async def scenario():
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY])
        state = await start(provider)
        calls = len(provider.calls)
        state = await service.act(state["id"], "edit_draft", {"content": "Bản tôi tự sửa."})
        assert state["status"] == "waiting_user" and len(provider.calls) == calls
        assert (state["draft"]["version"], state["draft"]["author"]) == (2, "user")
        assert state["draft"]["title"] == "Tiêu đề thử" and state["draft"]["review"] is None
        assert service.get_draft(state["id"], 1)["author"] == "agent"

    run(scenario())


# ---------- Style và bài học đi vào prompt ----------


def test_styles_and_lessons_reach_every_prompt():
    async def scenario():
        style = service.save_style("Hài hước", "voice", "Luôn chêm một câu đùa nhẹ.")
        with db.tx() as con:
            topic = store.topic_get_or_create(con, "Sức khỏe")
        service.add_lesson(topic["id"], "Không dùng từ chuyên môn y khoa.")
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY])
        state = await start(provider, topic="sức khỏe", style_ids=[style["id"]])
        assert state["topic"]["id"] == topic["id"]
        assert [s["name"] for s in state["styles"]] == ["Hài hước"]
        for purpose in ("controller", "writer", "reviewer"):
            system, user = provider.prompts(purpose)[0]
            everything = system["content"] + user["content"]
            assert "Luôn chêm một câu đùa nhẹ." in system["content"], purpose
            assert "Không dùng từ chuyên môn y khoa." in everything, purpose

    run(scenario())


def test_set_styles_applies_to_next_draft():
    async def scenario():
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY])
        state = await start(provider)
        style = service.save_style("Trang trọng", "voice", "Dùng kính ngữ.")
        state = await service.act(state["id"], "set_styles", {"style_ids": [style["id"]]})
        assert state["status"] == "waiting_user"
        assert "Đổi style thành: Giọng văn «Trang trọng»." in notes_of(state)
        provider.steps = [step("write_draft", instructions="Viết lại theo giọng mới."), REVIEW, REPLY]
        state = await service.act(state["id"], "message", {"text": "Viết lại theo style mới."})
        await settle(state["id"])
        assert "Dùng kính ngữ." in provider.prompts("writer")[-1][0]["content"]
        with pytest.raises(service.Invalid):
            await service.act(state["id"], "set_styles", {"style_ids": ["khong-co"]})

    run(scenario())


def test_revision_prompt_carries_previous_draft_review_and_feedback():
    async def scenario():
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY])
        state = await start(provider)
        provider.steps = [step("write_draft", instructions="Rút gọn mở bài."), REVIEW, REPLY]
        state = await service.act(state["id"], "message", {"text": "Mở bài dài quá."})
        await settle(state["id"])
        user = provider.prompts("writer")[-1][1]["content"]
        assert "Đây là nội dung của bản nháp dùng trong test." in user
        assert "KẾT LUẬN: ĐẠT" in user
        assert "Mở bài dài quá." in user and "Rút gọn mở bài." in user
        assert "Mở bài dài quá." in provider.prompts("reviewer")[-1][1]["content"]

    run(scenario())


def test_notes_from_earlier_sessions_of_same_topic_are_reused():
    async def scenario():
        research = step("research", questions=["Ngủ ít hại gì?"])
        first = await start(Scripted([BRIEF, research, REPLY], research="- Giảm tập trung."), topic="Giấc ngủ")
        provider = Scripted([BRIEF, REPLY])
        second = await start(provider, topic="giấc ngủ")
        assert second["id"] != first["id"] and second["notes"] == []
        assert "Giảm tập trung." in provider.prompts("controller")[0][1]["content"]
        other = Scripted([BRIEF, REPLY])
        await start(other, topic="Nấu ăn")
        assert "Giảm tập trung." not in other.prompts("controller")[0][1]["content"]

    run(scenario())


# ---------- Rút bài học ----------


def test_distill_replaces_agent_lessons_and_keeps_user_lessons():
    async def scenario():
        with db.tx() as con:
            topic = store.topic_get_or_create(con, "Giấc ngủ")
            store.add_lesson(con, topic["id"], "Bài học cũ của agent.", source="agent")
        service.add_lesson(topic["id"], "Bài học của người dùng.")
        distilled = '{"lessons": ["Mở bài bằng tình huống.", "  ", "Mở bài bằng tình huống.", 7]}'
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY], distill=distilled)
        state = await start(provider, topic="Giấc ngủ")
        state = await service.act(state["id"], "accept", {"rating": 2, "comment": "Mở bài nhạt."})
        state = await settle(state["id"])
        lessons = service.get_topic(topic["id"])["lessons"]
        assert [(x["source"], x["content"]) for x in lessons] == [
            ("user", "Bài học của người dùng."),
            ("agent", "Mở bài bằng tình huống."),
        ]
        prompt = provider.prompts("distill")[0][1]["content"]
        assert "Mở bài nhạt." in prompt and "Bài học cũ của agent." in prompt
        assert state["status"] == "done" and state["rating"] == 2

    run(scenario())


@pytest.mark.parametrize("answer", ['{"lessons": []}', "không phải json", '{"lessons": "sai kiểu"}'])
def test_distill_keeps_existing_lessons_when_answer_is_empty_or_broken(answer):
    async def scenario():
        with db.tx() as con:
            topic = store.topic_get_or_create(con, "Giấc ngủ")
            store.add_lesson(con, topic["id"], "Bài học cũ của agent.", source="agent")
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY], distill=answer)
        state = await start(provider, topic="Giấc ngủ")
        state = await service.act(state["id"], "accept", {"rating": 1})
        state = await settle(state["id"])
        lessons = service.get_topic(topic["id"])["lessons"]
        assert [x["content"] for x in lessons] == ["Bài học cũ của agent."]
        assert state["status"] == "done"

    run(scenario())


def test_accept_without_feedback_does_not_call_distill():
    async def scenario():
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY])
        state = await start(provider)
        state = await service.act(state["id"], "accept", {"rating": 5})
        await settle(state["id"])
        assert provider.prompts("distill") == []

    run(scenario())


def test_message_after_accept_reopens_session():
    async def scenario():
        provider = Scripted([BRIEF, ANGLE, WRITE, REVIEW, REPLY])
        state = await start(provider)
        state = await service.act(state["id"], "accept")
        await settle(state["id"])
        provider.steps = [REPLY]
        state = await service.act(state["id"], "message", {"text": "Thêm một đoạn kết."})
        assert (state["status"], state["stage"]) == ("running", "write")
        state = await settle(state["id"])
        assert state["status"] == "waiting_user"

    run(scenario())
