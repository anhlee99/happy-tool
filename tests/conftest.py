import dataclasses

import pytest

from studio import config, db, providers, runner


@pytest.fixture(autouse=True)
def env(tmp_path, monkeypatch):
    """Mỗi test dùng một file SQLite riêng và provider mock."""
    settings = dataclasses.replace(
        config.settings, provider="mock", db_path=tmp_path / "studio.db", llm_retries=0
    )
    monkeypatch.setattr(config, "settings", settings)
    providers.use(None)
    runner._turns.clear()
    runner._background.clear()
    db.init()
    yield
    providers.use(None)
