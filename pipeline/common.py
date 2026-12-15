"""Shared pipeline utilities: paths, config, DB access, dialect-aware upserts."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.core.db import engine, SessionLocal, get_db  # noqa: E402
from app.models import (  # noqa: E402
    City,
    Forecast,
    IngestionLog,
    ModelArtifact,
    ModelRun,
    Observation,
    WeatherHourly,
    Base,
)

CONFIG = ROOT / "config" / "cities.json"
CACHE_DIR = ROOT / "pipeline" / "cache"
MODELS_DIR = ROOT / "pipeline" / "models"
CACHE_DIR.mkdir(exist_ok=True)
MODELS_DIR.mkdir(exist_ok=True)

OBS_SOURCES = {
    "aq": "open-meteo-cams",
}

__all__ = [
    "ROOT", "CONFIG", "CACHE_DIR", "MODELS_DIR", "engine", "SessionLocal", "get_db",
    "City", "Observation", "WeatherHourly", "Forecast", "ModelRun", "ModelArtifact",
    "IngestionLog", "Base", "load_cities", "ensure_cities", "bulk_upsert", "log_run",
]


def load_cities() -> list[dict]:
    return json.loads(CONFIG.read_text(encoding="utf-8"))["cities"]


def ensure_cities(session) -> None:
    from sqlalchemy import select
    rows = load_cities()
    existing = {c.slug for c in session.scalars(select(City)).all()}
    for c in rows:
        if c["slug"] not in existing:
            session.add(City(
                slug=c["slug"], name=c["name"], country=c.get("country", ""),
                latitude=c["latitude"], longitude=c["longitude"],
                timezone=c["timezone"], is_configured=True,
            ))
        else:
            db_city = session.scalars(select(City).where(City.slug == c["slug"])).one()
            db_city.name, db_city.country = c["name"], c.get("country", "")
            db_city.latitude, db_city.longitude = c["latitude"], c["longitude"]
            db_city.timezone, db_city.is_configured = c["timezone"], True
    session.commit()


def bulk_upsert(engine_, orm_table, rows: list[dict], conflict_cols: list[str], update_cols: list[str]) -> int:
    """Bulk upsert that works on SQLite (local) and PostgreSQL (production)."""
    if not rows:
        return 0
    if engine_.dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    else:
        from sqlalchemy.dialects.sqlite import insert
    base = insert(orm_table)
    stmt = base.on_conflict_do_update(
        index_elements=conflict_cols,
        set_={c: getattr(base.excluded, c) for c in update_cols},
    )
    n = 0
    with engine_.begin() as conn:
        for i in range(0, len(rows), 1000):
            conn.execute(stmt, rows[i:i + 1000])
            n += len(rows[i:i + 1000])
    return n


def log_run(job: str, started=None, finished=None, rows=0, status="ok", error="") -> None:
    with SessionLocal() as session:
        entry = IngestionLog(job=job, rows=rows, status=status, error=error[:2000])
        if started:
            entry.started_at = started
        if finished:
            entry.finished_at = finished
        session.add(entry)
        session.commit()
