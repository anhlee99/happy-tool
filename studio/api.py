import asyncio
import json
from contextlib import asynccontextmanager, suppress
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import dispatcher, webhook
from .config import ROOT, settings
from .contracts import Payload, ScriptV1, Text, validate_version
from .db import emit, engine, first, query, require, rows, sequence, state, workflow
from .sources import SourceInput, normalize
from .storage import RUN, add_sources, context


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(dispatcher.pump())
    yield
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    await dispatcher.redis.aclose()
    await engine.dispose()


app = FastAPI(title="Content Studio", version="1.0", lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "api", "testserver"])
static = ROOT / "studio/static"
app.mount("/static", StaticFiles(directory=static), name="static")
Key = Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=150, pattern=r"^\S+$")]


class Project(Payload):
    title: Text | None = None
    brief: dict = Field(default_factory=dict)
    project_id: UUID | None = Field(default=None, strict=False)


class Start(Payload):
    topic: Text = Field(max_length=500)
    audience: Text = Field(default="Người xem phổ thông", max_length=300)
    target_seconds: int = Field(default=45, ge=10, le=300)
    sources: list[SourceInput] = Field(default_factory=list, max_length=8)


class Approval(Payload):
    version_id: UUID = Field(strict=False)
    expected_seq: int = Field(ge=1)


class Edit(Payload):
    parent_no: int = Field(ge=1)
    payload: ScriptV1
    change_note: str = Field(default="", max_length=500)


class Supplement(Payload):
    expected_seq: int
    sources: list[SourceInput] = Field(min_length=1, max_length=8)


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse(
        {"detail": "Dữ liệu không hợp lệ.", "fields": [e["loc"] for e in exc.errors()]}, 422
    )


@app.middleware("http")
async def limit(request: Request, call_next):
    if request.method == "POST":
        if request.headers.get("origin") not in (None, "http://localhost:8000", "http://127.0.0.1:8000"):
            return JSONResponse({"detail": "Origin không hợp lệ."}, 403)
        length = request.headers.get("content-length", "")
        if not length.isdigit() or int(length) > 8_000_000:
            return JSONResponse({"detail": "Yêu cầu vượt giới hạn hoặc thiếu kích thước."}, 413)
    return await call_next(request)


@app.get("/studio", include_in_schema=False)
@app.get("/", include_in_schema=False)
async def studio():
    return FileResponse(
        static / "index.html",
        headers={
            "Content-Security-Policy": "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        },
    )


@app.get("/health/live")
async def health():
    return {"ok": True, "mode": settings.ai_mode}


@app.get("/health/ready")
async def ready():
    try:
        async with engine.begin() as db:
            await query(db, "SELECT seq FROM workflow_events LIMIT 1")
        if not await dispatcher.redis.get("arq:queue:health-check"):
            raise RuntimeError()
        await webhook.check()
    except Exception:
        raise HTTPException(503, "Hãy kiểm tra PostgreSQL, worker, Redis và webhook n8n.")
    return await health()


@app.post("/v1/projects")
async def create_project(body: Project):
    async with engine.begin() as db:
        if body.project_id:
            project = await first(db, "SELECT * FROM projects WHERE id=:p", p=body.project_id)
            require(project, "Không có dự án.", 404)
            return project
        require(body.title, "Hãy nhập tên dự án.", 422)
        return await first(
            db, "INSERT INTO projects(title,brief) VALUES(:t,:b) RETURNING *", t=body.title, b=body.brief
        )


def accepted(wid):
    return dict(workflow_id=str(wid), status_url=f"/v1/workflows/{wid}")


async def existing(db, p, key, body):
    row = await first(
        db,
        "SELECT id,request_data FROM workflow_runs WHERE project_id=:p AND request_key=:k",
        p=p,
        k=key,
    )
    if row:
        require(row["request_data"].get("request") == body, "Khóa đã dùng cho yêu cầu khác.")
        return accepted(row["id"])


@app.post("/v1/projects/{pid}/workflows", status_code=202)
async def start(pid: UUID, body: Start, key: Key):
    data = body.model_dump()
    async with engine.begin() as db:
        require(await first(db, "SELECT id FROM projects WHERE id=:p", p=pid), "Không có dự án.", 404)
        prior = await existing(db, pid, key, data)
        if prior:
            return prior
    sources = await normalize(body.sources)
    async with engine.begin() as db:
        project = await first(db, "SELECT * FROM projects WHERE id=:p FOR UPDATE", p=pid)
        prior = await existing(db, pid, key, data)
        if prior:
            return prior
        brief = {
            **project["brief"],
            **body.model_dump(exclude={"sources"}),
            "language": "vi",
            "formats": ["article", "short"],
        }
        w = await first(
            db,
            """INSERT INTO workflow_runs(project_id,request_key,workflow_ref,request_data,brief_snapshot)
              VALUES(:p,:k,'produce/v1',:data,:brief) RETURNING *""",
            p=pid,
            k=key,
            data={"request": data, "mode": settings.ai_mode},
            brief=brief,
        )
        await add_sources(db, w, sources)
        await emit(db, w, "workflow.requested", {"has_segments": bool(sources)}, route=True)
        return accepted(w["id"])


@app.get("/v1/workflows")
async def history():
    async with engine.begin() as db:
        return await rows(
            db,
            """SELECT id,created_at,brief_snapshot->>'topic' AS topic,status,waiting_for
            FROM workflow_runs WHERE workflow_ref='produce/v1' ORDER BY created_at DESC LIMIT 50""",
        )


async def get_events(db, wid, after):
    return await rows(
        db,
        """SELECT seq,event_type,payload,created_at,agent_run_id FROM workflow_events
        WHERE workflow_id=:w AND seq>:after ORDER BY seq LIMIT 200""",
        w=wid,
        after=after,
    )


@app.get("/v1/workflows/{wid}/events")
async def stream(
    wid: UUID, request: Request, last_event_id: Annotated[int, Header(ge=0)] = 0, after: int = 0
):
    async with engine.begin() as db:
        await workflow(db, wid, False)

    async def feed():
        cursor = max(after, last_event_id)
        ticks = 0
        while not await request.is_disconnected():
            async with engine.begin() as db:
                events = await get_events(db, wid, cursor)
            for event in events:
                cursor = event["seq"]
                yield f"id: {cursor}\ndata: {json.dumps(event, default=str, ensure_ascii=False)}\n\n"
            if ticks % 25 == 0:
                yield ": heartbeat\n\n"
            ticks += 1
            await asyncio.sleep(0.5 if len(events) < 200 else 0)

    return StreamingResponse(
        feed(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/v1/workflows/{wid}")
async def status(wid: UUID):
    async with engine.begin() as db:
        await query(db, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        w = await workflow(db, wid, False)
        data = w.pop("request_data")
        w["mode"] = data.get("mode")
        w["seq"] = await sequence(db, wid)
        w["runs"] = await rows(
            db,
            """SELECT r.*,a.agent_key,a.version AS prompt_version,
            extract(epoch FROM (finished_at-started_at))*1000 AS elapsed_ms
            FROM agent_runs r JOIN agent_releases a ON r.release_id=a.id
            WHERE workflow_id=:w ORDER BY r.created_at,r.step_key""",
            w=wid,
        )
        w["artifacts"] = await rows(
            db,
            """SELECT h.*,v.payload,v.subject_version_id,v.author_kind
            FROM artifact_heads h JOIN artifact_versions v ON h.latest_id=v.id
            JOIN artifacts a ON a.id=h.artifact_id WHERE a.workflow_id=:w AND a.generation=:g
            ORDER BY a.created_at,h.title""",
            w=wid,
            g=w["generation"],
        )
        w["segments"] = await rows(
            db,
            """SELECT s.id AS source_id,s.title,s.uri,ss.body,ss.locator,ss.id
            FROM workflow_segments x JOIN source_segments ss ON x.segment_id=ss.id
            JOIN sources s ON ss.source_id=s.id WHERE x.workflow_id=:w ORDER BY x.ordinal""",
            w=wid,
        )
        w["claim_count"] = (
            await query(
                db,
                """SELECT count(*) FROM claims c JOIN agent_runs r
            ON c.producer_run_id=r.id WHERE r.workflow_id=:w""",
                w=wid,
            )
        ).scalar_one()
        w["events"] = await get_events(db, wid, max(0, w["seq"] - 200))
        if w["script_id"]:
            w["approved_script"] = await first(
                db, "SELECT id,version_no,payload FROM artifact_versions WHERE id=:id", id=w["script_id"]
            )
        return w


async def approve(wid, body, key, kind):
    async with engine.begin() as db:
        w = await workflow(db, wid)
        request = dict(kind=kind, **body.model_dump(mode="json"))
        old = await first(
            db, "SELECT * FROM approvals WHERE workflow_id=:w AND request_key=:k", w=wid, k=key
        )
        if old:
            require(old["request"] == request, "Khóa duyệt đã dùng cho dữ liệu khác.")
            return old["response"]
        require(
            w["waiting_for"] == kind
            and w["status"] == "waiting_review"
            and await sequence(db, wid) == body.expected_seq
        )
        row = await first(
            db,
            """UPDATE artifacts a SET approved_version_no=h.latest_no,approved_at=clock_timestamp()
            FROM artifact_heads h WHERE h.artifact_id=a.id AND h.latest_id=:v AND a.kind=:kind AND
            a.workflow_id=:w AND a.project_id=:p AND a.generation=:g RETURNING a.id""",
            v=body.version_id,
            kind=kind,
            w=wid,
            p=w["project_id"],
            g=w["generation"],
        )
        require(row, "Sai phiên bản, loại nội dung hoặc quy trình.")
        await query(db, f"UPDATE workflow_runs SET {kind}_id=:v WHERE id=:w", w=wid, v=body.version_id)
        await state(db, w)
        event = await emit(db, w, kind + ".approved", {"version_id": str(body.version_id)}, route=True)
        response = dict(**accepted(wid), seq=event["seq"])
        await query(
            db,
            "INSERT INTO approvals VALUES (:w,:k,:req,:resp)",
            w=wid,
            k=key,
            req=request,
            resp=response,
        )
        return response


@app.post("/v1/workflows/{wid}/approve-angle", status_code=202)
async def approve_angle(wid: UUID, body: Approval, key: Key):
    return await approve(wid, body, key, "angle")


@app.post("/v1/workflows/{wid}/approve-script", status_code=202)
async def approve_script(wid: UUID, body: Approval, key: Key):
    return await approve(wid, body, key, "script")


@app.post("/v1/workflows/{wid}/sources", status_code=202)
async def supplement(wid: UUID, body: Supplement):
    async with engine.begin() as db:
        require((await workflow(db, wid, False))["waiting_for"] == "source")
    sources = await normalize(body.sources)
    async with engine.begin() as db:
        w = await workflow(db, wid)
        require(w["waiting_for"] == "source" and body.expected_seq == await sequence(db, wid))
        require(
            not await first(
                db,
                "SELECT id FROM agent_runs WHERE workflow_id=:w AND status IN ('queued','running')",
                w=wid,
            ),
            "Đợi bước song song kết thúc.",
        )
        await add_sources(db, w, sources)
        await query(
            db,
            "UPDATE workflow_runs SET generation=generation+1,angle_id=NULL,script_id=NULL WHERE id=:w",
            w=wid,
        )
        await state(db, w)
        await emit(db, w, "source.added", route=True)
        return accepted(wid)


@app.get("/v1/artifacts/{aid}/versions")
async def versions(aid: UUID):
    async with engine.begin() as db:
        return await rows(
            db, "SELECT * FROM artifact_versions WHERE artifact_id=:a ORDER BY version_no", a=aid
        )


@app.post("/v1/artifacts/{aid}/versions", status_code=201)
async def edit(aid: UUID, body: Edit):
    async with engine.begin() as db:
        a = await first(db, "SELECT * FROM artifacts WHERE id=:a AND kind='script'", a=aid)
        require(a and a["workflow_id"], "Cần chọn kịch bản.", 404)
        w = await workflow(db, a["workflow_id"])
        require(
            (w["waiting_for"] == "script" or w["status"] == "succeeded")
            and a["generation"] == w["generation"]
        )
        old = await first(
            db,
            "SELECT * FROM artifact_versions WHERE artifact_id=:a ORDER BY version_no DESC LIMIT 1",
            a=aid,
        )
        require(old["version_no"] == body.parent_no)
        payload = body.payload.model_dump()
        require(
            [line.id for line in body.payload.lines] == [x["id"] for x in old["payload"]["lines"]],
            "Phải giữ nguyên mã và thứ tự lời thoại.",
            422,
        )
        validate_version("script", 1, payload)
        v = await first(
            db,
            """INSERT INTO artifact_versions(project_id,artifact_id,version_no,parent_no,
            author_kind,payload,change_note) VALUES(:p,:a,:n,:parent,'human',:payload,:note) RETURNING *""",
            p=w["project_id"],
            a=aid,
            n=body.parent_no + 1,
            parent=body.parent_no,
            payload=payload,
            note=body.change_note,
        )
        await query(
            db,
            """INSERT INTO version_claims SELECT project_id,:new,block_key,claim_id
            FROM version_claims WHERE version_id=:old""",
            new=v["id"],
            old=old["id"],
        )
        await emit(db, w, "script.edited", dict(version_id=str(v["id"]), version_no=v["version_no"]))
        return v


@app.get("/v1/versions/{vid}/evidence")
async def evidence(vid: UUID, block_key: str):
    async with engine.begin() as db:
        return await rows(
            db, "SELECT * FROM block_evidence WHERE version_id=:v AND block_key=:b", v=vid, b=block_key
        )


@app.get("/v1/agent-runs/{rid}")
async def detail(rid: UUID):
    async with engine.begin() as db:
        run = await first(db, RUN, id=rid)
        require(run, "Không có lần chạy.", 404)
        run["inputs"] = await context(db, run)
        return run


@app.post("/v1/workflows/{wid}/redeliver", status_code=202)
async def redeliver(wid: UUID):
    async with engine.begin() as db:
        w = await workflow(db, wid)
        require(w["waiting_for"] == "route")
        await query(
            db,
            "UPDATE workflow_events SET delivery='pending',attempts=0,next_at=now() WHERE workflow_id=:w AND delivery='dead'",
            w=wid,
        )
        await state(db, w)
        await emit(db, w, "route.resumed")
        return accepted(wid)


class Replay(Payload):
    prompt: Literal["original", "latest"] = "latest"


@app.post("/v1/agent-runs/{rid}/replay", status_code=202)
async def replay(rid: UUID, body: Replay):
    async with engine.begin() as db:
        run = await first(db, RUN, id=rid)
        require(run and run["status"] in ("succeeded", "failed"), "Cần một lượt đã kết thúc.")
        require(run["config"]["mode"] == settings.ai_mode, "Hãy chọn AI_MODE giống lượt gốc.")
        data = dict(origin=str(rid), mode=run["config"]["mode"], prompt=body.prompt)
        w = await first(
            db,
            """INSERT INTO workflow_runs(project_id,request_key,workflow_ref,request_data,brief_snapshot)
            VALUES(:p,:key,'replay/v1',:data,:brief) RETURNING *""",
            p=run["project_id"],
            key=f"replay-{uuid4()}",
            data=data,
            brief=run["brief"],
        )
        await emit(db, w, "replay.requested", dict(agent=run["agent_key"]), route=True, run=rid)
        return accepted(w["id"])


@app.post("/v1/agent-runs/{rid}/retry", status_code=202)
async def retry(rid: UUID):
    async with engine.begin() as db:
        run = await first(db, RUN, id=rid)
        require(run and run["status"] == "failed", "Chỉ thử lại lượt lỗi.")
        w = await workflow(db, run["workflow_id"])
        require(
            w["waiting_for"] == "retry"
            and (w["workflow_ref"] == "replay/v1" or run["config"]["generation"] == w["generation"])
        )
        require(
            not await first(
                db,
                """SELECT id FROM agent_runs WHERE workflow_id=:w
            AND step_key=:step AND attempt>:attempt""",
                w=w["id"],
                step=run["step_key"],
                attempt=run["attempt"],
            )
        )
        await state(db, w)
        await emit(db, w, "retry.requested", dict(agent=run["agent_key"]), run=rid, route=True)
        return accepted(w["id"])
