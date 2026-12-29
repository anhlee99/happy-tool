"""Provider cho OpenRouter (https://openrouter.ai), một cổng tương thích OpenAI tới nhiều model.

Cấu hình trong .env:
    PROVIDER=openrouter
    LLM_API_KEY=sk-or-...
    LLM_MODEL=<mã model trên OpenRouter, ví dụ openai/gpt-4o-mini>
"""

from .openai_compat import OpenAICompatProvider


class OpenRouterProvider(OpenAICompatProvider):
    name = "openrouter"
    default_base_url = "https://openrouter.ai/api/v1"
    requires_key = True

    def headers(self) -> dict:
        # X-Title là tên ứng dụng hiển thị trong bảng thống kê của OpenRouter.
        return {**super().headers(), "X-Title": "Happy Studio"}
