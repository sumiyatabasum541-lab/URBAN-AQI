import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { useQuery } from "@tanstack/react-query";
import { AQ_HOURLY_VARS, fetchCurrentMulti, fetchHourlyMulti, type CityCurrent } from "@/lib/openmeteo";
import { CONFIGURED_CITIES, nearestCity } from "@/lib/cities";
import { categoryFor, SCALE_LABEL } from "@/lib/aqi";
import { fmtNum } from "@/lib/format";
import { useStore } from "@/store/store";
import { usePageMeta } from "@/hooks/usePageMeta";
import CitySearch from "@/components/CitySearch";
import { GlassCard, Reveal, SectionTitle } from "@/components/GlassCard";
import PageTransition from "@/components/PageTransition";
import Sparkline from "@/components/Sparkline";
import { StateWrapper } from "@/components/StateWrapper";

/* ------------------------------ feature cards ------------------------------ */

/** One request for all twelve cities: current AQI (both scales) + 24h sparklines. */
function useCitySparklines() {
  return useQuery({
    queryKey: ["city-sparklines"],
    queryFn: () =>
      Promise.all([
        fetchCurrentMulti(CONFIGURED_CITIES),
        fetchHourlyMulti(CONFIGURED_CITIES, { pastDays: 1, forecastDays: 0, timezone: "auto", hourly: AQ_HOURLY_VARS }),
      ]),
    staleTime: 5 * 60_000,
  });
}

/** Scale-aware AQI value for a current reading. */
function scaleAqi(r: CityCurrent, scale: "us" | "in"): number | null {
  return scale === "in" ? r.naqi : r.us_aqi;
}

function MiniTrend({ slug }: { slug: string }) {
  const scale = useStore((s) => s.scale);
  const { data } = useQuery({
    queryKey: ["mini-trend", slug],
    queryFn: () => {
      const city = CONFIGURED_CITIES.find((c) => c.slug === slug) ?? CONFIGURED_CITIES[0];
      return fetchHourlyMulti([city], { pastDays: 7, forecastDays: 0, timezone: "auto", hourly: AQ_HOURLY_VARS });
    },
    staleTime: 10 * 60_000,
  });
  const row = data?.[0];
  const series = scale === "in" ? row?.naqi ?? [] : row?.us_aqi ?? [];
  return <Sparkline values={series.slice(-24 * 7)} width={150} height={40} label="7 day trend" />;
}

function MiniForecast({ slug }: { slug: string }) {
  const scale = useStore((s) => s.scale);
  const { data } = useQuery({
    queryKey: ["mini-forecast", slug],
    queryFn: () => {
      const city = CONFIGURED_CITIES.find((c) => c.slug === slug) ?? CONFIGURED_CITIES[0];
      return fetchHourlyMulti([city], { pastDays: 0, forecastDays: 3, timezone: "auto", hourly: AQ_HOURLY_VARS });
    },
    staleTime: 10 * 60_000,
  });
  const row = data?.[0];
  const series = scale === "in" ? row?.naqi ?? [] : row?.us_aqi ?? [];
  return <Sparkline values={series.slice(0, 72)} color="#E8A100" width={150} height={40} label="72 hour forecast" />;
}

function MiniCities({ values }: { values?: (number | null)[] }) {
  return <Sparkline values={values ?? []} color="#2FA36B" width={150} height={40} label="cities right now" />;
}

/* --------------------------------- page ----------------------------------- */

const FEATURES = [
  { title: "Track trends", desc: "Hourly air quality for the last three months, with zoom and weather context.", node: "trend" },
  { title: "See what's next", desc: "The CAMS model forecasts pollutant levels up to seven days ahead.", node: "forecast" },
  { title: "Compare cities", desc: "Put two or three cities side by side over the same period.", node: "compare" },
  { title: "Explore the map", desc: "Scrub through the last seven days, hour by hour.", node: "map" },
] as const;

export default function Landing() {
  usePageMeta("Live air quality, trends and forecasts",
    "Current, historical and seven-day forecast air quality for twelve cities and any place you search — powered by the Open-Meteo API.");
  const scale = useStore((s) => s.scale);
  const [defaultSlug, setDefaultSlug] = useState<string>("delhi");
  const [locating, setLocating] = useState(false);

  // Pick the nearest configured city from browser geolocation (never stored).
  useEffect(() => {
    if (!navigator.geolocation) return;
    const timer = setTimeout(() => {
      navigator.geolocation.getCurrentPosition(
        (pos) => setDefaultSlug(nearestCity(pos.coords.latitude, pos.coords.longitude).slug),
        () => {},
        { timeout: 4000 },
      );
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  const { data: sparkData, isLoading: sparkLoading } = useCitySparklines();
  const currents = sparkData?.[0] ?? [];
  const sparkBySlug = useMemo(() => {
    const m = new Map<string, (number | null)[]>();
    for (const s of sparkData?.[1] ?? []) m.set(s.city.slug, scale === "in" ? s.naqi : s.us_aqi);
    return m;
  }, [sparkData, scale]);

  const ranked = useMemo(
    () =>
      currents
        .map((r) => ({ ...r, aqi: scaleAqi(r, scale), category: categoryFor(scaleAqi(r, scale), scale) }))
        .filter((r) => r.aqi !== null)
        .sort((a, b) => (a.aqi as number) - (b.aqi as number)),
    [currents, scale],
  );
  const cleanest = ranked.slice(0, 5);
  const polluted = ranked.slice(-5).reverse();
  const current = currents.find((r) => r.city.slug === defaultSlug) ?? null;
  const currentAqi = current ? scaleAqi(current, scale) : null;
  const currentCat = categoryFor(currentAqi, scale);

  const locate = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        window.location.href = `/city/${nearestCity(pos.coords.latitude, pos.coords.longitude).slug}`;
      },
      () => setLocating(false),
      { timeout: 5000 },
    );
  };

  return (
    <PageTransition>
      <div className="mx-auto w-full max-w-7xl px-4">
        {/* 1. Hero */}
        <section className="pt-10">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.15, ease: "easeOut" }}
          >
            <div className="glass-strong mx-auto max-w-3xl p-6 md:p-8">
              <h1 className="text-[40px] md:text-[56px]">
                How is the air where you live?
              </h1>
              <p className="text-soft mt-2 text-lg">
                Live air quality right now, three months of hourly history and a seven-day CAMS forecast — straight
                from the Open-Meteo API, in your browser.
              </p>
              <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                <CitySearch className="flex-1" />
                <button className="btn-solid shrink-0" onClick={locate} disabled={locating}>
                  {locating ? "Locating…" : "Use my location"}
                </button>
              </div>
            </div>
          </motion.div>
        </section>

        {/* 2. Live snapshot */}
        <section className="mt-10" aria-label="Live snapshot">
          <StateWrapper loading={!current} height={120}>
            <div className="glass flex flex-wrap items-center gap-x-8 gap-y-3 p-5">
              <div className="flex items-baseline gap-3">
                <span className="tabular text-5xl font-bold">{currentAqi ?? "—"}</span>
                <div>
                  <p className="m-0 text-sm">
                    {SCALE_LABEL[scale]} in <strong>{current?.city.name ?? defaultSlug}</strong>
                  </p>
                  <p className="m-0 text-sm" style={{ color: currentCat?.color ?? undefined }}>
                    {currentCat?.label ?? "—"}
                  </p>
                </div>
              </div>
              <div className="text-soft text-sm">
                <p className="m-0">PM2.5: <span className="text-[var(--ink)]">{current?.pm25 !== null && current?.pm25 !== undefined ? `${fmtNum(current.pm25, 1)} µg/m³` : "—"}</span></p>
                <p className="m-0">{current?.time ? `Read at ${current.time.replace("T", " ")} local` : ""}</p>
              </div>
              <span className="badge badge-soft">Modeled (CAMS)</span>
              <Link to={`/city/${defaultSlug}`} className="btn-ghost ml-auto no-underline">
                Open full dashboard
              </Link>
            </div>
          </StateWrapper>
        </section>

        {/* 3. What you can do */}
        <section className="mt-12" aria-label="What you can do">
          <SectionTitle sub="Everything is fetched live from the Open-Meteo Air Quality API.">What you can do</SectionTitle>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f, i) => (
              <Reveal key={f.title} delay={i * 0.08}>
                <GlassCard className="h-full p-5" strong>
                  <h3 className="text-lg">{f.title}</h3>
                  <p className="text-soft m-0 mt-1 text-sm">{f.desc}</p>
                  <div className="mt-4">
                    {f.node === "trend" && <MiniTrend slug={defaultSlug} />}
                    {f.node === "forecast" && <MiniForecast slug={defaultSlug} />}
                    {f.node === "compare" && <MiniCities values={sparkBySlug.size ? [...sparkBySlug.values()].map((a) => a.filter((v): v is number => v !== null).slice(-1)[0] ?? null) : undefined} />}
                    {f.node === "map" && <MiniCities values={currents.map((r) => scaleAqi(r, scale))} />}
                  </div>
                </GlassCard>
              </Reveal>
            ))}
          </div>
        </section>

        {/* 4. Where the data comes from */}
        <section className="mt-12" aria-label="Where the data comes from">
          <GlassCard className="p-6" strong>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="max-w-2xl">
                <h2 className="text-[28px]">Where the data comes from</h2>
                <p className="text-soft m-0 mt-2">
                  Every number on this site is fetched directly from the Open-Meteo Air Quality API — hourly pollutant
                  concentrations from the CAMS ENSEMBLE chemical transport model, covering the past 92 days and a
                  seven-day forecast. Your browser talks to Open-Meteo; there is no server in the middle. Air quality is
                  shown on the Indian CPCB NAQI scale by default — switch to US AQI any time from the top bar.
                </p>
              </div>
              <div className="text-right">
                <p className="m-0 text-soft text-sm">Cities configured</p>
                <p className="tabular m-0 text-3xl font-bold">{CONFIGURED_CITIES.length}</p>
                <Link to="/about" className="text-sm text-[var(--accent)] no-underline">Methodology and credits</Link>
              </div>
            </div>
          </GlassCard>
        </section>

        {/* 5. Cleanest and most polluted */}
        <section className="mt-12 grid gap-4 md:grid-cols-2" aria-label="Cleanest and most polluted cities">
          <GlassCard className="p-5" strong>
            <h2 className="text-[22px]">Cleanest right now</h2>
            <ol className="mt-3 flex flex-col gap-2 pl-0">
              {cleanest.map((r) => (
                <li key={r.city.slug} className="flex items-center justify-between gap-3">
                  <Link to={`/city/${r.city.slug}`} className="no-underline text-[var(--ink)]">{r.city.name}</Link>
                  <span className="flex items-center gap-2">
                    <span className="tabular font-semibold">{fmtNum(r.aqi)}</span>
                    <span className="text-soft text-xs">{r.category?.label}</span>
                    <Sparkline values={sparkBySlug.get(r.city.slug) ?? []} color={r.category?.color ?? "#0B7ADE"} width={72} height={20} label={`${r.city.name} sparkline`} />
                  </span>
                </li>
              ))}
              {sparkLoading && <li className="text-soft">Loading cities…</li>}
              {!sparkLoading && cleanest.length === 0 && <li className="text-soft">No data yet.</li>}
            </ol>
          </GlassCard>
          <GlassCard className="p-5" strong>
            <h2 className="text-[22px]">Most polluted right now</h2>
            <ol className="mt-3 flex flex-col gap-2 pl-0">
              {polluted.map((r) => (
                <li key={r.city.slug} className="flex items-center justify-between gap-3">
                  <Link to={`/city/${r.city.slug}`} className="no-underline text-[var(--ink)]">{r.city.name}</Link>
                  <span className="flex items-center gap-2">
                    <span className="tabular font-semibold">{fmtNum(r.aqi)}</span>
                    <span className="text-soft text-xs">{r.category?.label}</span>
                    <Sparkline values={sparkBySlug.get(r.city.slug) ?? []} color={r.category?.color ?? "#0B7ADE"} width={72} height={20} label={`${r.city.name} sparkline`} />
                  </span>
                </li>
              ))}
              {sparkLoading && <li className="text-soft">Loading cities…</li>}
            </ol>
          </GlassCard>
        </section>

        {/* 6. Health guidance legend */}
        <section className="mt-12" aria-label="AQI scale and health guidance">
          <SectionTitle sub={scale === "in" ? "CPCB National Air Quality Index" : "US EPA Air Quality Index"}>What the colors mean</SectionTitle>
          <div className="glass flex flex-col divide-y divide-black/10 overflow-hidden md:flex-row md:divide-x md:divide-y-0">
            {(scale === "in" ? IN_LEGEND : US_LEGEND).map((c) => (
              <div key={c.label} className="flex-1 p-4">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-3 w-3 rounded-full" style={{ background: c.color }} aria-hidden="true" />
                  <span className="text-sm font-semibold">{c.label}</span>
                </div>
                <p className="text-soft m-0 mt-1 text-xs leading-relaxed">{c.advice}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 7. Closing CTA */}
        <section className="mt-12" aria-label="Search again">
          <GlassCard className="p-6 md:p-8" strong>
            <h2 className="text-[28px]">Check another city</h2>
            <p className="text-soft mt-1">The twelve configured cities load instantly; anywhere else loads on demand.</p>
            <CitySearch className="mt-4 max-w-xl" />
          </GlassCard>
        </section>
      </div>
    </PageTransition>
  );
}

const US_LEGEND = [
  { label: "Good", color: "#00E400", advice: "Air quality is satisfactory; enjoy your usual outdoor activities." },
  { label: "Moderate", color: "#FFFF00", advice: "Unusually sensitive people should consider shorter outdoor exercise." },
  { label: "Unhealthy for sensitive groups", color: "#FF7E00", advice: "Children, older adults and people with asthma should reduce outdoor exertion." },
  { label: "Unhealthy", color: "#FF0000", advice: "Everyone should reduce prolonged outdoor exertion." },
  { label: "Very unhealthy", color: "#8F3F97", advice: "Avoid outdoor exertion; keep windows closed." },
  { label: "Hazardous", color: "#7E0023", advice: "Stay indoors and keep activity low." },
];

const IN_LEGEND = [
  { label: "Good", color: "#4CAF50", advice: "Outdoor activity is safe." },
  { label: "Satisfactory", color: "#CDDC39", advice: "Minor discomfort possible for sensitive people." },
  { label: "Moderate", color: "#FFC107", advice: "People with lung or heart disease should limit heavy exertion." },
  { label: "Poor", color: "#FF7043", advice: "Sensitive groups should avoid outdoor exertion." },
  { label: "Very poor", color: "#E53935", advice: "Avoid outdoor activity; stay indoors." },
  { label: "Severe", color: "#8E24AA", advice: "Health warning: avoid going outdoors." },
];
