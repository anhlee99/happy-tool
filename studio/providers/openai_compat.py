"""Provider cho mọi máy chủ tương thích OpenAI `/chat/completions`."""

import httpx

from .. import config
from .base import Completion, Provider, ProviderError


def _retryable(status) -> bool:
    return isinstance(status, int) and (status in (408, 409, 429) or status >= 500)


class OpenAICompatProvider(Provider):
    name = "openai"
    default_base_url = ""
    requires_key = False  # máy chủ tự dựng có thể không cần khóa

    def __init__(self):
        missing = []
        if not self.base_url():
            missing.append("LLM_BASE_URL")
        if not config.settings.llm_model:
            missing.append("LLM_MODEL")
        if self.requires_key and not config.settings.llm_api_key:
            missing.append("LLM_API_KEY")
        if missing:
            raise ProviderError(f"Provider '{self.name}' thiếu {', '.join(missing)} trong .env.")

    def base_url(self) -> str:
        return config.settings.llm_base_url or self.default_base_url

    def headers(self) -> dict:
        key = config.settings.llm_api_key
        return {"Authorization": "Bearer " + key} if key else {}

    async def complete(self, messages, *, purpose, json_mode=False):
        settings = config.settings
        body = {"model": settings.llm_model, "messages": messages}
        if json_mode and settings.llm_json_mode:
            body["response_format"] = {"type": "json_object"}
        if settings.llm_temperature is not None:
            body["temperature"] = settings.llm_temperature
        url = self.base_url().rstrip("/") + "/chat/completions"
        try:
            async with httpx.AsyncClient(timeout=settings.llm_timeout) as client:
                response = await client.post(url, headers=self.headers(), json=body)
        except httpx.TimeoutException:
            raise ProviderError("Model trả lời quá thời gian chờ.", retryable=True) from None
        except httpx.HTTPError as exc:
            raise ProviderError(
                f"Không kết nối được tới model ({type(exc).__name__}: {exc}).", retryable=True
            ) from None
        if response.status_code >= 400:
            raise ProviderError(
                f"Model trả lỗi HTTP {response.status_code}: {response.text[:500]}",
                retryable=_retryable(response.status_code),
            )
        try:
            data = response.json()
        except ValueError:
            raise ProviderError("Phản hồi của model không phải JSON.") from None
        # Một số máy chủ (ví dụ OpenRouter) báo lỗi trong thân phản hồi với mã HTTP 200.
        error = data.get("error") if isinstance(data, dict) else None
        if isinstance(error, dict):
            code = error.get("code")
            raise ProviderError(
                f"Model báo lỗi {code}: {str(error.get('message'))[:500]}",
                retryable=_retryable(code),
            )
        try:
            choice = data["choices"][0]
            text = choice["message"].get("content")
            usage = data.get("usage") or {}
            tokens = (usage.get("prompt_tokens"), usage.get("completion_tokens"))
        except (KeyError, IndexError, TypeError, AttributeError):
            raise ProviderError("Phản hồi của model sai định dạng.") from None
        if not isinstance(text, str) or not text.strip():
            reason = choice.get("finish_reason") if isinstance(choice, dict) else None
            raise ProviderError(f"Model trả nội dung rỗng (finish_reason={reason}).", retryable=True)
        return Completion(
            text=text,
            model=data.get("model") or settings.llm_model,
            input_tokens=tokens[0],
            output_tokens=tokens[1],
        )
