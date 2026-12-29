import pytest

from studio.agent import (
    BriefArgs,
    ProtocolError,
    extract_json,
    parse_step,
    parse_verdict,
    split_title,
)


@pytest.mark.parametrize(
    "text",
    [
        '{"action": "reply", "args": {"message": "xong"}}',
        '```json\n{"action": "reply", "args": {"message": "xong"}}\n```',
        'Tôi sẽ trả lời.\n{"action": "reply", "args": {"message": "xong"}}\nHết.',
        '{sai} rồi mới đến {"action": "reply", "args": {"message": "xong"}}',
    ],
)
def test_extract_json_tolerates_wrapping(text):
    assert extract_json(text)["action"] == "reply"


@pytest.mark.parametrize("text", ["", "không có gì", "{]", "[1, 2]", '"chuỗi"'])
def test_extract_json_rejects_non_objects(text):
    with pytest.raises(ProtocolError):
        extract_json(text)


def test_parse_step_defaults_and_errors():
    parsed = parse_step('{"action": " research ", "thought": 5}')
    assert (parsed.action, parsed.args, parsed.thought) == ("research", {}, "")
    assert parse_step('{"action": "x", "args": null}').args == {}
    with pytest.raises(ProtocolError):
        parse_step('{"args": {}}')
    with pytest.raises(ProtocolError):
        parse_step('{"action": "x", "args": [1]}')


@pytest.mark.parametrize(
    "text,expected",
    [
        ("KẾT LUẬN: ĐẠT\n- ổn", "pass"),
        ("KẾT LUẬN: CẦN SỬA\n- lỗi", "revise"),
        ("**Kết luận:** cần sửa", "revise"),
        ("**KẾT LUẬN: ĐẠT**", "pass"),
        ("Bài viết khá ổn.", "unknown"),
    ],
)
def test_parse_verdict(text, expected):
    assert parse_verdict(text) == expected


def test_split_title():
    assert split_title("# Tên bài\n\nNội dung", "x") == ("Tên bài", "Nội dung")
    assert split_title("Nội dung không tiêu đề", "Dự phòng") == ("Dự phòng", "Nội dung không tiêu đề")
    assert split_title("```markdown\n# Tên\nThân\n```", "x") == ("Tên", "Thân")


def test_brief_args_accept_numbers_and_nulls():
    brief = BriefArgs.model_validate(
        {"topic": "A", "goal": "B", "length": 800, "key_points": None, "extra": 1}
    )
    assert brief.length == "800"
    assert brief.key_points == []
