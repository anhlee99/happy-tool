"""Kiểm tra artifact_versions.payload V1 trước khi ghi. Python 3.10+ và Pydantic 2."""
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class ResearchV1(Payload):
    summary: Text


class AngleV1(Payload):
    question: Text


class AnglesV1(Payload):
    """Strategist trả về nhiều góc. Mỗi phần tử trở thành một artifact riêng."""
    angles: list[AngleV1] = Field(min_length=1)


class Beat(Payload):
    id: Text
    goal: Text


class OutlineV1(Payload):
    beats: list[Beat] = Field(min_length=1)


class Block(Payload):
    id: Text
    text: Text


class ArticleV1(Payload):
    paragraphs: list[Block] = Field(min_length=1)


class ScriptV1(Payload):
    lines: list[Block] = Field(min_length=1)


class Issue(Payload):
    message: Text
    line_id: Text | None = None


class ReviewV1(Payload):
    verdict: Literal["pass", "revise", "needs_source"]
    issues: list[Issue]

    @model_validator(mode="after")
    def require_reason(self):
        if self.verdict != "pass" and not self.issues:
            raise ValueError("Cần nêu lý do đề nghị sửa hoặc bổ sung nguồn")
        return self


class Scene(Payload):
    id: Text
    line_ids: list[Text] = Field(min_length=1)
    seconds: float = Field(gt=0)
    visual: Text


class StoryboardV1(Payload):
    scenes: list[Scene] = Field(min_length=1)


# Mỗi loại có trường chứa các block hoặc một khóa duy nhất cho văn bản ngắn.
SPECS = {
    ("research", 1): (ResearchV1, None, ["summary"]),
    ("angle", 1): (AngleV1, None, ["question"]),
    ("outline", 1): (OutlineV1, "beats", []),
    ("article", 1): (ArticleV1, "paragraphs", []),
    ("script", 1): (ScriptV1, "lines", []),
    ("review", 1): (ReviewV1, None, ["verdict"]),
    ("storyboard", 1): (StoryboardV1, "scenes", []),
}


def validate_version(kind: str, schema_version: int, payload: dict, *,
                     cited_blocks: tuple[str, ...] = (),
                     subject: Payload | None = None,
                     target_seconds: float | None = None) -> Payload:
    """subject đã được đọc theo subject_version_id và kiểm tra bằng hàm này."""
    if (kind, schema_version) not in SPECS:
        raise ValueError("Chưa hỗ trợ loại nội dung hoặc schema_version này")
    model, collection, fixed_keys = SPECS[kind, schema_version]
    obj = model.model_validate(payload)
    ids = [item.id for item in getattr(obj, collection)] if collection else fixed_keys
    if len(ids) != len(set(ids)):
        raise ValueError("Trùng mã trong cùng một phiên bản")
    unknown = set(cited_blocks) - set(ids)
    if unknown:
        raise ValueError(f"Mã dẫn chứng không tồn tại trong payload: {sorted(unknown)}")
    if (kind in {"review", "storyboard"}) != (subject is not None):
        raise ValueError("Kiểm tra lại dữ liệu của subject_version_id")
    if isinstance(obj, StoryboardV1):
        if not isinstance(subject, ScriptV1):
            raise ValueError("Cần kịch bản gốc")
        line_ids = [line for scene in obj.scenes for line in scene.line_ids]
        if line_ids != [line.id for line in subject.lines]:
            raise ValueError("Phải dùng đủ các dòng thoại đúng thứ tự, mỗi dòng một lần")
        if target_seconds is not None and abs(sum(s.seconds for s in obj.scenes) - target_seconds) > 0.01:
            raise ValueError("Tổng thời lượng cảnh khác ngân sách dự kiến")
    if isinstance(obj, ReviewV1):
        valid = {x.id for x in subject.lines} if isinstance(subject, ScriptV1) else set()
        if any(i.line_id is not None and i.line_id not in valid for i in obj.issues):
            raise ValueError("Nhận xét trỏ đến dòng kịch bản không tồn tại")
    return obj
