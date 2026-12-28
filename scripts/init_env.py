"""Generate a local configuration once. Compatible with system Python 3.9+."""

import os
import secrets
from pathlib import Path

root = Path(__file__).resolve().parents[1]
try:
    fd = os.open(root / ".env", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
except FileExistsError:
    print("Giữ nguyên .env hiện tại.")
else:
    with os.fdopen(fd, "w") as out:
        for line in (root / ".env.example").read_text().splitlines():
            if line.startswith(("POSTGRES_", "STUDIO_", "N8N_", "ROUTE_")):
                line += secrets.token_hex(32)
            print(line, file=out)
    print("Đã tạo .env cục bộ.")
