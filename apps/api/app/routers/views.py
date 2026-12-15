from __future__ import annotations

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import City, Forecast, ModelRun, Observation
from app.services import agg
from app.services.aqi import scale_category
from app.schemas import (
    AccuracyPoint,
    AccuracyResponse,
    AccuracySummary,
    AccuracySummaryRow,
    CityOut,
    CompareResponse,
    CompareStats,
    HistoryPoint,
    MapPoint,
    MapPointsResponse,
    RankingRow,
    RankingsResponse,
)

router = APIRouter(tags=["views"])

RANGE_PRESETS = {"24h": 1, "7d": 7, "30d": 30, "1y": 365}


@agg.ttl_cache(300)
def _rankings_payload(range_key: str, scale: str):
    to = datetime.now(timezone.utc)
    frm = to - timedelta(days=RANGE_PRESETS.get(range_key, 7))
    cities = agg.list_configured()
    ranking = []
    for c in cities:
        obs = agg.load_observations_df(c.id, frm, to)
        aqi = agg.compute_aqi(obs, scale, "hourly")
        mean_aqi = round(float(aqi.mean()), 1) if len(aqi.dropna()) else None
        current = float(aqi.iloc[-1]) if len(aqi) else None
        if current is not None:
            cat, col = scale_category(current, scale)
        else:
            cat, col = None, None
        spark = aqi.resample("1D").mean() if len(aqi) else pd.Series(dtype="float64")
        spark = spark.tail(30)
        ranking.append(RankingRow(
            slug=c.slug, name=c.name, country=c.country or "",
            mean_aqi=mean_aqi, current_aqi=round(current) if current is not None else None,
            category=cat, color=col,
            sparkline=[round(float(v)) if np.isfinite(v) else None for v in spark.tolist()],
        ))
    ranking = [r for r in ranking if r.mean_aqi is not None]
    ranking.sort(key=lambda r: r.mean_aqi or 0)
    return {"ranking": ranking, "frm": frm, "to": to}


@router.get("/rankings", response_model=RankingsResponse)
def rankings(range_key: str = Query("30d", alias="range", pattern="^(24h|7d|30d|1y)$"),
             scale: str = Query("us", pattern="^(us|in)$")):
    payload = _rankings_payload(range_key, scale)
    return RankingsResponse(scale=scale, range=range_key, ranking=payload["ranking"])


@agg.ttl_cache(120)
def _map_points_payload(ts_iso: str | None, pollutant: str, scale: str):
    cities = agg.list_configured()
    target = pd.Timestamp(ts_iso, tz="UTC") if ts_iso else pd.Timestamp.now(tz="UTC").floor("h")
    points: list[MapPoint] = []
    for c in cities:
        obs = agg.load_observations_df(c.id, target.to_pydatetime() - timedelta(hours=6),
                                       target.to_pydatetime() + timedelta(hours=1))
        if obs.empty:
            continue
        row = obs.iloc[obs.index.get_indexer([target], method="nearest")[0]]
        ts = obs.index[obs.index.get_indexer([target], method="nearest")[0]]
        aqi_val = row.get("us_aqi") if pollutant == "aqi" else None
        if pollutant == "aqi":
            value = float(aqi_val) if pd.notna(aqi_val) else None
        else:
            v = row.get(pollutant)
            value = round(float(v), 1) if pd.notna(v) else None
        cat, col = (None, None)
        if pollutant == "aqi" and value is not None:
            cat, col = scale_category(value, scale)
        points.append(MapPoint(
            slug=c.slug, name=c.name, country=c.country or "",
            latitude=c.latitude, longitude=c.longitude,
            value=value, pollutant=pollutant,
            aqi=round(float(aqi_val)) if pd.notna(aqi_val) else None,
            category=cat, color=col, ts=ts.isoformat(),
        ))
    return {"points": points, "ts": target.isoformat()}


@router.get("/map/points", response_model=MapPointsResponse)
def map_points(ts: str | None = None,
               pollutant: str = Query("aqi", pattern="^(aqi|pm25|pm10|no2|o3|so2|co)$"),
               scale: str = Query("us", pattern="^(us|in)$")):
    payload = _map_points_payload(ts, pollutant, scale)
    return MapPointsResponse(pollutant=pollutant, scale=scale, ts=payload["ts"], points=payload["points"])


def _compare_series(cities: list[City], frm, to, scale: str, resolution: str):
    series = {}
    for c in cities:
        obs = agg.load_observations_df(c.id, frm, to)
        if obs.empty:
            series[c.slug] = []
            continue
        aqi = agg.compute_aqi(obs, scale, resolution)
        frame = obs[agg.CONC_COLS] if resolution == "hourly" else agg.daily_means(obs[agg.CONC_COLS])
        aqi = aqi.reindex(frame.index)
        local_tz = ZoneInfo(c.timezone)
        pts = []
        for ts, row in frame.iterrows():
            a = aqi.get(ts)
            pts.append({
                "ts": ts.isoformat(),
                "local": ts.tz_convert(local_tz).strftime("%Y-%m-%d %H:%M"),
                "aqi": round(float(a)) if a is not None and np.isfinite(a) else None,
                "values": {k: (round(float(v), 1) if pd.notna(v) else None) for k, v in row.items()},
            })
        series[c.slug] = pts
    return series


@router.get("/compare", response_model=CompareResponse)
def compare(cities: str = Query(..., description="Comma-separated city slugs (2-3)"),
            range_key: str = Query("30d", alias="range", pattern="^(24h|7d|30d|1y)$"),
            scale: str = Query("us", pattern="^(us|in)$")):
    slugs = [s.strip() for s in cities.split(",") if s.strip()][:3]
    if len(slugs) < 2:
        raise HTTPException(422, ("need_two_cities", "Pick at least two cities to compare"))
    city_objs = []
    for s in slugs:
        c = agg.city_by_slug(s)
        if not c:
            raise HTTPException(404, ("city_not_found", f"Unknown city slug: {s}"))
        city_objs.append(c)
    days = RANGE_PRESETS.get(range_key, 30)
    to = datetime.now(timezone.utc)
    frm = to - timedelta(days=days)
    resolution = "hourly" if days <= 7 else "daily"
    series = _compare_series(city_objs, frm, to, scale, resolution)

    hour_of_day, weekday, monthly, stats = {}, {}, {}, []
    for c in city_objs:
        obs = agg.load_observations_df(c.id, frm, to)
        if obs.empty:
            hour_of_day[c.slug] = [None] * 24
            weekday[c.slug] = [None] * 7
            monthly[c.slug] = [None] * 12
            continue
        aqi = agg.compute_aqi(obs, scale, "hourly")
        df = pd.DataFrame({"aqi": aqi}).dropna()
        df["h"] = df.index.tz_convert(c.timezone).hour
        df["d"] = df.index.tz_convert(c.timezone).dayofweek
        df["m"] = df.index.tz_convert(c.timezone).month
        hour_of_day[c.slug] = [round(float(df[df["h"] == h]["aqi"].mean()), 1) if (df["h"] == h).any() else None
                               for h in range(24)]
        weekday[c.slug] = [round(float(df[df["d"] == d]["aqi"].mean()), 1) if (df["d"] == d).any() else None
                           for d in range(7)]
        monthly[c.slug] = [round(float(df[df["m"] == m]["aqi"].mean()), 1) if (df["m"] == m).any() else None
                           for m in range(1, 13)]
        vals = df["aqi"]
        daily = df["aqi"].resample("1D").mean().dropna()
        days_above = int((daily > 100).sum()) if scale == "us" else int((daily > 200).sum())
        stats.append(CompareStats(
            slug=c.slug, name=c.name,
            mean=round(float(vals.mean()), 1) if len(vals) else None,
            median=round(float(vals.median()), 1) if len(vals) else None,
            max=round(float(vals.max()), 1) if len(vals) else None,
            days_above=days_above,
        ))
    rk = _rankings_payload(range_key, scale)["ranking"]
    return CompareResponse(
        cities=[CityOut(slug=c.slug, name=c.name, country=c.country or "", latitude=c.latitude,
                        longitude=c.longitude, timezone=c.timezone, is_configured=True)
                for c in city_objs],
        scale=scale, range=range_key, resolution=resolution,
        series=series, hour_of_day=hour_of_day, weekday=weekday, monthly=monthly,
        stats=stats, ranking=rk,
    )


@router.get("/accuracy", response_model=AccuracyResponse)
def accuracy(city: str, horizon: int = Query(24)):
    if horizon not in (24, 48, 72):
        raise HTTPException(422, ("bad_horizon", "Horizon must be 24, 48 or 72 hours"))
    c = agg.city_by_slug(city)
    if not c:
        raise HTTPException(404, ("city_not_found", "Unknown city slug"))
    with SessionLocal() as session:
        rows = session.execute(
            select(Forecast).where(Forecast.city_id == c.id, Forecast.horizon_h == horizon)
            .order_by(Forecast.issued_at.desc()).limit(30 * 1)
        ).scalars().all()
    if not rows:
        return AccuracyResponse(city=CityOut(slug=c.slug, name=c.name, country=c.country or "",
                                             latitude=c.latitude, longitude=c.longitude,
                                             timezone=c.timezone, is_configured=True),
                                horizon=horizon, points=[], rolling_mae_30d=[],
                                metrics={}, note="No stored forecasts for this horizon yet.")
    latest_issue = max(r.issued_at for r in rows)
    keep = [r for r in rows if r.issued_at >= latest_issue - timedelta(days=30)]
    obs = agg.load_observations_df(c.id, min(r.target_ts for r in keep) - timedelta(hours=1),
                                   max(r.target_ts for r in keep))
    points = []
    diffs = []
    for r in sorted(keep, key=lambda r: r.target_ts):
        actual_row = obs["pm25"].reindex([agg.to_utc(r.target_ts)]).dropna()
        actual = float(actual_row.iloc[0]) if len(actual_row) else None
        if actual is not None:
            diffs.append((agg.to_utc(r.target_ts), abs(r.pm25_p50 - actual)))
        points.append(AccuracyPoint(
            issued_at=agg.to_utc(r.issued_at).isoformat(),
            target_ts=agg.to_utc(r.target_ts).isoformat(),
            horizon_h=r.horizon_h, predicted=round(r.pm25_p50, 1),
            p10=round(r.pm25_p10, 1), p90=round(r.pm25_p90, 1),
            actual=round(actual, 1) if actual is not None else None,
        ))
    rolling = []
    if diffs:
        d = pd.DataFrame([(agg.to_utc(t), v) for t, v in diffs], columns=["ts", "ae"]).set_index("ts").sort_index()
        roll = d["ae"].rolling(30, min_periods=5).mean()
        for ts, v in roll.dropna().items():
            rolling.append({"ts": ts.isoformat(), "mae": round(float(v), 1)})
    mae = round(float(np.mean([x[1] for x in diffs])), 1) if diffs else None
    coverage = None
    covered = [1 if (r.pm25_p10 is not None and r.pm25_p90 is not None and
                     agg.to_utc(r.target_ts) in obs.index and
                     r.pm25_p10 <= obs["pm25"].get(agg.to_utc(r.target_ts), np.nan) <= r.pm25_p90) else 0
               for r in keep]
    valid = [x for x in covered if x is not None]
    if valid:
        coverage = round(float(np.mean(valid)), 3)
    return AccuracyResponse(
        city=CityOut(slug=c.slug, name=c.name, country=c.country or "", latitude=c.latitude,
                     longitude=c.longitude, timezone=c.timezone, is_configured=True),
        horizon=horizon, points=points, rolling_mae_30d=rolling,
        metrics={"mae_at_horizon": mae, "coverage80": coverage},
        note="Predictions use the promoted model issued at the recorded time; "
             "actuals are the stored modeled values for the target hour.",
    )


@agg.ttl_cache(600)
def _accuracy_summary_payload():
    with SessionLocal() as session:
        run = session.scalars(select(ModelRun).order_by(ModelRun.trained_at.desc())).first()
    if run is None:
        return None
    return run


@router.get("/accuracy/summary", response_model=AccuracySummary)
def accuracy_summary():
    run = _accuracy_summary_payload()
    if run is None:
        raise HTTPException(404, ("no_model", "No trained model recorded yet"))
    metrics = run.metrics or {}
    rows = []
    for h in (24, 48, 72):
        fold_b = None
        for f in metrics.get("folds", []):
            if f.get("h" + str(h)):
                fold_b = f["h" + str(h)]
        if fold_b:
            rows.append(AccuracySummaryRow(
                horizon=h, mae_model=fold_b.get("mae"), rmse=None,
                mae_persistence=fold_b.get("mae_persistence"),
                mae_cams=fold_b.get("mae_cams"), coverage80=fold_b.get("coverage80"),
            ))
    baseline_wins = []
    # honesty check from stored walk-forward forecasts vs better baseline
    to = datetime.now(timezone.utc)
    frm = to - timedelta(days=31)
    cities = agg.list_configured()
    for c in cities:
        with SessionLocal() as session:
            fc = session.execute(select(Forecast).where(
                Forecast.city_id == c.id, Forecast.issued_at >= frm, Forecast.horizon_h.in_((24, 48, 72))
            )).scalars().all()
        if not fc:
            continue
        obs = agg.load_observations_df(c.id, frm - timedelta(hours=1), to)
        if obs.empty:
            continue
        by_h = {}
        for r in fc:
            actual = obs["pm25"].get(agg.to_utc(r.target_ts))
            if pd.isna(actual):
                continue
            pers = obs["pm25"].get(agg.to_utc(r.target_ts) - pd.Timedelta(hours=24))
            by_h.setdefault(r.horizon_h, []).append((abs(r.pm25_p50 - actual),
                                                     abs(pers - actual) if pd.notna(pers) else None))
        for h, triples in by_h.items():
            mae_model = float(np.mean([t[0] for t in triples]))
            pers = [t[1] for t in triples if t[1] is not None]
            mae_pers = float(np.mean(pers)) if pers else None
            if mae_pers is not None and mae_pers < mae_model:
                baseline_wins.append({"city": c.slug, "horizon": h,
                                      "mae_model": round(mae_model, 1), "mae_persistence": round(mae_pers, 1)})
    return AccuracySummary(
        model_version=run.version, model_choice=run.kind, rows=rows,
        cities_where_baseline_wins=baseline_wins, validation=metrics,
    )
