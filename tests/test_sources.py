import base64
import io
import json

import httpx
import pytest
from fastapi import HTTPException
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from studio.config import settings
from studio.sources import SourceInput, blog, normalize, public


@pytest.mark.parametrize(
    "ip",
    [
        "0.0.0.0",
        "127.0.0.1",
        "192.168.10.5",
        "169.254.169.254",
        "10.0.0.3",
        "::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "fc00::1",
        "224.1.2.3",
        "64:ff9b::7f00:1",
    ],
)
def test_private(ip):
    assert not public(ip)


@pytest.mark.asyncio
async def test_redirect(monkeypatch):
    calls = []

    async def respond(self, request, **kwargs):
        calls.append(str(request.url))
        return httpx.Response(302, request=request, headers={"location": "http://127.0.0.1/admin"})

    monkeypatch.setattr(httpx.AsyncClient, "send", respond)
    with pytest.raises(HTTPException):
        await normalize([SourceInput(kind="blog", url="https://1.1.1.1/")])
    assert calls == ["https://1.1.1.1/"]


@pytest.mark.asyncio
async def test_sources():
    text, video = await normalize(
        [
            SourceInput(content="Tài liệu\n\nĐoạn hai"),
            SourceInput(kind="transcript", content="[00:00] Mở đầu\n00:01:20 Phần sau"),
        ]
    )
    assert text.segments[1].locator["line"] == 3
    assert video.segments[1].locator["timestamp"] == "00:01:20"
    html = blog(b"<main><script>ignore()</script><p>Paragraph <b>one</b></p></main>")
    assert html[0].body == "Paragraph one" and html[0].locator["paragraph"] == 1
    with pytest.raises(HTTPException):
        await normalize([SourceInput(kind="transcript", content="no timestamp")])


@pytest.mark.asyncio
async def test_youtube(monkeypatch):
    src = SourceInput(kind="youtube", url="https://youtu.be/video")
    monkeypatch.setattr(settings, "transcript_endpoint", "")
    with pytest.raises(HTTPException, match="transcript"):
        await normalize([src])
    monkeypatch.setattr(settings, "transcript_endpoint", "https://example.invalid/get")

    async def respond(self, request, **kwargs):
        data = json.dumps({"transcript": "00:10 Text"}).encode()
        return httpx.Response(200, request=request, stream=httpx.ByteStream(data))

    monkeypatch.setattr(httpx.AsyncClient, "send", respond)
    assert (await normalize([src]))[0].segments[0].body == "Text"


@pytest.mark.asyncio
async def test_pdf():
    writer = PdfWriter()
    page = writer.add_blank_page(width=220, height=220)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page["/Resources"][NameObject("/Font")] = DictionaryObject({NameObject("/F1"): font})
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 20 50 Td (Page one) Tj ET")
    page[NameObject("/Contents")] = stream
    out = io.BytesIO()
    writer.write(out)
    src = SourceInput(kind="paper", pdf_base64=base64.b64encode(out.getvalue()).decode())
    segment = (await normalize([src]))[0].segments[0]
    assert segment.body == "Page one" and segment.locator["page"] == 1
