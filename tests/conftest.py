import pytest

from hub import providers


@pytest.fixture(autouse=True)
def no_real_settings(request, monkeypatch, tmp_path):
    """Offline tests must never pick up real logins from .env."""
    if "live" not in request.keywords:
        monkeypatch.setattr(providers, "ENV_FILE", tmp_path / "none")
        for name in ("TALENT_EMAIL", "TALENT_PASSWORD", "SQL_EMAIL", "SQL_PASSWORD"):
            monkeypatch.delenv(name, raising=False)
