"""Runtime settings. Every value can be overridden with a GEO_* environment variable."""
from functools import lru_cache
import os
import re
from typing import List, Optional

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="GEO_", env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg2://geo:geo@localhost:5432/geo"

    # Database timeouts
    db_pool_size: int = Field(5, ge=1)
    db_max_overflow: int = Field(5, ge=0)
    db_pool_timeout_s: float = Field(5.0, gt=0)
    db_connect_timeout_s: int = Field(5, ge=2)  # libpq minimum is 2
    db_statement_timeout_ms: int = Field(15000, gt=0)
    db_lock_timeout_ms: int = Field(3000, gt=0)
    db_idle_tx_timeout_ms: int = Field(15000, gt=0)

    # Outbound HTTP (Agent 3)
    http_connect_timeout_s: float = Field(3.0, gt=0, le=10)
    http_read_timeout_s: float = Field(6.0, gt=0, le=15)
    http_max_bytes: int = Field(8 * 1024 * 1024, gt=0)
    http_max_redirects: int = Field(3, ge=0)
    http_user_agent: str = "GeoAuditBot/0.1"

    # Pipeline budgets
    # The POST endpoint runs the four-agent pipeline synchronously. Leave enough
    # bounded time for storefronts that need several sequential product fetches.
    pipeline_timeout_s: float = Field(120.0, gt=0, le=240)
    pipeline_reserve_s: float = Field(12.0, ge=0, le=30)  # Agent 4 and final DB writes
    max_concurrent_pipelines: int = Field(4, ge=1)  # per worker process
    max_sitemaps: int = Field(6, ge=1, le=12)
    max_products: int = Field(8, ge=1, le=12)
    enable_simulated_visibility: bool = False
    gemini_api_keys: str = Field(
        "",
        validation_alias=AliasChoices("GEMINI_API_KEYS", "GEO_GEMINI_API_KEYS"),
    )
    gemini_api_key: str = Field(
        "",
        validation_alias=AliasChoices("GEMINI_API_KEY", "GEO_GEMINI_API_KEY"),
    )
    gemini_model: str = Field(
        "gemini-3.5-flash-lite",
        validation_alias=AliasChoices("GEMINI_MODEL", "GEO_GEMINI_MODEL"),
    )

    cors_origins: List[str] = ["http://localhost:5173", "http://localhost:3000"]


@lru_cache
def get_settings() -> Settings:
    return Settings()


def configured_gemini_api_keys(settings: Optional[Settings] = None) -> List[str]:
    """Return configured Gemini keys in priority order, supporting legacy single-key setups."""
    # Explicit process environment values override .env settings. This also lets
    # operators set either variable to an empty string to disable credentials.
    env_names = ("GEMINI_API_KEYS", "GEMINI_API_KEY", "GEO_GEMINI_API_KEYS", "GEO_GEMINI_API_KEY")
    if any(name in os.environ for name in env_names):
        raw_values = [os.getenv(name, "") for name in env_names]
    else:
        configured = settings or Settings()
        raw_values = [configured.gemini_api_keys, configured.gemini_api_key]
    keys: List[str] = []
    seen = set()
    for raw in raw_values:
        for value in re.split(r"[,;\r\n]+", raw or ""):
            key = value.strip()
            if key and key not in seen:
                seen.add(key)
                keys.append(key)
    return keys
