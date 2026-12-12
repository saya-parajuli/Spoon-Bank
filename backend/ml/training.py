"""Train the forecasting model: gradient-boosted quantile regression + conformal calibration.

Three models predict the 10th, 50th and 90th percentile of a day's spoons (relative to the
person's recent level). The 50th is the best guess; 10th-90th is an 80% range. Quantile models
are often over-confident, so a held-out calibration group widens the range per horizon until it
really contains about 80% of outcomes (conformalized quantile regression).

Users are split into train / calibration / test groups, so the reported accuracy is on people
the model has never seen.
"""
import json
from datetime import datetime, timezone

import joblib
import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor

from . import config as C
from .features import CATEGORICAL, FEATURES, build_training_set

MODEL_FILE = "forecaster.joblib"
METRICS_FILE = "metrics.json"


def _fit(X, y, q, seed):
    return HistGradientBoostingRegressor(
        loss="quantile", quantile=q, max_iter=300, learning_rate=0.06, max_leaf_nodes=31,
        min_samples_leaf=40, l2_regularization=0.1, categorical_features=CATEGORICAL, random_state=seed,
    ).fit(X, y)


def train(series_list, out_dir, sources, seed=0, log=print):
    X, y, groups, horizons = build_training_set(series_list)
    if len(X) < 500:
        raise ValueError(f"Only {len(X)} training rows; need at least 500.")
    rng = np.random.default_rng(seed)
    users = rng.permutation(np.unique(groups))
    n_test = max(1, int(0.2 * len(users)))
    n_cal = max(1, int(0.15 * len(users)))
    test_u, cal_u, fit_u = users[:n_test], users[n_test:n_test + n_cal], users[n_test + n_cal:]
    fit, cal, test = (np.isin(groups, u) for u in (fit_u, cal_u, test_u))
    log(f"Rows: {len(X):,} from {len(users)} people "
        f"({len(fit_u)} train / {len(cal_u)} calibration / {len(test_u)} test)")

    models = {}
    for q in C.QUANTILES:
        log(f"Training quantile {q:.1f} model…")
        models[q] = _fit(X[fit], y[fit], q, seed)

    lo_q, mid_q, hi_q = C.QUANTILES
    # conformal widening per horizon, from the calibration group
    adj = np.zeros(C.HORIZON + 1)
    lo_c, hi_c = models[lo_q].predict(X[cal]), models[hi_q].predict(X[cal])
    score = np.maximum(lo_c - y[cal], y[cal] - hi_c)
    target = hi_q - lo_q
    for h in range(1, C.HORIZON + 1):
        sh = score[horizons[cal] == h]
        if sh.size:
            level = min(1.0, np.ceil((sh.size + 1) * target) / sh.size)
            adj[h] = float(np.quantile(sh, level))

    # evaluate on unseen people
    Xt, yt, ht = X[test], y[test], horizons[test]
    mid = models[mid_q].predict(Xt)
    lo = models[lo_q].predict(Xt) - adj[ht]
    hi = models[hi_q].predict(Xt) + adj[ht]
    lag1 = Xt[:, FEATURES.index("lag1")]
    last_value = np.where(np.isnan(lag1), 0.0, lag1)

    def summary(mask):
        return {
            "model_mae": round(float(np.mean(np.abs(yt[mask] - mid[mask]))), 3),
            "usual_level_mae": round(float(np.mean(np.abs(yt[mask]))), 3),
            "yesterday_mae": round(float(np.mean(np.abs(yt[mask] - last_value[mask]))), 3),
            "range_coverage": round(float(np.mean((yt[mask] >= lo[mask]) & (yt[mask] <= hi[mask]))), 3),
            "range_width": round(float(np.mean(hi[mask] - lo[mask])), 2),
            "rows": int(mask.sum()),
        }

    metrics = {
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "method": "Gradient-boosted quantile regression (scikit-learn) with conformal calibration",
        "sources": sources,
        "people": int(len(users)),
        "rows": int(len(X)),
        "overall": summary(np.ones(len(yt), dtype=bool)),
        "by_horizon": {str(h): summary(ht == h) for h in range(1, C.HORIZON + 1) if np.any(ht == h)},
        "target_coverage": target,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump({"version": 1, "features": FEATURES, "models": models, "adj": adj.tolist(),
                 "metrics": metrics}, out_dir / MODEL_FILE)
    (out_dir / METRICS_FILE).write_text(json.dumps(metrics, indent=2))
    return metrics
