"""Feature building for the PM2.5 forecaster.

Leakage rule (enforced here): every feature may only use information available
at the issue time t.
- PM2.5 lags and rolling stats are taken at t (not at the target time).
- Calendar features describe the target time (deterministic, always known).
- Weather at the target time comes from the historical-forecast archive, i.e.
  weather *as forecast*, not as later observed.
- CAMS PM2.5 at the target time is the model forecast value (in training we use
  the archived CAMS series, which is what the site stores as the modeled value).
"""
from __future__ import annotations

from datetime import datetime

import numpy as np
import pandas as pd
from sqlalchemy import select

from common import SessionLocal, Observation, CACHE_DIR

LAGS = [1, 2, 3, 6, 12, 24, 48, 168]
ROLLS = [24, 168]
HORIZONS = list(range(1, 73))

FEATURES = (
    [f"lag{k}" for k in LAGS]
    + ["roll24_mean", "roll24_std", "roll168_mean", "roll168_std"]
    + ["wf_temp", "wf_humidity", "wf_wind_speed", "wf_precip", "wf_blh"]
    + ["hour_sin", "hour_cos", "dow", "month_sin", "month_cos"]
    + ["horizon", "city_code"]
)

# NOTE: the CAMS analysis at the target time is deliberately NOT a feature.
# The archive only stores the analysis (the training target itself), so using it
# would leak the answer; see docs/MODEL.md. The archived analysis is still kept
# in the frame under `cams_target` as the reference baseline for /accuracy.


def load_pm25_series(city_id: int, from_ts: datetime | None = None) -> pd.Series:
    with SessionLocal() as session:
        q = select(Observation.ts_utc, Observation.pm25).where(
            Observation.city_id == city_id, Observation.pm25.is_not(None)
        )
        if from_ts:
            q = q.where(Observation.ts_utc >= from_ts)
        rows = session.execute(q).all()
    if not rows:
        return pd.Series(dtype="float64")
    idx = pd.to_datetime([r[0] for r in rows], utc=True)
    return pd.Series([r[1] for r in rows], index=idx, name="pm25").sort_index()


def load_hforecast_weather(slug: str) -> pd.DataFrame:
    path = CACHE_DIR / f"hforecast_{slug}.parquet"
    if not path.exists():
        return pd.DataFrame(columns=["temp", "humidity", "wind_speed", "precip", "pressure", "blh"])
    df = pd.read_parquet(path)
    df = df.set_index("time").sort_index()
    return df


def _calendar(t: pd.DatetimeIndex) -> dict[str, np.ndarray]:
    hours = t.hour.to_numpy()
    dow = t.dayofweek.to_numpy()
    months = t.month.to_numpy()
    return {
        "hour_sin": np.sin(2 * np.pi * hours / 24),
        "hour_cos": np.cos(2 * np.pi * hours / 24),
        "dow": dow.astype(np.float32),
        "month_sin": np.sin(2 * np.pi * months / 12),
        "month_cos": np.cos(2 * np.pi * months / 12),
    }


def build_city_frame(
    city_code: int,
    issue_times: pd.DatetimeIndex,
    pm25: pd.Series,
    weather: pd.DataFrame,
    cams_lookup: pd.Series | None = None,
) -> pd.DataFrame:
    """One row per (issue time, horizon). cams_lookup: CAMS value at target time
    (defaults to the stored pm25 series in training)."""
    if cams_lookup is None:
        cams_lookup = pm25
    n = len(issue_times)
    base: dict[str, np.ndarray] = {}
    for k in LAGS:
        base[f"lag{k}"] = pm25.reindex(issue_times - pd.Timedelta(hours=k)).to_numpy()
    roll24 = pm25.rolling(24, min_periods=6)
    roll168 = pm25.rolling(168, min_periods=24)
    base["roll24_mean"] = roll24.mean().reindex(issue_times).to_numpy()
    base["roll24_std"] = roll24.std().reindex(issue_times).to_numpy()
    base["roll168_mean"] = roll168.mean().reindex(issue_times).to_numpy()
    base["roll168_std"] = roll168.std().reindex(issue_times).to_numpy()

    frames = []
    for h in HORIZONS:
        tgt = issue_times + pd.Timedelta(hours=h)
        row: dict[str, np.ndarray] = {k: v.copy() for k, v in base.items()}
        row["cams_target"] = cams_lookup.reindex(tgt).to_numpy()
        row["cams_minus_now"] = row["cams_target"] - pm25.reindex(issue_times).to_numpy()
        if len(weather):
            w = weather.reindex(tgt)
            for col in ("temp", "humidity", "wind_speed", "precip", "blh"):
                row[f"wf_{col}"] = w[col].to_numpy() if col in w else np.full(n, np.nan)
        else:
            for col in ("temp", "humidity", "wind_speed", "precip", "blh"):
                row[f"wf_{col}"] = np.full(n, np.nan)
        row.update({k: v for k, v in _calendar(tgt).items()})
        row["horizon"] = np.full(n, h, dtype=np.float32)
        row["city_code"] = np.full(n, city_code, dtype=np.float32)
        row["target"] = pm25.reindex(tgt).to_numpy()
        row["target_ts"] = tgt
        row["issue_ts"] = issue_times
        frames.append(pd.DataFrame(row))
    out = pd.concat(frames, ignore_index=True)
    return out


def training_issues(pm25: pd.Series, end_exclusive: pd.Timestamp) -> pd.DatetimeIndex:
    """Issue times at 12:00 UTC on every day where a full lag window exists."""
    start = pm25.index.min() + pd.Timedelta(hours=168)
    days = pd.date_range(start.floor("D") + pd.Timedelta(hours=12), end_exclusive, freq="12h", tz="UTC")
    valid = [t for t in days if t <= pm25.index.max()]
    return pd.DatetimeIndex(valid)


def baseline_persistence(pm25: pd.Series, issue_times: pd.DatetimeIndex, h: int) -> np.ndarray:
    """Value 24 hours earlier at the same hour as the target."""
    return pm25.reindex(issue_times + pd.Timedelta(hours=h - 24)).to_numpy()
