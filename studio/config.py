from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings
from sqlalchemy import URL

ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    studio_password: SecretStr = SecretStr("")
    db_host: str = "postgres"
    db_name: str = "content_studio"
    redis_host: str = "redis"
    route_url: str = "http://n8n:5678/webhook/studio/route-v1"
    route_token: SecretStr = SecretStr("")
    ai_mode: Literal["mock", "live"] = "mock"
    llm_base_url: str = ""
    llm_model: str = ""
    llm_api_key: SecretStr = SecretStr("")
    transcript_endpoint: str = ""
    transcript_token: SecretStr = SecretStr("")
    prompt_dir: Path = ROOT / "prompts"
    run_timeout: int = 120
    max_attempts: int = 3

    @property
    def database_url(self):
        return URL.create(
            "postgresql+psycopg",
            username="content_studio",
            password=self.studio_password.get_secret_value(),
            host=self.db_host,
            database=self.db_name,
        )


settings = Settings()
