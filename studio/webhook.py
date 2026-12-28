from typing import Literal
from uuid import UUID, uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .config import settings
from .db import roles


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: UUID
    workflow_id: UUID
    command: Literal["await_angle", "await_source", "await_script", "dispatch", "complete"]
    agents: list[str] = Field(max_length=2)

    @model_validator(mode="after")
    def valid_agents(self):
        names = set(self.agents)
        if (
            (self.command == "dispatch") != bool(names)
            or len(names) != len(self.agents)
            or names - roles.keys()
        ):
            raise ValueError("Lệnh không hợp lệ")
        return self


async def route(event):
    async with httpx.AsyncClient(timeout=4, trust_env=False) as client:
        res = await client.post(
            settings.route_url,
            json=event,
            headers={"X-Studio-Token": settings.route_token.get_secret_value()},
        )
    res.raise_for_status()
    cmd = Command.model_validate_json(res.content)
    if str(cmd.event_id) != event["event_id"] or str(cmd.workflow_id) != event["workflow_id"]:
        raise ValueError("Phản hồi khác sự kiện")
    return cmd


def sample(event="workflow.requested", **metadata):
    return dict(
        event_id=str(uuid4()),
        workflow_id=str(uuid4()),
        seq=1,
        workflow_ref="produce/v1",
        event=event,
        **metadata,
    )


async def check():
    cmd = await route(sample(has_segments=False))
    if cmd.agents != ["researcher"]:
        raise ValueError("Webhook chưa sẵn sàng")
