"""Plan the week from the forecast.

For every possible week (3 choices x 7 days = 2,187 plans) the planner adds up the expected value
of each day, using the forecast's chance of a low, medium or high day and the UTILITY table in
config.py, then keeps the best plan that respects the pacing rule. Savings are sized from the
expected number of hard days.
"""
import itertools

from . import config as C

TYPES = ("work", "light", "rest")
LABEL = {"work": "Work", "light": "Light work", "rest": "Planned rest"}


def r100(x):
    return int(round(x / 100.0)) * 100


def day_value(day, kind):
    u = C.UTILITY[kind]
    return day["pLow"] * u["low"] + day["pMid"] * u["medium"] + day["pHigh"] * u["high"]


def best_week(days, fixed=None):
    fixed = fixed or {}
    options = [[fixed[i]] if i in fixed else list(TYPES) for i in range(len(days))]
    values = [{t: day_value(d, t) for t in TYPES} for d in days]
    limit = C.MAX_WORK_DAYS_IN_A_ROW
    best, best_v = None, float("-inf")
    for combo in itertools.product(*options):
        if limit > 0:
            run, ok = 0, True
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


def plan(days, profile):
    """days: 7 forecast days (from forecaster.forecast). Returns the frontend's plan shape."""
    if not days:
        return None
    overrides = profile.overrides or {}
    fixed = {i: overrides[d["date"]] for i, d in enumerate(days) if overrides.get(d["date"]) in TYPES}
    suggested, values = best_week(days)
    chosen, _ = best_week(days, fixed) if fixed else (suggested, values)

    earn, buffer = profile.daily_earn, profile.buffer
    out = []
    for i, d in enumerate(days):
        kind, sugg = chosen[i], suggested[i]
        greedy = max(TYPES, key=lambda t: values[i][t])
        why = []
        if kind == "work":
            why.append(f"{round(d['pHigh'] * 100)}% chance of a strong day, so it’s worth putting paid work here.")
        elif kind == "light":
            why.append("A mixed outlook: keep commitments small and easy to move.")
        else:
            why.append(f"{round(d['pLow'] * 100)}% chance of a low day, so rest is planned and doesn’t cost a client.")
        if i not in fixed and kind != greedy and greedy == "work":
            why.append(f"Paced: more than {C.MAX_WORK_DAYS_IN_A_ROW} work days in a row raises the risk of a crash.")
        overridden = i in fixed and fixed[i] != sugg
        if overridden:
            why.append(f"You changed this from “{LABEL[sugg]}”.")
        out.append({**d, "type": kind, "suggested": sugg, "overridden": overridden,
                    "why": why + d["reasons"], "value": round(values[i][kind], 3)})

    # expected hard days: a rest day costs a day's pay; other days cost it with the chance of a low day
    hard = sum(1.0 if x["type"] == "rest" else x["pLow"] * (0.6 if x["type"] == "light" else 1.0) for x in out)
    needed = r100(hard * earn)
    gap = max(0, needed - buffer)
    weight = lambda x: C.SAVE_SHARE.get(x["type"], 0.0)
    wsum = sum(weight(x) for x in out)
    capped = False
    for x in out:
        save = r100(gap * weight(x) / wsum) if wsum else 0
        cap = r100(earn * C.MAX_SAVE_SHARE.get(x["type"], 0.0))
        if save > cap:
            save, capped = cap, True
        x["save"] = save
    bal = buffer
    for x in out:
        if x["type"] == "rest":
            x["covered"] = bal >= earn
            x["short"] = max(0, earn - bal)
            bal = max(0, bal - earn)
        else:
            bal += x["save"]
    counts = {t: sum(1 for x in out if x["type"] == t) for t in TYPES}
    return {"days": out, "needed": needed, "gap": gap, "capped": capped,
            "planned": sum(x["save"] for x in out), "counts": counts,
            "method": f"Best of {3 ** len(days):,} possible weeks, using the forecast’s chances"}
