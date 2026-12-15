/** The twelve configured cities — loaded instantly, everything else is fetched
 * on demand via Open-Meteo geocoding. Mirrors config/cities.json. */
import type { CityInfo } from "./types";

export type { CityInfo };

export const CONFIGURED_CITIES: CityInfo[] = [
  { slug: "delhi", name: "Delhi", country: "India", latitude: 28.6139, longitude: 77.209, timezone: "Asia/Kolkata" },
  { slug: "mumbai", name: "Mumbai", country: "India", latitude: 19.076, longitude: 72.8777, timezone: "Asia/Kolkata" },
  { slug: "bengaluru", name: "Bengaluru", country: "India", latitude: 12.9716, longitude: 77.5946, timezone: "Asia/Kolkata" },
  { slug: "kolkata", name: "Kolkata", country: "India", latitude: 22.5726, longitude: 88.3639, timezone: "Asia/Kolkata" },
  { slug: "chennai", name: "Chennai", country: "India", latitude: 13.0827, longitude: 80.2707, timezone: "Asia/Kolkata" },
  { slug: "hyderabad", name: "Hyderabad", country: "India", latitude: 17.385, longitude: 78.4867, timezone: "Asia/Kolkata" },
  { slug: "london", name: "London", country: "United Kingdom", latitude: 51.5074, longitude: -0.1278, timezone: "Europe/London" },
  { slug: "los-angeles", name: "Los Angeles", country: "United States", latitude: 34.0522, longitude: -118.2437, timezone: "America/Los_Angeles" },
  { slug: "beijing", name: "Beijing", country: "China", latitude: 39.9042, longitude: 116.4074, timezone: "Asia/Shanghai" },
  { slug: "sydney", name: "Sydney", country: "Australia", latitude: -33.8688, longitude: 151.2093, timezone: "Australia/Sydney" },
  { slug: "cairo", name: "Cairo", country: "Egypt", latitude: 30.0444, longitude: 31.2357, timezone: "Africa/Cairo" },
  { slug: "sao-paulo", name: "Sao Paulo", country: "Brazil", latitude: -23.5505, longitude: -46.6333, timezone: "America/Sao_Paulo" },
];

export function configuredCity(slug: string): CityInfo | undefined {
  return CONFIGURED_CITIES.find((c) => c.slug === slug);
}

/** External (geocoded) cities use the slug prefix `x-` with the coordinates
 * encoded, e.g. `x-35.68-139.76`. The display name travels in the `?name=`
 * query param so a reload reproduces the page. */
export function externalSlug(lat: number, lon: number): string {
  return `x-${lat.toFixed(2)}-${lon.toFixed(2)}`;
}

export function isExternalSlug(slug: string): boolean {
  return slug.startsWith("x-");
}

export function parseExternalSlug(slug: string): { latitude: number; longitude: number } | null {
  const m = /^x-(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$/.exec(slug);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude };
}

/** Nearest configured city (haversine) — computed in the browser only. */
export function nearestCity(lat: number, lon: number): CityInfo {
  let best = CONFIGURED_CITIES[0];
  let bestD = Infinity;
  for (const c of CONFIGURED_CITIES) {
    const dR =
      Math.sin(((lat - c.latitude) * Math.PI) / 360) ** 2 +
      Math.cos((lat * Math.PI) / 180) * Math.cos((c.latitude * Math.PI) / 180) * Math.sin(((lon - c.longitude) * Math.PI) / 360) ** 2;
    const d = 2 * 6371 * Math.sqrt(dR);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}
