import asyncio
import json

import httpx

from studio.config import ROOT, settings
from studio.webhook import route, sample


async def run():
    cases = json.loads((ROOT / "tests/route-cases.json").read_text())
    cases += [
        dict(event="source.required", command="await_source", agents=[]),
        dict(event="source.added", command="dispatch", agents=["analyst"]),
        dict(
            event="replay.requested", agent="script_writer", command="dispatch", agents=["script_writer"]
        ),
        dict(event="retry.requested", agent="analyst", command="dispatch", agents=["analyst"]),
        dict(event="replay.ready", command="complete", agents=[]),
    ]
    async with httpx.AsyncClient() as client:
        res = await client.post(settings.route_url, json=sample(has_segments=False))
        assert res.status_code in (401, 403), res.status_code
    for case in cases:
        command, agents = case.pop("command"), case.pop("agents")
        msg = sample(**case)
        reply = await route(msg)
        assert (reply.command, reply.agents) == (command, agents), case
        print(case["event"], reply.command, reply.agents)
    print(f"{len(cases)} routes OK + Header Auth OK")


if __name__ == "__main__":
    asyncio.run(run())
