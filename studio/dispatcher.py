"""The API pumps the SQL outbox even when Redis is temporarily unavailable."""

import asyncio
import logging

from arq.connections import ArqRedis

from . import webhook
from .config import settings
from .db import emit, engine, first, query, rows, state, workflow
from .jobs import apply_command, fail

log = logging.getLogger(__name__)
redis = ArqRedis(host=settings.redis_host, socket_connect_timeout=2, socket_timeout=2)


async def lease():
    async with engine.begin() as db:
        return await rows(
            db,
            """WITH due AS (
            SELECT e.id,w.workflow_ref FROM workflow_events e JOIN workflow_runs w ON w.id=e.workflow_id
            WHERE e.delivery='pending' AND e.next_at <= now()
              AND w.status IN ('queued','running')
              AND NOT EXISTS (SELECT 1 FROM workflow_events prior WHERE prior.workflow_id=e.workflow_id
                   AND prior.delivery='pending' AND prior.seq<e.seq)
            ORDER BY e.next_at LIMIT 12 FOR UPDATE OF e SKIP LOCKED)
            UPDATE workflow_events e SET next_at=clock_timestamp()+interval '15 seconds',attempts=attempts+1
            FROM due WHERE e.id=due.id RETURNING e.*,due.workflow_ref""",
        )


async def current(db, e):
    w = await workflow(db, e["workflow_id"])
    row = await first(
        db,
        """SELECT id FROM workflow_events WHERE id=:id AND delivery='pending'
        AND attempts=:n FOR UPDATE""",
        id=e["id"],
        n=e["attempts"],
    )
    return w if row else None


async def deliver(e):
    metadata = {k: v for k, v in e["payload"].items() if k in ("agent", "has_segments")}
    try:
        cmd = await webhook.route(
            dict(
                event_id=str(e["id"]),
                workflow_id=str(e["workflow_id"]),
                seq=e["seq"],
                event=e["event_type"],
                workflow_ref=e["workflow_ref"],
                **metadata,
            )
        )
        async with engine.begin() as db:
            w = await current(db, e)
            if w:
                await apply_command(db, w, e, cmd)
                await query(
                    db, "UPDATE workflow_events SET delivery='sent',error=NULL WHERE id=:id", id=e["id"]
                )
    except Exception as exc:
        reason = f"Lỗi điều phối ({type(exc).__name__})"
        async with engine.begin() as db:
            w = await current(db, e)
            if not w:
                return
            dead = e["attempts"] >= 5
            await query(
                db,
                """UPDATE workflow_events SET error=:err,delivery=:status,
                next_at=clock_timestamp()+:delay*interval '1 second' WHERE id=:id""",
                id=e["id"],
                err=reason,
                status="dead" if dead else "pending",
                delay=2 ** min(e["attempts"], 5),
            )
            if dead:
                await state(db, w, "route")
            await emit(db, w, "route.failed", dict(error=reason, attempt=e["attempts"], stopped=dead))


async def enqueue(job):
    rid = job["id"]
    try:
        await redis.enqueue_job("execute", str(rid), _job_id=f"studio:{rid}", _expires=300)
    except Exception:
        if job["enqueue_count"] in (1, 3, 6):
            async with engine.begin() as db:
                w = await workflow(db, job["workflow_id"])
                await emit(db, w, "queue.unavailable", {"attempt": job["enqueue_count"]}, run=rid)


async def sweep():
    async with engine.begin() as db:
        expired = await rows(
            db,
            """SELECT id FROM agent_runs WHERE status='running'
            AND started_at<now()-:t*interval '1 second' LIMIT 30""",
            t=settings.run_timeout,
        )
        due = await rows(
            db,
            """WITH due AS (SELECT id FROM agent_runs
            WHERE status='queued' AND available_at<=now() ORDER BY available_at LIMIT 30 FOR UPDATE SKIP LOCKED)
            UPDATE agent_runs a SET enqueue_count=enqueue_count+1,
            available_at=clock_timestamp()+least(30,power(2,least(5,enqueue_count+1)))*interval '1 second'
            FROM due WHERE a.id=due.id RETURNING a.id,a.workflow_id,a.enqueue_count""",
        )
    for row in expired:
        await fail(row["id"], "Worker quá hạn", expired=True)
    for job in due:
        if job["enqueue_count"] > 6:
            async with engine.begin() as db:
                await workflow(db, job["workflow_id"])
                row = await first(
                    db,
                    """UPDATE agent_runs SET status='running',started_at=clock_timestamp()
                    WHERE id=:r AND status='queued' RETURNING id""",
                    r=job["id"],
                )
            if row:
                await fail(job["id"], "Hàng đợi không nhận tác vụ")
    await asyncio.gather(*(enqueue(job) for job in due if job["enqueue_count"] <= 6))


async def pump():
    while True:
        try:
            events = await lease()
            await asyncio.gather(*(deliver(e) for e in events))
            await sweep()
        except Exception as exc:
            log.warning("Dispatcher: %s", type(exc).__name__)
            await asyncio.sleep(2)
        await asyncio.sleep(0.35)
