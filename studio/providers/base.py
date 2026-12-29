"""Giao diện mà mọi nhà cung cấp model phải hiện thực."""

from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass
class Completion:
    text: str
    model: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None


class ProviderError(Exception):
    """Lỗi khi gọi model. `retryable` cho biết thử lại có thể thành công."""

    def __init__(self, message: str, *, retryable: bool = False):
        super().__init__(message)
        self.retryable = retryable


class Provider(ABC):
    """Nhận danh sách tin nhắn dạng chat, trả về văn bản.

    Agent không dùng tính năng gọi công cụ riêng của nhà cung cấp nào, nên một
    provider chỉ cần hiện thực đúng một hàm `complete`.
    """

    name = "base"

    @abstractmethod
    async def complete(
        self, messages: list[dict], *, purpose: str, json_mode: bool = False
    ) -> Completion:
        """`messages` là [{"role": "system"|"user", "content": str}, ...].

        `purpose` là một trong controller, research, writer, reviewer, distill.
        `json_mode=True` nghĩa là bên gọi mong nhận một JSON object.
        """
