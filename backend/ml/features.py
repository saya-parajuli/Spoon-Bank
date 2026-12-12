"""Turn a person's check-in history into model features.

Everything is relative to the person's own recent level ("base"), so one model can learn
patterns that generalise across people with very different baselines.
A forecast is made from an origin day t (the last day we know about) for a day t + h.
"""
from datetime import date, timedelta

import numpy as np

from . import config as C

FEATURES = [
    "h",             # days ahead (1-7)
    "target_wd",     # weekday of the day being predicted (0 = Monday), categorical
    "base",          # the person's recent average level (spoons)
    "lag1", "lag2", "lag3", "lag4", "lag5", "lag6", "lag7",  # last 7 days, relative to base
    "mean3", "mean7",          # short-term averages, relative to base
    "std7", "std28",           # how up-and-down recent days have been
    "n7", "n28",               # how many check-ins we have recently
    "high_streak",             # strong days in a row ending at the origin
    "low_streak",              # low days in a row ending at the origin
    "days_since_low",          # how long since the last low day (29 = none in 4 weeks)
    "wd_dev",                  # this person's usual shift on the target weekday
    "dip_after_streak",        # this person's usual change after two strong days
    "dip_count",               # how many such streaks we have seen
    "trend",                   # last 3 days vs the 4 days before
]
CATEGORICAL = [FEATURES.index("target_wd")]


def _mean(a):
    a = a[~np.isnan(a)]
    return float(a.mean()) if a.size else np.nan


def _std(a):
    a = a[~np.isnan(a)]
    return float(a.std(ddof=1)) if a.size >= 2 else np.nan


class Series:
    """A person's check-ins as a dense daily array (NaN = no check-in that day)."""

    def __init__(self, start: date, values: np.ndarray):
        self.start = start
        self.s = np.asarray(values, dtype=float)
        self.start_wd = start.weekday()

    @classmethod
    def from_history(cls, history: dict, until: date, lookback: int = 120):
        start = until - timedelta(days=lookback - 1)
        if history:
            start = min(start, max(min(history), until - timedelta(days=400)))
        n = (until - start).days + 1
        s = np.full(n, np.nan)
        for d, v in history.items():
            i = (d - start).days
            if 0 <= i < n:
                s[i] = v
        return cls(start, s)

    def index_of(self, d: date):
        return (d - self.start).days

    def origin_state(self, t: int):
        """Everything that depends only on the origin day t. Returns None if there is no history."""
        s = self.s
        last28 = s[max(0, t - 27): t + 1]
        base = _mean(last28)
        if np.isnan(base):
            base = _mean(s[: t + 1])
        if np.isnan(base):
            return None
        lags = [s[t - i] - base if t - i >= 0 else np.nan for i in range(7)]
        mean3 = _mean(s[max(0, t - 2): t + 1]) - base
        mean7 = _mean(s[max(0, t - 6): t + 1]) - base
        prev4 = _mean(s[max(0, t - 6): max(0, t - 2)])
        last3 = _mean(s[max(0, t - 2): t + 1])
        trend = last3 - prev4 if not (np.isnan(last3) or np.isnan(prev4)) else np.nan
        n7 = int(np.sum(~np.isnan(s[max(0, t - 6): t + 1])))
        n28 = int(np.sum(~np.isnan(last28)))

        def streak(cond):
            k, i = 0, t
            while i >= 0 and not np.isnan(s[i]) and cond(s[i]):
                k += 1
                i -= 1
            return k

        high_streak = streak(lambda v: v >= C.HIGH_AT)
        low_streak = streak(lambda v: v < C.MEDIUM_AT)
        days_since_low = 29
        for i in range(t, max(-1, t - 29), -1):
            if not np.isnan(s[i]) and s[i] < C.MEDIUM_AT:
                days_since_low = t - i
                break

        # weekday pattern over the last 8 weeks, shrunk toward 0 when there is little data
        wd_dev = np.zeros(7)
        lo = max(0, t - 55)
        for wd in range(7):
            idx = [i for i in range(lo, t + 1) if (self.start_wd + i) % 7 == wd and not np.isnan(s[i])]
            if idx:
                vals = s[idx]
                wd_dev[wd] = (vals.mean() - base) * len(vals) / (len(vals) + 2)

        # what usually happens after two strong days in a row (prior: a dip of 1 spoon)
        deltas = []
        for i in range(max(2, t - 55), t + 1):
            a, b, c = s[i - 1], s[i - 2], s[i]
            if not (np.isnan(a) or np.isnan(b) or np.isnan(c)) and a >= C.HIGH_AT and b >= C.HIGH_AT:
                deltas.append(c - (a + b) / 2)
        dip = (sum(deltas) - 1.0) / (len(deltas) + 1)

        return {
            "base": base, "lags": lags, "mean3": mean3, "mean7": mean7,
            "std7": _std(s[max(0, t - 6): t + 1]), "std28": _std(last28),
            "n7": n7, "n28": n28, "high_streak": high_streak, "low_streak": low_streak,
            "days_since_low": days_since_low, "wd_dev": wd_dev, "dip": dip,
            "dip_count": len(deltas), "trend": trend, "origin_wd": (self.start_wd + t) % 7,
        }

    @staticmethod
    def row(state, h):
        twd = (state["origin_wd"] + h) % 7
        return [
            h, twd, state["base"], *state["lags"], state["mean3"], state["mean7"],
            state["std7"], state["std28"], state["n7"], state["n28"],
            state["high_streak"], state["low_streak"], state["days_since_low"],
            state["wd_dev"][twd], state["dip"], state["dip_count"], state["trend"],
        ]


def build_training_set(series_list, min_obs28=2):
    """Rows for every origin day and horizon where the target day has a check-in."""
    X, y, groups, horizons = [], [], [], []
    for g, ser in enumerate(series_list):
        s = ser.s
        n = len(s)
        for t in range(n - 1):
            if np.sum(~np.isnan(s[max(0, t - 27): t + 1])) < min_obs28:
                continue
            targets = [h for h in range(1, C.HORIZON + 1) if t + h < n and not np.isnan(s[t + h])]
            if not targets:
                continue
            state = ser.origin_state(t)
            if state is None:
                continue
            for h in targets:
                X.append(Series.row(state, h))
                y.append(s[t + h] - state["base"])
                groups.append(g)
                horizons.append(h)
    return (np.array(X, dtype=float), np.array(y, dtype=float),
            np.array(groups), np.array(horizons))
