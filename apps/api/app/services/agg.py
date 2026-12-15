"""Data aggregation + scale-aware AQI computation for the API.

Scale logic (documented in docs/DECISIONS.md):
- US scale, hourly values: use the provider's stored us_aqi (verified to be the
  EPA 2024 table on a 24h rolling mean of PM2.5, mean abs diff ~1.9 points).
  Fallback: computed from concentrations when the provider value is missing.
- US scale, daily values: EPA 2024 breakpoints on daily mean concentrations
  (max sub-index across pollutants), which is the EPA daily reporting method.
- Indian NAQI: CPCB method from rolling averages computed on stored hourly data
  (24h for PM/NO2/SO2, 8h for CO/O3); needs >= 3 pollutants incl. one PM.
"""
from __future__ import annotations

import time
import functools
from datetime import datetime, timedelta

import numpy as np
import pandas as pd
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import City, Observation, WeatherHourly
from app.services.aqi import (
    naqi_from_averages,
    naqi_category,
    us_aqi_from_concentrations,
    us_category,
    scale_category,
    POLLUTANT_LABELS,
    GUIDELINES_UG,
)

CONC_COLS = ["pm25", "pm10", "no2", "o3", "so2", "co"]


def ttl_cache(seconds: int):
    """In-memory TTL cache for expensive aggregates."""
    def deco(fn):
        store: dict = {}

        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            key = (fn.__name__, args, tuple(sorted(kwargs.items())))
            now = time.time()
            hit = store.get(key)
            if hit and now - hit[0] < seconds:
                return hit[1]
            value = fn(*args, **kwargs)
            # bound memory: keep at most 512 entries
            if len(store) > 512:
                oldest = min(store, key=lambda k: store[k][0])
                store.pop(oldest, None)
            store[key] = (now, value)
            return value
        return wrapper
    return deco


def to_utc(ts) -> pd.Timestamp:
    """SQLite stores naive datetimes; treat them as UTC."""
    t = pd.Timestamp(ts)
    return t.tz_localize("UTC") if t.tzinfo is None else t.tz_convert("UTC")


def city_by_slug(slug: str) -> City | None:
    with SessionLocal() as session:
        return session.scalars(select(City).where(City.slug == slug)).first()


def list_configured() -> list[City]:
    with SessionLocal() as session:
        return list(session.scalars(select(City).where(City.is_configured)).all())


def load_observations_df(city_id: int, from_ts: datetime, to_ts: datetime) -> pd.DataFrame:
    with SessionLocal() as session:
        q = select(Observation).where(
            Observation.city_id == city_id,
            Observation.ts_utc >= from_ts,
            Observation.ts_utc <= to_ts,
        ).order_by(Observation.ts_utc)
        rows = session.execute(q).scalars().all()
    if not rows:
        return pd.DataFrame(columns=["ts_utc", "pm25", "pm10", "no2", "o3", "so2", "co", "us_aqi", "eu_aqi", "source", "kind"])
    df = pd.DataFrame([{
        "ts_utc": r.ts_utc, "pm25": r.pm25, "pm10": r.pm10, "no2": r.no2, "eu_aqi": r.eu_aqi,
        "o3": r.o3, "so2": r.so2, "co": r.co, "us_aqi": r.us_aqi,
        "source": r.source, "kind": r.kind,
    } for r in rows])
    df["ts_utc"] = pd.to_datetime(df["ts_utc"], utc=True)
    return df.set_index("ts_utc").sort_index()


def load_weather_df(city_id: int, from_ts: datetime, to_ts: datetime) -> pd.DataFrame:
    with SessionLocal() as session:
        rows = session.execute(
            select(WeatherHourly).where(
                WeatherHourly.city_id == city_id,
                WeatherHourly.ts_utc >= from_ts,
                WeatherHourly.ts_utc <= to_ts,
            ).order_by(WeatherHourly.ts_utc)
        ).scalars().all()
    if not rows:
        return pd.DataFrame(columns=["temp", "humidity", "wind_speed", "wind_dir", "precip", "pressure", "blh"])
    wdf = pd.DataFrame([{
        "temp": r.temp, "humidity": r.humidity, "wind_speed": r.wind_speed,
        "wind_dir": r.wind_dir, "precip": r.precip, "pressure": r.pressure, "blh": r.blh,
    } for r in rows])
    wdf.index = pd.to_datetime([r.ts_utc for r in rows], utc=True)
    wdf.index.name = "ts_utc"
    return wdf.sort_index()


def _naqi_from_avg_rows(df: pd.DataFrame, pm_windows: dict) -> pd.Series:
    """CPCB NAQI row-wise from prepared average columns."""
    def row_naqi(row):
        res = naqi_from_averages(
            pm25_24h=row[0], pm10_24h=row[1], no2_24h=row[2], so2_24h=row[3],
            co_8h_mg=row[4], o3_8h=row[5],
        )
        return None if res is None else res.aqi
    cols = [df["pm25"], df["pm10"], df["no2"], df["so2"], df["co"], df["o3"]]
    out = [row_naqi(r) for r in zip(*cols)]
    return pd.Series(out, index=df.index)


def _naqi_hourly(df: pd.DataFrame) -> pd.Series:
    """CPCB NAQI from rolling averages on the hourly frame."""
    if df.empty:
        return pd.Series(dtype="float64")
    prepared = pd.DataFrame(index=df.index)
    prepared["pm25"] = df["pm25"].rolling(24, min_periods=18).mean()
    prepared["pm10"] = df["pm10"].rolling(24, min_periods=18).mean()
    prepared["no2"] = df["no2"].rolling(24, min_periods=18).mean()
    prepared["so2"] = df["so2"].rolling(24, min_periods=18).mean()
    prepared["co"] = df["co"].rolling(8, min_periods=6).mean() / 1000.0  # ug/m3 -> mg/m3
    prepared["o3"] = df["o3"].rolling(8, min_periods=6).mean()
    return _naqi_from_avg_rows(prepared, None)


def _naqi_daily(daily: pd.DataFrame) -> pd.Series:
    """CPCB NAQI on daily means (24h averages by construction; O3/CO use their
    daily means as the best available approximation of the 8h rule)."""
    if daily.empty:
        return pd.Series(dtype="float64")
    prepared = daily.copy()
    prepared["co"] = daily["co"] / 1000.0
    return _naqi_from_avg_rows(prepared, None)



def daily_means(df: pd.DataFrame, min_hours: int = 18) -> pd.DataFrame:
    """Daily means that require at least `min_hours` of data per day."""
    g = df.resample("1D")
    daily = g.mean()
    cnt = g.count()
    daily[cnt < min_hours] = np.nan
    return daily

def compute_aqi(df: pd.DataFrame, scale: str, resolution: str) -> pd.Series:
    """Returns a Series of display AQI values for the frame."""
    if df.empty:
        return pd.Series(dtype="float64")
    if scale == "in":
        if resolution == "daily":
            daily = daily_means(df[CONC_COLS])
            return _naqi_daily(daily)
        return _naqi_hourly(df)
    # US scale
    if resolution == "daily":
        daily = daily_means(df[CONC_COLS])
        def row_us(row):
            if row.isna().all():
                return None
            try:
                return float(us_aqi_from_concentrations(row.to_dict()).aqi)
            except ValueError:
                return None
        return daily.apply(row_us, axis=1).dropna()
    # hourly: stored provider value first (24h-mean basis, agrees with provider)
    stored = df["us_aqi"].dropna()
    if len(stored) >= len(df) * 0.6:
        return stored
    def row_us(row):
        if row.isna().all():
            return None
        try:
            return float(us_aqi_from_concentrations(row.to_dict()).aqi)
        except ValueError:
            return None
    return df[CONC_COLS].apply(row_us, axis=1).dropna()


def dominant_pollutant_us(conc: dict) -> str | None:
    try:
        res = us_aqi_from_concentrations({k: conc.get(k) for k in CONC_COLS})
        return POLLUTANT_LABELS.get(res.dominant, res.dominant)
    except ValueError:
        return None


def dominant_pollutant_naqi(avg_conc: dict) -> tuple[str | None, bool]:
    """Returns (label, complete). complete=False when the CPCB rule is not met."""
    res = naqi_from_averages(**avg_conc)
    if res is None:
        return None, False
    return POLLUTANT_LABELS.get(res.dominant, res.dominant), True


def local_time(ts: datetime, tz_name: str) -> str:
    return pd.Timestamp(ts).tz_convert(tz_name).isoformat()


def parse_date(s: str | None, default: datetime) -> datetime:
    if not s:
        return default
    try:
        return pd.Timestamp(s, tz="UTC").to_pydatetime() if len(s) > 10 else \
            pd.Timestamp(s).tz_localize("UTC").to_pydatetime()
    except Exception:
        return default
