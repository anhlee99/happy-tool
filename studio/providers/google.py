"""Provider cho Google AI Studio (Gemini API) qua cổng tương thích OpenAI của Google.

Cấu hình trong .env:
    PROVIDER=google
    LLM_API_KEY=<khóa tạo tại https://aistudio.google.com/apikey>
    LLM_MODEL=<mã model Gemini, ví dụ gemini-2.5-flash>
"""

from .openai_compat import OpenAICompatProvider


class GoogleProvider(OpenAICompatProvider):
    name = "google"
    default_base_url = "https://generativelanguage.googleapis.com/v1beta/openai"
    requires_key = True
