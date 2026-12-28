import asyncio
from uuid import uuid4

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from studio import dispatcher, worker
from studio.agents import validate
from studio.api import app
from studio.config import ROOT, settings
from studio.db import engine, first, fixture, query
from studio.mock import mock
from studio.storage import context

pytestmark = pytest.mark.asyncio(loop_scope="module")
client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver")


@pytest.fixture(scope="module", autouse=True)
def bootstrap():
    assert settings.db_host == "pg-test" and settings.redis_host == "127.0.0.1"
    db = create_engine(settings.database_url)
    with db.begin() as conn:
        assert not conn.scalar(text("SELECT to_regnamespace('studio') IS NOT NULL"))
        with conn.connection.driver_connection.cursor() as cur:
            cur.execute((ROOT / "migrations/01_schema.sql").read_text())
        conn.execute(text("INSERT INTO studio.projects(title,brief) VALUES('Legacy','{}')"))
    command.upgrade(Config("alembic.ini"), "head")
    command.upgrade(Config("alembic.ini"), "head")
    with db.begin() as conn:
        assert conn.scalar(text("SELECT count(*) FROM studio.projects WHERE title='Legacy'")) == 1
        assert conn.scalar(text("SELECT version_num FROM alembic_version")) == "002"
    db.dispose()


async def begin(topic=None, sources=None):
    p = (await client.post("/v1/projects", json={"title": "Test"})).json()
    result = await client.post(
        f"/v1/projects/{p['id']}/workflows",
        json=dict(topic=topic or fixture["brief"]["topic"], sources=sources or []),
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert result.status_code == 202
    return result.json()["status_url"]


async def deliver_one(duplicate=False):
    events = await dispatcher.lease()
    assert len(events) == 1
    event = events[0]
    if duplicate:
        await asyncio.gather(dispatcher.deliver(event), dispatcher.deliver(event))
    else:
        await dispatcher.deliver(event)
    return event


async def jobs(url):
    return (await client.get(url)).json()["runs"]


async def execute_latest(url):
    rid = (await jobs(url))[-1]["id"]
    await worker.execute({}, rid)
    assert (await jobs(url))[-1]["status"] == "succeeded"


async def test_01_outages_duplicate_and_frozen_attempt(monkeypatch):
    url = await begin()
    with monkeypatch.context() as m:
        m.setattr(settings, "route_url", "http://127.0.0.1:1/unavailable")
        event = await deliver_one()
    async with engine.begin() as db:
        row = await first(db, "SELECT * FROM workflow_events WHERE id=:id", id=event["id"])
        assert row["delivery"] == "pending" and row["error"] and row["attempts"] == 1
        await query(db, "UPDATE workflow_events SET next_at=now() WHERE id=:id", id=event["id"])
    await deliver_one(duplicate=True)
    assert len(await jobs(url)) == 1
    await dispatcher.sweep()  # connection refused on this test container's unused Redis port
    assert (await client.get(url)).json()["events"][-1]["event_type"] == "queue.unavailable"
    rid = (await jobs(url))[0]["id"]
    run = await worker.claim(rid)
    assert not await worker.claim(rid)
    async with engine.begin() as db:
        ctx = await context(db, run)
    with monkeypatch.context() as m:
        m.setattr(settings, "run_timeout", 0)
        await dispatcher.sweep()
    data = validate("researcher", mock("researcher", ctx), ctx)
    await worker.finish(run, ctx, data, {})
    attempts = await jobs(url)
    assert [a["status"] for a in attempts] == ["failed", "queued"]
    assert not (await client.get(url)).json()["segments"]
    await execute_latest(url)
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    assert (await client.get(url)).json()["waiting_for"] == "angle"
    with pytest.raises(DBAPIError):
        async with engine.begin() as db:
            await query(db, "UPDATE agent_runs SET error_detail='X' WHERE id=:r", r=rid)


async def test_02_parallel_writers_and_approvals():
    url = await begin()
    for _ in range(3):
        await deliver_one()
        await execute_latest(url)
    await deliver_one()
    w = (await client.get(url)).json()
    angle = next(x for x in w["artifacts"] if x["kind"] == "angle")

    async def approve(version, seq):
        return (
            await client.post(
                url + "/approve-angle",
                json={"version_id": version, "expected_seq": seq},
                headers={"Idempotency-Key": str(uuid4())},
            )
        ).status_code

    assert await approve(str(uuid4()), w["seq"]) == 409
    assert await approve(angle["latest_id"], w["seq"] - 1) == 409
    assert await approve(angle["latest_id"], w["seq"]) == 202
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    writers = (await jobs(url))[-2:]

    async def prepared(r):
        run = await worker.claim(r["id"])
        async with engine.begin() as db:
            ctx = await context(db, run)
        return run, ctx, validate(r["agent_key"], mock(r["agent_key"], ctx), ctx), {}

    pair = await asyncio.gather(*(prepared(r) for r in writers))
    await asyncio.gather(*(worker.finish(*args) for args in pair))
    event = await deliver_one(duplicate=True)
    assert event["event_type"] == "writers.ready"
    assert sum(r["agent_key"] == "reviewer" for r in await jobs(url)) == 1
    await execute_latest(url)
    await deliver_one()
    w = (await client.get(url)).json()
    assert w["waiting_for"] == "script"
    assert [e["seq"] for e in w["events"]] == list(range(1, w["seq"] + 1))
    assert sum(e["event_type"] == "writers.ready" for e in w["events"]) == 1
    with pytest.raises(DBAPIError):
        async with engine.begin() as db:
            await query(db, "UPDATE workflow_events SET event_type='fake' WHERE id=:id", id=event["id"])


async def test_03_needs_source_then_non_christmas():
    url = await begin("Cà phê")
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    w = (await client.get(url)).json()
    assert w["waiting_for"] == "source" and not w["segments"]
    res = await client.post(
        url + "/sources", json={"expected_seq": w["seq"], "sources": [{"content": "Hạt cà phê."}]}
    )
    assert res.status_code == 202
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    w = (await client.get(url)).json()
    assert w["waiting_for"] == "angle" and "Giáng sinh" not in str(w)
    assert w["generation"] == 2


async def test_04_retry_and_output_rollback(monkeypatch):
    url = await begin(sources=[{"kind": "text", "content": "Một tài liệu"}])
    await deliver_one()
    r = (await jobs(url))[-1]
    assert r["agent_key"] == "analyst"
    with monkeypatch.context() as m:
        m.setattr(settings, "max_attempts", 1)
        save = worker.save

        async def broken(*args):
            await save(*args)
            raise ValueError("do not expose")

        m.setattr(worker, "save", broken)
        await worker.execute({}, r["id"])
    w = (await client.get(url)).json()
    assert w["waiting_for"] == "retry" and w["claim_count"] == 0 and not w["artifacts"]
    assert "do not expose" not in str(w)
    endpoint = "/v1/agent-runs/" + r["id"]
    assert (await client.post(endpoint + "/retry", json={})).status_code == 202
    assert (await client.post(endpoint + "/retry", json={})).status_code == 409
    await deliver_one()
    await execute_latest(url)
    result = (await jobs(url))[-1]
    assert result["attempt"] == 2 and result["release_id"] == r["release_id"]
    assert (await client.get(endpoint)).json()["inputs"] == (
        await client.get("/v1/agent-runs/" + result["id"])
    ).json()["inputs"]

    await deliver_one()
    await execute_latest(url)
    await deliver_one()


async def test_05_live_pasted_text_and_later_edit(monkeypatch):
    """Use real n8n and persistence, stub only HTTP responses from the model."""
    import json

    from pydantic import SecretStr

    from studio import live

    monkeypatch.setattr(settings, "ai_mode", "live")
    monkeypatch.setattr(settings, "llm_base_url", "https://fake.invalid/v1")
    monkeypatch.setattr(settings, "llm_api_key", SecretStr("secret-for-test"))
    monkeypatch.setattr(settings, "llm_model", "offline-provider")
    sent = []
    original = live.generate

    async def provider(run, ctx):
        async def reply(self, url, **kwargs):
            assert url == "https://fake.invalid/v1/chat/completions"
            actual = json.loads(kwargs["json"]["messages"][1]["content"])
            sent.append(run["agent_key"])
            content = json.dumps(mock(run["agent_key"], actual))
            return httpx.Response(
                200,
                request=httpx.Request("POST", url),
                json={
                    "choices": [{"message": {"content": content}}],
                    "usage": {"prompt_tokens": 7, "completion_tokens": 10},
                },
            )

        with monkeypatch.context() as m:
            m.setattr(httpx.AsyncClient, "post", reply)
            return await original(run, ctx)

    monkeypatch.setattr(live, "generate", provider)
    url = await begin("Những loài cây", [{"content": "Thông là cây lá kim.\nSồi có lá rộng."}])
    for _ in range(2):
        await deliver_one()
        await execute_latest(url)
    await deliver_one()

    async def approve(kind):
        w = (await client.get(url)).json()
        a = next(x for x in w["artifacts"] if x["kind"] == kind)
        res = await client.post(
            url + "/approve-" + kind,
            json=dict(version_id=a["latest_id"], expected_seq=w["seq"]),
            headers={"Idempotency-Key": kind},
        )
        assert res.status_code == 202
        return a

    await approve("angle")
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    for writer in (await jobs(url))[-2:]:
        await worker.execute({}, writer["id"])
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    script = await approve("script")
    await deliver_one()
    await execute_latest(url)
    await deliver_one()
    new = script["payload"]
    new["lines"][0]["text"] = "Đây là nội dung sửa sau khi duyệt."
    assert (
        await client.post(
            "/v1/artifacts/" + script["artifact_id"] + "/versions", json=dict(parent_no=1, payload=new)
        )
    ).status_code == 201
    w = (await client.get(url)).json()
    assert w["status"] == "succeeded" and w["approved_script"]["id"] == script["latest_id"]
    assert "sửa sau" not in str(w["approved_script"]) and "sửa sau" in str(w["artifacts"])
    assert len(sent) == 7 and "researcher" not in sent
    assert all(r["input_tokens"] == 7 and r["cost_usd"] is None for r in w["runs"])
    assert "secret-for-test" not in str(w)
