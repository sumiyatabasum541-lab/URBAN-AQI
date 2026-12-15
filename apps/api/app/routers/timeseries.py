from __future__ import annotations

import io
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import City, Forecast
from app.services import agg
from app.services.aqi import (
    GUIDELINES_UG,
    scale_category,
    us_aqi_from_pm25,
)
from app.schemas import (
    BestTime,
    CityOut,
    ForecastPoint,
    ForecastResponse,
    HistoryPoint,
    HistoryResponse,
    PatternSeries,
    PatternsResponse,
    StripeDay,
    StripesResponse,
    WeatherRelation,
)

router = APIRouter(tags=["timeseries"])

MAX_RANGE_DAYS = 400
RANGE_PRESETS = {"24h": 1, "7d": 7, "30d": 30, "1y": 365}

POLLUTANTS = ("pm25", "pm10", "no2", "o3", "so2", "co")


def _city_or_404(slug: str) -> City:
    city = agg.city_by_slug(slug)
    if not city:
        raise HTTPException(404, ("city_not_found", "Unknown city slug"))
    return city


def _resolve_range(from_s: str | None, to_s: str | None, preset: str | None) -> tuple[datetime, datetime]:
    to = pd.Timestamp(to_s, tz="UTC").to_pydatetime() if to_s else datetime.now(timezone.utc)
    if from_s:
        frm = pd.Timestamp(from_s, tz="UTC").to_pydatetime()
    elif preset:
        frm = to - timedelta(days=RANGE_PRESETS.get(preset, 7))
    else:
        frm = to - timedelta(days=7)
    if (to - frm) > timedelta(days=MAX_RANGE_DAYS):
        raise HTTPException(422, ("range_too_large", f"Maximum history range is {MAX_RANGE_DAYS} days"))
    return frm, to


@agg.ttl_cache(300)
def _history_payload(slug: str, frm_iso: str, to_iso: str, scale: str, resolution: str):
    city = _city_or_404(slug)
    frm = pd.Timestamp(frm_iso).to_pydatetime()
    to = pd.Timestamp(to_iso).to_pydatetime()
    obs = agg.load_observations_df(city.id, frm, to)
    if obs.empty:
        return {"city": city, "points": [], "weather": []}
    aqi = agg.compute_aqi(obs, scale, resolution)
    if resolution == "daily":
        frame = agg.daily_means(obs[agg.CONC_COLS])
    else:
        frame = obs[agg.CONC_COLS]
    local_tz = ZoneInfo(city.timezone)
    points = []
    aqi = aqi.reindex(frame.index)
    for ts, row in frame.iterrows():
        a = aqi.get(ts)
        points.append({
            "ts": ts.isoformat(),
            "local": ts.tz_convert(local_tz).strftime("%Y-%m-%d %H:%M"),
            "aqi": round(float(a)) if a is not None and np.isfinite(a) else None,
            "values": {k: (round(float(v), 1) if pd.notna(v) else None) for k, v in row.items()},
        })
    wx = agg.load_weather_df(city.id, frm, to)
    weather = []
    for ts, row in wx.iterrows():
        weather.append({
            "ts": ts.isoformat(),
            "temp": row["temp"], "humidity": row["humidity"], "wind_speed": row["wind_speed"],
            "precip": row["precip"], "pressure": row["pressure"], "blh": row["blh"],
        })
    return {"city": city, "points": points, "weather": weather}


@router.get("/cities/{slug}/history", response_model=HistoryResponse)
def history(slug: str, from_: str | None = Query(None, alias="from"), to: str | None = None,
            preset: str = Query("7d", pattern="^(24h|7d|30d|1y)$"),
            scale: str = Query("us", pattern="^(us|in)$"),
            resolution: str = Query("hourly", pattern="^(hourly|daily)$")):
    frm, to_ts = _resolve_range(from_, to, preset)
    if resolution == "daily" and (to_ts - frm) > timedelta(days=200):
        # daily aggregation over very long ranges is fine, cap for safety
        pass
    payload = _history_payload(slug, frm.isoformat(), to_ts.isoformat(), scale, resolution)
    city = payload["city"]
    return HistoryResponse(
        city=CityOut(**_city_out_fields(city)), scale=scale, resolution=resolution,
        points=payload["points"], weather=payload["weather"] if resolution == "hourly" else None,
    )


def _city_out_fields(c: City) -> dict:
    return dict(slug=c.slug, name=c.name, country=c.country or "", latitude=c.latitude,
                longitude=c.longitude, timezone=c.timezone, is_configured=bool(c.is_configured),
                external=not c.is_configured)


@agg.ttl_cache(900)
def _stripes_payload(slug: str, year: int):
    city = _city_or_404(slug)
    frm = datetime(year, 1, 1, tzinfo=timezone.utc)
    to = datetime(year, 12, 31, 23, 59, tzinfo=timezone.utc)
    today = datetime.now(timezone.utc)
    to = min(to, today)
    obs = agg.load_observations_df(city.id, frm, to)
    if obs.empty:
        return {"city": city, "days": []}
    daily = agg.daily_means(obs[agg.CONC_COLS])
    days = []
    for ts, row in daily.iterrows():
        if pd.isna(row["pm25"]) and pd.isna(row["pm10"]):
            continue
        pm25 = None if pd.isna(row["pm25"]) else round(float(row["pm25"]), 1)
        aqi = us_aqi_from_pm25(row["pm25"])
        # US stripes follow the EPA daily method (max sub-index over daily means)
        try:
            from app.services.aqi import us_aqi_from_concentrations
            aqi = us_aqi_from_concentrations({k: row[k] for k in agg.CONC_COLS}).aqi
        except ValueError:
            aqi = None
        category, color = (None, None) if aqi is None else scale_category(float(aqi), "us")
        days.append({
            "date": ts.strftime("%Y-%m-%d"), "aqi": int(aqi) if aqi is not None else None,
            "pm25": pm25, "category": category, "color": color,
        })
    return {"city": city, "days": days}


@router.get("/cities/{slug}/stripes", response_model=StripesResponse)
def stripes(slug: str, year: int | None = None):
    city = _city_or_404(slug)
    y = year or datetime.now(timezone.utc).year
    if y < 2000 or y > 2100:
        raise HTTPException(422, ("bad_year", "Year must be between 2000 and 2100"))
    payload = _stripes_payload(slug, y)
    return StripesResponse(city=CityOut(**_city_out_fields(city)), year=y, days=payload["days"])


@agg.ttl_cache(600)
def _patterns_payload(slug: str, scale: str):
    city = _city_or_404(slug)
    to = datetime.now(timezone.utc)
    frm = to - timedelta(days=365)
    obs = agg.load_observations_df(city.id, frm, to)
    if obs.empty:
        return {"city": city, "hour_of_day": [], "weekday": [], "monthly": [], "summaries": {}}
    aqi = agg.compute_aqi(obs, scale, "hourly")
    df = pd.DataFrame({"aqi": aqi, "pm25": obs["pm25"]}).dropna(subset=["aqi"])
    df["hour"] = df.index.tz_convert(city.timezone).hour
    df["dow"] = df.index.tz_convert(city.timezone).dayofweek
    df["month"] = df.index.tz_convert(city.timezone).month

    def agg_group(g, key):
        return PatternSeries(key=int(key),
                             aqi_mean=round(float(g["aqi"].mean()), 1) if len(g) else None,
                             pm25_mean=round(float(g["pm25"].mean()), 1) if g["pm25"].count() else None)

    hour_of_day = [agg_group(df[df["hour"] == h], h) for h in range(24)]
    weekday = [agg_group(df[df["dow"] == d], d) for d in range(7)]
    monthly = [agg_group(df[df["month"] == m], m) for m in range(1, 13)]

    summaries = {}
    months = {m: monthly[m - 1] for m in range(1, 13) if monthly[m - 1].aqi_mean is not None}
    if months:
        hi = max(months, key=lambda m: months[m].pm25_mean or 0)
        lo = min(months, key=lambda m: months[m].pm25_mean if months[m].pm25_mean is not None else 1e9)
        month_names = ["January", "February", "March", "April", "May", "June", "July",
                       "August", "September", "October", "November", "December"]
        summaries["monthly"] = (f"PM2.5 tends to be highest in {month_names[hi-1]} "
                                f"and lowest in {month_names[lo-1]}.")
    hours = {h: hour_of_day[h] for h in range(24) if hour_of_day[h].aqi_mean is not None}
    if hours:
        hi_h = max(hours, key=lambda h: hours[h].aqi_mean or 0)
        lo_h = min(hours, key=lambda h: hours[h].aqi_mean if hours[h].aqi_mean is not None else 1e9)
        summaries["hour"] = (f"Air quality is usually worst around {hi_h:02d}:00 "
                             f"and best around {lo_h:02d}:00 local time.")
    dows = {d: weekday[d] for d in range(7) if weekday[d].aqi_mean is not None}
    if dows:
        names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
        hi_d = max(dows, key=lambda d: dows[d].aqi_mean or 0)
        lo_d = min(dows, key=lambda d: dows[d].aqi_mean if dows[d].aqi_mean is not None else 1e9)
        summaries["weekday"] = (f"{names[hi_d]} tends to be the most polluted day of the week; "
                                f"{names[lo_d]} the cleanest.")
    return {"city": city, "hour_of_day": hour_of_day, "weekday": weekday, "monthly": monthly,
            "summaries": summaries}


@router.get("/cities/{slug}/patterns", response_model=PatternsResponse)
def patterns(slug: str, scale: str = Query("us", pattern="^(us|in)$")):
    payload = _patterns_payload(slug, scale)
    return PatternsResponse(city=CityOut(**_city_out_fields(payload["city"])), scale=scale,
                            hour_of_day=payload["hour_of_day"], weekday=payload["weekday"],
                            monthly=payload["monthly"], summaries=payload["summaries"])


@agg.ttl_cache(600)
def _weather_relation_payload(slug: str):
    city = _city_or_404(slug)
    to = datetime.now(timezone.utc)
    frm = to - timedelta(days=365)
    obs = agg.load_observations_df(city.id, frm, to)
    wx = agg.load_weather_df(city.id, frm, to)
    if obs.empty or wx.empty:
        return None
    df = pd.DataFrame({"pm25": obs["pm25"], "wind": wx["wind_speed"], "precip": wx["precip"]}).dropna(
        subset=["pm25", "wind"])
    corr = float(df["pm25"].corr(df["wind"])) if len(df) > 30 else None
    # subsample scatter to keep the payload small
    if len(df) > 1500:
        df_sc = df.sample(1500, random_state=1)
    else:
        df_sc = df
    scatter = [{"wind": round(float(r.wind), 1), "pm25": round(float(r.pm25), 1)} for r in df_sc.itertuples()]
    df["rain"] = df["precip"].fillna(0) > 0.1
    rainy = df[df["rain"]]["pm25"]
    dry = df[~df["rain"]]["pm25"]
    rain_vs_dry = {
        "rainy_mean_pm25": round(float(rainy.mean()), 1) if rainy.count() > 5 else None,
        "dry_mean_pm25": round(float(dry.mean()), 1) if dry.count() > 5 else None,
        "rainy_hours": int(rainy.count()),
        "dry_hours": int(dry.count()),
    }
    return {"city": city, "scatter": scatter, "rain_vs_dry": rain_vs_dry, "correlation": corr}


@router.get("/cities/{slug}/weather-relation", response_model=WeatherRelation)
def weather_relation(slug: str):
    payload = _weather_relation_payload(slug)
    if payload is None:
        raise HTTPException(404, ("no_data", "Not enough paired weather and air quality data"))
    return WeatherRelation(city=CityOut(**_city_out_fields(payload["city"])),
                           scatter=payload["scatter"], rain_vs_dry=payload["rain_vs_dry"],
                           correlation_wind_pm25=payload["correlation"])


@router.get("/cities/{slug}/forecast", response_model=ForecastResponse)
def forecast(slug: str):
    city = _city_or_404(slug)
    with SessionLocal() as session:
        latest_issued = session.scalars(
            select(Forecast.issued_at).where(Forecast.city_id == city.id)
            .order_by(Forecast.issued_at.desc()).limit(1)
        ).first()
        if latest_issued is None:
            return ForecastResponse(city=CityOut(**_city_out_fields(city)), issued_at=None,
                                    model_version=None, points=[], best_time_outside=None,
                                    note="No forecast issued yet; the daily forecast job will fill this in.")
        rows = session.execute(
            select(Forecast).where(Forecast.city_id == city.id, Forecast.issued_at == latest_issued)
            .order_by(Forecast.target_ts)
        ).scalars().all()
    local_tz = ZoneInfo(city.timezone)
    points: list[ForecastPoint] = []
    for r in rows:
        ts = agg.to_utc(r.target_ts)
        a50, a10, a90 = us_aqi_from_pm25(r.pm25_p50), us_aqi_from_pm25(r.pm25_p10), us_aqi_from_pm25(r.pm25_p90)
        cat, col = (None, None)
        if a50 is not None:
            cat, col = scale_category(float(a50), "us")
        points.append(ForecastPoint(
            target_ts=agg.to_utc(r.target_ts).isoformat(),
            local=ts.tz_convert(local_tz).strftime("%Y-%m-%d %H:%M"),
            horizon_h=r.horizon_h,
            pm25_p10=round(r.pm25_p10, 1), pm25_p50=round(r.pm25_p50, 1), pm25_p90=round(r.pm25_p90, 1),
            aqi_p50=a50, aqi_p10=a10, aqi_p90=a90, category=cat, color=col,
        ))
    # best time to go outside: lowest forecast AQI hour between 06:00 and 22:00 local
    best = None
    candidates = []
    for p in points:
        loc = agg.to_utc(p.target_ts).tz_convert(local_tz)
        if 6 <= loc.hour <= 22 and p.aqi_p50 is not None:
            candidates.append((p.aqi_p50, p))
    if candidates:
        a, p = min(candidates, key=lambda c: c[0])
        loc = agg.to_utc(p.target_ts).tz_convert(local_tz)
        best = BestTime(start=p.target_ts, end=None,
                        local_label=loc.strftime("%A %H:%M"), aqi=p.aqi_p50)
    return ForecastResponse(city=CityOut(**_city_out_fields(city)),
                            issued_at=agg.to_utc(latest_issued).isoformat(),
                            model_version=rows[0].model_version if rows else None,
                            points=points, best_time_outside=best)


@router.get("/export/{slug}.csv")
def export_csv(slug: str, from_: str | None = Query(None, alias="from"), to: str | None = None):
    city = _city_or_404(slug)
    frm, to_ts = _resolve_range(from_, to, None)
    obs = agg.load_observations_df(city.id, frm, to_ts)
    if obs.empty:
        raise HTTPException(404, ("no_data", "No data in the requested range"))
    df = obs.reset_index()
    df["local_time"] = pd.DatetimeIndex(df["ts_utc"]).tz_convert(city.timezone).strftime("%Y-%m-%d %H:%M")
    buf = io.StringIO()
    df.to_csv(buf, index=False, columns=["ts_utc", "local_time", "source", "kind", *agg.CONC_COLS, "us_aqi", "eu_aqi"])
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{slug}_aqi.csv"',
                                      "Cache-Control": "public, max-age=600"})
