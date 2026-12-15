import "maplibre-gl/dist/maplibre-gl.css";
import type maplibregl from "maplibre-gl";

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { FeatureCollection } from "geojson";
import { AQ_HOURLY_VARS, fetchHourlyMulti } from "@/lib/openmeteo";
import { CONFIGURED_CITIES } from "@/lib/cities";
import type { Scale } from "@/lib/types";
import { categoryColor, NAQI_CATEGORIES, POLLUTANT_LABELS, POLLUTANT_ORDER, SCALE_LABEL, US_CATEGORIES } from "@/lib/aqi";
import { fmtNum } from "@/lib/format";
import { usePageMeta } from "@/hooks/usePageMeta";
import { usePrefersReducedMotion } from "@/hooks/usePrefersReducedMotion";
import { useStore } from "@/store/store";
import PageTransition from "@/components/PageTransition";
import Sparkline from "@/components/Sparkline";
import { StateWrapper } from "@/components/StateWrapper";

type MapLibreMap = import("maplibre-gl").Map;

const STYLE_URL = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, © <a href="https://carto.com/attributions">CARTO</a>';
const SOURCE_ID = "city-points";
const LAYER_ID = "city-points-circles";
const FALLBACK_CENTER: [number, number] = [20, 25];
const POLLUTANT_OPTIONS = ["aqi", ...POLLUTANT_ORDER];

type SeriesRow = Awaited<ReturnType<typeof fetchHourlyMulti>>[number];

interface MapPoint {
  slug: string;
  name: string;
  country: string;
  latitude: number;
  longitude: number;
  value: number | null;
  aqi: number | null;
  category: string;
  color: string;
}

/** The shared UTC timeline from the GMT-timed response (all rows share it). */
function timeline(rows: SeriesRow[]): string[] {
  return rows[0]?.time ?? [];
}

function valueAt(row: SeriesRow, idx: number, pollutant: string, scale: Scale): number | null {
  if (pollutant === "aqi") return (scale === "in" ? row.naqi[idx] : row.us_aqi[idx]) ?? null;
  if (pollutant === "pm25") return row.pm2_5[idx] ?? null;
  return null;
}

function pointColor(value: number | null, pollutant: string, scale: Scale): string {
  if (pollutant === "aqi") return categoryColor(value, scale);
  return bandColor(value);
}

/** Concentration bands (µg/m³) shared by the legend and the point colors. */
const BANDS: { max: number; color: string }[] = [
  { max: 15, color: "#00E400" },
  { max: 35, color: "#F5D000" },
  { max: 75, color: "#FF7E00" },
  { max: 150, color: "#FF0000" },
  { max: 300, color: "#8F3F97" },
  { max: Infinity, color: "#7E0023" },
];

function bandColor(value: number | null): string {
  if (value === null) return "#8899AA";
  for (const b of BANDS) if (value <= b.max) return b.color;
  return BANDS[BANDS.length - 1].color;
}

function toFeatureCollection(points: MapPoint[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: points.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.longitude, p.latitude] },
      properties: {
        slug: p.slug,
        name: p.name,
        country: p.country,
        value: p.value,
        aqi: p.aqi,
        category: p.category,
        color: p.color,
      },
    })),
  };
}

function applyPoints(map: MapLibreMap, points: MapPoint[]): void {
  const source = map.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
  if (source) source.setData(toFeatureCollection(points));
}

export default function MapPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const scale = useStore((s) => s.scale);
  const reduced = usePrefersReducedMotion();

  const pollutantParam = searchParams.get("pollutant");
  const pollutant = pollutantParam && POLLUTANT_OPTIONS.includes(pollutantParam) ? pollutantParam : "aqi";

  const [idx, setIdx] = useState<number | null>(null); // null = latest
  const [playing, setPlaying] = useState(false);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const idxRef = useRef<number>(-1);
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);

  const setParam = (key: string, value: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === null) next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });
  };

  usePageMeta(
    "Air quality map",
    "Explore live air quality on a light map: filter by pollutant, scrub the last 7 days hour by hour and click a city for details.",
  );

  const { data: rows, isFetching, error, refetch } = useQuery({
    queryKey: ["map-series"],
    queryFn: () =>
      fetchHourlyMulti(CONFIGURED_CITIES, {
        pastDays: 7,
        forecastDays: 0,
        timezone: "GMT",
        hourly: AQ_HOURLY_VARS,
      }),
    staleTime: 5 * 60_000,
  });

  const steps = useMemo(() => timeline(rows ?? []), [rows]);
  const maxIdx = Math.max(0, steps.length - 1);
  const currentIdx = idx === null ? maxIdx : Math.min(idx, maxIdx);

  /* Keep the index clamped when new data shifts the array. */
  useEffect(() => {
    idxRef.current = currentIdx;
  }, [currentIdx]);

  const points = useMemo<MapPoint[]>(() => {
    if (!rows || steps.length === 0) return [];
    return rows.map((r) => {
      const value = valueAt(r, currentIdx, pollutant, scale);
      const aqi = (scale === "in" ? r.naqi[currentIdx] : r.us_aqi[currentIdx]) ?? null;
      const isAqi = pollutant === "aqi";
      return {
        slug: r.city.slug,
        name: r.city.name,
        country: r.city.country,
        latitude: r.city.latitude,
        longitude: r.city.longitude,
        value,
        aqi,
        category: isAqi ? (catColorLabel(value, scale) ?? "—") : POLLUTANT_LABELS[pollutant],
        color: pointColor(value, pollutant, scale),
      };
    });
  }, [rows, steps.length, currentIdx, pollutant, scale]);

  /* MapLibre is imported dynamically so it only loads on this route. */
  useEffect(() => {
    let cancelled = false;
    let loaded = false;
    let map: MapLibreMap | null = null;
    setMapReady(false);
    setMapFailed(false);

    const init = async () => {
      try {
        const maplibregl = await import("maplibre-gl");
        // Preflight the style so a blocked tile CDN degrades gracefully instead of a blank canvas.
        const res = await fetch(STYLE_URL, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error("Style request failed");
        if (cancelled || !containerRef.current) return;
        const created = new maplibregl.Map({
          container: containerRef.current,
          style: STYLE_URL,
          center: FALLBACK_CENTER,
          zoom: 2.4,
          attributionControl: { customAttribution: ATTRIBUTION },
        });
        map = created;
        mapRef.current = created;
        created.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
        created.on("load", () => {
          loaded = true;
          if (cancelled) return;
          created.addSource(SOURCE_ID, { type: "geojson", data: toFeatureCollection([]) });
          created.addLayer({
            id: LAYER_ID,
            type: "circle",
            source: SOURCE_ID,
            paint: {
              "circle-color": ["get", "color"],
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 6, 4, 11, 6, 18, 9, 28],
              "circle-opacity": 0.9,
              "circle-stroke-width": 1.5,
              "circle-stroke-color": "rgba(255,255,255,0.85)",
            },
          } as never);
          created.on("click", LAYER_ID, (e) => {
            const feature = e.features?.[0];
            const props = feature?.properties;
            const slug = props && typeof props.slug === "string" ? (props.slug as string) : null;
            if (!slug) return;
            setSelectedSlug(slug);
            const geom = feature?.geometry;
            if (geom && geom.type === "Point") {
              const [lng, lat] = geom.coordinates;
              created.flyTo({
                center: [lng, lat],
                zoom: Math.max(created.getZoom(), 4.5),
                duration: reducedRef.current ? 0 : 900,
                padding: window.innerWidth >= 768 ? { top: 0, bottom: 0, left: 0, right: 380 } : 0,
              });
            }
          });
          created.on("mouseenter", LAYER_ID, () => {
            created.getCanvas().style.cursor = "pointer";
          });
          created.on("mouseleave", LAYER_ID, () => {
            created.getCanvas().style.cursor = "";
          });
          setMapReady(true);
        });
        created.on("error", () => {
          if (!loaded && !cancelled) setMapFailed(true);
        });
      } catch {
        if (!cancelled) setMapFailed(true);
      }
    };
    void init();

    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
    };
  }, [retryToken]);

  /* Push fresh readings into the GeoJSON source whenever they change. */
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    applyPoints(map, points);
  }, [mapReady, points]);

  /* Playback: step forward every 1.2s and stop at the end. */
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const cur = idxRef.current;
      const next = Math.min(cur + 1, maxIdx);
      if (next === cur) {
        setPlaying(false);
        return;
      }
      idxRef.current = next;
      setIdx(next);
    }, 1200);
    return () => window.clearInterval(id);
  }, [playing, maxIdx]);

  const handlePlay = () => {
    if (currentIdx >= maxIdx) {
      idxRef.current = 0;
      setIdx(0);
    }
    setPlaying(true);
  };

  const sliderLabel = useMemo(() => {
    const ts = steps[currentIdx];
    if (!ts) return "latest";
    return `${ts.replace("T", " ")} UTC`;
  }, [steps, currentIdx]);

  const selected = useMemo(() => points.find((p) => p.slug === selectedSlug) ?? null, [points, selectedSlug]);
  const selectedRow = useMemo(() => rows?.find((r) => r.city.slug === selectedSlug) ?? null, [rows, selectedSlug]);
  const sparkValues = useMemo(() => {
    if (!selectedRow) return [];
    const series = scale === "in" ? selectedRow.naqi : selectedRow.us_aqi;
    const from = Math.max(0, maxIdx - 23);
    const out: (number | null)[] = [];
    for (let i = from; i <= maxIdx; i++) out.push(series[i] ?? null);
    return out;
  }, [selectedRow, maxIdx, scale]);

  return (
    <PageTransition>
      <div className="mx-auto w-full max-w-7xl px-4 pb-6">
        <h1 className="sr-only">Air quality map</h1>
        <div
          className="relative overflow-hidden rounded-[20px]"
          style={{ height: "calc(100vh - 140px)", minHeight: 520 }}
          role="region"
          aria-label="Interactive air quality map"
        >
          <div ref={containerRef} className={`h-full w-full ${mapFailed ? "bg-fallback" : ""}`} />

          {!mapReady && !mapFailed && (
            <div className="bg-fallback absolute inset-0 flex items-center justify-center" aria-busy="true">
              <div className="skeleton h-10 w-48" />
              <span className="sr-only">Loading map…</span>
            </div>
          )}

          {mapFailed && (
            <div className="absolute inset-0 flex items-center justify-center p-4">
              <div className="glass glass-sm max-w-sm p-6 text-center">
                <h2 className="text-lg">Map tiles could not load</h2>
                <p className="text-soft m-0 mt-1 text-sm">
                  The basemap could not be reached right now. City readings still update in the panel — or try loading the map again.
                </p>
                <button className="btn-ghost mt-3" onClick={() => setRetryToken((t) => t + 1)}>
                  Retry
                </button>
              </div>
            </div>
          )}

          {/* Floating glass control panel (real HTML above the map canvas) */}
          <div className="glass glass-sm absolute left-4 top-4 z-10 flex max-h-[calc(100%_-_2rem)] w-[min(88vw,300px)] flex-col gap-3 overflow-y-auto p-4">
            {mapFailed && (
              <p className="m-0 text-sm font-semibold" role="status">
                Map tiles could not load
              </p>
            )}

            <label className="flex flex-col gap-1 text-sm">
              <span className="text-soft">Pollutant</span>
              <select
                className="input h-9"
                value={pollutant}
                onChange={(e) => setParam("pollutant", e.target.value)}
                aria-label="Pollutant to display"
              >
                {POLLUTANT_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p === "aqi" ? "AQI" : POLLUTANT_LABELS[p]}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-sm">
                <span className="text-soft">Time</span>
                <span className="tabular">{sliderLabel}</span>
              </div>
              <input
                type="range"
                className="w-full accent-[var(--accent)]"
                min={0}
                max={maxIdx}
                step={1}
                value={currentIdx}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setPlaying(false);
                  idxRef.current = v;
                  setIdx(v);
                }}
                aria-label="Time within the last 7 days"
                aria-valuetext={sliderLabel}
              />
              <div className="flex gap-2">
                <button className="btn-ghost flex-1 justify-center" onClick={handlePlay} disabled={playing} aria-pressed={playing}>
                  Play
                </button>
                <button className="btn-ghost flex-1 justify-center" onClick={() => setPlaying(false)} disabled={!playing}>
                  Pause
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1 text-sm">
              <span className="text-soft">Legend · {pollutant === "aqi" ? SCALE_LABEL[scale] : "concentration"}</span>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {(pollutant === "aqi" ? (scale === "in" ? NAQI_CATEGORIES : US_CATEGORIES) : pollutantLegend()).map((c) => (
                  <li key={c.label} className="flex items-center gap-2 text-xs">
                    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} aria-hidden="true" />
                    <span className="text-soft">{c.label}</span>
                  </li>
                ))}
              </ul>
            </div>

            {error && (
              <div className="rounded-[10px] border border-black/10 bg-black/5 p-2" role="alert">
                <p className="text-soft m-0 text-xs">{error.message}</p>
                <button className="btn-ghost mt-1" onClick={() => void refetch()}>
                  Try again
                </button>
              </div>
            )}
            {isFetching && !error && (
              <p className="text-soft m-0 text-xs" role="status">
                Updating readings…
              </p>
            )}
          </div>
        </div>
      </div>

      {/* City details side panel */}
      {selected && (
        <aside
          className="glass glass-sm fixed right-4 top-24 z-30 flex max-h-[calc(100vh_-_120px)] w-[min(92vw,360px)] flex-col overflow-y-auto p-5"
          aria-label={`Air quality details for ${selected.name}`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xl">{selected.name}</h2>
              <p className="text-soft m-0 text-sm">{selected.country}</p>
            </div>
            <button className="btn-ghost" onClick={() => setSelectedSlug(null)} aria-label="Close city panel">
              ×
            </button>
          </div>

          <div className="mt-4 flex items-end gap-2">
            <span className="tabular text-[44px] leading-none font-bold">{fmtNum(selected.value, pollutant === "aqi" ? 0 : 1)}</span>
            <span className="text-soft pb-1 text-sm">{pollutant === "aqi" ? SCALE_LABEL[scale] : POLLUTANT_LABELS[pollutant]}</span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className="inline-block h-3.5 w-3.5 rounded-full"
              style={{ background: selected.color }}
              aria-hidden="true"
            />
            <span className="font-semibold">{selected.category ?? "Unknown"}</span>
          </div>
          <p className="text-soft m-0 mt-2 text-xs">
            {steps[currentIdx] ? `Reading for ${steps[currentIdx].replace("T", " ")} UTC` : "Latest available reading"}
            {pollutant !== "aqi" && selected.aqi !== null && (
              <>
                {" · "}
                Overall AQI {fmtNum(selected.aqi)}
              </>
            )}
          </p>

          <div className="mt-4">
            <p className="text-soft m-0 mb-1 text-sm">Last 24 hours</p>
            <StateWrapper
              loading={!rows}
              error={error}
              onRetry={() => void refetch()}
              height={72}
              empty={sparkValues.filter((v) => v !== null).length < 2}
              emptyMessage="No history yet"
            >
              {sparkValues.filter((v) => v !== null).length >= 2 ? (
                <Sparkline
                  values={sparkValues}
                  color={selected.color}
                  width={280}
                  height={48}
                  label={`${selected.name}: AQI over the last 24 hours`}
                />
              ) : null}
            </StateWrapper>
          </div>

          <Link to={`/city/${selected.slug}`} className="btn-solid mt-4">
            Open dashboard
          </Link>
        </aside>
      )}
    </PageTransition>
  );
}

function catColorLabel(aqi: number | null, scale: Scale): string | null {
  if (aqi === null) return null;
  const cats = scale === "in" ? NAQI_CATEGORIES : US_CATEGORIES;
  for (const c of cats) {
    if (aqi <= c.ceiling) return c.label;
  }
  return cats[cats.length - 1].label;
}

/** Concentration mode legend bands (values in µg/m³). */
function pollutantLegend(): { label: string; color: string }[] {
  let lo = 0;
  return BANDS.map((b) => {
    const label = b.max === Infinity ? `${lo}+ µg/m³` : `${lo}–${b.max} µg/m³`;
    lo = b.max === Infinity ? lo : b.max;
    return { label, color: b.color };
  });
}
