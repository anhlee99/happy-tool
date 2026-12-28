"""Persist inputs and editorial outputs using the database's provenance constraints."""

from .agents import SPECS
from .db import emit, first, query, require, rows, state

RUN = """SELECT r.*,a.agent_key,a.version AS prompt_version,a.prompt_text,w.brief_snapshot AS brief,
    w.workflow_ref FROM agent_runs r JOIN agent_releases a ON a.id=r.release_id
    JOIN workflow_runs w ON w.id=r.workflow_id WHERE r.id=:id"""


async def add_sources(db, w, sources, run=None):
    n = (
        await query(db, "SELECT count(*) FROM workflow_segments WHERE workflow_id=:w", w=w["id"])
    ).scalar_one()
    for src in sources:
        sid = (
            await query(
                db,
                """INSERT INTO sources(project_id,kind,title,uri,metadata,producer_run_id)
            VALUES (:p,:kind,:title,:uri,:metadata,:r) RETURNING id""",
                p=w["project_id"],
                r=run,
                **src.model_dump(exclude={"segments"}),
            )
        ).scalar_one()
        for i, segment in enumerate(src.segments, 1):
            n += 1
            await query(
                db,
                """WITH seg AS (INSERT INTO source_segments(project_id,source_id,ordinal,body,locator)
                VALUES(:p,:s,:i,:body,:locator) RETURNING id)
                INSERT INTO workflow_segments(workflow_id,project_id,segment_id,ordinal)
                SELECT :w,:p,id,:n FROM seg""",
                w=w["id"],
                p=w["project_id"],
                s=sid,
                i=i,
                n=n,
                **segment.model_dump(),
            )


async def inputs(db, w, agent):
    args = dict(w=w["id"], g=w["generation"])
    segments = await rows(
        db, "SELECT segment_id FROM workflow_segments WHERE workflow_id=:w ORDER BY ordinal", **args
    )
    claims = await rows(
        db,
        """SELECT c.id AS claim_id FROM claims c
        JOIN agent_runs r ON c.producer_run_id=r.id
        JOIN claim_evidence ce ON ce.claim_id=c.id
        JOIN workflow_segments s ON s.segment_id=ce.segment_id AND s.workflow_id=r.workflow_id
        WHERE r.workflow_id=:w AND (r.config->>'generation')::int=:g
        GROUP BY c.id ORDER BY min(s.ordinal), c.id""",
        **args,
    )
    versions = await rows(
        db,
        """SELECT h.kind,h.latest_id AS version_id,h.approved_id
        FROM artifact_heads h JOIN artifacts a ON a.id=h.artifact_id
        WHERE a.workflow_id=:w AND a.generation=:g AND (h.kind!='angle' OR h.latest_id=:angle)""",
        **args,
        angle=w["angle_id"],
    )
    heads = {v["kind"]: v for v in versions}
    if agent == "researcher":
        require(not segments)
        return []
    require(segments, "Cần đoạn nguồn.")
    if agent == "analyst":
        require(not claims)
        return segments
    require(claims, "Cần nhận định.")
    needed = {
        "strategist": ["research"],
        "outliner": ["angle"],
        "article_writer": ["angle", "outline"],
        "script_writer": ["angle", "outline"],
        "reviewer": ["angle", "script"],
        "scene_planner": ["angle", "script"],
    }[agent]
    if agent == "reviewer":
        require("article" in heads and not w["script_id"])
    out = segments + claims
    for kind in needed:
        v = heads.get(kind)
        require(v, "Thiếu phiên bản đầu vào.")
        if kind == "angle" or (kind == "script" and agent == "scene_planner"):
            require(v["approved_id"] and v["approved_id"] == w[kind + "_id"] == v["version_id"])
        out.append({"version_id": v["version_id"]})
    return out


async def context(db, run):
    args = {"id": run["id"]}
    segments = await rows(
        db,
        """SELECT ss.id,ss.body,ss.locator,s.title,s.uri FROM run_inputs i
        JOIN source_segments ss ON ss.id=i.segment_id JOIN sources s ON s.id=ss.source_id
        WHERE i.run_id=:id ORDER BY i.ordinal""",
        **args,
    )
    claims = await rows(
        db,
        """SELECT c.id,c.statement,c.kind,c.scope_note,
        jsonb_agg(jsonb_build_object('segment',si.ordinal,'stance',e.stance,'note',e.note)
          ORDER BY si.ordinal) AS evidence
        FROM run_inputs i JOIN claims c ON i.claim_id=c.id JOIN claim_evidence e ON e.claim_id=c.id
        JOIN run_inputs si ON si.run_id=i.run_id AND si.segment_id=e.segment_id
        WHERE i.run_id=:id GROUP BY c.id,i.ordinal ORDER BY i.ordinal""",
        **args,
    )
    versions = await rows(
        db,
        """SELECT a.kind,v.id,v.payload,v.version_no FROM run_inputs i
        JOIN artifact_versions v ON v.id=i.version_id JOIN artifacts a ON a.id=v.artifact_id
        WHERE i.run_id=:id ORDER BY i.ordinal""",
        **args,
    )
    numbers = {c["id"]: i for i, c in enumerate(claims, 1)}
    for v in versions:
        refs = {line["id"]: [] for line in v["payload"].get("lines", [])}
        for item in await rows(
            db, "SELECT * FROM version_claims WHERE version_id=:v ORDER BY block_key,claim_id", v=v["id"]
        ):
            refs.setdefault(item["block_key"], []).append(numbers[item["claim_id"]])
        v["references"] = {key: sorted(ids) for key, ids in refs.items()}
    return dict(
        brief=run["brief"],
        segments=segments,
        claims=claims,
        versions={v["kind"]: v for v in versions},
        draft_no=run["config"].get("draft_no", 1),
    )


async def write_version(db, w, run, kind, slug, title, payload, refs, claims, subject=None):
    args = dict(p=w["project_id"], w=w["id"], g=w["generation"], slug=slug, kind=kind, title=title)
    artifact = await first(
        db,
        """INSERT INTO artifacts(project_id,workflow_id,generation,kind,slug,title)
        VALUES(:p,:w,:g,:kind,:slug,:title) ON CONFLICT(project_id,slug) DO NOTHING RETURNING id""",
        **args,
    )
    if not artifact:
        args["slug"] = f"{slug}-{w['id']}-{w['generation']}"
        artifact = await first(
            db,
            """INSERT INTO artifacts(project_id,workflow_id,generation,kind,slug,title)
            VALUES(:p,:w,:g,:kind,:slug,:title) RETURNING id""",
            **args,
        )
    version = await first(
        db,
        """INSERT INTO artifact_versions
        (project_id,artifact_id,version_no,subject_version_id,author_kind,producer_run_id,payload)
        VALUES(:p,:a,1,:subject,'agent',:r,:payload) RETURNING id""",
        **args,
        a=artifact["id"],
        subject=subject,
        r=run["id"],
        payload=payload,
    )
    for block, indices in refs.items():
        for index in indices:
            await query(
                db,
                """INSERT INTO version_claims(project_id,version_id,block_key,claim_id)
                VALUES(:p,:v,:b,:c)""",
                p=args["p"],
                v=version["id"],
                b=block,
                c=claims[index - 1],
            )


async def save(db, w, run, ctx, result):
    rid, agent = run["id"], run["agent_key"]
    await emit(db, w, "agent.succeeded", {"agent": agent}, run=rid)
    if w["workflow_ref"] == "replay/v1":
        await emit(db, w, "replay.ready", run=rid, route=True)
        return
    if result.status == "needs_source":
        # Both writers can request more evidence. One batch has one human gate.
        if w["waiting_for"] == "retry":
            await state(db, w)
        await emit(
            db,
            w,
            "source.required",
            {"questions": result.questions},
            run=rid,
            route=True,
            key="source:" + run["config"]["batch"],
        )
        return
    payload = result.payload.model_dump()
    refs = result.references
    claims = [c["id"] for c in ctx["claims"]]
    if agent == "researcher":
        await add_sources(db, w, result.payload.sources, rid)
    elif agent == "analyst":
        for claim in result.claims:
            cid = (
                await query(
                    db,
                    """INSERT INTO claims(project_id,producer_run_id,statement,kind,scope_note)
                VALUES (:p,:r,:statement,:kind,:scope_note) RETURNING id""",
                    p=w["project_id"],
                    r=rid,
                    **claim.model_dump(exclude={"evidence"}),
                )
            ).scalar_one()
            claims.append(cid)
            for e in claim.evidence:
                await query(
                    db,
                    """INSERT INTO claim_evidence(project_id,claim_id,segment_id,stance,note)
                    VALUES(:p,:c,:s,:stance,:note)""",
                    p=w["project_id"],
                    c=cid,
                    s=ctx["segments"][e.segment - 1]["id"],
                    stance=e.stance,
                    note=e.note,
                )
    if agent == "strategist":
        for key, item in zip("ABC", payload["angles"], strict=True):
            await write_version(
                db, w, run, "angle", "angle-" + key, key, item, {"question": refs[key]}, claims
            )
    elif agent != "researcher":
        kind = SPECS[agent][0]
        subject = ctx["versions"]["script"]["id"] if kind in ("review", "storyboard") else None
        await write_version(db, w, run, kind, kind, result.title or kind, payload, refs, claims, subject)
    if agent == "reviewer" and payload["verdict"] == "needs_source":
        await emit(
            db,
            w,
            "source.required",
            {"questions": [x["message"] for x in payload["issues"]]},
            run=rid,
            route=True,
        )
        return
    if agent in ("article_writer", "script_writer"):
        # The workflow lock serializes the two commits. Both writers share one dispatch ID.
        writers = await rows(
            db,
            """SELECT DISTINCT ON (step_key) status, output->>'status' AS outcome
            FROM agent_runs WHERE workflow_id=:w AND config->>'batch'=:batch
            ORDER BY step_key,attempt DESC""",
            w=w["id"],
            batch=run["config"]["batch"],
        )
        if len(writers) == 2 and all(r["outcome"] == "ok" for r in writers):
            await emit(
                db, w, "writers.ready", run=rid, route=True, key="writers:" + run["config"]["batch"]
            )
        elif any(r["status"] == "failed" for r in writers) and w["status"] == "running":
            await state(db, w, "retry")
            await emit(db, w, "workflow.waiting", {"waiting_for": "retry"})
        return
    event = dict(
        researcher="research.completed",
        analyst="analysis.completed",
        strategist="angles.ready",
        outliner="outline.ready",
        reviewer="review.ready",
        scene_planner="storyboard.ready",
    )[agent]
    await emit(db, w, event, run=rid, route=True)
