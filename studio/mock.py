"""Deterministic provider. Nothing here schedules a follow-up action."""

from .db import fixture


def demo_sources():
    return [
        dict(
            title=title,
            kind="web",
            uri=url,
            metadata={"publisher": org, "fixture": True},
            segments=[dict(body=s[1], locator={"section": s[0]}) for s in segments],
        )
        for org, title, url, segments in fixture["sources"]
    ]


def ok(payload, refs=None, **kwargs):
    return dict(status="ok", payload=payload, references=refs or {}, **kwargs)


def missing(question):
    return dict(status="needs_source", questions=[question])


def demo_topic(topic):
    return " ".join(topic.casefold().split()) == fixture["brief"]["topic"].casefold()


def fixture_data(ctx):
    return demo_topic(ctx["brief"]["topic"]) and (
        [s["body"] for s in ctx["segments"]] == [s[1] for src in fixture["sources"] for s in src[3]]
    )


def extractive(ctx):
    """For pasted text mock simply displays quotes and never infers new facts."""
    topic = ctx["brief"]["topic"]
    quotes = [c["statement"] for c in ctx["claims"]]
    branches = {}
    for key, label, indices in (
        ("A", "Tổng quan", range(min(len(quotes), 5))),
        ("B", "Đoạn mở đầu", [0]),
        ("C", "Đoạn kết", [len(quotes) - 1]),
    ):
        parts = [(quotes[i], [i + 1]) for i in indices]
        branches[key] = dict(
            question=f"{label} về {topic} có gì?",
            title=f"{label} · {topic}",
            reason="Mock trích nguyên văn từ tài liệu đã nhập.",
            claim_ids=[i + 1 for i in indices],
            paragraphs=parts,
            scenes=[("Trích dẫn", q, 45 / len(parts), "Hiển thị đoạn nguồn", ids) for q, ids in parts],
        )
    return branches


def mock(agent, ctx):
    if agent == "researcher":
        if demo_topic(ctx["brief"]["topic"]):
            return ok({"sources": demo_sources()})
        return missing("Chưa có dữ liệu mẫu cho chủ đề này. Hãy thêm văn bản để thử trích dẫn.")
    demo = fixture_data(ctx)
    if agent == "analyst":
        items = (
            [s[2:] for src in fixture["sources"] for s in src[3]]
            if demo
            else [(s["body"][:500], "Trích đoạn, chưa kiểm chứng.") for s in ctx["segments"][:30]]
        )
        claims = [
            dict(
                statement=statement,
                kind="fact" if demo else "assumption",
                scope_note=scope,
                evidence=[dict(segment=i, stance="supports")],
            )
            for i, (statement, scope) in enumerate(items, 1)
        ]
        return ok(
            {"summary": f"Tách được {len(items)} nhận định từ nguồn."},
            {"summary": list(range(1, len(items) + 1))},
            claims=claims,
        )
    branches = fixture["branches"] if demo else extractive(ctx)
    if agent == "strategist":
        return ok(
            {"angles": [{"question": b["question"]} for b in branches.values()]},
            {k: b["claim_ids"] for k, b in branches.items()},
            reasons=[b["reason"] for b in branches.values()],
        )
    question = ctx["versions"]["angle"]["payload"]["question"]
    b = next(b for b in branches.values() if b["question"] == question)
    scenes = b["scenes"]
    if agent == "outliner":
        return ok(
            {"beats": [dict(id=f"B{i}", goal=s[0]) for i, s in enumerate(scenes, 1)]},
            {f"B{i}": s[4] for i, s in enumerate(scenes, 1)},
        )
    if agent == "article_writer":
        return ok(
            {"paragraphs": [dict(id=f"P{i}", text=p[0]) for i, p in enumerate(b["paragraphs"], 1)]},
            {f"P{i}": p[1] for i, p in enumerate(b["paragraphs"], 1)},
            title=b["title"],
        )
    if agent == "script_writer":
        lines = [dict(id=f"L{i}", text=s[1]) for i, s in enumerate(scenes, 1)]
        if demo and ctx.get("draft_no", 1) == 1:
            lines[b["badline"] - 1]["text"] = b["bad"]
        return ok({"lines": lines}, {f"L{i}": s[4] for i, s in enumerate(scenes, 1)})
    script = ctx["versions"]["script"]
    if agent == "reviewer":
        if demo and script["payload"]["lines"][b["badline"] - 1]["text"] == b["bad"]:
            i = b["badline"]
            return ok(
                dict(verdict="revise", issues=[dict(line_id=f"L{i}", message=b["comment"])]),
                {"verdict": scenes[i - 1][4]},
            )
        return ok(dict(verdict="pass", issues=[]))
    if agent == "scene_planner":
        return ok(
            {
                "scenes": [
                    dict(
                        id=f"V{i}",
                        line_ids=[f"L{i}"],
                        seconds=s[2] * ctx["brief"]["target_seconds"] / 45,
                        visual=s[3],
                    )
                    for i, s in enumerate(scenes, 1)
                ]
            },
            {f"V{i}": script["references"][f"L{i}"] for i in range(1, len(scenes) + 1)},
        )
    raise ValueError("Agent không tồn tại")
