"""Open-Meteo HTTP client with retries, timeouts and polite backoff.

Endpoints (parameters verified against provider docs at build time):
- air-quality-api.open-meteo.com/v1/air-quality   (CAMS modeled pollutants)
- archive-api.open-meteo.com/v1/archive            (observed weather)
- historical-forecast-api.open-meteo.com/v1/forecast (weather as forecast, for model features)
- api.open-meteo.com/v1/forecast                    (live weather)
- geocoding-api.open-meteo.com/v1/search            (city search)
"""
from __future__ import annotations

import time
import logging

import httpx

log = logging.getLogger("openmeteo")

AQ_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
HFORECAST_URL = "https://historical-forecast-api.open-meteo.com/v1/forecast"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"

AQ_VARS = [
    "pm10", "pm2_5", "carbon_monoxide", "nitrogen_dioxide",
    "sulphur_dioxide", "ozone", "us_aqi", "european_aqi",
]
WEATHER_VARS = [
    "temperature_2m", "relative_humidity_2m", "wind_speed_10m",
    "wind_direction_10m", "precipitation", "surface_pressure",
]
HFORECAST_VARS = WEATHER_VARS + ["boundary_layer_height"]

UA = "urban-aqi-site/1.0 (educational project; contact: owner@example.com)"


def get_json(url: str, params: dict, retries: int = 6, timeout: float = 60.0) -> dict:
    delay = 2.0
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            r = httpx.get(
                url, params=params, timeout=timeout,
                headers={"User-Agent": UA},
            )
            if r.status_code == 429 or r.status_code >= 500:
                retry_after = float(r.headers.get("Retry-After", delay))
                log.warning("HTTP %s from %s, retrying in %.1fs", r.status_code, url, retry_after)
                time.sleep(min(retry_after, 60))
                delay = min(delay * 2, 60)
                continue
            r.raise_for_status()
            return r.json()
        except (httpx.HTTPError, ValueError) as exc:
            last_err = exc
            log.warning("Request failed (%s), attempt %s/%s", exc, attempt + 1, retries)
            time.sleep(delay)
            delay = min(delay * 2, 60)
    raise RuntimeError(f"Open-Meteo request failed after {retries} retries: {url} ({last_err})")


def fetch_air_quality(lat: float, lon: float, start_date: str | None = None,
                      end_date: str | None = None, past_days: int = 0,
                      forecast_days: int = 0) -> dict:
    params: dict = {
        "latitude": lat, "longitude": lon,
        "hourly": ",".join(AQ_VARS), "timezone": "UTC",
    }
    if start_date:
        params["start_date"] = start_date
        params["end_date"] = end_date
    if past_days:
        params["past_days"] = past_days
    if forecast_days:
        params["forecast_days"] = forecast_days
    return get_json(AQ_URL, params)


def fetch_archive_weather(lat: float, lon: float, start_date: str, end_date: str) -> dict:
    return get_json(ARCHIVE_URL, {
        "latitude": lat, "longitude": lon, "start_date": start_date, "end_date": end_date,
        "hourly": ",".join(WEATHER_VARS), "timezone": "UTC",
    })


def fetch_historical_forecast_weather(lat: float, lon: float, start_date: str, end_date: str) -> dict:
    return get_json(HFORECAST_URL, {
        "latitude": lat, "longitude": lon, "start_date": start_date, "end_date": end_date,
        "hourly": ",".join(HFORECAST_VARS), "timezone": "UTC",
    })


def fetch_live_weather(lat: float, lon: float, past_days: int = 2, forecast_days: int = 3) -> dict:
    return get_json(FORECAST_URL, {
        "latitude": lat, "longitude": lon,
        "hourly": ",".join(HFORECAST_VARS), "timezone": "UTC",
        "past_days": past_days, "forecast_days": forecast_days,
    })


def geocode(query: str, count: int = 8) -> list[dict]:
    data = get_json(GEOCODE_URL, {"name": query, "count": count, "language": "en", "format": "json"})
    return data.get("results", []) or []
