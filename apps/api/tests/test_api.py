"""API endpoint tests on a hermetic synthetic database (tests/conftest.py)."""
from __future__ import annotations

import pytest


def test_health(client):
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    j = r.json()
    assert j["status"] == "ok"
    assert j["database"] == "ok"
    assert j["cities"] >= 1


def test_cities_list(client):
    r = client.get("/api/v1/cities")
    assert r.status_code == 200
    cities = r.json()["cities"]
    assert len(cities) >= 1
    assert cities[0]["slug"] == "testville"


def test_current_us(client):
    r = client.get("/api/v1/cities/testville/current?scale=us")
    assert r.status_code == 200
    j = r.json()
    assert j["aqi"] is not None
    assert j["category"] in ("Good", "Moderate", "Unhealthy for sensitive groups")
    assert j["kind"] == "modeled"
    assert set(j["pollutants"]) == {"pm25", "pm10", "no2", "o3", "so2", "co"}


def test_current_unknown_city_404(client):
    r = client.get("/api/v1/cities/nope/current")
    assert r.status_code == 404
    assert r.json()["error"] == "city_not_found"


def test_history_hourly(client):
    r = client.get("/api/v1/cities/testville/history?preset=7d")
    assert r.status_code == 200
    j = r.json()
    assert len(j["points"]) > 100
    assert "pm25" in j["points"][0]["values"]


def test_history_daily(client):
    r = client.get("/api/v1/cities/testville/history?preset=7d&resolution=daily")
    assert r.status_code == 200
    assert 5 <= len(r.json()["points"]) <= 9


def test_history_range_cap(client):
    r = client.get("/api/v1/cities/testville/history", params={"from": "2020-01-01", "to": "2030-01-01"})
    assert r.status_code == 422
    assert r.json()["error"] == "range_too_large"


def test_stripes(client):
    r = client.get("/api/v1/cities/testville/stripes")
    assert r.status_code == 200
    days = r.json()["days"]
    assert len(days) >= 1
    assert days[-1]["category"] is not None
    assert days[-1]["color"].startswith("#")


def test_forecast(client):
    r = client.get("/api/v1/cities/testville/forecast")
    assert r.status_code == 200
    j = r.json()
    assert len(j["points"]) == 72
    assert j["points"][0]["horizon_h"] == 1
    assert j["model_version"] == "v1-test"


def test_patterns(client):
    r = client.get("/api/v1/cities/testville/patterns")
    assert r.status_code == 200
    j = r.json()
    assert len(j["hour_of_day"]) == 24
    assert len(j["monthly"]) == 12


def test_weather_relation(client):
    r = client.get("/api/v1/cities/testville/weather-relation")
    assert r.status_code in (200, 404)  # 404 without weather rows is acceptable


def test_rankings(client):
    r = client.get("/api/v1/rankings?range=7d")
    assert r.status_code == 200
    ranking = r.json()["ranking"]
    assert len(ranking) >= 1


def test_compare(client):
    r = client.get("/api/v1/compare?cities=testville,testville-2")
    assert r.status_code == 404
    r = client.get("/api/v1/compare?cities=testville")
    assert r.status_code == 422


def test_map_points(client):
    r = client.get("/api/v1/map/points")
    assert r.status_code == 200
    j = r.json()
    assert j["pollutant"] == "aqi"
    assert len(j["points"]) >= 1


def test_export_csv(client):
    r = client.get("/api/v1/export/testville.csv?preset=7d")
    assert r.status_code == 200
    assert "text/csv" in r.headers["content-type"]
    body = r.text
    assert body.startswith("ts_utc")
    assert "pm25" in body.split("\n")[0]


def test_accuracy(client):
    r = client.get("/api/v1/accuracy?city=testville&horizon=24")
    assert r.status_code == 200
    j = r.json()
    assert len(j["points"]) >= 1
    assert j["points"][0]["horizon_h"] == 24


def test_accuracy_bad_horizon(client):
    r = client.get("/api/v1/accuracy?city=testville&horizon=36")
    assert r.status_code == 422
