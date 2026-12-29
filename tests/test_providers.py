import asyncio
import dataclasses

import httpx
import pytest

from studio import config, providers
from studio.providers import ProviderError

MESSAGES = [{"role": "user", "content": "Chào"}]
OK = {
    "model": "openai/gpt-4o-mini",
    "choices": [{"message": {"content": "Xin chào"}, "finish_reason": "stop"}],
    "usage": {"prompt_tokens": 3, "completion_tokens": 2},
}


def configure(monkeypatch, **changes):
    # Đặt lại các giá trị có thể đến từ .env của máy đang chạy test.
    clean = {
        "llm_base_url": "",
        "llm_api_key": "",
        "llm_model": "",
        "llm_json_mode": True,
        "llm_temperature": None,
    }
    settings = dataclasses.replace(config.settings, **{**clean, **changes})
    monkeypatch.setattr(config, "settings", settings)
    providers.use(None)


def fake_post(monkeypatch, status, payload):
    sent = {}

    async def post(self, url, *, headers=None, json=None):
        sent.update(url=url, headers=headers, body=json)
        return httpx.Response(status, json=payload)

    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    return sent


def complete(**kwargs):
    return asyncio.run(providers.current().complete(MESSAGES, purpose="controller", **kwargs))


def test_openrouter_uses_default_url_key_and_json_mode(monkeypatch):
    configure(monkeypatch, provider="openrouter", llm_api_key="sk-or-test", llm_model="openai/gpt-4o-mini")
    sent = fake_post(monkeypatch, 200, OK)
    result = complete(json_mode=True)
    assert sent["url"] == "https://openrouter.ai/api/v1/chat/completions"
    assert sent["headers"] == {"Authorization": "Bearer sk-or-test", "X-Title": "Happy Studio"}
    assert sent["body"] == {
        "model": "openai/gpt-4o-mini",
        "messages": MESSAGES,
        "response_format": {"type": "json_object"},
    }
    assert (result.text, result.input_tokens, result.output_tokens) == ("Xin chào", 3, 2)


def test_openrouter_requires_key_and_model(monkeypatch):
    configure(monkeypatch, provider="openrouter", llm_api_key="", llm_model="openai/gpt-4o-mini")
    with pytest.raises(ProviderError):
        providers.current()


@pytest.mark.parametrize("code,retryable", [(429, True), (502, True), (402, False), ("bad", False)])
def test_error_in_body_with_http_200_is_reported(monkeypatch, code, retryable):
    configure(monkeypatch, provider="openrouter", llm_api_key="k", llm_model="m")
    fake_post(monkeypatch, 200, {"error": {"code": code, "message": "Hết hạn mức"}})
    with pytest.raises(ProviderError) as caught:
        complete()
    assert "Hết hạn mức" in str(caught.value) and caught.value.retryable is retryable


def test_openai_provider_uses_configured_url_and_maps_errors(monkeypatch):
    configure(monkeypatch, provider="openai", llm_base_url="http://llm.local/v1/", llm_model="m", llm_json_mode=False)
    sent = fake_post(monkeypatch, 200, OK)
    complete(json_mode=True)
    assert sent["url"] == "http://llm.local/v1/chat/completions"
    assert sent["headers"] == {} and "response_format" not in sent["body"]

    fake_post(monkeypatch, 401, {"error": "sai khóa"})
    with pytest.raises(ProviderError) as caught:
        complete()
    assert caught.value.retryable is False and "401" in str(caught.value)

    fake_post(monkeypatch, 200, {"choices": [{"message": {"content": None}, "finish_reason": "length"}]})
    with pytest.raises(ProviderError) as caught:
        complete()
    assert caught.value.retryable is True and "length" in str(caught.value)


def test_google_uses_gemini_openai_endpoint(monkeypatch):
    configure(monkeypatch, provider="google", llm_api_key="AIza-test", llm_model="gemini-2.5-flash")
    sent = fake_post(monkeypatch, 200, {**OK, "model": "gemini-2.5-flash"})
    result = complete(json_mode=True)
    assert sent["url"] == "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    assert sent["headers"] == {"Authorization": "Bearer AIza-test"}
    assert sent["body"]["model"] == "gemini-2.5-flash"
    assert sent["body"]["response_format"] == {"type": "json_object"}
    assert (result.text, result.model) == ("Xin chào", "gemini-2.5-flash")

    # Google trả lỗi dưới dạng danh sách với mã HTTP 4xx.
    fake_post(monkeypatch, 400, [{"error": {"code": 400, "message": "Please pass a valid API key"}}])
    with pytest.raises(ProviderError) as caught:
        complete()
    assert "valid API key" in str(caught.value) and caught.value.retryable is False


@pytest.mark.parametrize("name", ["google", "openrouter"])
def test_hosted_providers_require_key_and_model(monkeypatch, name):
    configure(monkeypatch, provider=name, llm_model="m")
    with pytest.raises(ProviderError, match="LLM_API_KEY"):
        providers.current()
    configure(monkeypatch, provider=name, llm_api_key="k")
    with pytest.raises(ProviderError, match="LLM_MODEL"):
        providers.current()


def test_unknown_provider_lists_choices(monkeypatch):
    configure(monkeypatch, provider="khong-co")
    with pytest.raises(ProviderError, match="openrouter"):
        providers.current()
