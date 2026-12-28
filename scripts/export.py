import json
import subprocess
from pathlib import Path


def export(destination=Path("n8n/route.json")):
    command = ["docker", "compose", "exec", "-T", "n8n"]
    subprocess.run(
        command
        + ["n8n", "export:workflow", "--id=StudioRouteFlow1", "--output=/tmp/studio-export.json"],
        check=True,
    )
    raw = subprocess.check_output(command + ["cat", "/tmp/studio-export.json"])
    workflow = json.loads(raw)[0]
    clean = {k: workflow[k] for k in ("id", "name", "nodes", "connections", "settings")}
    clean["active"] = False
    for node in clean["nodes"]:
        if node["type"] not in {
            "n8n-nodes-base." + kind
            for kind in ("webhook", "switch", "set", "respondToWebhook", "stickyNote")
        }:
            raise ValueError("Kiểm tra node bổ sung trước khi xuất về repo.")
    out = json.dumps(clean, ensure_ascii=False, indent=2)
    for line in Path(".env").read_text().splitlines():
        key, _, value = line.partition("=")
        if value and key.endswith(("PASSWORD", "KEY", "TOKEN")) and value in out:
            raise ValueError("Không xuất dữ liệu chứa secret.")
    destination.write_text(out + "\n")


if __name__ == "__main__":
    export()
