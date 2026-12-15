# Urban AQI — trend analysis and prediction

Pick a city and see how its air quality has changed over the past year, what it
is right now, and what it is likely to be over the next 72 hours. Compare
cities, scrub a map through the last seven days, and check how accurate the
forecasts have been. Data is always labeled measured or modeled, with its
source and update time.

Monorepo per the PRD:

```
apps/web      React 18 + Vite + TypeScript front end (glassmorphism over video)
apps/api      FastAPI + SQLAlchemy service (SQLite locally, PostgreSQL in prod)
pipeline      ingestion, backfill, training, forecasting (LightGBM quantiles)
config        cities.json — the editable city list
docs          DECISIONS.md, API.md, MODEL.md
.github       CI + scheduled ingestion/forecast/retrain workflows
```

## Quick start (local)

Prerequisites: Python 3.12, Node 20+, ffmpeg optional (video re-encode).

```bash
# 1. API + database
python -m venv .venv && source .venv/bin/activate
pip install -r apps/api/requirements.txt
cd apps/api && alembic upgrade head && cd ../..

# 2. Data: seed cities, backfill history (resumable), then hourly ingest
cd pipeline
python backfill.py          # ~10-20 min, fetches real Open-Meteo history
python ingest.py            # latest hours

# 3. Train and issue forecasts
python train.py             # trains, validates, stores walk-forward forecasts
python forecast.py          # issues the live 72-hour forecast

# 4. Run the API (port 8000)
cd ../apps/api
uvicorn app.main:app --port 8000

# 5. Run the front end (port 3000, proxies /api to 8000)
cd ../web
npm install
npm run dev
```

Copy `.env.example` to `.env` first; optional keys (OpenAQ, WAQI, data.gov.in)
enable measured-station data — without them the site serves clearly-labeled
modeled CAMS data.

## Tests

```bash
cd apps/api && python -m pytest tests -q     # AQI tables + API contract
cd apps/web && npx tsc --noEmit              # strict type-check
cd apps/web && npx vitest run                # unit tests
cd apps/web && npx playwright test           # e2e (needs `npx playwright install chromium`)
```

## Deployment

- **Front end (Vercel)**: import the repo, set the root to `apps/web`
  (`vercel.json` inside is picked up automatically), set `VITE_API_URL` not
  needed — configure the API `WEB_ORIGIN` to the Vercel URL instead.
- **API (Render)**: `render.yaml` blueprint provisions the service and a
  Postgres instance; or use Neon and set `DATABASE_URL` manually. Migrations
  run in the build command (`alembic upgrade head`).
- **Scheduled jobs (GitHub Actions)**: set repository secrets `DATABASE_URL`
  (production Postgres). `ingest.yml` runs hourly, `forecast.yml` twice daily,
  `retrain.yml` weekly. They connect straight to the database, so free-tier
  sleeps of the API service do not matter (PRD 5).
- **Video**: the owner's original sits at
  `apps/web/public/media/source/bg-original.mp4`; encoded variants are
  committed. Re-encode after replacing it: `pipeline/scripts/encode_video.sh`.

## Known limitations

- Modeled CAMS data is regional (about 11 km in Europe, 45 km elsewhere); it
  does not represent street-level or indoor air.
- Station-level measured data needs OpenAQ/WAQI keys; coverage varies by city.
- The forecast targets PM2.5 only; other pollutants follow CAMS directly.
- The "raw CAMS forecast" baseline is populated from the archived CAMS analysis
  (reference floor); the true as-issued forecast baseline accumulates from
  deployment onward. See docs/DECISIONS.md item 5.
- Free hosting tiers sleep; scheduled jobs are deliberately decoupled from the
  API process.
- On-demand (non-configured) cities get history limited to the provider's
  rolling window (~92 days) and no model forecast until the daily job covers
  them.

## Data sources and attribution

Open-Meteo (air quality, forecast, archive, historical forecast, geocoding) —
CAM-ENSEMBLE data provider; OpenAQ and its upstream providers; WAQI (aqicn.org)
where configured; data.gov.in CPCB (optional); CARTO / OpenFreeMap tiles and
OpenStreetMap contributors. Fonts: Bricolage Grotesque, Source Sans 3 (OFL).
Health text is general guidance, not medical advice. Geolocation is used only
in the browser to pick a nearby city and is never stored.
