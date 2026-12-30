"""Free LLM providers. A model is written "provider:model id", e.g.
"groq:qwen/qwen3.8-27b" or "cloudflare:@cf/qwen/qwen3.8-27b"."""

import os
from dataclasses import dataclass, field
from pathlib import Path

ENV_FILE = Path(__file__).parents[1] / ".env"


@dataclass(frozen=True)
class Route:
    name: str  # as written in config; safe to log
    model: str
    base_url: str = field(repr=False)  # holds the account id for Cloudflare
    api_key: str = field(repr=False)
    extra: dict = field(default_factory=dict, compare=False)  # added to every request body


def optional_setting(name: str) -> str | None:
    """From the environment (hosted), else from .env (local), else None."""
    if os.environ.get(name):
        return os.environ[name]
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8-sig").splitlines():
            key, _, value = line.partition("=")
            if key.strip() == name and value.strip():
                return value.strip().strip("\"'")
    return None


def setting(name: str) -> str:
    value = optional_setting(name)
    if value is None:
        raise RuntimeError(f"{name} is not set; add it to .env")
    return value


def route(spec: str) -> Route:
    provider, _, model = spec.partition(":")
    if provider == "groq":
        return Route(spec, model, "https://api.groq.com/openai/v1", setting("GROQ_API_KEY"))
    if provider == "cloudflare":
        account = setting("CLOUDFLARE_ACCOUNT_ID")
        url = f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1"
        # Gemma's hidden reasoning more than doubles response time; see evals/bakeoff.py for accuracy without it.
        extra = {"chat_template_kwargs": {"enable_thinking": False}} if "gemma" in model else {}
        return Route(spec, model, url, setting("CLOUDFLARE_API_TOKEN"), extra)
    raise ValueError(f"unknown provider in {spec!r}")
