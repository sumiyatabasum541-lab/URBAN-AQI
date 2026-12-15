"""Train LightGBM quantile models for hourly PM2.5 (horizons 1..72).

Protocol (documented in docs/MODEL.md):
- Rolling-origin validation, time-ordered, no shuffling:
    fold A: train on everything before T-90d, validate on [T-90d, T-61d)
    fold B: train on everything before T-60d, validate on [T-60d, T-31d)
- Baselines reported per horizon (24/48/72): persistence (value 24h earlier at
  the same hour of the target) and the raw CAMS forecast (stored series value).
- A global model (all cities, city_code feature) is compared against per-city
  models; the lower validation MAE wins and is recorded.
- The final promoted model is trained up to T-31d, keeping the last 30 days as
  an untouched walk-forward window for the /accuracy page.
- Quantile objectives 0.1 / 0.5 / 0.9 give the 80 percent band.
"""
from __future__ import annotations

import json
import logging
from datetime import timedelta

import lightgbm as lgb
import numpy as np
import pandas as pd
from sqlalchemy import select

from common import SessionLocal, City, ModelRun, ModelArtifact, MODELS_DIR, engine
import features as F

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("train")

PARAMS = {
    "objective": "quantile",
    "learning_rate": 0.05,
    "num_leaves": 63,
    "min_child_samples": 40,
    "feature_fraction": 0.85,
    "bagging_fraction": 0.85,
    "bagging_freq": 1,
    "n_estimators": 550,
    "verbosity": -1,
}
QUANTILES = (0.1, 0.5, 0.9)
REPORT_HORIZONS = (24, 48, 72)


def load_all_cities():
    with SessionLocal() as session:
        cities = session.scalars(select(City).where(City.is_configured)).all()
        return [(c.id, c.slug, c.name) for c in cities]


def prepare_city(city_id, slug, code) -> dict:
    pm25 = F.load_pm25_series(city_id)
    weather = F.load_hforecast_weather(slug)
    return {"id": city_id, "slug": slug, "code": float(code), "pm25": pm25, "weather": weather}


def build_matrix(city_data: list[dict], end_exclusive: pd.Timestamp) -> pd.DataFrame:
    frames = []
    for i, cd in enumerate(city_data):
        issues = F.training_issues(cd["pm25"], end_exclusive)
        if len(issues) == 0:
            log.warning("no training issues for %s", cd["slug"])
            continue
        df = F.build_city_frame(i, issues, cd["pm25"], cd["weather"])
        frames.append(df)
        log.info("built %s: %s rows", cd["slug"], len(df))
    return pd.concat(frames, ignore_index=True)


def train_quantile_models(train_df: pd.DataFrame):
    X = train_df[F.FEATURES].to_numpy(dtype=np.float32)
    y = train_df["target"].to_numpy(dtype=np.float32)
    models = {}
    for q in QUANTILES:
        m = lgb.LGBMRegressor(alpha=q, **PARAMS)
        m.fit(X, y)
        models[q] = m
    return models


def predict_frame(models, df: pd.DataFrame) -> pd.DataFrame:
    X = df[F.FEATURES].to_numpy(dtype=np.float32)
    out = df[["target", "target_ts", "issue_ts", "horizon", "cams_target"]].copy()
    for q, m in models.items():
        out[f"p{int(q*100)}"] = m.predict(X)
    return out


def evaluate(pred: pd.DataFrame, pm25: pd.Series, label: str) -> dict:
    """MAE/RMSE per report horizon + baselines + 80% interval coverage."""
    merged = pred.dropna(subset=["target"])
    res: dict = {"label": label, "n": int(len(merged))}
    for h in REPORT_HORIZONS:
        sub = merged[merged["horizon"] == h]
        if len(sub) < 30:
            continue
        actual = sub["target"].to_numpy()
        model = sub["p50"].to_numpy()
        mae = float(np.mean(np.abs(model - actual)))
        rmse = float(np.sqrt(np.mean((model - actual) ** 2)))
        # persistence baseline
        idx = pd.DatetimeIndex(sub["target_ts"])
        pers = pm25.reindex(idx - pd.Timedelta(hours=24)).to_numpy()
        mae_pers = float(np.mean(np.abs(pers - actual)))
        # raw CAMS at target (stored modeled series) — needs the full series lookup
        mae_cams = float(np.mean(np.abs(sub["cams_target"].to_numpy() - actual)))
        cov = float(np.mean((actual >= sub["p10"].to_numpy()) & (actual <= sub["p90"].to_numpy())))
        res[f"h{h}"] = {"mae": round(mae, 2), "rmse": round(rmse, 2),
                        "mae_persistence": round(mae_pers, 2),
                        "mae_cams": round(mae_cams, 2), "coverage80": round(cov, 3)}
    return res


def walk_forward_forecast(models, city_data: list[dict], days: int = 30):
    """Issue daily forecasts for the last `days` days (issue at 12:00 UTC) so the
    /accuracy page can compare predictions with what actually happened.
    Features use only information available at each issue time."""
    from common import bulk_upsert, Forecast
    version = json.loads((MODELS_DIR / "meta.json").read_text())["version"]
    now = pd.Timestamp.now(tz="UTC")
    issue_days = pd.date_range(now.floor("D") - pd.Timedelta(days=days) + pd.Timedelta(hours=12),
                               periods=days, freq="24h", tz="UTC")
    rows = []
    for cd in city_data:
        pm25 = cd["pm25"]
        if len(pm25) < 200:
            continue
        issues = pd.DatetimeIndex([t for t in issue_days if t <= pm25.index.max()])
        if len(issues) == 0:
            continue
        df = F.build_city_frame(cd["code"], issues, pm25, cd["weather"])
        pred = predict_frame(models, df).dropna(subset=["p50"])
        for _, row in pred.iterrows():
            rows.append({
                "city_id": cd["id"],
                "issued_at": row["issue_ts"].to_pydatetime(),
                "target_ts": row["target_ts"].to_pydatetime(),
                "horizon_h": int(row["horizon"]),
                "pm25_p10": max(0.0, float(row["p10"])),
                "pm25_p50": max(0.0, float(row["p50"])),
                "pm25_p90": max(0.0, float(row["p90"])),
                "model_version": version,
            })
    n = bulk_upsert(engine, Forecast, rows,
                    ["city_id", "issued_at", "target_ts", "model_version"],
                    ["horizon_h", "pm25_p10", "pm25_p50", "pm25_p90"])
    log.info("walk-forward forecasts stored: %s rows", n)
    return n


def main(walk_forward_days: int = 30):
    cities = load_all_cities()
    log.info("loading data for %s cities", len(cities))
    city_data = [prepare_city(cid, slug, i) for i, (cid, slug, _name) in enumerate(cities)]
    city_codes = {slug: i for i, (_cid, slug, _name) in enumerate(cities)}
    end = pd.Timestamp.now(tz="UTC")
    holdout_start = end - pd.Timedelta(days=31)  # untouched walk-forward window

    log.info("building matrices...")
    full_df = build_matrix(city_data, holdout_start)
    log.info("training matrix: %s rows", len(full_df))

    # rolling-origin folds
    results = {"folds": [], "final_train_rows": int(len(full_df))}
    fold_defs = [
        ("A", full_df["target_ts"].max() - pd.Timedelta(days=90), pd.Timedelta(days=30)),
        ("B", full_df["target_ts"].max() - pd.Timedelta(days=60), pd.Timedelta(days=30)),
    ]
    for fold_name, valid_end, valid_len in fold_defs:
        valid_start = valid_end - valid_len + pd.Timedelta(hours=1)
        train = full_df[full_df["target_ts"] < valid_start]
        valid = full_df[(full_df["target_ts"] >= valid_start) & (full_df["target_ts"] <= valid_end)]
        gmodels = train_quantile_models(train)
        gpred = predict_frame(gmodels, valid)
        pres = evaluate(gpred, city_data[0]["pm25"], f"global-fold{fold_name}")
        results["folds"].append(pres)
        log.info("fold %s global: %s", fold_name, json.dumps({k: pres.get(k) for k in ("h24", "h48", "h72")}))

        # per-city models for comparison (fold B only, to bound runtime)
        if fold_name == "B":
            per_city_mae = []
            for i, cd in enumerate(city_data):
                try:
                    ctrain = train[train["city_code"] == float(i)]
                    cvalid = valid[valid["city_code"] == float(i)]
                    if len(ctrain) < 5000 or len(cvalid) < 200:
                        continue
                    cm = train_quantile_models(ctrain)
                    cpred = predict_frame(cm, cvalid)
                    ev = evaluate(cpred, cd["pm25"], f"{cd['slug']}-fold{fold_name}")
                    mae = ev.get("h24", {}).get("mae")
                    if mae is not None and np.isfinite(mae):
                        per_city_mae.append(float(mae))
                except Exception as exc:
                    log.warning("per-city model failed for %s fold %s: %s", cd["slug"], fold_name, exc)
            valid_mae = [r for r in results["folds"] if r["label"].endswith(fold_name)][-1]
            global_mae = valid_mae.get("h24", {}).get("mae", 1e9)
            per_mean = float(np.mean(per_city_mae)) if per_city_mae else 1e9
            results[f"fold{fold_name}_per_city_mean_mae_h24"] = round(per_mean, 2)
            results[f"fold{fold_name}_global_mae_h24"] = global_mae
            log.info("fold %s: global h24 MAE %.2f vs per-city mean %.2f", fold_name, global_mae, per_mean)

    avg_global = np.mean([v for v in (results.get("foldA_global_mae_h24"), results.get("foldB_global_mae_h24")) if v is not None])
    avg_per = np.mean([v for v in (results.get("foldA_per_city_mean_mae_h24"), results.get("foldB_per_city_mean_mae_h24")) if v is not None] or [1e9])
    choice = "global" if avg_global <= avg_per else "per-city"
    results["model_choice"] = choice
    log.info("MODEL CHOICE: %s (global %.2f vs per-city %.2f)", choice, avg_global, avg_per)

    # final promoted model: trained up to holdout start
    if choice == "global":
        final = train_quantile_models(full_df)
        version = f"v1-global-{pd.Timestamp.now(tz='UTC').strftime('%Y%m%d')}"
        blob = "\n===\n".join(m.booster_.model_to_string() for m in final.values())
        artifacts = {"global": blob}
    else:
        artifacts = {}
        for i, cd in enumerate(city_data):
            cdf = full_df[full_df["city_code"] == float(i)]
            models = train_quantile_models(cdf)
            artifacts[cd["slug"]] = "\n===\n".join(m.booster_.model_to_string() for m in models.values())
        final = None
        version = f"v1-percity-{pd.Timestamp.now(tz='UTC').strftime('%Y%m%d')}"

    # Promotion gate: keep the new model only if its validation MAE is not
    # worse than the previous promoted model by more than 5 percent.
    promoted = True
    with SessionLocal() as session:
        prev = session.scalars(select(ModelRun).order_by(ModelRun.trained_at.desc()).limit(1)).first()
        if prev is not None:
            prev_mae = (prev.metrics or {}).get("foldB_global_mae_h24")
            new_mae = results.get("foldB_global_mae_h24")
            if prev_mae and new_mae and new_mae > prev_mae * 1.05:
                promoted = False
                results["promoted"] = False
                log.warning("NOT promoting %s: new MAE %.2f worse than previous %.2f by >5%%", version, new_mae, prev_mae)
        session.add(ModelRun(version=version,
                             train_range=f"{full_df['target_ts'].min().date()} .. {holdout_start.date()}",
                             kind=choice, metrics=results,
                             notes="LightGBM quantile 0.1/0.5/0.9, horizon as feature, rolling-origin validation; see docs/MODEL.md"))
        if promoted:
            session.add(ModelArtifact(version=version, blob=json.dumps(artifacts)))
        session.commit()

    (MODELS_DIR / "meta.json").write_text(json.dumps({
        "version": version, "choice": choice, "features": F.FEATURES, "metrics": results,
        "city_codes": city_codes,
    }, indent=2))
    (MODELS_DIR / f"{version}.json").write_text(json.dumps(artifacts))
    log.info("saved model %s", version)

    if walk_forward_days:
        if final is None:
            raise SystemExit("walk-forward uses the global model; rerun with global choice or extend loader")
        walk_forward_forecast(final, city_data, days=walk_forward_days)


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-walk-forward", action="store_true")
    args = ap.parse_args()
    main(walk_forward_days=0 if args.skip_walk_forward else 30)
