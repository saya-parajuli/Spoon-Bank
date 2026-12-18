"""Suggest a week based on the pattern estimates.

For every possible week (3 choices x 7 days = 2,187 plans) the planner scores each day using rough
pattern estimates and the UTILITY table in config.py, then selects one option that respects the
pacing rule. The result is a suggestion, not a decision.

Money (how much to save, whether the buffer covers a rest day) is worked out in the user's
browser, because only the browser can read their encrypted money details.
"""
import datetime
import itertools

from . import config as C

TYPES = ("work", "light", "rest")
LABEL = {"work": "Work", "light": "Light", "rest": "Rest"}


def r100(x):
    return int(round(x / 100.0)) * 100


def day_value(day, kind):
    u = C.UTILITY[kind]
    return day["pLow"] * u["low"] + day["pMid"] * u["medium"] + day["pHigh"] * u["high"]


def trailing_strong_run(history, days):
    # Strong days (spoons >= HIGH_AT) in a row just before the first planned day.
    if not days:
        return 0

    def as_date(x):
        return x if isinstance(x, datetime.date) else datetime.date.fromisoformat(str(x)[:10])

    spoons = {as_date(k): v for k, v in history.items()}
    day = as_date(days[0]["date"]) - datetime.timedelta(days=1)
    run = 0
    while spoons.get(day, -1) >= C.HIGH_AT:
        run += 1
        day -= datetime.timedelta(days=1)
    return run


def best_week(days, fixed=None, start_run=0):
    fixed = fixed or {}
    options = [[fixed[i]] if i in fixed else list(TYPES) for i in range(len(days))]
    values = [{t: day_value(d, t) for t in TYPES} for d in days]
    limit = C.MAX_WORK_DAYS_IN_A_ROW
    best, best_v = None, float("-inf")
    for combo in itertools.product(*options):
        if limit > 0:
            run, ok = start_run, True
            for i, t in enumerate(combo):
                run = run + 1 if t == "work" else 0
                if run > limit and i not in fixed:
                    ok = False
                    break
            if not ok:
                continue
        v = sum(values[i][t] for i, t in enumerate(combo))
        if v > best_v + 1e-9:
            best, best_v = combo, v
    return list(best), values


def plan(days, overrides=None, start_run=0):
    """days: 7 estimated days (from forecaster.forecast). Returns the frontend's plan shape."""
    if not days:
        return None
    overrides = overrides or {}
    fixed = {i: overrides[d["date"]] for i, d in enumerate(days) if overrides.get(d["date"]) in TYPES}
    suggested, values = best_week(days, None, start_run)
    chosen, _ = best_week(days, fixed, start_run) if fixed else (suggested, values)

    out = []
    for i, d in enumerate(days):
        kind, sugg = chosen[i], suggested[i]
        greedy = max(TYPES, key=lambda t: values[i][t])
        why = []
        if kind == "work":
            why.append(f"The app’s rough pattern estimate for a higher-energy day is about {round(d['pHigh'] * 100)}%. Paid work is one option.")
        elif kind == "light":
            why.append("The pattern is mixed; you could keep commitments small and movable.")
        else:
            why.append(f"The app’s rough pattern estimate for a lower-energy day is about {round(d['pLow'] * 100)}%. Rest or lighter commitments are options.")
        if i not in fixed and kind != greedy and greedy == "work":
            why.append("After several higher-energy days, a lighter option might leave room to adjust.")
        overridden = i in fixed and fixed[i] != sugg
        if overridden:
            why.append(f"You changed this from “{LABEL[sugg]}”.")
        out.append({**d, "type": kind, "suggested": sugg, "overridden": overridden,
                    "why": why + d["reasons"], "value": round(values[i][kind], 3)})

    counts = {t: sum(1 for x in out if x["type"] == t) for t in TYPES}
    return {"days": out, "counts": counts,
            "method": f"Compared {3 ** len(days):,} possible week combinations"}
