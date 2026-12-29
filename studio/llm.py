"""Gọi model qua provider hiện tại, thử lại lỗi tạm thời và ghi nhật ký mọi lần gọi."""

import asyncio
import time

from . import config, db, providers, store
from .providers import ProviderError

_sleep = asyncio.sleep  # tách riêng để test thay được mà không đụng tới asyncio


def _log(session_id, turn, purpose, name, messages, started, *, result=None, error=None):
    latency = int((time.monotonic() - started) * 1000)
    with db.tx() as con:
        store.log_call(
            con,
            session_id,
            turn,
            purpose,
            name,
            messages,
            model=result.model if result else None,
            response=result.text if result else None,
            input_tokens=result.input_tokens if result else None,
            output_tokens=result.output_tokens if result else None,
            latency_ms=latency,
            error=error,
        )


async def call(session_id: str, turn: int, purpose: str, messages: list, *, json_mode=False) -> str:
    provider = providers.current()
    attempt = 0
    while True:
        started = time.monotonic()
        try:
            result = await provider.complete(messages, purpose=purpose, json_mode=json_mode)
        except ProviderError as exc:
            _log(session_id, turn, purpose, provider.name, messages, started, error=str(exc))
            if exc.retryable and attempt < config.settings.llm_retries:
                attempt += 1
                await _sleep(min(2**attempt, 8))
                continue
            raise
        _log(session_id, turn, purpose, provider.name, messages, started, result=result)
        return result.text
