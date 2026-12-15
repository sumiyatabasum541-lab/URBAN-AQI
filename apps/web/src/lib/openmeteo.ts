/** Open-Meteo API client — the single data source for this site. All calls go
 * straight from the browser to Open-Meteo's public endpoints (CORS enabled,
 * no key required for non-commercial use):
 *  - Air quality: https://air-quality-api.open-meteo.com  (CAMS ENSEMBLE model)
 *  - Weather:     https://api.open-meteo.com              (best-match forecast)
 *  - Geocoding:   https://geocoding-api.open-meteo.com
 */
import { naqiFromAverages, naqiHourly } from "./aqi";
import type { CityAirSeries, CityInfo, GeocodingResult, HourPoint, WeatherHour } from "./types";

const AQ_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const WX_URL = "https://api.open-meteo.com/v1/forecast";
const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";

/** Hourly variables requested by default: the six pollutants (for NAQI math)
 * plus Open-Meteo's ready-made US AQI. */
export const AQ_HOURLY_VARS = "pm2_5,pm10,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide,us_aqi";

export class OpenMeteoError extends Error {
  constructor(message: string, public reason = "error") {
    super(message);
  }
}

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new OpenMeteoError("Could not reach Open-Meteo. Check your connection and try again.", "network");
  }
  if (!res.ok) {
    let reason = "error";
    let message = `Open-Meteo request failed (${res.status})`;
    try {
      const body = (await res.json()) as { reason?: string; error?: boolean };
      if (body?.reason) {
        message = body.reason;
        reason = /limit/i.test(body.reason) ? "rate_limit" : "error";
      }
    } catch {
      /* keep defaults */
    }
    throw new OpenMeteoError(message, reason);
  }
  return (await res.json()) as T;
}

/* ------------------------------- air quality ------------------------------- */

interface AqResponse {
  latitude: number;
  longitude: number;
  utc_offset_seconds: number;
  timezone: string;
  current?: { time: string; us_aqi: number | null; pm2_5: number | null; pm10: number | null; nitrogen_dioxide: number | null; ozone: number | null; sulphur_dioxide: number | null; carbon_monoxide: number | null };
  hourly?: {
    time: string[];
    pm2_5?: (number | null)[];
    pm10?: (number | null)[];
    nitrogen_dioxide?: (number | null)[];
    sulphur_dioxide?: (number | null)[];
    ozone?: (number | null)[];
    carbon_monoxide?: (number | null)[];
    us_aqi?: (number | null)[];
  };
}

interface AqParams {
  latitude: string;
  longitude: string;
  hourly?: string;
  current?: string;
  past_days?: number;
  forecast_days?: number;
  timezone?: string;
}

function aqUrl(p: AqParams): string {
  const q = new URLSearchParams();
  q.set("latitude", p.latitude);
  q.set("longitude", p.longitude);
  if (p.hourly) q.set("hourly", p.hourly);
  if (p.current) q.set("current", p.current);
  if (p.past_days !== undefined) q.set("past_days", String(p.past_days));
  if (p.forecast_days !== undefined) q.set("forecast_days", String(p.forecast_days));
  q.set("timezone", p.timezone ?? "auto");
  return `${AQ_URL}?${q.toString()}`;
}

function pick(arr: (number | null)[] | undefined, i: number): number | null {
  const v = arr?.[i];
  return v === undefined || v === null || !Number.isFinite(v) ? null : v;
}

function toHourPoint(h: NonNullable<AqResponse["hourly"]>, i: number): HourPoint {
  const values = {
    pm25: pick(h.pm2_5, i),
    pm10: pick(h.pm10, i),
    no2: pick(h.nitrogen_dioxide, i),
    o3: pick(h.ozone, i),
    so2: pick(h.sulphur_dioxide, i),
    co: pick(h.carbon_monoxide, i),
  };
  const usAqi = pick(h.us_aqi, i);
  return { time: h.time[i], us_aqi: usAqi, naqi: naqiHourly(values), values };
}

/** Full city series: past 92 days + next 7 days of hourly pollutants, current
 * conditions, and the CPCB NAQI for the current hour computed with official
 * averaging windows (24 h / 8 h). One API request per city. */
export async function fetchCityAir(city: CityInfo): Promise<CityAirSeries> {
  const url = aqUrl({
    latitude: city.latitude.toString(),
    longitude: city.longitude.toString(),
    hourly: AQ_HOURLY_VARS,
    current: "pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide,us_aqi",
    past_days: 92,
    forecast_days: 7,
  });
  const res = await getJson<AqResponse>(url);
  const h = res.hourly;
  const hours: HourPoint[] = h ? h.time.map((_, i) => toHourPoint(h, i)) : [];

  // Current NAQI: CPCB averaging windows over the past hours.
  const conc = res.current ?? null;
  let naqi: number | null = null;
  let naqiComplete = false;
  if (conc && h) {
    // res.current.time and h.time[] share the same local-time format; match on
    // the hour key (first 13 chars, e.g. "2026-12-15T20").
    const curKey = (conc.time ?? "").slice(0, 13);
    const found = curKey ? h.time.findIndex((t) => t.slice(0, 13) === curKey) : -1;
    const curIdx = found >= 0 ? found : h.time.length - 1;
    const mean24 = (arr: (number | null)[] | undefined): number | null => {
      if (!arr) return null;
      const window = arr.slice(Math.max(0, curIdx - 23), curIdx + 1).filter((v): v is number => v !== null && Number.isFinite(v));
      return window.length >= 18 ? window.reduce((s, v) => s + v, 0) / window.length : null;
    };
    const mean8 = (arr: (number | null)[] | undefined): number | null => {
      if (!arr) return null;
      const window = arr.slice(Math.max(0, curIdx - 7), curIdx + 1).filter((v): v is number => v !== null && Number.isFinite(v));
      return window.length >= 6 ? window.reduce((s, v) => s + v, 0) / window.length : null;
    };
    const r = naqiFromAverages({
      pm25: mean24(h.pm2_5),
      pm10: mean24(h.pm10),
      no2: mean24(h.nitrogen_dioxide),
      so2: mean24(h.sulphur_dioxide),
      o3: mean8(h.ozone),
      co_mg: mean8(h.carbon_monoxide) !== null ? (mean8(h.carbon_monoxide) as number) / 1000 : null,
    });
    if (r) {
      naqi = r.aqi;
      naqiComplete = true;
    }
  }

  const currentValues = conc
    ? {
        pm25: conc.pm2_5 ?? null,
        pm10: conc.pm10 ?? null,
        no2: conc.nitrogen_dioxide ?? null,
        o3: conc.ozone ?? null,
        so2: conc.sulphur_dioxide ?? null,
        co: conc.carbon_monoxide ?? null,
      }
    : { pm25: null, pm10: null, no2: null, o3: null, so2: null, co: null };

  // First forecast hour = first hour at or after the current local hour.
  const curLocal = (res.current?.time ?? h?.time[h.time.length - 1] ?? "").slice(0, 13);
  let forecastFrom = 0;
  if (h) {
    const i = h.time.findIndex((t) => t.slice(0, 13) >= curLocal);
    forecastFrom = i >= 0 ? i : h.time.length;
  }

  return {
    city: { ...city, timezone: res.timezone },
    utcOffsetSeconds: res.utc_offset_seconds,
    hours,
    forecastFrom,
    current: {
      time: conc?.time ?? h?.time[h.time.length - 1] ?? "",
      us_aqi: conc?.us_aqi ?? null,
      naqi,
      naqi_complete: naqiComplete,
      dominant: null,
      values: currentValues,
    },
  };
}

export interface CityCurrent {
  city: CityInfo;
  us_aqi: number | null;
  /** Instantaneous CPCB NAQI computed in the browser (display value; the
   * official value needs 24 h/8 h averages — see fetchCityAir). */
  naqi: number | null;
  pm25: number | null;
  time: string;
  utcOffsetSeconds: number;
  timezone: string;
}

/** Current AQI (both scales) + PM2.5 for many cities in one request. */
export async function fetchCurrentMulti(cities: CityInfo[]): Promise<CityCurrent[]> {
  if (cities.length === 0) return [];
  const url = aqUrl({
    latitude: cities.map((c) => c.latitude).join(","),
    longitude: cities.map((c) => c.longitude).join(","),
    current: "us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide",
  });
  const res = await getJson<AqResponse | AqResponse[]>(url);
  const arr = Array.isArray(res) ? res : [res];
  return arr.map((r, i) => {
    const cur = r.current;
    const naqi = cur
      ? naqiFromAverages({
          pm25: cur.pm2_5 ?? null,
          pm10: cur.pm10 ?? null,
          no2: cur.nitrogen_dioxide ?? null,
          o3: cur.ozone ?? null,
          so2: cur.sulphur_dioxide ?? null,
          co: cur.carbon_monoxide ?? null,
        })?.aqi ?? null
      : null;
    return {
      city: cities[i],
      us_aqi: cur?.us_aqi ?? null,
      naqi,
      pm25: cur?.pm2_5 ?? null,
      time: cur?.time ?? "",
      utcOffsetSeconds: r.utc_offset_seconds,
      timezone: r.timezone,
    };
  });
}

/** Hourly CPCB NAQI computed from instantaneous concentrations when the
 * pollutant arrays are present; all nulls when only `us_aqi` was requested. */
function hourlyNaqi(h: NonNullable<AqResponse["hourly"]>): (number | null)[] {
  const out: (number | null)[] = new Array(h.time.length).fill(null);
  if (!h.pm2_5 && !h.pm10) return out;
  for (let i = 0; i < out.length; i++) {
    const r = naqiFromAverages({
      pm25: pick(h.pm2_5, i),
      pm10: pick(h.pm10, i),
      no2: pick(h.nitrogen_dioxide, i),
      so2: pick(h.sulphur_dioxide, i),
      o3: pick(h.ozone, i),
      co: pick(h.carbon_monoxide, i),
    });
    out[i] = r ? r.aqi : null;
  }
  return out;
}

/** Hourly AQI (both scales) for many cities in one request. timezone=GMT keeps
 * every city on one shared timeline (used by the map time scrubber). Pass
 * `hourly: AQ_HOURLY_VARS` so the NAQI series can be computed. */
export async function fetchHourlyMulti(
  cities: CityInfo[],
  opts: { pastDays: number; forecastDays: number; timezone?: string; hourly?: string },
): Promise<{ city: CityInfo; utcOffsetSeconds: number; timezone: string; time: string[]; us_aqi: (number | null)[]; naqi: (number | null)[]; pm2_5: (number | null)[] }[]> {
  if (cities.length === 0) return [];
  const url = aqUrl({
    latitude: cities.map((c) => c.latitude).join(","),
    longitude: cities.map((c) => c.longitude).join(","),
    hourly: opts.hourly ?? "us_aqi",
    past_days: opts.pastDays,
    forecast_days: opts.forecastDays,
    timezone: opts.timezone ?? "GMT",
  });
  const res = await getJson<AqResponse | AqResponse[]>(url);
  const arr = Array.isArray(res) ? res : [res];
  const empty: (number | null)[] = [];
  return arr.map((r, i) => ({
    city: cities[i],
    utcOffsetSeconds: r.utc_offset_seconds,
    timezone: r.timezone,
    time: r.hourly?.time ?? [],
    us_aqi: r.hourly?.us_aqi ?? empty,
    naqi: r.hourly ? hourlyNaqi(r.hourly) : empty,
    pm2_5: r.hourly?.pm2_5 ?? empty,
  }));
}

/** Full hourly series (all pollutants + both AQI scales) for several cities in
 * one request — used by the Compare page. */
export async function fetchSeriesMulti(
  cities: CityInfo[],
  opts: { pastDays: number; forecastDays: number },
): Promise<{ city: CityInfo; timezone: string; hours: HourPoint[] }[]> {
  if (cities.length === 0) return [];
  const url = aqUrl({
    latitude: cities.map((c) => c.latitude).join(","),
    longitude: cities.map((c) => c.longitude).join(","),
    hourly: AQ_HOURLY_VARS,
    past_days: opts.pastDays,
    forecast_days: opts.forecastDays,
  });
  const res = await getJson<AqResponse | AqResponse[]>(url);
  const arr = Array.isArray(res) ? res : [res];
  return arr.map((r, i) => {
    const h = r.hourly;
    return {
      city: { ...cities[i], timezone: r.timezone },
      timezone: r.timezone,
      hours: h ? h.time.map((_, idx) => toHourPoint(h, idx)) : [],
    };
  });
}

/* --------------------------------- weather --------------------------------- */

interface WxResponse {
  hourly?: {
    time: string[];
    temperature_2m?: (number | null)[];
    relative_humidity_2m?: (number | null)[];
    precipitation?: (number | null)[];
    wind_speed_10m?: (number | null)[];
  };
}

/** Hourly weather for the same window as the air series (92 days back, 1 day
 * forward). Weather and air quality come from different Open-Meteo endpoints;
 * both return local-time hourly stamps, so they join on the hour string. */
export async function fetchCityWeather(city: CityInfo): Promise<WeatherHour[]> {
  const q = new URLSearchParams({
    latitude: city.latitude.toString(),
    longitude: city.longitude.toString(),
    hourly: "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m",
    past_days: "92",
    forecast_days: "1",
    timezone: "auto",
  });
  const res = await getJson<WxResponse>(`${WX_URL}?${q.toString()}`);
  const h = res.hourly;
  if (!h) return [];
  return h.time.map((t, i) => ({
    time: t,
    temp: pick(h.temperature_2m, i),
    humidity: pick(h.relative_humidity_2m, i),
    precip: pick(h.precipitation, i),
    wind: pick(h.wind_speed_10m, i),
  }));
}

/* -------------------------------- geocoding -------------------------------- */

interface GeoResponse {
  results?: {
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    country?: string;
    country_code?: string;
    admin1?: string;
    timezone?: string;
    population?: number;
  }[];
}

/** City name search via Open-Meteo geocoding. */
export async function geocodeCities(query: string, count = 6): Promise<GeocodingResult[]> {
  const q = new URLSearchParams({ name: query, count: String(count), language: "en", format: "json" });
  const res = await getJson<GeoResponse>(`${GEO_URL}?${q.toString()}`);
  const seen = new Set<string>();
  const out: GeocodingResult[] = [];
  for (const r of res.results ?? []) {
    const label = r.country ?? r.admin1 ?? "";
    const key = `${r.name}|${r.latitude.toFixed(2)}|${r.longitude.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      slug: `x-${r.latitude.toFixed(2)}-${r.longitude.toFixed(2)}`,
      name: r.name,
      country: label,
      latitude: r.latitude,
      longitude: r.longitude,
      external: true,
    });
  }
  return out;
}
