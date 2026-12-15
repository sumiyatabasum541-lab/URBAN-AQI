"""Issue 72-hour PM2.5 forecasts for every configured city.

Loads the promoted model artifact (DB or pipeline/models), fetches the live
CAMS air-quality forecast and live weather forecast for target-time features,
builds features with the same leakage rules as training, and stores
p10/p50/p90 quantile forecasts. Runs twice daily from GitHub Actions.

Usage: python forecast.py            # issue at the current hour
       python forecast.py --at 2026-12-14T12:00Z   # historical issue (testing)
"""
from __future__ import annotations

import argparse
import json
import logging
from datetime import timedelta

import lightgbm as lgb
import numpy as np
import pandas as pd
from sqlalchemy import select

from common import SessionLocal, City, Forecast, ModelArtifact, MODELS_DIR, engine, bulk_upsert, ensure_cities
import features as F
import openmeteo as om

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("forecast")


def load_promoted_model() -> tuple[str, str, dict]:
    with SessionLocal() as session:
        run = session.scalars(select(ModelArtifact).order_by(ModelArtifact.created_at.desc())).first()
    if run:
        return run.version, run.blob, json.loads(run.blob)
    meta = json.loads((MODELS_DIR / "meta.json").read_text())
    version = meta["version"]
    return version, (MODELS_DIR / f"{version}.json").read_text(), json.loads((MODELS_DIR / f"{version}.json").read_text())


def unpack_artifacts(artifacts: dict) -> dict[str, dict[float, lgb.Booster]]:
    """{'global' or slug: 'b1===b2===b3'} -> {key: {0.1: booster, 0.5: .., 0.9: ..}}"""
    out = {}
    quantiles = (0.1, 0.5, 0.9)
    for key, blob in artifacts.items():
        parts = blob.split("\n===\n")
        out[key] = {q: lgb.Booster(model_str=p, params={"verbosity": -1}) for q, p in zip(quantiles, parts)}
    return out


def live_pm25_history(city_id: int) -> pd.Series:
    s = F.load_pm25_series(city_id, from_ts=pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=10))
    return s


def fetch_cams_future(lat, lon) -> pd.Series:
    data = om.fetch_air_quality(lat, lon, past_days=1, forecast_days=4)
    times = pd.to_datetime(data["hourly"]["time"], utc=True)
    return pd.Series(data["hourly"]["pm2_5"], index=times, dtype="float64").sort_index()


def fetch_weather_future(lat, lon) -> pd.DataFrame:
    data = om.fetch_live_weather(lat, lon, past_days=0, forecast_days=4)
    df = pd.DataFrame(data["hourly"])
    df["time"] = pd.to_datetime(df["time"], utc=True)
    df = df.set_index("time").rename(columns={
        "temperature_2m": "temp", "relative_humidity_2m": "humidity",
        "wind_speed_10m": "wind_speed", "wind_direction_10m": "wind_dir",
        "precipitation": "precip", "surface_pressure": "pressure",
        "boundary_layer_height": "blh",
    }).sort_index()
    return df


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--at", help="issue time override, ISO UTC")
    args = ap.parse_args()

    version, _blob, artifacts = load_promoted_model()
    boosters = unpack_artifacts(artifacts)
    per_city = "global" not in boosters

    with SessionLocal() as session:
        ensure_cities(session)
        cities = session.query(City).filter_by(is_configured=True).all()

    issue_time = pd.Timestamp(args.at, tz="UTC") if args.at else pd.Timestamp.now(tz="UTC").floor("h")
    meta = json.loads((MODELS_DIR / "meta.json").read_text()) if (MODELS_DIR / "meta.json").exists() else {}
    city_codes = meta.get("city_codes") or {}
    rows = []
    for city in cities:
        try:
            hist = live_pm25_history(city.id)
            if len(hist) < 24:
                log.warning("%s: not enough history for lags, skipping", city.slug)
                continue
            cams = fetch_cams_future(city.latitude, city.longitude)
            weather = fetch_weather_future(city.latitude, city.longitude)
            code = float(city_codes.get(city.slug, 0.0))
            key = city.slug if per_city else "global"
            df = F.build_city_frame(code, pd.DatetimeIndex([issue_time]), hist, weather, cams_lookup=cams)
            preds = {}
            X = df[F.FEATURES].to_numpy(dtype=np.float32)
            for q, booster in boosters[key].items():
                preds[q] = booster.predict(X)
            for i, h in enumerate(F.HORIZONS):
                tgt = (issue_time + pd.Timedelta(hours=h)).to_pydatetime()
                if tgt <= hist.index.max():
                    continue
                rows.append({
                    "city_id": city.id, "issued_at": issue_time.to_pydatetime(), "target_ts": tgt,
                    "horizon_h": h,
                    "pm25_p10": max(0.0, float(preds[0.1][i])),
                    "pm25_p50": max(0.0, float(preds[0.5][i])),
                    "pm25_p90": max(0.0, float(preds[0.9][i])),
                    "model_version": version,
                })
            log.info("%s: %s forecast rows issued at %s", city.slug, len(F.HORIZONS), issue_time)
        except Exception as exc:
            log.error("forecast failed for %s: %s", city.slug, exc)

    n = bulk_upsert(engine, Forecast, rows, ["city_id", "issued_at", "target_ts", "model_version"],
                    ["horizon_h", "pm25_p10", "pm25_p50", "pm25_p90"])
    log.info("FORECAST COMPLETE: %s rows (model %s)", n, version)


if __name__ == "__main__":
    main()
