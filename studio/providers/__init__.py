"""Sổ đăng ký nhà cung cấp model.

Thêm nhà cung cấp mới: viết một lớp kế thừa `Provider`, gọi `register("ten", Lop)`,
rồi đặt PROVIDER=ten trong .env.
"""

from .. import config
from .base import Completion, Provider, ProviderError
from .google import GoogleProvider
from .mock import MockProvider
from .openai_compat import OpenAICompatProvider
from .openrouter import OpenRouterProvider

__all__ = ["Completion", "Provider", "ProviderError", "register", "current", "use"]

_factories = {
    "google": GoogleProvider,
    "mock": MockProvider,
    "openai": OpenAICompatProvider,
    "openrouter": OpenRouterProvider,
}
_override: Provider | None = None
_cached: tuple[str, Provider] | None = None


def register(name: str, factory) -> None:
    _factories[name] = factory


def use(provider: Provider | None) -> None:
    """Ép dùng một provider cụ thể (cho test). Truyền None để bỏ."""
    global _override, _cached
    _override = provider
    _cached = None


def current() -> Provider:
    global _cached
    if _override is not None:
        return _override
    name = config.settings.provider
    if _cached and _cached[0] == name:
        return _cached[1]
    factory = _factories.get(name)
    if not factory:
        known = ", ".join(sorted(_factories))
        raise ProviderError(f"Không có provider '{name}'. Các lựa chọn: {known}.")
    _cached = (name, factory())
    return _cached[1]
