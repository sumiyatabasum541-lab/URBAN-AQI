import { GlassCard } from "@/components/GlassCard";
import PageTransition from "@/components/PageTransition";
import { usePageMeta } from "@/hooks/usePageMeta";
import { NAQI_CATEGORIES, US_CATEGORIES } from "@/lib/aqi";

export default function About() {
  usePageMeta("About and methodology", "What AQI is, where the data comes from, and the limitations of modeled air quality.");
  return (
    <PageTransition>
      <div className="mx-auto w-full max-w-4xl px-4">
        <h1 className="pt-6 text-[40px]">About and methodology</h1>

        <GlassCard className="mt-6 p-6" strong>
          <h2 className="text-[28px]">What AQI is</h2>
          <p className="mt-2">
            An Air Quality Index turns several pollutant concentrations into one number so that health risk can be
            communicated quickly. Each pollutant is mapped onto a scale through official breakpoints, and the highest
            sub-index becomes the overall value — the &quot;main pollutant&quot; shown on the dashboard.
          </p>
          <p className="text-soft mt-2">
            This site offers two scales, with the <strong>Indian NAQI</strong> shown by default (switch any time from
            the top bar). The <strong>US AQI</strong> is read directly from Open-Meteo&apos;s{" "}
            <code>us_aqi</code> field, which follows the US EPA breakpoint tables including the 2024 PM2.5 revision; we
            compute the dominant pollutant in your browser with the same EPA table. The <strong>Indian NAQI</strong>{" "}
            follows the CPCB breakpoint table: 24-hour averages for PM2.5, PM10, NO2 and SO2, 8-hour averages for CO and
            O3, with an overall index only when at least three pollutants — one of them PM2.5 or PM10 — are available.
            When that rule is not met we show &quot;Incomplete data&quot; rather than a misleading number.
          </p>
        </GlassCard>

        <GlassCard className="mt-6 p-6" strong>
          <h2 className="text-[28px]">Where the data comes from</h2>
          <ul className="mt-2 list-disc pl-5 leading-relaxed">
            <li>
              <strong>Open-Meteo Air Quality API</strong> — hourly pollutant concentrations and indices from the{" "}
              <strong>CAMS ENSEMBLE</strong> system (roughly 11 km resolution in Europe, 45 km globally). No key
              required for non-commercial use. The window this site uses spans the past 92 days and the next 7 days.
            </li>
            <li>
              <strong>Open-Meteo Forecast API</strong> — hourly temperature, humidity, wind and rain used for the
              weather overlay and the Insights weather comparison.
            </li>
            <li>
              <strong>Open-Meteo Geocoding API</strong> — city search for any place on earth; the twelve featured cities
              are configured locally and load instantly.
            </li>
            <li>
              <strong>Map tiles</strong> — CARTO Positron basemap, map data © OpenStreetMap contributors. Free, no
              payment card.
            </li>
          </ul>
        </GlassCard>

        <GlassCard className="mt-6 p-6" strong>
          <h2 className="text-[28px]">What &quot;modeled&quot; means</h2>
          <p className="mt-2">
            Every value on this site comes from a chemical transport model (CAMS) that simulates pollution using
            emissions inventories, meteorology and satellite observations. Modeled data is continuous and covers every
            city on earth, but it can miss local hotspots — a highway, a factory — that a street-level monitor would
            catch. Treat the numbers as city-scale estimates, not readings from a sensor on your corner.
          </p>
        </GlassCard>

        <GlassCard className="mt-6 p-6" strong>
          <h2 className="text-[28px]">How the forecast works</h2>
          <p className="mt-2">
            The seven-day outlook is the direct CAMS forecast delivered by Open-Meteo — the same ensemble that produces
            the historical values. We do not train or run our own model on top of it; &quot;best time to go
            outside&quot; is simply the lowest-AQI daylight hour in the next two days of that forecast.
          </p>
        </GlassCard>

        <GlassCard className="mt-6 p-6" strong>
          <h2 className="text-[28px]">The scales</h2>
          <div className="mt-3 grid gap-6 md:grid-cols-2">
            <div>
              <h3 className="text-lg">US EPA AQI</h3>
              <ul className="mt-2 list-none pl-0 text-sm">
                {US_CATEGORIES.map((c) => (
                  <li key={c.label} className="flex items-center gap-2 py-1">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: c.color }} aria-hidden="true" />
                    <span>{c.label}</span>
                    <span className="text-soft tabular ml-auto">{c.ceiling === Infinity ? "500+" : `≤ ${c.ceiling}`}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-lg">Indian CPCB NAQI</h3>
              <ul className="mt-2 list-none pl-0 text-sm">
                {NAQI_CATEGORIES.map((c) => (
                  <li key={c.label} className="flex items-center gap-2 py-1">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: c.color }} aria-hidden="true" />
                    <span>{c.label}</span>
                    <span className="text-soft tabular ml-auto">{c.ceiling === Infinity ? "500+" : `≤ ${c.ceiling}`}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </GlassCard>

        <GlassCard className="mt-6 p-6" strong>
          <h2 className="text-[28px]">Limitations</h2>
          <ul className="text-soft mt-2 list-disc pl-5 text-sm leading-relaxed">
            <li>Modeled CAMS data is regional; it does not represent street-level or indoor air.</li>
            <li>The Open-Meteo air quality window is the past 92 days plus 7 forecast days — longer history is not available on the free endpoint.</li>
            <li>The weather endpoint can rate-limit under heavy use; when it does, weather overlays degrade gracefully instead of blocking air quality data.</li>
            <li>Open-Meteo is free for non-commercial use under CC-BY 4.0 — attribution is shown in the footer.</li>
          </ul>
        </GlassCard>

        <GlassCard className="mt-6 p-6" strong>
          <h2 className="text-[28px]">Attribution and privacy</h2>
          <p className="text-soft mt-2 text-sm leading-relaxed">
            Data: Open-Meteo.com (Air Quality API, Forecast API, Geocoding API) with CAMS ENSEMBLE as the upstream
            model. Map tiles by CARTO, map data © OpenStreetMap contributors. Fonts: Bricolage Grotesque and Source Sans
            3 (Google Fonts, OFL).
          </p>
          <p className="text-soft mt-2 text-sm leading-relaxed">
            Privacy: geolocation, if you allow it, is used only in your browser to pick the nearest city. Coordinates
            are never stored, and there is no server of ours in the data path at all — your browser talks to Open-Meteo
            directly. Health text on this site is general guidance, not medical advice.
          </p>
        </GlassCard>
      </div>
    </PageTransition>
  );
}
