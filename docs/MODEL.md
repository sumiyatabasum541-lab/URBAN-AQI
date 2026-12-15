# MODEL.md — forecasting method and validation

## Task

Predict hourly PM2.5 for horizons 1..72 hours ahead, then convert the quantiles
to index values for display. Every issued forecast is stored (`forecasts` table)
so the /accuracy page can compare predictions with what actually happened.

## Data

- Target and history: CAMS PM2.5 via Open-Meteo (the site's modeled series),
  about 3.3 years per city (earliest: 2022-08-04 global, 2022-01-01 Europe).
- Weather features: Open-Meteo **Historical Forecast API** — weather *as
  forecast*, so training does not use perfect observed weather
  (`pipeline/cache/hforecast_*.parquet`).

## Features (leakage-checked)

- PM2.5 lags at the issue time: 1, 2, 3, 6, 12, 24, 48, 168 hours
- Rolling mean/std of PM2.5 over 24 h and 168 h ending at the issue time
- Weather at the target time from forecast weather: temperature, humidity,
  wind speed, precipitation, boundary layer height
- Calendar of the target hour: hour (sin/cos), weekday, month (sin/cos)
- Horizon in hours, city identifier (one global model across cities)

**Leakage rule and the CAMS exclusion.** Every feature must be knowable at the
issue time. The archived CAMS series is an *analysis* — it equals the training
target — so it is excluded from features. (A first run that included it scored
MAE 0.16 µg/m³ at every horizon, i.e. it had learned to copy the answer; that
run was discarded.) At inference the live CAMS *forecast* exists, but to keep
train/inference consistent the feature set stays as above. Documented in
docs/DECISIONS.md, item 4.

## Model

Three LightGBM gradient-boosting regressors with quantile objectives
(0.1 / 0.5 / 0.9) share one feature set; the horizon is a feature, so one model
serves all horizons. Hyperparameters: 550 trees, learning rate 0.05, 63 leaves,
min child samples 40, feature/bagging fraction 0.85.

## Validation protocol

Time-ordered rolling origin, no random shuffles:

- Fold A — train before T-90d, validate [T-90d, T-61d)
- Fold B — train before T-60d, validate [T-60d, T-31d)
- Final promoted model trains up to T-31d; the last 30 days stay untouched for
  the walk-forward demo on /accuracy (daily issues at 12:00 UTC).

Global vs per-city models are compared on validation MAE; the winner is
recorded in `model_runs.kind`. The weekly job promotes a new model only when
its fold-B MAE is not worse than the current one by more than 5 percent.

## Baselines (per horizon 24/48/72)

- **Persistence** — the value 24 hours earlier at the same hour of the target;
  knowable at issue time. This is the fair baseline the model must beat.
- **CAMS reference** — the archived CAMS analysis at the target hour. Because
  the archive stores the analysis (not the forecast as issued), this is a
  reference floor rather than a fair baseline; the live CAMS-forecast baseline
  accumulates from deployment onward via the daily forecast job.

## Results (build-time validation, fold B, global model)

See `GET /api/v1/accuracy/summary` for the live table. The headline numbers
from the build run are also stored in `model_runs.metrics`. If the model does
not beat persistence for a city, /accuracy lists that city and shows the
better baseline — honesty over appearance (PRD 14).

## Honesty notes

- Forecasts for the Indian scale convert PM2.5 quantiles through the CPCB
  PM2.5 sub-index; other pollutants are not forecast by the model.
- Actuals on /accuracy are the stored modeled values; station-measured data
  (OpenAQ/WAQI) would tighten this once keys are configured.
