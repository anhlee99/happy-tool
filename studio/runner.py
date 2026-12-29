"""Quản lý các tác vụ nền: mỗi phiên có tối đa một lượt agent đang chạy."""

import asyncio

from . import agent

_turns: dict[str, asyncio.Task] = {}
_background: set[asyncio.Task] = set()


def start(session_id: str) -> None:
    """Chạy một lượt agent cho phiên. Phải gọi trong event loop đang chạy."""
    task = asyncio.get_running_loop().create_task(agent.run_turn(session_id))
    _turns[session_id] = task

    def _forget(done: asyncio.Task) -> None:
        if _turns.get(session_id) is done:
            del _turns[session_id]

    task.add_done_callback(_forget)


def spawn(coro) -> None:
    """Chạy một việc phụ không gắn với trạng thái của phiên (ví dụ rút bài học)."""
    task = asyncio.get_running_loop().create_task(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)


async def stop(session_id: str) -> bool:
    task = _turns.get(session_id)
    if not task or task.done():
        return False
    task.cancel()
    await asyncio.wait([task])
    return True


async def wait(session_id: str) -> None:
    """Chờ lượt đang chạy của phiên kết thúc."""
    task = _turns.get(session_id)
    if task:
        await asyncio.wait([task])


async def idle() -> None:
    """Chờ mọi việc nền kết thúc."""
    while _turns or _background:
        await asyncio.wait([*_turns.values(), *_background])
        await asyncio.sleep(0)


async def shutdown() -> None:
    tasks = [*_turns.values(), *_background]
    for task in tasks:
        task.cancel()
    if tasks:
        await asyncio.wait(tasks)
