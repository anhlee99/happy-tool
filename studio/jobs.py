"""Job creation, retries and worker leases. Never hold a DB lock during external I/O."""

from .config import settings
from .db import emit, engine, first, query, release, require, rows, state, workflow
from .storage import RUN, inputs


async def queue(db, w, agent, *, batch=None, original=None, retry=False, delay=0):
    if original:
        require(original["project_id"] == w["project_id"] and original["agent_key"] == agent)
        frozen = await rows(
            db,
            """SELECT segment_id,claim_id,version_id FROM run_inputs
            WHERE run_id=:r ORDER BY ordinal""",
            r=original["id"],
        )
        config = dict(original["config"])
        model = original["model_name"]
        rel = original["release_id"]
        if not retry:
            config.update(batch=str(batch), replay_of=str(original["id"]))
            if w["request_data"]["prompt"] == "latest":
                rel = await release(db, agent)
    else:
        frozen = await inputs(db, w, agent)
        mode = w["request_data"]["mode"]
        model = "fixture" if mode == "mock" else settings.llm_model or "unconfigured"
        config = dict(generation=w["generation"], batch=str(batch), mode=mode)
        rel = await release(db, agent)
    attempt = original["attempt"] + 1 if retry else 1
    step = (
        original["step_key"]
        if retry
        else agent
        if w["generation"] == 1
        else f"{agent}.{w['generation']}"
    )
    rid = (
        await query(
            db,
            """INSERT INTO agent_runs
        (workflow_id,project_id,step_key,release_id,attempt,model_name,config,available_at)
        VALUES(:w,:p,:step,:rel,:attempt,:model,:config,clock_timestamp()+:delay*interval '1 second')
        RETURNING id""",
            w=w["id"],
            p=w["project_id"],
            step=step,
            rel=rel,
            attempt=attempt,
            model=model,
            config=config,
            delay=delay,
        )
    ).scalar_one()
    for i, row in enumerate(frozen, 1):
        await query(
            db,
            """INSERT INTO run_inputs(project_id,run_id,ordinal,segment_id,claim_id,version_id)
            VALUES(:p,:r,:i,:s,:c,:v)""",
            p=w["project_id"],
            r=rid,
            i=i,
            s=row.get("segment_id"),
            c=row.get("claim_id"),
            v=row.get("version_id"),
        )
    await emit(db, w, "agent.queued", dict(agent=agent, attempt=attempt), run=rid)
    return rid


async def apply_command(db, w, event, cmd):
    require(w["status"] in ("queued", "running"))
    name = event["event_type"]
    if cmd.command == "dispatch":
        origin = None
        retry = name == "retry.requested"
        if retry or name == "replay.requested":
            origin = await first(db, RUN, id=event["agent_run_id"])
            require(origin and cmd.agents == [origin["agent_key"]])
            if retry:
                require(origin["status"] == "failed" and origin["workflow_id"] == w["id"])
            else:
                require(
                    w["workflow_ref"] == "replay/v1" and str(origin["id"]) == w["request_data"]["origin"]
                )
        else:
            require(w["workflow_ref"] == "produce/v1")
            # Validate provenance of commands, not a fallback routing engine.
            if set(cmd.agents) & {"script_writer", "article_writer"}:
                require(
                    set(cmd.agents) == {"article_writer", "script_writer"} and name == "outline.ready"
                )
            else:
                require(len(cmd.agents) == 1)
            if "analyst" in cmd.agents or "researcher" in cmd.agents:
                require(name in {"workflow.requested", "research.completed", "source.added"})
            if "reviewer" in cmd.agents:
                require(name == "writers.ready")
            if "scene_planner" in cmd.agents:
                require(name == "script.approved")
            if "outliner" in cmd.agents:
                require(name == "angle.approved")
            if "strategist" in cmd.agents:
                require(name == "analysis.completed")
        await state(db, w)
        for agent in cmd.agents:
            await queue(db, w, agent, batch=event["id"], original=origin, retry=retry)
    elif cmd.command.startswith("await_"):
        wait = cmd.command[6:]
        require(
            name
            == {"angle": "angles.ready", "script": "review.ready", "source": "source.required"}[wait]
        )
        await state(db, w, wait)
        await emit(db, w, "workflow.waiting", dict(waiting_for=wait))
    else:
        require(name == ("replay.ready" if w["workflow_ref"] == "replay/v1" else "storyboard.ready"))
        await state(db, w, done=True)
        await emit(db, w, "workflow.succeeded")


async def fail(rid, reason, *, expired=False):
    async with engine.begin() as db:
        run = await first(db, RUN, id=rid)
        if not run:
            return
        w = await workflow(db, run["workflow_id"])
        updated = await first(
            db,
            """UPDATE agent_runs SET status='failed',finished_at=clock_timestamp(),
            error_detail=:reason WHERE id=:r AND status='running'
            AND (NOT :expired OR started_at < clock_timestamp()-:timeout*interval '1 second')
            RETURNING id""",
            r=rid,
            reason=reason,
            expired=expired,
            timeout=settings.run_timeout,
        )
        if not updated:
            return
        await emit(db, w, "agent.failed", dict(agent=run["agent_key"], error=reason), run=rid)
        if await first(
            db,
            """SELECT id FROM workflow_events WHERE workflow_id=:w AND dedupe_key=:k""",
            w=w["id"],
            k="source:" + run["config"]["batch"],
        ):
            return
        if w["status"] == "running" and run["attempt"] < settings.max_attempts:
            await queue(db, w, run["agent_key"], original=run, retry=True, delay=2 ** run["attempt"])
        elif w["status"] == "running":
            await state(db, w, "retry")
            await emit(db, w, "workflow.waiting", {"waiting_for": "retry"})
