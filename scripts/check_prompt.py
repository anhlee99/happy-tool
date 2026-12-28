"""Development check for a mock project. Restore only our own edit."""

import subprocess
import sys
from pathlib import Path

path = Path("prompts/script_writer.md")
before = path.read_bytes()
experiment = before + "\nHãy ưu tiên câu ngắn khi đọc trên điện thoại.\n".encode()
try:
    path.write_bytes(experiment)
    subprocess.run(
        [
            "docker",
            "compose",
            "exec",
            "-T",
            "api",
            "python",
            "-m",
            "scripts.replay",
            sys.argv[1],
            "--changed",
        ],
        check=True,
    )
finally:
    if path.read_bytes() == experiment:
        path.write_bytes(before)
