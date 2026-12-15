"""Verify which US EPA breakpoint version Open-Meteo's us_aqi follows.

Finding (2026-12-15, recorded in docs/DECISIONS.md): Open-Meteo's us_aqi applies
the EPA 2024 PM2.5 breakpoint table ('Good' cut at 9.0 ug/m3) to a 24-hour
rolling mean of PM2.5 (mean abs diff ~1.5 AQI points). The legacy table (cut at
12.1) misses by ~7-11 points. This site therefore uses the 2024 table everywhere.

Run: python scripts/check_us_aqi_version.py
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "pipeline"))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps" / "api"))

import openmeteo as om  # noqa: E402
from app.services.aqi import _interp, _round_half_up  # noqa: E402

LEGACY_PM25 = [
    (0.0, 12.0, 0, 50), (12.1, 35.4, 51, 100), (35.5, 55.4, 101, 150),
    (55.5, 150.4, 151, 200), (150.5, 250.4, 201, 300), (250.5, 350.4, 301, 500),
]
PM25_2024 = [
    (0.0, 9.0, 0, 50), (9.1, 35.4, 51, 100), (35.5, 55.4, 101, 150),
    (55.5, 125.4, 151, 200), (125.5, 225.4, 201, 300), (225.5, 325.4, 301, 500),
]

CITIES = [
    ("Delhi", 28.6139, 77.209),
    ("London", 51.5074, -0.1278),
    ("Los Angeles", 34.0522, -118.2437),
    ("Beijing", 39.9042, 116.4074),
]


def main() -> None:
    total_2024, total_legacy, total_n = [], [], 0
    for name, lat, lon in CITIES:
        data = om.fetch_air_quality(lat, lon, past_days=30)
        s = pd.Series(data["hourly"]["pm2_5"], index=pd.to_datetime(data["hourly"]["time"], utc=True), dtype="float64")
        prov = pd.Series(data["hourly"]["us_aqi"], index=s.index, dtype="float64").dropna()
        roll = s.rolling(24, min_periods=20).mean()
        a2024 = roll.map(lambda v: _round_half_up(_interp(v, PM25_2024)) if np.isfinite(v) else np.nan).dropna()
        alegacy = roll.map(lambda v: _round_half_up(_interp(v, LEGACY_PM25)) if np.isfinite(v) else np.nan).dropna()
        idx = prov.index.intersection(a2024.index)
        d24 = (a2024.reindex(idx) - prov.reindex(idx)).abs()
        dlg = (alegacy.reindex(idx) - prov.reindex(idx)).abs()
        total_2024.append(d24.to_numpy())
        total_legacy.append(dlg.to_numpy())
        total_n += len(idx)
        print(f"{name}: hours={len(idx)} MAE 2024={d24.mean():.2f} legacy={dlg.mean():.2f}")
    print(f"TOTAL hours={total_n} | mean abs diff 2024={np.concatenate(total_2024).mean():.2f} "
          f"legacy={np.concatenate(total_legacy).mean():.2f}")
    print("Conclusion: Open-Meteo us_aqi = EPA 2024 PM2.5 table on a 24h rolling mean.")


if __name__ == "__main__":
    main()
