from uuid import UUID

from arq.connections import RedisSettings

from .agents import validate
from .config import settings
from .db import emit, engine, first, workflow
from .jobs import fail
from .mock import mock
from .storage import RUN, context, save


async def claim(rid):
    async with engine.begin() as db:
        run = await first(db, RUN, id=rid)
        if not run or run["status"] != "queued":
            return None
        w = await workflow(db, run["workflow_id"])
        row = await first(
            db,
            """UPDATE agent_runs SET status='running',started_at=clock_timestamp()
            WHERE id=:id AND status='queued' RETURNING id""",
            id=rid,
        )
        if row:
            await emit(db, w, "agent.started", dict(agent=run["agent_key"]), run=rid)
            return run


async def finish(run, ctx, result, usage):
    async with engine.begin() as db:
        w = await workflow(db, run["workflow_id"])
        row = await first(
            db,
            """UPDATE agent_runs SET status='succeeded',finished_at=clock_timestamp(),
            output=:output,input_tokens=:it,output_tokens=:ot,cost_usd=:cost
            WHERE id=:id AND status='running' AND started_at>=clock_timestamp()-:t*interval '1 second'
            RETURNING id""",
            id=run["id"],
            output=result.model_dump(),
            t=settings.run_timeout,
            it=usage.get("input"),
            ot=usage.get("output"),
            cost=usage.get("cost"),
        )
        if row:
            await save(db, w, run, ctx, result)


async def execute(arq_ctx, run_id):
    rid = UUID(run_id)
    run = await claim(rid)
    if not run:
        return
    try:
        async with engine.begin() as db:
            ctx = await context(db, run)
        if run["config"]["mode"] == "mock":
            data, usage = mock(run["agent_key"], ctx), dict(input=0, output=0, cost=0)
        else:
            from .live import generate

            data, usage = await generate(run, ctx)
        result = validate(run["agent_key"], data, ctx)
        await finish(run, ctx, result, usage)
    except Exception as exc:
        await fail(rid, f"Không thể xử lý kết quả ({type(exc).__name__})")


class WorkerSettings:
    functions = [execute]
    redis_settings = RedisSettings(host=settings.redis_host, conn_retries=5)
    health_check_interval = 10
    job_timeout = settings.run_timeout
    max_jobs = 6
    keep_result = 0
    poll_delay = 0.15
