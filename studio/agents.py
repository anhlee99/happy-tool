"""Validate provider envelopes, ordinal references and persisted V1 contracts separately."""

from typing import Annotated, Generic, Literal, TypeVar

from pydantic import Field, PositiveInt, model_validator

from .contracts import (
    AnglesV1,
    ArticleV1,
    OutlineV1,
    Payload,
    ResearchV1,
    ReviewV1,
    ScriptV1,
    StoryboardV1,
    Text,
    validate_version,
)


class Segment(Payload):
    body: Annotated[Text, Field(max_length=20000)]
    locator: dict = Field(min_length=1)


class Source(Payload):
    title: Text
    kind: Literal["note", "blog", "paper", "youtube", "web", "file"]
    uri: str | None = None
    metadata: dict = Field(default_factory=dict)
    segments: list[Segment] = Field(min_length=1, max_length=200)


class SourcesV1(Payload):
    sources: list[Source] = Field(min_length=1, max_length=10)


class Evidence(Payload):
    segment: PositiveInt
    stance: Literal["supports", "contradicts", "context"]
    note: str | None = None


class Claim(Payload):
    statement: Text
    kind: Literal["fact", "inference", "opinion", "assumption"]
    scope_note: str
    evidence: list[Evidence] = Field(min_length=1)


T = TypeVar("T", bound=Payload)


class Answer(Payload, Generic[T]):
    status: Literal["ok", "needs_source"]
    payload: T | None = None
    references: dict[str, list[PositiveInt]] = Field(default_factory=dict)
    claims: list[Claim] = Field(default_factory=list)
    questions: list[Text] = Field(default_factory=list)
    reasons: list[Text] = Field(default_factory=list)
    title: Text | None = None

    @model_validator(mode="after")
    def envelope(self):
        if self.status == "ok" and self.payload is None:
            raise ValueError("Thiếu payload")
        if self.status == "needs_source" and (
            not self.questions or self.payload or self.claims or self.references
        ):
            raise ValueError("Cần câu hỏi cụ thể khi thiếu nguồn")
        return self


SPECS = {
    "researcher": (None, SourcesV1),
    "analyst": ("research", ResearchV1),
    "strategist": ("angle", AnglesV1),
    "outliner": ("outline", OutlineV1),
    "article_writer": ("article", ArticleV1),
    "script_writer": ("script", ScriptV1),
    "reviewer": ("review", ReviewV1),
    "scene_planner": ("storyboard", StoryboardV1),
}


def contract(agent):
    return Answer[SPECS[agent][1]]


def validate(agent, data, ctx):
    result = contract(agent).model_validate(data)
    if result.status == "needs_source":
        return result
    kind = SPECS[agent][0]
    if bool(result.claims) != (agent == "analyst"):
        raise ValueError("Sai danh sách nhận định")
    for claim in result.claims:
        ids = [x.segment for x in claim.evidence]
        if len(set(ids)) != len(ids) or max(ids) > len(ctx["segments"]):
            raise ValueError("Không xác định được đoạn nguồn")
    count = len(result.claims or ctx["claims"])
    for ids in result.references.values():
        if len(set(ids)) != len(ids) or any(x > count for x in ids):
            raise ValueError("Sai tham chiếu nhận định")
    if not kind:
        if result.references:
            raise ValueError("Nguồn không có claim")
    elif kind == "angle":
        angles = result.payload.angles
        if (
            len(angles) != 3
            or len({a.question for a in angles}) != 3
            or set(result.references) != set("ABC")
            or len(result.reasons) != 3
        ):
            raise ValueError("Cần ba góc có lý do và bằng chứng")
    else:
        subject = None
        if kind in ("review", "storyboard"):
            subject = validate_version("script", 1, ctx["versions"]["script"]["payload"])
        checked = validate_version(
            kind,
            1,
            result.payload.model_dump(),
            cited_blocks=tuple(result.references),
            subject=subject,
            target_seconds=ctx["brief"]["target_seconds"],
        )
        for attr in ("beats", "paragraphs", "lines", "scenes"):
            blocks = getattr(checked, attr, None)
            if blocks and set(result.references) != {x.id for x in blocks}:
                raise ValueError("Thiếu ánh xạ dẫn chứng")
        if kind == "storyboard":
            script_refs = ctx["versions"]["script"]["references"]
            for scene in checked.scenes:
                expected = {n for line in scene.line_ids for n in script_refs[line]}
                if set(result.references[scene.id]) != expected:
                    raise ValueError("Cảnh dẫn khác nguồn lời thoại")
    return result
