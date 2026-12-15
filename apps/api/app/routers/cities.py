from __future__ import annotations

import time as _time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx
import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import City, Forecast, Observation
from app.services import agg
from app.services.aqi import (
    GUIDELINES_UG,
    POLLUTANT_LABELS,
    health_note,
    naqi_category,
    naqi_from_averages,
    us_aqi_from_concentrations,
    us_category,
)
from app.schemas import CityList, CityOut, CurrentResponse, PollutantValue

router = APIRouter(prefix="/cities", tags=["cities"])

GEOCODE_CACHE: dict[str, tuple[float, list[dict]]] = {}


def _city_out(c: City, external: bool = False) -> CityOut:
    return CityOut(slug=c.slug, name=c.name, country=c.country or "", latitude=c.latitude,
                   longitude=c.longitude, timezone=c.timezone, is_configured=bool(c.is_configured),
                   external=external)


@router.get("", response_model=CityList)
def list_cities(q: str | None = None):
    cities = agg.list_configured()
    if not q:
        return CityList(cities=[_city_out(c) for c in cities])
    ql = q.lower().strip()
    matches = [c for c in cities if ql in c.name.lower() or ql in (c.country or "").lower()]
    return CityList(cities=[_city_out(c) for c in matches] + _geocode_external(q, cities))


def _geocode_external(q: str, cities: list[City]) -> list[CityOut]:
    cached = GEOCODE_CACHE.get(q.lower())
    if cached and _time.time() - cached[0] < 86400:
        results = cached[1]
    else:
        try:
            results = httpx.get(
                "https://geocoding-api.open-meteo.com/v1/search",
                params={"name": q, "count": 6, "language": "en", "format": "json"},
                timeout=8.0,
            ).json().get("results", []) or []
            GEOCODE_CACHE[q.lower()] = (_time.time(), results)
        except Exception:
            results = []
    configured = {(round(c.latitude, 1), round(c.longitude, 1)) for c in cities}
    out: list[CityOut] = []
    for r in results:
        if (round(r["latitude"], 1), round(r["longitude"], 1)) in configured:
            continue
        out.append(CityOut(slug=f"ext-{r['id']}", name=r["name"], country=r.get("country", ""),
                           latitude=r["latitude"], longitude=r["longitude"],
                           timezone=r.get("timezone", "UTC"), is_configured=False, external=True))
    return out[:5]


class OnDemandCity(BaseModel):
    name: str
    latitude: float
    longitude: float
    timezone: str | None = None
    country: str | None = None


@router.post("/on-demand", response_model=CityOut)
def create_on_demand_city(body: OnDemandCity):
    """Fetch a non-configured city on demand: the last ~92 days of modeled data
    (the provider's rolling window). The city is flagged as on-demand."""
    import re
    import sys as _sys
    from pathlib import Path as _Path

    PIPELINE = _Path(__file__).resolve().parents[4] / "pipeline"
    if str(PIPELINE) not in _sys.path:
        _sys.path.insert(0, str(PIPELINE))
    try:
        import openmeteo as om
        from backfill import aq_payload_to_rows
        from common import bulk_upsert
    except ImportError:
        raise HTTPException(503, ("pipeline_unavailable", "On-demand ingestion is not available on this host"))

    slug = re.sub(r"[^a-z0-9]+", "-", body.name.lower()).strip("-")[:60] or f"ext-{int(body.latitude * 1000)}"
    with SessionLocal() as session:
        existing = session.scalars(select(City).where(City.slug == slug)).first()
        if existing:
            return _city_out(existing)
        city = City(slug=slug, name=body.name, country=body.country or "", latitude=body.latitude,
                    longitude=body.longitude, timezone=body.timezone or "UTC", is_configured=False)
        session.add(city)
        session.commit()
        session.refresh(city)
    try:
        from datetime import datetime, timezone as _tz
        from app.core.db import engine
        aq = om.fetch_air_quality(city.latitude, city.longitude, past_days=92)
        rows = aq_payload_to_rows(city.id, aq.get("hourly", {}))
        now_utc = datetime.now(_tz.utc)
        rows = [r for r in rows if r["ts_utc"] <= now_utc]  # drop forecast hours
        bulk_upsert(engine, Observation, rows, ["city_id", "ts_utc", "source"],
                    ["pm25", "pm10", "no2", "o3", "so2", "co", "us_aqi", "eu_aqi", "kind"])
    except Exception as exc:
        raise HTTPException(502, ("ingest_failed", f"Could not fetch data for this place: {exc}"))
    return _city_out(city)


@router.get("/{slug}/current", response_model=CurrentResponse)
def current(slug: str, scale: str = Query("us", pattern="^(us|in)$")):
    city = agg.city_by_slug(slug)
    if not city:
        raise HTTPException(404, ("city_not_found", "Unknown city slug"))
    to = datetime.now(timezone.utc)
    obs = agg.load_observations_df(city.id, to - timedelta(days=3), to)
    if obs.empty:
        raise HTTPException(404, ("no_data", "No observations stored for this city yet"))
    latest = obs.iloc[-1]
    updated = obs.index[-1]

    if scale == "us":
        if pd.notna(latest.get("us_aqi")):
            aqi = float(latest["us_aqi"])
        else:
            res = us_aqi_from_concentrations({k: latest.get(k) for k in agg.CONC_COLS})
            aqi = float(res.aqi)
        category, color = us_category(aqi)
        dominant = agg.dominant_pollutant_us({k: latest.get(k) for k in agg.CONC_COLS})
        complete = True
    else:
        window = obs.tail(24)
        prepared = {
            "pm25_24h": window["pm25"].mean() if window["pm25"].count() >= 18 else None,
            "pm10_24h": window["pm10"].mean() if window["pm10"].count() >= 18 else None,
            "no2_24h": window["no2"].mean() if window["no2"].count() >= 18 else None,
            "so2_24h": window["so2"].mean() if window["so2"].count() >= 18 else None,
            "co_8h_mg": (window["co"].tail(8).mean() / 1000.0) if window["co"].tail(8).count() >= 6 else None,
            "o3_8h": window["o3"].tail(8).mean() if window["o3"].tail(8).count() >= 6 else None,
        }
        res = naqi_from_averages(**prepared)
        if res is None:
            aqi, category, color, dominant, complete = None, None, None, None, False
        else:
            aqi = float(res.aqi)
            category, color = naqi_category(aqi)
            dominant = POLLUTANT_LABELS.get(res.dominant, res.dominant)
            complete = True

    pollutants = {}
    for col in agg.CONC_COLS:
        pollutants[col] = PollutantValue(
            value=round(float(latest[col]), 1) if pd.notna(latest.get(col)) else None,
            unit="ug/m3",
            guideline=GUIDELINES_UG[col],
        )

    measured = obs[obs["kind"] == "measured"]
    if not measured.empty and measured.index[-1] >= to - timedelta(hours=3):
        kind = "measured"
        source = str(measured.iloc[-1]["source"])
    else:
        kind = str(latest["kind"])
        source = str(latest["source"])
    label_source = "CAMS (Open-Meteo)" if "cams" in source else source

    with SessionLocal() as session:
        forecast_available = session.scalars(
            select(Forecast.id).where(Forecast.city_id == city.id).limit(1)
        ).first() is not None

    local_tz = ZoneInfo(city.timezone)
    return CurrentResponse(
        city=_city_out(city),
        aqi=round(aqi) if aqi is not None else None,
        category=category, color=color, scale=scale, dominant_pollutant=dominant,
        data_complete=complete, kind=kind, source=label_source,
        updated_at=updated.isoformat(),
        updated_local=pd.Timestamp(updated).tz_convert(local_tz).strftime("%Y-%m-%d %H:%M %Z"),
        timezone=city.timezone,
        health_note=(health_note(category or "", scale) if category
                     else "Data is incomplete for the Indian scale; pollutant concentrations are shown instead."),
        pollutants=pollutants,
        forecast_available=forecast_available,
    )
