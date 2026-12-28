"""Isolate untrusted PDF parsing from the server and cap CPU / memory on Linux."""

import io
import json
import resource
import sys

from pypdf import PdfReader

if __name__ == "__main__":
    resource.setrlimit(resource.RLIMIT_CPU, (6, 6))
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (384 * 1024**2,) * 2)
    reader = PdfReader(io.BytesIO(sys.stdin.buffer.read()))
    if reader.is_encrypted or len(reader.pages) > 60:
        raise ValueError()
    pages = []
    total = 0
    for page in reader.pages:
        text = page.extract_text() or ""
        total += len(text)
        if total > 100000:
            raise ValueError()
        pages.append(text)
    print(json.dumps(pages, ensure_ascii=False))
