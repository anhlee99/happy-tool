"""Small SQL helpers. Mutating operations always receive the caller's transaction."""

import json
from uuid import UUID

from fastapi import HTTPException
from psycopg.types.json import Jsonb
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from .config import ROOT, settings

engine = create_async_engine(
    settings.database_url,
    pool_pre_ping=True,
    hide_parameters=True,
    connect_args={"options": "-csearch_path=studio,public", "connect_timeout": 4},
)
fixture = json.loads((ROOT / "data/fixtures.json").read_text())
roles = {r["agent_key"]: r for r in fixture["roles"]}


async def query(db, sql, **args):
    values = {k: Jsonb(v) if isinstance(v, dict) else v for k, v in args.items()}
    return await db.execute(text(sql), values)


async def rows(db, sql, **args):
    return [dict(r) for r in (await query(db, sql, **args)).mappings()]


async def first(db, sql, **args):
    row = (await query(db, sql, **args)).mappings().first()
    return dict(row) if row else None


def require(ok, message="Trạng thái đã thay đổi, vui lòng tải lại.", status=409):
    if not ok:
        raise HTTPException(status, message)


async def workflow(db, wid: UUID, lock=True):
    w = await first(
        db, "SELECT * FROM workflow_runs WHERE id=:id" + (" FOR UPDATE" if lock else ""), id=wid
    )
    require(w, "Không tìm thấy quy trình.", 404)
    return w


async def sequence(db, wid):
    return (
        await query(db, "SELECT coalesce(max(seq),0) FROM workflow_events WHERE workflow_id=:id", id=wid)
    ).scalar_one()


async def emit(db, w, event, payload=None, *, run=None, route=False, key=None):
    # Serialize numbers even if the caller did not lock the parent yet.
    await query(db, "SELECT id FROM workflow_runs WHERE id=:id FOR UPDATE", id=w["id"])
    seq = 1 + await sequence(db, w["id"])
    return await first(
        db,
        """INSERT INTO workflow_events
        (project_id,workflow_id,agent_run_id,seq,event_type,payload,dedupe_key,delivery)
        VALUES(:p,:w,:r,:seq,:event,:data,:key,:delivery)
        ON CONFLICT(workflow_id,dedupe_key) DO NOTHING RETURNING id,seq""",
        p=w["project_id"],
        w=w["id"],
        r=run,
        seq=seq,
        event=event,
        data=payload or {},
        key=key or f"{event}:{seq}",
        delivery="pending" if route else "local",
    )


async def state(db, w, wait=None, done=False):
    status = "succeeded" if done else "waiting_review" if wait else "running"
    await query(
        db,
        """UPDATE workflow_runs SET status=:s,waiting_for=:wait,
        finished_at=CASE WHEN :done THEN clock_timestamp() END WHERE id=:id""",
        s=status,
        wait=wait,
        done=done,
        id=w["id"],
    )
    w.update(status=status, waiting_for=wait)


async def release(db, agent):
    role = roles[agent]
    prompt = "\n\n".join((settings.prompt_dir / f"{part}.md").read_text() for part in ("common", agent))
    await query(db, "SELECT pg_advisory_xact_lock(hashtext(:agent))", agent=agent)
    latest = await first(
        db, "SELECT * FROM agent_releases WHERE agent_key=:a ORDER BY version DESC LIMIT 1", a=agent
    )
    if latest and latest["prompt_text"] == prompt:
        return latest["id"]
    number = latest["version"] + 1 if latest else 1
    result = await query(
        db,
        """INSERT INTO agent_releases
        (agent_key,version,responsibility,prompt_ref,output_contract,prompt_text)
        VALUES(:agent_key,:v,:responsibility,:ref,:output_contract,:prompt) RETURNING id""",
        **role,
        v=number,
        ref=f"prompts/{agent}/v{number}",
        prompt=prompt,
    )
    return result.scalar_one()
