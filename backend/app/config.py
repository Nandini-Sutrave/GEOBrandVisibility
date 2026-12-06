"""Runtime settings. Every value can be overridden with a GEO_* environment variable."""
from functools import lru_cache
from typing import List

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
    db_statement_timeout_ms: int = Field(5000, gt=0)
    db_lock_timeout_ms: int = Field(3000, gt=0)
    db_idle_tx_timeout_ms: int = Field(15000, gt=0)

    # Outbound HTTP (Agent 3)
    http_connect_timeout_s: float = Field(3.0, gt=0)
    http_read_timeout_s: float = Field(6.0, gt=0)
    http_max_bytes: int = Field(8 * 1024 * 1024, gt=0)
    http_max_redirects: int = Field(3, ge=0)
    http_user_agent: str = "GeoAuditBot/0.1"

    # Pipeline budgets
    pipeline_timeout_s: float = Field(45.0, gt=0)
    pipeline_reserve_s: float = Field(8.0, ge=0)  # kept back for Agent 4 and DB writes
    max_concurrent_pipelines: int = Field(4, ge=1)  # per worker process
    max_sitemaps: int = Field(6, ge=1)
    max_products: int = Field(8, ge=1)
    enable_simulated_visibility: bool = False
    gemini_model: str = Field(
        "gemini-2.5-flash-lite",
        validation_alias=AliasChoices("GEMINI_MODEL", "GEO_GEMINI_MODEL"),
    )

    cors_origins: List[str] = ["http://localhost:5173", "http://localhost:3000"]


@lru_cache
def get_settings() -> Settings:
    return Settings()
