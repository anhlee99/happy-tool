import copy
import json

import httpx
import pytest
from pydantic import SecretStr

from studio import live, webhook
from studio.agents import SPECS, validate
from studio.config import settings
from studio.db import fixture
from studio.mock import mock


def outputs(branch="A"):
    ctx = dict(brief=fixture["brief"], claims=[], segments=[], versions={})
    snapshots = {}
    for agent, (kind, _) in SPECS.items():
        data = mock(agent, ctx)
        snapshots[agent] = copy.deepcopy((data, ctx))
        result = validate(agent, data, ctx)
        payload = result.payload.model_dump()
        if agent == "researcher":
            ctx["segments"] = [s for src in payload["sources"] for s in src["segments"]]
        elif agent == "strategist":
            ctx["versions"]["angle"] = dict(payload=payload["angles"]["ABC".index(branch)])
        else:
            if result.claims:
                ctx["claims"] = [c.model_dump() for c in result.claims]
            ctx["versions"][kind] = dict(payload=payload, references=result.references)
    return snapshots


@pytest.mark.parametrize("agent", SPECS)
def test_each_envelope(agent):
    data, ctx = outputs()[agent]
    validate(agent, data, ctx)
    data["payload"]["bogus"] = 1
    with pytest.raises(ValueError):
        validate(agent, data, ctx)


@pytest.mark.parametrize("branch", "ABC")
def test_fixture_adapter(branch):
    all_steps = outputs(branch)
    b = fixture["branches"][branch]
    idx = b["badline"] - 1
    script, ctx = all_steps["script_writer"]
    assert script["payload"]["lines"][idx]["text"] == b["bad"]
    ctx["draft_no"] = 2
    assert mock("script_writer", ctx)["payload"]["lines"][idx]["text"] == b["scenes"][idx][1]
    assert all_steps["reviewer"][0]["payload"]["issues"][0]["line_id"] == f"L{idx + 1}"
    scenes = all_steps["scene_planner"][0]["payload"]["scenes"]
    assert sum(x["seconds"] for x in scenes) == 45
    assert [x["visual"] for x in scenes] == [s[3] for s in b["scenes"]]


@pytest.mark.parametrize(
    ("agent", "path", "wrong"),
    [
        ("scene_planner", ["payload", "scenes", 1, "line_ids"], ["L1"]),
        ("scene_planner", ["payload", "scenes", 2, "id"], "V1"),
        ("scene_planner", ["payload", "scenes", 0, "seconds"], 9),
        ("scene_planner", ["references", "V2"], [2]),
        ("analyst", ["claims", 0, "evidence", 0, "segment"], 9),
        ("reviewer", ["payload", "issues", 0, "line_id"], "L80"),
        ("article_writer", ["references", "P2"], [99]),
        ("script_writer", ["references", "ghost"], [1]),
        ("outliner", ["references", "B1"], [1, 1]),
    ],
)
def test_invalid_references(agent, path, wrong):
    data, ctx = outputs()[agent]
    node = data
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = wrong
    with pytest.raises(ValueError):
        validate(agent, data, ctx)


def test_no_fixture_for_other_topics():
    assert mock("researcher", {"brief": {"topic": "Nghệ thuật gốm"}})["status"] == "needs_source"


@pytest.mark.asyncio
async def test_live_structured(monkeypatch):
    expected, ctx = outputs()["script_writer"]
    monkeypatch.setattr(settings, "llm_api_key", SecretStr("test-key"))
    monkeypatch.setattr(settings, "llm_base_url", "https://provider.invalid/v1")

    async def response(self, url, **kwargs):
        assert url.endswith("/chat/completions")
        assert kwargs["json"]["response_format"]["type"] == "json_object"
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json=dict(
                choices=[{"message": {"content": json.dumps(expected)}}],
                usage={"prompt_tokens": 7, "completion_tokens": 37},
            ),
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", response)
    result, usage = await live.generate(
        dict(agent_key="script_writer", model_name="test", prompt_text="test"), ctx
    )
    assert validate("script_writer", result, ctx).status == "ok"
    assert usage == {"input": 7, "output": 37}
    data, _ = await live.generate(dict(agent_key="researcher"), {})
    assert data["status"] == "needs_source"


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", ["", "not json", '{"command":"dispatch"}', "other", "extra", "unknown"])
async def test_reject_bad_commands(bad, monkeypatch):
    event = webhook.sample(has_segments=False)

    async def response(self, url, **kwargs):
        data = dict(
            event_id=event["event_id"],
            workflow_id=event["workflow_id"],
            command="dispatch",
            agents=["researcher"],
        )
        if bad == "other":
            data["workflow_id"] = webhook.sample()["workflow_id"]
        elif bad == "extra":
            data["url"] = "https://example.invalid"
        elif bad == "unknown":
            data["agents"] = ["unregistered"]
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            text=json.dumps(data) if bad in ("other", "extra", "unknown") else bad,
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", response)
    with pytest.raises(ValueError):
        await webhook.route(event)
