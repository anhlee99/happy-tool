"""Cấu hình đọc từ biến môi trường và file .env.

Các module khác phải đọc `config.settings` tại thời điểm dùng (không import thẳng
`settings`) để test thay được cấu hình.
"""

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_env_file(path: Path) -> None:
    """Nạp các dòng KEY=VALUE vào os.environ. Biến đã có sẵn được giữ nguyên."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _text(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def _int(name: str, default: int) -> int:
    return int(_text(name) or default)


def _bool(name: str, default: bool) -> bool:
    value = _text(name).lower()
    if not value:
        return default
    return value in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class Settings:
    provider: str = "mock"
    db_path: Path = ROOT / "data" / "studio.db"
    llm_base_url: str = ""
    llm_api_key: str = field(default="", repr=False)
    llm_model: str = ""
    llm_timeout: float = 120.0
    llm_json_mode: bool = True
    llm_temperature: float | None = None
    llm_retries: int = 2
    max_steps: int = 12
    max_drafts_per_turn: int = 2
    max_notes: int = 24


def load() -> Settings:
    load_env_file(ROOT / ".env")
    db_path = Path(_text("DB_PATH", "data/studio.db"))
    if not db_path.is_absolute():
        db_path = ROOT / db_path
    temperature = _text("LLM_TEMPERATURE")
    return Settings(
        provider=_text("PROVIDER", "mock").lower(),
        db_path=db_path,
        llm_base_url=_text("LLM_BASE_URL"),
        llm_api_key=_text("LLM_API_KEY"),
        llm_model=_text("LLM_MODEL"),
        llm_timeout=float(_text("LLM_TIMEOUT") or 120),
        llm_json_mode=_bool("LLM_JSON_MODE", True),
        llm_temperature=float(temperature) if temperature else None,
        llm_retries=_int("LLM_RETRIES", 2),
        max_steps=_int("MAX_STEPS", 12),
        max_drafts_per_turn=_int("MAX_DRAFTS_PER_TURN", 2),
        max_notes=_int("MAX_NOTES", 24),
    )


settings = load()
