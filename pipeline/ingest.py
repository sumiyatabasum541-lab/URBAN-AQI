"""Hourly ingestion: latest air quality + weather for every configured city.

Designed to run unattended from GitHub Actions (hourly cron) against the
production database, or locally:  python ingest.py
Keeps going if one city fails; handles rate limits with backoff (in openmeteo.py).
"""
from __future__ import annotations

import concurrent.futures as cf
import logging
from datetime import timedelta

import pandas as pd

from common import SessionLocal, bulk_upsert, ensure_cities, log_run, engine
from common import City, Observation, WeatherHourly
from backfill import aq_payload_to_rows, weather_payload_to_rows
import openmeteo as om

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("ingest")


def ingest_city(city: City) -> int:
    aq = om.fetch_air_quality(city.latitude, city.longitude, past_days=2, forecast_days=1)
    rows = aq_payload_to_rows(city.id, aq.get("hourly", {}))
    # keep only observed hours (drop the trailing forecast hour CAMS produces)
    now = pd.Timestamp.now(tz="UTC").to_pydatetime()
    rows = [r for r in rows if r["ts_utc"] <= now]
    n = bulk_upsert(engine, Observation, rows, ["city_id", "ts_utc", "source"],
                    ["pm25", "pm10", "no2", "o3", "so2", "co", "us_aqi", "eu_aqi", "kind"])
    try:
        w = om.fetch_live_weather(city.latitude, city.longitude, past_days=2, forecast_days=2)
        wrows = weather_payload_to_rows(city.id, w.get("hourly", {}))
        bulk_upsert(engine, WeatherHourly, wrows, ["city_id", "ts_utc"],
                    ["temp", "humidity", "wind_speed", "wind_dir", "precip", "pressure", "blh"])
    except RuntimeError as exc:
        log.warning("weather ingest failed for %s: %s", city.slug, exc)
    return n


def main() -> None:
    started = pd.Timestamp.utcnow().to_pydatetime()
    with SessionLocal() as session:
        ensure_cities(session)
        cities = session.query(City).filter_by(is_configured=True).all()
    total = 0
    failures = []
    with cf.ThreadPoolExecutor(max_workers=4) as pool:
        futs = {pool.submit(ingest_city, c): c for c in cities}
        for fut in cf.as_completed(futs):
            city = futs[fut]
            try:
                total += fut.result()
            except Exception as exc:
                failures.append(f"{city.slug}: {exc}")
                log.error("ingest failed for %s: %s", city.slug, exc)
    status = "ok" if not failures else "error"
    log_run("hourly-ingest", started=started, finished=pd.Timestamp.utcnow().to_pydatetime(),
            rows=total, status=status, error="; ".join(failures))
    log.info("INGEST COMPLETE rows=%s failures=%s", total, len(failures))


if __name__ == "__main__":
    main()
