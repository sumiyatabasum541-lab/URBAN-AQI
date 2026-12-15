"""Pydantic v2 response models for the public API."""
from __future__ import annotations

from pydantic import BaseModel, Field


class Error(BaseModel):
    error: str
    message: str


class CityOut(BaseModel):
    slug: str
    name: str
    country: str
    latitude: float
    longitude: float
    timezone: str
    is_configured: bool
    external: bool = False


class CityList(BaseModel):
    cities: list[CityOut]


class PollutantValue(BaseModel):
    value: float | None
    unit: str = "ug/m3"
    guideline: float
    sub_index: float | None = None


class CurrentResponse(BaseModel):
    city: CityOut
    aqi: float | None
    category: str | None
    color: str | None
    scale: str
    dominant_pollutant: str | None
    data_complete: bool = True
    kind: str  # measured | modeled
    source: str
    station_name: str | None = None
    updated_at: str
    updated_local: str
    timezone: str
    health_note: str
    pollutants: dict[str, PollutantValue]
    forecast_available: bool = False


class HistoryPoint(BaseModel):
    ts: str
    local: str
    aqi: float | None
    values: dict[str, float | None]


class HistoryResponse(BaseModel):
    city: CityOut
    scale: str
    resolution: str
    points: list[HistoryPoint]
    weather: list[dict] | None = None


class ForecastPoint(BaseModel):
    target_ts: str
    local: str
    horizon_h: int
    pm25_p10: float
    pm25_p50: float
    pm25_p90: float
    aqi_p50: int | None
    aqi_p10: int | None
    aqi_p90: int | None
    category: str | None = None
    color: str | None = None


class BestTime(BaseModel):
    start: str
    end: str | None
    local_label: str
    aqi: float | None


class ForecastResponse(BaseModel):
    city: CityOut
    issued_at: str | None
    model_version: str | None
    points: list[ForecastPoint]
    best_time_outside: BestTime | None
    note: str | None = None


class StripeDay(BaseModel):
    date: str
    aqi: float | None
    pm25: float | None
    category: str | None
    color: str | None


class StripesResponse(BaseModel):
    city: CityOut
    year: int
    days: list[StripeDay]


class PatternSeries(BaseModel):
    key: str | int
    aqi_mean: float | None
    pm25_mean: float | None


class PatternsResponse(BaseModel):
    city: CityOut
    scale: str
    hour_of_day: list[PatternSeries]
    weekday: list[PatternSeries]
    monthly: list[PatternSeries]
    summaries: dict[str, str]


class WeatherRelation(BaseModel):
    scatter: list[dict]
    rain_vs_dry: dict
    correlation_wind_pm25: float | None


class RankingRow(BaseModel):
    slug: str
    name: str
    country: str
    mean_aqi: float | None
    current_aqi: float | None
    category: str | None
    color: str | None
    sparkline: list[float | None] = []


class RankingsResponse(BaseModel):
    scale: str
    range: str
    ranking: list[RankingRow]


class MapPoint(BaseModel):
    slug: str
    name: str
    country: str
    latitude: float
    longitude: float
    value: float | None
    pollutant: str
    aqi: float | None
    category: str | None
    color: str | None
    ts: str | None
    stations: list[dict] = []


class MapPointsResponse(BaseModel):
    pollutant: str
    scale: str
    ts: str
    points: list[MapPoint]


class CompareStats(BaseModel):
    slug: str
    name: str
    mean: float | None
    median: float | None
    max: float | None
    days_above: int | None


class CompareResponse(BaseModel):
    cities: list[CityOut]
    scale: str
    range: str
    resolution: str
    series: dict[str, list[HistoryPoint]]
    hour_of_day: dict[str, list[float | None]]
    weekday: dict[str, list[float | None]]
    monthly: dict[str, list[float | None]]
    stats: list[CompareStats]
    ranking: list[RankingRow]


class AccuracyPoint(BaseModel):
    issued_at: str
    target_ts: str
    horizon_h: int
    predicted: float
    p10: float
    p90: float
    actual: float | None


class AccuracyResponse(BaseModel):
    city: CityOut
    horizon: int
    points: list[AccuracyPoint]
    rolling_mae_30d: list[dict]
    metrics: dict
    note: str | None = None


class AccuracySummaryRow(BaseModel):
    horizon: int
    mae_model: float | None
    mae_persistence: float | None
    mae_cams: float | None
    coverage80: float | None


class AccuracySummary(BaseModel):
    model_version: str
    model_choice: str
    rows: list[AccuracySummaryRow]
    cities_where_baseline_wins: list[dict]
    validation: dict


class HealthResponse(BaseModel):
    status: str
    database: str
    cities: int
    latest_observation_utc: str | None


class IngestionStatus(BaseModel):
    runs: list[dict]
