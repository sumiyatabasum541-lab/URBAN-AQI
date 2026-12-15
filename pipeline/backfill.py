"""Backfill: full available history for every configured city.

- Air quality (CAMS via Open-Meteo) -> observations table (source=open-meteo-cams, kind=modeled)
- Archive weather -> weather_hourly
- Historical forecast weather -> pipeline/cache/hforecast_{slug}.parquet (model features)
- Finds the earliest available CAMS date (probed monthly) and records it in cache/earliest.json
Resumable: upserts make re-runs idempotent; use --start/--end to limit.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import logging
from datetime import date, timedelta

import pandas as pd

from common import SessionLocal, bulk_upsert, ensure_cities, log_run, engine
from common import Observation, WeatherHourly, City
import openmeteo as om

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("backfill")

AQ_MAP = {  # api name -> observation column
    "pm2_5": "pm25", "pm10": "pm10", "carbon_monoxide": "co",
    "nitrogen_dioxide": "no2", "sulphur_dioxide": "so2", "ozone": "o3",
    "us_aqi": "us_aqi", "european_aqi": "eu_aqi",
}
WEATHER_MAP = {
    "temperature_2m": "temp", "relative_humidity_2m": "humidity",
    "wind_speed_10m": "wind_speed", "wind_direction_10m": "wind_dir",
    "precipitation": "precip", "surface_pressure": "pressure",
    "boundary_layer_height": "blh",
}


def aq_payload_to_rows(city_id: int, hourly: dict) -> list[dict]:
    times = pd.to_datetime(hourly["time"], utc=True)
    rows = []
    cols = {k: hourly.get(k) for k in AQ_MAP}
    for i, ts in enumerate(times):
        values = {col: (arr[i] if arr is not None else None) for col, arr in
                  {"pm25": cols["pm2_5"], "pm10": cols["pm10"], "co": cols["carbon_monoxide"],
                   "no2": cols["nitrogen_dioxide"], "so2": cols["sulphur_dioxide"],
                   "o3": cols["ozone"], "us_aqi": cols["us_aqi"], "eu_aqi": cols["european_aqi"]}.items()}
        if all(v is None for v in values.values()):
            continue
        rows.append({"city_id": city_id, "ts_utc": ts.to_pydatetime(),
                     "source": "open-meteo-cams", "kind": "modeled", "station_name": "", **values})
    return rows


def weather_payload_to_rows(city_id: int, hourly: dict) -> list[dict]:
    times = pd.to_datetime(hourly["time"], utc=True)
    rows = []
    for i, ts in enumerate(times):
        values = {col: (hourly.get(api)[i] if hourly.get(api) else None)
                  for api, col in WEATHER_MAP.items()}
        if all(v is None for v in values.values()):
            continue
        rows.append({"city_id": city_id, "ts_utc": ts.to_pydatetime(), **values})
    return rows


def find_earliest(lat: float, lon: float, cache_path) -> str:
    """Probe CAMS availability monthly starting 2022-01-01."""
    if cache_path.exists():
        return json.loads(cache_path.read_text())["earliest"]
    probe_day = date(2022, 1, 1)
    earliest = None
    while probe_day < date.today() - timedelta(days=30):
        end = probe_day + timedelta(days=27)
        try:
            data = om.fetch_air_quality(lat, lon, start_date=probe_day.isoformat(), end_date=end.isoformat())
        except RuntimeError:
            probe_day += timedelta(days=28)
            continue
        pm = data.get("hourly", {}).get("pm2_5") or []
        if sum(1 for v in pm if v is not None) >= 48:
            # walk forward day by day inside this month to the first non-null run
            times = pd.to_datetime(data["hourly"]["time"], utc=True)
            for i, v in enumerate(pm):
                if v is not None:
                    earliest = times[i].strftime("%Y-%m-%d")
                    break
            break
        probe_day += timedelta(days=28)
    if earliest is None:
        earliest = date.today().isoformat()
    cache_path.write_text(json.dumps({"earliest": earliest}))
    return earliest


def backfill_city(city_row: City, start: str | None, end: str, with_hforecast: bool = True) -> dict:
    earliest = find_earliest(city_row.latitude, city_row.longitude,
                             common_earliest_cache(city_row.slug)) if start is None else start
    end_day = date.fromisoformat(end)
    start_day = date.fromisoformat(earliest)
    n_obs = n_weather = 0
    chunk = timedelta(days=290)
    cur = start_day
    while cur <= end_day:
        chunk_end = min(cur + chunk, end_day)
        s, e = cur.isoformat(), chunk_end.isoformat()
        aq = om.fetch_air_quality(city_row.latitude, city_row.longitude, s, e)
        rows = aq_payload_to_rows(city_row.id, aq.get("hourly", {}))
        n_obs += bulk_upsert(engine, Observation, rows,
                             ["city_id", "ts_utc", "source"],
                             ["pm25", "pm10", "no2", "o3", "so2", "co", "us_aqi", "eu_aqi", "kind"])
        # archive weather in two smaller chunks (archive API prefers <= 1y; fine)
        try:
            w = om.fetch_archive_weather(city_row.latitude, city_row.longitude, s, e)
            wrows = weather_payload_to_rows(city_row.id, w.get("hourly", {}))
            n_weather += bulk_upsert(engine, WeatherHourly, wrows, ["city_id", "ts_utc"],
                                     ["temp", "humidity", "wind_speed", "wind_dir", "precip", "pressure"])
        except RuntimeError as exc:
            log.warning("archive weather failed for %s %s..%s: %s", city_row.slug, s, e, exc)
        if with_hforecast:
            try:
                hf = om.fetch_historical_forecast_weather(city_row.latitude, city_row.longitude, s, e)
                df = pd.DataFrame(hf["hourly"])
                df["time"] = pd.to_datetime(df["time"], utc=True)
                df = df.rename(columns={api: col for api, col in WEATHER_MAP.items()})
                df.to_parquet(HFORECAST_PARQUET(city_row.slug))
            except RuntimeError as exc:
                log.warning("historical forecast weather failed for %s: %s", city_row.slug, exc)
        log.info("%s: %s..%s done (obs=%s)", city_row.slug, s, e, n_obs)
        cur = chunk_end + timedelta(days=1)
    return {"slug": city_row.slug, "obs": n_obs, "weather": n_weather, "from": earliest}


def common_earliest_cache(slug: str):
    from common import CACHE_DIR
    return CACHE_DIR / f"earliest_{slug}.json"


def HFORECAST_PARQUET(slug: str):
    from common import CACHE_DIR
    return CACHE_DIR / f"hforecast_{slug}.parquet"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", help="override start date YYYY-MM-DD")
    ap.add_argument("--end", default=date.today().isoformat())
    ap.add_argument("--slug", help="single city slug")
    ap.add_argument("--no-hforecast", action="store_true")
    args = ap.parse_args()

    with SessionLocal() as session:
        ensure_cities(session)
        if args.slug:
            cities = [session.query(City).filter_by(slug=args.slug).one()]
        else:
            cities = session.query(City).filter_by(is_configured=True).all()

    started = pd.Timestamp.utcnow()
    results = []
    with cf.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(backfill_city, c, args.start, args.end, not args.no_hforecast) for c in cities]
        for fut in cf.as_completed(futs):
            try:
                results.append(fut.result())
            except Exception as exc:  # keep going if one city fails
                log.error("city backfill failed: %s", exc)
    log.info("BACKFILL COMPLETE: %s", json.dumps(results, default=str))
    finished = pd.Timestamp.utcnow()
    log_run("backfill", started=started.to_pydatetime(), finished=finished.to_pydatetime(),
            rows=sum(r["obs"] for r in results), status="ok")


if __name__ == "__main__":
    main()
