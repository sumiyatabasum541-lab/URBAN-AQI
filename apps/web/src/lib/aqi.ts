/** AQI scales and index math — all client-side.
 *
 * US AQI values come straight from Open-Meteo's `us_aqi` field (EPA 2024
 * breakpoint revision). To find the dominant pollutant we compute EPA
 * sub-indices from the concentrations ourselves.
 * Indian NAQI follows the CPCB breakpoint table; the "current" value uses
 * official averaging windows (24 h for PM2.5/PM10/NO2/SO2, 8 h for O3/CO) and
 * the CPCB completeness rule (≥3 pollutants, at least one of them PM). Hourly
 * chart values are computed from instantaneous concentrations for display.
 */

export interface CategoryInfo {
  ceiling: number;
  label: string;
  color: string;
}

export const US_CATEGORIES: CategoryInfo[] = [
  { ceiling: 50, label: "Good", color: "#00E400" },
  { ceiling: 100, label: "Moderate", color: "#FFFF00" },
  { ceiling: 150, label: "Unhealthy for sensitive groups", color: "#FF7E00" },
  { ceiling: 200, label: "Unhealthy", color: "#FF0000" },
  { ceiling: 300, label: "Very unhealthy", color: "#8F3F97" },
  { ceiling: Infinity, label: "Hazardous", color: "#7E0023" },
];

export const NAQI_CATEGORIES: CategoryInfo[] = [
  { ceiling: 50, label: "Good", color: "#4CAF50" },
  { ceiling: 100, label: "Satisfactory", color: "#CDDC39" },
  { ceiling: 200, label: "Moderate", color: "#FFC107" },
  { ceiling: 300, label: "Poor", color: "#FF7043" },
  { ceiling: 400, label: "Very poor", color: "#E53935" },
  { ceiling: Infinity, label: "Severe", color: "#8E24AA" },
];

export function categoryFor(aqi: number | null | undefined, scale: string): CategoryInfo | null {
  if (aqi === null || aqi === undefined || !Number.isFinite(aqi)) return null;
  const cats = scale === "in" ? NAQI_CATEGORIES : US_CATEGORIES;
  for (const c of cats) {
    if (aqi <= c.ceiling) return c;
  }
  return cats[cats.length - 1];
}

export function categoryColor(aqi: number | null | undefined, scale: string): string {
  return categoryFor(aqi, scale)?.color ?? "#8899AA";
}

export const POLLUTANT_LABELS: Record<string, string> = {
  pm25: "PM2.5",
  pm10: "PM10",
  no2: "NO2",
  o3: "O3",
  so2: "SO2",
  co: "CO",
};

export const POLLUTANT_ORDER = ["pm25", "pm10", "no2", "o3", "so2", "co"];

export const SCALE_LABEL: Record<string, string> = {
  us: "US AQI",
  in: "Indian NAQI",
};

/** WHO 2021 guideline levels (µg/m³) used for the small pollutant bars. */
export const GUIDELINES_UG: Record<string, number> = {
  pm25: 15.0,
  pm10: 45.0,
  no2: 25.0,
  o3: 100.0,
  so2: 40.0,
  co: 4000.0,
};

export const HEALTH_NOTES: Record<string, string> = {
  Good: "Air quality is satisfactory and air pollution poses little or no risk.",
  Moderate: "Unusually sensitive people should consider reducing prolonged or heavy exertion outdoors.",
  "Unhealthy for sensitive groups":
    "Children, older adults and people with asthma or heart conditions should reduce prolonged outdoor exertion.",
  Satisfactory: "Minor breathing discomfort possible for highly sensitive people.",
  Unhealthy: "Everyone should reduce prolonged outdoor exertion; sensitive groups should avoid it.",
  "Very unhealthy": "Avoid prolonged outdoor exertion; keep windows closed and run air filtration if available.",
  Poor: "Sensitive groups should avoid outdoor exertion; everyone may notice breathing discomfort.",
  Hazardous: "Stay indoors and keep activity levels low. Everyone should avoid being outside for long.",
  "Very poor": "Avoid outdoor physical activity. Sensitive groups should stay indoors.",
  Severe: "Health warning: everyone should avoid going outdoors, even for light activity.",
};

export function healthNote(aqi: number | null, scale: string): string {
  const cat = categoryFor(aqi, scale);
  if (!cat) return "";
  return HEALTH_NOTES[cat.label] ?? "";
}

/* ----------------------------- breakpoint math ----------------------------- */

type Segment = [number, number, number, number]; // (cLo, cHi, iLo, iHi)

/** Unit conversions to ppb at 25 °C, 1 atm. */
const UGM3_PER_PPB: Record<string, number> = { no2: 1.88, so2: 2.62, o3: 1.96 };
const UGM3_PER_PPM_CO = 1145.0;

const US_TABLES: Record<string, Segment[]> = {
  pm25: [
    [0.0, 9.0, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150],
    [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 325.4, 301, 500],
  ],
  pm10: [
    [0, 54, 0, 50], [55, 154, 51, 100], [155, 254, 101, 150],
    [255, 354, 151, 200], [355, 424, 201, 300], [425, 504, 301, 400], [505, 604, 401, 500],
  ],
  o3: [
    [0, 54, 0, 50], [55, 70, 51, 100], [71, 85, 101, 150],
    [86, 105, 151, 200], [106, 200, 201, 300],
  ],
  no2: [
    [0, 53, 0, 50], [54, 100, 51, 100], [101, 360, 101, 150],
    [361, 649, 151, 200], [650, 1249, 201, 300], [1250, 2049, 301, 400], [2050, 4049, 401, 500],
  ],
  so2: [
    [0, 35, 0, 50], [36, 75, 51, 100], [76, 185, 101, 150],
    [186, 304, 151, 200], [305, 604, 201, 300], [605, 804, 301, 400], [805, 1004, 401, 500],
  ],
  co: [
    [0.0, 4.4, 0, 50], [4.5, 9.4, 51, 100], [9.5, 12.4, 101, 150],
    [12.5, 15.4, 151, 200], [15.5, 30.4, 201, 300], [30.5, 40.4, 301, 400], [40.5, 50.4, 401, 500],
  ],
};

const NAQI_TABLES: Record<string, Segment[]> = {
  pm25: [
    [0, 30, 0, 50], [31, 60, 51, 100], [61, 90, 101, 200],
    [91, 120, 201, 300], [121, 250, 301, 400], [251, 500, 401, 500],
  ],
  pm10: [
    [0, 50, 0, 50], [51, 100, 51, 100], [101, 250, 101, 200],
    [251, 350, 201, 300], [351, 430, 301, 400], [431, 700, 401, 500],
  ],
  no2: [
    [0, 40, 0, 50], [41, 80, 51, 100], [81, 180, 101, 200],
    [181, 280, 201, 300], [281, 400, 301, 400], [401, 800, 401, 500],
  ],
  so2: [
    [0, 40, 0, 50], [41, 80, 51, 100], [81, 380, 101, 200],
    [381, 800, 201, 300], [801, 1600, 301, 400], [1601, 2400, 401, 500],
  ],
  co: [
    [0.0, 1.0, 0, 50], [1.1, 2.0, 51, 100], [2.1, 10.0, 101, 200],
    [10.1, 17.0, 201, 300], [17.1, 34.0, 301, 400], [34.1, 60.0, 401, 500],
  ],
  o3: [
    [0, 50, 0, 50], [51, 100, 51, 100], [101, 168, 101, 200],
    [169, 208, 201, 300], [209, 748, 301, 400], [749, 1100, 401, 500],
  ],
};

function withBridges(table: Segment[]): Segment[] {
  const out = table.map((s) => [...s] as Segment);
  for (let i = 0; i < table.length - 1; i++) {
    const prev = table[i];
    const next = table[i + 1];
    if (next[0] > prev[1]) out.push([prev[1], next[0], prev[3], next[2]]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

const BRIDGED: Record<string, Record<string, Segment[]>> = {
  us: Object.fromEntries(Object.entries(US_TABLES).map(([k, v]) => [k, withBridges(v)])),
  in: Object.fromEntries(Object.entries(NAQI_TABLES).map(([k, v]) => [k, withBridges(v)])),
};

function interp(value: number, table: Segment[]): number {
  if (value <= table[0][0]) return 0;
  for (const [cLo, cHi, iLo, iHi] of table) {
    if (value <= cHi) {
      if (cHi === cLo) return iHi;
      return iLo + (iHi - iLo) * (value - cLo) / (cHi - cLo);
    }
  }
  return table[table.length - 1][3];
}

function clean(v: number | null | undefined): number | null {
  if (v === null || v === undefined || !Number.isFinite(v) || v < 0) return null;
  return v;
}

export function roundHalfUp(x: number): number {
  return Math.floor(x + 0.5);
}

/* ------------------------------- US sub-indices ---------------------------- */

/** EPA sub-indices from concentrations in µg/m³. */
export function usSubIndices(conc: Record<string, number | null>): Record<string, number> {
  const out: Record<string, number> = {};
  const pm25 = clean(conc.pm25);
  if (pm25 !== null) out.pm25 = interp(pm25, BRIDGED.us.pm25);
  const pm10 = clean(conc.pm10);
  if (pm10 !== null) out.pm10 = interp(pm10, BRIDGED.us.pm10);
  const o3 = clean(conc.o3);
  if (o3 !== null) out.o3 = interp(o3 / UGM3_PER_PPB.o3, BRIDGED.us.o3);
  const no2 = clean(conc.no2);
  if (no2 !== null) out.no2 = interp(no2 / UGM3_PER_PPB.no2, BRIDGED.us.no2);
  const so2 = clean(conc.so2);
  if (so2 !== null) out.so2 = interp(so2 / UGM3_PER_PPB.so2, BRIDGED.us.so2);
  const co = clean(conc.co);
  if (co !== null) out.co = interp(co / UGM3_PER_PPM_CO, BRIDGED.us.co);
  return out;
}

/** Dominant pollutant key ("pm25", "o3", …) given concentrations, or null. */
export function dominantPollutant(conc: Record<string, number | null>): string | null {
  const subs = usSubIndices(conc);
  const keys = Object.keys(subs);
  if (keys.length === 0) return null;
  return keys.reduce((best, k) => (subs[k] > subs[best] ? k : best), keys[0]);
}

/* --------------------------------- NAQI ------------------------------------ */

/** CPCB NAQI from pre-averaged concentrations (µg/m³, CO in mg/m³).
 * Returns null when the completeness rule is not met: at least three
 * pollutants, at least one of them PM2.5 or PM10. */
export function naqiFromAverages(conc: {
  pm25?: number | null;
  pm10?: number | null;
  no2?: number | null;
  so2?: number | null;
  co_mg?: number | null; // mg/m³
  co?: number | null; // µg/m³ — converted internally
  o3?: number | null;
}): { aqi: number; dominant: string } | null {
  const coMg = conc.co_mg !== undefined && conc.co_mg !== null ? conc.co_mg : conc.co !== undefined && conc.co !== null ? conc.co / 1000 : null;
  const values: Record<string, number | null> = {
    pm25: clean(conc.pm25),
    pm10: clean(conc.pm10),
    no2: clean(conc.no2),
    so2: clean(conc.so2),
    co: clean(coMg),
    o3: clean(conc.o3),
  };
  const available = Object.entries(values).filter(([, v]) => v !== null) as [string, number][];
  if (available.length < 3 || !available.some(([k]) => k === "pm25" || k === "pm10")) return null;
  const subs: Record<string, number> = {};
  for (const [k, v] of available) subs[k] = interp(v, BRIDGED.in[k]);
  const dominant = Object.keys(subs).reduce((best, k) => (subs[k] > subs[best] ? k : best), Object.keys(subs)[0]);
  return { aqi: roundHalfUp(subs[dominant]), dominant };
}

/** Approximate CPCB NAQI from instantaneous (hourly) concentrations — used for
 * chart display where official averaging windows do not apply. */
export function naqiHourly(conc: Record<string, number | null>): number | null {
  const r = naqiFromAverages(conc);
  return r ? r.aqi : null;
}

/** Approximate CPCB PM2.5 sub-index (used in a few display helpers). */
export function naqiFromPm25(pm25: number | null | undefined): number | null {
  const pm = clean(pm25);
  if (pm === null) return null;
  return roundHalfUp(interp(pm, BRIDGED.in.pm25));
}
