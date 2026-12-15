import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchSeriesMulti } from "@/lib/openmeteo";
import { CONFIGURED_CITIES } from "@/lib/cities";
import type { CityInfo, HourPoint, Range, Scale } from "@/lib/types";
import { categoryFor, SCALE_LABEL } from "@/lib/aqi";
import { fmtNum } from "@/lib/format";
import { usePageMeta } from "@/hooks/usePageMeta";
import { useStore } from "@/store/store";
import { GlassCard, Reveal, SectionTitle } from "@/components/GlassCard";
import PageTransition from "@/components/PageTransition";
import ScaleSwitch from "@/components/ScaleSwitch";
import { CopyLinkButton } from "@/components/LinkButtons";
import { StateWrapper } from "@/components/StateWrapper";
import Sparkline from "@/components/Sparkline";
import { echarts, ReactEChartsCore } from "@/lib/echarts";
import type { EChartsOption } from "echarts";

const RANGES: { id: Range; label: string; pastDays: number }[] = [
  { id: "24h", label: "24h", pastDays: 1 },
  { id: "7d", label: "7d", pastDays: 7 },
  { id: "30d", label: "30d", pastDays: 30 },
  { id: "3m", label: "3 months", pastDays: 92 },
];

const DEFAULT_CITIES = ["delhi", "mumbai", "london"];
const SERIES_COLORS = ["#0B7ADE", "#E8A100", "#2FA36B"];
const HOUR_LABELS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);
const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const INK_SOFT = "#54687C";
const SPLIT = "rgba(22,40,58,0.10)";
const AXIS = "rgba(22,40,58,0.25)";
const TIP = { backgroundColor: "rgba(255,255,255,0.95)", borderColor: "rgba(22,40,58,0.15)", textStyle: { color: "#16283A" } };

interface PatternSeries {
  name: string;
  color: string;
  values: (number | null)[];
}

function colorFor(i: number): string {
  return SERIES_COLORS[i % SERIES_COLORS.length];
}

function hasAnyValue(rows: PatternSeries[]): boolean {
  return rows.some((r) => r.values.some((v) => v !== null));
}

const aqiOf = (p: HourPoint, scale: Scale): number | null => (scale === "us" ? p.us_aqi : p.naqi);

/* ------------------------------ chart helpers ------------------------------ */

function OverlaidTrendsChart({ series, scale }: { series: { name: string; color: string; points: HourPoint[] }[]; scale: Scale }) {
  const option = useMemo(() => {
    let labels: string[] = [];
    for (const s of series) {
      if (s.points.length > labels.length) labels = s.points.map((p) => p.time.slice(5, 16));
    }
    const seriesList: object[] = series.map((s) => ({
      name: s.name,
      type: "line",
      data: s.points.map((p) => aqiOf(p, scale)),
      symbol: "none",
      connectNulls: false,
      lineStyle: { width: 2, color: s.color },
      itemStyle: { color: s.color },
    }));
    return {
      grid: { left: 52, right: 18, top: 36, bottom: 56 },
      tooltip: { trigger: "axis", ...TIP },
      legend: { show: series.length > 1, top: 0, textStyle: { color: INK_SOFT }, icon: "roundRect", itemWidth: 14, itemHeight: 8 },
      xAxis: { type: "category", data: labels, axisLabel: { color: INK_SOFT }, axisLine: { lineStyle: { color: AXIS } } },
      yAxis: {
        type: "value",
        name: SCALE_LABEL[scale] ?? "AQI",
        nameTextStyle: { color: INK_SOFT },
        axisLabel: { color: INK_SOFT },
        splitLine: { lineStyle: { color: SPLIT } },
      },
      dataZoom: [{ type: "inside" }, { type: "slider", bottom: 10, height: 18, borderColor: "rgba(22,40,58,0.2)", textStyle: { color: INK_SOFT } }],
      animationDuration: 700,
      series: seriesList,
    } as EChartsOption;
  }, [series, scale]);
  return <ReactEChartsCore echarts={echarts} option={option} style={{ height: 320 }} notMerge lazyUpdate />;
}

function PatternChart({ labels, series, yName }: { labels: string[]; series: PatternSeries[]; yName: string }) {
  const option = useMemo(() => {
    const seriesList: object[] = series.map((s) => ({
      name: s.name,
      type: "line",
      data: s.values,
      symbol: "circle",
      symbolSize: 5,
      connectNulls: false,
      lineStyle: { width: 2, color: s.color },
      itemStyle: { color: s.color },
    }));
    return {
      grid: { left: 48, right: 16, top: 36, bottom: 32 },
      tooltip: { trigger: "axis", ...TIP },
      legend: { show: series.length > 1, top: 0, textStyle: { color: INK_SOFT }, icon: "roundRect", itemWidth: 14, itemHeight: 8 },
      xAxis: { type: "category", data: labels, axisLabel: { color: INK_SOFT }, axisLine: { lineStyle: { color: AXIS } } },
      yAxis: {
        type: "value",
        name: yName,
        nameTextStyle: { color: INK_SOFT },
        axisLabel: { color: INK_SOFT },
        splitLine: { lineStyle: { color: SPLIT } },
      },
      animationDuration: 700,
      series: seriesList,
    } as EChartsOption;
  }, [labels, series, yName]);
  return <ReactEChartsCore echarts={echarts} option={option} style={{ height: 260 }} notMerge lazyUpdate />;
}

/* --------------------------------- page ----------------------------------- */

export default function Compare() {
  const [searchParams, setSearchParams] = useSearchParams();
  const storeScale = useStore((s) => s.scale);
  const setStoreScale = useStore((s) => s.setScale);

  const rawCities = searchParams.get("cities");
  const slugs = useMemo(() => {
    if (rawCities === null) return DEFAULT_CITIES;
    return rawCities
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
  }, [rawCities]);
  const canCompare = slugs.length >= 2;

  const rangeParam = searchParams.get("range");
  const range: Range = rangeParam === "24h" || rangeParam === "7d" || rangeParam === "30d" || rangeParam === "3m" ? rangeParam : "7d";
  const scaleParam = searchParams.get("scale");
  const scale: Scale = scaleParam === "us" || scaleParam === "in" ? scaleParam : storeScale;

  const setParam = (key: string, value: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === null) next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });
  };

  const setScaleBoth = (s: Scale) => {
    setStoreScale(s);
    setParam("scale", s);
  };

  usePageMeta(
    "Compare cities",
    "Compare air quality across cities: overlaid trends, hour-of-day and weekday patterns, and key stats — all from the Open-Meteo API.",
  );

  const cities = useMemo(
    () => slugs.map((s) => CONFIGURED_CITIES.find((c) => c.slug === s)).filter((c): c is CityInfo => !!c),
    [slugs],
  );

  const pastDays = RANGES.find((r) => r.id === range)?.pastDays ?? 7;
  const citiesParam = slugs.join(",");
  const { data: seriesData, isLoading: loading, error, refetch } = useQuery({
    queryKey: ["compare", citiesParam, range, scale],
    queryFn: () => fetchSeriesMulti(cities, { pastDays, forecastDays: 0 }),
    enabled: canCompare && cities.length === slugs.length,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });

  const [pickValue, setPickValue] = useState("");

  const addCity = (slug: string) => {
    if (!slug || slugs.includes(slug) || slugs.length >= 3) return;
    setParam("cities", [...slugs, slug].join(","));
    setPickValue("");
  };

  const removeCity = (slug: string) => {
    setParam("cities", slugs.filter((s) => s !== slug).join(","));
  };

  const available = useMemo(
    () => CONFIGURED_CITIES.filter((c) => !slugs.includes(c.slug)).sort((a, b) => a.name.localeCompare(b.name)),
    [slugs],
  );

  const compareCities = useMemo(() => seriesData ?? [], [seriesData]);

  /* Patterns computed per city from local hours. */
  const hourSeries = useMemo<PatternSeries[]>(() => {
    return compareCities.map((s, i) => {
      const sums = new Array<number>(24).fill(0);
      const cnts = new Array<number>(24).fill(0);
      for (const p of s.hours) {
        const v = aqiOf(p, scale);
        if (v === null) continue;
        const h = Number(p.time.slice(11, 13));
        if (!Number.isInteger(h)) continue;
        sums[h] += v;
        cnts[h] += 1;
      }
      return { name: s.city.name, color: colorFor(i), values: sums.map((s2, h) => (cnts[h] > 0 ? +(s2 / cnts[h]).toFixed(1) : null)) };
    });
  }, [compareCities, scale]);

  const weekdaySeries = useMemo<PatternSeries[]>(() => {
    return compareCities.map((s, i) => {
      const sums = new Array<number>(7).fill(0);
      const cnts = new Array<number>(7).fill(0);
      for (const p of s.hours) {
        const v = aqiOf(p, scale);
        if (v === null) continue;
        const d = new Date(`${p.time}:00Z`);
        // p.time is city-local; anchor at T00:00Z to read weekday of the local date.
        const wd = (d.getUTCDay() + 6) % 7;
        sums[wd] += v;
        cnts[wd] += 1;
      }
      return { name: s.city.name, color: colorFor(i), values: sums.map((s2, wd) => (cnts[wd] > 0 ? +(s2 / cnts[wd]).toFixed(1) : null)) };
    });
  }, [compareCities, scale]);

  const stats = useMemo(() => {
    return compareCities.map((s) => {
      const vals = s.hours.map((p) => aqiOf(p, scale)).filter((v): v is number => v !== null).sort((a, b) => a - b);
      const daily = new Map<string, number[]>();
      for (const p of s.hours) {
        const v = aqiOf(p, scale);
        if (v === null) continue;
        const d = p.time.slice(0, 10);
        (daily.get(d) ?? daily.set(d, []).get(d)!).push(v);
      }
      const dailyMeans = [...daily.values()].map((arr) => arr.reduce((a, b) => a + b, 0) / arr.length);
      const threshold = scale === "us" ? 100 : 200;
      const daysAbove = dailyMeans.filter((m) => m > threshold).length;
      const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      const median = vals.length ? vals[Math.floor(vals.length / 2)] : null;
      return {
        slug: s.city.slug,
        name: s.city.name,
        mean,
        median,
        max: vals.length ? vals[vals.length - 1] : null,
        days_above: daysAbove,
        current: s.hours.length ? aqiOf(s.hours[s.hours.length - 1], scale) : null,
        sparkline: s.hours.slice(-72).map((p) => aqiOf(p, scale)),
      };
    });
  }, [compareCities, scale]);

  const ranking = useMemo(
    () =>
      stats
        .filter((s) => s.mean !== null)
        .sort((a, b) => (a.mean as number) - (b.mean as number))
        .map((s) => ({
          ...s,
          category: categoryFor(s.current, scale),
        })),
    [stats, scale],
  );

  const trendsEmpty = compareCities.every((s) => s.hours.every((p) => aqiOf(p, scale) === null));
  const emptyMessage = canCompare ? "No data for this period" : "Pick at least two cities to compare.";

  return (
    <PageTransition>
      <div className="mx-auto w-full max-w-7xl px-4 pb-6">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-3 pt-6">
          <div>
            <h1 className="text-[40px]">Compare cities</h1>
            <p className="text-soft m-0 text-sm">Overlay trends, patterns and stats for two or three cities.</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <ScaleSwitch value={scale} onChange={setScaleBoth} />
            <CopyLinkButton />
          </div>
        </div>

        {/* City picker */}
        <GlassCard className="mt-6 p-4" strong>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2" aria-label="Selected cities">
              {slugs.map((slug) => {
                const info = CONFIGURED_CITIES.find((c) => c.slug === slug);
                return (
                  <span key={slug} className="glass glass-sm flex items-center gap-2 px-3 py-1.5 text-sm">
                    <span>
                      {info?.name ?? slug}
                      {info?.country ? <span className="text-soft"> · {info.country}</span> : null}
                    </span>
                    <button
                      className="text-soft rounded-full px-1 hover:text-[var(--ink)]"
                      onClick={() => removeCity(slug)}
                      aria-label={`Remove ${info?.name ?? slug} from comparison`}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
              {slugs.length === 0 && <span className="text-soft text-sm">No cities selected yet.</span>}
            </div>
            <div className="flex items-center gap-2">
              <select
                className="input h-9 w-52"
                value={pickValue}
                onChange={(e) => setPickValue(e.target.value)}
                aria-label="City to add"
              >
                <option value="" disabled>
                  Choose a city…
                </option>
                {available.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name} · {c.country}
                  </option>
                ))}
              </select>
              <button className="btn-ghost" onClick={() => addCity(pickValue)} disabled={!pickValue || slugs.length >= 3}>
                Add
              </button>
            </div>
          </div>
          {slugs.length < 2 && (
            <p className="text-soft m-0 mt-2 text-sm" role="status">
              Pick at least two cities to compare — trends, patterns and stats appear once you do.
            </p>
          )}
          {slugs.length >= 3 && <p className="text-soft m-0 mt-2 text-sm">Maximum of three cities. Remove one to add another.</p>}
        </GlassCard>

        {/* Range switch */}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <div className="glass glass-sm flex p-0.5" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button
                key={r.id}
                aria-pressed={range === r.id}
                className={`rounded-[10px] px-3 py-1 text-sm font-semibold ${range === r.id ? "bg-white/70 text-[var(--ink)] shadow-sm" : "text-soft"}`}
                onClick={() => setParam("range", r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* Overlaid trends */}
        <Reveal className="mt-4">
          <GlassCard className="p-4" strong>
            <SectionTitle sub={`AQI across the selected range · ${SCALE_LABEL[scale]}`}>Overlaid trends</SectionTitle>
            <StateWrapper
              loading={loading}
              error={error}
              onRetry={() => void refetch()}
              height={340}
              empty={!canCompare || trendsEmpty}
              emptyMessage={emptyMessage}
            >
              {compareCities.length > 0 && !trendsEmpty ? (
                <OverlaidTrendsChart
                  series={compareCities.map((s, i) => ({ name: s.city.name, color: colorFor(i), points: s.hours }))}
                  scale={scale}
                />
              ) : null}
            </StateWrapper>
          </GlassCard>
        </Reveal>

        {/* Hour of day + weekday */}
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Reveal>
            <GlassCard className="p-4" strong>
              <SectionTitle sub="Average AQI by hour of local time">Hour of day pattern</SectionTitle>
              <StateWrapper
                loading={loading}
                error={error}
                onRetry={() => void refetch()}
                height={280}
                empty={!canCompare || !hasAnyValue(hourSeries)}
                emptyMessage={emptyMessage}
              >
                {hasAnyValue(hourSeries) ? <PatternChart labels={HOUR_LABELS} series={hourSeries} yName={SCALE_LABEL[scale]} /> : null}
              </StateWrapper>
            </GlassCard>
          </Reveal>
          <Reveal delay={0.05}>
            <GlassCard className="p-4" strong>
              <SectionTitle sub="Average AQI by weekday, Monday to Sunday">Weekday pattern</SectionTitle>
              <StateWrapper
                loading={loading}
                error={error}
                onRetry={() => void refetch()}
                height={280}
                empty={!canCompare || !hasAnyValue(weekdaySeries)}
                emptyMessage={emptyMessage}
              >
                {hasAnyValue(weekdaySeries) ? <PatternChart labels={WEEKDAY_LABELS} series={weekdaySeries} yName={SCALE_LABEL[scale]} /> : null}
              </StateWrapper>
            </GlassCard>
          </Reveal>
        </div>

        {/* Stats */}
        <Reveal className="mt-6">
          <GlassCard className="p-4" strong>
            <SectionTitle sub={`Mean, median, peak and days above · ${SCALE_LABEL[scale]}`}>Stats</SectionTitle>
            <StateWrapper
              loading={loading}
              error={error}
              onRetry={() => void refetch()}
              height={220}
              empty={!canCompare || stats.length === 0}
              emptyMessage={emptyMessage}
            >
              {stats.length > 0 && (
                <table className="w-full border-collapse text-sm">
                  <caption className="sr-only">AQI statistics for the compared cities</caption>
                  <thead>
                    <tr className="text-soft text-left">
                      <th scope="col" className="border-b border-black/10 px-2 py-2 font-semibold">City</th>
                      <th scope="col" className="border-b border-black/10 px-2 py-2 text-right font-semibold">Mean</th>
                      <th scope="col" className="border-b border-black/10 px-2 py-2 text-right font-semibold">Median</th>
                      <th scope="col" className="border-b border-black/10 px-2 py-2 text-right font-semibold">Max</th>
                      <th scope="col" className="border-b border-black/10 px-2 py-2 text-right font-semibold">Days above</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.map((s) => (
                      <tr key={s.slug} className="border-b border-black/10 last:border-b-0">
                        <th scope="row" className="px-2 py-2 text-left font-semibold">{s.name}</th>
                        <td className="tabular px-2 py-2 text-right">{fmtNum(s.mean)}</td>
                        <td className="tabular text-soft px-2 py-2 text-right">{fmtNum(s.median)}</td>
                        <td className="tabular text-soft px-2 py-2 text-right">{fmtNum(s.max)}</td>
                        <td className="tabular text-soft px-2 py-2 text-right">
                          {fmtNum(s.days_above)}
                          <span className="text-soft ml-1 text-xs">
                            ({scale === "us" ? "AQI > 100" : "NAQI > 200"})
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </StateWrapper>
          </GlassCard>
        </Reveal>

        {/* City ranking */}
        <Reveal className="mt-6">
          <GlassCard className="p-4" strong>
            <SectionTitle sub={`Cleanest first · mean AQI over the selected range · ${SCALE_LABEL[scale]}`}>City ranking</SectionTitle>
            <StateWrapper
              loading={loading}
              error={error}
              onRetry={() => void refetch()}
              height={240}
              empty={!canCompare || ranking.length === 0}
              emptyMessage={emptyMessage}
            >
              {ranking.length > 0 && (
                <ol className="m-0 max-h-96 list-none overflow-y-auto p-0 pr-1">
                  {ranking.map((r, i) => (
                    <li key={r.slug} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-black/10 py-2.5 last:border-b-0">
                      <span className="text-soft tabular w-6">{i + 1}</span>
                      <span className="min-w-0">
                        <Link to={`/city/${r.slug}`} className="font-semibold no-underline hover:underline">
                          {r.name}
                        </Link>
                      </span>
                      <span className="ml-auto flex items-center gap-3">
                        <Sparkline values={r.sparkline} color={r.category?.color ?? "#0B7ADE"} label={`${r.name}: AQI trend`} />
                        <span className="hidden items-center gap-1.5 sm:flex">
                          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: r.category?.color ?? "#8899AA" }} aria-hidden="true" />
                          <span className="text-soft text-xs">{r.category?.label ?? "—"}</span>
                        </span>
                        <span className="tabular w-10 text-right font-bold" style={{ color: r.category?.color ?? undefined }}>
                          {fmtNum(r.mean)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </StateWrapper>
          </GlassCard>
        </Reveal>
      </div>
    </PageTransition>
  );
}
