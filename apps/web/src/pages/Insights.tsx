import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { fetchCityAir, fetchCityWeather } from "@/lib/openmeteo";
import { CONFIGURED_CITIES } from "@/lib/cities";
import type { HourPoint, Scale } from "@/lib/types";
import { SCALE_LABEL } from "@/lib/aqi";
import { useStore } from "@/store/store";
import { usePageMeta } from "@/hooks/usePageMeta";
import { GlassCard, Reveal, SectionTitle } from "@/components/GlassCard";
import PageTransition from "@/components/PageTransition";
import ScaleSwitch from "@/components/ScaleSwitch";
import { CopyLinkButton } from "@/components/LinkButtons";
import { StateWrapper } from "@/components/StateWrapper";
import { echarts, ReactEChartsCore } from "@/lib/echarts";
import type { EChartsOption } from "echarts";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = Array.from({ length: 24 }, (_, i) => String(i));
const HEAT_COLORS = ["#4CAF50", "#CDDC39", "#FFC107", "#FF7043", "#E53935", "#8E24AA"];
/** A weekday × hour picture needs at least a couple of weeks of hourly history. */
const MIN_HEATMAP_POINTS = 300;
const MIN_HEATMAP_CELLS = 84;

const INK_SOFT = "#54687C";
const SPLIT = "rgba(22,40,58,0.10)";
const AXIS = "rgba(22,40,58,0.25)";
const TIP = { backgroundColor: "rgba(255,255,255,0.95)", borderColor: "rgba(22,40,58,0.15)", textStyle: { color: "#16283A" } };

interface HeatmapPivot {
  cells: [number, number, number][]; // [hour 0-23, weekday 0=Mon, mean AQI]
  validPoints: number;
  filledCells: number;
  max: number;
}

/** Aggregate hourly readings into a 7×24 weekday × hour matrix, using the
 * CITY's local time (Open-Meteo already returns local wall-clock stamps). */
function pivotWeekdayHour(points: HourPoint[], scale: Scale): HeatmapPivot {
  const sum = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const cnt = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  let validPoints = 0;
  for (const p of points) {
    const aqi = scale === "us" ? p.us_aqi : p.naqi;
    if (aqi === null || !Number.isFinite(aqi)) continue;
    const hr = Number(p.time.slice(11, 13));
    const date = new Date(`${p.time.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || !Number.isInteger(hr) || hr < 0 || hr > 23) continue;
    const wd = (date.getUTCDay() + 6) % 7;
    sum[wd][hr] += aqi;
    cnt[wd][hr] += 1;
    validPoints += 1;
  }
  const cells: [number, number, number][] = [];
  let max = 0;
  let filledCells = 0;
  for (let wd = 0; wd < 7; wd++) {
    for (let hr = 0; hr < 24; hr++) {
      if (cnt[wd][hr] > 0) {
        const mean = sum[wd][hr] / cnt[wd][hr];
        cells.push([hr, wd, +mean.toFixed(1)]);
        filledCells += 1;
        if (mean > max) max = mean;
      }
    }
  }
  return { cells, validPoints, filledCells, max: Math.ceil(max) };
}

function describeCorrelation(r: number | null): string {
  if (r === null || !Number.isFinite(r)) {
    return "Not enough clean data yet to compute a reliable wind–PM2.5 correlation for this city.";
  }
  const a = Math.abs(r);
  const strength = a < 0.2 ? "weak" : a < 0.5 ? "moderate" : "strong";
  const direction =
    r < 0 ? "higher winds often come with cleaner air" : r > 0 ? "higher winds often come with dirtier air" : "wind speed and PM2.5 barely move together";
  return `Wind vs PM2.5 — r = ${r.toFixed(2)}, a ${strength} association: ${direction}.`;
}

export default function Insights() {
  const [search, setSearch] = useSearchParams();
  const storeScale = useStore((s) => s.scale);
  const setStoreScale = useStore((s) => s.setScale);

  const scaleParam = search.get("scale");
  const scale: Scale = scaleParam === "us" || scaleParam === "in" ? scaleParam : storeScale;

  const cityParam = search.get("city");
  const slug = cityParam && CONFIGURED_CITIES.some((c) => c.slug === cityParam) ? cityParam : "delhi";
  const city = CONFIGURED_CITIES.find((c) => c.slug === slug)!;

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
    "Insights",
    "How air pollution moves through the week and the day, and how weather shapes PM2.5 — computed in your browser from Open-Meteo data.",
  );

  const { data: air, isLoading: airLoading, error: airError, refetch: airRefetch } = useQuery({
    queryKey: ["city-air", slug],
    queryFn: () => fetchCityAir(city),
    staleTime: 5 * 60_000,
  });

  const { data: weather, isLoading: wxLoading, error: wxError, refetch: wxRefetch } = useQuery({
    queryKey: ["city-weather", slug],
    queryFn: () => fetchCityWeather(city),
    staleTime: 5 * 60_000,
  });

  const hours = air?.hours ?? [];

  const pivot = useMemo(() => pivotWeekdayHour(hours, scale), [hours, scale]);
  const heatmapTooSparse = pivot.validPoints < MIN_HEATMAP_POINTS || pivot.filledCells < MIN_HEATMAP_CELLS;

  const hourMeans = useMemo(() => {
    const sums = new Array<number>(24).fill(0);
    const cnts = new Array<number>(24).fill(0);
    for (const p of hours) {
      const aqi = scale === "us" ? p.us_aqi : p.naqi;
      if (aqi === null) continue;
      const h = Number(p.time.slice(11, 13));
      if (!Number.isInteger(h)) continue;
      sums[h] += aqi;
      cnts[h] += 1;
    }
    return sums.map((s, h) => (cnts[h] > 0 ? +(s / cnts[h]).toFixed(1) : null));
  }, [hours, scale]);

  const weekdayMeans = useMemo(() => {
    const sums = new Array<number>(7).fill(0);
    const cnts = new Array<number>(7).fill(0);
    for (const p of hours) {
      const aqi = scale === "us" ? p.us_aqi : p.naqi;
      if (aqi === null) continue;
      const date = new Date(`${p.time.slice(0, 10)}T00:00:00Z`);
      const wd = (date.getUTCDay() + 6) % 7;
      sums[wd] += aqi;
      cnts[wd] += 1;
    }
    return sums.map((s, wd) => (cnts[wd] > 0 ? +(s / cnts[wd]).toFixed(1) : null));
  }, [hours, scale]);

  /* Weather relation: join air hours with weather hours on the local hour string. */
  const weatherRelation = useMemo(() => {
    if (!weather || weather.length === 0 || hours.length === 0) return null;
    const wxMap = new Map(weather.map((w) => [w.time, w]));
    const scatter: { wind: number; pm25: number }[] = [];
    let rainySum = 0, rainyN = 0, drySum = 0, dryN = 0;
    for (const p of hours) {
      const pm = p.values.pm25;
      const w = wxMap.get(p.time);
      if (pm === null || !w) continue;
      if (w.wind !== null && Number.isFinite(w.wind)) scatter.push({ wind: w.wind, pm25: pm });
      if (w.precip !== null && Number.isFinite(w.precip)) {
        if (w.precip > 0.1) {
          rainySum += pm;
          rainyN += 1;
        } else {
          drySum += pm;
          dryN += 1;
        }
      }
    }
    // Pearson correlation wind vs pm25.
    let r: number | null = null;
    if (scatter.length > 30) {
      const n = scatter.length;
      const meanW = scatter.reduce((s, d) => s + d.wind, 0) / n;
      const meanP = scatter.reduce((s, d) => s + d.pm25, 0) / n;
      let cov = 0, vw = 0, vp = 0;
      for (const d of scatter) {
        cov += (d.wind - meanW) * (d.pm25 - meanP);
        vw += (d.wind - meanW) ** 2;
        vp += (d.pm25 - meanP) ** 2;
      }
      r = vw > 0 && vp > 0 ? cov / Math.sqrt(vw * vp) : null;
    }
    return {
      scatter: scatter.filter((_, i) => i % 3 === 0), // thin for render perf
      rainy_mean_pm25: rainyN > 0 ? rainySum / rainyN : null,
      dry_mean_pm25: dryN > 0 ? drySum / dryN : null,
      rainy_hours: rainyN,
      dry_hours: dryN,
      correlation_wind_pm25: r,
    };
  }, [weather, hours]);

  const peakHour = useMemo(() => {
    let best = -1;
    hourMeans.forEach((v, i) => {
      if (v !== null && (best === -1 || v > (hourMeans[best] as number))) best = i;
    });
    return best;
  }, [hourMeans]);

  const hourOption: EChartsOption = useMemo(() => ({
    grid: { left: 44, right: 12, top: 16, bottom: 26 },
    tooltip: { trigger: "axis", ...TIP },
    xAxis: { type: "category", data: HOURS, axisLabel: { color: INK_SOFT, interval: 3 }, axisLine: { lineStyle: { color: AXIS } } },
    yAxis: { type: "value", axisLabel: { color: INK_SOFT }, splitLine: { lineStyle: { color: SPLIT } } },
    series: [{ type: "line", data: hourMeans, symbol: "none", smooth: true,
      lineStyle: { width: 2, color: "#0B7ADE" }, itemStyle: { color: "#0B7ADE" } }],
    animationDuration: 700,
  }), [hourMeans]);

  const weekdayOption: EChartsOption = useMemo(() => ({
    grid: { left: 44, right: 12, top: 16, bottom: 26 },
    tooltip: { trigger: "axis", ...TIP },
    xAxis: { type: "category", data: WEEKDAYS, axisLabel: { color: INK_SOFT }, axisLine: { lineStyle: { color: AXIS } } },
    yAxis: { type: "value", axisLabel: { color: INK_SOFT }, splitLine: { lineStyle: { color: SPLIT } } },
    series: [{ type: "line", data: weekdayMeans, symbol: "none", smooth: true,
      lineStyle: { width: 2, color: "#2FA36B" }, itemStyle: { color: "#2FA36B" } }],
    animationDuration: 700,
  }), [weekdayMeans]);

  const heatmapOption: EChartsOption = useMemo(() => ({
    grid: { left: 52, right: 86, top: 14, bottom: 30 },
    tooltip: {
      ...TIP,
      formatter: (p: unknown) => {
        const v = (p as { value: [number, number, number] }).value;
        const wd = WEEKDAYS[v[1]] ?? "";
        return `${wd} ${String(v[0]).padStart(2, "0")}:00 local — mean AQI ${v[2]}`;
      },
    },
    xAxis: { type: "category", data: HOURS, axisLabel: { color: INK_SOFT, interval: 2 }, axisLine: { lineStyle: { color: AXIS } } },
    yAxis: { type: "category", data: WEEKDAYS, inverse: true, axisLabel: { color: INK_SOFT }, axisLine: { lineStyle: { color: AXIS } } },
    visualMap: {
      type: "continuous",
      min: 0,
      max: Math.max(1, pivot.max),
      calculable: true,
      orient: "vertical",
      right: 6,
      top: "middle",
      itemHeight: 130,
      textStyle: { color: INK_SOFT },
      inRange: { color: HEAT_COLORS },
    },
    series: [{
      type: "heatmap",
      data: pivot.cells,
      itemStyle: { borderRadius: 2, borderColor: "rgba(255,255,255,0.6)", borderWidth: 1 },
      emphasis: { itemStyle: { borderColor: "#16283A", borderWidth: 1 } },
    }],
    animationDuration: 700,
  }), [pivot]);

  const scatterOption: EChartsOption = useMemo(() => ({
    grid: { left: 52, right: 16, top: 34, bottom: 38 },
    tooltip: {
      trigger: "item",
      ...TIP,
      formatter: (p: unknown) => {
        const v = (p as { value: [number, number] }).value;
        return `Wind ${v[0]} m/s · PM2.5 ${v[1]} µg/m³`;
      },
    },
    xAxis: { type: "value", name: "Wind m/s", nameTextStyle: { color: INK_SOFT }, axisLabel: { color: INK_SOFT }, splitLine: { lineStyle: { color: SPLIT } }, scale: true },
    yAxis: { type: "value", name: "PM2.5 µg/m³", nameTextStyle: { color: INK_SOFT }, axisLabel: { color: INK_SOFT }, splitLine: { lineStyle: { color: SPLIT } }, scale: true },
    series: [{
      type: "scatter",
      data: (weatherRelation?.scatter ?? []).map((s) => [s.wind, s.pm25]),
      symbolSize: 4,
      itemStyle: { color: "rgba(11,122,222,0.5)" },
    }],
    animationDuration: 700,
  }), [weatherRelation]);

  const rainDryOption: EChartsOption = useMemo(() => {
    const rv = weatherRelation;
    return {
      grid: { left: 52, right: 16, top: 34, bottom: 38 },
      tooltip: {
        trigger: "axis",
        ...TIP,
        formatter: (params: unknown) => {
          const arr = params as { dataIndex: number; axisValueLabel: string }[];
          const i = arr[0]?.dataIndex ?? 0;
          const mean = i === 0 ? rv?.rainy_mean_pm25 : rv?.dry_mean_pm25;
          return `${arr[0]?.axisValueLabel ?? ""}<br/>Mean PM2.5: <b>${mean === null || mean === undefined ? "—" : mean.toFixed(1)}</b> µg/m³`;
        },
      },
      xAxis: {
        type: "category",
        data: [
          `Rainy hours (n=${(rv?.rainy_hours ?? 0).toLocaleString("en-US")})`,
          `Dry hours (n=${(rv?.dry_hours ?? 0).toLocaleString("en-US")})`,
        ],
        axisLabel: { color: INK_SOFT, interval: 0 },
        axisLine: { lineStyle: { color: AXIS } },
      },
      yAxis: { type: "value", name: "PM2.5 µg/m³", nameTextStyle: { color: INK_SOFT }, axisLabel: { color: INK_SOFT }, splitLine: { lineStyle: { color: SPLIT } } },
      series: [{
        type: "bar",
        barWidth: 56,
        data: [
          { value: rv?.rainy_mean_pm25 ?? null, itemStyle: { color: "#4C9AFF", borderRadius: [4, 4, 0, 0] } },
          { value: rv?.dry_mean_pm25 ?? null, itemStyle: { color: "#9FB3C8", borderRadius: [4, 4, 0, 0] } },
        ],
      }],
      animationDuration: 700,
    };
  }, [weatherRelation]);

  return (
    <PageTransition>
      <div className="mx-auto w-full max-w-7xl px-4 pb-6">
        {/* Header + controls */}
        <div className="flex flex-wrap items-center gap-3 pt-6">
          <div>
            <h1 className="text-[40px]">Insights</h1>
            <p className="text-soft m-0 text-sm">Patterns over the last three months — and how weather moves PM2.5.</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <select className="input" style={{ width: "11rem" }} value={slug} onChange={(e) => setParam("city", e.target.value)} aria-label="City">
              {CONFIGURED_CITIES.map((c) => (
                <option key={c.slug} value={c.slug}>{c.name}</option>
              ))}
            </select>
            <ScaleSwitch value={scale} onChange={setScaleBoth} />
            <CopyLinkButton />
          </div>
        </div>

        {/* Hour of day by weekday heatmap */}
        <section className="mt-8" aria-label="Hour of day by weekday heatmap">
          <SectionTitle sub="Each cell is the mean AQI for that weekday and hour, in city local time.">Hour of day by weekday</SectionTitle>
          <Reveal>
            <GlassCard className="p-4" strong>
              <StateWrapper
                loading={airLoading}
                error={airError}
                empty={heatmapTooSparse}
                height={340}
                onRetry={() => void airRefetch()}
                emptyMessage="Not enough hourly history yet to build a weekday × hour picture."
              >
                {pivot.cells.length > 0 && (
                  <>
                    <ReactEChartsCore echarts={echarts} option={heatmapOption} style={{ height: 320 }} notMerge lazyUpdate />
                    <p className="text-soft m-0 mt-1 text-xs">
                      Built from {pivot.validPoints.toLocaleString("en-US")} hourly readings over the last three months, shown in {air?.city.timezone ?? "the city's local time"}.
                    </p>
                  </>
                )}
              </StateWrapper>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div>
                  <h3 className="text-sm font-semibold">Average by hour of day</h3>
                  <StateWrapper
                    loading={airLoading}
                    error={airError}
                    empty={hourMeans.every((v) => v === null)}
                    height={170}
                    emptyMessage="No hourly breakdown yet."
                  >
                    {hourMeans.some((v) => v !== null) && (
                      <>
                        <ReactEChartsCore echarts={echarts} option={hourOption} style={{ height: 150 }} notMerge lazyUpdate />
                        <p className="text-soft m-0 mt-1 text-sm">
                          Peak hour: {peakHour >= 0 ? `${String(peakHour).padStart(2, "0")}:00 local` : "—"}
                        </p>
                      </>
                    )}
                  </StateWrapper>
                </div>
                <div>
                  <h3 className="text-sm font-semibold">Average by weekday</h3>
                  <StateWrapper
                    loading={airLoading}
                    error={airError}
                    empty={weekdayMeans.every((v) => v === null)}
                    height={170}
                    emptyMessage="No weekday breakdown yet."
                  >
                    {weekdayMeans.some((v) => v !== null) && (
                      <>
                        <ReactEChartsCore echarts={echarts} option={weekdayOption} style={{ height: 150 }} notMerge lazyUpdate />
                        <p className="text-soft m-0 mt-1 text-sm">Averaged over the same window · {SCALE_LABEL[scale]}</p>
                      </>
                    )}
                  </StateWrapper>
                </div>
              </div>
            </GlassCard>
          </Reveal>
        </section>

        {/* Weather relationship */}
        <section className="mt-8" aria-label="Weather relationship">
          <SectionTitle sub="Does wind or rain come with cleaner air? Hours from the last three months, compared side by side.">Weather relationship</SectionTitle>
          <Reveal>
            <GlassCard className="p-4" strong>
              <StateWrapper
                loading={wxLoading || airLoading}
                error={wxError ?? airError}
                empty={!!weatherRelation && weatherRelation.scatter.length === 0}
                height={300}
                onRetry={() => { void wxRefetch(); void airRefetch(); }}
                emptyMessage="No weather pairing available for this city right now."
              >
                {weatherRelation && weatherRelation.scatter.length > 0 && (
                  <>
                    <div className="grid gap-4 md:grid-cols-2">
                      <div>
                        <h3 className="text-sm font-semibold">Wind speed vs PM2.5</h3>
                        <ReactEChartsCore echarts={echarts} option={scatterOption} style={{ height: 260 }} notMerge lazyUpdate />
                        <p className="text-soft m-0 mt-1 text-sm">{describeCorrelation(weatherRelation.correlation_wind_pm25)}</p>
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold">Rainy vs dry hours</h3>
                        <ReactEChartsCore echarts={echarts} option={rainDryOption} style={{ height: 260 }} notMerge lazyUpdate />
                        <p className="text-soft m-0 mt-1 text-sm">
                          Mean PM2.5 across hours with measurable rain versus dry hours over the same period.
                        </p>
                      </div>
                    </div>
                    <p className="mt-3 rounded-[10px] border border-black/10 bg-black/5 p-3 text-sm leading-relaxed">
                      Correlation is not proof of cause: wind and pollution both follow seasons, so treat these patterns as associations.
                    </p>
                  </>
                )}
              </StateWrapper>
            </GlassCard>
          </Reveal>
        </section>
      </div>
    </PageTransition>
  );
}
