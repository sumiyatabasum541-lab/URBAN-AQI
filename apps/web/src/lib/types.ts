/** Shared types. The app talks to Open-Meteo APIs directly from the browser —
 * there is no backend in front of the data any more. */

export interface CityInfo {
  slug: string;
  name: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone?: string;
}

export type Scale = "us" | "in";
export type Range = "24h" | "7d" | "30d" | "3m";

/** One hourly reading in the city's local time (Open-Meteo returns local ISO strings). */
export interface HourPoint {
  /** Local ISO string, e.g. 2026-12-15T15:00 (no zone suffix — city local wall time). */
  time: string;
  us_aqi: number | null;
  naqi: number | null;
  values: {
    pm25: number | null;
    pm10: number | null;
    no2: number | null;
    o3: number | null;
    so2: number | null;
    co: number | null;
    [key: string]: number | null;
  };
}

export interface WeatherHour {
  time: string;
  temp: number | null;
  humidity: number | null;
  wind: number | null;
  precip: number | null;
}

/** Everything a city view needs: past + forecast hours in one series. */
export interface CityAirSeries {
  city: CityInfo;
  utcOffsetSeconds: number;
  /** Hours from -92d to +7d relative to today (Open-Meteo trims what exists). */
  hours: HourPoint[];
  /** Index of the first forecast hour (first hour >= current hour). */
  forecastFrom: number;
  current: {
    time: string;
    us_aqi: number | null;
    naqi: number | null;
    naqi_complete: boolean;
    dominant: string | null;
    values: HourPoint["values"];
  };
}

export interface GeocodingResult {
  slug: string;
  name: string;
  country: string;
  latitude: number;
  longitude: number;
  external: true;
}

export type { HourPoint as HourlyPoint };
