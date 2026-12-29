"""Lớp HTTP. Chạy: uvicorn studio.api:app --host 127.0.0.1 --port 8000"""

import os
from contextlib import asynccontextmanager
from typing import Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, Request, Response
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from . import config, db, runner, service, store

STATIC = config.ROOT / "studio" / "static"
ALLOWED_HOSTS = [
    host.strip()
    for host in (os.environ.get("ALLOWED_HOSTS") or "localhost,127.0.0.1").split(",")
    if host.strip()
]


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init()
    with db.tx() as con:
        store.recover_running(con, "Máy chủ khởi động lại khi agent đang chạy. Hãy thử lại.")
    yield
    await runner.shutdown()


app = FastAPI(title="Happy Studio", lifespan=lifespan)
# Chặn tấn công DNS rebinding vào máy chủ chạy cục bộ. "testserver" là tên dùng trong test.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=[*ALLOWED_HOSTS, "testserver"])
app.mount("/static", StaticFiles(directory=str(STATIC)), name="static")


@app.middleware("http")
async def same_origin(request: Request, call_next):
    """Từ chối yêu cầu ghi dữ liệu gửi từ trang web khác (CSRF)."""
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("origin")
        if origin and urlsplit(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "Origin không hợp lệ."}, status_code=403)
    return await call_next(request)


@app.exception_handler(service.NotFound)
async def not_found(request: Request, exc: service.NotFound):
    return JSONResponse({"detail": str(exc)}, status_code=404)


@app.exception_handler(service.Conflict)
async def conflict(request: Request, exc: service.Conflict):
    return JSONResponse({"detail": str(exc)}, status_code=409)


@app.exception_handler(service.Invalid)
async def invalid(request: Request, exc: service.Invalid):
    return JSONResponse({"detail": str(exc)}, status_code=422)


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NewSession(Payload):
    request: str = Field(min_length=1, max_length=20_000)
    topic: str = Field("", max_length=120)
    style_ids: list[str] = Field(default_factory=list, max_length=len(store.KINDS))
    materials: str = Field("", max_length=200_000)


class Action(Payload):
    """Một hành động của người dùng. Các trường cần có tùy theo `type`:

    - message: text
    - choose_angle: index (bắt đầu từ 1), note (tùy chọn)
    - set_styles: style_ids
    - retry, stop: không cần trường nào
    - accept: rating (1–5, tùy chọn), comment (tùy chọn)
    - edit_draft: content, title và base_version (tùy chọn)
    """

    type: Literal["message", "choose_angle", "set_styles", "retry", "stop", "accept", "edit_draft"]
    text: str | None = Field(None, max_length=20_000)
    index: int | None = Field(None, ge=1)
    note: str = Field("", max_length=2_000)
    style_ids: list[str] | None = Field(None, max_length=len(store.KINDS))
    rating: int | None = Field(None, ge=1, le=5)
    comment: str = Field("", max_length=2_000)
    content: str | None = Field(None, max_length=200_000)
    base_version: int | None = Field(None, ge=1)
    title: str | None = Field(None, max_length=300)


class NewStyle(Payload):
    name: str = Field(min_length=1, max_length=80)
    kind: Literal["format", "outline", "voice", "visual", "pacing"]
    body: str = Field(min_length=1, max_length=20_000)
    description: str = Field("", max_length=300)


class NewLesson(Payload):
    content: str = Field(min_length=1, max_length=500)


@app.get("/", include_in_schema=False)
async def index():
    return FileResponse(
        STATIC / "index.html",
        headers={
            "Content-Security-Policy": (
                "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
            ),
            "Cache-Control": "no-cache",
        },
    )


@app.get("/health")
async def health():
    return {"ok": True, "provider": config.settings.provider}


# ---------- Phiên ----------


@app.post("/v1/sessions", status_code=201)
async def create_session(body: NewSession):
    return await service.create_session(body.request, body.topic, body.style_ids, body.materials)


@app.get("/v1/sessions")
async def list_sessions():
    return service.list_sessions()


@app.get("/v1/sessions/{session_id}")
async def get_session(session_id: str):
    return service.state(session_id)


@app.post("/v1/sessions/{session_id}/actions")
async def act(session_id: str, body: Action):
    return await service.act(session_id, body.type, body.model_dump(exclude={"type"}))


@app.get("/v1/sessions/{session_id}/drafts/{version}")
async def get_draft(session_id: str, version: int):
    return service.get_draft(session_id, version)


@app.get("/v1/sessions/{session_id}/calls")
async def list_calls(session_id: str):
    return service.list_calls(session_id)


# ---------- Style ----------


@app.get("/v1/styles")
async def list_styles(kind: str | None = None):
    return service.list_styles(kind)


@app.post("/v1/styles", status_code=201)
async def save_style(body: NewStyle):
    return service.save_style(body.name, body.kind, body.body, body.description)


@app.get("/v1/styles/{style_id}")
async def get_style(style_id: str):
    return service.get_style(style_id)


@app.delete("/v1/styles/{style_id}", status_code=204)
async def archive_style(style_id: str):
    service.archive_style(style_id)
    return Response(status_code=204)


# ---------- Chủ đề và bài học ----------


@app.get("/v1/topics")
async def list_topics():
    return service.list_topics()


@app.get("/v1/topics/{topic_id}")
async def get_topic(topic_id: str):
    return service.get_topic(topic_id)


@app.post("/v1/topics/{topic_id}/lessons", status_code=201)
async def add_lesson(topic_id: str, body: NewLesson):
    return service.add_lesson(topic_id, body.content)


@app.delete("/v1/lessons/{lesson_id}", status_code=204)
async def remove_lesson(lesson_id: int):
    service.remove_lesson(lesson_id)
    return Response(status_code=204)
