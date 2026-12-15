"""AQI calculations.

US scale: EPA breakpoint table (2024 revision for PM2.5, which is the version
Open-Meteo's us_aqi follows — verified against live API values in
pipeline/scripts/check_us_aqi_version.py; see docs/DECISIONS.md).
Indian scale: CPCB NAQI breakpoints (24h averages for PM/NO2/SO2, 8h for CO/O3).
All concentrations arrive in micrograms per cubic metre (CO also ug/m3) and are
converted internally to the units each table expects.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

# --- unit conversions (25 C, 1 atm) ----------------------------------------
UGM3_PER_PPB = {"no2": 1.88, "so2": 2.62, "o3": 1.96}
UGM3_PER_PPM_CO = 1145.0  # CO ppm -> ug/m3


@dataclass(frozen=True)
class AqiResult:
    aqi: float
    dominant: str
    sub_indices: dict


# breakpoint tables: official (c_lo, c_hi, i_lo, i_hi) segments in native units.
# Tiny gaps between segments (e.g. 9.0 -> 9.1 for PM2.5) are bridged by _interp.
US_TABLES: dict[str, list[tuple[float, float, float, float]]] = {
    # PM2.5 24h, ug/m3 — EPA 2024 revision
    "pm25": [
        (0.0, 9.0, 0, 50), (9.1, 35.4, 51, 100), (35.5, 55.4, 101, 150),
        (55.5, 125.4, 151, 200), (125.5, 225.4, 201, 300), (225.5, 325.4, 301, 500),
    ],
    # PM10 24h, ug/m3 — EPA 2024 revision
    "pm10": [
        (0, 54, 0, 50), (55, 154, 51, 100), (155, 254, 101, 150),
        (255, 354, 151, 200), (355, 424, 201, 300), (425, 504, 301, 400),
        (505, 604, 401, 500),
    ],
    # O3 8h, ppb
    "o3": [
        (0, 54, 0, 50), (55, 70, 51, 100), (71, 85, 101, 150),
        (86, 105, 151, 200), (106, 200, 201, 300),
    ],
    # NO2 1h, ppb
    "no2": [
        (0, 53, 0, 50), (54, 100, 51, 100), (101, 360, 101, 150),
        (361, 649, 151, 200), (650, 1249, 201, 300), (1250, 2049, 301, 400),
        (2050, 4049, 401, 500),
    ],
    # SO2 1h, ppb
    "so2": [
        (0, 35, 0, 50), (36, 75, 51, 100), (76, 185, 101, 150),
        (186, 304, 151, 200), (305, 604, 201, 300), (605, 804, 301, 400),
        (805, 1004, 401, 500),
    ],
    # CO 8h, ppm
    "co": [
        (0.0, 4.4, 0, 50), (4.5, 9.4, 51, 100), (9.5, 12.4, 101, 150),
        (12.5, 15.4, 151, 200), (15.5, 30.4, 201, 300), (30.5, 40.4, 301, 400),
        (40.5, 50.4, 401, 500),
    ],
}

# CPCB NAQI table, ug/m3 (CO in mg/m3). Caller passes pre-averaged values.
NAQI_TABLES: dict[str, list[tuple[float, float, float, float]]] = {
    "pm25": [
        (0, 30, 0, 50), (31, 60, 51, 100), (61, 90, 101, 200),
        (91, 120, 201, 300), (121, 250, 301, 400), (251, 500, 401, 500),
    ],
    "pm10": [
        (0, 50, 0, 50), (51, 100, 51, 100), (101, 250, 101, 200),
        (251, 350, 201, 300), (351, 430, 301, 400), (431, 700, 401, 500),
    ],
    "no2": [
        (0, 40, 0, 50), (41, 80, 51, 100), (81, 180, 101, 200),
        (181, 280, 201, 300), (281, 400, 301, 400), (401, 800, 401, 500),
    ],
    "so2": [
        (0, 40, 0, 50), (41, 80, 51, 100), (81, 380, 101, 200),
        (381, 800, 201, 300), (801, 1600, 301, 400), (1601, 2400, 401, 500),
    ],
    "co": [
        (0.0, 1.0, 0, 50), (1.1, 2.0, 51, 100), (2.1, 10.0, 101, 200),
        (10.1, 17.0, 201, 300), (17.1, 34.0, 301, 400), (34.1, 60.0, 401, 500),
    ],
    "o3": [
        (0, 50, 0, 50), (51, 100, 51, 100), (101, 168, 101, 200),
        (169, 208, 201, 300), (209, 748, 301, 400), (749, 1100, 401, 500),
    ],
    "nh3": [
        (0, 200, 0, 50), (201, 400, 51, 100), (401, 800, 101, 200),
        (801, 1200, 201, 300), (1201, 1800, 301, 400), (1801, 2400, 401, 500),
    ],
}

US_CATEGORIES = [
    (50, "Good", "#00E400"),
    (100, "Moderate", "#FFFF00"),
    (150, "Unhealthy for sensitive groups", "#FF7E00"),
    (200, "Unhealthy", "#FF0000"),
    (300, "Very unhealthy", "#8F3F97"),
    (float("inf"), "Hazardous", "#7E0023"),
]

NAQI_CATEGORIES = [
    (50, "Good", "#4CAF50"),
    (100, "Satisfactory", "#CDDC39"),
    (200, "Moderate", "#FFC107"),
    (300, "Poor", "#FF7043"),
    (400, "Very poor", "#E53935"),
    (float("inf"), "Severe", "#8E24AA"),
]

US_HEALTH_NOTES = {
    "Good": "Air quality is satisfactory and air pollution poses little or no risk.",
    "Moderate": "Unusually sensitive people should consider reducing prolonged or heavy exertion outdoors.",
    "Unhealthy for sensitive groups": "Children, older adults and people with asthma or heart conditions should reduce prolonged outdoor exertion.",
    "Unhealthy": "Everyone should reduce prolonged outdoor exertion; sensitive groups should avoid it.",
    "Very unhealthy": "Avoid prolonged outdoor exertion; keep windows closed and run air filtration if available.",
    "Hazardous": "Stay indoors and keep activity levels low. Everyone should avoid being outside for long.",
}

NAQI_HEALTH_NOTES = {
    "Good": "Air quality is good; outdoor activity is safe.",
    "Satisfactory": "Minor breathing discomfort possible for highly sensitive people.",
    "Moderate": "Children, older adults and people with lung or heart disease should limit heavy outdoor exertion.",
    "Poor": "Sensitive groups should avoid outdoor exertion; everyone may notice breathing discomfort.",
    "Very poor": "Avoid outdoor physical activity. Sensitive groups should stay indoors.",
    "Severe": "Health warning: everyone should avoid going outdoors, even for light activity.",
}


def _with_bridges(table: list[tuple[float, float, float, float]]) -> list[tuple[float, float, float, float]]:
    """Insert tiny interpolation bridges across the 0.1/1-unit gaps between the
    official segments so any float concentration maps to a sane index."""
    out = [list(seg) for seg in table]
    for prev, nxt in zip(table[:-1], table[1:]):
        if nxt[0] > prev[1]:
            out.append([prev[1], nxt[0], prev[3], nxt[2]])
    return sorted(out, key=lambda s: s[0])


def _interp(value: float, table: list[tuple[float, float, float, float]]) -> float:
    """Official piecewise-linear breakpoint mapping, clamped at both ends."""
    if value <= table[0][0]:
        return 0.0
    for c_lo, c_hi, i_lo, i_hi in _with_bridges(table):
        if value <= c_hi:
            if c_hi == c_lo:
                return i_hi
            return i_lo + (i_hi - i_lo) * (value - c_lo) / (c_hi - c_lo)
    return table[-1][3]


def _round_half_up(x: float) -> int:
    return int(math.floor(x + 0.5))


def _clean(v: float | None, decimals: float | None = None) -> float | None:
    """Return a non-negative, finite concentration, truncated when requested (EPA convention)."""
    if v is None or not math.isfinite(v) or v < 0:
        return None
    if decimals is not None:
        factor = 10 ** decimals
        return math.floor(v * factor) / factor
    return float(v)


def us_sub_indices(conc: dict[str, float | None]) -> dict[str, float]:
    """Compute US EPA sub-indices from concentrations in ug/m3."""
    out: dict[str, float] = {}
    pm25 = _clean(conc.get("pm25"), 1)
    if pm25 is not None:
        out["pm25"] = _interp(pm25, US_TABLES["pm25"])
    pm10 = _clean(conc.get("pm10"), 0)
    if pm10 is not None:
        out["pm10"] = _interp(pm10, US_TABLES["pm10"])
    o3 = _clean(conc.get("o3"), 3)
    if o3 is not None:
        out["o3"] = _interp(o3 / UGM3_PER_PPB["o3"], US_TABLES["o3"])
    no2 = _clean(conc.get("no2"), 0)
    if no2 is not None:
        out["no2"] = _interp(no2 / UGM3_PER_PPB["no2"], US_TABLES["no2"])
    so2 = _clean(conc.get("so2"), 0)
    if so2 is not None:
        out["so2"] = _interp(so2 / UGM3_PER_PPB["so2"], US_TABLES["so2"])
    co = _clean(conc.get("co"), 0)
    if co is not None:
        out["co"] = _interp(co / UGM3_PER_PPM_CO, US_TABLES["co"])
    return out


def us_aqi_from_concentrations(conc: dict[str, float | None]) -> AqiResult:
    subs = us_sub_indices(conc)
    if not subs:
        raise ValueError("no pollutant concentrations available")
    dominant = max(subs, key=lambda k: subs[k])
    return AqiResult(aqi=_round_half_up(subs[dominant]), dominant=dominant, sub_indices=subs)


def us_aqi_from_pm25(pm25: float | None) -> float | None:
    """Convenience used for forecast quantiles and daily aggregates."""
    pm25 = _clean(pm25, 1)
    if pm25 is None:
        return None
    return _round_half_up(_interp(pm25, US_TABLES["pm25"]))


def us_category(aqi: float) -> tuple[str, str]:
    for ceiling, label, color in US_CATEGORIES:
        if aqi <= ceiling:
            return label, color
    return US_CATEGORIES[-1][1], US_CATEGORIES[-1][2]


def naqi_from_averages(
    pm25_24h: float | None = None,
    pm10_24h: float | None = None,
    no2_24h: float | None = None,
    so2_24h: float | None = None,
    nh3_24h: float | None = None,
    co_8h_mg: float | None = None,
    o3_8h: float | None = None,
) -> AqiResult | None:
    """CPCB NAQI. Returns None when the data-completeness rule is not met:
    at least three pollutants, at least one of them PM2.5 or PM10."""
    values: dict[str, float | None] = {
        "pm25": _clean(pm25_24h, 1),
        "pm10": _clean(pm10_24h, 1),
        "no2": _clean(no2_24h, 1),
        "so2": _clean(so2_24h, 1),
        "nh3": _clean(nh3_24h, 1),
        "co": _clean(co_8h_mg, 1),  # already mg/m3
        "o3": _clean(o3_8h, 1),
    }
    available = {k: v for k, v in values.items() if v is not None}
    if len(available) < 3 or not ({"pm25", "pm10"} & set(available)):
        return None
    subs = {k: _interp(v, NAQI_TABLES[k]) for k, v in available.items()}
    dominant = max(subs, key=lambda k: subs[k])
    return AqiResult(aqi=_round_half_up(subs[dominant]), dominant=dominant, sub_indices=subs)


def naqi_category(aqi: float) -> tuple[str, str]:
    for ceiling, label, color in NAQI_CATEGORIES:
        if aqi <= ceiling:
            return label, color
    return NAQI_CATEGORIES[-1][1], NAQI_CATEGORIES[-1][2]


def scale_category(aqi: float, scale: str) -> tuple[str, str]:
    """Returns (label, color) for 'us' or 'in'."""
    if scale == "in":
        return naqi_category(aqi)
    return us_category(aqi)


def health_note(category: str, scale: str) -> str:
    notes = NAQI_HEALTH_NOTES if scale == "in" else US_HEALTH_NOTES
    return notes.get(category, "")


POLLUTANT_UNITS_UG = {"pm25": "ug/m3", "pm10": "ug/m3", "no2": "ug/m3", "o3": "ug/m3", "so2": "ug/m3", "co": "ug/m3"}
POLLUTANT_LABELS = {"pm25": "PM2.5", "pm10": "PM10", "no2": "NO2", "o3": "O3", "so2": "SO2", "co": "CO"}

# Guideline levels used for the small pollutant bars on the dashboard
# (WHO 2021 24h guidelines where they exist, else US EPA daily standard).
GUIDELINES_UG = {
    "pm25": 15.0,   # WHO 2021 24h
    "pm10": 45.0,   # WHO 2021 24h
    "no2": 25.0,    # WHO 2021 24h
    "o3": 100.0,    # WHO 2021 8h
    "so2": 40.0,    # WHO 2021 24h
    "co": 4000.0,   # WHO 2021 24h
}
