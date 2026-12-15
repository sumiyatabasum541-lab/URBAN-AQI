# DECISIONS.md

Every open choice from the PRD (section 20), plus engineering decisions taken
during the build. The PRD instructed the agent to take the documented default
and record it here rather than stopping to ask.

## PRD open decisions (section 20)

| Decision | Choice | Notes |
| --- | --- | --- |
| Final city list | Default: the 12 cities from PRD section 18 (Delhi, Mumbai, Bengaluru, Kolkata, Chennai, Hyderabad, London, Los Angeles, Beijing, Sydney, Cairo, Sao Paulo) | `config/cities.json`; adding a city needs no code change — append to the JSON and run the backfill. |
| Default AQI scale | US EPA AQI, one-click switch to Indian NAQI | Stored in the URL and in localStorage. |
| Background video | The owner's uploaded file, committed at `apps/web/public/media/source/bg-original.mp4` | 50 s, 1920x1080, 60 fps. Encoded variants: `bg.mp4` (H.264, 5.4 MB), `bg.webm` (VP9, 5.7 MB), `bg-mobile.mp4` (960 px), `bg-poster.jpg`. `pipeline/scripts/encode_video.sh` regenerates them. The loop has no visible jump, so a plain `loop` attribute is used instead of a crossfade. |
| Project name and logo | "Urban AQI", plain text, no logo | Wordmark in the top bar. |
| Hosting accounts | Vercel (front end), Render (API), Neon or Render Postgres (database) | `apps/web/vercel.json` and `render.yaml` are committed; see README for the exact steps. |

## Engineering decisions

1. **US AQI follows the EPA 2024 PM2.5 revision, applied to a 24-hour rolling mean.**
   Verified against the live provider: Open-Meteo's `us_aqi` matches the 2024
   table (Good cut at 9.0 µg/m³) computed on a 24-hour rolling mean of PM2.5 —
   mean absolute difference 1.9 AQI points over 3,244 hours across four cities
   (`pipeline/scripts/check_us_aqi_version.py`). The legacy table misses by 9.7.
   Daily values use the same table on daily means (max sub-index across
   pollutants), which is the EPA daily reporting method.

2. **Indian NAQI is computed from rolling averages on stored hourly data** (24 h
   for PM2.5/PM10/NO2/SO2, 8 h for CO/O3), never in the browser. The CPCB
   completeness rule (≥ 3 pollutants incl. one PM) is enforced; otherwise the
   UI shows "Incomplete data".

3. **Open-Meteo unit conversions** use 25 °C, 1 atm factors: NO2 1.88,
   SO2 2.62, O3 1.96 µg/m³ per ppb; CO 1145 µg/m³ per ppm. EPA truncation
   conventions applied per pollutant.

4. **The CAMS value at the target hour is NOT a model feature.** The archive
   only stores the CAMS *analysis* — which is also the training target — so
   using it as a feature leaks the answer (an early run trained this way scored
   MAE 0.16 µg/m³, i.e. it copied the target). Features therefore use lags,
   rolling stats, calendar, forecast weather and horizon only; see MODEL.md.
   The analysis is kept as a reference column for /accuracy.

5. **CAMS baseline on /accuracy.** The "raw Open-Meteo forecast" column is
   populated from the CAMS analysis reference and labelled as such; it behaves
   as a reference floor, not a fair baseline. The fair live baseline
   (persistence, value 24 h earlier at the target hour) is computed from stored
   data, and the daily forecast job accumulates a true CAMS-forecast baseline
   from deployment onward.

6. **Earliest available CAMS history** (probed per city): 2022-08-04 for global
   40 km cities, 2022-01-01 for European 11 km cities (London). The database
   holds full history from those dates (about 38,000 hourly rows per city).

7. **Model artifact storage**: the LightGBM booster text is stored in the
   `model_artifacts` table (plus `pipeline/models/`), so the GitHub Actions
   forecast job needs no object storage or persistent disk. A `model_artifacts`
   table extends the PRD schema for this reason.

8. **`weather_hourly` follows the PRD schema exactly** (no `source` column):
   it stores observed archive weather for overlays. The historical-forecast
   weather used for model features lives in `pipeline/cache/hforecast_*.parquet`
   to keep the training-time semantics ("weather as forecast") intact.

9. **Scheduled jobs run in GitHub Actions**, not on the API server: Render's
   free tier sleeps, and a sleeping service cannot run cron jobs. `ingest.yml`,
   `forecast.yml` and `retrain.yml` run against the production `DATABASE_URL`
   secret. The retrain job promotes a model only when its validation MAE is not
   worse than the current model by more than 5 percent.

10. **On-demand cities**: the geocoding search happens server-side (the browser
    never calls external APIs). Selecting a non-configured city POSTs to
    `/api/v1/cities/on-demand`, which ingests the provider's last ~92 days and
    flags the city as on-demand. Forecast panels show an honest "no forecast
    yet" note for such cities until the daily job covers them.

11. **Rate limiting**: a simple in-memory per-IP limiter (120 requests/minute)
    protects the public API. For multi-instance deployments swap in a shared
    store; documented in API.md.

12. **Playwright e2e specs** cover the six PRD flows and run in CI
    (`.github/workflows/ci.yml`). Unit tests: 19 pytest cases for the AQI
    tables plus 9 vitest cases for the front-end helpers.
