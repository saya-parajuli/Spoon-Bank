"""Forecast a person's next days from their check-ins.

Uses the trained model in ml/artifacts/ when it exists; otherwise a simple statistical
baseline, so the app still works before you run `python manage.py train_forecaster`.
"""
import math
import threading
from datetime import date, timedelta

import joblib
import numpy as np
from django.conf import settings

from . import config as C
from .features import FEATURES, Series
from .training import MODEL_FILE

WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
_lock = threading.Lock()
_cache = {"mtime": None, "bundle": None}


def load_bundle():
    """The trained model, reloaded automatically when the file changes. None if not trained."""
    path = settings.ML_ARTIFACT_DIR / MODEL_FILE
    try:
        mtime = path.stat().st_mtime
    except FileNotFoundError:
        return None
    with _lock:
        if _cache["mtime"] != mtime:
            try:
                bundle = joblib.load(path)
            except Exception:
                return None
            if bundle.get("features") != FEATURES:
                return None  # trained with older features: retrain
            _cache.update(mtime=mtime, bundle=bundle)
        return _cache["bundle"]


def _phi(z):
    return 0.5 * (1 + math.erf(z / math.sqrt(2)))


def probabilities(lo, mid, hi):
    """Chance the day is low / medium / high, from the 80% range (a two-sided normal fit)."""
    z = 1.2816
    s_lo, s_hi = max((mid - lo) / z, 0.3), max((hi - mid) / z, 0.3)

    def cdf(x):
        return _phi((x - mid) / s_lo) if x < mid else _phi((x - mid) / s_hi)

    p_low = cdf(C.MEDIUM_AT - 0.5)
    p_not_high = cdf(C.HIGH_AT - 0.5)
    return {"low": p_low, "medium": max(0.0, p_not_high - p_low), "high": 1 - p_not_high}


def confidence(width):
    if width < C.HIGH_CONFIDENCE_WIDTH:
        return "high"
    return "medium" if width < C.MEDIUM_CONFIDENCE_WIDTH else "uncertain"


def _baseline(state, h, n):
    """Fallback when no model is trained: recent average drifting to usual level, plus patterns."""
    base = state["base"]
    m7 = 0.0 if np.isnan(state["mean7"]) else state["mean7"]
    mid = base + m7 * 0.7 ** h
    mid += state["wd_dev"][(state["origin_wd"] + h) % 7]
    if state["high_streak"] >= 2 and h == 1:
        mid += state["dip"]
    sd = state["std28"] if not np.isnan(state["std28"]) else 2.5
    u = min(max(sd, 1.0) * (0.5 + 0.35 * (h - 1)), max(sd, 1.0) * 1.05) + (max(0, 7 - n) * 0.3)
    return mid - u, mid, mid + u


def _reasons(d, k, h, state, p_low, conf, n):
    r = []
    recent = state["base"] + (0 if np.isnan(state["mean7"]) else state["mean7"])
    if h <= 2:
        r.append(f"Your recent check-ins average about {round(recent)} spoons.")
    else:
        r.append(f"Further ahead, your check-ins suggest a usual level of about {round(state['base'])} spoons.")
    dev = state["wd_dev"][d.weekday()]
    if abs(dev) >= 0.7:
        r.append(f"Your past check-ins have tended to be {'higher' if dev > 0 else 'lower'} on {WEEKDAYS[d.weekday()]}s.")
    if state["high_streak"] >= 2 and h == 1:
        if state["dip_count"] >= 2:
            r.append(f"Your check-ins after two high-energy days have been about {max(1, round(-state['dip']))} spoons lower, on average.")
        else:
            r.append("After two high-energy days, your pattern is still unclear; this could be one to pace gently.")
    if p_low >= 0.15:
        r.append(f"The app’s rough pattern estimate for a lower-energy day is about {round(p_low * 100)}%.")
    if conf == "uncertain":
        r.append("The range is wide, so this is a rough guess.")
    if n < 7:
        r.append(f"Based on {n} check-in{'s' if n != 1 else ''} so far. More check-ins can help show your patterns.")
    return r


def model_info():
    bundle = load_bundle()
    if not bundle:
        return {"method": "baseline", "label": "Pattern rules (no trained model yet)", "metrics": None}
    return {"method": "ml", "label": bundle["metrics"]["method"], "metrics": bundle["metrics"]}


def forecast(history: dict, today: date, days: int = 3):
    """history: {date: spoons}. Returns forecast days in the shape the frontend expects."""
    days = max(1, min(days, C.HORIZON))
    hist = {d: v for d, v in history.items() if d <= today}
    info = model_info()
    if not hist:
        return {"days": [], "n": 0, **info}
    origin = today if today in hist else today - timedelta(days=1)
    ser = Series.from_history(hist, origin)
    state = ser.origin_state(ser.index_of(origin))
    n = len(hist)
    if state is None:
        return {"days": [], "n": n, **info}
    bundle = load_bundle()
    out = []
    for k in range(days):
        d = today + timedelta(days=k)
        if d in hist:
            s = hist[d]
            lvl = C.level_of(s)
            out.append({
                "date": d.isoformat(), "k": k, "spoons": s, "actual": True, "conf": "checked",
                "lo": s, "hi": s, "reasons": [f"You checked in today with {s} of 10 spoons."],
                "pLow": float(lvl == "low"), "pMid": float(lvl == "medium"), "pHigh": float(lvl == "high"),
            })
            continue
        h = (d - origin).days
        if bundle:
            row = np.array([Series.row(state, h)], dtype=float)
            ql, qm, qh = (float(bundle["models"][q].predict(row)[0]) for q in C.QUANTILES)
            a = bundle["adj"][h]
            lo, mid, hi = state["base"] + ql - a, state["base"] + qm, state["base"] + qh + a
            lo, hi = min(lo, mid), max(hi, mid)
        else:
            lo, mid, hi = _baseline(state, h, n)
        p = probabilities(lo, mid, hi)
        conf = confidence(hi - lo)
        clamp = lambda x: int(max(1, min(10, math.floor(x + 0.5))))
        out.append({
            "date": d.isoformat(), "k": k, "spoons": clamp(mid), "actual": False, "conf": conf,
            "lo": clamp(lo), "hi": clamp(hi), "reasons": _reasons(d, k, h, state, p["low"], conf, n),
            "pLow": round(p["low"], 3), "pMid": round(p["medium"], 3), "pHigh": round(p["high"], 3),
        })
    return {"days": out, "n": n, "crashCount": state["dip_count"], **info}
