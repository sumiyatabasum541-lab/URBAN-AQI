from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[4]  # aqi-site/


VALID_DB_SCHEMES = ("postgresql", "postgres", "mysql", "sqlite")

DEFAULT_DB = f"sqlite:///{ROOT / 'apps/api/data/aqi.db'}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(ROOT / ".env"), env_file_encoding="utf-8", extra="ignore")

    database_url: str = DEFAULT_DB
    web_origin: str = "http://localhost:3000"

    openaq_api_key: str = ""
    waqi_token: str = ""
    data_gov_in_key: str = ""

    # Cache-Control on live endpoints (seconds)
    cache_live: int = 300
    cache_history: int = 3600
    ttl_cache_seconds: int = 300

    rate_limit_per_minute: int = 120


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    # The sandbox injects an ambient DATABASE_URL of an unknown format ("file:...");
    # ignore anything that is not a SQLAlchemy-style URL.
    if not s.database_url.startswith(VALID_DB_SCHEMES):
        s.database_url = DEFAULT_DB
    return s
