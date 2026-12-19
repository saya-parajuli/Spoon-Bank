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


def _daylog_value(log, field):
    if isinstance(log, dict):
        return log.get(field)
    return getattr(log, field, None) if log is not None else None


def sleep_meds_factors(daylogs, day, track_sleep=True, track_meds=False):
    """Return today's general-rule adjustment; missing records never imply a missed dose."""
    daylogs = daylogs or {}

    def log_for(target):
        return daylogs.get(target, daylogs.get(target.isoformat()))

    today_log = log_for(day)
    sleep_penalty = 0.0
    debt_penalty = 0.0
    meds_today_penalty = 0.0
    meds_yesterday_penalty = 0.0

    def sleep_hours(log):
        value = _daylog_value(log, "sleep_hours")
        if value is None:
            return None
        try:
            hours = float(value)
        except (TypeError, ValueError):
            return None
        return hours if math.isfinite(hours) and 0 <= hours <= 14 else None

    if track_sleep:
        hours = sleep_hours(today_log)
        if hours is not None:
            sleep_penalty = min(
                max(0.0, C.SLEEP_TARGET_HOURS - hours) * C.SLEEP_SPOONS_PER_HOUR_SHORT,
                C.SLEEP_SHORT_PENALTY_CAP,
            )
        debt_hours = sum(
            max(0.0, C.SLEEP_TARGET_HOURS - logged)
            for offset in range(C.SLEEP_DEBT_DAYS)
            if (logged := sleep_hours(log_for(day - timedelta(days=offset)))) is not None
        )
        debt_penalty = min(debt_hours * C.SLEEP_DEBT_SPOONS_PER_HOUR, C.SLEEP_DEBT_PENALTY_CAP)

    def missed_fraction(log):
        status = _daylog_value(log, "meds")
        return 1.0 if status == "none" else 0.5 if status == "some" else 0.0

    yesterday_log = log_for(day - timedelta(days=1))
    if track_meds:
        meds_today_penalty = missed_fraction(today_log) * C.MEDS_NONE_TODAY_PENALTY
        meds_yesterday_penalty = missed_fraction(yesterday_log) * C.MEDS_NONE_YESTERDAY_PENALTY

    uncapped = -(sleep_penalty + debt_penalty + meds_today_penalty + meds_yesterday_penalty)
    total = max(-C.MAX_SLEEP_MEDS_ADJUSTMENT, uncapped)
    rounded = lambda value: round(value + 0.0, 2)
    return {
        "sleep": -rounded(sleep_penalty),
        "sleepDebt": -rounded(debt_penalty),
        "medsToday": -rounded(meds_today_penalty),
        "medsYesterday": -rounded(meds_yesterday_penalty),
        "uncappedTotal": rounded(uncapped),
        "total": rounded(total),
        "capped": uncapped < -C.MAX_SLEEP_MEDS_ADJUSTMENT,
    }


def _sleep_meds_reasons(daylogs, day, factors, track_sleep, track_meds):
    reasons = []
    today_log = (daylogs or {}).get(day, (daylogs or {}).get(day.isoformat()))
    yesterday_log = (daylogs or {}).get(day - timedelta(days=1), (daylogs or {}).get((day - timedelta(days=1)).isoformat()))
    if track_sleep:
        hours = _daylog_value(today_log, "sleep_hours")
        try:
            hours = float(hours) if hours is not None else None
        except (TypeError, ValueError):
            hours = None
        if hours is not None and hours < C.SLEEP_TARGET_HOURS:
            shown = f"{hours:g}"
            reasons.append(
                f"You slept about {shown} hours last night, which can mean fewer spoons "
                "(a general guess, not yet your own pattern)."
            )
        if factors["sleepDebt"] < 0:
            reasons.append("Recent short sleep adds a small general-rule adjustment; it is not yet your own pattern.")
    if track_meds:
        status = _daylog_value(today_log, "meds")
        if status in ("some", "none"):
            reasons.append(
                "You logged medication as partly or fully not taken today; this general rule is not medical advice."
            )
        yesterday_status = _daylog_value(yesterday_log, "meds")
        if yesterday_status in ("some", "none"):
            reasons.append("Yesterday's medication record adds a smaller general-rule adjustment.")
    if factors["total"] < 0:
        reasons.append("These are general rules, not yet your own pattern.")
    return reasons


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


def forecast(history: dict, today: date, days: int = 3, daylogs=None, track_sleep=True, track_meds=False):
    """history: {date: spoons}. Returns forecast days in the shape the frontend expects."""
    days = max(1, min(days, C.HORIZON))
    daylogs = daylogs or {}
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
        original_lo, original_mid, original_hi = lo, mid, hi
        conf = confidence(hi - lo)
        factors = None
        # Phase A applies general rules to models that do not consume DayLog features.
        # Phase B must add this marker to FEATURES; then the model owns these effects.
        model_uses_daylogs = bool(
            bundle and "sleep_last_night_relative" in bundle.get("features", ())
        )
        if k == 0 and not model_uses_daylogs:
            factors = sleep_meds_factors(daylogs, d, track_sleep, track_meds)
            lo = max(1.0, min(10.0, lo + factors["total"]))
            mid = max(1.0, min(10.0, mid + factors["total"]))
            hi = max(1.0, min(10.0, hi + factors["total"]))
        p = probabilities(lo, mid, hi)
        clamp = lambda x: int(max(1, min(10, math.floor(x + 0.5))))
        reasons = _reasons(d, k, h, state, p["low"], conf, n)
        out_day = {
            "date": d.isoformat(), "k": k, "spoons": clamp(mid), "actual": False, "conf": conf,
            "lo": clamp(lo), "hi": clamp(hi),
            "reasons": reasons, "pLow": round(p["low"], 3), "pMid": round(p["medium"], 3),
            "pHigh": round(p["high"], 3),
        }
        logged_today = daylogs.get(d, daylogs.get(d.isoformat()))
        if factors is not None and logged_today is not None and any(
            _daylog_value(logged_today, field) is not None
            for field in ("sleep_hours", "sleep_quality", "meds")
        ):
            out_day["unadjusted"] = {
                "spoons": clamp(original_mid), "lo": clamp(original_lo), "hi": clamp(original_hi),
            }
            out_day["factors"] = factors
            out_day["reasons"].extend(_sleep_meds_reasons(daylogs, d, factors, track_sleep, track_meds))
        out.append(out_day)
    return {"days": out, "n": n, "crashCount": state["dip_count"], **info}
