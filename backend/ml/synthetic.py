"""Simulated users for training before there is enough real data.

These are NOT real people. Each simulated person gets their own random mix of the patterns
people with fluctuating energy describe: a personal baseline, weekly rhythms, slow drifts,
crashes after pushing through strong days, occasional multi-day flares, and missed check-ins.
As real check-ins accumulate, train_forecaster mixes them in (and can use them alone).
"""
from datetime import date, timedelta

import numpy as np

from . import config as C
from .features import Series

EPOCH = date(2025, 1, 6)  # a Monday


def simulate_user(rng, days):
    base = rng.uniform(3.5, 7.5)
    weekly = rng.normal(0, rng.uniform(0, 1.6), 7)
    weekly -= weekly.mean()
    ar = rng.uniform(0.2, 0.75)
    crash = rng.choice([0.0, rng.uniform(0.5, 1.5), rng.uniform(1.5, 3.5)], p=[0.3, 0.35, 0.35])
    noise = rng.uniform(0.6, 1.6)
    flare_p = rng.choice([0.0, rng.uniform(0.01, 0.05)], p=[0.5, 0.5])
    flare_size = rng.uniform(2.0, 4.0)
    missing = rng.uniform(0.0, 0.3)
    start_wd = int(rng.integers(7))

    d, streak, flare = 0.0, 0, 0
    values = np.full(days, np.nan)
    for i in range(days):
        wd = (start_wd + i) % 7
        if flare == 0 and rng.random() < flare_p:
            flare = int(rng.integers(2, 6))
        d = ar * d + rng.normal(0, noise)
        x = base + weekly[wd] + d
        if streak >= 2:
            x -= crash          # pushing through strong days has a cost
        if flare > 0:
            x -= flare_size
            flare -= 1
        spoons = int(np.clip(np.floor(x + 0.5), 1, 10))
        streak = streak + 1 if spoons >= C.HIGH_AT else 0
        if rng.random() >= missing:
            values[i] = spoons
    return Series(EPOCH + timedelta(days=start_wd), values)


def simulate_population(n_users=400, min_days=90, max_days=180, seed=42):
    rng = np.random.default_rng(seed)
    return [simulate_user(rng, int(rng.integers(min_days, max_days + 1))) for _ in range(n_users)]
