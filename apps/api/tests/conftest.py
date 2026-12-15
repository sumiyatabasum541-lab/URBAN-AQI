"""Pytest fixtures: hermetic temp SQLite database with synthetic data."""
from __future__ import annotations

import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # aqi-site/
sys.path.insert(0, str(ROOT / "pipeline"))

_tmpdir = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmpdir}/test-api.db"

from app.core.db import Base, engine, SessionLocal  # noqa: E402
from app.models import City, Forecast, Observation  # noqa: E402
import pytest  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def seed_db():
    Base.metadata.create_all(engine)
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    with SessionLocal() as session:
        city = City(slug="testville", name="Testville", country="Testland",
                    latitude=10.0, longitude=20.0, timezone="Asia/Kolkata", is_configured=True)
        session.add(city)
        session.commit()
        session.refresh(city)
        rows = []
        for i in range(240):
            ts = now - timedelta(hours=240 - i)
            pm25 = 30 + 15 * (i % 24) / 24 * 2  # plausible diurnal pattern
            rows.append({
                "city_id": city.id, "ts_utc": ts.replace(tzinfo=None), "source": "open-meteo-cams",
                "kind": "modeled", "pm25": pm25, "pm10": pm25 + 12, "no2": 18.0, "o3": 60.0,
                "so2": 9.0, "co": 320.0, "us_aqi": 80 + i % 40, "eu_aqi": 60.0,
            })
        session.execute(Observation.__table__.insert(), rows)
        fc_rows = []
        issued = (now - timedelta(days=3)).replace(tzinfo=None)
        for h in range(1, 73):
            fc_rows.append({
                "city_id": city.id, "issued_at": issued,
                "target_ts": (pd_utc(issued) + timedelta(hours=h)).replace(tzinfo=None),
                "horizon_h": h, "pm25_p10": 25.0, "pm25_p50": 40.0, "pm25_p90": 60.0,
                "model_version": "v1-test",
            })
        session.execute(Forecast.__table__.insert(), fc_rows)
        session.commit()
    yield


def pd_utc(dt):
    import pandas as pd
    return pd.Timestamp(dt, tz="UTC").tz_localize(None) if pd.Timestamp(dt).tzinfo is None else pd.Timestamp(dt)


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient
    from app.main import app
    return TestClient(app)
