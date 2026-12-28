"""OpenAI-compatible Chat Completions. Schemas are checked locally even in JSON mode."""

import json

import httpx

from .agents import contract
from .config import settings


class MissingProvider(Exception):
    pass


async def generate(run, ctx):
    agent = run["agent_key"]
    if agent == "researcher":
        return {
            "status": "needs_source",
            "questions": [
                "Chưa cấu hình tìm kiếm. Hãy nhập văn bản, URL, PDF hoặc transcript có mốc thời gian."
            ],
        }, {}
    key = settings.llm_api_key.get_secret_value()
    if not settings.llm_base_url or not key or run["model_name"] == "unconfigured":
        raise MissingProvider()
    schema = contract(agent).model_json_schema()
    instructions = """Trả một JSON đúng schema. Các danh sách segments, claims đánh số từ 1 theo thứ tự
trong đầu vào. Mỗi evidence.segment là số đoạn. Mỗi references[block_key] là danh sách số nhận định,
dùng [] cho câu dẫn. Khi là analyst, trả claims kèm evidence, references.summary trỏ tới claims vừa
tạo. Khi là strategist, trả đúng 3 góc khác nhau, references dùng A, B, C và reasons là 3 lý do.
Khi là reviewer, references dùng verdict. Với beats, paragraphs, lines, scenes, trả đủ từng khóa
trong references. Nguồn của mỗi cảnh phải là hợp nguồn các dòng thuộc cảnh đó. Chỉ analyst tạo claims.
Thiếu dữ liệu thì dùng status needs_source, questions cụ thể và bỏ payload, claims, references."""
    data = dict(
        model=run["model_name"],
        response_format={"type": "json_object"},
        messages=[
            {
                "role": "system",
                "content": run["prompt_text"]
                + "\n"
                + instructions
                + "\n"
                + json.dumps(schema, ensure_ascii=False),
            },
            {"role": "user", "content": json.dumps(ctx, default=str, ensure_ascii=False)},
        ],
    )
    async with httpx.AsyncClient(timeout=httpx.Timeout(75, connect=6), trust_env=False) as client:
        res = await client.post(
            settings.llm_base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": "Bearer " + key},
            json=data,
        )
    res.raise_for_status()
    answer = res.json()
    usage = answer.get("usage") or {}
    output = json.loads(answer["choices"][0]["message"]["content"])
    return output, {"input": usage.get("prompt_tokens"), "output": usage.get("completion_tokens")}
