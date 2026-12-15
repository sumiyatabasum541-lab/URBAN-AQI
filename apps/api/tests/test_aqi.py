"""Unit tests for AQI calculations.

Values are derived arithmetically from the EPA / CPCB breakpoint tables
(linear interpolation between published breakpoints). The 2024-vs-legacy EPA
PM2.5 table question is additionally verified against live Open-Meteo values in
pipeline/scripts/check_us_aqi_version.py (network test, not part of CI).
"""
import pytest

from app.services.aqi import (
    naqi_category,
    naqi_from_averages,
    us_aqi_from_concentrations,
    us_aqi_from_pm25,
    us_category,
)


class TestUsAqi:
    def test_pm25_low_end(self):
        assert us_aqi_from_pm25(0.0) == 0
        assert us_aqi_from_pm25(4.5) == round(0 + 50 * (4.5 / 9.0))  # 25

    def test_pm25_boundaries(self):
        assert us_aqi_from_pm25(9.0) == 50
        assert us_aqi_from_pm25(9.1) == round(51 + 49 * (0.1 / 26.4))
        assert us_aqi_from_pm25(35.4) == 100
        assert us_aqi_from_pm25(35.5) == 101
        assert us_aqi_from_pm25(55.4) == 150
        assert us_aqi_from_pm25(55.5) == 151
        assert us_aqi_from_pm25(125.4) == 200
        assert us_aqi_from_pm25(125.5) == 201
        assert us_aqi_from_pm25(225.4) == 300
        assert us_aqi_from_pm25(225.5) == 301

    def test_pm25_above_table_clamps(self):
        assert us_aqi_from_pm25(400.0) == 500

    def test_other_pollutants_interpolate(self):
        res = us_aqi_from_concentrations({"pm10": 154.0})
        assert res.aqi == 100
        res = us_aqi_from_concentrations({"pm10": 155.0})
        assert res.aqi == 101

    def test_o3_conversion(self):
        # 141.12 ug/m3 = 72 ppb -> inside 71-85 => 101 + 49*(1/14) = 104.5 -> 105
        res = us_aqi_from_concentrations({"o3": 72 * 1.96})
        assert res.aqi == 105

    def test_no2_conversion(self):
        # 189.88 ug/m3 = 101 ppb -> 101
        res = us_aqi_from_concentrations({"no2": 101 * 1.88})
        assert res.aqi == 101

    def test_co_conversion(self):
        # 11450 ug/m3 = 10 ppm -> inside 9.5-12.4 => 101 + 49*(0.5/2.9) = 109
        res = us_aqi_from_concentrations({"co": 10 * 1145})
        assert res.aqi == 109

    def test_dominant_is_max(self):
        res = us_aqi_from_concentrations({"pm25": 100.0, "pm10": 50.0, "no2": 10.0})
        assert res.dominant == "pm25"
        assert res.aqi == round(res.sub_indices["pm25"])

    def test_invalid_inputs_ignored(self):
        res = us_aqi_from_concentrations({"pm25": -5, "no2": float("nan"), "pm10": 20.0})
        assert res.dominant == "pm10"

    def test_no_data_raises(self):
        with pytest.raises(ValueError):
            us_aqi_from_concentrations({})

    def test_categories(self):
        assert us_category(12)[0] == "Good"
        assert us_category(51)[0] == "Moderate"
        assert us_category(120)[0] == "Unhealthy for sensitive groups"
        assert us_category(160)[0] == "Unhealthy"
        assert us_category(250)[0] == "Very unhealthy"
        assert us_category(350)[0] == "Hazardous"


class TestNaqi:
    def test_needs_three_pollutants(self):
        assert naqi_from_averages(pm25_24h=50, pm10_24h=80) is None

    def test_needs_a_pm_pollutant(self):
        assert naqi_from_averages(no2_24h=50, so2_24h=50, o3_8h=60) is None

    def test_pm25_24h_interpolation(self):
        # CPCB: 31-60 ug/m3 -> 51-100 (linear 30->50, 60->100)
        res = naqi_from_averages(pm25_24h=45, no2_24h=20, so2_24h=20)
        assert res is not None
        assert res.aqi == 75
        assert res.dominant == "pm25"

    def test_pm25_boundaries(self):
        res = naqi_from_averages(pm25_24h=30, no2_24h=20, so2_24h=20)
        assert res.aqi == 50
        res = naqi_from_averages(pm25_24h=61, no2_24h=20, so2_24h=20)
        assert res.aqi == 101

    def test_max_sub_index_wins(self):
        res = naqi_from_averages(pm25_24h=40, pm10_24h=300, no2_24h=20, so2_24h=20)
        # CPCB: PM10 251-350 -> 201-300; 201 + 99*(300-251)/99 = 250
        assert res is not None
        assert res.dominant == "pm10"
        assert res.aqi == 250

    def test_co_units_mg(self):
        res = naqi_from_averages(pm25_24h=10, pm10_24h=10, co_8h_mg=2.0)
        assert res is not None
        assert res.sub_indices["co"] == 100

    def test_incomplete_flag(self):
        assert naqi_from_averages(pm25_24h=45) is None

    def test_categories(self):
        assert naqi_category(30)[0] == "Good"
        assert naqi_category(80)[0] == "Satisfactory"
        assert naqi_category(150)[0] == "Moderate"
        assert naqi_category(250)[0] == "Poor"
        assert naqi_category(350)[0] == "Very poor"
        assert naqi_category(450)[0] == "Severe"
