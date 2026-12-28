"""Bounded input adapters. Resolve and pin a public address on every HTTP hop."""

import asyncio
import base64
import ipaddress
import json
import re
import socket
import sys
from typing import Literal

import httpx
from bs4 import BeautifulSoup
from fastapi import HTTPException
from pydantic import Field

from .agents import Segment, Source
from .config import settings
from .contracts import Payload, Text

LIMIT = 5_000_000


class SourceInput(Payload):
    kind: Literal["note", "text", "blog", "paper", "youtube", "transcript"] = "note"
    title: Text = "Tài liệu"
    content: str = Field(default="", max_length=100000)
    url: str = Field(default="", max_length=2048)
    pdf_base64: str = Field(default="", max_length=6_700_000)


def public(ip):
    addr = ipaddress.ip_address(ip)
    return (
        addr.is_global
        and not addr.is_multicast
        and not addr.is_reserved
        and not getattr(addr, "ipv4_mapped", None)
        and not getattr(addr, "sixtofour", None)
        and not getattr(addr, "teredo", None)
        and not ip.startswith(("64:ff9b:", "64:ff9b:1:"))
    )


async def resolve(url):
    if (
        url.scheme not in ("http", "https")
        or url.port is not None
        or url.userinfo
        or not url.host
        or "%" in url.host
    ):
        raise ValueError()
    addresses = await asyncio.get_running_loop().getaddrinfo(
        url.host, 443 if url.scheme == "https" else 80, type=socket.SOCK_STREAM
    )
    ips = [r[4][0] for r in addresses]
    if not ips or not all(public(ip) for ip in ips):
        raise ValueError()
    return ips[0]


async def read_limited(res, limit=LIMIT):
    res.raise_for_status()
    if (
        res.headers.get("content-encoding", "identity") != "identity"
        or int(res.headers.get("content-length", 0)) > limit
    ):
        raise ValueError()
    buf = bytearray()
    async for chunk in res.aiter_raw():
        if len(buf) + len(chunk) > limit:
            raise ValueError()
        buf.extend(chunk)
    return bytes(buf)


async def fetch(raw):
    url = httpx.URL(raw)
    for _ in range(4):
        ip = await resolve(url)
        # No pool reuse between hosts, even when they resolve to the same IP.
        async with httpx.AsyncClient(timeout=6, trust_env=False, follow_redirects=False) as client:
            async with client.stream(
                "GET",
                url.copy_with(host=ip),
                headers={"Host": url.netloc.decode(), "Accept-Encoding": "identity"},
                extensions={"sni_hostname": url.raw_host.decode()},
            ) as res:
                if res.is_redirect:
                    url = url.join(res.headers["location"])
                    continue
                return await read_limited(res), str(url)
    raise ValueError()


def chunks(parts):
    segments = []
    size = 0
    for locator, raw in parts:
        body = raw.strip()
        if not body:
            continue
        size += len(body)
        if size > 100000 or "\x00" in body:
            raise ValueError()
        for start in range(0, len(body), 4000):
            segments.append(
                Segment(body=body[start : start + 4000], locator={**locator, "offset": start})
            )
        if len(segments) > 200:
            raise ValueError()
    return segments


def transcript(text):
    matches = list(re.finditer(r"(?m)^\s*\[?((?:\d{1,2}:)?\d{1,2}:[0-5]\d(?:[.,]\d{1,3})?)\]?\s*", text))
    if not matches:
        raise HTTPException(422, "Cần mốc thời gian, ví dụ [00:12] Lời thoại.")
    for i, m in enumerate(matches):
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        yield {"timestamp": m[1]}, text[m.end() : end]


async def youtube(url):
    target = httpx.URL(url)
    if (
        target.scheme != "https"
        or target.host not in {"www.youtube.com", "m.youtube.com", "youtube.com", "youtu.be"}
        or target.userinfo
    ):
        raise ValueError()
    if not settings.transcript_endpoint:
        raise HTTPException(422, "Chưa có nhà cung cấp YouTube. Hãy dán transcript có timestamp.")
    headers = {"Accept-Encoding": "identity"}
    token = settings.transcript_token.get_secret_value()
    if token:
        headers["Authorization"] = "Bearer " + token
    async with httpx.AsyncClient(timeout=8, trust_env=False) as client:
        async with client.stream(
            "POST", settings.transcript_endpoint, json={"url": url}, headers=headers
        ) as res:
            if res.status_code in (401, 403, 404):
                raise HTTPException(422, "Không có quyền đọc video. Hãy dán transcript có timestamp.")
            return json.loads(await read_limited(res, 400000))["transcript"]


async def pdf_pages(raw):
    if len(raw) > LIMIT or not raw.startswith(b"%PDF-"):
        raise ValueError()
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-m",
        "studio.pdf_extract",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        env={"PYTHONDONTWRITEBYTECODE": "1"},
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(raw), timeout=9)
        return json.loads(out)
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()


def blog(data):
    soup = BeautifulSoup(data, "html.parser")
    for node in soup(["script", "style", "nav", "footer", "noscript", "iframe"]):
        node.decompose()
    main = soup.find("article") or soup.find("main") or soup
    parts = [
        (dict(paragraph=i), p.get_text(" ", strip=True)) for i, p in enumerate(main.find_all("p"), 1)
    ]
    return chunks(parts or [({"section": "body"}, main.get_text(" ", strip=True))])


async def adapt(item):
    kind, uri = item.kind, None
    if kind == "blog":
        data, uri = await fetch(item.url)
        segments = await asyncio.to_thread(blog, data)
    elif kind == "paper":
        if item.pdf_base64:
            data = base64.b64decode(item.pdf_base64, validate=True)
        else:
            data, uri = await fetch(item.url)
        pages = await pdf_pages(data)
        segments = chunks(({"page": i}, p) for i, p in enumerate(pages, 1))
    elif kind in ("youtube", "transcript"):
        if kind == "youtube" and item.url:
            target = httpx.URL(item.url)
            if (
                target.scheme != "https"
                or target.userinfo
                or target.host not in {"www.youtube.com", "m.youtube.com", "youtube.com", "youtu.be"}
            ):
                raise ValueError()
            uri = item.url
        kind = "youtube"
        segments = chunks(transcript(item.content or await youtube(item.url)))
    else:
        kind = "note"
        segments = chunks(({"line": i}, p) for i, p in enumerate(item.content.splitlines(), 1))
    return Source(title=item.title, uri=uri, kind=kind, segments=segments)


async def normalize(items):
    try:
        async with asyncio.timeout(25):
            result = [await adapt(item) for item in items]
            if sum(len(s.body) for src in result for s in src.segments) > 100000:
                raise ValueError()
            return result
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            422, "Nguồn trống, bị chặn, quá hạn hoặc vượt giới hạn. Hãy dán văn bản."
        ) from None
