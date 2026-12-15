# API.md

Base URL: `/api/v1`. All responses JSON unless noted. Errors always look like
`{"error": "<code>", "message": "<human readable>"}`. Live endpoints send
`Cache-Control: public, max-age=300`; history/export endpoints `max-age=3600`
and 600. In-memory TTL caches back expensive aggregates. Rate limit: 120
requests per minute per IP (HTTP 429 with the error envelope).

| Endpoint | Purpose | Notes |
| --- | --- | --- |
| `GET /cities?q=` | Configured cities; with `q`, config matches first, then Open-Meteo geocoding results flagged `external: true` | Geocoding is proxied server-side; the browser never calls external APIs. |
| `POST /cities/on-demand` | Body `{name, latitude, longitude, timezone?, country?}` — creates a non-configured city and ingests the provider's last ~92 days | 502 if the upstream fetch fails; city flagged `is_configured: false`. |
| `GET /cities/{slug}/current?scale=us\|in` | Latest reading: AQI, category, color, dominant pollutant, measured/modeled badge, health note, six pollutant tiles with guideline fractions | `data_complete: false` + `aqi: null` when the CPCB completeness rule fails. |
| `GET /cities/{slug}/history?from=&to=&preset=24h\|7d\|30d\|1y&scale=&resolution=hourly\|daily` | Time series (AQI + pollutants; hourly also carries weather overlay data) | `from`/`to` override `preset`; max range 400 days (422 otherwise). |
| `GET /cities/{slug}/forecast` | 72 hourly rows: pm25 p10/p50/p90, converted AQI (US table; NAQI approximated from PM2.5), best-time-outside hour, model version | Empty `points` + note until the daily job has issued one. |
| `GET /cities/{slug}/stripes?year=` | Daily means for the year-stripes hero and calendar heatmap | US-scale AQI on daily means. |
| `GET /cities/{slug}/patterns?scale=` | Hour-of-day (24), weekday (7, Mon=0), monthly (12) aggregates + generated summary sentences | Templates on the server; no external language model. |
| `GET /cities/{slug}/weather-relation` | PM2.5 vs wind scatter (≤1500 pts), rainy vs dry means, correlation r | Powers the Insights weather panel. |
| `GET /rankings?range=&scale=` | All configured cities sorted cleanest → most polluted for the range, with 30-day sparklines | |
| `GET /map/points?ts=&pollutant=aqi\|pm25\|pm10\|no2\|o3\|so2\|co&scale=` | Per-city value nearest to `ts` (hourly resolution) for the map layer | |
| `GET /compare?cities=a,b,c&range=&scale=` | Overlaid series (hourly ≤7d else daily), hour/weekday/monthly patterns, stats (mean, median, max, days above), full ranking | 2-3 cities; 422 otherwise. |
| `GET /accuracy?city=&horizon=24\|48\|72` | Stored predictions vs actuals for the chosen horizon, rolling 30-day MAE | Uses the last 30 days of issued forecasts. |
| `GET /accuracy/summary` | Metrics table (model / persistence / CAMS reference per horizon, 80% coverage), model version and choice, cities where a baseline wins | From the latest `model_runs` row plus recomputed walk-forward checks. |
| `GET /export/{slug}.csv?from=&to=` | CSV download (ts_utc, local time, source, kind, pollutants, provider indices) | `text/csv` attachment. |
| `GET /health` | Database status, city count, latest observation timestamp | |
| `GET /health/ingestion` | Last 30 ingestion job runs (hidden operational endpoint, PRD 17) | Surface failures here. |

Interactive OpenAPI docs: `/docs` on the API host.

## Deployment notes

- CORS is limited to `WEB_ORIGIN` (comma-separated list allowed).
- `DATABASE_URL`: SQLite for local development, PostgreSQL (Neon/Supabase or
  Render) in production. Alembic migrations: `alembic upgrade head`.
- The in-memory rate limiter and TTL cache are per-process; for multiple API
  replicas, move both to a shared store (Redis) — the code isolates them in
  `app/services/agg.py` and `app/main.py` for that purpose.
