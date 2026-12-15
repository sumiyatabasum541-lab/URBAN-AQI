from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter
from sqlalchemy import select, text

from app.core.db import SessionLocal
from app.models import City, IngestionLog, Observation
from app.schemas import HealthResponse, IngestionStatus

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse)
def health():
    try:
        with SessionLocal() as session:
            cities = session.scalar(select(text("count(*)")).select_from(City))
            latest = session.scalars(select(Observation.ts_utc).order_by(Observation.ts_utc.desc()).limit(1)).first()
        db_status = "ok"
    except Exception:
        db_status, cities, latest = "error", 0, None
    return HealthResponse(
        status="ok" if db_status == "ok" else "degraded",
        database=db_status,
        cities=int(cities or 0),
        latest_observation_utc=latest.isoformat() if latest else None,
    )


@router.get("/health/ingestion", response_model=IngestionStatus)
def ingestion_status():
    """Unlisted operational endpoint: recent ingestion job runs and failures."""
    with SessionLocal() as session:
        rows = session.scalars(select(IngestionLog).order_by(IngestionLog.started_at.desc()).limit(30)).all()
    return IngestionStatus(runs=[{
        "job": r.job, "started_at": r.started_at.isoformat() if r.started_at else None,
        "finished_at": r.finished_at.isoformat() if r.finished_at else None,
        "rows": r.rows, "status": r.status, "error": r.error[:300],
    } for r in rows])
