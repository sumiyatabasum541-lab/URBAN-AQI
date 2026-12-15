import { useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchCityAir, fetchCityWeather } from "@/lib/openmeteo";
import { configuredCity, isExternalSlug, parseExternalSlug } from "@/lib/cities";
import type { CityAirSeries, Scale, Range } from "@/lib/types";
import { categoryFor, dominantPollutant, POLLUTANT_LABELS, POLLUTANT_ORDER, SCALE_LABEL, GUIDELINES_UG, healthNote } from "@/lib/aqi";
import { fmtNum } from "@/lib/format";
import { useStore } from "@/store/store";
import { usePageMeta } from "@/hooks/usePageMeta";
import { GlassCard, Reveal, SectionTitle } from "@/components/GlassCard";
import PageTransition from "@/components/PageTransition";
import CountUp from "@/components/CountUp";
import ScaleSwitch from "@/components/ScaleSwitch";
import { CopyLinkButton, CsvDownloadButton } from "@/components/LinkButtons";
import { StateWrapper } from "@/components/StateWrapper";
import { echarts, ReactEChartsCore } from "@/lib/echarts";
import type { EChartsOption } from "echarts";

const RANGES: { id: Range; label: string }[] = [
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "3m", label: "3 months" },
];

const POLLUTANT_OPTIONS = ["aqi", ...POLLUTANT_ORDER];

/** Light chart palette shared by every chart on the page. */
const INK_SOFT = "#54687C";
const SPLIT = "rgba(22,40,58,0.10)";
const AXIS = "rgba(22,40,58,0.25)";
const TIP = { backgroundColor: "rgba(255,255,255,0.95)", borderColor: "rgba(22,40,58,0.15)", textStyle: { color: "#16283A" } };

function useCityFromRoute(): { city: ReturnType<typeof resolveCity>; name: string; country: string } {
  const { slug = "delhi" } = useParams();
  const [search] = useSearchParams();
  const resolved = resolveCity(slug, search);
  return { city: resolved, name: resolved?.name ?? slug, country: resolved?.country ?? "" };
}

function resolveCity(slug: string, search: URLSearchParams) {
  const configured = configuredCity(slug);
  if (configured) return configured;
  if (isExternalSlug(slug)) {
    const coords = parseExternalSlug(slug);
    if (!coords) return null;
    return {
      slug,
      name: search.get("name") ?? "Selected location",
      country: search.get("country") ?? "",
      latitude: coords.latitude,
      longitude: coords.longitude,
    };
  }
  return null;
}

/** Local date (YYYY-MM-DD) from an Open-Meteo local ISO hour string. */
const localDate = (time: string) => time.slice(0, 10);

export default function CityDashboard() {
  const { slug = "delhi" } = useParams();
  const [search, setSearch] = useSearchParams();
  const storeScale = useStore((s) => s.scale);
  const setStoreScale = useStore((s) => s.setScale);
  const { city, name, country } = useCityFromRoute();

  const range = (search.get("range") as Range) ?? "7d";
  const scale: Scale = (search.get("scale") as Scale) ?? storeScale;
  const overlay = search.get("overlay") === "weather";
  const focusDate = search.get("date");
  const pollutant = search.get("pollutant") ?? "aqi";

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(search);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setSearch(next, { replace: true });
  };

  const setScaleBoth = (s: Scale) => {
    setStoreScale(s);
    setParam("scale", s);
  };

  usePageMeta(
    city ? `${name} air quality` : "City dashboard",
    "Current air quality, three months of hourly history, the seven-day CAMS forecast and the best time to be outside.",
  );

  // One request powers the whole dashboard: 92 days past + 7 days forecast.
  const { data: air, isLoading: airLoading, error: airError, refetch: airRefetch } = useQuery({
    queryKey: ["city-air", slug],
    queryFn: () => fetchCityAir(city!),
    enabled: !!city,
    staleTime: 5 * 60_000,
  });

  const { data: weather, isLoading: wxLoading } = useQuery({
    queryKey: ["city-weather", slug],
    queryFn: () => fetchCityWeather(city!),
    enabled: !!city && overlay,
    staleTime: 5 * 60_000,
  });

  const timezone = air?.city.timezone ?? city?.timezone ?? "";

  const currentAqi = air ? (scale === "in" ? air.current.naqi : air.current.us_aqi) : null;
  const dominant = useMemo(() => dominantPollutant(air?.current.values ?? {}), [air]);
  const cat = categoryFor(currentAqi, scale);

  /* Daily aggregation over the cached 92 days (stripes + best/worst). */
  const daily = useMemo(() => {
    const byDate = new Map<string, { date: string; sum: number; n: number }>();
    for (const p of air?.hours ?? []) {
      const aqi = scale === "in" ? p.naqi : p.us_aqi;
      if (aqi === null) continue;
      const d = localDate(p.time);
      const rec = byDate.get(d) ?? { date: d, sum: 0, n: 0 };
      rec.sum += aqi;
      rec.n += 1;
      byDate.set(d, rec);
    }
    return [...byDate.values()]
      .map((r) => ({ date: r.date, aqi: r.n > 0 ? Math.round(r.sum / r.n) : null }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [air, scale]);

  const bestWorst = useMemo(() => {
    const arr = daily.filter((d) => d.aqi !== null) as { date: string; aqi: number }[];
    const best = [...arr].sort((a, b) => a.aqi - b.aqi).slice(0, 5);
    const worst = [...arr].sort((a, b) => b.aqi - a.aqi).slice(0, 5);
    return { best, worst };
  }, [daily]);

  const trendHours = useMemo(() => {
    if (!air) return [];
    // History ranges end at "now" (first forecast hour) — the forecast is its
    // own chart above, and weather overlays only cover the past window.
    const end = air.forecastFrom;
    const n = range === "24h" ? 24 : range === "7d" ? 24 * 7 : range === "30d" ? 24 * 30 : air.hours.length;
    return air.hours.slice(Math.max(0, end - n), end);
  }, [air, range]);

  const forecastHours = useMemo(() => (air ? air.hours.slice(air.forecastFrom) : []), [air]);

  const bestTime = useMemo(() => {
    if (forecastHours.length === 0) return null;
    const daylight = forecastHours.slice(0, 48).filter((p) => {
      const h = Number(p.time.slice(11, 13));
      return h >= 6 && h <= 22;
    });
    const aqiOf = (p: CityAirSeries["hours"][number]) => (scale === "in" ? p.naqi : p.us_aqi);
    const pool = (daylight.length >= 6 ? daylight : forecastHours.slice(0, 48)).filter((p) => aqiOf(p) !== null);
    if (pool.length === 0) return null;
    let bestP = pool[0];
    for (const p of pool) if ((aqiOf(p) as number) < (aqiOf(bestP) as number)) bestP = p;
    return bestP;
  }, [forecastHours, scale]);

  const csvRows = useMemo(
    () =>
      (air?.hours ?? []).map((p) => ({
        time: p.time,
        us_aqi: p.us_aqi,
        naqi: p.naqi,
        pm2_5: p.values.pm25,
        pm10: p.values.pm10,
        no2: p.values.no2,
        o3: p.values.o3,
        so2: p.values.so2,
        co: p.values.co,
      })),
    [air],
  );

  if (!city) {
    return (
      <PageTransition>
        <div className="mx-auto max-w-2xl px-4 pt-24 text-center">
          <h1 className="text-[40px]">Unknown city</h1>
          <p className="text-soft mt-2">We could not resolve “{slug}”. Search for a city instead.</p>
        </div>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="mx-auto w-full max-w-7xl px-4 pb-6">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-3 pt-6">
          <div>
            <h1 className="text-[40px]">{name}</h1>
            <p className="text-soft m-0 text-sm">{[country, timezone].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <ScaleSwitch value={scale} onChange={setScaleBoth} />
            <CopyLinkButton />
            <CsvDownloadButton filename={`${slug}-air-quality.csv`} rows={csvRows} />
          </div>
        </div>

        {/* Current card */}
        <GlassCard className="mt-6 p-6" strong>
          <StateWrapper loading={airLoading} error={airError} onRetry={() => void airRefetch()} height={160}>
            <div className="flex flex-wrap items-start gap-x-10 gap-y-4">
              <div>
                <div className="flex items-end gap-3">
                  <CountUp value={currentAqi} className="text-[56px] leading-none font-bold" />
                  <span className="text-soft pb-2 text-sm">{SCALE_LABEL[scale]}</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span className="inline-block h-3.5 w-3.5 rounded-full" style={{ background: cat?.color ?? "#8899AA" }} aria-hidden="true" />
                  <span className="font-semibold">{cat?.label ?? "No data"}</span>
                  {scale === "in" && air && !air.current.naqi_complete && currentAqi === null && <span className="badge badge-soft">Incomplete data</span>}
                </div>
              </div>
              <div className="text-soft text-sm">
                <p className="m-0">Main pollutant: <span className="text-[var(--ink)]">{dominant ? POLLUTANT_LABELS[dominant] : "—"}</span></p>
                <p className="m-0">Updated {air?.current.time ? air.current.time.replace("T", " ") + " local" : "—"}</p>
                <span className="badge badge-soft mt-2">Modeled · CAMS via Open-Meteo</span>
              </div>
              <p className="max-w-md flex-1 basis-64 text-sm leading-relaxed text-soft">{healthNote(currentAqi, scale)}</p>
            </div>
          </StateWrapper>
        </GlassCard>

        {/* Pollutant tiles */}
        <section className="mt-6" aria-label="Pollutant breakdown">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {POLLUTANT_ORDER.map((p) => {
              const v = air?.current.values?.[p] ?? null;
              const guideline = GUIDELINES_UG[p] ?? 1;
              const pct = v !== null ? Math.min(100, (v / guideline) * 100) : 0;
              return (
                <GlassCard key={p} className="p-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-semibold">{POLLUTANT_LABELS[p]}</span>
                    <span className="text-soft text-xs">µg/m³</span>
                  </div>
                  <p className="tabular m-0 mt-1 text-2xl font-bold">{fmtNum(v, 1)}</p>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/10" role="img"
                    aria-label={`${POLLUTANT_LABELS[p]} at ${fmtNum(v, 1)}, ${pct.toFixed(0)}% of the guideline level`}>
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: pct > 100 ? "#FF0000" : pct > 60 ? "#FF7E00" : "#4CAF50" }} />
                  </div>
                  <p className="text-soft m-0 mt-1 text-xs">{pct.toFixed(0)}% of guideline</p>
                </GlassCard>
              );
            })}
          </div>
        </section>

        {/* Forecast */}
        <section className="mt-8" aria-label="Seven day forecast">
          <SectionTitle sub="Direct CAMS model forecast from the Open-Meteo Air Quality API.">
            Next 7 days
          </SectionTitle>
          <GlassCard className="p-4" strong>
            <StateWrapper loading={airLoading} error={airError} height={320} emptyMessage="No forecast hours available.">
              {forecastHours.length > 0 && (
                <>
                  {bestTime && (
                    <p className="text-soft m-0 mb-2 text-sm">
                      Best time to go outside: <strong className="text-[var(--ink)]">{bestTime.time.replace("T", " ")}</strong>
                      {(scale === "in" ? bestTime.naqi : bestTime.us_aqi) !== null && (
                        <> · AQI about {Math.round((scale === "in" ? bestTime.naqi : bestTime.us_aqi) as number)} ({SCALE_LABEL[scale]})</>
                      )}
                    </p>
                  )}
                  <ForecastChart data={forecastHours} scale={scale} />
                </>
              )}
            </StateWrapper>
          </GlassCard>
        </section>

        {/* Trend chart */}
        <section className="mt-8" aria-label="History trend">
          <div className="flex flex-wrap items-center gap-2">
            <SectionTitle sub="Zoom and pan inside the chart.">Trend</SectionTitle>
            <div className="glass glass-sm mb-3 flex p-0.5" role="group" aria-label="Range">
              {RANGES.map((r) => (
                <button key={r.id} aria-pressed={range === r.id}
                  className={`rounded-[10px] px-3 py-1 text-sm font-semibold ${range === r.id ? "bg-white/70 text-[var(--ink)] shadow-sm" : "text-soft"}`}
                  onClick={() => setParam("range", r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            <select className="input mb-3" style={{ width: "7rem" }} value={pollutant} onChange={(e) => setParam("pollutant", e.target.value)}
              aria-label="Series to plot">
              {POLLUTANT_OPTIONS.map((p) => (
                <option key={p} value={p}>{p === "aqi" ? "AQI" : POLLUTANT_LABELS[p]}</option>
              ))}
            </select>
            <button className="btn-ghost mb-3" aria-pressed={overlay} onClick={() => setParam("overlay", overlay ? null : "weather")}>
              {overlay ? "Hide weather" : "Weather overlay"}
            </button>
          </div>
          <GlassCard className="p-4" strong>
            <StateWrapper loading={airLoading || (overlay && wxLoading)} error={airError} onRetry={() => void airRefetch()} height={340}
              emptyMessage="No data for this period">
              {trendHours.length > 0 && <TrendChart data={trendHours} weather={weather ?? []} pollutant={pollutant} overlay={overlay && !!weather} scale={scale} />}
            </StateWrapper>
          </GlassCard>
        </section>

        {/* Daily stripes + side panel */}
        <section className="mt-8" aria-label="Daily air quality">
          <SectionTitle sub="Each square is one day — the average AQI from the last three months. Click a day for its hourly curve.">Daily stripes</SectionTitle>
          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <GlassCard className="p-4" strong>
              <StateWrapper loading={airLoading} height={150} emptyMessage="No data for this period">
                {daily.length > 0 && <DayStripes days={daily} scale={scale} onPick={(d) => setParam("date", d)} />}
              </StateWrapper>
            </GlassCard>
            <GlassCard className="p-4" strong>
              <h3 className="text-lg">{focusDate ? `Hourly detail — ${focusDate}` : "Pick a day"}</h3>
              <DayDetail air={air} date={focusDate} scale={scale} />
            </GlassCard>
          </div>
        </section>

        {/* Best / worst days */}
        <section className="mt-8 grid gap-4 md:grid-cols-2" aria-label="Best and worst days">
          <Reveal><GlassCard className="p-5" strong>
            <h2 className="text-[22px]">Cleanest days</h2>
            <BestWorstList rows={bestWorst.best} slug={slug} scale={scale} />
          </GlassCard></Reveal>
          <Reveal><GlassCard className="p-5" strong>
            <h2 className="text-[22px]">Most polluted days</h2>
            <BestWorstList rows={bestWorst.worst} slug={slug} scale={scale} />
          </GlassCard></Reveal>
        </section>

        {/* Data notes */}
        <section className="mt-8" aria-label="Data notes">
          <GlassCard className="p-5" strong>
            <h2 className="text-[22px]">About this data</h2>
            <ul className="text-soft mt-2 flex list-disc flex-col gap-1 pl-5 text-sm">
              <li>Source: CAMS ENSEMBLE model via the Open-Meteo Air Quality API (modeled, not station data)</li>
              <li>Time zone: all hours shown in {timezone || "the city's"} local time</li>
              <li>Scale in use: {SCALE_LABEL[scale]} — Indian NAQI is computed from the CPCB breakpoint table in your browser</li>
              <li>History window: the Open-Meteo air quality API serves the past {92} days and the next {7} days</li>
              <li>What modeled data means: <Link to="/about" className="text-[var(--accent)]">see About</Link></li>
            </ul>
          </GlassCard>
        </section>
      </div>
    </PageTransition>
  );
}

/* ------------------------------ chart helpers ------------------------------ */

function ForecastChart({ data, scale }: { data: CityAirSeries["hours"]; scale: Scale }) {
  const labels = data.map((p) => p.time.slice(5, 16));
  const values = data.map((p) => (scale === "us" ? p.us_aqi : p.naqi));
  const best = useMemo(() => {
    let bi = -1;
    for (let i = 0; i < Math.min(48, data.length); i++) {
      if (values[i] !== null && (bi < 0 || (values[i] as number) < (values[bi] as number))) bi = i;
    }
    return bi;
  }, [data, values]);

  const option: EChartsOption = useMemo(() => ({
    grid: { left: 48, right: 16, top: 28, bottom: 40 },
    tooltip: {
      trigger: "axis",
      ...TIP,
      formatter: (params: unknown) => {
        const arr = params as { dataIndex: number }[];
        const i = arr[0]?.dataIndex ?? 0;
        const cat = categoryFor(values[i] ?? null, scale);
        return `${labels[i]}<br/>${SCALE_LABEL[scale]} <b>${values[i] ?? "—"}</b>${cat ? ` (${cat.label})` : ""}`;
      },
    },
    xAxis: { type: "category", data: labels, axisLabel: { color: INK_SOFT, interval: 11 }, axisLine: { lineStyle: { color: AXIS } } },
    yAxis: { type: "value", name: SCALE_LABEL[scale], nameTextStyle: { color: INK_SOFT }, axisLabel: { color: INK_SOFT }, splitLine: { lineStyle: { color: SPLIT } } },
    series: [
      {
        name: `Forecast ${SCALE_LABEL[scale]}`, type: "line", data: values, symbol: "none",
        lineStyle: { width: 2.4, color: "#0B7ADE" }, itemStyle: { color: "#0B7ADE" },
        areaStyle: { color: "rgba(11,122,222,0.10)" },
        markArea: best >= 0 ? {
          itemStyle: { color: "rgba(76,175,80,0.16)" },
          label: { show: true, position: "insideTop", color: INK_SOFT, fontSize: 11 },
          data: [[{ xAxis: labels[Math.max(0, best - 1)] }, { xAxis: labels[Math.min(labels.length - 1, best + 1)] }]],
        } as never : undefined,
      },
    ],
    animationDuration: 700,
  }), [data, labels, values, best, scale]);

  return <ReactEChartsCore echarts={echarts} option={option} style={{ height: 300 }} notMerge lazyUpdate />;
}

function TrendChart({
  data,
  weather,
  pollutant,
  overlay,
  scale,
}: {
  data: CityAirSeries["hours"];
  weather: { time: string; temp: number | null; wind: number | null }[];
  pollutant: string;
  overlay: boolean;
  scale: Scale;
}) {
  const labels = data.map((p) => p.time.slice(5, 16));
  const seriesData = data.map((p) => (pollutant === "aqi" ? (scale === "us" ? p.us_aqi : p.naqi) : p.values[pollutant]));
  const wxMap = useMemo(() => new Map(weather.map((w) => [w.time, w])), [weather]);
  const temps = data.map((p) => wxMap.get(p.time)?.temp ?? null);
  const winds = data.map((p) => wxMap.get(p.time)?.wind ?? null);

  const option: EChartsOption = useMemo(() => {
    const yAxisDefs: object[] = [
      {
        type: "value",
        name: pollutant === "aqi" ? (scale === "us" ? "US AQI" : "NAQI") : "µg/m³",
        nameTextStyle: { color: INK_SOFT },
        axisLabel: { color: INK_SOFT },
        splitLine: { lineStyle: { color: SPLIT } },
      },
    ];
    const seriesList: object[] = [
      {
        name: pollutant === "aqi" ? SCALE_LABEL[scale] : POLLUTANT_LABELS[pollutant],
        type: "line", data: seriesData, symbol: "none", connectNulls: false,
        lineStyle: { width: 2, color: "#0B7ADE" }, itemStyle: { color: "#0B7ADE" },
      },
    ];
    if (overlay) {
      yAxisDefs.push({ type: "value", name: "°C · m/s", nameTextStyle: { color: INK_SOFT }, axisLabel: { color: INK_SOFT }, splitLine: { show: false } });
      seriesList.push(
        { name: "Temp °C", type: "line", data: temps, yAxisIndex: 1, symbol: "none", lineStyle: { width: 1.4, color: "#E8A100", type: "dashed" }, itemStyle: { color: "#E8A100" } },
        { name: "Wind m/s", type: "line", data: winds, yAxisIndex: 1, symbol: "none", lineStyle: { width: 1.4, color: "#2FA36B" }, itemStyle: { color: "#2FA36B" } },
      );
    }
    return {
      grid: { left: 52, right: overlay ? 62 : 18, top: 28, bottom: 56 },
      tooltip: { trigger: "axis", ...TIP },
      legend: overlay ? { show: true, top: 0, textStyle: { color: INK_SOFT }, icon: "roundRect", itemWidth: 14, itemHeight: 8 } : { show: false },
      xAxis: { type: "category", data: labels, axisLabel: { color: INK_SOFT }, axisLine: { lineStyle: { color: AXIS } } },
      yAxis: yAxisDefs,
      dataZoom: [{ type: "inside" }, { type: "slider", bottom: 12, height: 20, borderColor: "rgba(22,40,58,0.2)", textStyle: { color: INK_SOFT } }],
      animationDuration: 700,
      series: seriesList,
    } as EChartsOption;
  }, [labels, seriesData, temps, winds, overlay, pollutant, scale]);

  return <ReactEChartsCore echarts={echarts} option={option} style={{ height: 340 }} notMerge lazyUpdate />;
}

function DayStripes({ days, scale, onPick }: { days: { date: string; aqi: number | null }[]; scale: Scale; onPick: (d: string) => void }) {
  return (
    <div className="flex h-24 items-stretch gap-[2px] overflow-hidden md:h-28" role="img"
      aria-label={`Daily average ${SCALE_LABEL[scale]} for the last ${days.length} days`}>
      {days.map((d) => {
        const cat = categoryFor(d.aqi, scale);
        return (
          <button
            key={d.date}
            className="group min-w-[3px] flex-1 rounded-[1px]"
            style={{ background: cat?.color ?? "rgba(22,40,58,0.12)" }}
            aria-label={`${d.date}: AQI ${d.aqi ?? "unavailable"}, ${cat?.label ?? "unknown"}`}
            onClick={() => onPick(d.date)}
            title={`${d.date} · AQI ${d.aqi ?? "—"} · ${cat?.label ?? "—"}`}
          />
        );
      })}
    </div>
  );
}

function DayDetail({ air, date, scale }: { air: CityAirSeries | undefined; date: string | null; scale: Scale }) {
  if (!date) return <p className="text-soft mt-2 text-sm">Click a stripe above to inspect that day hour by hour.</p>;
  const pts = (air?.hours ?? []).filter((p) => localDate(p.time) === date);
  if (!air || pts.length === 0) return <p className="text-soft mt-2 text-sm">No data for this day.</p>;
  const values = pts.map((p) => (scale === "us" ? p.us_aqi : p.naqi));
  const option: EChartsOption = {
    grid: { left: 44, right: 12, top: 24, bottom: 30 },
    tooltip: { trigger: "axis", ...TIP },
    xAxis: { type: "category", data: pts.map((p) => p.time.slice(11)), axisLabel: { color: INK_SOFT, interval: 3 }, axisLine: { lineStyle: { color: AXIS } } },
    yAxis: { type: "value", axisLabel: { color: INK_SOFT }, splitLine: { lineStyle: { color: SPLIT } } },
    series: [{ type: "line", data: values, symbol: "none", lineStyle: { width: 2, color: "#0B7ADE" }, areaStyle: { color: "rgba(11,122,222,0.12)" } }],
  };
  return (
    <>
      <p className="text-soft m-0 mt-1 text-sm">{SCALE_LABEL[scale]}, hourly</p>
      <ReactEChartsCore echarts={echarts} option={option} style={{ height: 200 }} notMerge />
    </>
  );
}

function BestWorstList({ rows, slug, scale }: { rows: { date: string; aqi: number }[]; slug: string; scale: Scale }) {
  if (rows.length === 0) return <p className="text-soft mt-2 text-sm">Not enough data in this range yet.</p>;
  return (
    <ul className="mt-3 flex list-none flex-col gap-2 pl-0">
      {rows.map((r) => {
        const cat = categoryFor(r.aqi, scale);
        return (
          <li key={r.date} className="flex items-center justify-between gap-2 text-sm">
            <span className="tabular">{r.date}</span>
            <span className="flex items-center gap-2">
              <span className="text-soft">{cat?.label}</span>
              <span className="tabular font-semibold" style={{ color: cat?.color }}>{fmtNum(r.aqi)}</span>
              <Link to={`/city/${slug}?range=3m&date=${r.date}`} className="text-xs text-[var(--accent)] no-underline">view</Link>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/* ------------------------------ end of page ------------------------------- */
